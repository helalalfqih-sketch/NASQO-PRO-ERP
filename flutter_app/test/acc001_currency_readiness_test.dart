import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_master_catalog.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;

  late Directory dir;
  late LocalDatabase local;

  setUpAll(() async {
    dir = await Directory.systemTemp.createTemp('nasqo-acc001-curr-');
    await databaseFactory.setDatabasesPath(dir.path);
    local = LocalDatabase.instance;
    await local.database;
  });

  tearDownAll(() async {
    final db = await local.database;
    await db.close();
    if (dir.existsSync()) dir.deleteSync(recursive: true);
  });

  const expectedUsdSystemIds = <String>{
    'nasqo-system-usd-revenue',
    'nasqo-system-usd-inventory',
    'nasqo-system-usd-cost',
    'nasqo-system-usd-expense',
    'nasqo-system-usd-outputTax',
    'nasqo-system-usd-inputTax',
    'nasqo-system-usd-balanceVoucher',
    'nasqo-system-usd-cash',
    'nasqo-system-usd-opening',
    'nasqo-system-usd-adjustment',
    'nasqo-system-usd-cashbox-2',
  };

  test('saveCurrency + prepareForUse provisions all 11 USD system accounts and cashbox exactly once and stays restart-consistent', () async {
    const w = HybridLocalSnapshotAdapter.workspaceId;
    // Initial workspace readiness pass (mirrors first launch before adding USD).
    await HybridLocalSnapshotAdapter.readFromDevice(prepareForUse: true);
    final master = LocalMasterCatalog(local);

    await master.saveCurrency(w, 'acc001-usd-1', {
      'name': 'دولار',
      'symbol': 'USD',
      'nameSecondary': '',
      'ratePrimary': 0.00001,
      'rateSecondary': 0.00002,
    });

    // Matches hybrid_react_preview_screen.dart:461 prepareForUse: action == 'saveCurrency'
    final first = await HybridLocalSnapshotAdapter.readFromDevice(prepareForUse: true);
    final firstAccounts = (first['accounts'] as List).cast<Map<String, dynamic>>();
    final firstUsdIds = firstAccounts
        .map((a) => a['id'] as String)
        .where((id) => id.startsWith('nasqo-system-usd-'))
        .toList();
    expect(firstUsdIds.length, 11);
    expect(firstUsdIds.toSet(), expectedUsdSystemIds);

    final firstCashboxes = (first['cashboxes'] as List).cast<Map<String, dynamic>>();
    final firstUsdBoxes = firstCashboxes.where((b) => b['currencyCode'] == 'دولار').toList();
    expect(firstUsdBoxes.length, 1);
    expect(firstUsdBoxes.single['id'], 2);
    expect(firstUsdBoxes.single['name'], 'الصندوق الرئيسي — دولار');

    // Simulate idempotent retry and OS process restart readiness pass.
    await master.saveCurrency(w, 'acc001-usd-1', {
      'name': 'دولار',
      'symbol': 'USD',
      'nameSecondary': '',
      'ratePrimary': 0.00001,
      'rateSecondary': 0.00002,
    });
    final afterRestart = await HybridLocalSnapshotAdapter.readFromDevice(prepareForUse: true);
    expect(afterRestart['accounts'], first['accounts']);
    expect(afterRestart['cashboxes'], first['cashboxes']);
    expect(afterRestart['currencies'], first['currencies']);

    // Update existing USD currency rate: no duplicate accounts or cashboxes.
    final usd = (afterRestart['currencies'] as List)
        .cast<Map<String, dynamic>>()
        .firstWhere((c) => c['name'] == 'دولار');
    await master.saveCurrency(w, 'acc001-usd-2', {
      'id': usd['id'],
      'name': 'دولار',
      'symbol': 'USD',
      'nameSecondary': '',
      'ratePrimary': 530,
      'rateSecondary': 535,
    });
    final afterUpdate = await HybridLocalSnapshotAdapter.readFromDevice(prepareForUse: true);
    final updatedUsdIds = (afterUpdate['accounts'] as List)
        .cast<Map<String, dynamic>>()
        .map((a) => a['id'] as String)
        .where((id) => id.startsWith('nasqo-system-usd-'))
        .toList();
    expect(updatedUsdIds.length, 11);
    expect((afterUpdate['cashboxes'] as List).where((b) => b['currencyCode'] == 'دولار').length, 1);

    // Rejected invalid EUR currency creates zero system accounts or cashboxes.
    await expectLater(
      master.saveCurrency(w, 'acc001-eur-bad', {'name': 'يورو', 'ratePrimary': 0, 'rateSecondary': 1}),
      throwsArgumentError,
    );
    final afterBad = await HybridLocalSnapshotAdapter.readFromDevice(prepareForUse: true);
    expect(
      (afterBad['accounts'] as List).where((a) => (a['id'] as String).contains('-eur-')),
      isEmpty,
    );
    expect(
      (afterBad['cashboxes'] as List).where((b) => b['currencyCode'] == 'يورو'),
      isEmpty,
    );
  });
}
