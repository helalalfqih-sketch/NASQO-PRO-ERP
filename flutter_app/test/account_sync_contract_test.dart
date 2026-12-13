import 'dart:io';
import 'dart:isolate';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/models/erp_models.dart';
import 'package:nasqo_pro_erp/services/http_sync_transport.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/remote_account_applier.dart';
import 'package:nasqo_pro_erp/services/sqlite_remote_change_store.dart';
import 'package:nasqo_pro_erp/services/sync_engine.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

const workspace = 'example';

class _Transport implements SyncTransport {
  final rows = <Map<String, dynamic>>[];
  final pushes = <String>[];
  void Function()? afterPush;

  @override
  Future<String> push(String w, String id, String type, Map<String, dynamic> payload) async {
    pushes.add(type);
    if (rows.isEmpty) {
      rows.add({'workspace_id': w, 'operation_id': id, 'server_revision': '1',
        'operation_type': type, 'payload': payload});
    }
    afterPush?.call();
    return '1';
  }

  @override
  Future<SyncPage> pull(String w, String? cursor) async {
    final page = rows.skip(int.parse(cursor ?? '0')).toList();
    return SyncPage(page.isEmpty ? cursor ?? '0' : page.last['server_revision'] as String, page);
  }
}

Future<Database> _open(String folder) async {
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;
  await databaseFactory.setDatabasesPath(folder);
  return LocalDatabase.instance.database;
}

// Close the file and exit this isolate before testing queue recovery.
Future<void> _offline(String folder) async {
  final db = await _open(folder);
  final local = LocalDatabase.instance;
  try {
    await local.createAccountAtomic(workspace, 'create', const AccountRecord(
        id: 'customer', name: 'Test', category: AccountCategory.clients));
    await db.insert('warehouses', {'id': 'w', 'name': 'Warehouse', 'details': '', 'isDefault': 0});
    await db.insert('inventory_items', {'id': 'item', 'name': 'Product', 'unit': 'piece',
      'quantity': 10, 'avgCost': 2, 'warehouseId': 'w', 'minThreshold': 0, 'sku': ''});
    await local.createSaleAtomic(workspaceId: workspace, operationId: 'sale',
      entry: const LedgerEntryRecord(id: 'invoice', accountId: 'customer', accountName: 'Test',
        kind: LedgerKind.invoice, typeLabel: 'Sale', payment: PaymentMethod.credit,
        direction: EntryDirection.debit, amount: 6, warehouseId: 'w',
        entryNumber: 1, entryDate: '2026-01-01'),
      lines: [{'item_id': 'item', 'quantity': 2, 'unit_price_minor': 300}]);
  } finally {
    await db.close();
  }
}

void main() {
  test('unsupported commands cannot request authentication or send data', () async {
    var requested = false;
    final transport = HttpSyncTransport(Uri.parse('https://example.invalid'), () async {
      requested = true;
      throw StateError('No network in this test');
    });
    await expectLater(transport.push(workspace, 'sale', 'sale.create', {}), throwsStateError);
    await expectLater(transport.push(workspace, 'create', 'account.create',
      {'id': 'x', 'journal': []}), throwsFormatException);
    expect(requested, isFalse);
  });

  test('account sync preserves offline financial records and rejects invalid acknowledgements, pages and sessions', () async {
    final dir = await Directory.systemTemp.createTemp('nasqo-account-scope-');
    final path = dir.path;
    await Isolate.run(() => _offline(path));
    final db = await _open(path);
    final local = LocalDatabase.instance;
    addTearDown(() async {
      await db.close();
      await dir.delete(recursive: true);
    });

    Future<Map<String, Object>> financialSnapshot() async => {
      for (final name in ['ledger_entries', 'invoice_lines', 'stock_movements',
          'inventory_items', 'journal_entries', 'journal_lines'])
        name: await db.query(name),
    };
    final original = await financialSnapshot();
    expect((await db.query('inventory_items')).single['quantity'], 8);
    expect((await db.query('ledger_entries')).single['amount'], 6);
    expect(await local.pendingOperations(workspace), hasLength(2));
    final transport = _Transport();
    var signedIn = true;
    bool active() => signedIn;
    final store = SqliteRemoteChangeStore(local, applyRemoteAccount, sessionCurrent: active);
    final engine = SyncEngine(local, transport, store,
        authorize: (txn) => requireSyncEnrollment(txn, workspace, active));
    expect(() => SyncEngine(local, transport, store, allowedOperationTypes: {'sale.create'}),
        throwsArgumentError);

    await expectLater(engine.synchronize(workspace), throwsStateError);
    await db.insert('erp_state', {'stateKey': 'sync_workspace_binding',
        'payloadJson': 'other', 'updatedAt': '2026-01-01'});
    await expectLater(engine.synchronize(workspace), throwsStateError);
    expect(transport.pushes, isEmpty);
    await db.update('erp_state', {'payloadJson': workspace},
        where: 'stateKey = ?', whereArgs: ['sync_workspace_binding']);
    transport.afterPush = () { signedIn = false; };
    await expectLater(engine.synchronize(workspace), throwsStateError);
    expect(await local.pendingOperations(workspace), hasLength(2));

    signedIn = true;
    transport.afterPush = null;
    final echo = transport.rows.single;
    final account = echo['payload'] as Map<String, dynamic>;
    echo['payload'] = {...account, 'name': 'Unexpected'};
    await expectLater(engine.synchronize(workspace), throwsStateError);
    expect(await store.cursor(workspace), isNull);
    expect(await db.query('sync_inbox'), isEmpty);
    echo['payload'] = Map<String, dynamic>.fromEntries(account.entries.toList().reversed);
    await engine.synchronize(workspace);
    expect(transport.pushes, ['account.create', 'account.create']);
    expect(await store.cursor(workspace), '1');
    await expectLater(local.acknowledgeOperation(workspace, 'sale', '1'), throwsStateError);

    final edit = <String, dynamic>{...echo, 'operation_type': 'account.update',
      'operation_id': 'edit', 'server_revision': '2',
      'payload': {'id': account['id'], 'before': account, 'after': {...account, 'name': 'Updated'}}};
    for (final invalid in [
      {...edit, 'server_revision': '3'}, {...edit, 'operation_id': 'create'},
      {...edit, 'operation_type': 'sale.create'}, {...edit, 'workspace_id': 'other'},
    ]) {
      transport.rows.add(invalid);
      await expectLater(engine.synchronize(workspace), throwsStateError);
      transport.rows.removeLast();
      expect(await store.cursor(workspace), '1');
    }
    // The second operation uses a stale pre-image. The first must roll back too.
    transport.rows.addAll([edit, {...edit, 'operation_id': 'stale', 'server_revision': '3'}]);
    await expectLater(engine.synchronize(workspace), throwsStateError);
    expect((await db.query('accounts')).single['name'], 'Test');
    expect(await db.query('sync_inbox'), hasLength(1));
    expect(await store.cursor(workspace), '1');
    transport.rows.removeLast();
    await engine.synchronize(workspace);
    await engine.synchronize(workspace);
    expect((await db.query('accounts')).single['name'], 'Updated');
    expect(await db.query('sync_inbox'), hasLength(2));
    expect(await store.cursor(workspace), '2');
    expect((await local.pendingOperations(workspace)).single['operation_id'], 'sale');
    expect(await financialSnapshot(), original);
    expect(await db.rawQuery('PRAGMA foreign_key_check'), isEmpty);
    expect((await db.rawQuery('PRAGMA integrity_check')).single.values.single, 'ok');
  });
}
