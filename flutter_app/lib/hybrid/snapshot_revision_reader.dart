import 'dart:convert';
import 'dart:math';
import 'package:crypto/crypto.dart';
import 'package:sqflite/sqflite.dart';

/// A conditional read of the existing complete snapshot, without retaining a
/// native snapshot cache. A zero delta skips the domain reads and allocations.
/// Cold reads and changed databases deliberately retain the existing reader.
class SnapshotRevisionReader {
  Database? _connection;
  String _epoch = '';

  static final revisionPattern = RegExp(r'^[a-f0-9]{64}$');

  Future<String> _revision(Transaction txn, String workspaceId) async {
    // data_version observes OTHER connections; total_changes observes this
    // connection, including deletes and rolled-back writes (a safe cache miss).
    final external = (await txn.rawQuery('PRAGMA data_version')).single.values.single;
    final local = (await txn.rawQuery('SELECT total_changes() AS changes')).single['changes'];
    if (external is! int || local is! int) {
      throw StateError('SQLite revision unavailable');
    }
    return sha256.convert(utf8.encode('$_epoch|$workspaceId|$external|$local')).toString();
  }

  Future<Map<String, dynamic>> read({
    required Database database,
    required String workspaceId,
    String? knownRevision,
    Future<void> Function(Transaction)? prepare,
    required Future<Map<String, dynamic>> Function(Transaction) readSnapshot,
  }) async {
    if (workspaceId != 'local-erp-workspace' ||
        (knownRevision != null && !revisionPattern.hasMatch(knownRevision))) {
      throw ArgumentError('Invalid conditional snapshot request');
    }
    return database.transaction((txn) async {
      if (!identical(_connection, database)) {
        _connection = database;
        final random = Random.secure();
        _epoch = List.generate(24, (_) => random.nextInt(256)
            .toRadixString(16).padLeft(2, '0')).join();
      }
      // Preserve the existing startup/readiness contract and include its
      // first-use writes in the token returned with the resulting snapshot.
      if (prepare != null) await prepare(txn);
      final revision = await _revision(txn, workspaceId);
      if (knownRevision == revision) {
        return {'workspaceId': workspaceId, 'revision': revision, 'unchanged': true};
      }
      final snapshot = await readSnapshot(txn);
      if (snapshot['workspaceId'] != workspaceId ||
          await _revision(txn, workspaceId) != revision) {
        throw StateError('Snapshot changed during its read transaction');
      }
      return {'workspaceId': workspaceId, 'revision': revision,
        'unchanged': false, 'snapshot': snapshot};
    });
  }
}
