import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {stripTypeScriptTypes} from 'node:module';
import {formNumber} from '../src/utils/financialInput.ts';
import * as sql from '../server/sqliteDb.ts';
import {assertMasterOnlyItemCandidate} from '../src/utils/catalogEntryContract.ts';
import {arabicFeedback} from '../src/utils/arabicFeedback.ts';

const src=readFileSync(new URL('../src/Prototype.tsx',import.meta.url),'utf8');
const catalog=src.slice(src.indexOf('function ItemsCatalogPage('),src.indexOf('  const catalogScope=',src.indexOf('function ItemsCatalogPage(')));
const extract=(text,re)=>text.match(re)?.[0]||'';
const fn=(name,code,vars)=>Function(...Object.keys(vars),stripTypeScriptTypes(code)+';return '+name)(...Object.values(vars));
const helper=()=>fn('catalogPurchasePricePatch',extract(src,/^function catalogPurchasePricePatch\([^\n]+\n[\s\S]*?^}/m),{formNumber});
test('editable Web field and capable Android hosts only, hydrated and draft-safe',()=>{
  const page=src.slice(src.indexOf('function ItemsCatalogPage('),src.indexOf('  <div className="items-optional-units-box">',src.indexOf('function ItemsCatalogPage(')));
  assert.match(page,/const purchasePriceSupported = import\.meta\.env\.VITE_NASQO_HYBRID !== "1"/);
  const capability=page.match(/const purchasePriceSupported = ([^;]+);/)?.[1];
  assert.ok(capability);
  const supports=Function('nativeFlag','capabilities','return '+capability.replace('import.meta.env.VITE_NASQO_HYBRID','nativeFlag'));
  assert.equal(supports('0',{}),true);
  assert.equal(supports('1',{}),false);
  assert.equal(supports('1',{localCatalogPurchasePrice:false}),false);
  assert.equal(supports('1',{localCatalogPurchasePrice:true}),true);
  assert.match(page,/data-testid="catalog-item-cost"[\s\S]{0,140}readOnly\b/);
  assert.doesNotMatch(page,/هذا الحقل مدعوم حاليًا في الويب فقط/);
  assert.match(page,/\{purchasePriceSupported \? \([\s\S]{0,700}data-testid="catalog-item-purchase-default"/);
  assert.match(page,/catalogDraft = \{[\s\S]{0,450}purchasePriceEdit/);
  assert.match(page,/setPurchasePriceEdit\(purchasePriceSupported \? d\.purchasePriceEdit/);
  assert.match(page,/dirty:Boolean\(name\.trim\(\)\|\|(?:classification\.trim\(\)\|\|)?sku\.trim\(\)\|\|purchasePriceEdit\)/);
});
test('unset / zero / clear / exact Arabic decimal are distinct, and currency relabeling is rejected',()=>{
  const patch=helper();
  assert.deepEqual(patch(true,null,'ريال'),{});
  assert.deepEqual(patch(false,{raw:'٢٥٠٠',currency:'ريال'},'ريال'),{});
  assert.deepEqual(patch(true,{raw:'٠',currency:'ريال'},'ريال'),{defaultPurchasePrice:0});
  assert.deepEqual(patch(true,{raw:' ',currency:'ريال'},'USD'),{defaultPurchasePrice:null});
  assert.deepEqual(patch(true,{raw:'٢٥٠٠٫٤٥',currency:'ريال'},'ريال'),{defaultPurchasePrice:2500.45});
  for(const raw of ['-1','٢٫٠٠٥','x','10000000001']) assert.throws(()=>patch(true,{raw,currency:'ريال'},'ريال'),/سعر الشراء/);
  assert.throws(()=>patch(true,{raw:'٢٥٠٠',currency:'ريال'},'USD'),/عملة/);
});
test('actual catalog create/update handlers preserve selected sale/unit fields and price state in SQLite',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'nasqo-catalog-editor-'));
  t.after(()=>{sql.closeSqliteDb();rmSync(dir,{recursive:true,force:true});});
  const dbPath=join(dir,'synthetic.sqlite'), ws='qa-catalog-editor';
  let db=sql.getSqliteDb(dbPath), id;
  sql.ensureEmptyWorkspace(db,ws);
  const warehouse=sql.upsertWarehouseRow(db,ws,{name:'Synthetic warehouse'});
  const errors=[], defaults={
    name:'QA item',classification:'',sku:'000123',unit:'each',minThreshold:'',avgCost:'0',sellingPrice:'3500',unit2:'pack',count2:'10',sprice2:'33000',
    unit3:'',count3:'',sprice3:'',defaultUnit:1,currencyCode:'ريال',isActive:true,expiryDate:'',
    ctx:{uid:ws,showToast(){},workspace:{id:ws}},setFormError:e=>{if(e)errors.push(e);},
    setSaving(){},saving:false,saveBusyRef:{current:false},removeUiState(){},triggerHaptic(){},resetForm(){},setFormOpen(){},parseArabicNumber:Number,formNumber,
    validateCatalogForm:()=>true,
    createInventoryItem:(_,item)=>{id=sql.createInventoryItemRow(db,ws,{...item,warehouseId:warehouse.id}).id;},
    updateInventoryCatalog:(_,itemId,item)=>sql.updateInventoryCatalogRow(db,ws,itemId,item),
  };
  const use=(name,edit,supported=true,currencyCode='ريال')=>fn(name,extract(catalog,new RegExp('^  const '+name+' = [\\s\\S]*?^  };','m')),
    {...defaults,assertMasterOnlyItemCandidate,arabicFeedback,selectedId:id,purchasePriceSupported:supported,purchasePriceEdit:edit,catalogPurchasePricePatch:helper(),currencyCode})();
  const expected=v=>({name:'QA item',sku:'000123',unit:'each',unit2:'pack',count2:10,sprice2:33000,qty:0,avg:0,sale:3500,value:v});
  const row=()=>{const x=sql.listWorkspaceInventoryRows(db,ws).find(i=>i.id===id);return {name:x.name,sku:x.sku,unit:x.unit,unit2:x.unit2,count2:x.count2,sprice2:x.sprice2,qty:x.quantity,avg:x.avgCost,sale:x.sellingPrice,value:x.defaultPurchasePrice};};
  await use('handleSaveNew',{raw:'٢٥٠٠٫٤٥',currency:'ريال'});
  assert.deepEqual(row(),expected(2500.45));
  await use('handleUpdateSelected',null);
  assert.deepEqual(row(),expected(2500.45));
  await use('handleUpdateSelected',{raw:'0',currency:'ريال'},false);
  assert.deepEqual(row(),expected(2500.45));
  await use('handleUpdateSelected',{raw:'10',currency:'USD'});
  assert.deepEqual(row(),expected(2500.45));
  assert.match(errors.pop()??'',/عملة/);
  await use('handleUpdateSelected',{raw:'٠',currency:'ريال'});
  assert.deepEqual(row(),expected(0));
  await use('handleUpdateSelected',{raw:'',currency:'ريال'});
  sql.closeSqliteDb();db=sql.getSqliteDb(dbPath);
  assert.deepEqual(row(),expected(null));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM journal_entries WHERE workspace_id=?').get(ws).n,0);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});
