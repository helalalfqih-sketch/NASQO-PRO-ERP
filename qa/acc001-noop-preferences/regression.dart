import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/hybrid_read_only_protocol.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/services/local_account_commands.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

const workspace = 'local-erp-workspace';
const preferenceKey = 'hybridUiPreferences';
const seededTimestamp = '2026-01-01T00:00:00.000Z';
const initialPreferences = <String, dynamic>{
  'themeMode': 'light',
  'extendedSettings': <String, dynamic>{'useTwoDecimals': true},
};

Future<void> isolated(Future<void> Function(LocalDatabase, Database) run) async {
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;
  final dir = await Directory.systemTemp.createTemp('nasqo-acc001-pref-replay-');
  await databaseFactory.setDatabasesPath(dir.path);
  final local = LocalDatabase.instance;
  try {
    final db = await local.database;
    final accounts = LocalAccountCommands(local);
    await accounts.save(workspace, 'qa_valid_account', {
      'name': 'Synthetic protected account', 'category': 'clients',
      'currency': 'ريال', 'openingBalance': 0,
      'creditLimit': 12.3456789, 'isCashAccount': false,
    });
    await local.saveUiPreferences(initialPreferences);
    // Deterministic synthetic fixture age. Never edit captured evidence.
    await db.update('erp_state', {'updatedAt': seededTimestamp},
        where: 'stateKey = ?', whereArgs: [preferenceKey]);
    await run(local, db);
  } finally {
    final db = await local.database;
    if (db.isOpen) await db.close();
    await dir.delete(recursive: true);
  }
}

HybridReadOnlyProtocol protocol(LocalDatabase local) => HybridReadOnlyProtocol(
  readSnapshot: () => HybridLocalSnapshotAdapter.readFromDevice(),
  saveUiPreferences: local.saveUiPreferences,
);

Future<Map<String, dynamic>> send(HybridReadOnlyProtocol endpoint,
    String id, Map<String,dynamic> preferences) async =>
    jsonDecode(await endpoint.handle(jsonEncode({
      'protocolVersion': '1.0.0', 'kind': 'request',
      'requestId': id, 'action': 'saveUiPreferences',
      'payload': {'preferences': preferences},
    }))) as Map<String,dynamic>;

Future<Map<String,Object?>> preference(Database db) async =>
    (await db.query('erp_state', where:'stateKey = ?',
        whereArgs:[preferenceKey])).single;

Future<void> integrity(Database db) async {
  expect((await db.rawQuery('PRAGMA integrity_check')).single.values.single,'ok');
  expect(await db.rawQuery('PRAGMA foreign_key_check'),isEmpty);
}

void main() {
  test('ACC001 replay preserves the entire persisted state and timestamp after reopen', () async {
    await isolated((local, db) async {
      final backup = LocalBackupRestore(local);
      final before = await backup.exportNative();
      final row = await preference(db);
      expect(row['updatedAt'],seededTimestamp);
      await db.close();
      final reopened = await local.database;
      final bridge = protocol(local);
      for (final id in ['noop-one','noop-two']) {
        final reply = await send(bridge,id,{'themeMode':'light'});
        expect(reply['ok'],true);
        expect(reply['requestId'],id);
        expect(reply['action'],'saveUiPreferences');
      }
      expect(await preference(reopened),row,
        reason:'ACC001_NOOP_TIMESTAMP_CHANGED');
      expect(await backup.exportNative(),orderedEquals(before));
      await integrity(reopened);
      await reopened.close();
      final finalDb = await local.database;
      expect(await preference(finalDb),row);
      expect(await backup.exportNative(),orderedEquals(before));
      await integrity(finalDb);
    });
  });
  test('ACC001 legitimate preference changes persist and invalid inputs cannot mutate the store', () async {
    await isolated((local,db) async {
      final protected = <String,List<Map<String,Object?>>>{};
      for(final table in ['accounts','ledger_entries','journal_lines','stock_movements']) {
        protected[table] = await db.query(table);
      }
      final bridge = protocol(local);
      final changed = await send(bridge,'valid-change',{'themeMode':'dark'});
      expect(changed['ok'],true);
      expect(changed['requestId'],'valid-change');
      final row = await preference(db);
      expect(jsonDecode(row['payloadJson'] as String),
        {...initialPreferences,'themeMode':'dark'});
      expect(row['updatedAt'],isNot(seededTimestamp));
      final backup = LocalBackupRestore(local);
      final beforeRejected = await backup.exportNative();
      for(final invalid in <Map<String,dynamic>>[
        {'themeMode':'unknown'}, {'creditLimit':0}, {'favorites':'not-a-list'}
      ]) {
        final response = await send(bridge,'invalid-pref',invalid);
        expect(response['ok'],false);
        expect(response['requestId'],'invalid-pref');
        expect(response['error']['code'],'VALIDATION_ERROR');
        expect(await backup.exportNative(),orderedEquals(beforeRejected));
      }
      for(final entry in protected.entries) {
        expect(await db.query(entry.key),entry.value);
      }
      await db.close();
      final reopened = await local.database;
      expect(await preference(reopened),row);
      expect(await backup.exportNative(),orderedEquals(beforeRejected));
      await integrity(reopened);
    });
  });
  test('ACC001 existing cleanup of malformed stored preferences remains active', () async {
    await isolated((local,db) async {
      await db.update('erp_state',{
        'payloadJson':'{"themeMode":"light","favorites":1}',
        'updatedAt':seededTimestamp,
      },where:'stateKey = ?',whereArgs:[preferenceKey]);
      final response = await send(protocol(local),'repair',{'themeMode':'light'});
      expect(response['ok'],true);
      final row=await preference(db);
      expect(jsonDecode(row['payloadJson'] as String),{'themeMode':'light'});
      expect(row['updatedAt'],isNot(seededTimestamp));
      await integrity(db);
    });
  });
}
