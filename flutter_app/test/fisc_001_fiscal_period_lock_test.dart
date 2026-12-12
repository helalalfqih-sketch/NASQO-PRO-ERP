import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/hybrid_read_only_protocol.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/models/erp_models.dart';
import 'package:nasqo_pro_erp/services/journal_posting.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_document_commands.dart';
import 'package:nasqo_pro_erp/services/local_document_lifecycle.dart';
import 'package:nasqo_pro_erp/services/local_workspace_settings.dart';
import 'package:nasqo_pro_erp/services/stock_invoice_commands.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

Future<Map<String, List<Map<String, Object?>>>> dumpDb(LocalDatabase local) async {
  final db = await local.database;
  final tables = [
    'accounts',
    'warehouses',
    'inventory_items',
    'ledger_entries',
    'invoice_lines',
    'journal_entries',
    'journal_lines',
    'stock_movements',
    'stock_posting_documents',
    'stock_posting_lines',
    'erp_state',
  ];
  return {
    for (final t in tables) t: await db.query(t, orderBy: 'rowid'),
  };
}

void main() {
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;

  late Directory dir;
  late LocalDatabase local;

  setUpAll(() async {
    dir = await Directory.systemTemp.createTemp('nasqo-fisc-001-');
    await databaseFactory.setDatabasesPath(dir.path);
    local = LocalDatabase.instance;
    final db = await local.database;
    Future<void> addAcc(String id, String name, String cat, int code, {bool cash = false}) async {
      await db.insert('accounts', {
        'id': id,
        'name': name,
        'category': cat,
        'phone': '',
        'creditLimit': 0.0,
        'currency': 'sar',
        'isCashAccount': cash ? 1 : 0,
        'note': '',
        'openingBalance': 0.0,
        'openingDirection': 'debit',
        'codeNumber': code,
      });
    }
    await addAcc('acc_cust', 'عميل اختبار', 'clients', 1);
    await addAcc('acc_rev', 'مبيعات', 'sales', 2);
    await addAcc('acc_inv', 'المخزون', 'shop', 3);
    await addAcc('acc_cogs', 'تكلفة البضاعة', 'shop', 4);
    await addAcc('acc_cash', 'الصندوق', 'shop', 5, cash: true);
    await db.insert('warehouses', {'id': 'wh_1', 'name': 'المخزن الرئيسي', 'details': '', 'isDefault': 1});
    await db.insert('inventory_items', {
      'id': 'item_1',
      'name': 'صنف مقفل',
      'unit': 'حبة',
      'quantity': 10.0,
      'avgCost': 50.0,
      'warehouseId': 'wh_1',
      'minThreshold': 1.0,
      'sku': 'SKU-FISC',
    });
    await db.insert('erp_state', {
      'stateKey': 'sync_workspace_binding',
      'payloadJson': 'local-erp-workspace',
      'updatedAt': '2026-12-01T00:00:00Z',
    });
  });

  tearDownAll(() async {
    final db = await local.database;
    await db.close();
    if (dir.existsSync()) dir.deleteSync(recursive: true);
  });

  test('FISC-001: persists valid closedUntilDate, rejects invalid dates, and survives fresh SQLite reopen', () async {
    final settings = LocalWorkspaceSettings(local);

    await expectLater(
      settings.save('local-erp-workspace', {'closedUntilDate': '2026-02-30'}),
      throwsA(isA<ArgumentError>()),
    );
    await expectLater(
      settings.save('local-erp-workspace', {'closedUntilDate': '2026-12-01T10:00:00Z'}),
      throwsA(isA<ArgumentError>()),
    );

    await settings.save('local-erp-workspace', {'closedUntilDate': '2026-11-30'});
    final db = await local.database;
    final read = await LocalWorkspaceSettings.read(db);
    expect(read['closedUntilDate'], '2026-11-30');

    // Open an independent fresh SQLite reader to verify durable persistence across restart
    final reader = await databaseFactoryFfi.openDatabase(
      db.path,
      options: OpenDatabaseOptions(readOnly: true, singleInstance: false),
    );
    try {
      final afterReopen = await LocalWorkspaceSettings.read(reader);
      expect(afterReopen['closedUntilDate'], '2026-11-30');
    } finally {
      await reader.close();
    }

    // Clear lock with null
    await settings.save('local-erp-workspace', {'closedUntilDate': null});
    final unlocked = await LocalWorkspaceSettings.read(db);
    expect(unlocked.containsKey('closedUntilDate'), isFalse);
  });

  test('FISC-001: enforces fiscal lock across all Android financial write entry points with zero mutation on rejection', () async {
    final settings = LocalWorkspaceSettings(local);
    final docs = LocalDocumentCommands(local);
    final stock = StockInvoiceCommands(local);
    final journals = JournalPosting(local);
    final lifecycle = LocalDocumentLifecycle(local);

    // Post a legitimate historical stock invoice BEFORE locking the period
    final origId = await stock.post('local-erp-workspace', 'op-pre-lock-sale', {
      'id': 'inv-pre-lock',
      'accountId': 'acc_cust',
      'counterpartAccountId': 'acc_rev',
      'inventoryAccountId': 'acc_inv',
      'costAccountId': 'acc_cogs',
      'warehouseId': 'wh_1',
      'kind': 'invoice',
      'invoiceContent': 'items',
      'direction': 'debit',
      'payment': 'credit',
      'currency': 'ريال',
      'amount': 100.0,
      'entryNumber': 101,
      'entryDate': '2026-11-20',
      'typeLabel': 'فاتورة بيع',
      'documentNumber': 'INV-101',
      'details': 'قبل الإقفال',
      'lines': [
        {'inventoryItemId': 'item_1', 'quantity': 1, 'price': 100.0, 'total': 100.0, 'unitNum': 1}
      ],
    });

    // Lock fiscal period through 2026-11-30
    await settings.save('local-erp-workspace', {'closedUntilDate': '2026-11-30'});
    final snapshotBefore = await dumpDb(local);

    // 1. LocalDocumentCommands (voucher on boundary date 2026-11-30 -> REJECTED)
    await expectLater(
      docs.post('local-erp-workspace', 'op-closed-voucher', {
        'id': 'vch-closed',
        'accountId': 'acc_cust',
        'counterpartAccountId': 'acc_cash',
        'kind': 'voucher',
        'direction': 'credit',
        'payment': 'cash',
        'currency': 'ريال',
        'amount': 25.0,
        'entryNumber': 102,
        'entryDate': '2026-11-30',
        'typeLabel': 'سند قبض',
      }),
      throwsA(isA<StateError>().having((e) => e.message, 'message', contains('فترة مالية مغلقة'))),
    );

    // 2. StockInvoiceCommands.post (before boundary 2026-11-25 -> REJECTED)
    await expectLater(
      stock.post('local-erp-workspace', 'op-closed-stock', {
        'id': 'inv-closed',
        'accountId': 'acc_cust',
        'counterpartAccountId': 'acc_rev',
        'inventoryAccountId': 'acc_inv',
        'costAccountId': 'acc_cogs',
        'warehouseId': 'wh_1',
        'kind': 'invoice',
      'invoiceContent': 'items',
        'direction': 'debit',
        'payment': 'credit',
        'currency': 'ريال',
        'amount': 100.0,
        'entryNumber': 103,
        'entryDate': '2026-11-25',
        'typeLabel': 'فاتورة بيع',
        'lines': [
          {'inventoryItemId': 'item_1', 'quantity': 1, 'price': 100.0, 'total': 100.0, 'unitNum': 1}
        ],
      }),
      throwsA(isA<StateError>().having((e) => e.message, 'message', contains('فترة مالية مغلقة'))),
    );

    // 3. StockInvoiceCommands.reverse on closed date 2026-11-28 -> REJECTED
    await expectLater(
      stock.reverse('local-erp-workspace', 'op-closed-ret', 'ret-closed', origId, 104, '2026-11-28', null),
      throwsA(isA<StateError>().having((e) => e.message, 'message', contains('فترة مالية مغلقة'))),
    );

    // 4. JournalPosting.post on closed date 2026-11-30 -> REJECTED
    await expectLater(
      journals.post(
        workspaceId: 'local-erp-workspace',
        operationId: 'op-closed-jrnl',
        journalId: 'jrnl-closed',
        currency: CurrencyCode.sar,
        createdAt: DateTime.utc(2026, 11, 30, 12, 0),
        lines: const [
          JournalLine(accountId: 'acc_cust', debitMinor: 5000),
          JournalLine(accountId: 'acc_rev', creditMinor: 5000),
        ],
      ),
      throwsA(isA<StateError>().having((e) => e.message, 'message', contains('فترة مالية مغلقة'))),
    );

    // 5. LocalDocumentLifecycle.amendMetadata on document in closed period -> REJECTED
    await expectLater(
      lifecycle.amendMetadata('local-erp-workspace', 'op-closed-amend', origId, {
        'accountId': 'acc_cust',
        'details': 'محاولة تعديل داخل فترة مغلقة',
      }),
      throwsA(isA<StateError>().having((e) => e.message, 'message', contains('فترة مالية مغلقة'))),
    );

    // 6. Direct LocalDatabase.createSaleAtomic bypass on closed date -> REJECTED
    await expectLater(
      local.createSaleAtomic(
        workspaceId: 'local-erp-workspace',
        operationId: 'op-closed-direct-sale',
        entry: const LedgerEntryRecord(
          id: 'direct-closed',
          accountId: 'acc_cust',
          accountName: 'عميل اختبار',
          kind: LedgerKind.invoice,
          typeLabel: 'فاتورة بيع',
          payment: PaymentMethod.credit,
          direction: EntryDirection.debit,
          amount: 100.0,
          currency: CurrencyCode.sar,
          warehouseId: 'wh_1',
          entryNumber: 105,
          entryDate: '2026-11-30',
        ),
        lines: [
          {'item_id': 'item_1', 'quantity': 1, 'unit_price_minor': 10000},
        ],
      ),
      throwsA(isA<StateError>().having((e) => e.message, 'message', contains('فترة مالية مغلقة'))),
    );

    // Verify ZERO mutation across all tables after 6 rejected attempts!
    final snapshotAfter = await dumpDb(local);
    expect(snapshotAfter, equals(snapshotBefore));

    // Verify read-only snapshot access still exposes closedUntilDate & historical record
    final readSnap = await HybridLocalSnapshotAdapter.readFromDevice();
    expect((readSnap['workspace'] as Map)['closedUntilDate'], '2026-11-30');
    expect((readSnap['ledger'] as List).any((e) => e['id'] == origId), isTrue);

    // Verify posting on OPEN period date (2026-12-01 = closedUntilDate + 1 day) SUCCEEDS!
    final openId = await docs.post('local-erp-workspace', 'op-open-voucher', {
      'id': 'vch-open',
      'accountId': 'acc_cust',
      'counterpartAccountId': 'acc_cash',
      'kind': 'voucher',
      'direction': 'credit',
      'payment': 'cash',
      'currency': 'ريال',
      'amount': 25.0,
      'entryNumber': 106,
      'entryDate': '2026-12-01',
      'typeLabel': 'سند قبض',
    });
    expect(openId, 'vch-open');

    // QA regression: Hybrid Bridge createLedgerEntry must return VALIDATION_ERROR (not SERVICE_UNAVAILABLE) on fiscal lock
    final protocol = HybridReadOnlyProtocol(
      readSnapshot: ({bool forceRefresh = false}) async => HybridLocalSnapshotAdapter.readFromDevice(),
      postDocument: (key, payload) async {
        await docs.post('local-erp-workspace', key, payload);
        return {'id': payload['id']};
      },
    );
    final rawResp = await protocol.handle(jsonEncode({
      'protocolVersion': HybridReadOnlyProtocol.version,
      'kind': 'request',
      'requestId': 'req-fisc-closed',
      'action': 'createLedgerEntry',
      'idempotencyKey': 'op-bridge-closed',
      'payload': {
        'workspaceId': 'local-erp-workspace',
        'payload': {
          'id': 'vch-bridge-closed',
          'accountId': 'acc_cust',
          'counterpartAccountId': 'acc_cash',
          'kind': 'voucher',
          'direction': 'credit',
          'payment': 'cash',
          'currency': 'ريال',
          'amount': 10.0,
          'entryNumber': 107,
          'entryDate': '2026-11-30',
          'typeLabel': 'سند قبض',
        },
      },
    }));
    final resp = jsonDecode(rawResp) as Map<String, dynamic>;
    expect(resp['ok'], isFalse);
    expect((resp['error'] as Map)['code'], 'VALIDATION_ERROR');
    expect((resp['error'] as Map)['message'].toString(), contains('فترة مالية مغلقة'));
  });
}
