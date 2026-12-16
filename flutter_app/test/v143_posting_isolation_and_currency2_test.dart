import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/models/erp_models.dart';
import 'package:nasqo_pro_erp/screens/finance_screen.dart';
import 'package:nasqo_pro_erp/services/accounting_engine.dart';
import 'package:nasqo_pro_erp/services/journal_posting.dart';
import 'package:nasqo_pro_erp/services/legacy_history_reports.dart';
import 'package:nasqo_pro_erp/services/legacy_operational_restore.dart';
import 'package:nasqo_pro_erp/services/local_account_commands.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_document_commands.dart';
import 'package:nasqo_pro_erp/services/local_document_lifecycle.dart';
import 'package:nasqo_pro_erp/services/local_inventory_reports.dart';
import 'package:nasqo_pro_erp/services/local_invoice_roles.dart';
import 'package:nasqo_pro_erp/services/local_master_catalog.dart';
import 'package:nasqo_pro_erp/state/erp_controller.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  testWidgets(
      'V14.3 historical_unposted isolation (100 SAR vs 25 SAR) and legitimate CurrencyCode.currency2 across native engine, SQLite, UI and restore',
      (tester) async {
    const workspace = 'local-erp-workspace';
    late Directory dir;
    late Database db;
    late LocalDatabase local;

    final controller = ErpController(autoInitDb: false);
    addTearDown(() async {
      controller.dispose();
    });

    await tester.runAsync(() async {
      sqfliteFfiInit();
      databaseFactory = databaseFactoryFfi;
      dir = await Directory.systemTemp.createTemp('nasqo_v143_flutter_');
      await databaseFactory.setDatabasesPath(dir.path);
      local = LocalDatabase.instance;
      db = await local.database;
      try {
        final backup = LocalBackupRestore(local);
        final restore = LegacyOperationalRestore(local);
        final accCmd = LocalAccountCommands(local);
        final docCmd = LocalDocumentCommands(local);
        final drafts = LocalDocumentLifecycle(local);

        // 1. Operational CurrencyCode.currency2 ('عملة 2') account, cashbox, invoice (via roles), draft, and balanced journal
        final c2CashId = await accCmd.save(workspace, 'op-c2-cash', {
          'name': 'صندوق عملة 2',
          'category': 'transfers',
          'currency': 'عملة 2',
          'isCashAccount': true,
        });
        final c2ClientId = await accCmd.save(workspace, 'op-c2-client', {
          'name': 'عميل عملة 2',
          'category': 'clients',
          'currency': 'عملة 2',
          'isCashAccount': false,
        });
        final c2SalesId = await accCmd.save(workspace, 'op-c2-sales', {
          'name': 'مبيعات عملة 2',
          'category': 'sales',
          'currency': 'عملة 2',
        });
        final resolvedC2Cash = await LocalInvoiceRoles(local).resolve({
          'accountId': c2ClientId,
          'kind': 'invoice',
          'direction': 'debit',
          'payment': 'cash',
          'currency': 'عملة 2',
          'invoiceContent': 'free',
          'entryDate': '2026-12-10',
        });
        await docCmd.post(workspace, 'op-c2-inv-1', {
          ...resolvedC2Cash,
          'entryNumber': 1,
          'amount': 40,
          'lines': [
            {'itemName': 'خدمة بعملة 2', 'quantity': 1, 'price': 40, 'total': 40}
          ],
        });
        await drafts.saveDraft(workspace, 'op-c2-draft-1', {
          'accountId': c2ClientId,
          'kind': 'quote',
          'direction': 'debit',
          'payment': 'credit',
          'currency': 'عملة 2',
          'invoiceContent': 'free',
          'entryNumber': 2,
          'entryDate': '2026-12-10',
          'amount': 999,
          'lines': [
            {'itemName': 'مسودة بعملة 2', 'quantity': 1, 'price': 999, 'total': 999}
          ],
        });

        await db.insert('erp_state', {
          'stateKey': 'sync_workspace_binding',
          'payloadJson': workspace,
          'updatedAt': '2026-12-10T00:00:00Z',
        });
        await JournalPosting(local).post(
          workspaceId: workspace,
          operationId: 'op-c2-journal-1',
          journalId: 'j-c2-1',
          currency: CurrencyCode.currency2,
          createdAt: DateTime.utc(2026, 12, 10),
          lines: [
            JournalLine(accountId: c2CashId, debitMinor: 1500),
            JournalLine(accountId: c2SalesId, creditMinor: 1500),
          ],
        );

        final liveSnap = await local.loadSnapshot();
        final c2AccLive = liveSnap.accounts.firstWhere((a) => a.id == c2CashId);
        expect(c2AccLive.currency, CurrencyCode.currency2);
        final c2TbLive = AccountingEngine.computeTrialBalance(
          liveSnap.accounts,
          liveSnap.ledger,
          journalLines: liveSnap.journalLines,
          currency: CurrencyCode.currency2,
        );
        // 15 from standalone journal on c2CashId/c2SalesId + 40 on auto-provisioned 'عملة 2' revenue & cash roles + draft 999 excluded
        expect(c2TbLive.rows.firstWhere((r) => r.accountId == c2CashId).debitTurnover, 15);
        expect(c2TbLive.rows.firstWhere((r) => r.accountId == c2SalesId).creditTurnover, 15);
        expect(c2TbLive.rows.firstWhere((r) => r.accountId == resolvedC2Cash['counterpartAccountId']).creditTurnover, 40);
        expect(c2TbLive.rows.firstWhere((r) => r.accountId == resolvedC2Cash['cashSettlementAccountId']).debitTurnover, 40);
        expect(c2TbLive.rows.any((r) => r.debitTurnover == 999 || r.creditTurnover == 999), isFalse);
        expect(LocalMasterCatalog.currencyCodes['عملة 2'], 'currency2');
        expect(LocalInvoiceRoles.currencyNames['currency2'], 'عملة 2');
        await db.delete('erp_state', where: 'stateKey = ?', whereArgs: ['sync_workspace_binding']);

        // 2. Unified workspace restore containing:
        //    - 100 SAR posted
        //    - 25 SAR known-currency SAR historical_unposted (must stay stored, never enter balance)
        //    - unknown-currency historical
        //    - legitimate 'عملة 2' & 'دولار' posted transactions
        //    - draft, reversed, and deleted entries
        final unifiedJson = File('${dir.path}/v143_unified.json');
        await unifiedJson.writeAsString(jsonEncode({
          'format': 'nasqo-unified-sqlite-export-v2',
          'version': 2,
          'workspace': {'companyName': 'نسقو V14.3', 'defaultCurrency': 'ريال'},
          'currencies': [
            {'id': 1, 'name': 'ريال', 'code': 'ريال', 'ratePrimary': 1, 'rateSecondary': 1},
            {'id': 2, 'name': 'عملة 2', 'code': 'عملة 2', 'ratePrimary': 2.5, 'rateSecondary': 2.5},
            {'id': 3, 'name': 'دولار', 'code': 'دولار', 'ratePrimary': 3.75, 'rateSecondary': 3.75},
          ],
          'accountGroups': [],
          'cashboxes': [
            {'id': 1, 'name': 'صندوق الريال', 'currencyCode': 'ريال', 'isActive': true},
            {'id': 2, 'name': 'صندوق عملة 2', 'currencyCode': 'عملة 2', 'isActive': true},
          ],
          'accounts': [
            {'id': 'acc-sar-sales', 'name': 'مبيعات ريال', 'category': 'sales', 'currency': 'ريال', 'codeNumber': 1, 'openingBalance': 0, 'openingDirection': 'credit', 'creditLimit': 0},
            {'id': 'acc-sar-supp', 'name': 'مورد ريال', 'category': 'purchases', 'currency': 'ريال', 'codeNumber': 2, 'openingBalance': 0, 'openingDirection': 'credit', 'creditLimit': 0},
            {'id': 'acc-c2-sales', 'name': 'مبيعات عملة 2', 'category': 'sales', 'currency': 'عملة 2', 'codeNumber': 3, 'openingBalance': 0, 'openingDirection': 'credit', 'creditLimit': 0},
            {'id': 'acc-usd-sales', 'name': 'مبيعات دولار', 'category': 'sales', 'currency': 'دولار', 'codeNumber': 4, 'openingBalance': 0, 'openingDirection': 'credit', 'creditLimit': 0},
            {'id': 'acc-unk-hist', 'name': 'حساب مجهول 7', 'category': 'clients', 'currency': 'عملة غير معرّفة (7)', 'codeNumber': 5, 'openingBalance': 0, 'openingDirection': 'debit', 'creditLimit': 0},
          ],
          'warehouses': [
            {'id': 'wh-main', 'name': 'المخزن الرئيسي', 'isDefault': true},
          ],
          'inventory': [
            {'id': 'item-c2', 'name': 'صنف عملة 2', 'unit': 'حبة', 'warehouseId': 'wh-main', 'quantity': 0, 'avgCost': 10, 'quantityUnverified': true, 'currencyCode': 'عملة 2'},
          ],
          'ledger': [
            {'id': 'ent-sar-100', 'accountId': 'acc-sar-sales', 'accountName': 'مبيعات ريال', 'kind': 'invoice', 'payment': 'cash', 'cashboxId': 1, 'direction': 'debit', 'amount': 100, 'rawDain': 100, 'rawMadin': 0, 'settledOnReceipt': true, 'currency': 'ريال', 'exchangeRate': 1, 'entryNumber': 1, 'entryDate': '2026-12-10', 'invoiceContent': 'free', 'postingStatus': 'posted', 'deleted': false},
            {'id': 'ent-sar-hist-25', 'accountId': 'acc-sar-sales', 'accountName': 'مبيعات ريال', 'kind': 'invoice', 'payment': 'credit', 'direction': 'debit', 'amount': 25, 'rawDain': 25, 'rawMadin': 0, 'currency': 'ريال', 'exchangeRate': 1, 'entryNumber': 2, 'entryDate': '2026-01-05', 'invoiceContent': 'free', 'postingStatus': 'historical_unposted', 'deleted': false},
            {'id': 'ent-sar-draft-50', 'accountId': 'acc-sar-sales', 'accountName': 'مبيعات ريال', 'kind': 'invoice', 'payment': 'credit', 'direction': 'debit', 'amount': 50, 'rawDain': 50, 'rawMadin': 0, 'currency': 'ريال', 'exchangeRate': 1, 'entryNumber': 3, 'entryDate': '2026-12-10', 'invoiceContent': 'free', 'postingStatus': 'draft', 'deleted': false},
            {'id': 'ent-sar-deleted-15', 'accountId': 'acc-sar-sales', 'accountName': 'مبيعات ريال', 'kind': 'invoice', 'payment': 'credit', 'direction': 'debit', 'amount': 15, 'rawDain': 15, 'rawMadin': 0, 'currency': 'ريال', 'exchangeRate': 1, 'entryNumber': 4, 'entryDate': '2026-12-10', 'invoiceContent': 'free', 'postingStatus': 'posted', 'deleted': true},
            {'id': 'ent-sar-rev-30', 'accountId': 'acc-sar-supp', 'accountName': 'مورد ريال', 'kind': 'invoice', 'payment': 'credit', 'direction': 'credit', 'amount': 30, 'rawDain': 0, 'rawMadin': 30, 'currency': 'ريال', 'exchangeRate': 1, 'entryNumber': 5, 'entryDate': '2026-12-10', 'invoiceContent': 'free', 'postingStatus': 'reversed', 'deleted': false},
            {'id': 'ent-sar-rev-leg', 'accountId': 'acc-sar-supp', 'accountName': 'مورد ريال', 'kind': 'return', 'payment': 'credit', 'direction': 'debit', 'amount': 30, 'rawDain': 30, 'rawMadin': 0, 'currency': 'ريال', 'exchangeRate': 1, 'entryNumber': 6, 'entryDate': '2026-12-10', 'invoiceContent': 'free', 'postingStatus': 'posted', 'deleted': false},
            {'id': 'ent-unk-777', 'accountId': 'acc-unk-hist', 'accountName': 'حساب مجهول 7', 'kind': 'invoice', 'payment': 'credit', 'direction': 'debit', 'amount': 777, 'rawDain': 777, 'rawMadin': 0, 'currency': 'عملة غير معرّفة (7)', 'exchangeRate': 1, 'entryNumber': 7, 'entryDate': '2026-12-10', 'invoiceContent': 'none', 'postingStatus': 'historical_unposted', 'deleted': false},
            {'id': 'ent-c2-60', 'accountId': 'acc-c2-sales', 'accountName': 'مبيعات عملة 2', 'kind': 'invoice', 'payment': 'cash', 'cashboxId': 2, 'direction': 'debit', 'amount': 60, 'rawDain': 60, 'rawMadin': 0, 'settledOnReceipt': true, 'currency': 'عملة 2', 'exchangeRate': 1, 'entryNumber': 8, 'entryDate': '2026-12-10', 'invoiceContent': 'free', 'postingStatus': 'posted', 'deleted': false},
            {'id': 'ent-usd-12', 'accountId': 'acc-usd-sales', 'accountName': 'مبيعات دولار', 'kind': 'invoice', 'payment': 'credit', 'direction': 'debit', 'amount': 12, 'rawDain': 12, 'rawMadin': 0, 'currency': 'دولار', 'exchangeRate': 1, 'entryNumber': 9, 'entryDate': '2026-12-10', 'invoiceContent': 'free', 'postingStatus': 'posted', 'deleted': false},
          ],
        }));

        final cand = await backup.inspect(unifiedJson, 'v143_unified.json');
        final lease = sha256.convert((await backup.replacementBackup())!).toString();
        await restore.activate(cand, replacementSha: lease);

        // Verify stored records and native isolation BEFORE and AFTER native .back export/restore round-trip
        Future<void> verifyRestoredWorkspace() async {
          final snap = await local.loadSnapshot();
          final sarSales = snap.accounts.firstWhere((a) => a.id == 'acc-sar-sales');
          final sarSupp = snap.accounts.firstWhere((a) => a.id == 'acc-sar-supp');
          final c2Sales = snap.accounts.firstWhere((a) => a.id == 'acc-c2-sales');
          final usdSales = snap.accounts.firstWhere((a) => a.id == 'acc-usd-sales');
          final unkHist = snap.accounts.firstWhere((a) => a.id == 'acc-unk-hist');

          // 25 SAR historical_unposted record remains stored intact!
          final kept25 = snap.ledger.firstWhere((e) => e.id == 'ent-sar-hist-25');
          expect(kept25.amount, 25);
          expect(kept25.currency, CurrencyCode.sar);
          expect(kept25.postingStatus, 'historical_unposted');

          // SAR posted balance MUST stay 100 SAR (not 125 SAR, not 150, not 115)
          expect(AccountingEngine.computeAccountSummary(sarSales, snap.ledger).debitTotal, 100);
          // Reversed + reversal leg nets to 0
          expect(AccountingEngine.computeAccountSummary(sarSupp, snap.ledger).netBalance, 0);
          // Unknown currency account stays 0
          expect(AccountingEngine.computeAccountSummary(unkHist, snap.ledger).debitTotal, 0);
          // Legitimate CurrencyCode.currency2 & USD stay intact!
          expect(c2Sales.currency, CurrencyCode.currency2);
          expect(AccountingEngine.computeAccountSummary(c2Sales, snap.ledger).debitTotal, 60);
          expect(AccountingEngine.computeAccountSummary(usdSales, snap.ledger).debitTotal, 12);

          // Trial Balance per currency
          final tbSar = AccountingEngine.computeTrialBalance(snap.accounts, snap.ledger, currency: CurrencyCode.sar);
          expect(tbSar.rows.firstWhere((r) => r.accountId == 'acc-sar-sales').debitTurnover, 100);
          expect(tbSar.rows.any((r) => r.accountId == 'acc-unk-hist'), isFalse);

          final tbC2 = AccountingEngine.computeTrialBalance(snap.accounts, snap.ledger, currency: CurrencyCode.currency2);
          expect(tbC2.rows.firstWhere((r) => r.accountId == 'acc-c2-sales').debitTurnover, 60);

          final tbUsd = AccountingEngine.computeTrialBalance(snap.accounts, snap.ledger, currency: CurrencyCode.usd);
          expect(tbUsd.rows.firstWhere((r) => r.accountId == 'acc-usd-sales').debitTurnover, 12);

          // Income Statement & VAT per currency slice
          final sarOnlyLedger = snap.ledger.where((e) => e.currency == CurrencyCode.sar).toList();
          final sarOnlyAccounts = snap.accounts.where((a) => a.id == 'acc-sar-sales').toList();
          expect(AccountingEngine.computeIncomeStatement(sarOnlyAccounts, sarOnlyLedger).salesRevenue, 100);
          expect(AccountingEngine.computeVatSummary(sarOnlyAccounts, sarOnlyLedger).taxableSales, 100);

          final c2OnlyLedger = snap.ledger.where((e) => e.currency == CurrencyCode.currency2 && e.id == 'ent-c2-60').toList();
          expect(AccountingEngine.computeIncomeStatement([c2Sales], c2OnlyLedger).salesRevenue, 60);
          expect(AccountingEngine.computeVatSummary([c2Sales], c2OnlyLedger).taxableSales, 60);

          // Hybrid snapshot & cashbox report preserve exact labels & cash balances
          final hybridSnap = await HybridLocalSnapshotAdapter.readFromDevice();
          final hybridUnknownAcc = (hybridSnap['accounts'] as List).cast<Map<String, dynamic>>().firstWhere((a) => a['id'] == 'acc-unk-hist');
          final hybridC2Acc = (hybridSnap['accounts'] as List).cast<Map<String, dynamic>>().firstWhere((a) => a['id'] == 'acc-c2-sales');
          expect(hybridUnknownAcc['currency'], 'عملة غير معرّفة (7)');
          expect(hybridC2Acc['currency'], 'عملة 2');
          expect(LegacyHistoryReports.cashboxes(hybridSnap, {'currency': 'ريال'})['reconciliation']['totalCashNet'], 100);
          expect(LegacyHistoryReports.cashboxes(hybridSnap, {'currency': 'عملة 2'})['reconciliation']['totalCashNet'], 60);
          expect(LocalInventoryReports.known('عملة 2'), isTrue);
        }

        await verifyRestoredWorkspace();

        // Native .back export & restore round-trip must preserve all states identically
        final nativeBytes = await backup.exportNative();
        final nativeFile = await File('${dir.path}/v143_roundtrip.back').writeAsBytes(nativeBytes);
        final nativeCand = await backup.inspect(nativeFile, 'v143_roundtrip.back');
        await backup.restoreNative(
          nativeCand,
          replacementSha: sha256.convert(nativeBytes).toString(),
        );
        await verifyRestoredWorkspace();

        // Backward compatibility: simulate an older V14.2 DB where unknown account was stored with 'currency':'currency2'
        // alongside legacy_operational_rows 'عملة غير معرّفة (7)' -> MUST still isolate 'acc-unk-hist' without affecting 'acc-c2-sales'!
        await db.update('accounts', {'currency': 'currency2'}, where: 'id = ?', whereArgs: ['acc-unk-hist']);
        await db.update('ledger_entries', {'currency': 'currency2'}, where: 'id = ?', whereArgs: ['ent-unk-777']);
        await verifyRestoredWorkspace();

        final finalSnap = await local.loadSnapshot();
        controller.accounts.addAll(finalSnap.accounts);
        controller.ledger.addAll(finalSnap.ledger);
        controller.journalLines.addAll(finalSnap.journalLines);
      } finally {
        await db.close();
        await dir.delete(recursive: true);
      }
    });

    // 3. FinanceScreen UI shows 'عملة 2' in selector and renders 60 for 'عملة 2' while SAR stays 100
    await tester.pumpWidget(
      MaterialApp(
        home: Directionality(
          textDirection: TextDirection.rtl,
          child: Scaffold(body: FinanceScreen(controller: controller)),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('مدين: 100'), findsOneWidget);
    final dropdown = find.byType(DropdownButton<CurrencyCode>);
    expect(dropdown, findsOneWidget);
    await tester.tap(dropdown);
    await tester.pumpAndSettle();
    await tester.tap(find.text('عملة 2').last);
    await tester.pumpAndSettle();
    expect(find.text('مدين: 60'), findsOneWidget);

    await tester.tap(find.text('الدخل'));
    await tester.pumpAndSettle();
    expect(find.text('60 عملة 2'), findsWidgets);

    await tester.tap(find.text('VAT 15%'));
    await tester.pumpAndSettle();
    expect(find.text('60 عملة 2'), findsWidgets);
  });
}
