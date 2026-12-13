import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:nasqo_pro_erp/hybrid/snapshot_revision_reader.dart';
import 'package:nasqo_pro_erp/hybrid/hybrid_read_only_protocol.dart';

const workspace = 'local-erp-workspace';

Map<String, dynamic> snapshot(List<Map<String, Object?>> rows) => {
  'workspaceId': workspace, 'workspace': null, 'currencies': [],
  'accountGroups': [], 'accounts': [], 'cashboxes': [], 'ledger': rows,
  'warehouses': [], 'inventory': [],
};

void main() {
  sqfliteFfiInit();
  late Directory directory;
  late Database database;
  setUp(() async {
    directory = await Directory.systemTemp.createTemp('nasqo-revision-test-');
    database = await databaseFactoryFfi.openDatabase('${directory.path}/synthetic.sqlite',
      options: OpenDatabaseOptions(singleInstance: false));
    await database.execute('CREATE TABLE financial (id TEXT PRIMARY KEY, currency TEXT, amount_minor INTEGER)');
    await database.insert('financial', {'id': 'a', 'currency': 'YER', 'amount_minor': 1234});
    await database.insert('financial', {'id': 'b', 'currency': 'USD', 'amount_minor': 567});
  });
  tearDown(() async { if (database.isOpen) await database.close(); await directory.delete(recursive: true); });

  test('unchanged live revision skips all domain reads and preserves exact financial rows', () async {
    final reader = SnapshotRevisionReader(); var domainReads = 0;
    Future<Map<String, dynamic>> read([String? revision]) => reader.read(
      database: database, workspaceId: workspace, knownRevision: revision,
      readSnapshot: (txn) async { domainReads++; return snapshot(await txn.query('financial', orderBy: 'id')); });
    final first = await read();
    expect(first['unchanged'], false);
    expect(first['snapshot']['ledger'], [
      {'id': 'a', 'currency': 'YER', 'amount_minor': 1234},
      {'id': 'b', 'currency': 'USD', 'amount_minor': 567},
    ]);
    for (var i = 0; i < 4; i++) {
      expect(await read(first['revision']), {
        'workspaceId': workspace, 'revision': first['revision'], 'unchanged': true,
      });
    }
    expect(domainReads, 1);
  });

  test('same connection insert/update/delete invalidate even without host events', () async {
    final reader = SnapshotRevisionReader();
    Future<Map<String, dynamic>> read([String? r]) => reader.read(database: database,
      workspaceId: workspace, knownRevision: r,
      readSnapshot: (txn) async => snapshot(await txn.query('financial', orderBy: 'id')));
    var before = await read();
    await database.update('financial', {'amount_minor': 2222}, where: 'id = ?', whereArgs: ['a']);
    var after = await read(before['revision']);
    expect(after['unchanged'], false); expect(after['revision'], isNot(before['revision']));
    expect(after['snapshot']['ledger'][0]['amount_minor'], 2222);
    before = after;
    await database.insert('financial', {'id': 'c', 'currency': 'YER', 'amount_minor': 1});
    after = await read(before['revision']); expect(after['snapshot']['ledger'], hasLength(3));
    before = after;
    await database.delete('financial', where: 'id = ?', whereArgs: ['b']);
    after = await read(before['revision']);
    expect(after['unchanged'], false);
    expect(after['snapshot']['ledger'], [
      {'id': 'a', 'currency': 'YER', 'amount_minor': 2222},
      {'id': 'c', 'currency': 'YER', 'amount_minor': 1},
    ]);
    expect((await database.rawQuery('PRAGMA integrity_check')).single.values.single, 'ok');
    expect(await database.rawQuery('PRAGMA foreign_key_check'), isEmpty);
  });

  test('independent connection commit invalidates through data_version', () async {
    final reader = SnapshotRevisionReader();
    Future<Map<String, dynamic>> read([String? r]) => reader.read(database: database,
      workspaceId: workspace, knownRevision: r,
      readSnapshot: (txn) async => snapshot(await txn.query('financial', orderBy: 'id')));
    final before = await read();
    final external = await databaseFactoryFfi.openDatabase(database.path,
      options: OpenDatabaseOptions(singleInstance: false));
    try { await external.update('financial', {'amount_minor': 777}, where: 'id = ?', whereArgs: ['b']); }
    finally { await external.close(); }
    final after = await read(before['revision']);
    expect(after['unchanged'], false); expect(after['revision'], isNot(before['revision']));
    expect(after['snapshot']['ledger'][1]['amount_minor'], 777);
  });

  test('rollback cannot expose attempted financial values and can only cause a safe miss', () async {
    final reader = SnapshotRevisionReader();
    Future<Map<String, dynamic>> read([String? r]) => reader.read(database: database,
      workspaceId: workspace, knownRevision: r,
      readSnapshot: (txn) async => snapshot(await txn.query('financial', orderBy: 'id')));
    final before = await read();
    await expectLater(database.transaction((txn) async {
      await txn.update('financial', {'amount_minor': 999999}); throw StateError('injected rollback');
    }), throwsStateError);
    final after = await read(before['revision']);
    expect(after['unchanged'], false);
    expect(after['snapshot'], before['snapshot']);
    expect((await read(after['revision']))['unchanged'], true);
  });

  test('reopen and a fresh reader cannot reuse a previous connection token', () async {
    final reader = SnapshotRevisionReader();
    Future<Map<String, dynamic>> read(SnapshotRevisionReader r, [String? token]) => r.read(
      database: database, workspaceId: workspace, knownRevision: token,
      readSnapshot: (txn) async => snapshot(await txn.query('financial', orderBy: 'id')));
    final before = await read(reader); final path = database.path;
    await database.close();
    database = await databaseFactoryFfi.openDatabase(path, options: OpenDatabaseOptions(singleInstance: false));
    final after = await read(reader, before['revision']);
    expect(after['unchanged'], false); expect(after['snapshot'], before['snapshot']);
    final restarted = await read(SnapshotRevisionReader(), after['revision']);
    expect(restarted['unchanged'], false); expect(restarted['snapshot'], before['snapshot']);
  });

  test('readiness writes belong to the same transaction and returned revision', () async {
    final reader = SnapshotRevisionReader(); var writes = 0;
    Future<Map<String, dynamic>> read([String? r]) => reader.read(database: database,
      workspaceId: workspace, knownRevision: r,
      prepare: (txn) async {
        if ((await txn.query('financial', where: 'id = ?', whereArgs: ['c'])).isEmpty) {
          writes++; await txn.insert('financial', {'id': 'c', 'currency': 'YER', 'amount_minor': 0});
        }
      }, readSnapshot: (txn) async => snapshot(await txn.query('financial', orderBy: 'id')));
    final first = await read(); expect(first['snapshot']['ledger'], hasLength(3));
    expect((await read(first['revision']))['unchanged'], true); expect(writes, 1);
  });

  test('read transaction blocks concurrent writes and never combines financial revisions', () async {
    final reader = SnapshotRevisionReader(); final entered = Completer<void>();
    final release = Completer<void>();
    final pending = reader.read(database: database, workspaceId: workspace, readSnapshot: (txn) async {
      final rows = await txn.query('financial', orderBy: 'id'); entered.complete(); await release.future;
      expect(await txn.query('financial', orderBy: 'id'), rows); return snapshot(rows);
    });
    await entered.future;
    final write = database.update('financial', {'amount_minor': 42}, where: 'id = ?', whereArgs: ['a']);
    release.complete(); final before = await pending; await write;
    final after = await reader.read(database: database, workspaceId: workspace,
      knownRevision: before['revision'], readSnapshot: (txn) async => snapshot(await txn.query('financial', orderBy: 'id')));
    expect(before['snapshot']['ledger'][0]['amount_minor'], 1234);
    expect(after['snapshot']['ledger'][0]['amount_minor'], 42);
  });

  test('workspace/invalid token rejection occurs before any domain query', () async {
    final reader = SnapshotRevisionReader(); var calls = 0;
    Future<Map<String, dynamic>> run(String ws, String? r) => reader.read(database: database,
      workspaceId: ws, knownRevision: r, readSnapshot: (_) async { calls++; return snapshot([]); });
    await expectLater(run('foreign', null), throwsArgumentError);
    await expectLater(run(workspace, 'bad'), throwsArgumentError);
    expect(calls, 0);
  });

  test('native optional command keeps correlation and validates before invoking its reader', () async {
    var calls = 0;
    final protocol = HybridReadOnlyProtocol(readSnapshot: () async => snapshot([]),
      readSnapshotDelta: (r) async { calls++; return {'workspaceId': workspace,
        'revision': 'a' * 64, 'unchanged': r != null, if (r == null) 'snapshot': snapshot([])}; });
    Future<Map<String, dynamic>> invoke(dynamic payload, {String action = 'getSnapshotDelta'}) async =>
      jsonDecode(await protocol.handle(jsonEncode({'protocolVersion': '1.0.0', 'kind': 'request',
        'requestId': 'revision-test-1', 'action': action, 'payload': payload}))) as Map<String, dynamic>;
    for (final p in [null, {'workspaceId': 'foreign'}, {'workspaceId': workspace, 'knownRevision': 'bad'},
      {'workspaceId': workspace, 'forceRefresh': 1}, {'workspaceId': workspace, 'sql': 'SELECT *'}]) {
      final result = await invoke(p); expect(result['ok'], false); expect(result['requestId'], 'revision-test-1');
    }
    expect(calls, 0);
    expect((await invoke({'workspaceId': workspace}))['data']['unchanged'], false);
    expect((await invoke({'workspaceId': workspace, 'knownRevision': 'a' * 64}))['data']['unchanged'], true);
    expect(calls, 2);
    expect((await invoke({'workspaceId': workspace}, action: 'getSnapshot'))['data'], snapshot([]));
  });

  test('legacy optional command rejection and native malformed delta fail closed', () async {
    final req = jsonEncode({'protocolVersion': '1.0.0', 'kind': 'request', 'requestId': 'revision-test-2',
      'action': 'getSnapshotDelta', 'payload': {'workspaceId': workspace}});
    final legacy = HybridReadOnlyProtocol(readSnapshot: () async => snapshot([]));
    expect(jsonDecode(await legacy.handle(req))['error']['code'], 'UNAUTHORIZED_ACTION');
    final bad = HybridReadOnlyProtocol(readSnapshot: () async => snapshot([]),
      readSnapshotDelta: (_) async => {'workspaceId': workspace, 'revision': 'a' * 64, 'unchanged': true});
    expect(jsonDecode(await bad.handle(req))['error']['code'], 'VALIDATION_ERROR');
  });
}
