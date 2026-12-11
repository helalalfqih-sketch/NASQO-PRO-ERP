import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:nasqo_pro_erp/models/erp_models.dart';
import 'package:nasqo_pro_erp/services/accounting_engine.dart';
import 'package:nasqo_pro_erp/services/journal_posting.dart';
import 'package:nasqo_pro_erp/services/local_database.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  test('Native finance report does not silently sum two nominal currencies', () async {
    sqfliteFfiInit();
    databaseFactory=databaseFactoryFfi;
    final dir=await Directory.systemTemp.createTemp('pr15-currency-report-');
    await databaseFactory.setDatabasesPath(dir.path);
    final local=LocalDatabase.instance,db=await local.database;
    const workspace='local-erp-workspace';
    try {
      await db.insert('erp_state',{'stateKey':'sync_workspace_binding','payloadJson':workspace,'updatedAt':'2026-12-01T00:00:00Z'});
      var code=1;
      for(final currency in [CurrencyCode.sar,CurrencyCode.usd]) {
        for(final suffix in ['dr','cr']){
          final id=currency.name+'-'+suffix;
          await db.insert('accounts',{'id':id,'name':id,'category':'shop','phone':'','creditLimit':0,
            'currency':currency.name,'isCashAccount':0,'note':'','openingBalance':0,'openingDirection':'debit','codeNumber':code++});
        }
        final minor=currency==CurrencyCode.sar?1000:200;
        await JournalPosting(local).post(workspaceId:workspace,operationId:'op-'+currency.name,journalId:'j-'+currency.name,
          currency:currency,createdAt:DateTime.utc(2024,3,1),lines:[
            JournalLine(accountId:currency.name+'-dr',debitMinor:minor),
            JournalLine(accountId:currency.name+'-cr',creditMinor:minor),
          ]);
      }
      final totals=await db.rawQuery('SELECT h.currency,SUM(l.debit_minor) AS debit FROM journal_entries h JOIN journal_lines l ON l.journal_id=h.id GROUP BY h.currency ORDER BY h.currency');
      expect(totals,[{'currency':'sar','debit':1000},{'currency':'usd','debit':200}]);
      final snap=await local.loadSnapshot();
      final trial=AccountingEngine.readReport(()=>AccountingEngine.computeTrialBalance(snap.accounts,snap.ledger,journalLines:snap.journalLines));
      print(jsonEncode({'denomination':'default SAR','sourceByCurrency':totals,'displayedDebit':trial?.totalDebitTurnover,'displayedCredit':trial?.totalCreditTurnover}));
      final scoped=<String,double>{};
      for(final c in [CurrencyCode.sar,CurrencyCode.usd]){
        final scope=AccountingEngine.computeTrialBalance(snap.accounts,snap.ledger,journalLines:snap.journalLines,currency:c);
        final expected=c==CurrencyCode.sar?10:2;
        expect(scope.totalDebitTurnover,expected);
        expect(scope.totalCreditTurnover,expected);
        scoped[c.name]=scope.totalDebitTurnover;
      }
      print(jsonEncode({'actualSelectedScopes':scoped}));
      if(trial!=null) {
        expect(trial.totalDebitTurnover,10,reason:'No conversion policy or rate exists for the USD journal; nominal 10 SAR + 2 USD is not 12 SAR');
        expect(trial.totalCreditTurnover,10);
      }
    } finally {await db.close();await dir.delete(recursive:true);}
  });

  for(final count in [1,2]) {
    test('Large positive inventory values remain exact or explicitly reject, count '+count.toString(),(){
      final qty=count==1?100000000.0:60000000.0;
      final cards=[for(var i=0;i<count;i++)
        InventoryItemRecord(id:'item-'+i.toString(),name:'Historical positive inventory',unit:'each',quantity:qty,avgCost:1000000000.0)];
      final expected=count==1?1e17:1.2e17;
      final result=AccountingEngine.readReport(()=>AccountingEngine.computeInventoryValue(cards));
      print(jsonEncode({'count':count,'quantityPerItem':qty,'costPerItem':1e9,'expected':expected,'reported':result}));
      if(result!=null)expect(result,expected,reason:'Oversized monetary values must not clip or wrap silently');
    });
  }
}
