import 'dart:convert';
import 'package:nasqo_pro_erp/hybrid/hybrid_read_only_protocol.dart';
import 'package:nasqo_pro_erp/services/local_workspace_settings.dart';
import 'package:nasqo_pro_erp/services/journal_posting.dart';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/models/erp_models.dart';
import 'package:nasqo_pro_erp/services/accounting_engine.dart';
import 'package:nasqo_pro_erp/services/legacy_stock_batch.dart';
import 'package:nasqo_pro_erp/services/legacy_stock_opening.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_document_commands.dart';
import 'package:nasqo_pro_erp/services/local_inventory_reports.dart';
import 'package:nasqo_pro_erp/services/local_invoice_roles.dart';
import 'package:nasqo_pro_erp/services/native_financial_numbers.dart';
import 'package:nasqo_pro_erp/services/stock_invoice_commands.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;
  final local = LocalDatabase.instance;
  final stock = StockInvoiceCommands(local);
  final documents = LocalDocumentCommands(local);
  final backup = LocalBackupRestore(local);
  const workspace = 'local-erp-workspace';
  const date = '2026-12-11';
  late Database db;

  setUp(() async {
    final dir = await Directory.systemTemp.createTemp('nasqo-precision-');
    await databaseFactory.setDatabasesPath(dir.path);
    db = await local.database;
    addTearDown(() async {
      if (db.isOpen) await db.close();
      await dir.delete(recursive: true);
    });
    var code = 0;
    for (final id in ['client','supplier','asset','revenue','cost','adjust','cash','us-client','us-sales']) {
      await db.insert('accounts', {
        'id': id, 'name': id, 'category': 'shop', 'phone': '', 'creditLimit': 0,
        'currency': id.startsWith('us-') ? 'usd' : 'sar', 'isCashAccount': id == 'cash' ? 1 : 0,
        'note': '', 'openingBalance': 0, 'openingDirection': 'debit', 'codeNumber': ++code,
      });
    }
    await db.execute("INSERT INTO warehouses VALUES ('wh','Warehouse','',1)");
    await db.execute("INSERT INTO inventory_items VALUES ('item','Test','piece',0,0,'wh',0,'')");
  });

  Future<void> reopen() async {
    final before = await backup.exportNative();
    await db.close();
    db = await local.database;
    expect(await backup.exportNative(), orderedEquals(before));
    expect(await db.rawQuery('PRAGMA foreign_key_check'), isEmpty);
    expect((await db.rawQuery('PRAGMA integrity_check')).single.values.single, 'ok');
    expect(await db.rawQuery('''
      SELECT j.id FROM journal_entries j LEFT JOIN journal_lines l ON j.id=l.journal_id
      GROUP BY j.id HAVING COUNT(l.id)<2 OR SUM(l.debit_minor)<>SUM(l.credit_minor)
    '''), isEmpty);
  }

  Future<int> balance(String account) async => (await db.rawQuery(
      'SELECT COALESCE(SUM(debit_minor-credit_minor),0) AS n FROM journal_lines WHERE account_id=?',
      [account])).single['n'] as int;

  Map<String, dynamic> invoice(String id, bool sale, num qty, num price, num amount) => {
    'id': id, 'kind': 'invoice', 'payment': 'credit', 'direction': sale ? 'debit' : 'credit',
    'invoiceContent': 'items', 'currency': 'ريال', 'warehouseId': 'wh', 'entryDate': date,
    'accountId': sale ? 'client' : 'supplier', 'counterpartAccountId': sale ? 'revenue' : 'asset',
    if (sale) 'inventoryAccountId': 'asset', if (sale) 'costAccountId': 'cost',
    if (!sale) 'inventoryAdjustmentAccountId': 'adjust',
    'amount': amount, 'lines': [
      {'inventoryItemId':'item','quantity':qty,'price':price,'total':amount},
    ],
  };

  Map<String, dynamic> refund(String id, String original, {num? qty}) => {
    'id': id, 'kind': 'return', 'entryDate': date, 'originalInvoiceId': original,
    if (qty != null) 'returnLines': [{'itemId':'item','quantity':qty}],
  };

  Future<void> position(String document, int before, int after) async {
    final row = (await db.query('stock_posting_lines',
        where: 'document_id = ?', whereArgs: [document])).single;
    expect(row['before_value'], before);
    expect(row['after_value'], after);
    final snapshot = await local.loadSnapshot();
    expect(AccountingEngine.computeInventoryValue(snapshot.inventory), after / 100);
    final report = await LocalInventoryReports.report(
        db, await HybridLocalSnapshotAdapter.readFromDevice(), {'currency':'ريال'});
    expect(report['totals']['totalRemainingValue'], after / 100);
  }

  Future<Map<String,Map<String,dynamic>>> hybridEntries() async {
    final data = await HybridLocalSnapshotAdapter.readFromDevice();
    return {for (final row in (data['ledger'] as List).cast<Map<String,dynamic>>())
      row['id'] as String:row};
  }

  Map<String,int> statement({int revenue=0,int cost=0,int expense=0,int variance=0,int tax=0}) => {
    'revenueMinor':revenue, 'costMinor':cost, 'purchaseExpenseMinor':expense,
    'varianceMinor':variance, 'taxCreditMinor':tax,
  };


  Future<void> legs(String id,List<List<Object>> oracle,{String currency='sar'}) async {
    final header=(await db.query('journal_entries',where:'id=?',whereArgs:[id])).single;
    expect(header['currency'],currency);
    final rows=await db.query('journal_lines',where:'journal_id=?',whereArgs:[id]);
    final actual=rows.map((x)=>[x['account_id'],x['debit_minor'],x['credit_minor']]).toList();
    String sortKey(List<Object?> row)=>jsonEncode(row);
    actual.sort((a,b)=>sortKey(a).compareTo(sortKey(b)));
    final expected=oracle.toList()..sort((a,b)=>sortKey(a).compareTo(sortKey(b)));
    print('JOURNAL_RAW ${jsonEncode({'id':id,'currency':currency,'expected':expected,'actual':actual,'raw':rows})}');
    expect(actual,expected);
    expect(rows.fold<int>(0,(s,r)=>s+(r['debit_minor'] as int)),rows.fold<int>(0,(s,r)=>s+(r['credit_minor'] as int)));
  }

  test('J001: native exact purchase, sale, two vouchers, source-linked return and durable individual legs', () async {
    await stock.post(workspace,'purchase',invoice('purchase',false,2,10,20));
    await stock.post(workspace,'sale',invoice('sale',true,1,25,25));
    await legs('purchase',[['asset',2000,0],['supplier',0,2000]]);
    await legs('sale',[['client',2500,0],['revenue',0,2500],['cost',1000,0],['asset',0,1000]]);
    for(final (id,amount) in [('receipt-a',6.25),('receipt-b',4.75)]){
      final payload=<String,dynamic>{'id':id,'kind':'voucher','currency':'ريال','payment':'cash','entryDate':date,
        'direction':'credit','accountId':'client','counterpartAccountId':'cash','amount':amount};
      await documents.post(workspace,id,payload);
      await documents.post(workspace,id,payload);
      final expected=id=='receipt-a'?625:475;
      await legs(id,[['cash',expected,0],['client',0,expected]]);
    }
    expect(await balance('client'),1400);
    final before=await backup.exportNative();
    await expectLater(stock.post(workspace,'wrong-customer',{...refund('wrong-customer','sale'),'accountId':'supplier'}),throwsStateError);
    expect(await backup.exportNative(),orderedEquals(before));
    await stock.post(workspace,'return',refund('return','sale'));
    await legs('return',[['client',0,2500],['revenue',2500,0],['cost',0,1000],['asset',1000,0]]);
    expect((await hybridEntries())['return']!['originalInvoiceId'],'sale');
    await reopen();
    expect(await balance('client'),-1100);
    expect(await balance('cash'),1100);
    expect(await balance('asset'),2000);
    print('JOURNAL_SCOPE native vouchers are separate; invoice-level allocation not asserted');
  });

  test('J001: native protocol calls real service, proves exact journal and atomic fiscal/FX/split rejection', () async {
    final bridge=HybridReadOnlyProtocol(
      readSnapshot: () async => HybridLocalSnapshotAdapter.readFromDevice(),
      postDocument: (key,payload) async {
        final resolved=await LocalInvoiceRoles(local).resolve(payload);
        final id=resolved['invoiceContent']=='items'||resolved['kind']=='return'
          ? await stock.post(workspace,key,resolved)
          : await documents.post(workspace,key,resolved);
        return {'id':id};
      },
    );
    Future<Map<String,dynamic>> call(String key,Map<String,dynamic> payload) async {
      return jsonDecode(await bridge.handle(jsonEncode({'protocolVersion':'1.0.0','kind':'request','requestId':key,
        'action':'createLedgerEntry','idempotencyKey':key,'payload':{'workspaceId':workspace,'payload':payload}}))) as Map<String,dynamic>;
    }
    final entry=<String,dynamic>{'id':'simple','kind':'simple-entry','payment':'balance','direction':'debit',
      'currency':'ريال','entryDate':date,'accountId':'client','counterpartAccountId':'revenue','amount':7.01};
    expect((await call('simple',entry))['ok'],true);
    await legs('simple',[['client',701,0],['revenue',0,701]]);
    expect((await call('simple',entry))['ok'],true);
    await LocalWorkspaceSettings(local).save(workspace,{'closedUntilDate':date});
    final before=await backup.exportNative();
    final usd=<String,dynamic>{'kind':'invoice','invoiceContent':'free','payment':'credit','direction':'debit',
      'currency':'دولار','entryDate':date,'accountId':'us-client','counterpartAccountId':'us-sales','amount':10};
    for(final (key,payload) in [
      ('closed',{...entry,'id':'closed'}),
      ('fx',{...usd,'id':'fx','exchangeRate':3.75}),
      ('split',{...usd,'id':'split','exchangeRate':1,'paidAmount':2}),
    ]){
      final response=await call(key,payload);
      print('JOURNAL_REJECT ${jsonEncode({'key':key,'response':response})}');
      expect(response['ok'],false);
      expect(await backup.exportNative(),orderedEquals(before));
    }
    await reopen();
    await legs('simple',[['client',701,0],['revenue',0,701]]);
  });

  test('J001 diagnostic: native nonunit FX and embedded split are rejected in an OPEN fiscal period', () async {
    final settings=await LocalWorkspaceSettings.read(db);
    expect(settings['closedUntilDate'],isNull);
    final base=<String,dynamic>{'id':'usd-valid','kind':'invoice','invoiceContent':'free','payment':'credit','direction':'debit',
      'currency':'دولار','entryDate':date,'accountId':'us-client','counterpartAccountId':'us-sales','amount':10,'exchangeRate':1};
    await documents.post(workspace,'usd-valid',base);
    await legs('usd-valid',[['us-client',1000,0],['us-sales',0,1000]],currency:'usd');
    final before=await backup.exportNative();
    final bridge=HybridReadOnlyProtocol(
      readSnapshot: () async => HybridLocalSnapshotAdapter.readFromDevice(),
      postDocument: (key,payload) async {
        final resolved=await LocalInvoiceRoles(local).resolve(payload);
        final id=await documents.post(workspace,key,resolved);
        return {'id':id};
      },
    );
    for(final (id,overrides) in [
      ('fx-open',<String,dynamic>{'exchangeRate':3.75}),
      ('split-open',<String,dynamic>{'paidAmount':2}),
    ]){
      final payload={...base,...overrides,'id':id};
      final response=jsonDecode(await bridge.handle(jsonEncode({
        'protocolVersion':'1.0.0','kind':'request','requestId':id,'action':'createLedgerEntry','idempotencyKey':id,
        'payload':{'workspaceId':workspace,'payload':payload}
      }))) as Map<String,dynamic>;
      print('JOURNAL_REJECT ${jsonEncode({'key':id,'fiscalPeriod':'open','response':response})}');
      expect(response['ok'],false);
      expect(response['error']['code'],'VALIDATION_ERROR');
      expect(await backup.exportNative(),orderedEquals(before));
    }
    await reopen();
    await legs('usd-valid',[['us-client',1000,0],['us-sales',0,1000]],currency:'usd');
  });
}
