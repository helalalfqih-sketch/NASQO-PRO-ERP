
// AUDIT-01 independent extension of the owner's real presentation suite.
// Run only on the pinned AUDIT-02 checkout; reuse its beforeEach, home, post,
// bundle and afterEach. No mutation through direct SQLite; read-only inspection.
import { DatabaseSync as Audit01ReadOnlyDb } from 'node:sqlite';
import { writeFileSync as audit01WriteEvidence } from 'node:fs';

const audit01Scope = 'local-erp-workspace';
function audit01Db<T>(inspect:(db:Audit01ReadOnlyDb)=>T):T {
  const db=new Audit01ReadOnlyDb('test-results/playwright-test.sqlite',{readOnly:true});
  try {
    expect(db.prepare('PRAGMA integrity_check').get()).toMatchObject({integrity_check:'ok'});
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    return inspect(db);
  } finally { db.close(); }
}
function audit01PostingState() {
  return audit01Db(db=>{
    const names=(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as {name:string}[]).map(x=>x.name);
    const required=['ledger_entries','invoice_lines','journal_entries','journal_entry_lines','stock_transfers','stock_transfer_lines'];
    for(const table of required)expect(names).toContain(table);
    const tables=[...required,...['stock_movements','stock_posting_documents','stock_posting_lines'].filter(t=>names.includes(t))];
    return Object.fromEntries(tables.map(t=>[t,db.prepare('SELECT * FROM '+t+' WHERE workspace_id=? ORDER BY rowid').all(audit01Scope)]));
  });
}
async function audit01OpenCatalog(page:Page, mode:'catalog'|'analytics') {
  await home(page);
  await page.getByLabel('فتح القائمة',{exact:true}).tap();
  const drawer=page.getByLabel('قائمة نسقو',{exact:true});
  if(mode==='catalog') {
    await drawer.getByRole('button',{name:'ملف الأصناف',exact:true}).tap();
    await expect(page.getByTestId('items-catalog-screen')).toBeVisible();
    await page.getByTestId('catalog-toggle-form-btn').tap();
  } else {
    await drawer.getByRole('button',{name:'لوحة المبيعات والمخزون',exact:true}).tap();
    await page.getByRole('button',{name:'إضافة صنف للمخزن',exact:true}).tap();
  }
  const form=page.getByTestId('catalog-form-card');
  await expect(form).toBeVisible();
  await expect(page.getByTestId('inventory-item-modal')).toHaveCount(0);
  return form;
}
test('AUDIT01 direct catalog: reject nonzero initial cost, create unassigned master, then exact authoritative 22-sale oracle',async({page})=>{
  test.setTimeout(120000);
  const form=await audit01OpenCatalog(page,'catalog');
  const before=await bundle(page), financialBefore=audit01PostingState();
  await form.getByTestId('catalog-item-name').fill('QA ARCH canonical master');
  await form.getByTestId('catalog-item-cost').fill('1');
  await form.getByTestId('catalog-item-purchase-default').fill('2500');
  await form.getByTestId('catalog-item-price1').fill('3500');
  await page.getByTestId('catalog-save-btn').tap();
  await expect(form.getByTestId('items-catalog-error')).toContainText('تكلفة');
  await expect(form.getByTestId('catalog-item-cost')).toHaveValue('1');
  expect((await bundle(page)).inventory).toEqual(before.inventory);
  expect(audit01PostingState()).toEqual(financialBefore);
  await form.getByTestId('catalog-item-cost').fill('0');
  await page.getByTestId('catalog-save-btn').tap();
  await expect(form).toBeHidden();
  const created=(await bundle(page)).inventory.filter((i:any)=>i.name==='QA ARCH canonical master');
  expect(created).toHaveLength(1);
  const card=created[0];
  expect(card).toMatchObject({quantity:0,avgCost:0,defaultPurchasePrice:2500,sellingPrice:3500});
  expect(card.warehouseId||'').toBe('');
  const raw=audit01Db(db=>db.prepare('SELECT quantity,avg_cost,valuation_minor,default_purchase_price_minor,selling_price,warehouse_id FROM inventory_items WHERE workspace_id=? AND id=?').get(audit01Scope,card.id));
  expect(raw).toMatchObject({quantity:0,avg_cost:0,default_purchase_price_minor:250000,selling_price:3500});
  expect(raw?.valuation_minor??0).toBe(0);
  expect(raw?.warehouse_id||'').toBe('');
  expect(audit01PostingState()).toEqual(financialBefore);
  const {account:vendor}=await post(page,'/accounts',{account:{name:'QA ARCH supplier',category:'purchases',currency:'ريال'}});
  const {account:customer}=await post(page,'/accounts',{account:{name:'QA ARCH customer',category:'clients',currency:'ريال'}});
  const wh=(await bundle(page)).warehouses[0].id;
  const invoice=(account:any,direction:string,quantity:number,price:number,entryDate:string,id:string)=>({
    id,idempotencyKey:id,accountId:account.id,accountName:account.name,kind:'invoice',direction,
    currency:'ريال',payment:'credit',entryDate,invoiceContent:'items',warehouseId:wh,exchangeRate:1,amount:quantity*price,
    lines:[{inventoryItemId:card.id,itemName:card.name,unit:card.unit,quantity,price,total:quantity*price}],
  });
  const p=invoice(vendor,'credit',100,2400,'2026-11-01','qa-audit01-purchase');
  const sale=invoice(customer,'debit',22,3200,'2026-11-02','qa-audit01-sale');
  const purchaseResult=await post(page,'/ledger',{entry:p});
  const saleResult=await post(page,'/ledger',{entry:sale});
  const check=()=>audit01Db(db=>{
    const stock=db.prepare('SELECT quantity,valuation_minor,default_purchase_price_minor,selling_price,warehouse_id FROM inventory_items WHERE workspace_id=? AND id=?').get(audit01Scope,card.id);
    expect(stock).toMatchObject({quantity:78,valuation_minor:18720000,default_purchase_price_minor:250000,selling_price:3500,warehouse_id:wh});
    const legs=(id:string)=>db.prepare(`SELECT l.account_id,a.note,l.debit_minor,l.credit_minor FROM journal_entry_lines l JOIN journal_entries j ON j.id=l.journal_id AND j.workspace_id=l.workspace_id JOIN accounts a ON a.id=l.account_id AND a.workspace_id=l.workspace_id WHERE l.workspace_id=? AND j.source_ledger_id=?`).all(audit01Scope,id).map((x:any)=>[x.account_id===customer.id?'AR':x.account_id===vendor.id?'AP':x.note,x.debit_minor,x.credit_minor]).sort();
    const plegs=legs(purchaseResult.entry.id),slegs=legs(saleResult.entry.id);
    expect(plegs).toEqual([['AP',0,24000000],['nasqo:system:inventory',24000000,0]]);
    expect(slegs).toEqual([['AR',7040000,0],['nasqo:system:cost',5280000,0],['nasqo:system:inventory',0,5280000],['nasqo:system:revenue',0,7040000]]);
    for(const j of [plegs,slegs])expect(j.reduce((n:number,x:any[])=>n+x[1]-x[2],0)).toBe(0);
    const lines=db.prepare('SELECT entry_id,inventory_item_id,quantity,price,total FROM invoice_lines WHERE workspace_id=? AND entry_id IN (?,?) ORDER BY entry_id').all(audit01Scope,purchaseResult.entry.id,saleResult.entry.id);
    expect(lines).toEqual([{entry_id:purchaseResult.entry.id,inventory_item_id:card.id,quantity:100,price:2400,total:240000},{entry_id:saleResult.entry.id,inventory_item_id:card.id,quantity:22,price:3200,total:70400}]);
    return {stock,plegs,slegs,lines};
  });
  const first=check();
  await page.reload({waitUntil:'networkidle'});
  expect(check()).toEqual(first);
  audit01WriteEvidence(out+'/audit01-exact-financial-oracle.json',JSON.stringify({sourceScope:'actual UI catalog creation + mounted HTTP posting + read-only SQLite reopen; not installed Android',expected:{purchase:240000,revenue:70400,cogs:52800,inventory:187200,quantity:78,profit:17600},actual:first},null,2));
});
test('AUDIT01 analytics Add uses canonical master editor, saves explicit zero defaults without posting',async({page})=>{
  const form=await audit01OpenCatalog(page,'analytics');
  const before=audit01PostingState();
  await form.getByTestId('catalog-item-name').fill('QA ARCH analytics zero');
  await form.getByTestId('catalog-item-purchase-default').fill('0');
  await form.getByTestId('catalog-item-price1').fill('0');
  await page.getByTestId('catalog-save-btn').tap();
  await expect(form).toBeHidden();
  const cards=(await bundle(page)).inventory.filter((x:any)=>x.name==='QA ARCH analytics zero');
  expect(cards).toHaveLength(1);
  expect(cards[0]).toMatchObject({quantity:0,avgCost:0,defaultPurchasePrice:0,sellingPrice:0});
  expect(cards[0].warehouseId||'').toBe('');
  expect(audit01PostingState()).toEqual(before);
  await page.reload({waitUntil:'networkidle'});
  expect((await bundle(page)).inventory.filter((x:any)=>x.id===cards[0].id)).toHaveLength(1);
});
