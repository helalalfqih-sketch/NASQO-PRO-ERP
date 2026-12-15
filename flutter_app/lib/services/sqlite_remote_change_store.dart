import 'dart:convert';
import 'package:sqflite/sqflite.dart';
import 'local_database.dart';
import 'sync_engine.dart';

typedef RemoteOperationApplier = Future<void> Function(
    Transaction txn, String workspaceId, Map<String, dynamic> operation);

// An explicitly enrolled production workspace must still be bound to the
// same session when a network reply is committed, not just when sync starts.
Future<void> requireSyncEnrollment(DatabaseExecutor txn, String workspaceId,
    bool Function() sessionCurrent) async {
  await LocalDatabase.requireLiveWorkspace(txn);
  if (await LocalDatabase.hasLegacyOperational(txn)) {
    throw StateError('Imported workspace needs separate server migration');
  }
  if ((await txn.query('sync_outbox',
          where: "operation_type = 'account.delete'", limit: 1)).isNotEmpty) {
    throw StateError('Local account deletions require migration');
  }
  final rows = await txn.query('erp_state',
      where: 'stateKey = ?', whereArgs: ['sync_workspace_binding']);
  if (rows.length != 1 || rows.single['payloadJson'] != workspaceId || !sessionCurrent()) {
    throw StateError('Enrolled workspace or session changed');
  }
}

// PostgreSQL JSONB does not preserve object key order or 0 versus 0.0.
bool _samePayload(Object? a, Object? b) {
  if (a is Map && b is Map) {
    return a.length == b.length &&
        a.keys.every((k) => b.containsKey(k) && _samePayload(a[k], b[k]));
  }
  return a == b;
}

class SqliteRemoteChangeStore implements RemoteChangeStore {
  SqliteRemoteChangeStore(this.local, this.applyOperation, {this.sessionCurrent});
  final bool Function()? sessionCurrent;
  final LocalDatabase local;
  final RemoteOperationApplier applyOperation;

  @override
  Future<String?> cursor(String workspaceId) async {
    final db = await local.database;
    final rows = await db.query('sync_state',
        where: 'workspace_id = ?', whereArgs: [workspaceId]);
    return rows.isEmpty ? null : rows.single['pull_cursor'] as String?;
  }

  @override
  Future<void> applyPage(String workspaceId, String? expectedCursor,
      SyncPage page) async {
    if (workspaceId.isEmpty || page.nextCursor.isEmpty) {
      throw ArgumentError('Missing workspace or cursor');
    }
    final db = await local.database;
    await db.transaction((txn) async {
      final active = sessionCurrent;
      if (active != null) await requireSyncEnrollment(txn, workspaceId, active);
      final state = await txn.query('sync_state',
          where: 'workspace_id = ?', whereArgs: [workspaceId]);
      final actual = state.isEmpty ? null : state.single['pull_cursor'];
      if (actual != expectedCursor) throw StateError('Stale sync cursor');
      for (final operation in page.operations) {
        final id = operation['operation_id'];
        if (id is! String || id.isEmpty ||
            operation['workspace_id'] != workspaceId) {
          throw StateError('Invalid remote operation identity');
        }
        final seen = await txn.query('sync_inbox',
            where: 'workspace_id = ? AND operation_id = ?',
            whereArgs: [workspaceId, id]);
        if (seen.isNotEmpty) {
          // A contiguous server page cannot legitimately reallocate a prior ID.
          if (operation.containsKey('server_revision')) {
            throw StateError('Remote operation repeated at another revision');
          }
          continue;
        }
        final own = await txn.query('sync_outbox',
            where: 'workspace_id = ? AND operation_id = ?',
            whereArgs: [workspaceId, id]);
        if (own.isNotEmpty) {
          if (own.single['acknowledged_at'] == null ||
              own.single['server_revision'] != operation['server_revision'] ||
              own.single['operation_type'] != operation['operation_type'] ||
              !_samePayload(jsonDecode(own.single['payload_json'] as String), operation['payload'])) {
            throw StateError('Unverified local operation echo');
          }
        } else {
          await applyOperation(txn, workspaceId, operation);
        }
        await txn.insert('sync_inbox', {
          'workspace_id': workspaceId, 'operation_id': id,
        });
      }
      if (active != null && !active()) throw StateError('Session changed');
      await txn.insert('sync_state', {
        'workspace_id': workspaceId,
        'pull_cursor': page.nextCursor,
        'last_success_at': DateTime.now().toUtc().toIso8601String(),
      }, conflictAlgorithm: ConflictAlgorithm.replace);
    });
  }
}
