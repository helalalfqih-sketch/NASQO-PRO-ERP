import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/models/erp_models.dart';
import 'package:nasqo_pro_erp/screens/finance_screen.dart';
import 'package:nasqo_pro_erp/services/accounting_engine.dart';
import 'package:nasqo_pro_erp/services/journal_posting.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/state/erp_controller.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  testWidgets(
      'FinanceScreen exposes explicit currency selector for YER (10) and USD (2) without mutating SQLite',
      (tester) async {
    final controller = ErpController(autoInitDb: false);
    int? beforeLines;
    int? afterLines;

    final dbTotals = await tester.runAsync(() async {
      sqfliteFfiInit();
      databaseFactory = databaseFactoryFfi;
      final dir = await Directory.systemTemp.createTemp('nasqo-fin-cur-');
      await databaseFactory.setDatabasesPath(dir.path);
      final local = LocalDatabase.instance;
      final db = await local.database;
      const ws = 'local-erp-workspace';
      try {
        await db.insert('erp_state', {
          'stateKey': 'sync_workspace_binding',
          'payloadJson': ws,
          'updatedAt': '2026-12-01T00:00:00Z',
        });
        var code = 1;
        for (final currency in [CurrencyCode.sar, CurrencyCode.usd]) {
          final minor = currency == CurrencyCode.sar ? 1000 : 200;
          for (final side in ['debit', 'credit']) {
            final id = '${currency.name}-$side';
            await db.insert('accounts', {
              'id': id,
              'name': 'حساب $id',
              'category': 'shop',
              'phone': '',
              'creditLimit': 0,
              'currency': currency.name,
              'isCashAccount': side == 'debit' ? 1 : 0,
              'note': '',
              'openingBalance': 0,
              'openingDirection': 'debit',
              'codeNumber': code++,
            });
          }
          await JournalPosting(local).post(
            workspaceId: ws,
            operationId: 'op-${currency.name}',
            journalId: 'j-${currency.name}',
            currency: currency,
            createdAt: DateTime.utc(2026, 12, 1),
            lines: [
              JournalLine(accountId: '${currency.name}-debit', debitMinor: minor),
              JournalLine(accountId: '${currency.name}-credit', creditMinor: minor),
            ],
          );
        }
        beforeLines = (await db.rawQuery('SELECT COUNT(*) AS c FROM journal_lines')).first['c'] as int?;
        final snap = await local.loadSnapshot();
        controller.accounts.addAll(snap.accounts);
        controller.ledger.addAll(snap.ledger);
        controller.journalLines.addAll(snap.journalLines);
        afterLines = (await db.rawQuery('SELECT COUNT(*) AS c FROM journal_lines')).first['c'] as int?;
        return await db.rawQuery(
          'SELECT h.currency, SUM(l.debit_minor) AS debit, SUM(l.credit_minor) AS credit '
          'FROM journal_entries h JOIN journal_lines l ON l.journal_id = h.id '
          'GROUP BY h.currency ORDER BY h.currency',
        );
      } finally {
        await db.close();
        await dir.delete(recursive: true);
      }
    });

    expect(dbTotals, [
      {'currency': 'sar', 'debit': 1000, 'credit': 1000},
      {'currency': 'usd', 'debit': 200, 'credit': 200},
    ]);
    expect(afterLines, equals(beforeLines));

    await tester.pumpWidget(
      MaterialApp(
        home: Directionality(
          textDirection: TextDirection.rtl,
          child: Scaffold(body: FinanceScreen(controller: controller)),
        ),
      ),
    );
    await tester.pumpAndSettle();

    // Default YER scope shows 10 and keeps USD isolated
    expect(find.textContaining('حساب sar-debit'), findsOneWidget);
    expect(find.text('مدين: 10'), findsOneWidget);
    expect(find.textContaining('حساب usd-debit'), findsNothing);

    // Switch currency selector to USD
    final dropdown = find.byType(DropdownButton<CurrencyCode>);
    expect(dropdown, findsOneWidget);
    await tester.tap(dropdown);
    await tester.pumpAndSettle();
    await tester.tap(find.text('دولار').last);
    await tester.pumpAndSettle();

    // USD scope shows 2 and keeps YER isolated
    expect(find.textContaining('حساب usd-debit'), findsOneWidget);
    expect(find.text('مدين: 2'), findsOneWidget);
    expect(find.textContaining('حساب sar-debit'), findsNothing);

    // Verify engine totals match SQLite scopes exactly
    final yerTb = AccountingEngine.computeTrialBalance(
      controller.accounts,
      controller.ledger,
      journalLines: controller.journalLines,
      currency: CurrencyCode.sar,
    );
    final usdTb = AccountingEngine.computeTrialBalance(
      controller.accounts,
      controller.ledger,
      journalLines: controller.journalLines,
      currency: CurrencyCode.usd,
    );
    expect(yerTb.totalDebitTurnover, equals(10.0));
    expect(yerTb.totalCreditTurnover, equals(10.0));
    expect(usdTb.totalDebitTurnover, equals(2.0));
    expect(usdTb.totalCreditTurnover, equals(2.0));

    controller.dispose();
  });

  testWidgets('FinanceScreen handles empty workspace cleanly without errors', (tester) async {
    final controller = ErpController(autoInitDb: false);
    await tester.pumpWidget(
      MaterialApp(
        home: Directionality(
          textDirection: TextDirection.rtl,
          child: Scaffold(body: FinanceScreen(controller: controller)),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('ميزان المراجعة'), findsOneWidget);
    controller.dispose();
  });
}
