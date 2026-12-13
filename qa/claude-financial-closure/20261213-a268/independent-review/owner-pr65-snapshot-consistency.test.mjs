import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const target=process.env.NASQO_REVIEW_TARGET;
if(!target) throw new Error('NASQO_REVIEW_TARGET required');
const {fixture,sql}=await import(pathToFileURL(resolve(target,'tests/audit03-fixture.mjs')).href);

// Deterministic scheduling of a real second SQLite connection between the
// legacy quantity/revenue read and the first historical proof read. Product
// source, data queries and all postings are unchanged. The second test is a
// caller-held deferred transaction control, not an implemented product fix.
for(const deferred of [false,true]) test(`whole report snapshot consistency; caller deferred read=${deferred}`,t=>{
  const f=fixture(t,deferred?'snapshot-control':'snapshot-current');
  f.post('credit',1,10,'2026-11-01');
  const file=f.db.prepare('PRAGMA database_list').all().find(x=>x.name==='main').file;
  const writer=new DatabaseSync(file);
  writer.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=0');
  let injected=false;
  const post=(direction,price,date)=>{
    const account=direction==='credit'?f.vendor:f.customer;
    return sql.insertLedgerEntryRow(writer,f.workspace,{accountId:account.id,accountName:account.name,
      kind:'invoice',direction,currency:f.currency,payment:'credit',entryDate:date,
      invoiceContent:'items',warehouseId:f.warehouse.id,exchangeRate:1,amount:price,
      lines:[{inventoryItemId:f.item.id,itemName:f.item.name,unit:'each',quantity:1,price,total:price}]});
  };
  const observed=new Proxy(f.db,{get(db,key){
    if(key==='prepare') return query=>{
      if(!injected && query.includes('valuation_minor, legacy_stock_pending FROM inventory_items')){
        injected=true;
        post('credit',30,'2026-11-02');
        post('debit',40,'2026-11-03');
      }
      return db.prepare(query);
    };
    const value=Reflect.get(db,key,db);
    return typeof value==='function'?value.bind(db):value;
  }});
  try{
    if(deferred) f.db.exec('BEGIN');
    const result=sql.getInventoryMovementsReport(observed,f.workspace,{
      warehouseId:f.warehouse.id,currency:f.currency,
      fromDate:'2026-11-01',toDate:'2026-11-30',profitBasis:'cost'});
    if(deferred) f.db.exec('COMMIT');
    const row=result.itemRows.find(x=>x.id===f.item.id);
    const observedValues=[row.actualRemainingValue,row.actualProfit,result.historicalValuation.totals.totalSales];
    console.log(JSON.stringify({deferred,injected,costAvailability:row.costAvailability,
      observedValues,sourceLedgerIds:row.sourceLedgerIds,
      beforeAtomic:[10,0,0],afterAtomic:[20,20,40]}));
    assert.equal(injected,true,'The second connection must execute the scheduled real writes');
    assert.equal(row.costAvailability,'verified');
    assert.ok([[10,0,0],[20,20,40]].some(expected=>expected.every((value,i)=>value===observedValues[i])),
      `Verified result must match one committed snapshot; got ${JSON.stringify(observedValues)}`);
    assert.equal(f.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[]);
  } finally {
    if(f.db.isTransaction) f.db.exec('ROLLBACK');
    writer.close();
  }
});
