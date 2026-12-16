import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/services/accounting_engine.dart';
import 'package:nasqo_pro_erp/services/native_financial_numbers.dart';
import 'package:nasqo_pro_erp/services/legacy_operational_restore.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  test('restore uses the original Web register as evidence for historical native zero rates', () async {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
    final dir = await Directory.systemTemp.createTemp('nasqo-archived-fx-');
    await databaseFactory.setDatabasesPath(dir.path);
    final local = LocalDatabase.instance;
    final db = await local.database;
    addTearDown(() async {
      await db.close();
      await dir.delete(recursive: true);
    });
    final restore = LocalBackupRestore(local);
    final row = <String,dynamic>{
      'id':'legacy-entry','accountId':'a','accountName':'QA','kind':'voucher',
      'payment':'credit','direction':'credit','amount':400,'rawDain':400,'rawMadin':0,
      'currency':'ريال','exchangeRate':0,'postingStatus':'posted','sourceOrigin':'smartpro_sql',
      'entryNumber':1,'entryDate':'2026-12-01',
    };
    final bundle = {
      'format':'nasqo-unified-sqlite-export-v2','version':2,
      'workspace':{'companyName':'QA','defaultCurrency':'ريال'},
      'accounts':[{'id':'a','name':'QA','category':'clients','currency':'ريال','codeNumber':1}],
      'warehouses':[{'id':'w','name':'QA warehouse'}],'inventory':[],'ledger':[row],
    };
    final web = File('${dir.path}/register.json');
    Future<BackupCandidate> inspectWeb() async {
      await web.writeAsString(jsonEncode(bundle), flush: true);
      return restore.inspect(web, 'register.json');
    }

    for (final origin in ['native','unknown','legacy_sqlite','smartpro_sql']) {
      row['sourceOrigin'] = origin;
      row['exchangeRate'] = -1;
      await expectLater(inspectWeb(), throwsFormatException);
      row['exchangeRate'] = 0;
      if (origin == 'native' || origin == 'unknown') {
        await expectLater(inspectWeb(), throwsFormatException);
      } else {
        final candidate = await inspectWeb();
        expect(candidate.collections['ledger']!.single['sourceExchangeRate'], 0);
      }
    }
    final candidate = await inspectWeb();
    final original = await web.readAsBytes();
    await LegacyOperationalRestore(local).activate(candidate);
    final posted = (await db.query('ledger_entries')).single;
    expect(posted['exchangeRate'], 1);
    expect(posted['postingStatus'], 'historical_unposted');
    expect(await db.query('journal_entries'), isEmpty);
    expect(await LegacyOperationalRestore.original(db), orderedEquals(original));

    // Recreate the native export written by the earlier Android importer.
    final envelope = jsonDecode(utf8.decode(await restore.exportNative()));
    final body = jsonDecode(envelope['payload'] as String);
    final tables = body['tables'];
    tables['ledger_entries'].single['exchangeRate'] = 0;
    final archived = tables['legacy_operational_rows'].singleWhere((r) => r['collection'] == 'ledger');
    archived['row_json'] = jsonEncode(row);
    final native = File('${dir.path}/native.back');
    Future<BackupCandidate> inspectNative() async {
      final payload = jsonEncode(body);
      await native.writeAsString(jsonEncode({
        'format':LocalBackupRestore.nativeFormat,'sha256':sha256.convert(utf8.encode(payload)).toString(),'payload':payload,
      }), flush: true);
      return restore.inspect(native, 'native.back');
    }

    await restore.restoreNative(await inspectNative(),
        replacementSha: sha256.convert((await restore.replacementBackup())!).toString());
    final state = await local.loadSnapshot();
    expect(state.ledger.single.amount, 400);
    expect(state.ledger.single.exchangeRate, 1);
    expect(state.ledger.single.postingStatus, 'historical_unposted');
    expect(
      NativeReportDecimal.converted(
        state.ledger.single.amount,
        state.ledger.single.exchangeRate,
      ).toExactString(),
      '400',
    );
    expect(AccountingEngine.computeAccountSummary(state.accounts.single, state.ledger).creditTotal, 0);
    expect(await LegacyOperationalRestore.original(db), orderedEquals(original));
    final stored = await db.query('legacy_operational_rows', where:'collection = ?', whereArgs:['ledger']);
    expect(jsonDecode(stored.single['row_json'] as String)['exchangeRate'], 0);
    expect(await db.rawQuery('PRAGMA foreign_key_check'), isEmpty);
    expect((await db.rawQuery('PRAGMA integrity_check')).single.values.single, 'ok');

    // A rewritten index alone cannot turn a modern record into a historical sentinel.
    row['sourceOrigin'] = 'native';
    row['exchangeRate'] = 1;
    row['sourceExchangeRate'] = 0;
    final differentSource = utf8.encode(jsonEncode(bundle));
    tables['legacy_operational_source'].single['sha'] = sha256.convert(differentSource).toString();
    tables['legacy_operational_chunks'].single['data_base64'] = base64Encode(differentSource);
    final before = await restore.exportNative();
    await expectLater(inspectNative(), throwsFormatException);
    expect(await restore.exportNative(), orderedEquals(before));
  });
}
