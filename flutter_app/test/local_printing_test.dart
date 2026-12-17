import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:nasqo_pro_erp/services/local_account_commands.dart';
import 'package:nasqo_pro_erp/services/local_document_commands.dart';
import 'package:nasqo_pro_erp/services/local_printing.dart';
import 'package:nasqo_pro_erp/services/local_document_output.dart';

void main() {
  test('Printing pads amounts without rounding away historical values', () {
    expect(LocalPrinting.figure(320.0),'320.00');
    expect(LocalPrinting.figure(0.00001),'0.00001');
    expect(LocalPrinting.figure(1,decimals:3),'1.000');
    expect(LocalPrinting.currency('usd'),'دولار');
    expect(LocalPrinting.currency('Custom'),'Custom');
  });

  test('An in-flight report cannot cross an accounting workspace replacement', () async {
    int? generation = 0;
    final dir = await Directory.systemTemp.createTemp('nasqo-print-report-');
    final service = LocalDocumentOutput(cachePath:() async => dir.path,
      printGeneration:()=>generation, destination:(_,__,___,____) async => fail('stale report printed'));
    const w='local-erp-workspace';
    final bytes = utf8.encode('%PDF-1.4');
    Future<Map<String,dynamic>> start() => service.handle('beginDocumentExport',{
      'workspaceId':w,'fileName':'report.PDF','mimeType':'application/pdf','mode':'print','sizeBytes':bytes.length,
    });
    try {
      final id = (await start())['exportId'];
      await service.handle('appendDocumentExport',{'workspaceId':w,'exportId':id,'base64':base64Encode(bytes),'offset':0});
      generation=1;
      await expectLater(service.handle('finishDocumentExport',{'workspaceId':w,'exportId':id}),throwsStateError);
      generation=null;
      await expectLater(start(),throwsStateError);
    } finally {
      await service.dispose();
      await dir.delete(recursive:true);
    }
  });

  test('Printer cannot post, forge values, replay a commit or change protected rows', () async {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
    final dir = await Directory.systemTemp.createTemp('nasqo-print-');
    await databaseFactory.setDatabasesPath(dir.path);
    final local = LocalDatabase.instance;
    final db = await local.database;
    const w = 'local-erp-workspace';
    Future<String> records() async => jsonEncode({
      for (final table in ['accounts','ledger_entries','invoice_lines','journal_entries',
          'journal_lines','inventory_items','stock_posting_lines','stock_posting_documents',
          'erp_state','bridge_idempotency_keys','sync_outbox'])
        table: await db.query(table),
    });
    try {
      final accounts = LocalAccountCommands(local);
      Future<String> account(String name, String category) => accounts.save(w, name, {
        'name':name, 'category':category, 'currency':'ريال',
        'isCashAccount':false, 'openingBalance':0, 'creditLimit':1000,
      });
      final customer = await account('Client','clients');
      final revenue = await account('Revenue','sales');
      final start = DateTime.now().toUtc();
      await LocalDocumentCommands(local).post(w,'post-op',{
        'id':'qa-sale','kind':'invoice','payment':'credit','direction':'debit',
        'entryDate':'2026-11-24','entryNumber':1001,'currency':'ريال',
        'accountId':customer,'counterpartAccountId':revenue,'typeLabel':'فاتورة',
        'invoiceContent':'free','amount':100.01,
        'lines':[{'itemName':'خدمة تجريبية','quantity':1,'price':100.01,'total':100.01}],
      });
      final before = await records();
      final requests = <String>[];
      final printing = LocalPrinting(local,request:(action,data) async {
        requests.add(action);
        if (action == 'wanted') return {'wanted':true};
        if (action == 'enqueue') {
          final doc = data['document'];
          expect(doc['id'],'qa-sale');
          expect(doc['kind'],'sale');
          expect(doc['total'],'100.01');
          expect(doc['currency'],'ريال');
          expect(doc['lines'].single['price'],'100.01');
          expect(doc['lines'].single['name'],'خدمة تجريبية');
        }
        return {};
      });
      await printing.afterCommit(w,'post-op','qa-sale',start,0);
      await printing.afterCommit(w,'post-op','qa-sale',DateTime.now().toUtc().add(const Duration(seconds:1)),0);
      await printing.afterCommit(w,'other','qa-sale',start,0);
      await printing.handle('document',{'id':'qa-sale'});
      expect(requests,['wanted','enqueue','enqueue']);
      for(final command in ['enqueue','wanted','prepareReplacement','finishReplacement','raw','send']) {
        await expectLater(printing.handle(command,{}),throwsA(isA<PrintFailure>()));
      }
      await expectLater(printing.handle('document',{'id':'qa-sale','total':0}),throwsA(isA<PrintFailure>()));
      await expectLater(printing.handle('document',{'id':'missing'}),throwsA(isA<PrintFailure>()));
      await expectLater(printing.replace(() async => throw StateError('test')),throwsStateError);
      await printing.afterCommit(w,'post-op','qa-sale',start,0);
      expect(requests,['wanted','enqueue','enqueue','prepareReplacement','finishReplacement']);
      expect(await records(),before);
      expect(await db.rawQuery('PRAGMA foreign_key_check'),isEmpty);
      expect((await db.rawQuery('PRAGMA integrity_check')).single.values.single,'ok');
    } finally {
      await db.close();
      await dir.delete(recursive:true);
    }
  });
}
