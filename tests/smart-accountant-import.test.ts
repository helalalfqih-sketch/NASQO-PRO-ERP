import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DataImportReview } from "../src/components/DataImportReview.tsx";
import { headers, rows, workbook } from "./smart-accountant-fixture.ts";
import { parseItemsSpreadsheetBytes } from "../src/utils/importItemsFile.ts";
import { getSqliteDb, closeSqliteDb, DEFAULT_WORKSPACE_ID, importInventoryCatalogRows } from "../server/sqliteDb.ts";

function parse(...args: Parameters<typeof workbook>) {
  return parseItemsSpreadsheetBytes(workbook(...args)).items;
}
test("ten Smart Accountant cards survive Excel and insert-only Web SQLite", () => {
  const items = parse();
  assert.equal(items.length,10);
  items.forEach((item,i) => assert.deepEqual(item,{
    name:`صنف ${i}`,sku:String(i+1).padStart(6,"0"),unit:"حبة",catalogReferenceCost:800.25+i,
    sellingPrice:1500+i,unit2:"درزن",count2:6+i,sprice2:9000+i,unit3:"كرتون",count3:2,
    sprice3:18000+i,defaultUnit:i%3+1,expiryDate:`2024-01-${String(i+1).padStart(2,"0")}`,currencyCode:"ريال",isActive:true,
  }));
  const db = getSqliteDb(":memory:");
  try {
    const insert = () => importInventoryCatalogRows(db,DEFAULT_WORKSPACE_ID,items,{mode:"skip"});
    assert.equal(insert().inserted,10);
    assert.equal(insert().skipped,10);
    const stored = db.prepare("SELECT * FROM inventory_items ORDER BY sku").all();
    assert.equal(stored.length,10);
    stored.forEach((r,i) => {
      assert.deepEqual([r.name,r.sku,r.unit,r.catalog_reference_cost,r.selling_price,r.unit2,r.count2,r.sprice2,
        r.unit3,r.count3,r.sprice3,r.default_unit,r.expiry_date],[...rows[i].slice(0,12),items[i].expiryDate]);
      assert.deepEqual([r.quantity,r.avg_cost,r.warehouse_id],[0,0,null]);
    });
    for (const table of ["journal_entries","ledger_entries","stock_transfers","stock_transfer_lines","invoice_lines","journal_entry_lines"])
      assert.equal(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n,0);
  } finally { closeSqliteDb(); }
});
test("spreadsheet suffixes, optional units and Excel epochs", () => {
  for (const suffix of [["_1","_1","_2"],[".1",".1",".2"],["2","2","3"],[" (2)"," (2)"," (3)"]]) {
    const labels = headers.slice();
    [7,9,10].forEach((col,i)=>labels[col]+=suffix[i]);
    assert.deepEqual(parse(labels),parse());
  }
  const single = [...rows[0].slice(0,5),"","","","","","",1,0];
  assert.equal(parse(headers,[single],true)[0].expiryDate,"1904-01-01");
  assert.equal(parse(headers,[single],true)[0].unit2,undefined);
});
test("ambiguous, incomplete and conflicting templates fail before import", () => {
  for (let i=0;i<headers.length;i++) {
    assert.throws(()=>parse(headers.filter((_,j)=>j!==i)));
    assert.throws(()=>parse([...headers,headers[i]]));
  }
  for (const [index,value] of [[7,"سعر البيع 3"],[6,"عدد مجهول"],[8,headers[5]],[9,headers[10]]] as const)
    assert.throws(()=>parse(headers.map((s,i)=>i===index?value:s)));
  for (const [index,value] of [[2,""],[6,0],[9,1.5],[11,4],[12,60],[7,-1]] as const)
    assert.throws(()=>parse(headers,[rows[0].map((v,i)=>i===index?value:v)]));
  assert.throws(()=>parse(headers,[rows[0],rows[0]]));
});

test("review displays each price, factors, default and expiry before approval", () => {
  const html = renderToStaticMarkup(createElement(DataImportReview, {
    review:{kind:"items",bytes:workbook(),fileName:"smart.xlsx",defaultCurrency:"ريال"},
    busy:false,onCancel:()=>assert.fail(),onConfirm:()=>assert.fail(),
  }));
  const first = html.split("<tbody>")[1].split("</tr>")[0];
  assert.deepEqual([...first.matchAll(/<td>(.*?)<\/td>/g)].map(m=>m[1]),
    ["صنف 0","000001","حبة","800.25","1500","درزن","6","9000","كرتون","2","12","18000","حبة","2024-01-01","ريال"]);
  assert.match(html, /disabled=""[^>]*>استيراد البطاقات/);
});

test("reordered unique fields, text barcodes, Arabic defaults and rejected overlaps", () => {
  const swapped = [1,0,2,3,4,5,6,7,8,9,10,11,12];
  const csv = [headers, ...rows.map((r,i)=>[...r.slice(0,11),"٣","2024-01-01"])].map(row => swapped.map(i=>row[i]).join(",")).join("\n");
  const items = parseItemsSpreadsheetBytes(new TextEncoder().encode(csv)).items;
  assert.equal(items[0].sku,"000001");
  assert.equal(items[0].defaultUnit,3);
  assert.equal(items[0].sprice2,9000);
  assert.throws(()=>parse(headers,[rows[0], [rows[0][0],...rows[1].slice(1)]]));
  assert.throws(()=>parse(headers,[rows[0], [rows[1][0],rows[0][1],...rows[1].slice(2)]]));
  assert.throws(()=>parse(headers,[[...rows[0],"unlabelled price"]]));
});
