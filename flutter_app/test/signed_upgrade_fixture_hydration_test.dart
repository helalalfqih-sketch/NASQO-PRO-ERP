import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/services/legacy_operational_restore.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_erp_records.dart';
import 'package:nasqo_pro_erp/services/local_master_catalog.dart';
import 'package:nasqo_pro_erp/services/local_workspace_readiness.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

final verifier = p.join('..', 'scripts', 'verify-android-upgrade-data.py');

Future<String> runVerifier(List<String> args) async {
  final run = await Process.run('python3', [verifier, ...args]);
  expect(run.exitCode, 0, reason: '${run.stdout}\n${run.stderr}');
  return run.stdout as String;
}

Future<Map<String, dynamic>> verify(String db, String manifest) async =>
    jsonDecode(await runVerifier(['verify-pre', db, manifest]))
        as Map<String, dynamic>;

Future<Map<String, List<String>>> rows(Database db, Set<String> tables) async =>
    {
      for (final table in tables)
        table: (await db.query(table)).map(jsonEncode).toList()..sort(),
    };

Future<Set<String>> fixtureTables(String manifest) async {
  final value = jsonDecode(await File(manifest).readAsString()) as Map;
  final tables = (value['canonicalRecords'] as Map).keys.cast<String>().toSet();
  expect(tables, hasLength(26));
  return tables;
}

void main() {
  test('operational v10 hydrates twice without changing any persisted record',
      () async {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
    final dir = await Directory.systemTemp.createTemp('nasqo-signed-upgrade-');
    addTearDown(() => dir.delete(recursive: true));
    await databaseFactory.setDatabasesPath(dir.path);
    final local = LocalDatabase.instance;
    // Create using LocalDatabase's production onCreate, as the baseline app does.
    final db = await local.database;
    addTearDown(db.close);
    final manifest = p.join(dir.path, 'operational.json');
    await runVerifier(['seed', db.path, manifest]);
    final tables = await fixtureTables(manifest);
    final before = await verify(db.path, manifest);
    expect(before['fixtureScenario'], 'operational');
    expect(before['journalBalancedMinor'], 962500);
    final exactRows = await rows(db, tables);

    for (var attempt = 0; attempt < 2; attempt++) {
      final snapshot =
          await HybridLocalSnapshotAdapter.readFromDevice(prepareForUse: true);
      expect(snapshot['backupReview'], isNot(true));
      expect(snapshot['capabilities']['localDocumentPosting'], isTrue);
      final ledger = (snapshot['ledger'] as List).cast<Map<String, dynamic>>();
      final sale = ledger.singleWhere((row) => row['id'] == 'inv_sale_1');
      final purchase = ledger.singleWhere((row) => row['id'] == 'inv_pur_1');
      expect(sale['netBeforeTax'], 2000);
      expect(sale['stockCostMinor'], 200000);
      expect(sale['journalLines'], hasLength(4));
      expect((sale['returnableLines'] as List).single['quantity'], 5);
      expect(purchase['stockCostMinor'], 500000);
      final inventory =
          (snapshot['inventory'] as List).cast<Map<String, dynamic>>();
      final cartons = inventory.singleWhere((row) => row['id'] == 'item_2');
      expect(cartons['unit2'], 'حبة');
      expect(cartons['count2'], 12);
    }
    expect(await rows(db, tables), exactRows);
    expect(await verify(db.path, manifest), before);

    // The preserved workspace must deny catalog mutation without changing
    // even outbox or idempotency rows. Use the production records service.
    final records = LocalErpRecords(local);
    final fixtures = jsonDecode(await File('../tests/fixtures/erp-crud.json').readAsString()) as Map;
    final employee = {...fixtures['employees'] as Map<String, dynamic>, 'name': 'QA-CRUD-Employee'};
    await expectLater(
      records.save('local-erp-workspace', 'qa-crud-denied', [
        {'collection': 'employees', 'record': employee, 'expectedRevision': 0},
      ]),
      throwsA(isA<StateError>().having((e) => e.message, 'message',
          'Catalog changes require a local-only workspace')),
    );
    expect(await rows(db, tables), exactRows);

    // Reseed a disposable copy of the installed schema, never the live fixture.
    final crudPath = p.join(dir.path, 'crud.db');
    await db.execute('VACUUM INTO ?', [crudPath]);
    final crudManifest = p.join(dir.path, 'crud.json');
    await runVerifier(['seed', crudPath, crudManifest, '--scenario', 'local-crud']);
    final crud = await databaseFactory.openDatabase(
      crudPath, options: OpenDatabaseOptions(singleInstance: false));
    addTearDown(crud.close);
    expect(await crud.query('sync_state'), isEmpty);
    expect(await crud.query('sync_inbox'), isEmpty);
    expect(await crud.query('sync_conflicts'), isEmpty);
    expect(await crud.query('inventory_items'), hasLength(4));
    await crud.transaction((tx) => LocalMasterCatalog.requireLocal(tx, 'local-erp-workspace'));
    expect((await verify(crud.path, crudManifest))['journalBalancedMinor'], 962500);
    expect(await rows(db, tables), exactRows);

    // The review case uses a separate database with an explicit review marker.
    // It never activates a backup on the operational database above.
    final reviewPath = p.join(dir.path, 'review.db');
    await db.execute('VACUUM INTO ?', [reviewPath]);
    final review = await databaseFactory.openDatabase(
      reviewPath,
      options: OpenDatabaseOptions(singleInstance: false),
    );
    addTearDown(review.close);
    final reviewManifest = p.join(dir.path, 'review.json');
    await runVerifier(
        ['seed', review.path, reviewManifest, '--scenario', 'backup-review']);
    final reviewBefore = await verify(review.path, reviewManifest);
    expect(reviewBefore['fixtureScenario'], 'backup-review');
    final reviewRows = await rows(review, await fixtureTables(reviewManifest));
    expect(reviewRows.values.every((table) => table.isNotEmpty), isTrue);

    final archive = File(p.join(dir.path, 'original.back'));
    final bytes = await LegacyOperationalRestore.original(review);
    await archive.writeAsBytes(bytes!);
    final candidate =
        await LocalBackupRestore(local).inspect(archive, 'original.back');
    expect(candidate.unified, isTrue);
    expect(candidate.collections['ledger']!.single['id'], 'legacy-inv-1');

    for (var attempt = 0; attempt < 2; attempt++) {
      final snapshot = await review.transaction((tx) async {
        await LocalWorkspaceReadiness.prepare(tx, local);
        return HybridLocalSnapshotAdapter.readInTransaction(tx, local);
      });
      expect(snapshot['backupReview'], isTrue);
      expect(snapshot['capabilities']['readOnlyFinancial'], isTrue);
      expect(snapshot['capabilities']['localDocumentPosting'], isNot(true));
      expect((snapshot['ledger'] as List).single['id'], 'legacy-inv-1');
    }
    await expectLater(
      review.transaction((tx) => LocalDatabase.requireLiveWorkspace(tx)),
      throwsStateError,
    );
    expect(await rows(review, tables), reviewRows);
    expect(await verify(review.path, reviewManifest), reviewBefore);
    expect(await rows(db, tables), exactRows);
  });
}
