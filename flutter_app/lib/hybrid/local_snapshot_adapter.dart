import '../services/accounting_engine.dart';
import '../services/local_document_lifecycle.dart';
import '../services/free_invoice_lines.dart';
import 'dart:convert';
import 'package:sqflite/sqflite.dart';
import '../models/erp_models.dart';
import '../services/local_database.dart';
import '../services/firebase_sync_auth.dart';
import '../services/local_backup_restore.dart';
import '../services/legacy_operational_restore.dart';
import '../services/stock_quantity.dart';
import '../services/local_workspace_settings.dart';
import '../services/local_invoice_roles.dart';
import '../services/local_master_catalog.dart';
import '../services/local_erp_records.dart';
import '../services/local_workspace_readiness.dart';
import '../services/inventory_locations.dart';
import '../services/local_stock_catalog.dart';
import '../services/settings_projection.dart';
import '../services/stock_transfer_commands.dart';

/// Adapts the existing on-device SQLite schema to the React Hybrid snapshot.
/// No network calls, no automatic import, no fabricated customer/invoice rows.
class HybridLocalSnapshotAdapter {
  static const String workspaceId = 'local-erp-workspace';

  /// Transaction-aware monotonic revision counter. Incremented on every
  /// committed native write/restore so cached bounded/prewarmed snapshots
  /// invalidate deterministically without stale financial reads.
  static int _dataRevision = 0;
  static int get dataRevision => _dataRevision;
  static void markMutated() {
    _dataRevision++;
  }

  static const int defaultBoundedThreshold = 2000;
  static const int defaultBoundedLedgerLimit = 200;

  static Future<Map<String, dynamic>> readFromDevice({bool prepareForUse=false}) async {
    final local=LocalDatabase.instance;
    final db=await local.database;
    return db.transaction((txn)async{
      if(prepareForUse)await LocalWorkspaceReadiness.prepare(txn,local);
      return readInTransaction(txn,local);
    });
  }

  /// Adaptive workspace snapshot for the Android WebView bridge:
  /// - Workspaces with <= [boundedThreshold] ledger rows return the full
  ///   snapshot via [readInTransaction] with zero behavioral change.
  /// - Large workspaces (> [boundedThreshold] rows, e.g. 10K-100K+) return a
  ///   bounded [ledgerLimit]-row window plus full SQLite authoritative
  ///   aggregates via [readBoundedInTransaction], preventing multi-megabyte
  ///   bridge serialization stalls and Dalvik LOS heap exhaustion.
  static Future<Map<String, dynamic>> readAdaptiveInTransaction(
    Transaction txn,
    LocalDatabase local, {
    int boundedThreshold = defaultBoundedThreshold,
    int ledgerLimit = defaultBoundedLedgerLimit,
  }) async {
    final countRows = await txn.rawQuery('SELECT COUNT(*) AS n FROM ledger_entries');
    final totalRows = Sqflite.firstIntValue(countRows) ?? 0;
    if (totalRows <= boundedThreshold) {
      return readInTransaction(txn, local);
    }
    return readBoundedInTransaction(txn, local, ledgerLimit: ledgerLimit);
  }

  static Future<Map<String, dynamic>> readAdaptiveFromDevice({
    bool prepareForUse = false,
    int boundedThreshold = defaultBoundedThreshold,
    int ledgerLimit = defaultBoundedLedgerLimit,
  }) async {
    final local = LocalDatabase.instance;
    final db = await local.database;
    return db.transaction((txn) async {
      if (prepareForUse) await LocalWorkspaceReadiness.prepare(txn, local);
      return readAdaptiveInTransaction(
        txn,
        local,
        boundedThreshold: boundedThreshold,
        ledgerLimit: ledgerLimit,
      );
    });
  }

  /// Stock/inventory report snapshot:
  /// - Workspaces <= [boundedThreshold] use full [readInTransaction].
  /// - Large workspaces (> [boundedThreshold]) load warehouses, inventory, and
  ///   ALL ledger entries referenced by stock postings or legacy archives via SQL
  ///   so inventory reports, price stats, and historical valuation NEVER drop
  ///   older stock invoices outside the 200-row UI window.
  static Future<Map<String, dynamic>> readInventoryReportSnapshotInTransaction(
    Transaction txn,
    LocalDatabase local, {
    int boundedThreshold = defaultBoundedThreshold,
  }) async {
    final review = await LocalBackupRestore.reviewSnapshot(txn);
    if (review != null) return review;

    final countRows = await txn.rawQuery('SELECT COUNT(*) AS n FROM ledger_entries');
    final totalRows = Sqflite.firstIntValue(countRows) ?? 0;
    if (totalRows <= boundedThreshold) {
      return readInTransaction(txn, local);
    }

    final whRows = await txn.query('warehouses');
    final invRows = await txn.query('inventory_items');
    final ledRows = await txn.rawQuery('''
      SELECT * FROM ledger_entries
      WHERE id IN (
        SELECT id FROM stock_posting_documents
        UNION
        SELECT document_id FROM stock_posting_lines
        UNION
        SELECT record_id FROM legacy_operational_rows WHERE collection = 'ledger'
      )
      ORDER BY entryNumber DESC
    ''');

    const defaultCurrency = CurrencyCode.sar;
    final currencyLabel = defaultCurrency.label;
    final dateMsCache = <String, int>{};
    final ledger = List<Map<String, dynamic>>.generate(ledRows.length, (index) {
      final m = ledRows[index];
      final entryDate = (m['entryDate'] as String?) ?? '';
      final createdAtMs = dateMsCache[entryDate] ??
          (dateMsCache[entryDate] =
              DateTime.tryParse(entryDate)?.millisecondsSinceEpoch ?? 0);
      final postingStatus = m['postingStatus'] as String?;
      return <String, dynamic>{
        'id': m['id'] as String,
        'ownerId': workspaceId,
        'accountId': m['accountId'] as String,
        'accountName': m['accountName'] as String,
        'counterpartAccountId': (m['counterpartAccountId'] as String?) ?? '',
        'counterpartAccountName': (m['counterpartAccountName'] as String?) ?? '',
        'kind': _webKindByName[m['kind']] ?? 'invoice',
        'typeLabel': m['typeLabel'] as String,
        'payment': _paymentByName[m['payment']] ?? 'cash',
        'direction': _directionByName[m['direction']] ?? 'debit',
        'amount': (m['amount'] as num).toDouble(),
        'currency': _resolveCurrencyLabel(m['currency']),
        'exchangeRate': (m['exchangeRate'] as num?)?.toDouble() ?? 1.0,
        'details': (m['details'] as String?) ?? '',
        'documentNumber': (m['documentNumber'] as String?) ?? '',
        'warehouseId': (m['warehouseId'] as String?) ?? 'wh_1',
        'warehouseName': (m['warehouseName'] as String?) ?? 'المخزن الرئيسي',
        'invoiceContent': (m['invoiceContent'] as String?) ?? 'none',
        if (postingStatus != null) 'postingStatus': postingStatus,
        'entryNumber': (m['entryNumber'] as int?) ?? 1,
        'deleted': (m['deleted'] as int? ?? 0) == 1,
        'entryDate': entryDate,
        'expenseCategory': (m['expenseCategory'] as String?) ?? '',
        'createdAtMs': createdAtMs,
      };
    }, growable: true);

    final warehouses = List<Map<String, dynamic>>.generate(whRows.length, (index) {
      final m = whRows[index];
      return {
        'id': m['id'] as String,
        'ownerId': workspaceId,
        'name': m['name'] as String,
        'details': (m['details'] as String?) ?? '',
        'isDefault': (m['isDefault'] as int? ?? 0) == 1,
        'codeNumber': index + 1,
      };
    }, growable: true);

    final inventory = List<Map<String, dynamic>>.generate(invRows.length, (index) {
      final m = invRows[index];
      return <String, dynamic>{
        'id': m['id'] as String,
        'ownerId': workspaceId,
        'name': m['name'] as String,
        'unit': m['unit'] as String,
        'quantity': (m['quantity'] as num).toDouble(),
        'avgCost': (m['avgCost'] as num).toDouble(),
        'warehouseId': (m['warehouseId'] as String?) ?? 'wh_1',
        'minThreshold': (m['minThreshold'] as num?)?.toDouble() ?? 25.0,
        'sku': (m['sku'] as String?) ?? '',
      };
    }, growable: true);

    final data = <String, dynamic>{
      'workspaceId': workspaceId,
      'userEmail': 'offline@nasqo.local',
      'workspace': <String, dynamic>{
        'id': workspaceId,
        'ownerId': workspaceId,
        'companyName': 'نسقو برو ERP',
        'defaultCurrency': currencyLabel,
      },
      'currencies': [
        {
          'id': 1,
          'code': defaultCurrency.name.toUpperCase(),
          'name': currencyLabel,
          'symbol': currencyLabel,
          'ratePrimary': 1,
          'rateSecondary': 1,
          'nameSecondary': '',
        },
      ],
      'accountGroups': <Map<String, dynamic>>[],
      'cashboxes': <Map<String, dynamic>>[],
      'accounts': <Map<String, dynamic>>[],
      'ledger': ledger,
      'warehouses': warehouses,
      'inventory': inventory,
      'activeCurrency': currencyLabel,
      'snapshotVersion': 1,
    };

    await LegacyOperationalRestore.merge(txn, data);
    final items = {
      for (final row in (data['inventory'] as List).cast<Map<String, dynamic>>())
        row['id']: row,
    };
    for (final row in await txn.query('inventory_unit_settings')) {
      final item = items[row['item_id']];
      if (item != null) {
        item.addAll(jsonDecode(row['settings_json'] as String) as Map<String, dynamic>);
      }
    }
    await LocalMasterCatalog.attach(txn, data);
    await InventoryLocations.attach(txn, data);
    await LocalDocumentLifecycle.attach(txn, data);
    return data;
  }

  /// Authoritative SQLite financial aggregates computed directly across ALL
  /// committed (posted/reversed, non-deleted, non-draft, known-currency)
  /// ledger entries using covering index `ledger_agg_committed`, without
  /// truncating totals or loading 250k+ rows into Dart memory.
  static Future<Map<String, dynamic>> readAuthoritativeAggregates(
      DatabaseExecutor db) async {
    final totalRows = await db.rawQuery(
      'SELECT COUNT(*) AS n FROM ledger_entries WHERE deleted = 0',
    );
    final totalCount = Sqflite.firstIntValue(totalRows) ?? 0;

    final byAccountCurrency = await db.rawQuery('''
      SELECT accountId, currency,
        COUNT(*) AS entryCount,
        SUM(CASE WHEN direction = 'debit' THEN CAST(ROUND(amount * 100) AS INTEGER) ELSE 0 END) AS debitMinor,
        SUM(CASE WHEN direction = 'credit' THEN CAST(ROUND(amount * 100) AS INTEGER) ELSE 0 END) AS creditMinor
      FROM ledger_entries
      WHERE deleted = 0
        AND kind NOT IN ('quote', 'order')
        AND postingStatus IN ('posted', 'reversed')
        AND TRIM(currency) != ''
        AND TRIM(currency) NOT LIKE 'عملة غير معرّفة%'
      GROUP BY accountId, currency
    ''');

    final currencyTotals = <String, Map<String, int>>{};
    final accountBalances = <Map<String, dynamic>>[];
    for (final row in byAccountCurrency) {
      final rawCur = (row['currency'] as String? ?? '').trim();
      final label = _currencyLabelByName[rawCur] ?? rawCur;
      if (!AccountingEngine.isKnownCurrencyLabel(label)) continue;
      final debitMinor = (row['debitMinor'] as num?)?.toInt() ?? 0;
      final creditMinor = (row['creditMinor'] as num?)?.toInt() ?? 0;
      final count = (row['entryCount'] as num?)?.toInt() ?? 0;
      accountBalances.add({
        'accountId': row['accountId'] as String,
        'currency': label,
        'entryCount': count,
        'debitMinor': debitMinor,
        'creditMinor': creditMinor,
        'netMinor': debitMinor - creditMinor,
      });
      final agg = currencyTotals.putIfAbsent(
        label,
        () => {'debitMinor': 0, 'creditMinor': 0, 'entryCount': 0},
      );
      agg['debitMinor'] = agg['debitMinor']! + debitMinor;
      agg['creditMinor'] = agg['creditMinor']! + creditMinor;
      agg['entryCount'] = agg['entryCount']! + count;
    }

    return {
      'totalLedgerCount': totalCount,
      'accountBalances': accountBalances,
      'currencyTotals': [
        for (final entry in currencyTotals.entries)
          {
            'currency': entry.key,
            'entryCount': entry.value['entryCount']!,
            'debitMinor': entry.value['debitMinor']!,
            'creditMinor': entry.value['creditMinor']!,
            'netMinor': entry.value['debitMinor']! - entry.value['creditMinor']!,
          },
      ],
    };
  }

  /// Deterministic paginated ledger read backed by SQLite indexes.
  /// Supports both keyset cursor pagination (`cursorEntryNumber`) for O(log N)
  /// deep scrolling and offset pagination for backward compatibility.
  static Future<Map<String, dynamic>> readLedgerPage(
    DatabaseExecutor db, {
    int limit = 100,
    int offset = 0,
    int? cursorEntryNumber,
    String? accountId,
    String? search,
  }) async {
    final safeLimit = limit.clamp(1, 500);
    final safeOffset = cursorEntryNumber != null ? 0 : (offset < 0 ? 0 : offset);
    final whereParts = <String>['deleted = 0'];
    final args = <Object?>[];
    if (accountId != null && accountId.isNotEmpty) {
      whereParts.add('accountId = ?');
      args.add(accountId);
    }
    if (search != null && search.trim().isNotEmpty) {
      final like = '%${search.trim()}%';
      whereParts.add('(details LIKE ? OR documentNumber LIKE ? OR accountName LIKE ?)');
      args.addAll([like, like, like]);
    }
    final countWhere = whereParts.join(' AND ');
    final countRows = await db.rawQuery(
      'SELECT COUNT(*) AS n FROM ledger_entries WHERE $countWhere',
      args,
    );
    final totalCount = Sqflite.firstIntValue(countRows) ?? 0;

    final pageWhereParts = List<String>.from(whereParts);
    final pageArgs = List<Object?>.from(args);
    if (cursorEntryNumber != null) {
      pageWhereParts.add('entryNumber < ?');
      pageArgs.add(cursorEntryNumber);
    }
    final rows = await db.query(
      'ledger_entries',
      where: pageWhereParts.join(' AND '),
      whereArgs: pageArgs,
      orderBy: 'entryNumber DESC',
      limit: safeLimit + 1,
      offset: safeOffset,
    );
    final hasMore = rows.length > safeLimit;
    final pageRows = hasMore ? rows.sublist(0, safeLimit) : rows;
    final dateMsCache = <String, int>{};
    final items = List<Map<String, dynamic>>.generate(pageRows.length, (index) {
      final m = pageRows[index];
      final entryDate = (m['entryDate'] as String?) ?? '';
      final createdAtMs = dateMsCache[entryDate] ??
          (dateMsCache[entryDate] =
              DateTime.tryParse(entryDate)?.millisecondsSinceEpoch ?? 0);
      final postingStatus = m['postingStatus'] as String?;
      return <String, dynamic>{
        'id': m['id'] as String,
        'ownerId': workspaceId,
        'accountId': m['accountId'] as String,
        'accountName': m['accountName'] as String,
        'counterpartAccountId': (m['counterpartAccountId'] as String?) ?? '',
        'counterpartAccountName': (m['counterpartAccountName'] as String?) ?? '',
        'kind': _webKindByName[m['kind']] ?? 'invoice',
        'typeLabel': m['typeLabel'] as String,
        'payment': _paymentByName[m['payment']] ?? 'cash',
        'direction': _directionByName[m['direction']] ?? 'debit',
        'amount': (m['amount'] as num).toDouble(),
        'currency': _resolveCurrencyLabel(m['currency']),
        'exchangeRate': (m['exchangeRate'] as num?)?.toDouble() ?? 1.0,
        'details': (m['details'] as String?) ?? '',
        'documentNumber': (m['documentNumber'] as String?) ?? '',
        'warehouseId': (m['warehouseId'] as String?) ?? 'wh_1',
        'warehouseName': (m['warehouseName'] as String?) ?? 'المخزن الرئيسي',
        'invoiceContent': (m['invoiceContent'] as String?) ?? 'none',
        if (postingStatus != null) 'postingStatus': postingStatus,
        'entryNumber': (m['entryNumber'] as int?) ?? 1,
        'deleted': (m['deleted'] as int? ?? 0) == 1,
        'entryDate': entryDate,
        'expenseCategory': (m['expenseCategory'] as String?) ?? '',
        'createdAtMs': createdAtMs,
      };
    });
    final nextCursorEntryNumber =
        hasMore && items.isNotEmpty ? items.last['entryNumber'] as int : null;
    return {
      'items': items,
      'totalCount': totalCount,
      'limit': safeLimit,
      'offset': safeOffset,
      'hasMore': hasMore,
      if (nextCursorEntryNumber != null) 'nextCursorEntryNumber': nextCursorEntryNumber,
      'dataRevision': _dataRevision,
    };
  }

  /// V22.1 O(1) single-document ledger reader for invoice preview, PDF export,
  /// and direct document operations. Avoids loading the full workspace snapshot
  /// (accounts, inventory, and all historical ledger rows) for one document.
  static Future<Map<String, dynamic>?> readSingleLedgerEntry(
    DatabaseExecutor db,
    String id,
  ) async {
    final rows = await db.query(
      'ledger_entries',
      where: 'id = ?',
      whereArgs: [id],
      limit: 1,
    );
    if (rows.isEmpty) return null;
    final m = rows.single;
    final entryDate = (m['entryDate'] as String?) ?? '';
    final createdAtMs = DateTime.tryParse(entryDate)?.millisecondsSinceEpoch ?? 0;
    final postingStatus = m['postingStatus'] as String?;
    final entry = <String, dynamic>{
      'id': m['id'] as String,
      'ownerId': workspaceId,
      'accountId': m['accountId'] as String,
      'accountName': m['accountName'] as String,
      'counterpartAccountId': (m['counterpartAccountId'] as String?) ?? '',
      'counterpartAccountName': (m['counterpartAccountName'] as String?) ?? '',
      'kind': _webKindByName[m['kind']] ?? 'invoice',
      'typeLabel': m['typeLabel'] as String,
      'payment': _paymentByName[m['payment']] ?? 'cash',
      'direction': _directionByName[m['direction']] ?? 'debit',
      'amount': (m['amount'] as num).toDouble(),
      'currency': _resolveCurrencyLabel(m['currency']),
      'exchangeRate': (m['exchangeRate'] as num?)?.toDouble() ?? 1.0,
      'details': (m['details'] as String?) ?? '',
      'documentNumber': (m['documentNumber'] as String?) ?? '',
      'warehouseId': (m['warehouseId'] as String?) ?? 'wh_1',
      'warehouseName': (m['warehouseName'] as String?) ?? 'المخزن الرئيسي',
      'invoiceContent': (m['invoiceContent'] as String?) ?? 'none',
      if (postingStatus != null) 'postingStatus': postingStatus,
      'entryNumber': (m['entryNumber'] as int?) ?? 1,
      'deleted': (m['deleted'] as int? ?? 0) == 1,
      'entryDate': entryDate,
      'expenseCategory': (m['expenseCategory'] as String?) ?? '',
      'createdAtMs': createdAtMs,
    };

    final countRows = await db.rawQuery(
      'SELECT COUNT(*) AS n FROM invoice_lines WHERE ledger_id = ?',
      [id],
    );
    final lineCount = Sqflite.firstIntValue(countRows) ?? 0;
    if (lineCount > 0) entry['lineCount'] = lineCount;

    final journalRows = await db.query(
      'journal_lines',
      where: 'journal_id = ?',
      whereArgs: [id],
    );
    if (journalRows.isNotEmpty) {
      entry['journalLines'] = journalRows
          .map((row) => <String, dynamic>{
                'accountId': row['account_id'],
                'debitMinor': row['debit_minor'],
                'creditMinor': row['credit_minor'],
              })
          .toList();
    }

    final stockDocs = await db.rawQuery('''
      SELECT d.*, j.currency AS journal_currency FROM stock_posting_documents d
      LEFT JOIN ledger_entries e ON e.id = d.id
      LEFT JOIN journal_entries j ON j.id = d.id AND j.currency = e.currency
      WHERE d.id = ? LIMIT 1
    ''', [id]);
    if (stockDocs.isNotEmpty) {
      final row = stockDocs.single;
      final info = jsonDecode(row['document_json'] as String) as Map<String, dynamic>;
      entry['stockPosting'] = true;
      entry['taxAmount'] = (info['taxMinor'] as int) / 100;
      entry['netBeforeTax'] = (info['netMinor'] as int) / 100;
      entry['stockSale'] = info['sale'] == true;
      if (info['cashSettlementAccountId'] != null) entry['settledOnReceipt'] = true;
      final original = row['original_id'] ?? row['return_original_id'];
      if (original is String) entry['originalInvoiceId'] = original;
      if (row['journal_currency'] != null && info['currency'] == row['journal_currency']) {
        _attachStatement(entry, stock: info);
      }
      final stockLines = await db.query(
        'stock_posting_lines',
        columns: ['line_json'],
        where: 'document_id = ?',
        whereArgs: [id],
      );
      if (stockLines.isNotEmpty) {
        var costMinor = 0;
        for (final sl in stockLines) {
          final parsed = jsonDecode(sl['line_json'] as String) as Map<String, dynamic>;
          costMinor += (parsed['cost_minor'] as int?) ?? 0;
        }
        entry['stockCostMinor'] = costMinor;
      }
    } else if (entry['kind'] == 'invoice' && entry['invoiceContent'] == 'free') {
      final freeCheck = await db.rawQuery('''
        SELECT e.id FROM ledger_entries e
        JOIN journal_entries j ON j.id = e.id AND j.currency = e.currency
        WHERE e.id = ? AND e.kind = 'invoice' AND e.invoiceContent = 'free'
          AND NOT EXISTS (SELECT 1 FROM legacy_operational_rows r
                          WHERE r.collection = 'ledger' AND r.record_id = e.id)
        LIMIT 1
      ''', [id]);
      if (freeCheck.isNotEmpty) _attachStatement(entry);
    }

    if (LocalDocumentLifecycle.isDraftKind(entry['kind']) && entry['postingStatus'] == 'draft') {
      final draft = await LocalDocumentLifecycle.draft(db, id);
      if (draft != null) {
        for (final k in const ['taxAmount', 'taxRateBps', 'cashboxId', 'settledOnReceipt']) {
          if (draft.containsKey(k)) entry[k] = draft[k];
        }
        final draftLines = draft['lines'];
        if (draftLines is List) entry['lineCount'] = draftLines.length;
        entry['localDraft'] = true;
      }
    }

    return entry;
  }

  /// V23.4 Authoritative single-document / single-account WhatsApp share context.
  /// Computes exact integer minor-unit previous balance, post-transaction balance,
  /// current account balance, and historical flag directly from SQLite without
  /// loading the full workspace snapshot.
  /// NASQO sign convention: signed = credit - debit (+ = لكم, - = عليكم, 0 = متزن).
  static Future<Map<String, dynamic>> readWhatsAppShareContext(
    DatabaseExecutor db, {
    required String accountId,
    String? entryId,
    String? currency,
  }) async {
    final accRows = await db.query(
      'accounts',
      where: 'id = ?',
      whereArgs: [accountId],
      limit: 1,
    );
    if (accRows.isEmpty) throw StateError('الحساب غير موجود.');
    final account = accRows.single;
    final settings = await LocalWorkspaceSettings.read(db);
    final companyName = ((settings['companyName'] as String?)?.trim().isNotEmpty == true)
        ? (settings['companyName'] as String).trim()
        : 'نسقو برو';

    Map<String, dynamic>? targetEntry;
    List<Map<String, dynamic>>? targetLines;
    String? targetRawCurrency;
    if (entryId != null && entryId.isNotEmpty) {
      final rawTargetRows = await db.query(
        'ledger_entries',
        where: 'id = ?',
        whereArgs: [entryId],
        limit: 1,
      );
      if (rawTargetRows.isEmpty) throw StateError('المستند غير موجود.');
      targetRawCurrency = (rawTargetRows.single['currency'] as String?) ?? 'sar';
      targetEntry = await readSingleLedgerEntry(db, entryId);
      if (targetEntry == null) throw StateError('المستند غير موجود.');

      final draft = await LocalDocumentLifecycle.draft(db, entryId);
      if (draft != null && draft['lines'] is List) {
        targetLines = (draft['lines'] as List)
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList();
      } else if (targetEntry['invoiceContent'] == 'free') {
        targetLines = await FreeInvoiceLines.read(db, entryId);
      } else if (targetEntry['invoiceContent'] == 'items') {
        final stored = await db.query(
          'stock_posting_lines',
          where: 'document_id = ?',
          whereArgs: [entryId],
          orderBy: 'rowid',
        );
        targetLines = <Map<String, dynamic>>[];
        for (var i = 0; i < stored.length; i++) {
          final d = jsonDecode(stored[i]['line_json'] as String) as Map<String, dynamic>;
          targetLines.add({
            'id': i + 1,
            'lineKind': 'item',
            'inventoryItemId': d['item_id'],
            'itemName': d['itemName'],
            'sku': '',
            'warehouseName': targetEntry['warehouseName'],
            'price': (d['price_minor'] as int) / 100,
            'quantity': d['sold_quantity'] ?? d['quantity'],
            'total': (d['net_minor'] as int) / 100,
            'discount': ((d['discount_minor'] as int?) ?? 0) / 100,
            'bonus': 0,
            'unit': d['unit'],
            'unitNum': d['unit_num'] ?? 1,
            'details': '',
            'expiryDate': '',
          });
        }
      }
    }

    String resolveRawCurrency(String? input) {
      if (input == null || input.trim().isEmpty) {
        return (account['currency'] as String?) ?? 'sar';
      }
      final trimmed = input.trim();
      for (final c in CurrencyCode.values) {
        if (c.name == trimmed || c.label == trimmed) return c.name;
      }
      return trimmed;
    }

    final rawCurrency = targetRawCurrency ?? resolveRawCurrency(currency);
    final currencyLabel = _currencyLabelByName[rawCurrency] ?? rawCurrency;
    final accRawCurrency = (account['currency'] as String?) ?? 'sar';
    final accCurrencyLabel = _currencyLabelByName[accRawCurrency] ?? accRawCurrency;

    var openingSignedMinor = 0;
    if (accRawCurrency == rawCurrency || accCurrencyLabel == currencyLabel) {
      final openAmt = (account['openingBalance'] as num?)?.toDouble() ?? 0.0;
      if (openAmt > 0) {
        final openMinor = (openAmt * 100).round();
        openingSignedMinor = (account['openingDirection'] == 'credit') ? openMinor : -openMinor;
      }
    }

    final ledgerRows = await db.rawQuery('''
      SELECT * FROM ledger_entries
      WHERE (accountId = ? OR counterpartAccountId = ?)
        AND currency = ?
        AND deleted = 0
        AND (postingStatus IS NULL OR postingStatus != 'draft')
      ORDER BY entryDate ASC, entryNumber ASC, id ASC
    ''', [accountId, accountId, rawCurrency]);

    final journalRows = await db.rawQuery('''
      SELECT journal_id, SUM(debit_minor) AS d, SUM(credit_minor) AS c
      FROM journal_lines
      WHERE account_id = ?
      GROUP BY journal_id
    ''', [accountId]);
    final journalById = <String, ({int debit, int credit})>{
      for (final r in journalRows)
        r['journal_id'] as String: (
          debit: (r['d'] as num?)?.toInt() ?? 0,
          credit: (r['c'] as num?)?.toInt() ?? 0,
        ),
    };

    final isCashAccount = (account['isCashAccount'] as int? ?? 0) == 1;
    var previousBalanceMinor = openingSignedMinor;
    var targetDeltaMinor = 0;
    var laterDeltaMinor = 0;
    var hasLaterEntries = false;
    var totalDebitMinor = openingSignedMinor < 0 ? -openingSignedMinor : 0;
    var totalCreditMinor = openingSignedMinor > 0 ? openingSignedMinor : 0;
    var runningMinor = openingSignedMinor;
    final allStatementRows = <Map<String, dynamic>>[];

    final targetDate = (targetEntry?['entryDate'] as String?) ?? '';
    final targetNum = (targetEntry?['entryNumber'] as int?) ?? 0;

    int compareOrder(String d, int numVal, String rowId) {
      final dc = d.compareTo(targetDate);
      if (dc != 0) return dc;
      final nc = numVal.compareTo(targetNum);
      if (nc != 0) return nc;
      return rowId.compareTo(entryId ?? '');
    }

    for (final r in ledgerRows) {
      final rId = r['id'] as String;
      final rKind = r['kind'] as String? ?? '';
      if (rKind == 'quote' || rKind == 'order') continue;

      final jl = journalById[rId];
      var debitMinor = 0;
      var creditMinor = 0;
      if (jl != null) {
        debitMinor = jl.debit;
        creditMinor = jl.credit;
      } else {
        final amtMinor = (((r['amount'] as num?)?.toDouble() ?? 0.0) * 100).round();
        final isPrimary = r['accountId'] == accountId;
        final isCounterpart = r['counterpartAccountId'] == accountId;
        if (isPrimary) {
          if (isCashAccount && r['payment'] == 'cash') {
            debitMinor = amtMinor;
            creditMinor = amtMinor;
          } else if (r['direction'] == 'credit') {
            creditMinor = amtMinor;
          } else {
            debitMinor = amtMinor;
          }
        } else if (isCounterpart) {
          if (r['direction'] == 'credit') {
            debitMinor = amtMinor;
          } else {
            creditMinor = amtMinor;
          }
        }
      }

      final deltaMinor = creditMinor - debitMinor;
      totalDebitMinor += debitMinor;
      totalCreditMinor += creditMinor;
      runningMinor += deltaMinor;

      if (entryId != null && entryId.isNotEmpty) {
        if (rId == entryId) {
          targetDeltaMinor = deltaMinor;
        } else {
          final cmp = compareOrder(
            (r['entryDate'] as String?) ?? '',
            (r['entryNumber'] as int?) ?? 0,
            rId,
          );
          if (cmp < 0) {
            previousBalanceMinor += deltaMinor;
          } else {
            laterDeltaMinor += deltaMinor;
            hasLaterEntries = true;
          }
        }
      } else {
        allStatementRows.add({
          'id': rId,
          'entryNumber': (r['entryNumber'] as int?) ?? 0,
          'entryDate': (r['entryDate'] as String?) ?? '',
          'typeLabel': (r['typeLabel'] as String?) ?? '',
          'details': (r['details'] as String?) ?? '',
          'debitMinor': debitMinor,
          'creditMinor': creditMinor,
          'balanceAfterMinor': runningMinor,
        });
      }
    }

    final postTransactionBalanceMinor =
        (entryId != null && entryId.isNotEmpty) ? previousBalanceMinor + targetDeltaMinor : runningMinor;
    final currentBalanceMinor =
        (entryId != null && entryId.isNotEmpty) ? postTransactionBalanceMinor + laterDeltaMinor : runningMinor;
    final isHistorical = entryId != null &&
        entryId.isNotEmpty &&
        (hasLaterEntries || currentBalanceMinor != postTransactionBalanceMinor);

    final recentRows = allStatementRows.length > 25
        ? allStatementRows.sublist(allStatementRows.length - 25)
        : allStatementRows;

    return {
      'companyName': companyName,
      'account': {
        'id': account['id'] as String,
        'name': account['name'] as String,
        'phone': (account['phone'] as String?) ?? '',
        'category': (account['category'] as String?) ?? '',
        'currency': accCurrencyLabel,
      },
      'currency': currencyLabel,
      'openingBalanceMinor': openingSignedMinor,
      'previousBalanceMinor': previousBalanceMinor,
      'transactionAmountMinor': targetEntry != null
          ? (((targetEntry['amount'] as num?)?.toDouble() ?? 0.0) * 100).round()
          : 0,
      'transactionDeltaMinor': targetDeltaMinor,
      'postTransactionBalanceMinor': postTransactionBalanceMinor,
      'currentBalanceMinor': currentBalanceMinor,
      'totalDebitMinor': totalDebitMinor,
      'totalCreditMinor': totalCreditMinor,
      'isHistorical': isHistorical,
      if (targetEntry != null) 'entry': targetEntry,
      if (targetLines != null) 'lines': targetLines,
      if (entryId == null || entryId.isEmpty) 'statementRows': recentRows,
    };
  }

  /// Bounded workspace snapshot for large datasets (e.g. 250k+ ledger rows):
  /// returns a deterministic bounded ledger window PLUS authoritative SQLite
  /// financial aggregates across ALL rows without truncating totals or
  /// exceeding the Android WebView bridge payload ceiling.
  static Future<Map<String, dynamic>> readBoundedFromDevice({
    int ledgerLimit = 200,
    int ledgerOffset = 0,
    bool prepareForUse = false,
  }) async {
    final local = LocalDatabase.instance;
    final db = await local.database;
    return db.transaction((txn) async {
      if (prepareForUse) await LocalWorkspaceReadiness.prepare(txn, local);
      return readBoundedInTransaction(
        txn,
        local,
        ledgerLimit: ledgerLimit,
        ledgerOffset: ledgerOffset,
      );
    });
  }

  static Future<Map<String, dynamic>> readBoundedInTransaction(
    Transaction txn,
    LocalDatabase local, {
    int ledgerLimit = 200,
    int ledgerOffset = 0,
  }) async {
    final review = await LocalBackupRestore.reviewSnapshot(txn);
    if (review != null) return review;

    final safeLimit = ledgerLimit.clamp(1, 2000);
    final safeOffset = ledgerOffset < 0 ? 0 : ledgerOffset;
    final summary = await readAuthoritativeAggregates(txn);
    final totalLedger = summary['totalLedgerCount'] as int;

    final accRows = await txn.query('accounts', orderBy: 'codeNumber ASC');
    final ledRows = await txn.query(
      'ledger_entries',
      orderBy: 'entryNumber DESC',
      limit: safeLimit,
      offset: safeOffset,
    );
    final whRows = await txn.query('warehouses');
    final invRows = await txn.query('inventory_items');
    final metaRows = await txn.query('erp_state', where: 'stateKey = ?', whereArgs: ['settings']);
    final prefsRows = await txn.query('erp_state', where: 'stateKey = ?', whereArgs: ['hybridUiPreferences']);

    final preferences = prefsRows.isEmpty
        ? <String, dynamic>{}
        : SettingsProjection.appearance(prefsRows.single['payloadJson']);
    final metadata = metaRows.isEmpty
        ? SettingsProjection('settings', {})
        : SettingsProjection.decode('settings', metaRows.single['payloadJson']);
    metadata.select({
      'companyName': (v) => v is String && v.trim().isNotEmpty,
      'isDarkMode': (v) => v is bool,
      'nextEntryNumber': (v) => v is int && v > 0,
    });
    final rawCompanyName = metadata.values['companyName'] as String?;
    final isDarkMode = metadata.values['isDarkMode'] as bool?;
    final companyName = rawCompanyName?.trim().isNotEmpty == true
        ? rawCompanyName!.trim()
        : 'نسقو برو ERP';
    const defaultCurrency = CurrencyCode.sar;
    final currencyLabel = defaultCurrency.label;

    final accounts = List<Map<String, dynamic>>.generate(accRows.length, (index) {
      final m = accRows[index];
      return {
        'id': m['id'] as String,
        'ownerId': workspaceId,
        'name': m['name'] as String,
        'category': _categoryByName[m['category']] ?? 'clients',
        'phone': (m['phone'] as String?) ?? '',
        'creditLimit': (m['creditLimit'] as num?)?.toDouble() ?? 0.0,
        'currency': _resolveCurrencyLabel(m['currency']),
        'isCashAccount': (m['isCashAccount'] as int? ?? 0) == 1,
        'accountImage': '1',
        'sortOrder': index,
        'settlement': false,
        'documentNumberRequired': false,
        'messageMethod': 'sms',
        'sendMode': 'never',
        'note': (m['note'] as String?) ?? '',
        'openingBalance': (m['openingBalance'] as num?)?.toDouble() ?? 0.0,
        'openingDirection': _directionByName[m['openingDirection']] ?? 'credit',
        'codeNumber': (m['codeNumber'] as int?) ?? 1,
      };
    }, growable: true);

    final dateMsCache = <String, int>{};
    final ledger = List<Map<String, dynamic>>.generate(ledRows.length, (index) {
      final m = ledRows[index];
      final entryDate = (m['entryDate'] as String?) ?? '';
      final createdAtMs = dateMsCache[entryDate] ??
          (dateMsCache[entryDate] =
              DateTime.tryParse(entryDate)?.millisecondsSinceEpoch ?? 0);
      final postingStatus = m['postingStatus'] as String?;
      return <String, dynamic>{
        'id': m['id'] as String,
        'ownerId': workspaceId,
        'accountId': m['accountId'] as String,
        'accountName': m['accountName'] as String,
        'counterpartAccountId': (m['counterpartAccountId'] as String?) ?? '',
        'counterpartAccountName': (m['counterpartAccountName'] as String?) ?? '',
        'kind': _webKindByName[m['kind']] ?? 'invoice',
        'typeLabel': m['typeLabel'] as String,
        'payment': _paymentByName[m['payment']] ?? 'cash',
        'direction': _directionByName[m['direction']] ?? 'debit',
        'amount': (m['amount'] as num).toDouble(),
        'currency': _resolveCurrencyLabel(m['currency']),
        'exchangeRate': (m['exchangeRate'] as num?)?.toDouble() ?? 1.0,
        'details': (m['details'] as String?) ?? '',
        'documentNumber': (m['documentNumber'] as String?) ?? '',
        'warehouseId': (m['warehouseId'] as String?) ?? 'wh_1',
        'warehouseName': (m['warehouseName'] as String?) ?? 'المخزن الرئيسي',
        'invoiceContent': (m['invoiceContent'] as String?) ?? 'none',
        if (postingStatus != null) 'postingStatus': postingStatus,
        'entryNumber': (m['entryNumber'] as int?) ?? 1,
        'deleted': (m['deleted'] as int? ?? 0) == 1,
        'entryDate': entryDate,
        'expenseCategory': (m['expenseCategory'] as String?) ?? '',
        'createdAtMs': createdAtMs,
      };
    }, growable: true);

    final warehouses = List<Map<String, dynamic>>.generate(whRows.length, (index) {
      final m = whRows[index];
      return {
        'id': m['id'] as String,
        'ownerId': workspaceId,
        'name': m['name'] as String,
        'details': (m['details'] as String?) ?? '',
        'isDefault': (m['isDefault'] as int? ?? 0) == 1,
        'codeNumber': index + 1,
      };
    }, growable: true);

    final inventory = List<Map<String, dynamic>>.generate(invRows.length, (index) {
      final m = invRows[index];
      return <String, dynamic>{
        'id': m['id'] as String,
        'ownerId': workspaceId,
        'name': m['name'] as String,
        'unit': m['unit'] as String,
        'quantity': (m['quantity'] as num).toDouble(),
        'avgCost': (m['avgCost'] as num).toDouble(),
        'warehouseId': (m['warehouseId'] as String?) ?? 'wh_1',
        'minThreshold': (m['minThreshold'] as num?)?.toDouble() ?? 25.0,
        'sku': (m['sku'] as String?) ?? '',
      };
    }, growable: true);

    final data = <String, dynamic>{
      'workspaceId': workspaceId,
      'userEmail': 'offline@nasqo.local',
      'workspace': <String, dynamic>{
        'id': workspaceId,
        'ownerId': workspaceId,
        'companyName': companyName,
        'defaultCurrency': currencyLabel,
        'whatsappProvider': 'nasqo',
        'whatsappInstantEnabled': false,
        'whatsappPhone': '',
      },
      'currencies': [
        {
          'id': 1,
          'code': defaultCurrency.name.toUpperCase(),
          'name': currencyLabel,
          'symbol': currencyLabel,
          'ratePrimary': 1,
          'rateSecondary': 1,
          'nameSecondary': '',
        },
      ],
      'accountGroups': <Map<String, dynamic>>[],
      'cashboxes': <Map<String, dynamic>>[],
      'accounts': accounts,
      'ledger': ledger,
      'warehouses': warehouses,
      'inventory': inventory,
      'ledgerPagination': {
        'totalCount': totalLedger,
        'limit': safeLimit,
        'offset': safeOffset,
        'hasMore': safeOffset + ledger.length < totalLedger,
      },
      'authoritativeSummary': summary,
      'uiPreferences': {
        'themeMode': isDarkMode == true ? 'dark' : 'light',
        ...preferences,
      },
      'capabilities': {
        'offlineReady': true,
        'printingSupported': true,
        'pdfExportSupported': true,
        'filePickerSupported': true,
        'googleDriveConfigured': FirebaseSyncAuth.configured,
        'whatsappShareSupported': true,
        'readOnlyFinancial': true,
        'localAccountCreation': true,
        'localDocumentPosting': true,
        'localStockPosting': true,
        'localCatalogEditing': true,
        'localCatalogPurchasePrice': true,
        'boundedLedgerPagination': true,
      },
      'activeRoute': 'dashboard',
      'activeCurrency': currencyLabel,
      'snapshotVersion': 1,
    };

    if (ledger.isNotEmpty) {
      final byId = {for (final entry in ledger) entry['id'] as String: entry};
      final ids = byId.keys.toList(growable: false);
      final placeholders = List.filled(ids.length, '?').join(',');
      for (final row in await txn.rawQuery(
        'SELECT ledger_id, COUNT(*) AS n FROM invoice_lines WHERE ledger_id IN ($placeholders) GROUP BY ledger_id',
        ids,
      )) {
        final entry = byId[row['ledger_id']];
        if (entry != null) entry['lineCount'] = row['n'];
      }
      for (final row in await txn.rawQuery(
        'SELECT journal_id, account_id, debit_minor, credit_minor FROM journal_lines WHERE journal_id IN ($placeholders) ORDER BY rowid ASC',
        ids,
      )) {
        final entry = byId[row['journal_id']];
        if (entry == null) continue;
        final lines = entry.putIfAbsent('journalLines', () => <Map<String, dynamic>>[]) as List;
        lines.add({
          'accountId': row['account_id'],
          'debitMinor': row['debit_minor'],
          'creditMinor': row['credit_minor'],
        });
      }
    }

    await LocalMasterCatalog.attach(txn, data);
    await InventoryLocations.attach(txn, data);
    await LocalMasterCatalog.attachAccountMeta(txn, data);
    await LocalWorkspaceSettings.attach(txn, data);
    final workspaceMap = data['workspace'];
    if (workspaceMap is Map<String, dynamic>) {
      workspaceMap['catalogDictionaries'] = await LocalStockCatalog.readCatalogDictionaries(txn);
    }
    await LocalInvoiceRoles.attachCashboxes(txn, data);
    await LocalDocumentLifecycle.attach(txn, data);
    return data;
  }

  static const Map<String, String> _currencyLabelByName = {
    'sar': 'ريال',
    'usd': 'دولار',
    'eur': 'يورو',
    'currency2': 'عملة 2',
  };

  /// Preserve unknown/empty currency strings verbatim instead of silently
  /// coercing them into `'ريال'` so V14.2 unresolved-currency isolation holds
  /// identically across full snapshots, bounded snapshots, and aggregates.
  static String _resolveCurrencyLabel(Object? raw) {
    final clean = (raw as String? ?? '').trim();
    if (clean.isEmpty) return '';
    return _currencyLabelByName[clean] ?? clean;
  }
  static const Map<String, String> _categoryByName = {
    'purchases': 'purchases',
    'sales': 'sales',
    'clients': 'clients',
    'employees': 'employees',
    'transfers': 'transfers',
    'shop': 'shop',
  };
  static const Map<String, String> _webKindByName = {
    'voucher': 'voucher',
    'invoice': 'invoice',
    'returnEntry': 'return',
    'return': 'return',
    'quote': 'quote',
    'order': 'order',
    'transfer': 'transfer',
    'currency': 'currency',
    'simpleEntry': 'simple-entry',
    'simple-entry': 'simple-entry',
    'opening': 'opening',
  };
  static const Map<String, String> _paymentByName = {
    'cash': 'cash',
    'credit': 'credit',
    'balance': 'balance',
  };
  static const Map<String, String> _directionByName = {
    'debit': 'debit',
    'credit': 'credit',
  };

  static Future<Map<String,dynamic>> readInTransaction(Transaction txn,LocalDatabase local)async{
      final review=await LocalBackupRestore.reviewSnapshot(txn);
      if(review!=null)return review;

      // Single-pass SQLite -> JSON map conversion avoids 250k+ intermediate
      // model allocations, O(N) enum scans, and redundant DateTime.tryParse calls.
      final accRows = await txn.query('accounts', orderBy: 'codeNumber ASC');
      final ledRows = await txn.query('ledger_entries', orderBy: 'entryNumber DESC');
      final whRows = await txn.query('warehouses');
      final invRows = await txn.query('inventory_items');
      final journalRows = await txn.query('journal_lines', orderBy: 'rowid ASC');
      final metaRows = await txn.query('erp_state', where: 'stateKey = ?', whereArgs: ['settings']);
      final prefsRows = await txn.query('erp_state', where: 'stateKey = ?', whereArgs: ['hybridUiPreferences']);

      final preferences = prefsRows.isEmpty
          ? <String, dynamic>{}
          : SettingsProjection.appearance(prefsRows.single['payloadJson']);
      final metadata = metaRows.isEmpty
          ? SettingsProjection('settings', {})
          : SettingsProjection.decode('settings', metaRows.single['payloadJson']);
      metadata.select({
        'companyName': (v) => v is String && v.trim().isNotEmpty,
        'isDarkMode': (v) => v is bool,
        'nextEntryNumber': (v) => v is int && v > 0,
      });
      final rawCompanyName = metadata.values['companyName'] as String?;
      final isDarkMode = metadata.values['isDarkMode'] as bool?;
      final companyName = rawCompanyName?.trim().isNotEmpty == true
          ? rawCompanyName!.trim()
          : 'نسقو برو ERP';
      const defaultCurrency = CurrencyCode.sar;
      final currencyLabel = defaultCurrency.label;

      final accounts = List<Map<String, dynamic>>.generate(accRows.length, (index) {
        final m = accRows[index];
        return {
          'id': m['id'] as String,
          'ownerId': workspaceId,
          'name': m['name'] as String,
          'category': _categoryByName[m['category']] ?? 'clients',
          'phone': (m['phone'] as String?) ?? '',
          'creditLimit': (m['creditLimit'] as num?)?.toDouble() ?? 0.0,
          'currency': _resolveCurrencyLabel(m['currency']),
          'isCashAccount': (m['isCashAccount'] as int? ?? 0) == 1,
          'accountImage': '1',
          'sortOrder': index,
          'settlement': false,
          'documentNumberRequired': false,
          'messageMethod': 'sms',
          'sendMode': 'never',
          'note': (m['note'] as String?) ?? '',
          'openingBalance': (m['openingBalance'] as num?)?.toDouble() ?? 0.0,
          'openingDirection': _directionByName[m['openingDirection']] ?? 'credit',
          'codeNumber': (m['codeNumber'] as int?) ?? 1,
        };
      }, growable: true);

      final dateMsCache = <String, int>{};
      final ledger = List<Map<String, dynamic>>.generate(ledRows.length, (index) {
        final m = ledRows[index];
        final entryDate = (m['entryDate'] as String?) ?? '';
        final createdAtMs = dateMsCache[entryDate] ??
            (dateMsCache[entryDate] =
                DateTime.tryParse(entryDate)?.millisecondsSinceEpoch ?? 0);
        final postingStatus = m['postingStatus'] as String?;
        return <String, dynamic>{
          'id': m['id'] as String,
          'ownerId': workspaceId,
          'accountId': m['accountId'] as String,
          'accountName': m['accountName'] as String,
          'counterpartAccountId': (m['counterpartAccountId'] as String?) ?? '',
          'counterpartAccountName': (m['counterpartAccountName'] as String?) ?? '',
          'kind': _webKindByName[m['kind']] ?? 'invoice',
          'typeLabel': m['typeLabel'] as String,
          'payment': _paymentByName[m['payment']] ?? 'cash',
          'direction': _directionByName[m['direction']] ?? 'debit',
          'amount': (m['amount'] as num).toDouble(),
          'currency': _resolveCurrencyLabel(m['currency']),
          'exchangeRate': (m['exchangeRate'] as num?)?.toDouble() ?? 1.0,
          'details': (m['details'] as String?) ?? '',
          'documentNumber': (m['documentNumber'] as String?) ?? '',
          'warehouseId': (m['warehouseId'] as String?) ?? 'wh_1',
          'warehouseName': (m['warehouseName'] as String?) ?? 'المخزن الرئيسي',
          'invoiceContent': (m['invoiceContent'] as String?) ?? 'none',
          if (postingStatus != null) 'postingStatus': postingStatus,
          'entryNumber': (m['entryNumber'] as int?) ?? 1,
          'deleted': (m['deleted'] as int? ?? 0) == 1,
          'entryDate': entryDate,
          'expenseCategory': (m['expenseCategory'] as String?) ?? '',
          'createdAtMs': createdAtMs,
        };
      }, growable: true);

      final warehouses = List<Map<String, dynamic>>.generate(whRows.length, (index) {
        final m = whRows[index];
        return {
          'id': m['id'] as String,
          'ownerId': workspaceId,
          'name': m['name'] as String,
          'details': (m['details'] as String?) ?? '',
          'isDefault': (m['isDefault'] as int? ?? 0) == 1,
          'codeNumber': index + 1,
        };
      }, growable: true);

      final inventory = List<Map<String, dynamic>>.generate(invRows.length, (index) {
        final m = invRows[index];
        return <String, dynamic>{
          'id': m['id'] as String,
          'ownerId': workspaceId,
          'name': m['name'] as String,
          'unit': m['unit'] as String,
          'quantity': (m['quantity'] as num).toDouble(),
          'avgCost': (m['avgCost'] as num).toDouble(),
          'warehouseId': (m['warehouseId'] as String?) ?? 'wh_1',
          'minThreshold': (m['minThreshold'] as num?)?.toDouble() ?? 25.0,
          'sku': (m['sku'] as String?) ?? '',
        };
      }, growable: true);

      final data = <String, dynamic>{
        'workspaceId': workspaceId,
        'userEmail': 'offline@nasqo.local',
        'workspace': <String, dynamic>{
          'id': workspaceId,
          'ownerId': workspaceId,
          'companyName': companyName,
          'defaultCurrency': currencyLabel,
          'whatsappProvider': 'nasqo',
          'whatsappInstantEnabled': false,
          'whatsappPhone': '',
        },
        'currencies': [
          {
            'id': 1,
            'code': defaultCurrency.name.toUpperCase(),
            'name': currencyLabel,
            'symbol': currencyLabel,
            'ratePrimary': 1,
            'rateSecondary': 1,
            'nameSecondary': '',
          },
        ],
        'accountGroups': <Map<String, dynamic>>[],
        'cashboxes': <Map<String, dynamic>>[],
        'accounts': accounts,
        'ledger': ledger,
        'warehouses': warehouses,
        'inventory': inventory,
        'uiPreferences': {
          'themeMode': isDarkMode == true ? 'dark' : 'light',
          ...preferences,
        },
        'capabilities': {
          'offlineReady': true,
          'printingSupported': true,
          'pdfExportSupported': true,
          'filePickerSupported': true,
          'googleDriveConfigured': FirebaseSyncAuth.configured,
          'whatsappShareSupported': true,
          'readOnlyFinancial': true,
          'localAccountCreation': true,
          'localDocumentPosting': true,
          'localStockPosting': true,
          'localCatalogEditing': true,
          'localCatalogPurchasePrice': true,
        },
        'activeRoute': 'dashboard',
        'activeCurrency': currencyLabel,
        'snapshotVersion': 1,
      };

      final byId={for(final entry in ledger) entry['id']:entry};
      for(final row in await txn.rawQuery('SELECT ledger_id, COUNT(*) AS n FROM invoice_lines GROUP BY ledger_id')){
        final entry=byId[row['ledger_id']];
        if(entry!=null)entry['lineCount']=row['n'];
      }
      for(final row in journalRows){
        final entry=byId[row['journal_id']];
        if(entry==null) continue;
        final lines=entry.putIfAbsent('journalLines',()=> <Map<String,dynamic>>[]) as List;
        lines.add({'accountId':row['account_id'],'debitMinor':row['debit_minor'],'creditMinor':row['credit_minor']});
      }
      // Only locally posted free invoices have an explicit two-account
      // contract. Archived rows can have different tax/expense semantics.
      for (final row in await txn.rawQuery('''
        SELECT e.id FROM ledger_entries e
        JOIN journal_entries j ON j.id=e.id AND j.currency=e.currency
        WHERE e.kind='invoice' AND e.invoiceContent='free'
          AND NOT EXISTS (SELECT 1 FROM legacy_operational_rows r
                          WHERE r.collection='ledger' AND r.record_id=e.id)
      ''')) {
        final entry = byId[row['id']];
        if (entry != null) _attachStatement(entry);
      }
      final originals=<String,String>{};
      final returned=<String,Map<String,int>>{};
      final originalLines=<String,List<Map<String,dynamic>>>{};
      for(final row in await txn.rawQuery('''
        SELECT d.*, j.currency AS journal_currency FROM stock_posting_documents d
        LEFT JOIN ledger_entries e ON e.id=d.id
        LEFT JOIN journal_entries j ON j.id=d.id AND j.currency=e.currency
      ''')){
        final entry=byId[row['id']];
        if(entry==null) continue;
        final info=jsonDecode(row['document_json'] as String) as Map<String,dynamic>;
        entry['stockPosting']=true;
        entry['taxAmount']=(info['taxMinor'] as int)/100;
        entry['netBeforeTax']=(info['netMinor'] as int)/100;
        entry['stockSale']=info['sale']==true;
        if(info['cashSettlementAccountId']!=null)entry['settledOnReceipt']=true;
        final original=row['original_id']??row['return_original_id'];
        if(original is String){
          entry['originalInvoiceId']=original;
          if(row['original_id']!=null) originals[original]=row['id'] as String;
        }
        if (row['journal_currency'] != null && info['currency'] == row['journal_currency']) {
          _attachStatement(entry, stock: info);
        }
      }
      for(final item in originals.entries){
        final original=byId[item.key];
        if(original!=null) original['returnedById']=item.value;
      }
      for(final row in await txn.query('stock_posting_lines')){
        final entry=byId[row['document_id']];
        if(entry==null) continue;
        final line=jsonDecode(row['line_json'] as String) as Map<String,dynamic>;
        entry['stockCostMinor']=((entry['stockCostMinor'] as int?)??0)+(line['cost_minor'] as int);
        final original=entry['originalInvoiceId'];
        final item=row['item_id'] as String;
        final q=StockQuantity.ticks(row['quantity']);
        if(original is String){
          final perItem=returned.putIfAbsent(original,()=> <String,int>{});
          perItem[item]=(perItem[item]??0)+q;
        }else{
          originalLines.putIfAbsent(entry['id'] as String,()=> <Map<String,dynamic>>[]).add(line);
        }
      }
      for(final item in originalLines.entries){
        final entry=byId[item.key]!;
        final lines=<Map<String,dynamic>>[];
        for(final line in item.value){
          final id=line['item_id'] as String;
          final factor=(line['unit_factor'] as int?)??1;
          final original=StockQuantity.ticks(line['quantity']);
          final used=originals.containsKey(item.key)?original:(returned[item.key]?[id]??0);
          final remaining=StockQuantity.units((original-used)~/factor);
          if(remaining>0) lines.add({'itemId':id,'itemName':line['itemName'],'unit':line['unit'],'quantity':remaining});
        }
        entry['returnableLines']=lines;
        if(lines.isEmpty) entry['returnedById']=originals[item.key]??'complete';
      }
      await LegacyOperationalRestore.merge(txn,data);
      final items={for(final row in (data['inventory'] as List).cast<Map<String,dynamic>>())row['id']:row};
      for(final row in await txn.query('inventory_unit_settings')){
        final item=items[row['item_id']];
        if(item!=null) item.addAll(jsonDecode(row['settings_json'] as String) as Map<String,dynamic>);
      }
      await LocalMasterCatalog.attach(txn,data);
      await InventoryLocations.attach(txn,data);
      await LocalMasterCatalog.attachAccountMeta(txn,data);
      await LocalWorkspaceSettings.attach(txn,data);
      final workspaceMap=data['workspace'];
      if(workspaceMap is Map<String,dynamic>){
        workspaceMap['catalogDictionaries']=await LocalStockCatalog.readCatalogDictionaries(txn);
      }
      data['stockTransfers']=await StockTransferCommands.listTransfers(txn);
      await LocalInvoiceRoles.attachCashboxes(txn,data);
      await LocalDocumentLifecycle.attach(txn,data);
      data['erpData']=await LocalErpRecords.read(txn);
      return data;
  }

  /// Read-only counterpart of StatementPosting. Use the roles recorded at
  /// posting time, never today's workspace settings or a mutable item cost.
  /// Keep unlinked historical documents on the existing report fallback.
  static void _attachStatement(Map<String, dynamic> entry,
      {Map<String, dynamic>? stock}) {
    final legs = entry['journalLines'];
    if (entry['deleted'] == true || entry['exchangeRate'] != 1 ||
        !const {'posted', 'reversed'}.contains(entry['postingStatus']) ||
        legs is! List || legs.length < 2) {
      return;
    }
    final balances = <String, int>{};
    for (final line in legs) {
      final account = line['accountId'] as String;
      final debit = line['debitMinor'] as int;
      final credit = line['creditMinor'] as int;
      balances[account] = (balances[account] ?? 0) + debit - credit;
    }
    if (balances.values.fold<int>(0, (total, net) => total + net) != 0) {
      return;
    }
    final counterpart = balances[entry['counterpartAccountId']];
    final returned = entry['kind'] == 'return';
    final taxCredit = -(balances[stock?['taxAccountId']] ?? 0);
    final sale = stock == null ? entry['direction'] == 'debit' : stock['sale'] == true;
    final revenue = sale ? -(counterpart ?? 0) : 0;
    if (stock != null && (stock['accountId'] != entry['accountId'] ||
        stock['counterpartAccountId'] != entry['counterpartAccountId'] ||
        (entry['direction'] == 'debit') != (sale != returned) ||
        (sale != returned ? taxCredit : -taxCredit) != stock['taxMinor'] ||
        sale && (returned ? -revenue : revenue) != stock['netMinor'])) {
      return;
    }
    if (stock == null && (counterpart == null ||
        (sale ? -counterpart : counterpart) / 100 != entry['amount'])) {
      return;
    }

    // Cash settlement legs offset the party, not the posting counterpart.
    // Inventory receipts capitalize stock; only free purchases are expenses.
    entry['statementPosting'] = {
      'revenueMinor': revenue,
      'costMinor': sale ? (balances[stock?['costAccountId']] ?? 0) : 0,
      'purchaseExpenseMinor': !sale && stock == null ? counterpart : 0,
      'varianceMinor': balances[stock?['inventoryAdjustmentAccountId']] ?? 0,
      'taxCreditMinor': taxCredit,
    };
  }

  static Map<String, dynamic> fromSnapshot(
    LocalDbSnapshot snapshot, {
    CurrencyCode defaultCurrency = CurrencyCode.sar,
  }) {
    final currencyLabel = defaultCurrency.label;
    final companyName = snapshot.companyName?.trim().isNotEmpty == true
        ? snapshot.companyName!.trim()
        : 'نسقو برو ERP';

    return {
      'workspaceId': workspaceId,
      'userEmail': 'offline@nasqo.local',
      'workspace': {
        'id': workspaceId,
        'ownerId': workspaceId,
        'companyName': companyName,
        'defaultCurrency': currencyLabel,
        'whatsappProvider': 'nasqo',
        'whatsappInstantEnabled': false,
        'whatsappPhone': '',
      },
      'currencies': [
        {
          'id': 1,
          'code': defaultCurrency.name.toUpperCase(),
          'name': currencyLabel,
          'symbol': currencyLabel,
          'ratePrimary': 1,
          'rateSecondary': 1,
          'nameSecondary': '',
        },
      ],
      // This older local SQLite schema has no group/cashbox tables; do not
      // invent financial master records while building a compatibility view.
      'accountGroups': <Map<String, dynamic>>[],
      'cashboxes': <Map<String, dynamic>>[],
      'accounts': [
        for (var index = 0; index < snapshot.accounts.length; index++)
          _account(snapshot.accounts[index], index),
      ],
      'ledger': [
        for (final entry in snapshot.ledger) _ledger(entry),
      ],
      'warehouses': [
        for (var index = 0; index < snapshot.warehouses.length; index++)
          _warehouse(snapshot.warehouses[index], index),
      ],
      'inventory': [
        for (final item in snapshot.inventory) _item(item),
      ],
      'uiPreferences': {
        'themeMode': snapshot.isDarkMode == true ? 'dark' : 'light',
        ...snapshot.uiPreferences,
      },
      'capabilities': {
        'offlineReady': true,
        'printingSupported': true,
        'pdfExportSupported': true,
        'filePickerSupported': true,
        'googleDriveConfigured': FirebaseSyncAuth.configured,
        'whatsappShareSupported': true,
        'readOnlyFinancial': true,
        'localAccountCreation': true,
        'localDocumentPosting': true,
        'localStockPosting': true,
        'localCatalogEditing': true,
        'localCatalogPurchasePrice': true,
      },
      'activeRoute': 'dashboard',
      'activeCurrency': currencyLabel,
      'snapshotVersion': 1,
    };
  }

  static Map<String, dynamic> _account(AccountRecord a, int index) => {
        'id': a.id,
        'ownerId': workspaceId,
        'name': a.name,
        'category': a.category.name,
        'phone': a.phone,
        'creditLimit': a.creditLimit,
        'currency': a.currency.label,
        'isCashAccount': a.isCashAccount,
        'accountImage': '1',
        'sortOrder': index,
        'settlement': false,
        'documentNumberRequired': false,
        'messageMethod': 'sms',
        'sendMode': 'never',
        'note': a.note,
        'openingBalance': a.openingBalance,
        'openingDirection': a.openingDirection.name,
        'codeNumber': a.codeNumber,
      };

  static Map<String, dynamic> _ledger(LedgerEntryRecord entry) => {
        'id': entry.id,
        'ownerId': workspaceId,
        'accountId': entry.accountId,
        'accountName': entry.accountName,
        'counterpartAccountId': entry.counterpartAccountId,
        'counterpartAccountName': entry.counterpartAccountName,
        'kind': _webKind(entry.kind),
        'typeLabel': entry.typeLabel,
        'payment': entry.payment.name,
        'direction': entry.direction.name,
        'amount': entry.amount,
        'currency': entry.currency.label,
        'exchangeRate': entry.exchangeRate,
        'details': entry.details,
        'documentNumber': entry.documentNumber,
        'warehouseId': entry.warehouseId,
        'warehouseName': entry.warehouseName,
        'invoiceContent': entry.invoiceContent,
        if (entry.postingStatus != null) 'postingStatus': entry.postingStatus,
        'entryNumber': entry.entryNumber,
        'deleted': entry.deleted,
        'entryDate': entry.entryDate,
        'expenseCategory': entry.expenseCategory,
        'createdAtMs': DateTime.tryParse(entry.entryDate)
                ?.millisecondsSinceEpoch ??
            0,
      };

  static String _webKind(LedgerKind kind) => switch (kind) {
        LedgerKind.returnEntry => 'return',
        LedgerKind.simpleEntry => 'simple-entry',
        _ => kind.name,
      };

  static Map<String, dynamic> _warehouse(WarehouseRecord w, int index) => {
        'id': w.id,
        'ownerId': workspaceId,
        'name': w.name,
        'details': w.details,
        'isDefault': w.isDefault,
        'codeNumber': index + 1,
      };

  static Map<String, dynamic> _item(InventoryItemRecord item) => {
        'id': item.id,
        'ownerId': workspaceId,
        'name': item.name,
        'unit': item.unit,
        'quantity': item.quantity,
        'avgCost': item.avgCost,
        'warehouseId': item.warehouseId,
        'minThreshold': item.minThreshold,
        'sku': item.sku,
      };
}
