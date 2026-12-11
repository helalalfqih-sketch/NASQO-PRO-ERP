import 'dart:convert';
import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/models/erp_models.dart';
import 'package:nasqo_pro_erp/screens/finance_screen.dart';
import 'package:nasqo_pro_erp/services/accounting_engine.dart';
import 'package:nasqo_pro_erp/services/journal_posting.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/native_financial_numbers.dart';
import 'package:nasqo_pro_erp/state/erp_controller.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main(){
  test('BigInt report output and JSON round trip keep cents or explicitly refuse the lossy numeric adapter',(){
    const huge=InventoryItemRecord(id:'big',name:'synthetic',unit:'ea',quantity:100000000,avgCost:1000000000);
    const penny=InventoryItemRecord(id:'penny',name:'synthetic fractional value',unit:'ea',quantity:1,avgCost:0.01);
    final representable=AccountingEngine.computeInventoryValue([huge]);
    final asText=NativeReportDecimal.fromNumber(jsonDecode(jsonEncode(representable)) as num).toExactString();
    expect(asText,'100000000000000000');
    final exact=NativeReportDecimal.fromMinorBigInt(BigInt.parse('10000000000000000001'));
    expect(jsonDecode(jsonEncode({'value':exact.toExactString()}))['value'],'100000000000000000.01');
    expect(()=>AccountingEngine.computeInventoryValue([huge,penny]),throwsFormatException);
    final decimal=AccountingEngine.computeInventoryValue([penny,penny,penny]);
    expect(jsonDecode(jsonEncode(decimal)),0.03);
    print(jsonEncode({'represented':asText,'exactString':exact.toExactString(),'numericInventoryAdapter':'rejected unrepresentable cent','small':decimal}));
  });
  testWidgets('An operator can reach both stored currencies in the Flutter trial balance', (tester) async{
    final controller=ErpController(autoInitDb:false);
    final fixture=await tester.runAsync(() async {
      sqfliteFfiInit();databaseFactory=databaseFactoryFfi;
      final dir=await Directory.systemTemp.createTemp('qa-fx-widget-');
      await databaseFactory.setDatabasesPath(dir.path);
      final local=LocalDatabase.instance,db=await local.database;
      const ws='local-erp-workspace';
      try{
        await db.insert('erp_state',{'stateKey':'sync_workspace_binding','payloadJson':ws,'updatedAt':'2025-06-01T00:00:00Z'});
        var n=1;
        for(final currency in [CurrencyCode.sar,CurrencyCode.usd]){
          final value=currency==CurrencyCode.sar?1000:200;
          for(final side in ['debit','credit']){
            final name=currency.name+'-'+side;
            await db.insert('accounts',{'id':name,'name':'QA '+name,'category':'shop','phone':'','creditLimit':0,
              'currency':currency.name,'isCashAccount':0,'note':'','openingBalance':0,'openingDirection':'debit','codeNumber':n++});
          }
          await JournalPosting(local).post(workspaceId:ws,operationId:'op-'+currency.name,journalId:'j-'+currency.name,
            currency:currency,createdAt:DateTime.utc(2025,6,1),lines:[JournalLine(accountId:currency.name+'-debit',debitMinor:value),JournalLine(accountId:currency.name+'-credit',creditMinor:value)]);
        }
        final snap=await local.loadSnapshot();controller.accounts.addAll(snap.accounts);controller.ledger.addAll(snap.ledger);controller.journalLines.addAll(snap.journalLines);
        return await db.rawQuery('SELECT h.currency,SUM(l.debit_minor) AS debit FROM journal_entries h JOIN journal_lines l ON l.journal_id=h.id GROUP BY h.currency ORDER BY h.currency');
      } finally {await db.close();await dir.delete(recursive:true);}
    });
    expect(fixture,[{'currency':'sar','debit':1000},{'currency':'usd','debit':200}]);
    await tester.pumpWidget(MaterialApp(home:Scaffold(body:FinanceScreen(controller:controller))));await tester.pumpAndSettle();
    expect(find.textContaining('QA sar-debit'),findsOneWidget);
    expect(find.text('مدين: 10'),findsOneWidget);
    if(find.textContaining('QA usd-debit').evaluate().isEmpty){
      final controls=find.byWidgetPredicate((w)=>w is DropdownButton || w is PopupMenuButton || w is DropdownMenu);
      final currencyButton=find.byTooltip(RegExp('عملة|currency',caseSensitive:false));
      if(controls.evaluate().isNotEmpty){await tester.tap(controls.first);await tester.pumpAndSettle();}
      else if(currencyButton.evaluate().isNotEmpty){await tester.tap(currencyButton.first);await tester.pumpAndSettle();}
      final usd=find.text('دولار');
      if(usd.evaluate().isNotEmpty){await tester.tap(usd.last);await tester.pumpAndSettle();}
    }
    print(jsonEncode({'databaseScopes':fixture,'renderedText':tester.widgetList<Text>(find.byType(Text)).map((w)=>w.data).toList()}));
    expect(find.textContaining('QA usd-debit'),findsOneWidget,reason:'USD 2 exists in SQLite and must be reachable from this financial interface');
    expect(find.text('مدين: 2'),findsOneWidget);
    controller.dispose();
  });
}
