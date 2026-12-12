import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/services/local_account_commands.dart';
import 'package:nasqo_pro_erp/services/local_backup_restore.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_document_commands.dart';
import 'package:nasqo_pro_erp/services/local_document_lifecycle.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  test('DOC-001 local concurrent posts, retries, rejection, restart and restore', () async {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
    final dir = await Directory.systemTemp.createTemp('nasqo_doc_synthetic_');
    await databaseFactory.setDatabasesPath(dir.path);
    final local = LocalDatabase.instance;
    final db = await local.database;
    const workspace = 'local-erp-workspace';
    final accounts = LocalAccountCommands(local);
    final docs = LocalDocumentCommands(local);
    final backup = LocalBackupRestore(local);
    Map<String, dynamic> request(String id) => {
      'id': id, 'accountId': 'account_party', 'counterpartAccountId': 'account_other',
      'kind': 'simple-entry', 'payment': 'balance', 'direction': 'debit',
      'currency': 'ريال', 'amount': 10, 'entryDate': '2026-12-01',
    };
    Future<String> post(String id) => docs.post(workspace, 'op-$id', request(id));
    try {
      for (final id in ['party', 'other']) {
        await accounts.save(workspace, id, {
          'id': id, 'name': id, 'category': 'clients', 'currency': 'ريال',
        });
      }
      final drafts = LocalDocumentLifecycle(local);
      final quote = <String, dynamic>{
        'id': 'quote', 'kind': 'quote', 'invoiceContent': 'free', 'payment': 'credit',
        'direction': 'debit', 'accountId': 'account_party', 'currency': 'ريال',
        'amount': 10, 'entryDate': '2026-12-01', 'entryNumber': 999,
        'lines': [{'itemName':'item','unit':'piece','quantity':1,'price':10,'total':10}],
      };
      await drafts.saveDraft(workspace, 'draft-create', quote);
      // Simulate historical records whose only evidence is the ledger row.
      expect(await db.delete('erp_state', where: 'stateKey = ?',
          whereArgs: ['issued-ledger:0000000999']), 1);
      await drafts.saveDraft(workspace, 'draft-edit', {...quote, 'entryNumber': 998}, editingId: 'quote');
      expect(await db.delete('erp_state', where: 'stateKey = ?',
          whereArgs: ['issued-ledger:0000000998']), 1);
      await drafts.trash(workspace, 'draft-trash', 'quote', deleted: true);
      await drafts.trash(workspace, 'draft-delete', 'quote', permanent: true);
      expect(await db.query('ledger_entries'), isEmpty);
      final empty = await backup.exportNative();
      final snapshot = await File('${dir.path}/empty.back').writeAsBytes(empty);
      final candidateEmpty = await backup.inspect(snapshot, 'empty.back');
      final replacement = await backup.replacementBackup();
      await backup.restoreNative(candidateEmpty, replacementSha: sha256.convert(replacement!).toString());
      await expectLater(docs.post(workspace, 'reuse', {...request('reuse'), 'entryNumber': 999}),
          throwsStateError);
      await expectLater(docs.post(workspace, 'reuse-deleted', {...request('reuse-deleted'), 'entryNumber': 998}),
          throwsStateError);
      await Future.wait([for (var i = 0; i < 20; i++) post('doc-${i % 12}')]);
      final rows = await db.query('ledger_entries', orderBy: 'entryNumber');
      expect(rows.map((r) => r['entryNumber']), List.generate(12, (i) => i + 1001));
      expect(await db.query('journal_entries'), hasLength(12));
      for (final row in rows) {
        final outbox = await db.query('sync_outbox', where: 'operation_id = ?',
            whereArgs: ['op-${row['id']}']);
        expect(jsonDecode(outbox.single['payload_json'] as String)['entryNumber'], row['entryNumber']);
      }
      await expectLater(docs.post(workspace, 'manual', {...request('manual'), 'entryNumber': 1001}),
          throwsStateError);
      await expectLater(db.update('ledger_entries', {'entryNumber': 1001},
          where: 'entryNumber = 1002'), throwsA(isA<DatabaseException>()));
      await db.execute("CREATE TRIGGER fail_doc AFTER INSERT ON ledger_entries BEGIN SELECT RAISE(ABORT,'rollback'); END");
      await expectLater(post('failed'), throwsA(isA<DatabaseException>()));
      await db.execute('DROP TRIGGER fail_doc');
      await post('failed');
      final reader = await databaseFactoryFfi.openDatabase(db.path,
          options: OpenDatabaseOptions(readOnly: true, singleInstance: false));
      try {
        expect((await reader.query('ledger_entries', where: 'id = ?', whereArgs: ['failed']))
            .single['entryNumber'], 1013);
      } finally {
        await reader.close();
      }
      final exported = await backup.exportNative();
      final file = await File('${dir.path}/synthetic.back').writeAsBytes(exported);
      final candidate = await backup.inspect(file, 'synthetic.back');
      final lease = await backup.replacementBackup();
      await backup.restoreNative(candidate, replacementSha: sha256.convert(lease!).toString());
      await post('failed');
      expect(await backup.exportNative(), orderedEquals(exported));
      await post('next');
      expect((await db.query('ledger_entries', where: 'id = ?', whereArgs: ['next']))
          .single['entryNumber'], 1014);
      expect(await db.rawQuery('PRAGMA foreign_key_check'), isEmpty);
    } finally {
      await db.close();
      await dir.delete(recursive: true);
    }
  });
}
