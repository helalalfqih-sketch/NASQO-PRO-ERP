import test from 'node:test';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const target=process.env.NASQO_REVIEW_TARGET;
if(!target)throw new Error('NASQO_REVIEW_TARGET required');
const {fixture,sql}=await import(pathToFileURL(resolve(target,'tests/audit03-fixture.mjs')).href);

test('new carrying projection rejection must not follow an already committed catalog mutation',t=>{
  const f=fixture(t,'carrying-read-reject');
  f.post('credit',1,10);
  // Isolated corrupted prior carrying amount; no production data touched.
  f.db.prepare('UPDATE inventory_items SET valuation_minor=900 WHERE id=?').run(f.item.id);
  const before=f.snapshot();
  let rejected;
  try{sql.updateInventoryCatalogRow(f.db,f.workspace,f.item.id,{name:'Renamed during rejected request'});}
  catch(error){rejected=error;}
  const after=f.snapshot();
  console.log(JSON.stringify({rejected:Boolean(rejected),error:rejected?.message,
    status:rejected?.status,nameAfter:f.db.prepare('SELECT name FROM inventory_items WHERE id=?').get(f.item.id).name,
    canonicalSnapshotChanged:before!==after}));
  assert.ok(rejected,'Current candidate must reject the inconsistent projection');
  assert.equal(after,before,'A rejected request must preserve all prior canonical rows');
});
