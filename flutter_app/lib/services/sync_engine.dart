import 'dart:convert';
import 'package:sqflite/sqflite.dart' show DatabaseExecutor;
import 'local_database.dart';
import 'remote_account_applier.dart';

abstract class SyncTransport {
  Future<String> push(String workspaceId, String operationId,
      String operationType, Map<String, dynamic> payload);
  Future<SyncPage> pull(String workspaceId, String? cursor);
}

class SyncPage {
  const SyncPage(this.nextCursor, this.operations);
  final String nextCursor;
  final List<Map<String, dynamic>> operations;

  static BigInt revision(Object? value){
    if(value is! String||!RegExp(r'^(0|[1-9][0-9]{0,17})$').hasMatch(value)){
      throw const FormatException('Invalid server revision');
    }
    return BigInt.parse(value);
  }

  /// A workspace head allocates a contiguous revision per committed
  /// operation. Refuse gaps, duplicate revisions or a forged next cursor.
  static SyncPage validatePage(String workspace,String? cursor,Map<String,dynamic> result){
    final operations=result['operations'],next=result['next_cursor'];
    if(!syncIdentity.hasMatch(workspace)||result['workspace_id']!=workspace||operations is! List||operations.length>100)
      throw const FormatException('Invalid sync page');
    var expected=revision(cursor??'0');
    final rows=<Map<String,dynamic>>[],ids=<String>{};
    for(final item in operations){
      if(item is! Map<String,dynamic>||item['workspace_id']!=workspace||
          item['operation_id'] is! String||!syncIdentity.hasMatch(item['operation_id'] as String)||
          !ids.add(item['operation_id'] as String)||!accountSyncOperations.contains(item['operation_type'])||
          item['payload'] is! Map<String,dynamic>)throw const FormatException('Invalid remote operation');
      expected+=BigInt.one;
      if(revision(item['server_revision'])!=expected)throw const FormatException('Noncontiguous server revision');
      rows.add(item);
    }
    if(revision(next)!=expected)throw const FormatException('Remote cursor mismatch');
    return SyncPage(next as String,rows);
  }
}

/// The implementation must apply changes, deduplicate remote operations and
/// advance the cursor in one SQLite transaction. Conflicts must not be lost.
abstract class RemoteChangeStore {
  Future<String?> cursor(String workspaceId);
  Future<void> applyPage(String workspaceId, String? expectedCursor, SyncPage page);
}

class SyncEngine {
  SyncEngine(this.local, this.transport, this.remote,
      {Set<String>? allowedOperationTypes, this.authorize})
      : allowedOperationTypes = Set.unmodifiable(allowedOperationTypes ?? accountSyncOperations) {
    if (this.allowedOperationTypes.isEmpty ||
        !accountSyncOperations.containsAll(this.allowedOperationTypes)) {
      throw ArgumentError('Only account card creation and edits are supported');
    }
  }
  final Set<String> allowedOperationTypes;
  final Future<void> Function(DatabaseExecutor)? authorize;
  final LocalDatabase local;
  final SyncTransport transport;
  final RemoteChangeStore remote;
  bool _running = false;

  Future<void> synchronize(String workspaceId) async {
    if (!syncIdentity.hasMatch(workspaceId)) throw ArgumentError('Invalid workspace');
    if (_running) throw StateError('Synchronization already running');
    _running = true;
    try {
      final authorizeSession = authorize;
      if (authorizeSession != null) {
        await (await local.database).transaction((txn) => authorizeSession(txn));
      }
      // Bound one synchronization cycle so a continuous stream cannot
      // monopolize the background worker. Unsent rows remain durable.
      const pageSize=100,maxPages=10;
      for(var batch=0;batch<maxPages;batch++){
        final pending=await local.pendingOperations(workspaceId,limit:pageSize,operationTypes:allowedOperationTypes);
        for(final row in pending){
          final id=row['operation_id'] as String;
          if (!syncIdentity.hasMatch(id)) throw StateError('Invalid operation ID');
          final type = row['operation_type'] as String;
          final payload = jsonDecode(row['payload_json'] as String) as Map<String, dynamic>;
          validateAccountSyncCommand(type, payload);
          final revision = await transport.push(workspaceId, id, type, payload);
          await local.acknowledgeOperation(workspaceId, id, revision, authorize: authorize);
        }
        if(pending.length<pageSize)break;
      }
      var cursor=await remote.cursor(workspaceId);
      for(var batch=0;batch<maxPages;batch++){
        final page=await transport.pull(workspaceId,cursor);
        // Custom transports must obey exactly the same cursor and scope contract.
        try {
          SyncPage.validatePage(workspaceId, cursor, {
            'workspace_id': workspaceId,
            'operations': page.operations,
            'next_cursor': page.nextCursor,
          });
        } on FormatException {
          throw StateError('Invalid or nonadvancing remote page');
        }
        await remote.applyPage(workspaceId,cursor,page);
        cursor=page.nextCursor;
        if(page.operations.length<pageSize)break;
      }
    } finally {
      _running = false;
    }
  }
}
