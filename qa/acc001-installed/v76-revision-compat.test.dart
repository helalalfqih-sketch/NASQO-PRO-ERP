import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/snapshot_revision_reader.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'acc001_noop_preferences_test.dart' as original;

void main() {
  test('V76 exact PR75 revision reader retains real native no-op and invalidates legitimate change', () async {
    await original.isolated((local, db) async {
      final reader = SnapshotRevisionReader();
      Future<Map<String,dynamic>> read([String? revision]) => reader.read(
        database: db, workspaceId: original.workspace, knownRevision: revision,
        readSnapshot: (t) async => {
          'workspaceId': original.workspace,
          'preferences': jsonDecode((await t.query('erp_state', where:'stateKey = ?', whereArgs:[original.preferenceKey])).single['payloadJson'] as String),
        },
      );
      final initial = await read();
      expect(initial['unchanged'], false);
      final token = initial['revision'] as String;
      final before = await LocalBackupRestore(local).exportNative();
      final initialRow = await original.preference(db);
      final noOp = await original.send(original.protocol(local),'v76-noop',{'themeMode':'light'});
      expect(noOp['ok'], true);
      expect(await original.preference(db),initialRow);
      expect(await LocalBackupRestore(local).exportNative(), orderedEquals(before));
      expect(await read(token), {'workspaceId': original.workspace,'revision':token,'unchanged':true});
      final legitimate = await original.send(original.protocol(local),'v76-change',{'themeMode':'dark'});
      expect(legitimate['ok'], true);
      final changed = await read(token);
      expect(changed['unchanged'],false);
      expect(changed['revision'], isNot(token));
      expect(changed['snapshot']['preferences'],{...original.initialPreferences,'themeMode':'dark'});
      await original.integrity(db);
      print('V76 conditional revision compatibility: exact preference row, backup and token unchanged on no-op; legitimate change invalidates');
    });
  });
}
