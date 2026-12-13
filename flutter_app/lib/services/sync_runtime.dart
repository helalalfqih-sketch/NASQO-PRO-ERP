import 'package:firebase_auth/firebase_auth.dart';
import 'package:sqflite/sqflite.dart' show DatabaseExecutor;
import 'firebase_sync_auth.dart';
import 'http_sync_transport.dart';
import 'local_database.dart';
import 'remote_account_applier.dart';
import 'sqlite_remote_change_store.dart';
import 'sync_engine.dart';

class SyncRuntime {
  static bool _running = false;
  static Future<void> run(String workspaceId, String expectedUid) async {
    if (_running) throw StateError('Sync already running');
    _running = true;
    try {
      await FirebaseSyncAuth.initialize();
      if (FirebaseAuth.instance.currentUser?.uid != expectedUid ||
          expectedUid.isEmpty || workspaceId.isEmpty) {
        throw StateError('Workspace session mismatch');
      }
      const endpoint = String.fromEnvironment('NASQO_SYNC_ENDPOINT');
      if (endpoint.isEmpty) throw StateError('Sync endpoint not configured');
      final local = LocalDatabase.instance;
      final db = await local.database;
      bool active() => FirebaseAuth.instance.currentUser?.uid == expectedUid;
      Future<void> authorize(DatabaseExecutor txn) =>
          requireSyncEnrollment(txn, workspaceId, active);
      final transport = HttpSyncTransport(Uri.parse(endpoint), () async {
        final token = await FirebaseSyncAuth.token(expectedUid: expectedUid);
        await db.transaction((txn) => authorize(txn));
        return token;
      });
      final remote = SqliteRemoteChangeStore(local, applyRemoteAccount, sessionCurrent: active);
      await SyncEngine(local, transport, remote, authorize: authorize).synchronize(workspaceId);
    } finally {
      _running = false;
    }
  }
}
