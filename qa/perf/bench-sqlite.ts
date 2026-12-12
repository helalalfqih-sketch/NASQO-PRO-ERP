// PERF-001 host benchmark: synthetic SQLite only. Not an Android/physical-device measurement.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { closeSqliteDb, DEFAULT_WORKSPACE_ID, ensureEmptyWorkspace, getFullWorkspaceBundle, getInventoryMovementsReport, getSqliteDb, listWorkspaceInventoryRows, upsertAccountRow } from "../../server/sqliteDb.ts";

const sizes = (process.env.PERF_SIZES ?? "10000,50000,100000").split(",").map(Number);
const unverifiedPct = Number(process.env.PERF_UNVERIFIED_PCT ?? 0);
const outFile = process.env.PERF_OUT ?? "qa/perf/results/bench.json";
const ws = DEFAULT_WORKSPACE_ID;
const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const p95 = (a: number[]) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.ceil(a.length * 0.95) - 1)];
let accountId = "";
// Account ids, temp db path and sync timestamp vary per run; normalize so result hashes are comparable across runs.
const sha = (v: unknown) => crypto.createHash("sha256").update(JSON.stringify(v).split(accountId).join("ACC").replace(/"dbName":"[^"]*"/g, "").replace(/"lastSyncedAt":"[^"]*"/g, "")).digest("hex");

function seed(dbPath: string, n: number) {
  const db = getSqliteDb(dbPath);
  ensureEmptyWorkspace(db, ws);
  const acc = upsertAccountRow(db, ws, { name: "عميل اصطناعي", category: "clients", currency: "ريال", openingBalance: 0, codeNumber: 9001 } as any);
  accountId = acc.id;
  const items = Math.max(1000, Math.floor(n / 10));
  const now = "2026-01-01T00:00:00.000Z";
  db.exec("BEGIN");
  const insItem = db.prepare(`INSERT INTO inventory_items (id,workspace_id,name,quantity,avg_cost,selling_price,quantity_unverified,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)`);
  for (let i = 0; i < items; i++) insItem.run(`it${i}`, ws, `صنف ${String(i).padStart(6, "0")}`, 100, 5, 9, i % 100 < unverifiedPct ? 1 : 0, now, now);
  const insLe = db.prepare(`INSERT INTO ledger_entries (id,workspace_id,account_id,account_name,kind,type_label,payment,direction,amount,entry_date,entry_number,doc_type,invoice_content,created_at_ms) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insLine = db.prepare(`INSERT INTO invoice_lines (workspace_id,entry_id,line_kind,inventory_item_id,item_name,price,quantity,total,unit_cost_at_sale) VALUES (?,?,?,?,?,?,?,?,?)`);
  for (let i = 0; i < n; i++) {
    const sale = i % 2 === 0;
    insLe.run(`le${i}`, ws, acc.id, "عميل اصطناعي", "invoice", sale ? "مبيعات" : "مشتريات", "credit" === "x" ? "cash" : "credit", sale ? "credit" : "debit", 9, `2026-01-${String(1 + (i % 28)).padStart(2, "0")}`, i + 1, sale ? 3 : 2, "items", 1_700_000_000_000 + i);
    insLine.run(ws, `le${i}`, "item", `it${i % items}`, `صنف ${i % items}`, 9, 1, 9, 5);
  }
  db.exec("COMMIT");
  return { db, items };
}

function instrument(db: any) {
  const state = { queries: 0 };
  const orig = db.prepare.bind(db);
  db.prepare = (sql: string) => { const st = orig(sql); for (const m of ["all", "get", "run"]) { const f = st[m].bind(st); st[m] = (...a: any[]) => { state.queries++; return f(...a); }; } return st; };
  return state;
}

function time<T>(fn: () => T) { const t = performance.now(); const v = fn(); return { ms: performance.now() - t, v }; }

const results: any[] = [];
for (const n of sizes) {
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "nasqo-perf-")), "perf.sqlite");
  const { db, items } = seed(dbPath, n);
  const q = instrument(db);
  const ops: Record<string, () => unknown> = {
    inventoryRows: () => listWorkspaceInventoryRows(db, ws),
    fullBundle: () => getFullWorkspaceBundle(db, ws, true),
    movementsReport: () => getInventoryMovementsReport(db, ws),
  };
  const row: any = { records: n, items, unverifiedPct, node: process.version, ops: {} };
  for (const [name, fn] of Object.entries(ops)) {
    const runs = n >= 100000 ? 5 : 9;
    q.queries = 0;
    const cold = time(fn);
    const queries = q.queries;
    const warm: number[] = [];
    let last: unknown = cold.v;
    for (let i = 0; i < runs; i++) { const r = time(fn); warm.push(r.ms); last = r.v; }
    if (process.env.PERF_DUMP) fs.writeFileSync(`${process.env.PERF_DUMP}-${name}.json`, JSON.stringify(last, null, 1).split(accountId).join("ACC"));
    const json = JSON.stringify(last);
    row.ops[name] = { coldMs: +cold.ms.toFixed(1), warmMedianMs: +median(warm).toFixed(1), warmP95Ms: +p95(warm).toFixed(1), payloadBytes: Buffer.byteLength(json), queries, resultSha256: sha(last), peakRssMb: Math.round(process.memoryUsage().rss / 1048576) };
  }
  row.integrity = db.prepare("PRAGMA integrity_check").get();
  row.plan = db.prepare(`EXPLAIN QUERY PLAN SELECT il.inventory_item_id, SUM(il.quantity) FROM invoice_lines il JOIN ledger_entries le ON le.id = il.entry_id LEFT JOIN inventory_items ii ON ii.id = il.inventory_item_id WHERE le.workspace_id = ? AND le.deleted = 0 AND le.posting_status != 'draft' AND il.inventory_item_id IS NOT NULL AND il.line_kind = 'item' GROUP BY il.inventory_item_id`).all(ws).map((r: any) => r.detail);
  results.push(row);
  closeSqliteDb();
  console.log(JSON.stringify(row));
}
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify({ sourceHead: process.env.PERF_SHA ?? "", results }, null, 2));
