import 'dart:convert';
import 'dart:io';
import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:nasqo_pro_erp/models/erp_models.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/services/accounting_engine.dart';
import 'package:nasqo_pro_erp/services/legacy_history_reports.dart';
import 'package:nasqo_pro_erp/services/legacy_operational_restore.dart';
import 'package:nasqo_pro_erp/services/local_account_commands.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_document_commands.dart';
import 'package:nasqo_pro_erp/services/local_stock_catalog.dart';

void main() {
  test('V14.2 Android unknown currencies stay isolated across replacement, review, reports and additive card rejection', () async {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
    final dir = await Directory.systemTemp.createTemp('nasqo_v142_android_');
    await databaseFactory.setDatabasesPath(dir.path);
    final local = LocalDatabase.instance;
    final db = await local.database;
    final backup = LocalBackupRestore(local);
    final restore = LegacyOperationalRestore(local);
    const workspace = 'local-erp-workspace';

    try {
      // 1. Occupied workspace with a valid live SAR voucher before replacement
      final liveClientId = await LocalAccountCommands(local).save(
        workspace,
        'live-sar-acc',
        {'name': 'حساب حي سابق', 'category': 'clients', 'currency': 'ريال'},
      );
      final liveOffsetId = await LocalAccountCommands(local).save(
        workspace,
        'live-sar-offset',
        {'name': 'مبيعات حية', 'category': 'sales', 'currency': 'ريال'},
      );
      await LocalDocumentCommands(local).post(workspace, 'live-doc-1', {
        'accountId': liveClientId,
        'counterpartAccountId': liveOffsetId,
        'kind': 'voucher',
        'direction': 'debit',
        'payment': 'balance',
        'currency': 'ريال',
        'entryNumber': 1,
        'entryDate': '2026-12-01',
        'amount': 500,
      });

      final beforeSafetyCopy = await backup.replacementBackup();
      expect(beforeSafetyCopy, isNotNull);
      final replacementLease = sha256.convert(beforeSafetyCopy!).toString();

      // 2. Additive Android card imports must reject unknown/unregistered currencies atomically
      await expectLater(
        LocalAccountCommands(local).importCards(workspace, 'v142-bad-acc-cards', [
          {'name': 'عميل صالح', 'phone': '', 'category': 'clients', 'currency': 'ريال', 'openingBalance': 0, 'openingDirection': 'debit'},
          {'name': 'عميل مرفوض', 'phone': '', 'category': 'clients', 'currency': 'عملة غير معرّفة (99)', 'openingBalance': 0, 'openingDirection': 'debit'},
        ]),
        throwsArgumentError,
      );
      await expectLater(
        LocalStockCatalog(local).importItems(workspace, 'v142-bad-stock-cards', [
          {'name': 'صنف صالح', 'unit': 'حبة', 'currencyCode': 'ريال'},
          {'name': 'صنف مرفوض', 'unit': 'حبة', 'currencyCode': 'عملة غير معرّفة (99)'},
        ], 'insert-only'),
        throwsArgumentError,
      );
      expect(await backup.exportNative(), orderedEquals(beforeSafetyCopy));

      // 3. Build an isolated Legacy SQLite archive containing known SAR/USD and unknown currencies (99, NULL, group 99)
      final legacyFile = File('${dir.path}/v142_legacy.back');
      final src = await databaseFactoryFfi.openDatabase(legacyFile.path);
      await src.execute('CREATE TABLE currencies(id INTEGER PRIMARY KEY, name TEXT, amount REAL)');
      await src.execute('CREATE TABLE boxes(id INTEGER PRIMARY KEY, name TEXT, cur INTEGER)');
      await src.execute('CREATE TABLE cboxes(id INTEGER PRIMARY KEY, name TEXT, details TEXT, state INTEGER, cur INTEGER, type INTEGER, ord INTEGER)');
      await src.execute('CREATE TABLE customers(id INTEGER PRIMARY KEY, name TEXT, type INTEGER, lim REAL)');
      await src.execute('CREATE TABLE stores(id INTEGER PRIMARY KEY, name TEXT)');
      await src.execute('CREATE TABLE products(id INTEGER PRIMARY KEY, name TEXT, unit TEXT, price REAL, price2 REAL, cur INTEGER)');
      await src.execute('CREATE TABLE input_move(id INTEGER PRIMARY KEY, per_id INTEGER, dain REAL, madin REAL, cur INTEGER, bill_type INTEGER, year INTEGER, month INTEGER, day INTEGER, curprice REAL, cboxid INTEGER)');
      await src.execute('CREATE TABLE bill_details(id INTEGER PRIMARY KEY, bill_id INTEGER, prod_id INTEGER, store_id INTEGER, amount REAL, price REAL, total REAL, unitnum INTEGER, bonus REAL)');
      await src.insert('currencies', {'id': 1, 'name': 'ريال', 'amount': 1});
      await src.insert('currencies', {'id': 2, 'name': 'دولار', 'amount': 3.75});
      await src.insert('boxes', {'id': 1, 'name': 'العملاء', 'cur': 1});
      await src.insert('boxes', {'id': 2, 'name': 'الموردون دولار', 'cur': 2});
      await src.insert('boxes', {'id': 9, 'name': 'ذمم تاريخية 99', 'cur': 99});
      await src.insert('cboxes', {'id': 1, 'name': 'صندوق الريال', 'details': '', 'state': 1, 'cur': 1, 'type': 1, 'ord': 1});
      await src.insert('customers', {'id': 1, 'name': 'عميل ريال', 'type': 1, 'lim': 0});
      await src.insert('customers', {'id': 2, 'name': 'مورد دولار', 'type': 2, 'lim': 0});
      await src.insert('customers', {'id': 3, 'name': 'حساب مجهول 99', 'type': 9, 'lim': 0});
      await src.insert('stores', {'id': 1, 'name': 'المخزن الرئيسي'});
      await src.insert('products', {'id': 1, 'name': 'صنف تاريخي', 'unit': 'حبة', 'price': 100, 'price2': 60, 'cur': 1});
      for (final m in [
        {'id': 1, 'per_id': 1, 'dain': 200, 'madin': 0, 'cur': 1, 'bill_type': 2, 'cboxid': 0},
        {'id': 2, 'per_id': 1, 'dain': 0, 'madin': 50, 'cur': 1, 'bill_type': 1, 'cboxid': 1},
        {'id': 3, 'per_id': 1, 'dain': 900, 'madin': 0, 'cur': 99, 'bill_type': 2, 'cboxid': 1},
        {'id': 4, 'per_id': 1, 'dain': 0, 'madin': 450, 'cur': null, 'bill_type': 1, 'cboxid': 1},
        {'id': 5, 'per_id': 2, 'dain': 0, 'madin': 80, 'cur': 2, 'bill_type': 3, 'cboxid': 0},
        {'id': 6, 'per_id': 3, 'dain': 125, 'madin': 0, 'cur': 1, 'bill_type': 1, 'cboxid': 0},
      ]) {
        await src.insert('input_move', {...m, 'year': 2026, 'month': 12, 'day': 10, 'curprice': 1});
      }
      await src.insert('bill_details', {'id': 1, 'bill_id': 1, 'prod_id': 1, 'store_id': 1, 'amount': 2, 'price': 100, 'total': 200, 'unitnum': 1, 'bonus': 0});
      await src.insert('bill_details', {'id': 2, 'bill_id': 3, 'prod_id': 1, 'store_id': 1, 'amount': 9, 'price': 100, 'total': 900, 'unitnum': 1, 'bonus': 0});
      await src.close();

      final legacyCandidate = await backup.inspect(legacyFile, 'v142_legacy.back');
      expect(legacyCandidate.meta['unknownCurrencies'], 2); // cur=99 and cur=null
      await backup.openReview(legacyCandidate);
      final readiness = await backup.reviewReadiness();
      expect(readiness['issues']['unknownCurrency'], 3); // acc-3 + move-3 + move-4

      // Activate replacement on occupied workspace with safety-copy SHA
      await restore.activate(legacyCandidate, replacementSha: replacementLease);
      final snapshot = await HybridLocalSnapshotAdapter.readFromDevice();
      final accountsView = (snapshot['accounts'] as List).cast<Map<String, dynamic>>();
      final ledgerView = (snapshot['ledger'] as List).cast<Map<String, dynamic>>();

      expect(accountsView.firstWhere((a) => a['id'] == 'legacy-acc-3')['currency'], 'عملة غير معرّفة (99)');
      final move3 = ledgerView.firstWhere((e) => e['id'] == 'legacy-ent-3');
      final move4 = ledgerView.firstWhere((e) => e['id'] == 'legacy-ent-4');
      final move6 = ledgerView.firstWhere((e) => e['id'] == 'legacy-ent-6');
      expect(move3['currency'], 'عملة غير معرّفة (99)');
      expect(move3['postingStatus'], 'historical_unposted');
      expect(move4['currency'], 'عملة غير معرّفة');
      expect(move4['postingStatus'], 'historical_unposted');
      expect(move6['postingStatus'], 'historical_unposted');

      final invoice3 = await LegacyOperationalRestore.invoice(db, 'legacy-ent-3');
      expect((invoice3!['lines'] as List).single['quantity'], 9);

      // Native AccountingEngine must exclude unknown/unresolved currencies from SAR/USD balances & statements
      final dbState = await local.loadSnapshot();
      final sarAcc = dbState.accounts.firstWhere((a) => a.id == 'legacy-acc-1');
      final usdAcc = dbState.accounts.firstWhere((a) => a.id == 'legacy-acc-2');
      final unkAcc = dbState.accounts.firstWhere((a) => a.id == 'legacy-acc-3');
      expect(unkAcc.unresolvedCurrency, isTrue);
      final sarSummary = AccountingEngine.computeAccountSummary(sarAcc, dbState.ledger);
      final usdSummary = AccountingEngine.computeAccountSummary(usdAcc, dbState.ledger);
      final unkSummary = AccountingEngine.computeAccountSummary(unkAcc, dbState.ledger);
      expect(sarSummary.debitTotal, 200);
      expect(sarSummary.creditTotal, 50);
      expect(usdSummary.creditTotal, 80);
      expect(unkSummary.debitTotal, 0);
      expect(unkSummary.creditTotal, 0);

      final tbSar = AccountingEngine.computeTrialBalance(dbState.accounts, dbState.ledger, currency: CurrencyCode.sar);
      expect(tbSar.totalDebitTurnover, 200);
      expect(tbSar.totalCreditTurnover, 50);
      final income = AccountingEngine.computeIncomeStatement(dbState.accounts, dbState.ledger);
      expect(income.salesRevenue, 200);
      final vat = AccountingEngine.computeVatSummary(dbState.accounts, dbState.ledger);
      expect(vat.taxableSales, 200);

      final cashReport = LegacyHistoryReports.cashboxes(snapshot, {'currency': 'ريال'});
      expect(cashReport['reconciliation']['totalCashNet'], 50);

      // 4. Web JSON backup with unknown currency (null and "عملة غير معرّفة (88)") + SQL dump path
      final webJsonFile = File('${dir.path}/v142_web.json');
      await webJsonFile.writeAsString(jsonEncode({
        'format': 'nasqo-unified-sqlite-export-v2',
        'version': 2,
        'workspace': {'companyName': 'نسقو JSON', 'defaultCurrency': 'ريال'},
        'currencies': [{'id': 1, 'name': 'ريال', 'code': 'ريال'}],
        'accountGroups': [],
        'cashboxes': [],
        'accounts': [{'id': 'w-acc-1', 'name': 'عميل JSON', 'category': 'clients', 'currency': 'ريال', 'codeNumber': 1, 'openingBalance': 0, 'openingDirection': 'debit', 'creditLimit': 0}],
        'warehouses': [{'id': 'w-wh-1', 'name': 'مخزن JSON', 'isDefault': true}],
        'inventory': [],
        'ledger': [
          {'id': 'w-e1', 'accountId': 'w-acc-1', 'accountName': 'عميل JSON', 'kind': 'invoice', 'payment': 'credit', 'direction': 'debit', 'amount': 300, 'currency': 'ريال', 'exchangeRate': 1, 'entryNumber': 1, 'entryDate': '2026-12-10', 'invoiceContent': 'none', 'postingStatus': 'posted', 'deleted': false},
          {'id': 'w-e2', 'accountId': 'w-acc-1', 'accountName': 'عميل JSON', 'kind': 'invoice', 'payment': 'credit', 'direction': 'debit', 'amount': 999, 'currency': null, 'exchangeRate': 1, 'entryNumber': 2, 'entryDate': '2026-12-10', 'invoiceContent': 'none', 'postingStatus': 'posted', 'deleted': false},
          {'id': 'w-e3', 'accountId': 'w-acc-1', 'accountName': 'عميل JSON', 'kind': 'voucher', 'payment': 'credit', 'direction': 'credit', 'amount': 777, 'currency': 'عملة غير معرّفة (88)', 'exchangeRate': 1, 'entryNumber': 3, 'entryDate': '2026-12-10', 'invoiceContent': 'none', 'postingStatus': 'posted', 'deleted': false},
        ],
      }));
      final webCand = await backup.inspect(webJsonFile, 'v142_web.json');
      final rep2 = sha256.convert((await backup.replacementBackup())!).toString();
      await restore.activate(webCand, replacementSha: rep2);
      final snap2 = await HybridLocalSnapshotAdapter.readFromDevice();
      final webLedger = (snap2['ledger'] as List).cast<Map<String, dynamic>>();
      expect(webLedger.firstWhere((e) => e['id'] == 'w-e2')['currency'], 'عملة غير معرّفة');
      expect(webLedger.firstWhere((e) => e['id'] == 'w-e2')['postingStatus'], 'historical_unposted');
      expect(webLedger.firstWhere((e) => e['id'] == 'w-e3')['postingStatus'], 'historical_unposted');
      final dbState2 = await local.loadSnapshot();
      expect(AccountingEngine.computeAccountSummary(dbState2.accounts.single, dbState2.ledger).debitTotal, 300);
      expect(AccountingEngine.computeAccountSummary(dbState2.accounts.single, dbState2.ledger).creditTotal, 0);

      // 5. Legacy SQL dump with unknown currency & NULL currency
      final sqlFile = File('${dir.path}/v142_dump.sql');
      await sqlFile.writeAsString('''
CREATE TABLE currencies (id INTEGER, name TEXT);
INSERT INTO currencies VALUES (1, 'ريال');
CREATE TABLE boxes (id INTEGER, name TEXT, cur_id INTEGER);
INSERT INTO boxes VALUES (1, 'العملاء', 1);
CREATE TABLE stores (id INTEGER, name TEXT);
INSERT INTO stores VALUES (1, 'مخزن SQL');
CREATE TABLE products (id INTEGER, name TEXT, unit TEXT);
INSERT INTO products VALUES (1, 'صنف SQL', 'حبة');
CREATE TABLE accounts (id INTEGER, name TEXT, box_id INTEGER);
INSERT INTO accounts VALUES (1, 'عميل SQL', 1);
CREATE TABLE bounds (id INTEGER, acc_id INTEGER, cur_id INTEGER, dain REAL, madin REAL, doc_type INTEGER, date TEXT);
INSERT INTO bounds VALUES (1, 1, 1, 150, 0, 2, '2026-12-11'), (2, 1, 55, 444, 0, 2, '2026-12-11'), (3, 1, 0, 333, 0, 1, '2026-12-11');
''');
      final sqlCand = await backup.inspect(sqlFile, 'v142_dump.sql');
      expect(sqlCand.meta['unknownCurrencies'], 2);
      final rep3 = sha256.convert((await backup.replacementBackup())!).toString();
      await restore.activate(sqlCand, replacementSha: rep3);
      final dbState3 = await local.loadSnapshot();
      expect(AccountingEngine.computeAccountSummary(dbState3.accounts.single, dbState3.ledger).debitTotal, 150);

      // Emit optional structured evidence artifact for CI
      final evidenceOut = Platform.environment['V142_ANDROID_EVIDENCE_OUT'];
      if (evidenceOut != null && evidenceOut.isNotEmpty) {
        final evidence = {
          'generatedAt': DateTime.now().toUtc().toIso8601String(),
          'legacySqlite': {
            'sarClientDebit': sarSummary.debitTotal,
            'sarClientCredit': sarSummary.creditTotal,
            'usdSupplierCredit': usdSummary.creditTotal,
            'unknownAccountDebit': unkSummary.debitTotal,
            'trialBalanceSarDebit': tbSar.totalDebitTurnover,
            'trialBalanceSarCredit': tbSar.totalCreditTurnover,
            'incomeSalesRevenue': income.salesRevenue,
            'vatTaxableSales': vat.taxableSales,
            'cashboxSarNet': cashReport['reconciliation']['totalCashNet'],
            'unknownEntryCurrency': move3['currency'],
            'nullEntryCurrency': move4['currency'],
            'unknownGroupAccountCurrency': accountsView.firstWhere((a) => a['id'] == 'legacy-acc-3')['currency'],
          },
          'webJson': {
            'sarClientDebit': AccountingEngine.computeAccountSummary(dbState2.accounts.single, dbState2.ledger).debitTotal,
            'sarClientCredit': AccountingEngine.computeAccountSummary(dbState2.accounts.single, dbState2.ledger).creditTotal,
          },
          'legacySqlDump': {
            'sarClientDebit': AccountingEngine.computeAccountSummary(dbState3.accounts.single, dbState3.ledger).debitTotal,
          },
        };
        final outFile = File(evidenceOut);
        await outFile.parent.create(recursive: true);
        final jsonText = '${const JsonEncoder.withIndent('  ').convert(evidence)}\n';
        await outFile.writeAsString(jsonText);
        final digest = sha256.convert(utf8.encode(jsonText)).toString();
        await File('${outFile.path}.sha256').writeAsString('$digest  ${outFile.uri.pathSegments.last}\n');
      }
    } finally {
      await db.close();
      await dir.delete(recursive: true);
    }
  });
}
