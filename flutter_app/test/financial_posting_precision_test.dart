import 'dart:convert';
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

  test('Hybrid income and VAT project signed posted legs after discount, tax and source returns', () async {
    for (final sale in [false,true]) {
      final id = sale ? 'sale' : 'purchase';
      final payload = {
        ...invoice(id,sale,1,1,sale ? 111 : 95),
        'taxAmount':sale ? 6 : 5,'taxAccountId':'adjust',
        if (!sale) 'inventoryAdjustmentAccountId':null,
        if (sale) 'payment':'cash',if (sale) 'accountId':'cash',
        'lines':[{
          'inventoryItemId':'item','quantity':sale ? 3 : 4,'price':sale ? 40 : 25,
          'discount':sale ? 15 : 10,'total':sale ? 105 : 90,
        }],
      };
      await stock.post(workspace,id,payload);
    }
    await stock.post(workspace,'credit',refund('credit','sale',qty:1));
    await stock.post(workspace,'debit',refund('debit','purchase',qty:1));
    await reopen();
    final before = await backup.exportNative();
    final entries = await hybridEntries();
    expect(entries['purchase']!['statementPosting'],statement(tax:-500));
    expect(entries['sale']!['statementPosting'],statement(revenue:10500,cost:6750,tax:600));
    expect(entries['credit']!['statementPosting'],statement(revenue:-3500,cost:-2250,tax:-200));
    expect(entries['debit']!['statementPosting'],statement(tax:125));
    expect(entries['credit']!['originalInvoiceId'],'sale');
    expect(entries['debit']!['originalInvoiceId'],'purchase');
    expect(entries['credit']!['stockCostMinor'],2250);
    expect(entries['credit']!['netBeforeTax'],35);
    expect(entries['debit']!['taxAmount'],1.25);
    expect(await balance('asset'),2250);
    expect(await balance('revenue'),-7000);
    expect(await balance('cost'),4500);
    expect(await balance('adjust'),-25);
    expect(await backup.exportNative(),orderedEquals(before));
  });

  test('free purchases expense once, and unlinked or imported rows keep the report fallback', () async {
    for (final id in ['expense','archived','unlinked']) {
      await documents.post(workspace,id,{
        'id':id,'kind':'invoice','payment':'credit','direction':'credit','invoiceContent':'free',
        'currency':'ريال','entryDate':date,'accountId':'supplier','counterpartAccountId':'cost',
        'amount':8.75,'documentNumber':'external-17',
      });
    }
    await db.execute("INSERT INTO legacy_operational_rows VALUES ('ledger','archived','{}')");
    await db.delete('journal_lines',where:"journal_id='unlinked'");
    await db.delete('journal_entries',where:"id='unlinked'");
    await reopen();
    final entries = await hybridEntries();
    expect(entries['expense']!['statementPosting'],statement(expense:875));
    expect(entries['expense']!['documentNumber'],'external-17');
    expect(entries['archived']!.containsKey('statementPosting'),isFalse);
    expect(entries['unlinked']!.containsKey('statementPosting'),isFalse);
  });

  test('historical half-cent cost agrees in COGS, stock, movement report and late refund', () async {
    await db.update('inventory_items', {'quantity':1,'avgCost':1.005});
    await stock.post(workspace, 'sale', invoice('sale', true, 1, 5, 5));
    await position('sale', 101, 0);
    expect(await balance('cost'), 101);
    await stock.post(workspace, 'buy', invoice('buy', false, 1, 9, 9));
    await stock.post(workspace, 'refund', refund('refund', 'sale'));
    await reopen();
    await position('refund', 900, 1001);
    expect(await balance('cost'), 0);
    expect(await balance('asset'), 900);
    expect(await balance('client'), 0);
  });

  test('large deficit variance and reverse avoid int64 overflow and round signed ties', () async {
    await db.update('inventory_items', {'quantity':-10000000,'avgCost':999});
    await stock.post(workspace, 'receipt', invoice('receipt', false, 0.125, 100, 12.50));
    await position('receipt', -999000000000, -998999987513);
    expect(await balance('asset'), 12487);
    expect(await balance('adjust'), -11237);
    expect(await balance('supplier'), -1250);
    await stock.post(workspace, 'reverse', refund('reverse','receipt'));
    await reopen();
    await position('reverse', -998999987513, -999000000000);
    final entries = await hybridEntries();
    expect(entries['receipt']!['statementPosting'],statement(variance:-11237));
    expect(entries['reverse']!['statementPosting'],statement(variance:11237));
    for (final id in ['asset','adjust','supplier']) {
      expect(await balance(id), 0);
    }
  });

  test('partial payments use vouchers, USD remains scoped after reopen', () async {
    await stock.post(workspace, 'buy', invoice('buy',false,3,2,6));
    await stock.post(workspace, 'sale', invoice('sale',true,1,5,5));
    for (final sale in [true,false]) {
      final id = sale ? 'receipt' : 'payment';
      final voucher = <String,dynamic>{
        'id':id,'kind':'voucher','currency':'ريال','payment':'cash','entryDate':date,
        'direction':sale?'credit':'debit','accountId':sale?'client':'supplier',
        'counterpartAccountId':'cash','amount':sale?1.25:2.25,
      };
      await documents.post(workspace, id, voucher);
      await documents.post(workspace, id, voucher);
    }
    final usd = <String,dynamic>{
      'id':'usd','kind':'invoice','invoiceContent':'free','payment':'credit','direction':'debit',
      'currency':'دولار','entryDate':date,'accountId':'us-client','counterpartAccountId':'us-sales',
      'exchangeRate':1,'amount':3.01,
    };
    await documents.post(workspace, 'usd', usd);
    final before = await backup.exportNative();
    for (final rate in [null,0,-1,0.00001,2]) {
      await expectLater(documents.post(workspace,'fx',{...usd,'id':'fx','exchangeRate':rate}),
          throwsArgumentError);
    }
    await expectLater(documents.post(workspace,'mixed',
        {...usd,'id':'mixed','counterpartAccountId':'revenue'}), throwsStateError);
    expect(await backup.exportNative(), orderedEquals(before));
    await reopen();
    final entries = await hybridEntries();
    expect(entries['usd']!['statementPosting'],statement(revenue:301));
    expect(entries['receipt']!.containsKey('statementPosting'),isFalse);
    expect(entries['payment']!.containsKey('statementPosting'),isFalse);
    expect(await balance('client'), 375);
    expect(await balance('supplier'), -375);
    expect(await balance('cash'), -100);
    expect(await balance('asset'), 400);
    expect(await balance('cost'), 200);
    expect(await balance('us-client'), 301);
    final state = await local.loadSnapshot();
    TrialBalanceReport trial([CurrencyCode? c]) => AccountingEngine.computeTrialBalance(
        state.accounts, state.ledger, journalLines: state.journalLines, currency: c);
    expect(() => trial(), throwsFormatException);
    // SAR = purchase 600 + sale 500 + COGS 200 + receipt 125 + payment 225.
    expect(trial(CurrencyCode.sar).totalDebitTurnoverExact.toExactString(), '16.5');
    expect(trial(CurrencyCode.sar).totalCreditTurnoverExact.toExactString(), '16.5');
    expect(trial(CurrencyCode.usd).totalDebitTurnoverExact.toExactString(), '3.01');
    expect(trial(CurrencyCode.usd).totalCreditTurnoverExact.toExactString(), '3.01');
  });

  test('refund claims match the original even on replay and consume all prior linked returns', () async {
    await stock.post(workspace,'sale-source',invoice('buy',false,3,2,6));
    await stock.post(workspace,'sale',invoice('sale',true,3,5,15));
    final part = {...refund('part','sale',qty:1), 'accountId':'client'};
    await stock.post(workspace,'part',part);
    final before = await backup.exportNative();
    for (final bad in [
      {'currency':'دولار'}, {'exchangeRate':0}, {'paidAmount':1},
      {'accountId':'supplier'}, {'warehouseId':'other'},
    ]) {
      await expectLater(stock.post(workspace,'part',{...part,...bad}),
          throwsA(anyOf(isA<ArgumentError>(),isA<StateError>())));
    }
    expect(await backup.exportNative(), orderedEquals(before));
    await db.update('ledger_entries',{'accountId':'supplier'},where:"id='part'");
    final incompatible = await backup.exportNative();
    await expectLater(stock.post(workspace,'rest',refund('rest','sale')), throwsStateError);
    expect(await backup.exportNative(), orderedEquals(incompatible));
    // v6 spelled a return "return". Its consumption still counts.
    await db.update('ledger_entries',{'accountId':'client','kind':'return'},where:"id='part'");
    await stock.post(workspace,'rest',refund('rest','sale'));
    await reopen();
    await position('rest',200,600);
    expect(await balance('client'), 0);
    expect(await balance('cost'), 0);
  });

  test('prior returns cannot disappear via a broken link, identity or quantity mirror', () async {
    await stock.post(workspace,'purchase',invoice('purchase',false,6,2,12));
    await stock.post(workspace,'sale',invoice('sale',true,3,5,15));
    await stock.post(workspace,'other',invoice('other',true,3,5,15));
    await stock.post(workspace,'part',refund('part','sale',qty:2));
    final old = (await db.query('stock_posting_documents',where:"id='part'")).single;
    final header = jsonDecode(old['document_json'] as String) as Map<String,dynamic>;
    Future<void> rejected(String original) async {
      final before = await backup.exportNative();
      await expectLater(stock.post(workspace,'rest',refund('rest',original)),throwsStateError);
      expect(await backup.exportNative(),orderedEquals(before));
    }
    for (final link in [null,'other']) {
      await db.update('stock_posting_documents',{'return_original_id':link},where:"id='part'");
      await rejected('sale');
      if (link != null) await rejected('other');
    }
    await db.update('stock_posting_documents',{'return_original_id':'sale'},where:"id='part'");
    for (final change in [
      {'accountId':'supplier'}, {'currency':'usd'}, {'exchangeRate':0}, {'originalInvoiceId':'other'},
    ]) {
      await db.update('stock_posting_documents',{'document_json':jsonEncode({...header,...change})},
          where:"id='part'");
      await rejected('sale');
    }
    // v5 copied the original invoice header into a full reversal.
    final source = (await db.query('stock_posting_documents',where:"id='sale'")).single;
    await db.update('stock_posting_documents',{
      'document_json':source['document_json'],'original_id':'other','return_original_id':null,
    },where:"id='part'");
    await rejected('sale');
    await db.update('stock_posting_documents',old,where:"id='part'");
    await db.update('stock_posting_lines',{'quantity':1},where:"document_id='part'");
    await rejected('sale');
    await db.update('stock_posting_lines',{'quantity':2},where:"document_id='part'");
    await stock.post(workspace,'rest',refund('rest','sale'));
    await reopen();
    await position('rest',400,600);
    expect(await balance('client'),1500);
    expect(await balance('cost'),600);
  });

  test('warehouse aliases cannot duplicate stock and a single resolved purchase still reverses', () async {
    await db.execute("INSERT INTO warehouses VALUES ('other','Other','',0)");
    final buy = {...invoice('purchase',false,2,2,4),'warehouseId':'other'};
    await stock.post(workspace,'purchase',buy);
    final location = (await db.query('inventory_items',where:"warehouseId='other'")).single['id'] as String;
    expect(location, isNot('item'));
    final before = await backup.exportNative();
    for (final ids in [['item',location],[location,'item']]) {
      final collision = {
        ...invoice('alias',false,1,2,5), 'warehouseId':'other',
        'lines':[
          {'inventoryItemId':ids.first,'quantity':1,'price':2,'total':2},
          {'inventoryItemId':ids.last,'quantity':1,'price':3,'total':3},
        ],
      };
      await expectLater(stock.post(workspace,'alias',collision), throwsArgumentError);
      expect(await backup.exportNative(), orderedEquals(before));
    }
    await reopen();
    await stock.post(workspace,'purchase',buy);
    expect(await balance('asset'),400);
    final partial = {...refund('part','purchase'),
      'returnLines':[{'itemId':location,'quantity':1}]};
    await stock.post(workspace,'part',partial);
    await position('part',400,200);
    await stock.post(workspace,'rest',refund('rest','purchase'));
    await reopen();
    await position('rest',200,0);
    expect(await balance('asset'),0);
    expect(await balance('supplier'),0);
    expect(await db.query('inventory_items',where:'quantity<>0 OR avgCost<>0'),isEmpty);
  });

  test('ambiguous historical receipt is preserved and never reversed into a single location twice', () async {
    await db.execute("INSERT INTO warehouses VALUES ('other','Other','',0)");
    await db.execute("INSERT INTO inventory_items VALUES ('second','Second','piece',0,0,'other',0,'')");
    final buy = {
      ...invoice('old',false,1,2,5), 'warehouseId':'other',
      'lines':[
        {'inventoryItemId':'item','quantity':1,'price':2,'total':2},
        {'inventoryItemId':'second','quantity':1,'price':3,'total':3},
      ],
    };
    await stock.post(workspace,'old',buy);
    // Reconstruct the former storage layout. Two different requested IDs
    // both resolved to the target row, each posted with its own price.
    final lines = await db.query('stock_posting_lines',orderBy:'rowid');
    final location = lines.first['item_id'] as String;
    final header = jsonDecode((await db.query('stock_posting_documents')).single['document_json'] as String) as Map;
    header['lines'][1]['item_id'] = location;
    await db.update('stock_posting_documents',{'document_json':jsonEncode(header)});
    final detail = jsonDecode(lines.last['line_json'] as String) as Map;
    detail['item_id'] = location;
    for (final table in ['invoice_lines','stock_movements']) {
      await db.update(table,{'item_id':location},where:"id='old:1'");
    }
    await db.update('stock_posting_lines',{
      'item_id':location,'line_json':jsonEncode(detail),'before_quantity':1,
      'after_quantity':2,'before_value':200,'after_value':500,
    },where:"id='old:1'");
    await db.update('inventory_items',{'quantity':0,'avgCost':0},where:"id='second'");
    await db.update('inventory_items',{'quantity':2,'avgCost':2.5},where:'id=?',whereArgs:[location]);
    await reopen();
    final before = await backup.exportNative();
    for (final partial in [false,true]) {
      final request = {...refund('back','old'),
        if (partial) 'returnLines':[{'itemId':location,'quantity':1}]};
      await expectLater(stock.post(workspace,'back',request),throwsStateError);
      expect(await backup.exportNative(),orderedEquals(before));
    }
    expect(await balance('asset'),500);
    expect(await balance('supplier'),-500);
    expect(AccountingEngine.computeInventoryValue((await local.loadSnapshot()).inventory),5);
  });

  test('pasted count, opening and retry preserve exact cents and all source data', () async {
    const product = {'id':'item','currencyCode':'ريال','avgCost':1.005,
      'legacyInvoiceQtyByWarehouse':{'wh':1}};
    const options = {'entryDate':date,'inventoryAccountId':'asset',
      'offsetAccountId':'adjust','evidence':'QA counted opening','confirmed':true};
    final review = LegacyStockBatch.reviewRows([product], [], 'wh');
    expect(review.single['totalValue'], 1.01);
    final half = NativeReportDecimal.fromNumber(2.01)
        .roundHalfUpMinorBigInt(divideBy: NativeReportDecimal.fromNumber(2));
    expect(half, BigInt.from(101));
    for (final invalid in ['item\t1.000000001\t1','item\t1\t0.999999999',
        'item\t١٬٢\t٣','item\t1e0\t1','item\t1\t1.00000000000000001']) {
      expect(() => LegacyStockBatch.parse(invalid,[product],'wh',options), throwsFormatException);
    }
    final rows = LegacyStockBatch.parse('item\t١\t١٫٠١',[product],'wh',options);
    await db.execute("INSERT INTO legacy_operational_source VALUES (1,'qa','qa.back','{}')");
    await db.execute("INSERT INTO legacy_unverified_stock VALUES ('item')");
    await db.execute("INSERT INTO legacy_operational_rows VALUES ('inventory','item',?)",
        [jsonEncode(product)]);
    final approvals = LegacyStockOpening(local);
    final before = await backup.exportNative();
    await expectLater(approvals.approveBatch(workspace, [
      ...rows, {...rows.single,'sourceItemId':'absent'},
    ]), throwsStateError);
    expect(await backup.exportNative(), orderedEquals(before));
    await approvals.approveBatch(workspace, rows);
    await reopen();
    await approvals.approveBatch(workspace, rows);
    expect(await balance('asset'),101);
    expect(await balance('adjust'),-101);
    expect((await db.query('stock_movements')).single['quantity_delta'],1);
    expect((await db.query('legacy_stock_openings')).single['value_minor'],101);
    expect((await db.query('legacy_operational_rows')).single['row_json'],jsonEncode(product));
  });

  test('posting rejects lossy inputs before side effects, including setup and retries', () async {
    final valid = invoice('buy',false,1,0.29,0.29);
    final initial = await backup.exportNative();
    for (final invalid in [
      {'exchangeRate':null}, {'exchangeRate':0}, {'paidAmount':0.01},
    ]) {
      await expectLater(LocalInvoiceRoles(local).resolve({...valid,...invalid}), throwsArgumentError);
      await expectLater(stock.post(workspace,'buy',{...valid,...invalid}), throwsArgumentError);
    }
    await expectLater(stock.post(workspace,'buy',invoice('buy',false,1.000000001,0.29,0.29)),
        throwsArgumentError);
    await expectLater(stock.post(workspace,'buy',invoice('buy',false,1,0.290000001,0.29)),
        throwsArgumentError);
    expect(await backup.exportNative(), orderedEquals(initial));
    await stock.post(workspace,'buy',valid);
    await expectLater(stock.post(workspace,'buy',{...valid,'amount':0.290000001}),
        throwsArgumentError);
    await reopen();
    expect(await balance('asset'),29);
    expect((await db.query('invoice_lines')).single['unit_price_minor'],29);
  });

  test('v5 credit header without payment still reverses from source evidence', () async {
    await stock.post(workspace,'buy',invoice('buy',false,2,3,6));
    final row = (await db.query('stock_posting_documents')).single;
    final old = jsonDecode(row['document_json'] as String) as Map;
    old.remove('payment');
    await db.update('stock_posting_documents',{'document_json':jsonEncode(old)});
    await stock.post(workspace,'refund',refund('refund','buy'));
    await reopen();
    await position('refund',600,0);
    expect(await balance('asset'),0);
    expect(await balance('supplier'),0);
  });

  test('legacy sale repository rejects unsupported FX and mismatched totals atomically', () async {
    await db.update('inventory_items',{'quantity':0.125,'avgCost':2});
    Future<Map<String,dynamic>> record(double rate,double amount) => local.createSaleAtomic(
      workspaceId:workspace, operationId:'legacy-sale',
      entry:LedgerEntryRecord(id:'old',accountId:'client',accountName:'client',
        kind:LedgerKind.invoice,typeLabel:'Sale',payment:PaymentMethod.credit,
        direction:EntryDirection.debit,amount:amount,warehouseId:'wh',
        entryNumber:1,entryDate:date,exchangeRate:rate),
      lines:[{'item_id':'item','quantity':0.125,'unit_price_minor':300}],
    );
    final before = await backup.exportNative();
    await expectLater(record(0,0.38),throwsStateError);
    await expectLater(record(1,0.39),throwsStateError);
    expect(await backup.exportNative(),orderedEquals(before));
    await record(1,0.38);
    await reopen();
    final item = (await db.query('inventory_items')).single;
    expect(item['quantity'],0);
    expect(item['avgCost'],0);
    expect((await db.query('stock_movements')).single['quantity_delta'],-0.125);
  });
}
