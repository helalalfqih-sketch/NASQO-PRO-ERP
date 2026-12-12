import 'dart:convert';
import 'dart:io';
import 'package:nasqo_pro_erp/services/local_invoice_roles.dart';

import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/models/erp_models.dart';
import 'package:nasqo_pro_erp/services/business_date.dart';
import 'package:nasqo_pro_erp/services/legacy_operational_restore.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_document_commands.dart';
import 'package:nasqo_pro_erp/services/local_workspace_settings.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

const profile = {
  'version': 1, 'completedAt': '2026-01-01T01:00:00Z', 'businessType': 'retail',
  'language': 'ar', 'timezone': 'America/New_York', 'fiscalYearStartMonth': 1,
  'branch': {'id': 'main', 'name': 'Main'}, 'adminName': 'QA',
  'valuationMethod': 'weighted-average', 'defaultUnit': 'unit',
  'salesPayment': 'cash', 'purchasePayment': 'credit', 'taxRateBps': 0,
  'backupReminderOnExit': true, 'notificationsEnabled': true,
};

Future<Map<String, dynamic>> snapshot(Database db) async => {
  for (final table in LocalBackupRestore.tables)
    table: await db.query(table),
};

void main() {
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;
  final local = LocalDatabase.instance;
  late Directory dir;
  late Database db;

  setUp(() async {
    dir = await Directory.systemTemp.createTemp('nasqo-server-fisc-');
    await databaseFactory.setDatabasesPath(dir.path);
    db = await local.database;
  });
  tearDown(() async {
    if (db.isOpen) await db.close();
    await dir.delete(recursive: true);
  });

  test('FISC-001: closed voucher cannot provision roles, existing bindings permit read-only replay', () async {
    await db.insert('erp_state', {
      'stateKey': LocalWorkspaceSettings.stateKey,
      'payloadJson': jsonEncode({'closedUntilDate':'2024-02-29'}),
      'updatedAt':'2024-03-01T00:00:00Z',
    }, conflictAlgorithm: ConflictAlgorithm.replace);
    final resolver = LocalInvoiceRoles(local);
    final closed = <String,dynamic>{
      'kind':'voucher', 'payment':'balance', 'currency':'ريال',
      'entryDate':'2024-02-29', 'accountId':'party',
    };
    final before = await snapshot(db);
    await expectLater(resolver.resolve(closed), throwsA(isA<StateError>().having(
        (e) => e.message, 'period', contains('مغلقة'))));
    expect(await snapshot(db), before);
    final open = await resolver.resolve({...closed, 'entryDate':'2024-03-01'});
    expect(open['counterpartAccountId'], isNotEmpty);
    final prepared = await snapshot(db);
    expect((await resolver.resolve(closed))['counterpartAccountId'], open['counterpartAccountId']);
    expect(await snapshot(db), prepared);
  });

  test('FISC-001: unchanged Web manifest rejects altered calendar projections before activation', () async {
    final backup = LocalBackupRestore(local);
    final file = File('${dir.path}/projected.json');
    const lock = '2024-02-29';
    final row = {'id': 'w', 'closed_until_date': lock, 'business_profile_json': jsonEncode(profile)};
    Map<String, dynamic> snapshotFor(Map<String, dynamic> workspace) {
      final manifest = {
        'format': 'nasqo-workspace-tables-v1', 'schemaVersion': 6,
        'tables': {'workspaces': [workspace]},
      };
      return {...manifest, 'sha256': sha256.convert(utf8.encode(jsonEncode(manifest))).toString()};
    }
    final fixed = snapshotFor(row);
    Future<BackupCandidate> inspect(Map<String, dynamic> projection, {Map<String, dynamic>? source}) async {
      await file.writeAsString(jsonEncode({
        'format': 'nasqo-unified-sqlite-export-v2', 'version': 2,
        'workspace': {'id': 'w', 'companyName': 'QA', 'defaultCurrency': 'ريال', ...projection},
        'sqliteSnapshot': source ?? fixed,
        'accounts': [{'id': 'a', 'name': 'Client', 'category': 'clients', 'currency': 'ريال'}],
        'warehouses': [{'id': 'wh', 'name': 'Main'}], 'inventory': [], 'ledger': [],
      }));
      return backup.inspect(file, 'projected.json');
    }
    const projected = {'closedUntilDate': lock, 'businessProfile': profile};
    final before = await snapshot(db);
    for (final bad in <Map<String, dynamic>>[
      {'businessProfile': profile},
      {...projected, 'closedUntilDate': null},
      {...projected, 'closedUntilDate': '2024-02-28'},
      {'closedUntilDate': lock},
      {...projected, 'businessProfile': {...profile, 'timezone': 'UTC'}},
      {...projected, 'businessProfile': {...profile, 'fiscalYearStartMonth': 2}},
    ]) {
      await expectLater(inspect(bad), throwsFormatException);
    }
    final unconfigured = snapshotFor({'id': 'w', 'closed_until_date': null, 'business_profile_json': null});
    await inspect({}, source: unconfigured);
    await expectLater(inspect({'businessProfile': profile}, source: unconfigured), throwsFormatException);
    await expectLater(inspect({'closedUntilDate': lock}, source: unconfigured), throwsFormatException);
    await inspect(projected, source: snapshotFor({'id': 'w'}));
    expect(await snapshot(db), before);
    final verified = await inspect(projected);
    await LegacyOperationalRestore(local).activate(verified);
    final settings = await LocalWorkspaceSettings.read(db);
    expect(settings['closedUntilDate'], lock);
    expect(settings['businessProfile'], profile);
    await expectLater(LocalWorkspaceSettings.assertDateNotClosed(db, lock), throwsStateError);
  });

  test('FISC-001: Web SQLite lock and configured calendar survive real reopen; corrupt replacements preserve all rows', () async {
    final source = File('${dir.path}/web.sqlite');
    final web = await databaseFactoryFfi.openDatabase(source.path);
    await web.execute('CREATE TABLE workspaces(id TEXT PRIMARY KEY,company_name TEXT,default_currency TEXT,closed_until_date TEXT,business_profile_json TEXT,reference_defaults_json TEXT,opaque TEXT)');
    await web.execute('CREATE TABLE accounts(id TEXT PRIMARY KEY,workspace_id TEXT,name TEXT,category TEXT,currency TEXT,opening_balance REAL,credit_limit REAL)');
    await web.execute('CREATE TABLE warehouses(id TEXT PRIMARY KEY,workspace_id TEXT,name TEXT)');
    for (final name in ['inventory_items', 'ledger_entries']) {
      await web.execute('CREATE TABLE $name(id TEXT PRIMARY KEY,workspace_id TEXT)');
    }
    await web.insert('workspaces', {
      'id':'w','company_name':'QA','default_currency':'ريال','closed_until_date':'2024-02-29',
      'business_profile_json':jsonEncode(profile),'opaque':'preserved-in-original',
    });
    await web.insert('accounts', {'id':'a','workspace_id':'w','name':'Client','category':'clients','currency':'ريال','opening_balance':5,'credit_limit':0});
    await web.insert('accounts', {'id':'b','workspace_id':'w','name':'Shop','category':'shop','currency':'ريال','opening_balance':0,'credit_limit':0});
    await web.insert('warehouses', {'id':'wh','workspace_id':'w','name':'Main'});
    await web.close();
    final backup = LocalBackupRestore(local);
    final service = LegacyOperationalRestore(local);
    final original = await source.readAsBytes();
    final candidate = await backup.inspect(source, 'web.sqlite');
    expect(candidate.meta['workspace']['closedUntilDate'], '2024-02-29');
    await service.activate(candidate, prepareForUse: true);
    await db.close();
    db = await local.database;
    final settings = await LocalWorkspaceSettings.read(db);
    expect(settings['closedUntilDate'], '2024-02-29');
    expect(settings['businessProfile'], profile);
    expect(businessDate(instant: DateTime.utc(2024,3,1,1), timeZone: businessTimeZone(settings)), '2024-02-29');
    expect(await LegacyOperationalRestore.original(db), orderedEquals(original));
    final before = await snapshot(db);
    await expectLater(LocalWorkspaceSettings.assertDateNotClosed(db, '2024-02-29'), throwsStateError);
    await LocalWorkspaceSettings.assertDateNotClosed(db, '2024-03-01');
    await expectLater(
      LocalDocumentCommands(local).post('local-erp-workspace', 'op-after-restart', {
        'accountId':'a','counterpartAccountId':'b','kind':'voucher',
        'direction':'credit','payment':'balance','currency':'ريال',
        'amount':100,'entryNumber':91,'entryDate':'2024-02-29',
      }),
      throwsA(isA<StateError>().having((e) => e.message, 'message', contains('فترة مالية مغلقة'))),
    );
    expect(await snapshot(db), before);
    final exported = await backup.replacementBackup();
    final lease = sha256.convert(exported!).toString();
    for (final invalid in [
      {'closed_until_date':'2024-02-30'},
      {'business_profile_json':'{'},
      {'business_profile_json':jsonEncode({...profile,'timezone':'Invalid/Zone'})},
    ]) {
      final handle = await databaseFactoryFfi.openDatabase(source.path);
      await handle.update('workspaces', {
        'closed_until_date':'2024-02-29','business_profile_json':jsonEncode(profile),...invalid,
      });
      await handle.close();
      await expectLater(backup.inspect(source, 'web.sqlite'), throwsA(anyOf(isA<ArgumentError>(),isA<FormatException>())));
      expect(await snapshot(db), before);
    }
    // Shape decodes, but the imported warehouse does not exist. Fail inside
    // the transaction after replacement has started and prove full rollback.
    final handle = await databaseFactoryFfi.openDatabase(source.path);
    await handle.update('workspaces', {
      'business_profile_json':jsonEncode(profile),
      'reference_defaults_json':jsonEncode({
        'warehouseId':'missing','accountId':'','systemCashboxes':{},
        'accountCashboxes':{},'groupCashboxes':{},
      }),
    });
    await handle.close();
    final broken = await backup.inspect(source, 'web.sqlite');
    await expectLater(service.activate(broken, replacementSha: lease), throwsArgumentError);
    await db.close();
    db = await local.database;
    expect(await snapshot(db), before);
    expect(await db.rawQuery('PRAGMA foreign_key_check'), isEmpty);
  });

  test('FISC-001: legacy snapshot replacement cannot erase closed or unsafe workspace rows', () async {
    Future<void> replace({bool initial = false}) => local.saveSnapshot(
      accounts: initial ? [const AccountRecord(id:'kept',name:'QA',category:AccountCategory.clients)] : [],
      warehouses: [], ledger: [], inventory: [], companyName: initial ? 'QA' : 'Replacement',
      isDarkMode: false, nextEntryNumber: 1,
    );
    await replace(initial: true);
    for (final raw in ['{"closedUntilDate":"2026-12-31"}','{"closedUntilDate":"2026-02-30"}','{']) {
      await db.insert('erp_state', {
        'stateKey':LocalWorkspaceSettings.stateKey,'payloadJson':raw,'updatedAt':'2026-12-01T00:00:00Z',
      }, conflictAlgorithm: ConflictAlgorithm.replace);
      final before = await snapshot(db);
      await expectLater(replace(), throwsStateError);
      await expectLater(local.clearAll(), throwsStateError);
      expect(await snapshot(db), before);
    }
    await db.close();
    db = await local.database;
    expect((await db.query('accounts')).single['id'], 'kept');
  });
}
