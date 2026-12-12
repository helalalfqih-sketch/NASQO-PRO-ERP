import 'package:nasqo_pro_erp/services/local_inventory_reports.dart';
// Isolated FFI benchmark. Run from flutter_app with PERF_OUTPUT pointing to
// a JSON file and --dart-define=ROWS=10000, 50000 or 100000. Never opens
// application data. SQL loads only the project's synthetic v10 fixture DDL.
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/services/accounting_engine.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

const size = int.fromEnvironment('ROWS');
const rounds = int.fromEnvironment('SESSION_ROUNDS', defaultValue: 100);
const docs = size ~/ 10;
const accountCount = docs ~/ 5;
const warehouseCount = 10;
const itemCount = 2 * docs - accountCount - warehouseCount;
const stamp = '2026-11-20T12:00:00Z';

int quantity(int i) => i % 5 + 1;
int priceMinor(int i) => 1250 + i % 81;
int amountMinor(int i) => priceMinor(i) * quantity(i);
String vendor(int i) => 'a${1 + i % (accountCount - 1)}';
String vendorName(int i) => 'مورد ${1 + i % (accountCount - 1)}';
String warehouse(int i) => 'wh${i % warehouseCount}';
String warehouseName(int i) => 'مخزن ${i % warehouseCount}';
String date(int i) => '2026-11-${(1 + i % 20).toString().padLeft(2, '0')}';

const queries = {
  'accountFilter': "SELECT * FROM ledger_entries WHERE accountId='a1' ORDER BY entryDate",
  'documentSearch': "SELECT * FROM ledger_entries WHERE documentNumber='PO-999'",
  'warehouseFilter': "SELECT id FROM inventory_items WHERE warehouseId='wh8' ORDER BY rowid LIMIT 50",
  'inventoryLookup': "SELECT id FROM inventory_items WHERE warehouseId='wh8' AND sku='SKU-988'",
  'invoiceLines': "SELECT * FROM invoice_lines WHERE ledger_id='p999'",
  'movements': "SELECT * FROM stock_movements WHERE item_id='i999'",
  'page': 'SELECT * FROM ledger_entries WHERE entryNumber<1800 ORDER BY entryNumber DESC LIMIT 50',
};

Future<void> batches(Transaction txn, int count, void Function(Batch, int) fill) async {
  for (var start = 0; start < count; start += 125) {
    final batch = txn.batch();
    for (var i = start; i < start + 125 && i < count; i++) {
      fill(batch, i);
    }
    await batch.commit(noResult: true);
  }
}

void purchase(Batch b, int i) {
  final id = 'p$i';
  final item = 'i$i';
  final lineId = '$id:0';
  final amount = amountMinor(i);
  final q = quantity(i);
  final unit = priceMinor(i);
  final line = {
    'item_id': item, 'sold_quantity': q, 'unit_num': 1,
    'price_minor': unit, 'discount_minor': 0, 'net_minor': amount,
  };
  final detail = {
    ...line, 'quantity': q, 'unit_factor': 1, 'itemName': 'صنف $i',
    'unit': 'حبة', 'cost_minor': amount,
  };
  final header = {
    'id': id, 'accountId': vendor(i), 'counterpartAccountId': 'a0',
    'warehouseId': warehouse(i), 'sale': false, 'currency': 'sar',
    'payment': 'credit', 'inventoryAccountId': 'a0',
    'costAccountId': null, 'taxAccountId': null, 'taxMinor': 0, 'taxRateBps': 0,
    'netMinor': amount, 'totalMinor': amount, 'entryNumber': 1001 + i,
    'entryDate': date(i), 'typeLabel': 'فاتورة شراء', 'documentNumber': 'PO-$i',
    'details': '', 'lines': [line],
  };
  b.rawInsert('INSERT INTO ledger_entries VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [
    id, vendor(i), vendorName(i), 'invoice', 'فاتورة شراء', 'credit', 'credit',
    amount / 100, 'sar', 1, '', 'PO-$i', warehouse(i), warehouseName(i),
    '', 1001 + i, 0, date(i), 'a0', 'المخزون', 'items', 'posted',
  ]);
  b.rawInsert('INSERT INTO journal_entries VALUES (?,?,?)', [id, 'sar', stamp]);
  b.rawInsert('INSERT INTO journal_lines VALUES (?,?,?,?,?)', ['$id:d', id, 'a0', amount, 0]);
  b.rawInsert('INSERT INTO journal_lines VALUES (?,?,?,?,?)', ['$id:c', id, vendor(i), 0, amount]);
  b.rawInsert('INSERT INTO invoice_lines VALUES (?,?,?,?,?)', [lineId, id, item, q, unit]);
  b.rawInsert('INSERT INTO stock_movements VALUES (?,?,?,?)', ['m$i', item, q, id]);
  b.rawInsert('INSERT INTO stock_posting_documents VALUES (?,?,?,?)', [id, null, jsonEncode(header), null]);
  b.rawInsert('INSERT INTO stock_posting_lines VALUES (?,?,?,?,?,?,?,?,?)',
      [lineId, id, item, q, 0, q, 0, amount, jsonEncode(detail)]);
}

Future<void> seed(String path) async {
  final init = await Process.run('python3', [
    '-c',
    '''import sqlite3, runpy, sys
sys.path.insert(0, '..')
with sqlite3.connect(sys.argv[1]) as db:
    db.executescript(runpy.run_path('../scripts/verify-android-upgrade-data.py')['FULL_V10_SCHEMA'])
    db.execute('PRAGMA user_version=10')
''',
    path,
  ]);
  expect(init.exitCode, 0, reason: init.stderr.toString());
  final db = await databaseFactory.openDatabase(path,
      options: OpenDatabaseOptions(singleInstance: false));
  try {
    await db.execute('PRAGMA foreign_keys=ON');
    await db.transaction((txn) async {
      await batches(txn, accountCount, (b, i) {
        b.rawInsert('INSERT INTO accounts VALUES (?,?,?,?,?,?,?,?,?,?,?)', [
          'a$i', i == 0 ? 'المخزون' : 'مورد $i', i == 0 ? 'shop' : 'purchases',
          '', 50000, 'sar', 0, '', 0, 'credit', i + 1,
        ]);
      });
      await batches(txn, warehouseCount, (b, i) {
        b.rawInsert('INSERT INTO warehouses VALUES (?,?,?,?)',
            [warehouse(i), warehouseName(i), '', i == 0 ? 1 : 0]);
      });
      await batches(txn, itemCount, (b, i) {
        b.rawInsert('INSERT INTO inventory_items VALUES (?,?,?,?,?,?,?,?)', [
          'i$i', 'صنف $i', 'حبة', i < docs ? quantity(i) : 0,
          i < docs ? priceMinor(i) / 100 : 0, warehouse(i), 1, 'SKU-$i',
        ]);
      });
      await batches(txn, docs, purchase);
    });
    expect(await db.rawQuery('PRAGMA foreign_key_check'), isEmpty);
  } finally {
    await db.close();
  }
}

class Evidence {
  Evidence(this.file);
  final File file;
  final data = <String, dynamic>{
    'status': 'RUNNING', 'kind': 'Linux desktop Flutter test + SQLite FFI',
    'platform': Platform.operatingSystemVersion, 'dart': Platform.version,
    'flutter': Platform.environment['FLUTTER_VERSION'] ?? 'see workflow log',
    'commit': Platform.environment['GITHUB_SHA'], 'processors': Platform.numberOfProcessors,
    'rows': size, 'sessionRounds': rounds, 'deviceFrameTiming': 'NOT VERIFIED',
    'desktopScope': 'First connection after fixture close and cached reopen. OS file cache not purged.',
    'fixture': 'Credit purchases, SAR, each with one received SKU, matched document and balanced journal.',
    'command': 'flutter test --dart-define=ROWS=$size --dart-define=SESSION_ROUNDS=$rounds test/native_performance_test.dart',
    'timings': <String, dynamic>{},
  };

  void save() {
    data['maxRssBytes'] = ProcessInfo.maxRss;
    file.writeAsStringSync(const JsonEncoder.withIndent('  ').convert(data), flush: true);
  }

  Future<T> measure<T>(String stage, Future<T> Function() operation) async {
    data['currentStage'] = stage;
    save();
    final startRss = ProcessInfo.currentRss;
    final timer = Stopwatch()..start();
    try {
      return await operation();
    } finally {
      timer.stop();
      data['timings'][stage] = {
        'us': timer.elapsedMicroseconds, 'rssBeforeBytes': startRss,
        'rssAfterBytes': ProcessInfo.currentRss, 'processPeakBytes': ProcessInfo.maxRss,
      };
      save();
    }
  }
}

Future<Map<String, dynamic>> profileQueries(Database db, int repetitions) async {
  final result = <String, dynamic>{};
  for (final q in queries.entries) {
    final explain = await db.rawQuery('EXPLAIN QUERY PLAN ${q.value}');
    final times = <int>[];
    var records = 0;
    for (var n = 0; n < repetitions; n++) {
      final watch = Stopwatch()..start();
      final page = await db.rawQuery(q.value);
      times.add(watch.elapsedMicroseconds);
      records = page.length;
      expect(records, greaterThan(0), reason: q.key);
    }
    result[q.key] = {
      'plan': explain.map((row) => row['detail']).toList(),
      'rows': records, 'us': times,
    };
  }
  return result;
}

Future<void> validate(Database db, int expected, Evidence log, String key) async {
  final counts = <String, int>{};
  for (final name in LocalBackupRestore.tables) {
    counts[name] = (await db.rawQuery('SELECT COUNT(*) FROM "$name"')).single.values.single as int;
  }
  final checks = {
    'tableCounts': counts,
    'userVersion': (await db.rawQuery('PRAGMA user_version')).single.values.single,
    'integrity': (await db.rawQuery('PRAGMA integrity_check')).single.values.single,
    'foreignKeyViolations': (await db.rawQuery('PRAGMA foreign_key_check')).length,
    'journalVarianceCount': (await db.rawQuery('''
      SELECT journal_id FROM journal_lines GROUP BY journal_id
      HAVING COUNT(*)<>2 OR SUM(debit_minor)<>SUM(credit_minor)
    ''')).length,
    'inventoryValueMinor': (await db.rawQuery('SELECT SUM(after_value) FROM stock_posting_lines')).single.values.single,
  };
  log.data[key] = checks;
  expect(counts.values.reduce((a, b) => a + b), size);
  expect(counts['ledger_entries'], docs);
  expect(counts['journal_lines'], docs * 2);
  expect(checks['userVersion'], LocalDatabase.dbVersion);
  expect(checks['integrity'], 'ok');
  expect(checks['foreignKeyViolations'], 0);
  expect(checks['journalVarianceCount'], 0);
  expect(checks['inventoryValueMinor'], expected);
}

void main() {
  test('native migration, workspace and roundtrip benchmark ($size synthetic rows)', () async {
    expect([10000, 50000, 100000], contains(size));
    expect(rounds, greaterThan(0));
    final output = Platform.environment['PERF_OUTPUT'] ?? 'native-$size.json';
    final log = Evidence(File(await Directory(output).exists() ? p.join(output, 'native-$size.json') : output));
    await log.file.parent.create(recursive: true);
    log.save();
    final root = await Directory.systemTemp.createTemp('nasqo-perf-');
    addTearDown(() => root.delete(recursive: true));
    final local = LocalDatabase.instance;
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
    await databaseFactory.setDatabasesPath(root.path);
    final path = p.join(root.path, LocalDatabase.dbName);
    final expected = List<int>.generate(docs, amountMinor).reduce((a, b) => a + b);
    Database? active;
    try {
      await log.measure('seedV10', () => seed(path));
      final before = await databaseFactory.openDatabase(path, options: OpenDatabaseOptions(singleInstance: false));
      active = before;
      log.data['sqliteVersion'] = (await before.rawQuery('SELECT sqlite_version()')).single.values.single;
      log.data['v10QueryBaseline'] = await profileQueries(before, 10);
      await before.close();
      final db = await log.measure('initializeV11', () => local.database);
      active = db;
      log.data['fileBytes'] = await File(path).length();
      final cold = await log.measure('coldNativeSnapshot', () => local.loadSnapshot());
      expect(cold.ledger, hasLength(docs));
      expect(cold.journalLines, hasLength(docs * 2));
      final trial = await log.measure('trialBalance', () async =>
          AccountingEngine.computeTrialBalance(cold.accounts, cold.ledger, journalLines: cold.journalLines));
      expect(trial.totalDebitTurnover, expected / 100);
      expect(trial.totalCreditTurnover, expected / 100);
      log.data['trialMinor'] = expected;
      await log.measure('warmNativeSnapshot', () => local.loadSnapshot());
      // Isolate the cost of a second journal read independently of the bridge.
      final legs = await log.measure('additionalJournalRead',
          () => db.query('journal_lines', orderBy: 'rowid'));
      expect(legs.length, docs * 2);
      final bridge = await log.measure('hybridSnapshot', () => HybridLocalSnapshotAdapter.readFromDevice());
      expect(bridge['ledger'], hasLength(docs));
      expect(bridge['inventory'], hasLength(itemCount));
      log.data['hybridSnapshotBytes'] = await log.measure('jsonUtf8',
          () async => utf8.encode(jsonEncode(bridge)).length);
      // A fixed, posted purchase from the existing synthetic dataset.
      // Measure only the lookup using the same immutable snapshot on both revisions.
      final timings = <int>[];
      for (final i in [0, docs ~/ 2, docs - 1]) {
        final watch = Stopwatch()..start();
        final prices = await LocalInventoryReports.priceStats(db, bridge, 'i$i');
        timings.add(watch.elapsedMicroseconds);
        expect(prices['txCount'], 1);
        expect(prices['lastPurchasePrice'], priceMinor(i) / 100);
        expect(prices['maxPrice'], priceMinor(i) / 100);
        expect(prices['minPrice'], priceMinor(i) / 100);
      }
      log.data['priceLookupUs'] = timings;
      await log.measure('integrity', () => validate(db, expected, log, 'source'));
      log.data['v11QuerySession'] = await log.measure('repeatQueries',
          () => profileQueries(db, rounds));
      final backup = LocalBackupRestore(local);
      final bytes = await log.measure('nativeExport', backup.exportNative);
      final hash = sha256.convert(bytes).toString();
      log.data['backupBytes'] = bytes.length;
      log.data['sourceSha256'] = hash;
      final file = await File(p.join(root.path, 'synthetic.back')).writeAsBytes(bytes, flush: true);
      final candidate = await log.measure('nativeInspect', () => backup.inspect(file, 'synthetic.back'));
      await db.close();
      // Independent empty destination; retain source untouched for comparison.
      final destination = await Directory(p.join(root.path, 'restored')).create();
      await databaseFactory.setDatabasesPath(destination.path);
      final fresh = await log.measure('freshSchema', () => local.database);
      active = fresh;
      expect(fresh.path, p.join(destination.path, LocalDatabase.dbName));
      await log.measure('restoreEmptyDestination', () => backup.restoreNative(candidate));
      await fresh.close();
      final reopened = await log.measure('reopenRestored', () => local.database);
      active = reopened;
      await log.measure('verifyRestored', () => validate(reopened, expected, log, 'destination'));
      final restored = await log.measure('reexportRestored', backup.exportNative);
      log.data['restoredSha256'] = sha256.convert(restored).toString();
      expect(log.data['restoredSha256'], hash);
      log.data['status'] = 'PASS';
    } catch (error, stack) {
      log.data['status'] = 'FAIL';
      log.data['error'] = error.toString();
      log.data['stack'] = stack.toString();
      rethrow;
    } finally {
      log.save();
      if (active != null && active.isOpen) await active.close();
    }
  }, timeout: const Timeout(Duration(minutes: 20)));
}
