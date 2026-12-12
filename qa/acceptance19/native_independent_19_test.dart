// Independent disposable SQLite oracle for PR 15. Copy only to flutter_app/test.
// Values below are independent accounting expectations in integer minor units.
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/models/erp_models.dart';
import 'package:nasqo_pro_erp/services/journal_posting.dart';
import 'package:nasqo_pro_erp/services/legacy_stock_opening.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_document_commands.dart';
import 'package:nasqo_pro_erp/services/stock_invoice_commands.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

const workspace = 'local-erp-workspace';
const date = '2026-12-11';
typedef Doc = Map<String, dynamic>;

void main() {
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;
  final local = LocalDatabase.instance;
  final stock = StockInvoiceCommands(local);
  final documents = LocalDocumentCommands(local);
  final counts = LegacyStockOpening(local);
  late Database db;
  late Directory dir;

  setUp(() async {
    dir = await Directory.systemTemp.createTemp('nasqo-reconcile-');
    await databaseFactory.setDatabasesPath(dir.path);
    db = await local.database;
    expect(db.path.startsWith('${dir.path}/'), isTrue);
    await db.insert('erp_state', {
      'stateKey': 'sync_workspace_binding', 'payloadJson': workspace,
      'updatedAt': '2026-12-11T00:00:00Z',
    });
    var code = 0;
    for (final id in ['ar', 'other', 'ap', 'inventory', 'cost', 'revenue',
      'cash', 'adjust', 'opening', 'usdA', 'usdB']) {
      await db.insert('accounts', {
        'id': id, 'name': id, 'category': const {'ar':'clients','other':'clients',
          'ap':'purchases','revenue':'sales'}[id] ?? 'shop',
        'currency': id.startsWith('usd') ? 'usd' : 'sar',
        'isCashAccount': id == 'cash' ? 1 : 0, 'codeNumber': ++code,
        'phone': '', 'creditLimit': 0, 'note': '', 'openingBalance': 0,
        'openingDirection': 'debit',
      });
    }
    await db.insert('warehouses', {'id':'w','name':'QA','details':'','isDefault':1});
    for (final id in ['p','q']) {
      await db.insert('inventory_items', {'id':id, 'name':id, 'unit':'each',
        'quantity':0, 'avgCost':0, 'warehouseId':'w', 'minThreshold':0, 'sku':id});
    }
  });
  tearDown(() async {
    if (db.isOpen) await db.close();
    if (dir.existsSync()) await dir.delete(recursive: true);
  });

  Future<Map<String,String>> snapshot() async {
    final names = await db.rawQuery(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name<>'android_metadata' ORDER BY name");
    expect(names, hasLength(26));
    final saved = <String,String>{};
    for (final name in names) {
      final table = name['name'] as String;
      saved[table] = jsonEncode(await db.query(table, orderBy:'rowid'));
    }
    return saved;
  }

  Future<void> unchanged(Future<dynamic> Function() command, {bool retry = false}) async {
    final before = await snapshot();
    if (retry) {
      await command();
    } else {
      await expectLater(command(), throwsA(anyOf(isA<ArgumentError>(),isA<StateError>())));
    }
    expect(await snapshot(), before);
  }

  Future<void> restart() async {
    final before = await snapshot();
    await db.close();
    db = await local.database;
    expect(await snapshot(), before);
    expect((await db.rawQuery('PRAGMA integrity_check')).single.values.single, 'ok');
    expect(await db.rawQuery('PRAGMA foreign_key_check'), isEmpty);
    expect((await db.rawQuery('PRAGMA foreign_keys')).single.values.single, 1);
    expect(await db.rawQuery('SELECT journal_id FROM journal_lines GROUP BY journal_id '
      'HAVING SUM(debit_minor) <> SUM(credit_minor) OR SUM(debit_minor) <= 0'), isEmpty);
  }

  Future<Map<String,int>> net(String currency) async {
    final rows = await db.rawQuery('SELECT account_id,SUM(debit_minor-credit_minor) AS net '
      'FROM journal_lines L JOIN journal_entries J ON J.id=L.journal_id '
      'WHERE J.currency=? GROUP BY account_id',[currency]);
    return {for (final row in rows) row['account_id'] as String: row['net'] as int};
  }

  Doc invoice(String id, bool sale, {num qty=3, num? price, num? amount}) {
    final unit = price ?? (sale ? 20 : 10);
    final total = amount ?? qty*unit;
    return {
      'id':id,'entryDate':date,'kind':'invoice','payment':'credit','invoiceContent':'items',
      'accountId':sale?'ar':'ap','counterpartAccountId':sale?'revenue':'inventory',
      'direction':sale?'debit':'credit','currency':'ريال','warehouseId':'w',
      'inventoryAccountId':'inventory','costAccountId':'cost','inventoryAdjustmentAccountId':'adjust',
      'amount':total,'lines':[{'inventoryItemId':'p','quantity':qty,'price':unit,'total':total}],
    };
  }
  Doc voucher(String id, bool receipt) => {
    'id':id,'entryDate':date,'kind':'voucher','payment':'cash','currency':'ريال',
    'accountId':receipt?'ar':'ap','counterpartAccountId':'cash',
    'direction':receipt?'credit':'debit','amount':receipt?17.25:8.75,
  };
  Doc linked(String id, String original, {num qty=1}) => {
    'id':id,'entryDate':date,'kind':'return','originalInvoiceId':original,
    'returnLines':[{'itemId':'p','quantity':qty}],
  };
  Future<String> post(Doc d) => stock.post(workspace,'op-${d['id']}',d);
  Future<String> cash(Doc d) => documents.post(workspace,'op-${d['id']}',d);

  test('COMMON SAR credit trade, partial vouchers, two source returns, retry and reopen', () async {
    await post(invoice('buy',false));
    await post(invoice('sell',true));
    await cash(voucher('receipt',true));
    await cash(voucher('payment',false));
    expect(await net('sar'), {'ar':4275,'ap':-2125,'cash':850,'inventory':0,
      'revenue':-6000,'cost':3000});
    final returned = {...linked('customer-return','sell'),'accountId':'ar','accountName':'ar'};
    await post(returned);
    await post(linked('vendor-return','buy'));
    await restart();
    await unchanged(() => post(returned), retry:true);
    await unchanged(() => cash(voucher('receipt',true)),retry:true);
    await unchanged(() => post(linked('over','sell',qty:3)));
    await unchanged(() => post(linked('over-buy','buy')));
    final balances = await net('sar');
    expect(balances, {'ar':2275,'ap':-1125,'cash':850,'inventory':0,
      'revenue':-4000,'cost':2000});
    final postings = await db.rawQuery('SELECT journal_id,SUM(debit_minor) d,SUM(credit_minor) c '
      'FROM journal_lines GROUP BY journal_id');
    expect({for(final r in postings) r['journal_id']:[r['d'],r['c']]}, {
      'buy':[3000,3000],'sell':[9000,9000],'receipt':[1725,1725],
      'payment':[875,875],'customer-return':[3000,3000],'vendor-return':[1000,1000],
    });
    final movement = await db.query('stock_posting_lines',orderBy:'rowid');
    expect([for(final m in movement)[m['document_id'],m['after_quantity'],m['after_value']]],
      [['buy',3,3000],['sell',0,0],['customer-return',1,1000],['vendor-return',0,0]]);
    final item = (await db.query('inventory_items',where:"id='p'")).single;
    expect([item['quantity'],item['avgCost']],[0,0]);
    for (final table in ['ledger_entries','journal_entries','sync_outbox','bridge_idempotency_keys']) {
      expect(await db.query(table),hasLength(6));
    }
    print('COMMON-SAR '+jsonEncode({'balances':balances, 'journals':postings, 'units':item['quantity'],
      'avgCost':item['avgCost'], 'values':[for(final row in movement) row['after_value']]}));
  });

  for (final clash in <String,dynamic>{'accountId':'other','currency':'دولار',
      'exchangeRate':0,'paidAmount':1}.entries) {
    test('RETURN rejects caller conflict ${clash.key} with all rows preserved', () async {
      await post(invoice('buy',false));
      await post(invoice('sell',true));
      await unchanged(() => post({...linked('wrong','sell'), clash.key:clash.value}));
      await restart();
      await post(linked('valid','sell',qty:3));
      expect((await net('sar'))['inventory'],3000);
    });
  }

  test('FX isolated USD posting, unsupported mixed currency, partial field and rate rejection', () async {
    final simple = <String,dynamic>{
      'id':'usd','entryDate':date,'kind':'simple-entry','direction':'debit','payment':'balance',
      'currency':'دولار','exchangeRate':1,'accountId':'usdA','counterpartAccountId':'usdB','amount':2.01,
    };
    await cash(simple);
    await unchanged(() => cash({...simple,'id':'mismatch','counterpartAccountId':'ap'}));
    for(final rate in [0,-1,0.00001,1.00001,2]) {
      await unchanged(() => cash({...simple,'id':'fx','exchangeRate':rate}));
      await unchanged(() => post({...invoice('fx-stock',false),'exchangeRate':rate}));
    }
    await unchanged(() => post({...invoice('paid',false),'paidAmount':1}));
    await unchanged(() => cash({...voucher('paid-voucher',true),'paidAmount':1}));
    await unchanged(() => cash({...simple,'id':'void','reversedEntryId':'usd'}));
    await restart();
    expect(await net('usd'),{'usdA':201,'usdB':-201});
    expect(await net('sar'),isEmpty);
  });

  test('COMMON purchase return after repricing leaves 20.00 in both inventory and GL', () async {
    await post(invoice('cheap',false,qty:1,price:10));
    await post(invoice('new',false,qty:1,price:20));
    await post(linked('refund','cheap'));
    await restart();
    final item = (await db.query('inventory_items',where:"id='p'")).single;
    expect([item['quantity'],item['avgCost']],[1,20]);
    expect((await db.query('stock_posting_lines',where:"document_id='refund'")).single['after_value'],2000);
    expect(await net('sar'),{'inventory':2000,'ap':-2000});
  });

  test('COUNT legacy one-time opening, stale origin, batch rollback and fractional sell-out', () async {
    final origin = List.filled(64,'a').join();
    await db.insert('legacy_operational_source', {
      'singleton':1,'sha':origin,'file_name':'qa.back','meta_json':'{}',
    });
    for(final id in ['p','q']) {
      await db.insert('legacy_operational_rows', {
        'collection':'inventory','record_id':id,
        'row_json':jsonEncode({'id':id,'currencyCode':'ريال','quantityUnverified':true,'quantity':97}),
      });
      await db.insert('legacy_unverified_stock',{'item_id':id});
    }
    final originals = await db.query('legacy_operational_rows',orderBy:'record_id');
    Doc count(String id, num qty, num value) => {
      'sourceItemId':id,'warehouseId':'w','entryDate':date,'inventoryAccountId':'inventory',
      'offsetAccountId':'opening','confirmed':true,'evidence':'QA physical count',
      'quantity':qty,'totalValue':value,
    };
    final batch = [count('p',2.5,3.01),count('q',0,0)];
    Future<List<String>> apply() => counts.approveBatch(workspace,batch,expectedSourceSha:origin);
    await unchanged(() => counts.approveBatch(workspace,batch,expectedSourceSha:'stale'));
    await unchanged(() => counts.approveBatch(workspace,[batch.first,count('q',0,0.01)]));
    expect(await apply(),['p','q']);
    await restart();
    await unchanged(apply,retry:true);
    await unchanged(() => counts.approve(workspace,count('p',2.5,3.02)));
    expect(await db.query('legacy_stock_openings'),hasLength(2));
    expect(await db.query('stock_movements'),hasLength(1));
    expect(await net('sar'),{'inventory':301,'opening':-301});
    await post(invoice('first',true,qty:1,price:2));
    expect((await net('sar'))['inventory'],181);
    await post(invoice('final',true,qty:1.5,price:2));
    await restart();
    expect(await net('sar'),{'inventory':0,'opening':-301,'cost':301,'revenue':-500,'ar':500});
    expect(await db.query('legacy_operational_rows',orderBy:'record_id'),originals);
    for(final item in await db.query('inventory_items')) {
      expect([item['quantity'],item['avgCost']],[0,0]);
    }
  });

  test('NUMERIC rejects non-finite, limit overflow and unsafe accumulated journals', () async {
    for(final n in [double.nan,double.infinity,10000000000.01,-0.01,0]) {
      await unchanged(() => cash({...voucher('bad',true),'amount':n}));
    }
    await unchanged(() => post(invoice('large',false,qty:10000000,price:10000000000)));
    await unchanged(() => post(invoice('tooMany',false,qty:10000000.001)));
    const cap = JournalPosting.maxMinor;
    await unchanged(() => JournalPosting(local).post(
      workspaceId:workspace,operationId:'bad-op',journalId:'tooLarge',
      currency:CurrencyCode.sar,createdAt:DateTime.utc(2026,12,11),
      lines:const [
        JournalLine(accountId:'ar',debitMinor:cap),
        JournalLine(accountId:'ap',creditMinor:cap),
        JournalLine(accountId:'ar',debitMinor:1),
        JournalLine(accountId:'ap',creditMinor:1),
      ],
    ));
    await restart();
    expect(await net('sar'),isEmpty);
  });

  test('NUMERIC unsupported fractions of a minor unit are rejected', () async {
    await unchanged(() => cash({...voucher('fraction',true),'amount':1.000000001}));
  });

  test('NUMERIC unsupported fractions of a stock tick are rejected', () async {
    await unchanged(() => post(invoice('fraction',false,qty:1.000000001,price:1,amount:1)));
  });

  test('NUMERIC historical half-cent stock rounds once on final disposal', () async {
    await db.update('inventory_items',{'quantity':1,'avgCost':1.005},where:"id='p'");
    await post(invoice('dispose',true,qty:1,price:2));
    await restart();
    final row = (await db.query('stock_posting_lines')).single;
    expect([row['before_value'],row['after_value']],[101,0]);
    expect(await net('sar'),{'ar':200,'revenue':-200,'cost':101,'inventory':-101});
  });

  test('NUMERIC proportional legacy deficit stays exact through purchase and reversal', () async {
    await db.update('inventory_items',{'quantity':-10000000,'avgCost':999},where:"id='p'");
    await post(invoice('deficit',false,qty:0.125,price:100));
    final row = (await db.query('stock_posting_lines')).single;
    expect([row['before_value'],row['after_value']],[-999000000000,-998999987513]);
    expect(await net('sar'),{'ap':-1250,'inventory':12487,'adjust':-11237});
    await post(linked('cancel','deficit',qty:0.125));
    await restart();
    final last = (await db.query('stock_posting_lines',where:"document_id='cancel'")).single;
    expect([last['after_quantity'],last['after_value']],[-10000000,-999000000000]);
    expect(await net('sar'),{'ap':0,'inventory':0,'adjust':0});
  });
}
