import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/stock_invoice_commands.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;
  const workspace = 'local-erp-workspace';
  final local = LocalDatabase.instance;
  final stock = StockInvoiceCommands(local);
  final backup = LocalBackupRestore(local);
  late Directory dir;
  late Database db;

  setUp(() async {
    dir = await Directory.systemTemp.createTemp('nasqo-source-');
    await databaseFactory.setDatabasesPath(dir.path);
    db = await local.database;
    addTearDown(() async {
      if (db.isOpen) await db.close();
      await dir.delete(recursive: true);
    });
    var code = 0;
    for (final id in ['client', 'sales', 'cost', 'asset', 'tax', 'other']) {
      await db.insert('accounts', {
        'id': id, 'name': id, 'category': 'shop', 'phone': '', 'creditLimit': 0,
        'currency': 'sar', 'isCashAccount': 0, 'note': '', 'openingBalance': 0,
        'openingDirection': 'debit', 'codeNumber': ++code,
      });
    }
    await db.execute("INSERT INTO warehouses VALUES ('wh','Main','',1)");
    await db.execute("INSERT INTO inventory_items VALUES ('item','Test','piece',2,1.505,'wh',0,'')");
    await stock.post(workspace, 'sale', {
      'id': 'sale', 'kind': 'invoice', 'invoiceContent': 'items', 'payment': 'credit',
      'direction': 'debit', 'warehouseId': 'wh', 'currency': 'ريال', 'entryDate': '2026-11-01',
      'accountId': 'client', 'counterpartAccountId': 'sales',
      'inventoryAccountId': 'asset', 'costAccountId': 'cost',
      'taxAccountId': 'tax', 'taxRateBps': 500, 'taxAmount': 0.40, 'amount': 8.39,
      'lines': [
        {'inventoryItemId': 'item', 'quantity': 2, 'price': 4, 'discount': 0.01, 'total': 7.99},
      ],
    });
    await stock.post(workspace, 'refund', {
      'id': 'refund', 'kind': 'return', 'entryDate': '2026-11-02',
      'originalInvoiceId': 'sale', 'returnLines': [{'itemId': 'item', 'quantity': 1}],
    });
  });

  Future<void> restore(void Function(Map<String, dynamic>) edit) async {
    final bytes = await backup.exportNative();
    final envelope = jsonDecode(utf8.decode(bytes)) as Map<String, dynamic>;
    final body = jsonDecode(envelope['payload'] as String);
    edit(body['tables'] as Map<String, dynamic>);
    final payload = jsonEncode(body);
    final file = await File('${dir.path}/source.back').writeAsString(jsonEncode({
      ...envelope, 'payload': payload, 'sha256': sha256.convert(utf8.encode(payload)).toString(),
    }));
    final source = await backup.inspect(file, 'source.back');
    await backup.restoreNative(source, replacementSha: sha256.convert(bytes).toString());
  }

  Future<void> reopen() async {
    await db.close();
    db = await local.database;
    expect((await db.rawQuery('PRAGMA integrity_check')).single.values.single, 'ok');
    expect(await db.rawQuery('PRAGMA foreign_key_check'), isEmpty);
  }

  test('JOURNAL-001 restore old credit headers, metadata edits and a linked partial return', () async {
    await restore((tables) {
      for (final row in tables['stock_posting_documents']) {
        final header = jsonDecode(row['document_json'] as String) as Map<String, dynamic>;
        header.remove('payment');
        row['document_json'] = jsonEncode(header);
      }
      tables['ledger_entries'][0]['details'] = 'Amended reference';
    });
    await reopen();
    expect(await db.query('journal_entries'), hasLength(2));
    final legs = await db.query('journal_lines', where: "journal_id='refund'");
    expect({for (final r in legs) r['account_id']: [r['debit_minor'], r['credit_minor']]}, {
      'client': [0, 420], 'sales': [400, 0], 'tax': [20, 0], 'asset': [151, 0], 'cost': [0, 151],
    });
    await stock.post(workspace, 'rest', {
      'id': 'rest', 'kind': 'return', 'entryDate': '2026-11-03', 'originalInvoiceId': 'sale',
    });
    expect((await db.query('stock_posting_lines', where: "document_id='rest'")).single['after_value'], 301);
  });

  for (final conflict in [
    'amount', 'client', 'sales', 'tax', 'missing-journal', 'cost-pair', 'line-cost', 'return-cost',
  ]) {
    test('JOURNAL-001/INV-001 native restore rejects conflicting stock $conflict', () async {
      final before = await backup.exportNative();
      await expectLater(restore((tables) {
        final journals = tables['journal_lines'] as List;
        if (conflict == 'amount') {
          tables['ledger_entries'][0]['amount'] = 8.40;
        } else if (conflict == 'missing-journal') {
          (tables['journal_entries'] as List).removeWhere((r) => r['id'] == 'refund');
          journals.removeWhere((r) => r['journal_id'] == 'refund');
        } else if (conflict == 'line-cost' || conflict == 'return-cost') {
          final id = conflict == 'line-cost' ? 'sale' : 'refund';
          final row = (tables['stock_posting_lines'] as List).singleWhere((r) => r['document_id'] == id);
          final detail = jsonDecode(row['line_json'] as String);
          detail['cost_minor'] = (detail['cost_minor'] as int) + 1;
          row['line_json'] = jsonEncode(detail);
        } else if (conflict == 'cost-pair') {
          final legs = journals.where((r) => r['journal_id'] == 'sale');
          legs.singleWhere((r) => r['account_id'] == 'asset')['credit_minor'] = 300;
          legs.singleWhere((r) => r['account_id'] == 'cost')['debit_minor'] = 300;
        } else {
          journals.singleWhere((r) =>
              r['journal_id'] == 'refund' && r['account_id'] == conflict)['account_id'] = 'other';
        }
      }), throwsStateError);
      await reopen();
      expect(await backup.exportNative(), orderedEquals(before));
    });
  }
}
