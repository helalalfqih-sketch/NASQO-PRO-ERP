import 'package:sqflite/sqflite.dart';

import 'unassigned_catalog.dart';

/// Both the fresh schema and v11 replacement tables use these definitions.
/// The persisted column order, defaults and nullable free-line item are stable.
class LocalSchemaIntegrity {
  static const ledger = '''(
    id TEXT PRIMARY KEY,
    accountId TEXT NOT NULL REFERENCES accounts(id),
    accountName TEXT NOT NULL,
    kind TEXT NOT NULL,
    typeLabel TEXT NOT NULL,
    payment TEXT NOT NULL,
    direction TEXT NOT NULL,
    amount REAL NOT NULL,
    currency TEXT NOT NULL,
    exchangeRate REAL NOT NULL,
    details TEXT NOT NULL,
    documentNumber TEXT NOT NULL,
    warehouseId TEXT NOT NULL,
    warehouseName TEXT NOT NULL,
    expenseCategory TEXT NOT NULL,
    entryNumber INTEGER NOT NULL,
    deleted INTEGER NOT NULL,
    entryDate TEXT NOT NULL,
    counterpartAccountId TEXT NOT NULL DEFAULT '',
    counterpartAccountName TEXT NOT NULL DEFAULT '',
    invoiceContent TEXT NOT NULL DEFAULT 'none',
    postingStatus TEXT
  )''';

  static const invoiceLines = '''(
    id TEXT PRIMARY KEY,
    ledger_id TEXT NOT NULL REFERENCES ledger_entries(id),
    item_id TEXT REFERENCES inventory_items(id),
    quantity REAL NOT NULL CHECK(quantity > 0),
    unit_price_minor INTEGER NOT NULL CHECK(unit_price_minor >= 0)
  )''';

  /// Runs inside sqflite's version-change transaction. Never replace a broken
  /// link with a guessed party, item or warehouse. Rowids identify a bad row
  /// without logging the customer's data.
  static Future<void> upgrade(DatabaseExecutor db) async {
    await _checkLink(db, 'ledger_entries', 'accountId', 'accounts');
    await _checkLink(db, 'ledger_entries', 'counterpartAccountId', 'accounts',
        optional: true);
    await _checkLink(db, 'inventory_items', 'warehouseId', 'warehouses',
        optional: true);
    await _checkLink(db, 'invoice_lines', 'item_id', 'inventory_items');
    await _replace(db, 'ledger_entries', ledger);
    await _replace(db, 'invoice_lines', invoiceLines);
    await install(db);
    // Empty warehouse IDs are valid only for catalog-only cards. Validate
    // their native marker and history before committing any schema change.
    await UnassignedCatalog.validateAll(db);
  }

  static Future<void> _checkLink(DatabaseExecutor db, String table,
      String column, String parent, {bool optional = false}) async {
    final rows = await db.rawQuery('''
      SELECT c.rowid FROM "$table" c LEFT JOIN "$parent" p ON p.id = c."$column"
      WHERE p.id IS NULL AND c."$column" IS NOT NULL
        ${optional ? "AND c.\"$column\" <> ''" : ''}
      LIMIT 1
    ''');
    if (rows.isNotEmpty) {
      throw StateError('Unresolved $table.$column -> $parent.id '
          'rowid=${rows.single['rowid']}');
    }
  }

  static Future<void> _replace(
      DatabaseExecutor db, String table, String definition) async {
    final target = '${table}_v11';
    await db.execute('CREATE TABLE "$target" $definition');
    final before = await db.rawQuery('PRAGMA table_info("$table")');
    final after = await db.rawQuery('PRAGMA table_info("$target")');
    final columns = after.map((row) => row['name'] as String).toList();
    if (before.length != columns.length ||
        before.any((row) => !columns.contains(row['name']))) {
      throw StateError('Unexpected $table columns. Upgrade cancelled');
    }
    // A custom layout must never be silently stripped or reinterpreted.
    final custom = await db.rawQuery('''
      SELECT name FROM sqlite_master
      WHERE tbl_name = ? AND type IN ('index','trigger') AND sql IS NOT NULL
      LIMIT 1
    ''', [table]);
    if (custom.isNotEmpty) {
      throw StateError('Unexpected $table index or trigger. Upgrade cancelled');
    }
    final names = columns.map((name) => '"$name"').join(',');
    await db.execute('INSERT INTO "$target" (rowid,$names) '
        'SELECT rowid,$names FROM "$table"');
    await db.execute('DROP TABLE "$table"');
    await db.execute('ALTER TABLE "$target" RENAME TO "$table"');
  }

  static Future<void> install(DatabaseExecutor db) async {
    const indexes = {
      'ledger_account_date': 'ledger_entries(accountId,entryDate)',
      'ledger_counterpart': 'ledger_entries(counterpartAccountId)',
      'ledger_document': 'ledger_entries(documentNumber)',
      'inventory_warehouse': 'inventory_items(warehouseId)',
      'invoice_ledger': 'invoice_lines(ledger_id)',
      'invoice_item': 'invoice_lines(item_id)',
      'movements_item': 'stock_movements(item_id)',
    };
    for (final index in indexes.entries) {
      await db.execute('CREATE INDEX IF NOT EXISTS ${index.key} ON ${index.value}');
    }

    await installPerformanceIndexes(db);
    await installBoundedPerformanceIndexes(db);
    // The public backup contract uses '' rather than NULL for an unassigned
    // card and for a document with no counterpart. SQLite cannot express a
    // conditional REFERENCES on the minimum Android SQLite version. Check
    // both directions, including parent renumbering and deletion.
    await _optionalReference(db, 'inventory_items', 'warehouseId', 'warehouses',
        zeroStock: true);
    await _optionalReference(db, 'ledger_entries', 'counterpartAccountId', 'accounts');
  }

  static Future<void> installPerformanceIndexes(DatabaseExecutor db) async {
    const perfIndexes = {
      'journal_lines_journal': 'journal_lines(journal_id)',
      'journal_lines_account': 'journal_lines(account_id)',
      'stock_posting_document': 'stock_posting_lines(document_id)',
      'inventory_sku': 'inventory_items(sku)',
      'inventory_name': 'inventory_items(name)',
      'accounts_category_name': 'accounts(category,name)',
      'accounts_code': 'accounts(codeNumber)',
      'ledger_entry_number': 'ledger_entries(entryNumber DESC)',
    };
    for (final index in perfIndexes.entries) {
      await db.execute('CREATE INDEX IF NOT EXISTS ${index.key} ON ${index.value}');
    }
  }

  /// V18.3/V18.4 covering indexes for bounded pagination, authoritative SQLite
  /// aggregates, and zero-table-scan free-invoice resolution.
  static Future<void> installBoundedPerformanceIndexes(DatabaseExecutor db) async {
    const boundedIndexes = {
      'ledger_deleted_entry': 'ledger_entries(deleted, entryNumber DESC)',
      'ledger_free_invoice_cov': "ledger_entries(id, currency) WHERE kind='invoice' AND invoiceContent='free'",
      'ledger_agg_active': 'ledger_entries(deleted, accountId, currency, direction, amount)',
      'ledger_agg_committed': 'ledger_entries(deleted, accountId, currency, kind, postingStatus, direction, amount)',
    };
    for (final index in boundedIndexes.entries) {
      await db.execute('CREATE INDEX IF NOT EXISTS ${index.key} ON ${index.value}');
    }
  }

  static Future<void> _optionalReference(DatabaseExecutor db, String table,
      String field, String parent, {bool zeroStock = false}) async {
    final name = '${table}_$field';
    final changed = zeroStock ? '$field, quantity, avgCost' : field;
    for (final insert in [true, false]) {
      final event = insert ? 'INSERT' : 'UPDATE OF $changed';
      final invalidBlank = zeroStock
          ? "OR (NEW.$field = '' AND (NEW.quantity <> 0 OR NEW.avgCost <> 0))"
          : '';
      await db.execute('''
        CREATE TRIGGER IF NOT EXISTS ${name}_${insert ? 'insert' : 'update'}
        BEFORE $event ON $table
        WHEN (NEW.$field <> '' AND NOT EXISTS
          (SELECT 1 FROM $parent WHERE id = NEW.$field)) $invalidBlank
        BEGIN SELECT RAISE(ABORT, 'Unresolved $table.$field'); END
      ''');
    }
    for (final delete in [true, false]) {
      await db.execute('''
        CREATE TRIGGER IF NOT EXISTS ${name}_parent_${delete ? 'delete' : 'update'}
        BEFORE ${delete ? 'DELETE' : 'UPDATE OF id'} ON $parent
        WHEN OLD.id <> '' ${delete ? '' : 'AND OLD.id IS NOT NEW.id'}
          AND EXISTS (SELECT 1 FROM $table WHERE $field = OLD.id)
        BEGIN SELECT RAISE(ABORT, 'Referenced by $table.$field'); END
      ''');
    }
  }

  static Future<void> verify(DatabaseExecutor db) async {
    final broken = await db.rawQuery('PRAGMA foreign_key_check');
    if (broken.isNotEmpty) {
      final row = broken.first;
      throw StateError('Unresolved ${row['table']} -> ${row['parent']} '
          'rowid=${row['rowid']}');
    }
    final integrity = await db.rawQuery('PRAGMA integrity_check');
    if (integrity.length != 1 || integrity.single.values.single != 'ok') {
      throw StateError('Database integrity check failed. Upgrade cancelled');
    }
  }
}
