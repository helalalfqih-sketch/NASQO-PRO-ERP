import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/services/automatic_stock_baseline.dart';
import 'package:nasqo_pro_erp/services/legacy_operational_restore.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/stock_invoice_commands.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

const _workspace = 'local-erp-workspace';
const _register = '''
INSERT INTO currencies(id,name) VALUES (1,'ريال');
INSERT INTO customers(id,name) VALUES (1,'Party');
INSERT INTO stores(id,name) VALUES (1,'Main');
INSERT INTO products(id,name,unit,price2,cur) VALUES
  (1,'Known','piece',8,1),(2,'Unknown','piece',9,99);
''';

void main() {
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;
  final local = LocalDatabase.instance;
  final stock = StockInvoiceCommands(local);
  final backup = LocalBackupRestore(local);
  late Directory dir;
  late Database db;

  setUp(() async {
    dir = await Directory.systemTemp.createTemp('nasqo-finance-');
    await databaseFactory.setDatabasesPath(dir.path);
    db = await local.database;
    addTearDown(() async {
      if (db.isOpen) await db.close();
      await dir.delete(recursive: true);
    });
  });

  Future<void> reopen() async {
    final before = await backup.exportNative();
    await db.close();
    db = await local.database;
    expect(await backup.exportNative(), orderedEquals(before));
    expect((await db.rawQuery('PRAGMA integrity_check')).single.values.single, 'ok');
    expect(await db.rawQuery('PRAGMA foreign_key_check'), isEmpty);
  }

  Future<BackupCandidate> inspectSql(String movements) async {
    final file = await File('${dir.path}/register.sql')
        .writeAsString('$_register\n$movements');
    return backup.inspect(file, 'register.sql');
  }

  test('ACC-001 explicit NULL currency is historical, missing fields still fail', () async {
    final before = await backup.exportNative();
    const fields = 'id,per_id,dain,madin,bill_type';
    final candidate = await inspectSql(
      'INSERT INTO input_move($fields,cur) VALUES (1,1,20,0,2,NULL);',
    );
    expect(candidate.meta['unknownCurrencies'], 1);
    expect(candidate.collections['ledger']!.single['currency'], 'عملة غير معرّفة');
    for (final row in [
      'INSERT INTO input_move($fields) VALUES (1,1,20,0,2);',
      'INSERT INTO input_move($fields,cur) VALUES (1,1,NULL,0,2,1);',
      'INSERT INTO input_move($fields,cur,cur_id) VALUES (1,1,20,0,2,1,2);',
    ]) {
      await expectLater(inspectSql(row), throwsFormatException);
    }
    expect(await backup.exportNative(), orderedEquals(before));
  });

  const insert = 'INSERT INTO input_move(id,per_id,dain,madin,bill_type,cur,curprice)';
  for (final token in [
    '1.00000000000000001', '1e-4000', '90071992547409.93', "'1,23'", "'١٬٢٣'",
  ]) {
    test('ACC-001/002 preserve raw SQL evidence before coercion of $token', () async {
      final before = await backup.exportNative();
      await expectLater(inspectSql('$insert VALUES (1,1,$token,0,2,1,1);'),
          throwsFormatException);
      expect(await backup.exportNative(), orderedEquals(before));
    });
  }

  test('ACC-002 exact localized amounts and historical SQL exponents survive', () async {
    final candidate = await inspectSql("$insert VALUES (1,1,'١٬٢٣٤٫٥٦',0,2,1,1e-7);");
    final row = candidate.collections['ledger']!.single;
    expect(row['amount'], 1234.56);
    expect(row['exchangeRate'], 0.0000001);
  });

  test('INV-001 unresolved history cannot issue or open operational stock', () async {
    final candidate = await inspectSql('''
$insert VALUES (1,1,0,3.01,3,1,1),(2,1,30,0,2,99,1),(3,1,0,18,3,99,1);
INSERT INTO bill_details(id,bill_id,prod_id,store_id,amount,price,total,unitnum) VALUES
 (1,1,1,1,2,1,2,1),(2,1,1,1,1,1.01,1.01,1),
 (3,2,1,1,2,15,30,1),(4,3,2,1,2,9,18,1);
''');
    await LegacyOperationalRestore(local).activate(candidate, prepareForUse: true);
    await reopen();
    final before = await backup.exportNative();
    await HybridLocalSnapshotAdapter.readFromDevice(prepareForUse: true);
    expect(await backup.exportNative(), orderedEquals(before));
    expect(await LegacyOperationalRestore.original(db), orderedEquals(candidate.bytes));
    expect(await db.query('stock_movements'), isEmpty);
    final openings = await AutomaticStockBaseline.read(db);
    expect(openings.keys, unorderedEquals(['legacy-prod-1']));
    final opening = openings['legacy-prod-1']!;
    expect(opening['quantity'], 3);
    expect(opening['value_minor'], 301);
    expect(opening['currency'], 'sar');
    expect((await db.query('legacy_unverified_stock')).single['item_id'], 'legacy-prod-2');
    final rows = await db.query('journal_lines');
    expect(rows, hasLength(2));
    expect({for (final r in rows) r['account_id']: [r['debit_minor'], r['credit_minor']]}, {
      opening['inventory_account_id']: [301, 0],
      opening['offset_account_id']: [0, 301],
    });
    await AutomaticStockBaseline.validate(db);
  });

  Future<void> seedSale() async {
    var code = 0;
    for (final id in ['client', 'supplier', 'inventory', 'sales', 'cost', 'usd']) {
      await db.insert('accounts', {
        'id': id, 'name': id, 'category': 'shop', 'phone': '', 'creditLimit': 0,
        'currency': id == 'usd' ? 'usd' : 'sar', 'isCashAccount': 0, 'note': '',
        'openingBalance': 0, 'openingDirection': 'debit', 'codeNumber': ++code,
      });
    }
    await db.execute("INSERT INTO warehouses VALUES ('wh','Main','',1)");
    await db.execute("INSERT INTO inventory_items VALUES ('item','Test','piece',0,0,'wh',0,'')");
    for (final (id, quantity, price, total) in [
      ('buy-a', 2, 1, 2), ('buy-b', 1, 1.01, 1.01), ('sale', 3, 4, 12),
      ('later', 1, 9, 9),
    ]) {
      final sale = id == 'sale';
      await stock.post(_workspace, id, {
        'id': id, 'kind': 'invoice', 'invoiceContent': 'items', 'payment': 'credit',
        'direction': sale ? 'debit' : 'credit', 'warehouseId': 'wh',
        'currency': 'ريال', 'entryDate': '2026-11-01', 'amount': total,
        'accountId': sale ? 'client' : 'supplier',
        'counterpartAccountId': sale ? 'sales' : 'inventory',
        if (sale) 'inventoryAccountId': 'inventory',
        if (sale) 'costAccountId': 'cost',
        'lines': [
          {'inventoryItemId': 'item', 'quantity': quantity, 'price': price, 'total': total},
        ],
      });
    }
  }

  Future<void> refund(String id, int quantity) async {
    await stock.post(_workspace, id, {
      'id': id, 'kind': 'return', 'entryDate': '2026-11-02',
      'originalInvoiceId': 'sale',
      'returnLines': [{'itemId': 'item', 'quantity': quantity}],
    });
  }

  Future<Map<String, Object?>> line(String id) async =>
      (await db.query('stock_posting_lines',
          where: 'document_id = ?', whereArgs: [id])).single;

  Future<File> editedBackup(void Function(Map<String, dynamic>) edit) async {
    final source = jsonDecode(utf8.decode(await backup.exportNative())) as Map<String, dynamic>;
    final body = jsonDecode(source['payload'] as String);
    edit(body['tables'] as Map<String, dynamic>);
    final payload = jsonEncode(body);
    return File('${dir.path}/copy.back').writeAsString(jsonEncode({
      ...source,
      'payload': payload, 'sha256': sha256.convert(utf8.encode(payload)).toString(),
    }));
  }

  test('ACC-002 nested native stock JSON cannot round a raw token on restore', () async {
    await seedSale();
    final before = await backup.exportNative();
    final file = await editedBackup((tables) {
      final row = tables['stock_posting_lines'][0];
      final original = row['line_json'] as String;
      row['line_json'] = original.replaceFirst('"quantity":2', '"quantity":2.00000000000000001');
      expect(row['line_json'], isNot(original));
    });
    await expectLater(backup.inspect(file, 'copy.back'), throwsFormatException);
    expect(await backup.exportNative(), orderedEquals(before));
  });

  for (final conflict in ['leg', 'header', 'document', 'same-account']) {
    test('JOURNAL-001 balanced native restore rejects $conflict conflict', () async {
      await seedSale();
      final before = await backup.exportNative();
      final file = await editedBackup((tables) {
        if (conflict == 'header') {
          tables['journal_entries'][0]['currency'] = 'usd';
        } else if (conflict == 'document') {
          tables['ledger_entries'][0]['currency'] = 'usd';
        } else {
          tables['journal_lines'][0]['account_id'] = conflict == 'leg' ? 'usd' : 'inventory';
        }
      });
      Future<void> restore() async {
        final candidate = await backup.inspect(file, 'copy.back');
        await backup.restoreNative(candidate, replacementSha: sha256.convert(before).toString());
      }
      await expectLater(restore(), throwsA(anyOf(isA<StateError>(), isA<FormatException>())));
      expect(await backup.exportNative(), orderedEquals(before));
      await reopen();
    });
  }

  for (final source in ['sale', 'partial']) {
    test('INV-001/JOURNAL-001 reject conflicting $source cost without a second posting', () async {
      await seedSale();
      await refund('partial', 1);
      final row = await line(source);
      final detail = jsonDecode(row['line_json'] as String);
      detail['cost_minor'] = (detail['cost_minor'] as int) + 1;
      await db.update('stock_posting_lines', {'line_json': jsonEncode(detail)},
          where: 'document_id = ?', whereArgs: [source]);
      final before = await backup.exportNative();
      await expectLater(refund('rest', 2), throwsStateError);
      expect(await backup.exportNative(), orderedEquals(before));
      await reopen();
    });
  }

  test('INV-001/JOURNAL-001 uneven returns restore sold cost after a later purchase', () async {
    await seedSale();
    await refund('partial', 1);
    await refund('rest', 2);
    await reopen();
    final before = await backup.exportNative();
    await refund('rest', 2);
    expect(await backup.exportNative(), orderedEquals(before));
    final rows = await db.query('stock_posting_documents',
        where: 'return_original_id = ?', whereArgs: ['sale']);
    expect(rows.map((r) => r['id']), unorderedEquals(['partial', 'rest']));
    for (final (id, prior, after, amount, cost) in [
      ('partial', 900, 1000, 400, 100), ('rest', 1000, 1201, 800, 201),
    ]) {
      final row = await line(id);
      expect(row['before_value'], prior);
      expect(row['after_value'], after);
      final legs = await db.query('journal_lines',
          where: 'journal_id = ?', whereArgs: [id]);
      expect(legs, hasLength(4));
      expect({for (final r in legs) r['account_id']: [r['debit_minor'], r['credit_minor']]}, {
        'client': [0, amount], 'sales': [amount, 0],
        'cost': [0, cost], 'inventory': [cost, 0],
      });
    }
    expect((await db.query('inventory_items')).single['quantity'], 4);
  });
}
