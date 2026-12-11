import {expect,test} from '@playwright/test';
import {DatabaseSync} from 'node:sqlite';
const api='/api/db/workspace/local-erp-workspace';
const headers={'X-NASQO-CSRF':'1'};
test('Trial balance exposes each persisted currency from financial navigation',async({page})=>{
  test.setTimeout(90000);
  const seeded=[];
  for(const [currency,amount,tag] of [['ريال',10,'SAR'],['دولار',2,'USD']] as const){
    const names=[tag+' QA debit',tag+' QA credit'];
    const ids=[];
    for(const name of names){
      const r=await page.request.post(api+'/accounts',{headers,data:{account:{name,category:'shop',currency}}});
      expect(r.status(),await r.text()).toBe(201);ids.push((await r.json()).account.id);
    }
    const post=await page.request.post(api+'/journals',{headers,data:{entryDate:'2025-06-01',currency,
      exchangeRate:currency==='ريال'?1:3.75,idempotencyKey:'qa-finance-'+tag,
      lines:[{accountId:ids[0],debit:amount},{accountId:ids[1],credit:amount}]}});
    expect(post.status(),await post.text()).toBe(201);
    seeded.push({currency,names,amount,tag});
  }
  const db=new DatabaseSync('test-results/playwright-test.sqlite',{readOnly:true});
  try{
    await page.addInitScript(()=>localStorage.setItem('nasqo-local-session-active','1'));
    await page.goto('/?autostart=1');
    await expect(page.getByTestId('dashboard-screen')).toBeVisible({timeout:30000});
    await page.getByTestId('home-nav-services').click();await page.getByTestId('erp-mod-btn-erp-finance').click();
    await page.getByTestId('erp-finance-period-select').selectOption('all');
    const scope=page.getByTestId('erp-finance-currency-select'),card=page.getByTestId('erp-trial-balance-card');
    for(const denomination of seeded){
      const {currency,names,amount,tag}=denomination;
      const sql=db.prepare('SELECT SUM(l.debit_minor) AS debit,SUM(l.credit_minor) AS credit FROM journal_entries j JOIN journal_entry_lines l ON l.journal_id=j.id WHERE j.workspace_id=? AND j.currency=?').get('local-erp-workspace',currency);
      expect([sql?.debit,sql?.credit]).toEqual([amount*100,amount*100]);
      await scope.selectOption(currency);
      const turnovers=async(name:string)=>{
        const cells=card.getByRole('row').filter({hasText:name}).locator('td.num bdi');
        return (await cells.allTextContents()).slice(0,2).map(text=>Number(text.trim()
          .replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-0x660)).replace(/٫/g,'.').replace(/[٬,]/g,'')));
      };
      await expect.poll(()=>turnovers(names[0])).toEqual([amount,0]);
      await expect.poll(()=>turnovers(names[1])).toEqual([0,amount]);
      const other=seeded.find(x=>x.tag!==tag)!;
      // An untransacted account may be shown with zero turnover or be omitted.
      // Only amounts in the selected denomination may contribute to the report.
      for(const name of other.names){
        await expect.poll(async()=>{const values=await turnovers(name);return values.every(v=>v===0);}).toBe(true);
      }
      const report=await (await page.request.get(api+'/reports/trial-balance?currency='+encodeURIComponent(currency))).json();
      expect([report.totalDebitTurnover,report.totalCreditTurnover]).toEqual([amount,amount]);
      console.log(JSON.stringify({UI:'Web trial balance',currency,amount,sqlMinor:sql,visible:names}));
      await page.screenshot({path:'test-results/financial-'+tag+'.png'});
    }
  }finally{db.close();}
});

test('Real HTTP sale, intervening purchase and customer return reconcile to original issue cost',async({page})=>{
  async function post(path:string,body:object){const response=await page.request.post(api+path,{headers,data:body});
    expect(response.status(),await response.text()).toBe(201);return response.json();}
  const {account}=await post('/accounts',{account:{name:'HTTP customer',category:'clients',currency:'ريال'}});
  const {account:supplier}=await post('/accounts',{account:{name:'HTTP vendor',category:'purchases',currency:'ريال'}});
  const {warehouse}=await post('/warehouses',{warehouse:{name:'HTTP warehouse'}});
  const {item}=await post('/inventory',{item:{name:'HTTP original cost',unit:'حبة',quantity:2,avgCost:10,warehouseId:warehouse.id}});
  for(const [id,kind,direction,price,who] of [['http-original','invoice','debit',25,account],['http-intervening','invoice','credit',30,supplier],['http-return','return','credit',25,account]] as const){
    const {entry}=await post('/ledger',{entry:{id,idempotencyKey:id,kind,direction,amount:price,payment:'credit',postingStatus:'posted',
      ...(kind==='return'?{originalInvoiceId:'http-original',documentNumber:'http-original'}:{}),
      currency:'ريال',exchangeRate:1,warehouseId:warehouse.id,entryDate:'2025-06-02',accountId:who.id,accountName:who.name,
      invoiceContent:'items',lines:[{quantity:1,price,total:price,itemName:item.name,inventoryItemId:item.id}]}});
    expect(entry.postingStatus).toBe('posted');
  }
  const db=new DatabaseSync('test-results/playwright-test.sqlite',{readOnly:true});
  try{
    const stock=db.prepare('SELECT quantity,valuation_minor FROM inventory_items WHERE id=?').get(item.id);
    const financial=db.prepare("SELECT SUM(l.debit_minor-l.credit_minor) AS balance FROM journal_entry_lines l JOIN accounts a ON a.id=l.account_id JOIN journal_entries j ON j.id=l.journal_id WHERE a.system_posting_role='cost' AND j.source_ledger_id IN ('http-original','http-return')").get();
    const actual=[stock?.quantity,stock?.valuation_minor,financial?.balance];
    console.log(JSON.stringify({allHTTP:201,expected:[3,5000,0],actual}));
    expect(actual).toEqual([3,5000,0]);
  }finally{db.close();}
});
