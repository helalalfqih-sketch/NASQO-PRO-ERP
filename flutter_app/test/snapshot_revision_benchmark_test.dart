// Actual production SQLite snapshot/protocol measurement on a Linux Flutter
// test host. This is not Android startup, frame timing, or physical Profile.
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:nasqo_pro_erp/hybrid/hybrid_read_only_protocol.dart';
import 'package:nasqo_pro_erp/hybrid/local_snapshot_adapter.dart';
import 'package:nasqo_pro_erp/hybrid/snapshot_revision_reader.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_workspace_readiness.dart';
import 'support/audit05_revision_fixture.dart' as fixture;

class Statements {
  int reads = 0, writes = 0, control = 0, snapshots = 0;
  void clear() { reads = 0; writes = 0; control = 0; snapshots = 0; }
  Map<String, int> get data => {'readStatements': reads, 'writeStatements': writes,
    'transactionControlStatements': control, 'fullSnapshotMaterializations': snapshots};
}

class CountedTransaction implements Transaction {
  CountedTransaction(this.inner, this.count);
  final Transaction inner; final Statements count;
  @override
  Future<List<Map<String, Object?>>> rawQuery(String sql, [List<Object?>? arguments]) {
    count.reads++; return inner.rawQuery(sql, arguments);
  }
  @override
  Future<List<Map<String, Object?>>> query(String table, {bool? distinct,
    List<String>? columns, String? where, List<Object?>? whereArgs, String? groupBy,
    String? having, String? orderBy, int? limit, int? offset}) {
    count.reads++; return inner.query(table, distinct: distinct, columns: columns,
      where: where, whereArgs: whereArgs, groupBy: groupBy, having: having,
      orderBy: orderBy, limit: limit, offset: offset);
  }
  @override
  Future<int> insert(String table, Map<String, Object?> values,
    {String? nullColumnHack, ConflictAlgorithm? conflictAlgorithm}) {
    count.writes++; return inner.insert(table, values,
      nullColumnHack: nullColumnHack, conflictAlgorithm: conflictAlgorithm);
  }
  @override
  Future<int> update(String table, Map<String, Object?> values,
    {String? where, List<Object?>? whereArgs, ConflictAlgorithm? conflictAlgorithm}) {
    count.writes++; return inner.update(table, values,
      where: where, whereArgs: whereArgs, conflictAlgorithm: conflictAlgorithm);
  }
  @override
  Future<int> delete(String table, {String? where, List<Object?>? whereArgs}) {
    count.writes++; return inner.delete(table, where: where, whereArgs: whereArgs);
  }
  @override
  Future<void> execute(String sql, [List<Object?>? arguments]) {
    count.writes++; return inner.execute(sql, arguments);
  }
  @override
  dynamic noSuchMethod(Invocation invocation) => throw UnsupportedError(
    'Uninstrumented SQLite call: ${invocation.memberName}');
}

class CountedDatabase implements Database {
  CountedDatabase(this.inner, this.count);
  final Database inner; final Statements count;
  @override
  Future<T> transaction<T>(Future<T> Function(Transaction) action, {bool? exclusive}) async {
    count.control++;
    try { return await inner.transaction((txn) => action(CountedTransaction(txn, count)), exclusive: exclusive); }
    finally { count.control++; }
  }
  @override
  dynamic noSuchMethod(Invocation invocation) => throw UnsupportedError(
    'Uninstrumented SQLite connection call: ${invocation.memberName}');
}

double percentile(List<double> values, double p) {
  final sorted = [...values]..sort();
  return sorted[(sorted.length * p).ceil().clamp(1, sorted.length).toInt() - 1];
}

String digest(Object value) => sha256.convert(utf8.encode(jsonEncode(value))).toString();

Map<String, Object?> canonicalRow(Map<String, Object?> row) {
  final keys = row.keys.toList()..sort();
  return {for (final key in keys) key:
    row[key] is Uint8List ? {'sqliteBlobBase64': base64Encode(row[key] as Uint8List)} : row[key]};
}

/// Independent raw database oracle. Every declared field, metadata row, stable
/// ID, currency, sequence and schema object is included; nothing is excluded.
/// Bounded query pages keep oracle materialization outside measured reads.
Future<Map<String, dynamic>> canonicalDatabase(Database db) => db.transaction((txn) async {
  final schema = (await txn.rawQuery(
    'SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name'))
      .map(canonicalRow).toList();
  final names = schema.where((row) => row['type'] == 'table')
      .map((row) => row['name'] as String).toList()..sort();
  final tables = <String, Map<String, Object>>{};
  for (final name in names) {
    final quoted = name.replaceAll('"', '""');
    final hashes = <String>[];
    var offset = 0;
    while (true) {
      final rows = await txn.rawQuery('SELECT * FROM "$quoted" LIMIT ? OFFSET ?', [2048, offset]);
      if (rows.isEmpty) break;
      hashes.addAll(rows.map((row) => digest(canonicalRow(row))));
      offset += rows.length;
    }
    hashes.sort();
    tables[name] = {'rowCount': hashes.length, 'allRowsSha256': digest(hashes)};
  }
  final schemaSha = digest(schema);
  final integrity = (await txn.rawQuery('PRAGMA integrity_check')).map((row) => row.values.single).toList();
  final foreignKeys = await txn.rawQuery('PRAGMA foreign_key_check');
  expect(integrity, ['ok']); expect(foreignKeys, isEmpty);
  return {'schemaSha256': schemaSha, 'tables': tables,
    'aggregateSha256': digest({'schemaSha256': schemaSha, 'tables': tables}),
    'integrity': integrity, 'foreignKeyErrors': foreignKeys.length,
    'excludedFields': <String>[]};
});

void main() {
  sqfliteFfiInit(); databaseFactory = databaseFactoryFfi;
  test('conditional snapshot actual native six-scenario benchmark', () async {
    final n = int.parse(Platform.environment['PERF_N'] ?? '1000');
    final pct = int.parse(Platform.environment['PERF_PCT'] ?? '5');
    final out = Platform.environment['PERF_OUTPUT'];
    final directory = await Directory.systemTemp.createTemp('nasqo-delta-benchmark-');
    await databaseFactory.setDatabasesPath(directory.path);
    final local = LocalDatabase.instance, db = await local.database;
    try {
      await fixture.seed(local, db, n, pct);
      final count = Statements(), reader = SnapshotRevisionReader();
      final counted = CountedDatabase(db, count);
      Future<Map<String, dynamic>> snapshot(Transaction txn) async {
        count.snapshots++;
        return HybridLocalSnapshotAdapter.readInTransaction(txn, local);
      }
      final endpoint = HybridReadOnlyProtocol(
        readSnapshot: () => counted.transaction((txn) async {
          await LocalWorkspaceReadiness.prepare(txn, local); return snapshot(txn);
        }),
        readSnapshotDelta: (revision) => reader.read(database: counted,
          workspaceId: fixture.ws, knownRevision: revision,
          prepare: (txn) => LocalWorkspaceReadiness.prepare(txn, local), readSnapshot: snapshot),
      );
      String? revision, cache, expected;
      final measurements = <Map<String, dynamic>>[];
      Future<void> measure(String variant, int sample) async {
        final raw = jsonEncode({'protocolVersion': '1.0.0', 'kind': 'request',
          'requestId': 'benchmark-$variant-$sample',
          'action': variant == 'baseline' ? 'getSnapshot' : 'getSnapshotDelta',
          'payload': {'workspaceId': fixture.ws, 'forceRefresh': true,
            if (variant == 'candidate' && revision != null) 'knownRevision': revision}});
        count.clear();
        final timer = Stopwatch()..start();
        final reply = await endpoint.handle(raw);
        final responseBytes = utf8.encode(reply).length;
        timer.stop();
        final ms = timer.elapsedMicroseconds / 1000;
        final row = <String, dynamic>{'variant': variant, 'sample': sample,
          'nativeHandlerAndUtf8Ms': ms, ...count.data,
          'requestBytes': utf8.encode(raw).length, 'responseBytes': responseBytes,
          'totalTransportBytes': utf8.encode(raw).length + responseBytes,
          'hostProcessRssBytes': ProcessInfo.currentRss,
          'hostProcessLifetimeHwmBytes': ProcessInfo.maxRss};
        if (sample >= 0) expect(count.writes, 0, reason: 'A measured snapshot refresh cannot write SQLite');
        // Verification/parsing is intentionally outside native handler timing.
        final response = jsonDecode(reply) as Map<String, dynamic>;
        expect(response['ok'], true);
        final data = response['data'] as Map<String, dynamic>;
        String materialized;
        if (variant == 'baseline') {
          materialized = jsonEncode(data); expected ??= materialized;
          expect(count.snapshots, 1);
        } else {
          if (data['unchanged'] == true) {
            expect(revision, data['revision']); expect(cache, isNotNull);
            expect(count.snapshots, 0); materialized = cache!;
          } else {
            expect(count.snapshots, 1);
            materialized = jsonEncode(data['snapshot']); cache = materialized;
          }
          revision = data['revision'] as String;
          row['zeroDelta'] = data['unchanged'];
        }
        expect(materialized, expected); // No fields removed or normalized.
        row['exactSnapshotSha256'] = sha256.convert(utf8.encode(materialized)).toString();
        row['exactSnapshotBytes'] = utf8.encode(materialized).length;
        final checked = jsonDecode(materialized) as Map<String, dynamic>;
        expect((checked['ledger'] as List).length, n);
        expect((checked['inventory'] as List).where((item) => item['quantityUnverified'] == true).length,
          (n ~/ 10) * pct ~/ 100);
        measurements.add(row);
        print('SNAPSHOT_REVISION_SAMPLE ${jsonEncode(row)}');
      }
      // Both variants use this exact, prepared, immutable SQLite fixture and
      // process. The first reads are recorded, not called application cold start.
      await measure('baseline', -1); await measure('candidate', -1);
      final databaseBefore = await canonicalDatabase(db);
      for (var sample = 0; sample < 5; sample++) {
        for (final variant in sample.isEven ? ['baseline', 'candidate'] : ['candidate', 'baseline']) {
          await measure(variant, sample);
        }
      }
      final baseline = measurements.where((row) => row['variant'] == 'baseline' && (row['sample'] as int) >= 0).toList();
      final candidate = measurements.where((row) => row['variant'] == 'candidate' && (row['sample'] as int) >= 0).toList();
      expect(candidate.every((row) => row['zeroDelta'] == true), true);
      expect(candidate.every((row) => (row['readStatements'] as int) < (baseline.first['readStatements'] as int)), true);
      expect(candidate.every((row) => (row['totalTransportBytes'] as int) < (baseline.first['totalTransportBytes'] as int)), true);
      await fixture.integrity(db, n, (n ~/ 10) * pct ~/ 100);
      final databaseAfter = await canonicalDatabase(db);
      expect(databaseAfter, databaseBefore,
        reason: 'All raw SQLite fields and schema must be identical after read-only measurements');
      Map<String, dynamic> summary(List<Map<String, dynamic>> rows) {
        final values = rows.map((r) => r['nativeHandlerAndUtf8Ms'] as double).toList();
        return {'sampleCount': rows.length, 'p50NativeHandlerMs': percentile(values, .5),
          'p95NativeHandlerMs': percentile(values, .95),
          'readStatementsPerSample': rows.map((r) => r['readStatements']).toList(),
          'transportBytesPerSample': rows.map((r) => r['totalTransportBytes']).toList()};
      }
      final result = {'sourceSha': Platform.environment['PERF_SOURCE_SHA'], 'records': n,
        'unverifiedPct': pct, 'environment': 'Linux Flutter test + real SQLite FFI, same process/fixture, interleaved variants',
        'scope': 'Unchanged refresh only. Cold and changed data retain full snapshot.',
        'approvedQuantitativeBudgets': null, 'budgetAcceptance': 'BLOCKED_UNDEFINED',
        'baseline': summary(baseline), 'candidate': summary(candidate), 'samples': measurements,
        'financialOracle': {'journalDebitMinor': n * 901, 'journalCreditMinor': n * 901,
          'exactFullSnapshotParity': true, 'integrity': 'ok', 'foreignKeyErrors': 0,
          'allRawTablesUnchanged': true, 'rawBefore': databaseBefore, 'rawAfter': databaseAfter},
        'coldStart': null, 'warmStart': null, 'firstUsableScreen': null,
        'accountSelectionLatency': null, 'searchLatency': null, 'frameTiming': null,
        'observedAndroidANR': null, 'physicalProfile': 'NOT_TESTED',
        'memoryLimit': 'Shared host-process RSS/HWM includes fixture and raw-oracle work; no attributable Android or WebView memory reduction claim.',
        'clientTradeoff': 'Retains validated snapshot JSON string; reparses zero deltas. JS heap/parse not included in native timing.'};
      if (out != null) { final file = File(out); await file.parent.create(recursive: true); await file.writeAsString(jsonEncode(result)); }
      print('SNAPSHOT_REVISION_RESULT ${jsonEncode(result)}');
    } finally { await db.close(); await directory.delete(recursive: true); }
  }, timeout: const Timeout(Duration(minutes: 20)));
}
