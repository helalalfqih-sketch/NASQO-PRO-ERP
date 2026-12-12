import 'dart:convert';
import 'dart:io';
import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sqflite/sqflite.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:nasqo_pro_erp/services/native_financial_numbers.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_account_commands.dart';
import 'package:nasqo_pro_erp/services/local_master_catalog.dart';
import 'package:nasqo_pro_erp/hybrid/hybrid_read_only_protocol.dart';

const targetSource = '7bbc553463d089e9a20841448ead077b9b8c2f5a';
const workspace = 'local-erp-workspace';
final observations = <String, dynamic>{
  'source': targetSource,
  'platform': 'FLUTTER_NATIVE_SQLITE_FFI',
  'cases': <Map<String, dynamic>>[],
  'historic': <String, dynamic>{},
  'bridge': <String, dynamic>{},
};

NativeReportDecimal parseDecimal(String text) =>
    NativeReportDecimal.fromNumber(NativeFinancialNumbers.parse(text, historical:true));

BigInt actualMinor(Map<String, dynamic> vector) {
  final inputs = (vector['inputs'] as List).cast<String>();
  final operation = vector['operation'] as String;
  switch(operation) {
    case 'round':
      return parseDecimal(inputs[0]).roundHalfUpMinorBigInt();
    case 'add':
      return (parseDecimal(inputs[0]) + parseDecimal(inputs[1])).roundHalfUpMinorBigInt();
    case 'subtract':
      return (parseDecimal(inputs[0]) - parseDecimal(inputs[1])).roundHalfUpMinorBigInt();
    case 'sum':
      var value = NativeReportDecimal.zero;
      for (final input in inputs) {
        value = value + parseDecimal(input);
      }
      return value.roundHalfUpMinorBigInt();
    case 'multiply':
      return (parseDecimal(inputs[0]) * parseDecimal(inputs[1])).roundHalfUpMinorBigInt();
    case 'fx':
      return NativeReportDecimal.converted(
        NativeFinancialNumbers.parse(inputs[0], historical:true),
        NativeFinancialNumbers.parse(inputs[1], historical:true),
      ).roundHalfUpMinorBigInt();
    case 'divide':
      return parseDecimal(inputs[0]).roundHalfUpMinorBigInt(divideBy:parseDecimal(inputs[1]));
    default:
      throw StateError('Undocumented native operation: $operation');
  }
}

void main() {
  final vectorFile = File('../qa/acc002/exact-vectors.json');
  final vectors = jsonDecode(vectorFile.readAsStringSync()) as Map<String,dynamic>;
  Directory? temp;

  tearDownAll(() async {
    final path = Platform.environment['NASQO_ACC002_NATIVE_RESULT'];
    if (path != null && path.isNotEmpty) {
      final file = File(path);
      file.parent.createSync(recursive: true);
      file.writeAsStringSync(const JsonEncoder.withIndent('  ').convert(observations));
    }
    if (temp != null && temp!.existsSync()) {
      await temp!.delete(recursive: true);
    }
  });

  test('ACC-002 native: independent shared exact-decimal and currency vectors', () {
    expect(vectors['currency_scale'],2);
    for (final raw in (vectors['vectors'] as List)) {
      final vector = Map<String,dynamic>.from(raw as Map);
      final expected = BigInt.parse(vector['expected_minor'] as String);
      final actual = actualMinor(vector);
      (observations['cases'] as List<Map<String,dynamic>>).add({
        'id':vector['id'], 'expected_minor':expected.toString(), 'actual_minor':actual.toString()
      });
      expect(actual,expected,reason:vector['id'] as String);
    }
    for(final raw in (vectors['history'] as List)) {
      final row = Map<String,dynamic>.from(raw as Map);
      final exact = parseDecimal(row['raw'] as String).toExactString();
      expect(exact,row['expected_exact'],reason:row['id']);
    }
    expect(() => NativeFinancialNumbers.decodeJson('{"amount":90071992547409.91}'),throwsFormatException);
    expect(() => NativeFinancialNumbers.parse('1,23'),throwsFormatException);
    // Native operational amount ceiling differs from server max-safe-minor.
    expect(() => NativeFinancialNumbers.minorUnits(10000000001),throwsArgumentError);
  });

  test('ACC-002 native: real local SQLite history, backup/restore and raw bridge rejection', () async {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
    temp = await Directory.systemTemp.createTemp('nasqo-acc002-cross-');
    await databaseFactory.setDatabasesPath(temp!.path);
    final local = LocalDatabase.instance;
    final Database db = await local.database;
    final backup = LocalBackupRestore(local);
    final accounts = LocalAccountCommands(local);
    final catalog = LocalMasterCatalog(local);
    const original = 'acc002-synthetic-original';
    try {
      await accounts.save(workspace,original,{
        'name':'ACC002 synthetic history','category':'clients','currency':'ريال',
        'openingBalance':0,'creditLimit':0.123456789
      });
      await catalog.saveCurrency(workspace,'acc002-synthetic-fx',{
        'name':'Synthetic FX','symbol':'TEST','nameSecondary':'',
        'ratePrimary':0.00001,'rateSecondary':0.00002
      });
      final before = await backup.exportNative();
      final file = await File(temp!.path+'/synthetic-history.back').writeAsBytes(before);
      final candidate = await backup.inspect(file,'synthetic-history.back');
      await backup.restoreNative(candidate,replacementSha:sha256.convert(before).toString());
      final accountRows = await db.query('accounts',where:'name = ?',whereArgs:['ACC002 synthetic history']);
      expect(accountRows.length,1);
      final currencyRows = await LocalMasterCatalog.read(db,'currencies');
      final rateRow = currencyRows.singleWhere((x)=>x['name']=='Synthetic FX');
      expect(accountRows.single['creditLimit'],0.123456789);
      expect(rateRow['ratePrimary'],0.00001);
      expect(rateRow['rateSecondary'],0.00002);
      expect(await backup.exportNative(),orderedEquals(before));

      var writes = 0;
      final endpoint = HybridReadOnlyProtocol(
        readSnapshot: () async=><String,dynamic>{},
        createAccount: (key,payload) async {
          writes++;
          return {'id':await accounts.save(workspace,key,payload)};
        }
      );
      final valid = jsonEncode({
        'protocolVersion':'1.0.0','kind':'request','requestId':'acc002-bad-decimal',
        'action':'saveAccount','idempotencyKey':'acc002-bad-decimal',
        'payload':{'workspaceId':workspace,'payload':{
          'name':'Must not persist','category':'clients','currency':'ريال',
          'openingBalance':0,'creditLimit':12.5
        }}
      });
      final corrupt = valid.replaceFirst('"creditLimit":12.5','"creditLimit":12.5000000000000001');
      expect(corrupt,isNot(valid));
      final response = jsonDecode(await endpoint.handle(corrupt)) as Map<String,dynamic>;
      expect(response['ok'],false);
      expect(writes,0);
      expect(await backup.exportNative(),orderedEquals(before));
      expect((await db.rawQuery('PRAGMA integrity_check')).single.values.single,'ok');
      expect(await db.rawQuery('PRAGMA foreign_key_check'),isEmpty);

      observations['historic'] = {
        'expected_exact':{'credit_limit':'0.123456789','rate_primary':'0.00001','rate_secondary':'0.00002'},
        'actual_exact':{
          'credit_limit':(accountRows.single['creditLimit'] as num).toString(),
          'rate_primary':(rateRow['ratePrimary'] as num).toString(),
          'rate_secondary':(rateRow['rateSecondary'] as num).toString()
        },
        'before_backup_sha256':sha256.convert(before).toString(),
        'after_backup_sha256':sha256.convert(await backup.exportNative()).toString(),
        'preserved_after_restore':true,
        'sqlite_integrity':'ok',
        'fixture':'synthetic'
      };
      observations['bridge'] = {
        'handler':'HybridReadOnlyProtocol.handle',
        'actual_sqlite_callback_writes':writes,'invalid_raw_token_rejected':response['ok']==false,
        'before_and_after_backup_identical':true,
        'execution':'native FFI dispatch, not installed Android WebView'
      };
    } finally {
      await db.close();
    }
  });
}
