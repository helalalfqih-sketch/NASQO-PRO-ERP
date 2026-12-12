import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_workspace_settings.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;
  final local = LocalDatabase.instance;
  final backup = LocalBackupRestore(local);
  late Database db;
  late Directory dir;
  const key = LocalWorkspaceSettings.stateKey;
  Future<void> write(String name, String payload) async {
    await db.insert('erp_state', {
      'stateKey': name,
      'payloadJson': payload,
      'updatedAt': '2026-01-01T00:00:00Z',
    }, conflictAlgorithm: ConflictAlgorithm.replace);
  }

  setUpAll(() async {
    dir = await Directory.systemTemp.createTemp('nasqo-settings-');
    await databaseFactory.setDatabasesPath(dir.path);
    db = await local.database;
  });
  setUp(() async {
    await db.delete('erp_state');
  });
  tearDownAll(() async {
    await db.close();
    await dir.delete(recursive: true);
  });

  test('legacy fields are isolated, including non-object metadata', () async {
    await write('settings', '{"companyName":"متجر","nextEntryNumber":"X","isDarkMode":true}');
    final state = await local.loadSnapshot();
    expect(state.companyName, 'متجر');
    expect(state.nextEntryNumber, isNull);
    expect(state.isDarkMode, isTrue);
    await write('settings', '[]');
    expect((await local.loadSnapshot()).companyName, isNull);
    await write('settings', '{');
    await write('hybridUiPreferences', '{"themeMode":"dark","favorites":1}');
    final clean = await local.loadSnapshot();
    expect(clean.uiPreferences['themeMode'], 'dark');
    expect(clean.uiPreferences.containsKey('favorites'), isFalse);
  });

  test('unreadable fiscal settings permit display, never startup writes', () async {
    for (final raw in ['{','[]','null','{"closedUntilDate":"2026-02-30"}',
        '{"referenceDefaults":{"systemCashboxes":"bad"}}','{"defaultCurrency":"??"}']) {
      await write(key, raw);
      final before = await backup.exportNative();
      final snapshot = await HybridLocalSnapshotAdapter.readFromDevice(prepareForUse: true);
      expect(snapshot['workspace']['settingsRecovery'], 'blocked', reason: raw);
      await expectLater(LocalWorkspaceSettings.assertDateNotClosed(db, '2027-01-01'),
          throwsStateError, reason: raw);
      await expectLater(LocalWorkspaceSettings(local).save(
          'local-erp-workspace', {'companyName':'أخرى'}), throwsStateError);
      expect(await backup.exportNative(), orderedEquals(before));
    }
  });

  test('a bad preference cannot clear a valid fiscal lock or other data', () async {
    await write(key, '{"closedUntilDate":"2026-12-01","companyName":"الشركة","userPreferences":3}');
    final before = await backup.exportNative();
    final snapshot = await HybridLocalSnapshotAdapter.readFromDevice(prepareForUse: true);
    final workspace = snapshot['workspace'] as Map;
    expect(workspace['companyName'], 'الشركة');
    expect(workspace.containsKey('userPreferences'), isFalse);
    expect(workspace['settingsRecovery'], 'preferences');
    await expectLater(LocalWorkspaceSettings.assertDateNotClosed(db, '2026-12-01'),
        throwsA(predicate((e) => e.toString().contains('مغلقة'))));
    await LocalWorkspaceSettings.assertDateNotClosed(db, '2026-12-02');
    expect(await backup.exportNative(), orderedEquals(before));
  });

  test('an unresolved binding or invalid marker cannot trigger reprovisioning', () async {
    await write(key, '{"closedUntilDate":"2026-12-01"}');
    for (final entry in {
      'invoice_posting_roles_v1': '{"sar":{"revenue":"missing"}}',
      'automatic_stock_readiness_v1': '[]',
      'automatic_reference_defaults_v1': '{',
    }.entries) {
      await write(entry.key, entry.value);
      final before = await backup.exportNative();
      final data = await HybridLocalSnapshotAdapter.readFromDevice(prepareForUse: true);
      expect(data['workspace']['settingsRecovery'], 'blocked');
      expect(data['workspace']['closedUntilDate'], '2026-12-01');
      await expectLater(LocalWorkspaceSettings.requireReadable(db), throwsStateError);
      expect(await backup.exportNative(), orderedEquals(before));
      await db.delete('erp_state', where:'stateKey = ?', whereArgs:[entry.key]);
    }
  });

  test('a pristine installation cannot inherit enrollment from a backup', () async {
    await write('sync_workspace_binding', '{"workspaceId":"remote"}');
    final archive = await File('${dir.path}/bound.back').writeAsBytes(await backup.exportNative());
    final source = await backup.inspect(archive, 'bound.back');
    await db.delete('erp_state');
    final before = await backup.exportNative();
    await expectLater(backup.restoreNative(source), throwsStateError);
    expect(await backup.exportNative(), orderedEquals(before));
  });

  test('damaged native restore rolls back, valid lock survives restore and reopen', () async {
    await write(key, '{"closedUntilDate":"broken"}');
    final corrupt = await File('${dir.path}/bad.back').writeAsBytes(await backup.exportNative());
    await write(key, jsonEncode({'closedUntilDate':'2026-12-01','companyName':'آمن'}));
    final clean = await backup.exportNative();
    final good = await File('${dir.path}/good.back').writeAsBytes(clean);
    final lease = sha256.convert(clean).toString();
    await expectLater(backup.restoreNative(await backup.inspect(corrupt,'bad.back'),
        replacementSha:lease), throwsStateError);
    expect(await backup.exportNative(), orderedEquals(clean));
    await write(key, '{}');
    await backup.restoreNative(await backup.inspect(good,'good.back'),
        replacementSha:sha256.convert(await backup.exportNative()).toString());
    final path = db.path;
    await db.close();
    db = await openDatabase(path);
    expect((await LocalWorkspaceSettings.read(db))['companyName'], 'آمن');
    await expectLater(LocalWorkspaceSettings.assertDateNotClosed(db,'2026-12-01'), throwsStateError);
    await LocalWorkspaceSettings.assertDateNotClosed(db,'2026-12-02');
  });
}
