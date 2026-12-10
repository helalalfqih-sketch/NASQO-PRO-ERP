// User-approved report-only contract; source baseline 14a244c.
// Reuse production computeAccountSummary and formatAmount; no posting or stored records.
import test from 'node:test';
import assert from 'node:assert/strict';
import {computeAccountSummary,formatAmount} from '../../src/accounting.ts';
const account={id:'qa',currency:'ريال',openingBalance:0,openingDirection:'credit',isCashAccount:false};
const entry=(id,fields={})=>({id:'qa-'+id,accountId:'qa',counterpartAccountId:'',kind:'voucher',postingStatus:'posted',direction:'credit',payment:'balance',amount:0.004,currency:'ريال',exchangeRate:1,...fields});
const cases=[
 ['direct historical amount',account,[entry(1),entry(2)],'ريال'],
 ['opening balance and entry',{...account,openingBalance:0.004},[entry(1)],'ريال'],
 ['legacy raw register sides',account,[entry(1,{sourceOrigin:'legacy_sqlite',rawDain:0,rawMadin:0.004}),entry(2,{sourceOrigin:'legacy_sqlite',rawDain:0,rawMadin:0.004})],'ريال'],
 ['converted journal legs',account,[entry(1,{currency:'دولار',exchangeRate:0.004,journalLines:[{accountId:'qa',creditMinor:100,debitMinor:0}]}),entry(2,{currency:'دولار',exchangeRate:0.004,journalLines:[{accountId:'qa',creditMinor:100,debitMinor:0}]})],'مصارفة الكل بعملة ريال'],
];
for(const [label,a,rows,currency] of cases)test(label+': exact aggregate, display-only rounding',()=>{
 const before=JSON.stringify([a,rows]);
 const s=computeAccountSummary(a,rows,currency);
 assert.deepEqual({debit:s.debitTotal,credit:s.creditTotal,net:s.netBalance,tone:s.tone,display:formatAmount(s.netBalance),inputUnchanged:JSON.stringify([a,rows])===before},{debit:0,credit:0.008,net:0.008,tone:'credit',display:'0.01',inputUnchanged:true});
});
test('ordinary exact 0.1 + 0.2 and existing final display control',()=>{
 const s=computeAccountSummary(account,[entry(1,{amount:0.1}),entry(2,{amount:0.2})],'ريال');
 assert.equal(s.creditTotal,0.3);assert.equal(s.netBalance,0.3);assert.equal(formatAmount(0.008),'0.01');
});
