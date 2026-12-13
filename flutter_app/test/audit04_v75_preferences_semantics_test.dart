import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'acc001_noop_preferences_test.dart' as original;

Future<void> seed(Database db, String payload) async {
  await db.update('erp_state', {
    'payloadJson': payload,
    'updatedAt': original.seededTimestamp,
  }, where: 'stateKey = ?', whereArgs: [original.preferenceKey]);
}

Future<int> changes(Database db) async =>
    (await db.rawQuery('SELECT total_changes() AS n')).single['n'] as int;

// In tests of meaningful preference changes, only the single target row
// may differ. In no-op/error cases we additionally compare the entire backup.
Future<Map<String, List<Map<String, Object?>>>> protectedRows(Database db) async {
  final names = await db.rawQuery(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
  final snapshot = <String, List<Map<String, Object?>>>{};
  for (final record in names) {
    final name = record['name'] as String;
    snapshot[name] = name == 'erp_state'
        ? await db.query(name, where: 'stateKey <> ?', whereArgs: [original.preferenceKey])
        : await db.query(name);
  }
  return snapshot;
}

void main() {
  test('V75 semantic object ordering, omitted values and native revision no-op', () async {
    await original.isolated((local, db) async {
      await seed(db, '{"extendedSettings":{"nested":{"z":null,"a":false,"n":0},"list":[0,false,null],"enabled":false},"themeMode":"light","favorites":[]}');
      final row = await original.preference(db);
      final backup = LocalBackupRestore(local);
      final bytes = await backup.exportNative();
      final protected = await protectedRows(db);
      final before = await changes(db);
      final reply = await original.send(original.protocol(local), 'reorder', {
        'themeMode':'light',
        'extendedSettings': {
          'enabled':false,
          'list':[0,false,null],
          'nested':{'n':0,'a':false,'z':null},
        },
      });
      expect(reply['ok'],isTrue);
      expect(reply['requestId'],'reorder');
      expect(await original.preference(db),row,reason:'V75_SEMANTIC_REORDER');
      expect(await changes(db),before,reason:'No-op must not advance SQLite total_changes');
      final omitted = await original.send(original.protocol(local),'omitted',{});
      expect(omitted['ok'],isTrue);
      expect(await original.preference(db),row);
      expect(await changes(db),before);
      expect(await backup.exportNative(),orderedEquals(bytes));
      expect(await protectedRows(db),protected);
      await db.close();
      final reopened = await local.database;
      expect(await original.preference(reopened),row);
      expect(await backup.exportNative(),orderedEquals(bytes));
      await original.integrity(reopened);
    });
  });

  test('V75 ordered lists, missing/null/false/zero and real changes remain distinct', () async {
    await original.isolated((local,db) async {
      await seed(db,'{"themeMode":"light","extendedSettings":{"nested":{"v":null},"flag":false,"number":0},"favorites":["a","b"]}');
      final protected=await protectedRows(db);
      final initial=await changes(db);
      final bridge=original.protocol(local);
      expect((await original.send(bridge,'reorder-list',{'favorites':['b','a']}))['ok'],true);
      expect(await changes(db),greaterThan(initial));
      var parsed=jsonDecode((await original.preference(db))['payloadJson'] as String) as Map;
      expect(parsed['favorites'],['b','a']);
      expect(parsed['extendedSettings'],{'nested':{'v':null},'flag':false,'number':0});
      expect((await original.send(bridge,'empty-list',{'favorites':[]}))['ok'],true);
      parsed=jsonDecode((await original.preference(db))['payloadJson'] as String) as Map;
      expect(parsed['favorites'],isEmpty);
      final before=await changes(db);
      expect((await original.send(bridge,'replace-nested',{'extendedSettings':{'nested':{},'flag':0,'number':false}}))['ok'],true);
      parsed=jsonDecode((await original.preference(db))['payloadJson'] as String) as Map;
      expect(parsed['extendedSettings'],{'nested':{},'flag':0,'number':false});
      expect((parsed['extendedSettings'] as Map)['flag'],isA<int>());
      expect((parsed['extendedSettings'] as Map)['number'],isA<bool>());
      expect(await changes(db),greaterThan(before));
      expect(await protectedRows(db),protected);
      await original.integrity(db);
    });
  });

  test('V75 missing row creates a durable value; invalid and obsolete rows still clean up', () async {
    await original.isolated((local,db) async {
      final protected=await protectedRows(db);
      await db.delete('erp_state',where:'stateKey = ?',whereArgs:[original.preferenceKey]);
      await local.saveUiPreferences({});
      final inserted=await original.preference(db);
      expect(jsonDecode(inserted['payloadJson'] as String),{});
      final writes=await changes(db);
      await local.saveUiPreferences({});
      expect(await original.preference(db),inserted,reason:'V75_MISSING_ROW_THEN_NOOP');
      expect(await changes(db),writes);
      for(final raw in [
        '{',
        '[]',
        'null',
        '{"themeMode":"unknown","favorites":1}',
        '{"themeMode":"dark","obsolete":1}',
        '{"themeMode":"dark","brandColor":null}',
      ]) {
        await seed(db,raw);
        final before=await changes(db);
        final reply=await original.send(original.protocol(local),'cleanup',{'themeMode':'light'});
        expect(reply['ok'],true,reason:raw);
        final repaired=await original.preference(db);
        expect(jsonDecode(repaired['payloadJson'] as String),{'themeMode':'light'},reason:raw);
        expect(repaired['updatedAt'],isNot(original.seededTimestamp),reason:raw);
        expect(await changes(db),greaterThan(before),reason:raw);
      }
      // Retain explicit-null behavior already allowed by the protocol. A
      // later omitted update uses the existing projection to clean it.
      expect((await original.send(original.protocol(local),'explicit-null',{'brandColor':null}))['ok'],true);
      expect(jsonDecode((await original.preference(db))['payloadJson'] as String),{'themeMode':'light','brandColor':null});
      expect((await original.send(original.protocol(local),'cleanup-null',{}))['ok'],true);
      expect(jsonDecode((await original.preference(db))['payloadJson'] as String),{'themeMode':'light'});
      expect(await protectedRows(db),protected);
      await original.integrity(db);
    });
  });

  test('V75 unsupported protocol input and real serialization failure are atomic', () async {
    await original.isolated((local,db) async {
      final row=await original.preference(db);
      final backup=LocalBackupRestore(local);
      final bytes=await backup.exportNative();
      final before=await changes(db);
      final bridge=original.protocol(local);
      for(final invalid in <Map<String,dynamic>>[
        {'themeMode':'invalid'},{'creditLimit':0},{'hapticsEnabled':0},
        {'homeTileLayout':[]},{'favorites':false},
      ]) {
        final response=await original.send(bridge,'rejected',invalid);
        expect(response['ok'],false);
        expect(response['error']['code'],'VALIDATION_ERROR');
        expect(await original.preference(db),row);
      }
      for(final bad in [double.nan,double.infinity,Object()]) {
        await expectLater(local.saveUiPreferences({'extendedSettings':{'bad':bad}}),
          throwsA(isA<JsonUnsupportedObjectError>()));
        expect(await original.preference(db),row);
      }
      expect(await changes(db),before);
      expect(await backup.exportNative(),orderedEquals(bytes));
      await original.integrity(db);
    });
  });

  test('V75 concurrent independent legitimate changes persist and preserve other tables', () async {
    await original.isolated((local,db) async {
      final protected=await protectedRows(db);
      final before=await changes(db);
      final bridge=original.protocol(local);
      final replies=await Future.wait([
        original.send(bridge,'theme',{'themeMode':'dark'}),
        original.send(bridge,'haptics',{'hapticsEnabled':false}),
        original.send(bridge,'favorites',{'favorites':['first','second']}),
      ]);
      expect(replies.map((r)=>r['requestId']),['theme','haptics','favorites']);
      expect(replies.every((r)=>r['ok']==true),true);
      final row=await original.preference(db);
      expect(jsonDecode(row['payloadJson'] as String),{
        ...original.initialPreferences,
        'themeMode':'dark','hapticsEnabled':false,'favorites':['first','second'],
      });
      expect(await changes(db),greaterThan(before));
      expect(await protectedRows(db),protected);
      final bytes=await LocalBackupRestore(local).exportNative();
      await db.close();
      final reopened=await local.database;
      expect(await original.preference(reopened),row);
      expect(await protectedRows(reopened),protected);
      expect(await LocalBackupRestore(local).exportNative(),orderedEquals(bytes));
      await original.integrity(reopened);
    });
  });
}
