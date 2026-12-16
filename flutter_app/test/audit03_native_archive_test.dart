import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/services/legacy_history_reports.dart';
import 'package:nasqo_pro_erp/services/legacy_operational_restore.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;
  final local = LocalDatabase.instance;
  final backup = LocalBackupRestore(local);
  late Directory dir;
  late Database db;

  setUp(() async {
    dir = await Directory.systemTemp.createTemp('nasqo-archive-');
    await databaseFactory.setDatabasesPath(dir.path);
    db = await local.database;
    addTearDown(() async {
      await db.close();
      await dir.delete(recursive: true);
    });
  });

  Future<BackupCandidate> unified({
    Map<String, dynamic> product = const {},
    Map<String, dynamic> line = const {},
    Object? transferQuantity = 1,
  }) async {
    final file = await File('${dir.path}/archive.json').writeAsString(jsonEncode({
      'format': 'nasqo-unified-sqlite-export-v2', 'version': 2,
      'workspace': {'companyName': 'Fixture', 'defaultCurrency': 'ريال'},
      'accounts': [
        {'id': 'client', 'name': 'Client', 'category': 'clients', 'currency': 'ريال'},
      ],
      'warehouses': [
        {'id': 'a', 'name': 'First', 'isDefault': true}, {'id': 'b', 'name': 'Second'},
      ],
      'inventory': [
        {'id': 'item', 'name': 'Item', 'unit': 'kg', 'warehouseId': 'a',
          'quantity': 2, 'avgCost': 3, 'quantityUnverified': false, ...product},
      ],
      'ledger': [
        {'id': 'buy', 'accountId': 'client', 'kind': 'invoice', 'direction': 'credit',
          'invoiceContent': 'items', 'warehouseId': 'a', 'amount': 6,
          'entryNumber': 1, 'entryDate': '2026-11-01', 'currency': 'ريال',
          'lines': [
            {'inventoryItemId': 'item', 'quantity': 2, 'price': 3, 'total': 6,
              'bonus': '', 'discount': null, ...line},
          ]},
      ],
      'stockTransfers': [
        {'id': 1, 'fromWarehouseId': 'a', 'toWarehouseId': 'b',
          'lines': [
            {'id': 1, 'inventoryItemId': 'item', 'quantity': transferQuantity, 'unitNum': 1},
          ]},
      ],
    }));
    return backup.inspect(file, 'archive.json');
  }

  test('ACC-002 omitted inventory currency keeps its historical default', () async {
    final item = (await unified()).collections['inventory']!.single;
    expect(item['currencyCode'], 'ريال');
    expect(item['quantityUnverified'], false);
  });

  for (final currency in [null, '  ']) {
    test('INV-001 explicit inventory currency "$currency" cannot become SAR', () async {
      final source = await unified(product: {'currencyCode': currency});
      await LegacyOperationalRestore(local).activate(source, prepareForUse: true);
      expect(await LegacyOperationalRestore.original(db), orderedEquals(source.bytes));
      final item = source.collections['inventory']!.single;
      expect(item['currencyCode'], 'عملة غير معرّفة');
      expect(item['quantityUnverified'], true);
      expect((await db.query('legacy_unverified_stock')).single['item_id'], 'item');
      expect((await db.query('inventory_items')).single['quantity'], 0);
      expect(await db.query('journal_entries'), isEmpty);
      expect(await db.query('stock_movements'), isEmpty);
    });
  }

  test('ACC-002 typed native currency preserves currency2 but rejects invalid enum names', () async {
    await db.insert('accounts', {
      'id': 'test', 'name': 'Test', 'category': 'shop', 'phone': '', 'creditLimit': 0,
      'currency': 'currency2', 'isCashAccount': 0, 'note': '', 'openingBalance': 0,
      'openingDirection': 'debit', 'codeNumber': 1,
    });
    final file = File('${dir.path}/native.back');
    await file.writeAsBytes(await backup.exportNative());
    expect((await backup.inspect(file, 'native.back')).nativeTables!['accounts']!
        .single['currency'], 'currency2');
    await db.update('accounts', {'currency': 'unrecognized'});
    final before = await backup.exportNative();
    await file.writeAsBytes(before);
    await expectLater(backup.inspect(file, 'native.back'), throwsFormatException);
    expect(await backup.exportNative(), orderedEquals(before));
  });

  for (final field in ['quantity', 'price', 'total', 'discount', 'bonus', 'unitCostAtSale']) {
    test('ACC-001 reject invalid archived line $field before activation', () async {
      final before = await backup.exportNative();
      await expectLater(unified(line: {field: '١٬٢٣'}), throwsFormatException);
      expect(await backup.exportNative(), orderedEquals(before));
    });
  }

  test('ACC-001 localized historical values remain numeric in movement projections', () async {
    final source = await unified(
      line: {'quantity': '٢', 'price': '٣٫٠٠', 'total': '٦'},
      transferQuantity: '١٫٥',
    );
    final line = (source.collections['ledger']!.single['lines'] as List).single;
    expect([line['quantity'], line['price'], line['total']], [2, 3, 6]);
    expect(source.collections['source_trans_details']!.single['amount'], 1.5);
  });

  test('INV-001 reject ambiguous transfer quantities in unified and legacy SQL', () async {
    final before = await backup.exportNative();
    final sql = await File('${dir.path}/source.sql').writeAsString('''
INSERT INTO customers(id,name) VALUES(1,'Party');
INSERT INTO stores(id,name) VALUES(1,'A'),(2,'B');
INSERT INTO products(id,name) VALUES(1,'Item');
INSERT INTO input_move(id,per_id,dain,madin,bill_type,cur) VALUES(1,1,0,6,3,1);
INSERT INTO store_trans(id,store_id1,store_id2) VALUES(1,1,2);
INSERT INTO trans_details(id,bill_id,prod_id,amount) VALUES(1,1,1,'1,23');
''');
    await expectLater(backup.inspect(sql, 'source.sql'), throwsFormatException);
    await expectLater(unified(transferQuantity: '1 2'), throwsFormatException);
    expect(await backup.exportNative(), orderedEquals(before));
  });

  test('INV-001 old unparseable transfer is unresolved, valid quantity conserved', () {
    final report = LegacyHistoryReports.transfers(
      [{'id': 'item', 'legacyId': 1}],
      [{'id': 'legacy-wh-1'}, {'id': 'legacy-wh-2'}],
      [
        {'id': 1, 'store_id1': 1, 'store_id2': 2},
        {'id': 2, 'store_id1': 1, 'store_id2': 2},
      ],
      [
        {'bill_id': 1, 'prod_id': 1, 'amount': '1,23'},
        {'bill_id': 2, 'prod_id': 1, 'amount': '١٫٥'},
      ],
    );
    expect(report['unresolvedIds'], ['1']);
    expect(report['skippedLines'], 1);
    expect(report['netByItem'], {
      'item': {'legacy-wh-1': -1.5, 'legacy-wh-2': 1.5},
    });
  });
}
