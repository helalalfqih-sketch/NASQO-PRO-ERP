import assert from "node:assert/strict";
import test from "node:test";
import * as web from "../src/utils/moneyMath";
import * as server from "../server/moneyMath";

// Architecture contract: compare exact source implementations across Web and
// server; DO NOT change their rounding policy or claim Android parity.
const samples: (number | string)[] = [
  "0", "0.00", "1", "-1", "0.005", "12.345", "-12.345",
  "9000.125", "0.10000000000000001", "9999999.99", 0.1, 2.5, -3.005,
  "١٢٫٣٤", "۲۵٫۵", "1e-3", "1e100",
];

function compareBoth(label: string, run: (mod: typeof web | typeof server) => unknown) {
  let result: unknown, error: unknown;
  try { result=run(web); } catch (e) { error=e; }
  let other: unknown, otherError: unknown;
  try { other=run(server); } catch (e) { otherError=e; }
  assert.equal(Boolean(error),Boolean(otherError),label+": mismatched acceptance/rejection");
  if(error||otherError) {
    assert.equal((error as Error)?.constructor?.name,(otherError as Error)?.constructor?.name,
      label+": error type parity");
    return;
  }
  assert.deepEqual(other,result,label+": exact result parity");
}

test("ARCH-04: minor units and round-trip parsing agree at supported boundaries",()=>{
  for(const value of samples) {
    for(const decimals of [0,2,4]) {
      compareBoth("roundMoney("+String(value)+","+decimals+")",m=>m.roundMoney(value,decimals));
      compareBoth("toMinorUnits("+String(value)+","+decimals+")",m=>m.toMinorUnits(value,decimals));
    }
    compareBoth("parseExactDecimal("+String(value)+")",m=>m.parseExactDecimal(value));
    compareBoth("parseFinancialNumber("+String(value)+")",m=>m.parseFinancialNumber(value));
    compareBoth("normalizeNumericString("+String(value)+")",m=>m.normalizeNumericString(value));
  }
});

test("ARCH-04: invoice line net and operations agree without invented cash arithmetic",()=>{
  const cases:[string|number,string|number,string|number][]=[
    [100,2400,0],[22,3200,0],["0.5","1250.25","12.50"],["-1","2500",0],
    ["1.2345","19.995","0.005"],[1,"0.01","0.02"],[3,0,0]
  ];
  for(const [qty,price,discount] of cases) {
    compareBoth("invoice net "+[qty,price,discount].join("/"),m=>m.computeExactLineNet(qty,price,discount));
    compareBoth("multiply "+[qty,price].join("/"),m=>m.mulMoney(qty,price));
  }
  for(const [a,b] of [[0.1,0.2],[2400,3200],[-0.01,10.05],[9999999,0.01]]) {
    compareBoth("add "+a+"/"+b,m=>m.addMoney(a,b));
    compareBoth("sub "+a+"/"+b,m=>m.subMoney(a,b));
    if(b!==0)compareBoth("div "+a+"/"+b,m=>m.divMoney(a,b));
  }
});

test("ARCH-04: WAC matches across source services for legitimate and rejected cases",()=>{
  const cases:[number,number,number,number][]=[
    [0,0,100,2400],[78,2400,22,2200],[0,0,0,0],[-10,2400,5,2000],
    [100,2250.125,5.5,2300.25],[1,0.01,1,0.02],
    [10,-1,5,1],[10,2,-1,1],[10,2,1,Number.NaN]
  ];
  for(const [q,c,add,cost] of cases)compareBoth("WAC "+[q,c,add,cost].join("/"),m=>m.computeWeightedAverageCost(q,c,add,cost));
});

test("ARCH-04: deterministic repeated cases preserve cross-runtime numeric identity",()=>{
  let seed=0x1138;
  const next=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed;};
  for(let i=0;i<64;i++) {
    const a=((next()%500000)-250000)/100;
    const b=((next()%500000)-250000)/100;
    compareBoth("round "+i,m=>m.roundMoney(a));
    compareBoth("mul "+i,m=>m.mulMoney(a,b));
    compareBoth("add "+i,m=>m.addMoney(a,b));
  }
});

test("ARCH-04: reference arithmetic uses source-linked costs, not catalog default prices",()=>{
  // This checks arithmetic of an isolated 100 unit purchase and a 22 unit sale,
  // not ledger or stock posting. Actual SQLite and native Android remain pending.
  const purchase=web.mulMoney(100,2400);
  const revenue=web.mulMoney(22,3200);
  const cogs=web.mulMoney(22,2400);
  const rest=web.mulMoney(78,2400);
  assert.deepEqual([purchase,revenue,cogs,rest,revenue-cogs],
    [240000,70400,52800,187200,17600]);
  assert.notEqual(web.mulMoney(22,2500),cogs,"Catalog purchase default must not be mistaken for actual COGS");
});
