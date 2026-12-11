import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/services/accounting_engine.dart';
import 'package:nasqo_pro_erp/services/local_account_commands.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/stock_invoice_commands.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  test('Posted cash invoices, VAT, line discount, returns and native trial balance agree with SQLite',() async {
    sqfliteFfiInit();
    databaseFactory=databaseFactoryFfi;
    final tmp=await Directory.systemTemp.createTemp('pr15-cash-journal-');
    await databaseFactory.setDatabasesPath(tmp.path);
    final local=LocalDatabase.instance,db=await local.database;
    const w='local-erp-workspace';
    final accounts=LocalAccountCommands(local), commands=StockInvoiceCommands(local);
    Future<String> account(String name,String category,{bool cash=false}) =>
      accounts.save(w,name,{'name':name,'currency':'ريال','category':category,'isCashAccount':cash});
    try {
      final cash=await account('Cash','transfers',cash:true), asset=await account('Inventory','shop'),
        revenue=await account('Revenue','sales'), cost=await account('COGS','shop'), tax=await account('VAT','shop');
      await db.insert('warehouses',{'id':'wh','name':'Warehouse','details':'','isDefault':1});
      await db.insert('inventory_items',{'id':'item','name':'Item','unit':'piece','quantity':0,
        'avgCost':0,'warehouseId':'wh','minThreshold':0,'sku':''});
      Map<String,dynamic> invoice(String id, int number, bool sale) => {
        'id':id,'kind':'invoice','payment':'cash','direction':sale?'debit':'credit','invoiceContent':'items',
        'accountId':cash,'counterpartAccountId':sale?revenue:asset,'inventoryAccountId':asset,'costAccountId':cost,
        'taxAccountId':tax,'taxRateBps':500,'taxAmount':sale?1.25:1.90,'amount':sale?26.25:39.90,
        'currency':'ريال','warehouseId':'wh','entryNumber':number,'entryDate':'2026-11-24',
        'lines':[{'inventoryItemId':'item','quantity':sale?1:2,'price':sale?30:20,'discount':sale?5:2,'total':sale?25:38}],
      };
      await commands.post(w,'cash-buy',invoice('buy',1,false));
      await commands.post(w,'cash-sell',invoice('sell',2,true));
      final bytes=await LocalBackupRestore(local).exportNative();
      await commands.post(w,'cash-sell',invoice('sell',2,true));
      expect(await LocalBackupRestore(local).exportNative(),orderedEquals(bytes));
      final reader=await databaseFactoryFfi.openDatabase(db.path,options:OpenDatabaseOptions(readOnly:true,singleInstance:false));
      try {
        expect((await reader.rawQuery('PRAGMA integrity_check')).single.values.single,'ok');
        expect(await reader.rawQuery('PRAGMA foreign_key_check'),isEmpty);
        final legs=await reader.rawQuery('SELECT journal_id,SUM(debit_minor) d,SUM(credit_minor) c FROM journal_lines GROUP BY journal_id ORDER BY journal_id');
        expect(legs, [{'journal_id':'buy','d':3990,'c':3990},{'journal_id':'sell','d':4525,'c':4525}]);
        final snapshot=await local.loadSnapshot();
        final trial=AccountingEngine.computeTrialBalance(
          snapshot.accounts,snapshot.ledger,journalLines:snapshot.journalLines);
        print(jsonEncode({'receiptAndSale':legs,'expectedTurnoverMinor':8515,
          'nativeTrialDebit':trial.totalDebitTurnover,'nativeTrialCredit':trial.totalCreditTurnover}));
        final vat=await reader.rawQuery('SELECT journal_id,debit_minor,credit_minor FROM journal_lines WHERE account_id=? ORDER BY journal_id',[tax]);
        expect(vat,[{'journal_id':'buy','debit_minor':190,'credit_minor':0},{'journal_id':'sell','debit_minor':0,'credit_minor':125}]);
        await commands.post(w,'refund-sale',{'id':'refund-sale','kind':'return','originalInvoiceId':'sell','entryNumber':3,'entryDate':'2026-11-25'});
        await commands.post(w,'refund-buy',{'id':'refund-buy','kind':'return','originalInvoiceId':'buy','entryNumber':4,'entryDate':'2026-11-25'});
        final closing=(await db.query('inventory_items',where:'id=?',whereArgs:['item'])).single;
        final all=await db.rawQuery('SELECT journal_id,SUM(debit_minor) d,SUM(credit_minor) c FROM journal_lines GROUP BY journal_id');
        print(jsonEncode({'allDocuments':all,'endingQuantity':closing['quantity'],'endingAverage':closing['avgCost']}));
        expect(all,hasLength(4));
        for(final entry in all) {expect(entry['d'],entry['c']);}
        expect(closing['quantity'],0);expect(closing['avgCost'],0);
        expect(trial.totalDebitTurnover,85.15);
        expect(trial.totalCreditTurnover,85.15);
      } finally {await reader.close();}
    } finally {await db.close();await tmp.delete(recursive:true);}
  });
}
