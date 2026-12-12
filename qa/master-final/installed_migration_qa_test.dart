// QA only. Archived installation DDL comes from local_database.dart as
// documented in installed-migration-notes.md. No v11 database is downgraded.
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_schema_integrity.dart';
import 'package:nasqo_pro_erp/services/local_workspace_settings.dart';
import 'package:nasqo_pro_erp/services/stock_invoice_commands.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

// v1 from 506e1260e83102e07b75d3ab514a11f590eb29a5
const ddl1 = <String>[
  r"""CREATE TABLE accounts ( id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL, phone TEXT NOT NULL, creditLimit REAL NOT NULL, currency TEXT NOT NULL, isCashAccount INTEGER NOT NULL, note TEXT NOT NULL, openingBalance REAL NOT NULL, openingDirection TEXT NOT NULL, codeNumber INTEGER NOT NULL )""",
  r"""CREATE TABLE ledger_entries ( id TEXT PRIMARY KEY, accountId TEXT NOT NULL, accountName TEXT NOT NULL, kind TEXT NOT NULL, typeLabel TEXT NOT NULL, payment TEXT NOT NULL, direction TEXT NOT NULL, amount REAL NOT NULL, currency TEXT NOT NULL, exchangeRate REAL NOT NULL, details TEXT NOT NULL, documentNumber TEXT NOT NULL, warehouseId TEXT NOT NULL, warehouseName TEXT NOT NULL, expenseCategory TEXT NOT NULL, entryNumber INTEGER NOT NULL, deleted INTEGER NOT NULL, entryDate TEXT NOT NULL )""",
  r"""CREATE TABLE warehouses ( id TEXT PRIMARY KEY, name TEXT NOT NULL, details TEXT NOT NULL, isDefault INTEGER NOT NULL )""",
  r"""CREATE TABLE inventory_items ( id TEXT PRIMARY KEY, name TEXT NOT NULL, unit TEXT NOT NULL, quantity REAL NOT NULL, avgCost REAL NOT NULL, warehouseId TEXT NOT NULL, minThreshold REAL NOT NULL, sku TEXT NOT NULL )""",
  r"""CREATE TABLE erp_state ( stateKey TEXT PRIMARY KEY, payloadJson TEXT NOT NULL, updatedAt TEXT NOT NULL )""",
];

// v3 from e6e7013956347636ed4243e5c018fdc1c01296ff
const ddl3 = <String>[
  r"""CREATE TABLE IF NOT EXISTS journal_entries (id TEXT PRIMARY KEY, currency TEXT NOT NULL, created_at TEXT NOT NULL)""",
  r"""CREATE TABLE IF NOT EXISTS journal_lines (id TEXT PRIMARY KEY, journal_id TEXT NOT NULL REFERENCES journal_entries(id), account_id TEXT NOT NULL REFERENCES accounts(id), debit_minor INTEGER NOT NULL CHECK(debit_minor >= 0), credit_minor INTEGER NOT NULL CHECK(credit_minor >= 0), CHECK((debit_minor > 0 AND credit_minor = 0) OR (credit_minor > 0 AND debit_minor = 0)))""",
  r"""CREATE TABLE IF NOT EXISTS invoice_lines (id TEXT PRIMARY KEY, ledger_id TEXT NOT NULL REFERENCES ledger_entries(id), item_id TEXT, quantity REAL NOT NULL CHECK(quantity > 0), unit_price_minor INTEGER NOT NULL CHECK(unit_price_minor >= 0))""",
  r"""CREATE TABLE IF NOT EXISTS stock_movements (id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES inventory_items(id), quantity_delta REAL NOT NULL, operation_id TEXT NOT NULL)""",
  r"""CREATE TABLE IF NOT EXISTS sync_inbox (workspace_id TEXT NOT NULL, operation_id TEXT NOT NULL, PRIMARY KEY(workspace_id, operation_id))""",
  r"""CREATE TABLE IF NOT EXISTS sync_conflicts (workspace_id TEXT NOT NULL, operation_id TEXT NOT NULL, reason TEXT NOT NULL, PRIMARY KEY(workspace_id, operation_id))""",
];

// v5 from 04e97f2daa5f15c1b8f965f7bd033b94ff324f1e
const ddl5 = <String>[
  r"""CREATE TABLE stock_posting_documents (id TEXT PRIMARY KEY REFERENCES ledger_entries(id), original_id TEXT UNIQUE REFERENCES stock_posting_documents(id), document_json TEXT NOT NULL)""",
  r"""CREATE TABLE stock_posting_lines (id TEXT PRIMARY KEY REFERENCES invoice_lines(id), document_id TEXT NOT NULL REFERENCES stock_posting_documents(id), item_id TEXT NOT NULL REFERENCES inventory_items(id), quantity INTEGER NOT NULL CHECK(quantity > 0), before_quantity INTEGER NOT NULL, after_quantity INTEGER NOT NULL, before_value INTEGER NOT NULL, after_value INTEGER NOT NULL, line_json TEXT NOT NULL)""",
  r"""CREATE INDEX stock_posting_item ON stock_posting_lines(item_id)""",
];

// Populate every application table available on that historical schema.
const rows1 = <String>[
  r"""INSERT INTO accounts VALUES ('supplier','Supplier','purchases','',0,'sar',0,'',0,'credit',1), ('asset','Inventory','shop','',0,'sar',0,'',0,'debit',2)""",
  r"""INSERT INTO warehouses VALUES ('wh','Warehouse','',1)""",
  r"""INSERT INTO inventory_items VALUES ('item','Goods','unit',2,12.5,'wh',0,'SKU')""",
  r"""INSERT INTO ledger_entries (id,accountId,accountName,kind,typeLabel,payment,direction,amount,currency,exchangeRate,details,documentNumber,warehouseId,warehouseName,expenseCategory,entryNumber,deleted,entryDate) VALUES ('history','supplier','Supplier','invoice','Purchase','credit','credit',25,'sar',1,'','P-1011','wh','Warehouse','',1011,0,'2026-11-23')""",
  r"""INSERT INTO erp_state VALUES ('settings','{"companyName":"Archive","isDarkMode":true,"nextEntryNumber":"bad"}','2026-11-23'), ('hybridUiPreferences','{"themeMode":"dark","favorites":4}','2026-11-23')""",
];

const rows2 = <String>[
  r"""INSERT INTO sync_outbox VALUES ('old-op','qa','account.create','{"id":"asset"}','2026-11-23',NULL,NULL)""",
  r"""INSERT INTO bridge_idempotency_keys VALUES ('qa','old-op','account.create','{"id":"asset"}','{"id":"asset"}')""",
  r"""INSERT INTO sync_state VALUES ('qa','c01','2026-11-23')""",
];

const rows3 = <String>[
  r"""INSERT INTO journal_entries VALUES ('history','sar','2026-11-23')""",
  r"""INSERT INTO journal_lines VALUES ('d','history','asset',2500,0),('c','history','supplier',0,2500)""",
  r"""INSERT INTO invoice_lines VALUES ('line','history','item',2,1250)""",
  r"""INSERT INTO stock_movements VALUES ('line','item',2,'prior-purchase')""",
  r"""INSERT INTO sync_inbox VALUES ('qa','received')""",
  r"""INSERT INTO sync_conflicts VALUES ('qa','conflict','synthetic')""",
];

const rows4 = <String>[
  r"""UPDATE ledger_entries SET counterpartAccountId='asset',counterpartAccountName='Inventory',invoiceContent='items',postingStatus='posted' WHERE id='history'""",
];

const rows5 = <String>[
  r"""INSERT INTO stock_posting_documents (id,document_json) VALUES ('history','{"id":"history","sale":false,"accountId":"supplier","counterpartAccountId":"asset","inventoryAccountId":"asset","warehouseId":"wh","currency":"sar","payment":"credit","taxMinor":0,"netMinor":2500,"totalMinor":2500,"entryNumber":1011,"entryDate":"2026-11-23"}')""",
  r"""INSERT INTO stock_posting_lines VALUES ('line','history','item',2,0,2,0,2500,'{"item_id":"item","quantity":2,"price_minor":1250,"net_minor":2500,"cost_minor":2500,"itemName":"Goods","unit":"unit"}')""",
];

const rows6 = <String>[
  r"""INSERT INTO inventory_unit_settings VALUES ('item','{"defaultUnit":"unit"}')""",
];

typedef Tables = Map<String, List<Map<String, Object?>>>;

Future<Tables> records(Database db) async {
  final names = await db.rawQuery(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
  return {
    for (final row in names)
      row['name'] as String: await db.query(row['name'] as String, orderBy: 'rowid'),
  };
}

Future<void> install(Database db, int version) async {
  for (final sql in ddl1) {
    await db.execute(sql);
  }
  // These three helper bodies match their historical DDL exactly.
  if (version >= 2) await LocalDatabase.createSyncSchema(db);
  if (version >= 3) {
    for (final sql in ddl3) {
      await db.execute(sql);
    }
  }
  if (version >= 4) await LocalDatabase.createDocumentSchema(db);
  if (version >= 5) {
    for (final sql in ddl5) {
      await db.execute(sql);
    }
  }
  if (version >= 6) await LocalDatabase.createStockUnitsAndReturnsSchema(db);
  for (final statements in [rows1, rows2, rows3, rows4, rows5, rows6].take(version)) {
    for (final sql in statements) {
      await db.execute(sql);
    }
  }
}

Future<void> health(Database db) async {
  expect(await db.getVersion(), 11);
  expect((await db.rawQuery('PRAGMA foreign_keys')).single.values.single, 1);
  await LocalSchemaIntegrity.verify(db);
  final columns = await db.rawQuery('PRAGMA table_info(stock_posting_lines)');
  expect(columns.singleWhere((c) => c['name'] == 'quantity')['type'], 'REAL');
  for (final reference in {'ledger_entries': 'accountId', 'invoice_lines': 'item_id'}.entries) {
    final links = await db.rawQuery('PRAGMA foreign_key_list(${reference.key})');
    expect(links.any((link) => link['from'] == reference.value), isTrue);
  }
}

void retained(Tables history, Tables current, int version) {
  expect(current, hasLength(26));
  for (final name in current.keys) {
    // Only the two recorded ALTER TABLE defaults may extend old row maps.
    final expected = [
      for (final row in history[name] ?? const <Map<String, Object?>>[])
        {
          ...row,
          if (name == 'ledger_entries' && version < 4) ...{
            'counterpartAccountId': '', 'counterpartAccountName': '',
            'invoiceContent': 'none', 'postingStatus': null,
          },
          if (name == 'stock_posting_documents' && version == 5)
            'return_original_id': null,
        },
    ];
    expect(current[name], expected, reason: 'v$version $name');
  }
  expect(current.keys, containsAll(history.keys));
}

Future<String> purchase() => StockInvoiceCommands(LocalDatabase.instance).post(
    'qa', 'new-operation', {
  'id': 'new-purchase', 'kind': 'invoice', 'payment': 'credit', 'direction': 'credit',
  'invoiceContent': 'items', 'accountId': 'supplier', 'counterpartAccountId': 'asset',
  'amount': 12.5, 'currency': 'ريال', 'warehouseId': 'wh', 'entryDate': '2026-11-25',
  'lines': [
    {'inventoryItemId': 'item', 'quantity': 1, 'price': 12.5, 'total': 12.5},
  ],
});

void main() {
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;
  final local = LocalDatabase.instance;

  for (var version = 1; version <= 6; version++) {
    for (final scenario in ['replay', 'bad fiscal metadata', 'orphan rollback']) {
      test('archive v$version to v11 / $scenario', () async {
        final dir = await Directory.systemTemp.createTemp('nasqo-installed-qa-');
        addTearDown(() => dir.delete(recursive: true));
        await databaseFactory.setDatabasesPath(dir.path);
        final path = p.join(dir.path, LocalDatabase.dbName);
        expect(await File(path).exists(), isFalse);
        final old = await openDatabase(path, version: version, singleInstance: false,
            onConfigure: (db) async {
              if (version >= 4) await db.execute('PRAGMA foreign_keys = ON');
            }, onCreate: install);
        final damaged = scenario == 'bad fiscal metadata';
        late final Tables history;
        late final List<Map<String, Object?>> schema;
        try {
          expect(await old.getVersion(), version);
          if (damaged) {
            // Fault injection only. Early versions did not write this later key.
            await old.insert('erp_state', {
              'stateKey': LocalWorkspaceSettings.stateKey,
              'payloadJson': '{"closedUntilDate":',
              'updatedAt': '2026-11-23',
            });
          }
          if (scenario == 'orphan rollback') {
            // The first six DDLs did not physically constrain accountId.
            expect(await old.update('ledger_entries', {'accountId': 'missing'}), 1);
          }
          history = await records(old);
          expect(history, hasLength([5, 8, 14, 14, 16, 17][version - 1]));
          expect(history.values, everyElement(isNotEmpty));
          expect(await old.rawQuery('PRAGMA foreign_key_check'), isEmpty);
          schema = await old.rawQuery('SELECT * FROM sqlite_master ORDER BY name');
        } finally {
          await old.close();
        }
        if (scenario == 'orphan rollback') {
          await expectLater(local.database, throwsA(predicate<Object>(
              (e) => e.toString().contains('ledger_entries.accountId'))));
          final rolledBack = await openDatabase(path, singleInstance: false);
          try {
            expect(await rolledBack.getVersion(), version);
            expect(await rolledBack.rawQuery('SELECT * FROM sqlite_master ORDER BY name'), schema);
            expect(await records(rolledBack), history);
            expect((await rolledBack.rawQuery('PRAGMA integrity_check')).single.values.single, 'ok');
          } finally {
            await rolledBack.close();
          }
          return;
        }

        for (final phase in ['upgrade', 'reopen']) {
          final db = await local.database;
          try {
            expect(db.path, path);
            await health(db);
            retained(history, await records(db), version);
            final visible = await local.loadSnapshot();
            expect(visible.companyName, 'Archive');
            expect(visible.isDarkMode, isTrue);
            expect(visible.nextEntryNumber, isNull);
            expect(visible.uiPreferences, {'themeMode': 'dark'});
            expect(visible.ledger.single.id, 'history');
            final data = await HybridLocalSnapshotAdapter.readFromDevice(prepareForUse: damaged);
            expect((data['ledger'] as List).single['id'], 'history');
            if (damaged) {
              expect(data['workspace']['settingsRecovery'], 'blocked');
              await expectLater(purchase(), throwsA(isA<StateError>().having(
                  (e) => e.toString(), 'guard', contains('الإعدادات المالية'))),
                  reason: phase);
            }
            retained(history, await records(db), version);
          } finally {
            await db.close();
          }
        }
        if (damaged) return;
        final active = await local.database;
        late final Tables posted;
        try {
          expect(await purchase(), 'new-purchase');
          posted = await records(active);
          expect(posted['ledger_entries']!.last['entryNumber'], 1012);
          expect(posted['inventory_items']!.single['quantity'], 3);
          expect(posted['inventory_items']!.single['avgCost'], 12.5);
          final total = version >= 3 ? 3750 : 1250;
          expect((await active.rawQuery(
              'SELECT SUM(debit_minor) AS d, SUM(credit_minor) AS c FROM journal_lines')).single,
              {'d': total, 'c': total});
          await health(active);
        } finally {
          await active.close();
        }
        final reopened = await local.database;
        try {
          expect(await records(reopened), posted);
          expect(await purchase(), 'new-purchase');
          expect(await records(reopened), posted);
          await health(reopened);
        } finally {
          await reopened.close();
        }
      });
    }
  }
}
