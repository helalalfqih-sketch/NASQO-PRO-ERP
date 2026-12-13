import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/services/legacy_operational_restore.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_document_commands.dart';
import 'package:nasqo_pro_erp/services/local_workspace_settings.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;

  test('FISC-001 (QA regression): unified JSON restore preserves closedUntilDate, blocks auto-opening on closed date, and rejects writes after reopen', () async {
    final dir = await Directory.systemTemp.createTemp('nasqo-fisc-json-restore-');
    await databaseFactory.setDatabasesPath(dir.path);
    final local = LocalDatabase.instance;
    final db = await local.database;

    try {
      // Independent calendar oracle: Aden is UTC+03 year-round. Keep the
      // fixture on the business day even when CI is still on yesterday UTC.
      final today = DateTime.now().toUtc().add(const Duration(hours: 3))
          .toIso8601String().substring(0, 10);
      final backupJson = {
        'format': 'nasqo-unified-sqlite-export-v2',
        'version': 2,
        'workspace': {
          'companyName': 'شركة اختبار الإقفال',
          'defaultCurrency': 'ريال',
          'closedUntilDate': today,
        },
        'currencies': [
          {'id': 1, 'name': 'ريال', 'symbol': 'ر.ي', 'ratePrimary': 1, 'rateSecondary': 1, 'isBase': true},
        ],
        'accountGroups': [],
        'cashboxes': [],
        'warehouses': [
          {'id': 'wh_json_1', 'name': 'المخزن الرئيسي', 'details': '', 'isDefault': true},
        ],
        'accounts': [
          {
            'id': 'acc_json_supp',
            'name': 'مورد JSON',
            'category': 'purchases',
            'currency': 'ريال',
            'openingBalance': 0,
            'openingDirection': 'credit',
            'creditLimit': 0,
            'codeNumber': 1,
            'isCashAccount': false,
          },
          {
            'id': 'acc_json_cash',
            'name': 'صندوق JSON',
            'category': 'shop',
            'currency': 'ريال',
            'openingBalance': 0,
            'openingDirection': 'debit',
            'creditLimit': 0,
            'codeNumber': 2,
            'isCashAccount': true,
          },
        ],
        'inventory': [
          {
            'id': 'item_json_1',
            'name': 'صنف تاريخي',
            'unit': 'حبة',
            'quantity': 1,
            'avgCost': 10,
            'warehouseId': 'wh_json_1',
            'currencyCode': 'ريال',
            'sku': 'SKU-J1',
          },
        ],
        'ledger': [
          {
            'id': 'hist_buy_1',
            'accountId': 'acc_json_supp',
            'accountName': 'مورد JSON',
            'kind': 'invoice',
            'typeLabel': 'فاتورة شراء',
            'payment': 'credit',
            'direction': 'credit',
            'amount': 10,
            'currency': 'ريال',
            'exchangeRate': 1,
            'warehouseId': 'wh_json_1',
            'warehouseName': 'المخزن الرئيسي',
            'entryNumber': 1,
            'entryDate': today,
            'invoiceContent': 'items',
            'postingStatus': 'posted',
            'deleted': false,
            'lines': [
              {
                'lineKind': 'item',
                'inventoryItemId': 'item_json_1',
                'warehouseId': 'wh_json_1',
                'itemName': 'صنف تاريخي',
                'quantity': 1,
                'price': 10,
                'total': 10,
                'unit': 'حبة',
                'unitNum': 1,
              },
            ],
          },
        ],
        'stockTransfers': [],
        'priceOffers': [],
      };

      final backupFile = File('${dir.path}/fisc-lock-backup.json');
      await backupFile.writeAsBytes(utf8.encode(jsonEncode(backupJson)));
      final backup = LocalBackupRestore(local);
      final candidate = await backup.inspect(backupFile, 'fisc-lock-backup.json');
      expect((candidate.meta['workspace'] as Map)['closedUntilDate'], today);

      await LegacyOperationalRestore(local).activate(candidate, prepareForUse: true);

      // Verify via independent fresh SQLite reader:
      // 1) closedUntilDate survived restore and reopen
      // 2) historical invoice preserved
      // 3) NO automatic-opening-* ledger or journal entry was posted in the closed period!
      final reader = await databaseFactoryFfi.openDatabase(
        db.path,
        options: OpenDatabaseOptions(readOnly: true, singleInstance: false),
      );
      try {
        final settings = await LocalWorkspaceSettings.read(reader);
        expect(settings['closedUntilDate'], today);

        final autoOpenings = await reader.query(
          'ledger_entries',
          where: "id LIKE 'automatic-opening-%'",
        );
        expect(autoOpenings, isEmpty, reason: 'Must not post new automatic opening entry inside closed period');

        final autoJournals = await reader.query(
          'journal_entries',
          where: "id LIKE 'automatic-opening-%'",
        );
        expect(autoJournals, isEmpty, reason: 'Must not post new automatic opening journal inside closed period');

        final hist = await reader.query('ledger_entries', where: 'id = ?', whereArgs: ['hist_buy_1']);
        expect(hist.length, 1);
      } finally {
        await reader.close();
      }

      // 4) New financial posting on the closed date MUST be rejected!
      final docs = LocalDocumentCommands(local);
      await expectLater(
        docs.post('local-erp-workspace', 'op-after-json-restore', {
          'id': 'vch-after-restore-closed',
          'accountId': 'acc_json_supp',
          'counterpartAccountId': 'acc_json_cash',
          'kind': 'voucher',
          'direction': 'debit',
          'payment': 'cash',
          'currency': 'ريال',
          'amount': 5.0,
          'entryNumber': 99,
          'entryDate': today,
          'typeLabel': 'سند صرف',
        }),
        throwsA(isA<StateError>().having((e) => e.message, 'message', contains('فترة مالية مغلقة'))),
      );

      // 5) Full round-trip: export .back from this closed-period restored state, inspect, and restore cleanly!
      final exportedBackFile = File('${dir.path}/exported-closed.back');
      await exportedBackFile.writeAsBytes(await backup.exportNative());
      final backCandidate = await backup.inspect(exportedBackFile, 'exported-closed.back');
      await backup.restoreNative(
        backCandidate,
        replacementSha: backCandidate.sha,
        prepareForUse: true,
      );

      final readerAfterBack = await databaseFactoryFfi.openDatabase(
        db.path,
        options: OpenDatabaseOptions(readOnly: true, singleInstance: false),
      );
      try {
        final settingsAfterBack = await LocalWorkspaceSettings.read(readerAfterBack);
        expect(settingsAfterBack['closedUntilDate'], today);
        final histAfterBack = await readerAfterBack.query('ledger_entries', where: 'id = ?', whereArgs: ['hist_buy_1']);
        expect(histAfterBack.length, 1);
      } finally {
        await readerAfterBack.close();
      }
    } finally {
      await db.close();
      if (dir.existsSync()) dir.deleteSync(recursive: true);
    }
  });
}
