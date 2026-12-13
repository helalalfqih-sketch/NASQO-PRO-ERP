import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/services/document_numbering.dart';
import 'package:nasqo_pro_erp/services/legacy_operational_restore.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  test('scoped retired Web ledger numbers survive JSON, SQLite and native backup, oversized safety export fails', () async {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
    final dir = await Directory.systemTemp.createTemp('portable-numbering-');
    await databaseFactory.setDatabasesPath(dir.path);
    final local = LocalDatabase.instance;
    final db = await local.database;
    final backups = LocalBackupRestore(local);
    const ledger = {'workspace_id':'w', 'book':'ledger', 'number':8008};
    final source = File('${dir.path}/web.json');
    Future<BackupCandidate> web(List<dynamic> issued, {bool broken = false}) async {
      final manifest = {
        'format':'nasqo-workspace-tables-v1', 'schemaVersion':6,
        'tables':{'workspaces':[{'id':'w'}]}, 'issuedNumbers':issued,
      };
      final checksum = sha256.convert(utf8.encode(jsonEncode(manifest))).toString();
      await source.writeAsString(jsonEncode({
        'format':'nasqo-unified-sqlite-export-v2','version':2,
        'workspace':{'id':'w','companyName':'QA','defaultCurrency':'ريال'},
        'sqliteSnapshot':{...manifest,'sha256':broken?'bad':checksum},
        'accounts':[{'id':'a','name':'A','category':'clients','currency':'ريال'}],
        'warehouses':[{'id':'wh','name':'Store'}], 'ledger':[], 'inventory':[],
      }));
      return backups.inspect(source,'web.json');
    }
    try {
      for (final bad in [
        [ledger,ledger],
        [{...ledger,'number':0}],
        [{...ledger,'number':2147483648}],
        [{...ledger,'number':'8008'}],
        [{...ledger,'workspace_id':'foreign'}],
        [{...ledger,'book':'other'}],
        [{...ledger,'extra':'bad'}],
      ]) {
        await expectLater(web(bad), throwsFormatException);
      }
      await expectLater(web([ledger],broken:true), throwsFormatException);
      expect(await db.query('accounts'),isEmpty);
      final candidate = await web([ledger,{...ledger,'book':'journal','number':9999}]);
      expect(candidate.issuedLedgerNumbers,[8008]);
      await LegacyOperationalRestore(local).activate(candidate);
      await expectLater(db.transaction((t)=>DocumentNumbering.allocate(t,8008)),throwsStateError);
      expect(await db.transaction((t)=>DocumentNumbering.allocate(t,null)),8009);
      final file = await File('${dir.path}/native.back').writeAsBytes(await backups.exportNative());
      final native = await backups.inspect(file,'native.back');
      expect(native.nativeTables!['erp_state']!.any((r)=>r['stateKey']=='issued-ledger:0000008008'),isTrue);

      final sqlFile = File('${dir.path}/web.sqlite');
      final sql = await databaseFactoryFfi.openDatabase(sqlFile.path);
      try {
        await sql.execute('CREATE TABLE workspaces(id TEXT,company_name TEXT)');
        await sql.execute("INSERT INTO workspaces VALUES('w','QA')");
        for(final table in ['accounts','warehouses','inventory_items','ledger_entries']) {
          await sql.execute('CREATE TABLE $table(workspace_id TEXT)');
        }
        await sql.execute('CREATE TABLE issued_document_numbers(workspace_id TEXT,book TEXT,number INTEGER)');
        await sql.execute("INSERT INTO issued_document_numbers VALUES('w','ledger',8500)");
      } finally {
        await sql.close();
      }
      expect((await backups.inspect(sqlFile,'web.sqlite')).issuedLedgerNumbers,[8500]);

      await db.execute('''WITH RECURSIVE n(i) AS (
        VALUES(1) UNION ALL SELECT i + 1 FROM n WHERE i < 100001
      ) INSERT INTO erp_state(stateKey,payloadJson,updatedAt)
      SELECT 'synthetic:' || i, '{}','2026-01-01' FROM n''');
      final count = (await db.rawQuery('SELECT COUNT(*) AS n FROM erp_state')).single['n'];
      await expectLater(backups.exportNative(),throwsStateError);
      await expectLater(backups.replacementBackup(),throwsStateError);
      expect((await db.rawQuery('SELECT COUNT(*) AS n FROM erp_state')).single['n'],count);
    } finally {
      await db.close();
      await dir.delete(recursive:true);
    }
  });
}
