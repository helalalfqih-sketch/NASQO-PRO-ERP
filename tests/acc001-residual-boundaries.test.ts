import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import express from "express";
import { mountSqliteApi } from "../server/sqliteApi.ts";
import {
  getSqliteDb, closeSqliteDb, ensureEmptyWorkspace, upsertAccountRow,
  exportWorkspaceJsonBackup, restoreUnifiedJsonBundle, DEFAULT_WORKSPACE_ID,
} from "../server/sqliteDb.ts";
import { captureWorkspaceSnapshot, snapshotFromTables } from "../server/workspaceSnapshot.ts";
import { inspectBackupBytes } from "../src/utils/backupFormat.ts";
import { exchangeQuote, formNumber, invoiceOperands } from "../src/utils/financialInput.ts";
import { NasqoHybridBridge, HybridBridgeError } from "../src/hybrid/bridge.ts";
import { validateHybridInboundMessage } from "../src/hybrid/contracts.ts";

const workspaceId = DEFAULT_WORKSPACE_ID;

function verifyIntegrity(db: ReturnType<typeof getSqliteDb>) {
  assert.deepEqual(db.prepare("PRAGMA integrity_check").all().map(row => row.integrity_check), ["ok"]);
  assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
}

async function isolatedDb(
  name: string,
  exercise: (context: {
    db: ReturnType<typeof getSqliteDb>;
    path: string;
    reopen: () => ReturnType<typeof getSqliteDb>;
  }) => Promise<void> | void,
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nasqo-acc001-" + name + "-"));
  const dbPath = path.join(dir, "finance.sqlite");
  const previousPath = process.env.NASQO_SQLITE_PATH;
  closeSqliteDb();
  process.env.NASQO_SQLITE_PATH = dbPath;
  try {
    const db = getSqliteDb(dbPath);
    ensureEmptyWorkspace(db, workspaceId);
    const reopen = () => {
      closeSqliteDb();
      return getSqliteDb(dbPath);
    };
    await exercise({ db, path: dbPath, reopen });
  } finally {
    closeSqliteDb();
    if (previousPath === undefined) delete process.env.NASQO_SQLITE_PATH;
    else process.env.NASQO_SQLITE_PATH = previousPath;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("ACC-001 mounted HTTP: rejected raw money and currency inputs preserve SQLite after reopen", async () => {
  await isolatedDb("http-reopen", async ({ db, reopen }) => {
    const account = upsertAccountRow(db, workspaceId, {
      name: "QA residual account", category: "clients", currency: "ريال", openingBalance: 12.5,
    });
    const app = express();
    mountSqliteApi(app);
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert(address && typeof address !== "string");
    const base = "http://127.0.0.1:" + address.port + "/api/db/workspace/" + workspaceId;
    const send = (route: string, body: string) => fetch(base + route, {
      method: "POST",
      headers: { "content-type": "application/json", "x-nasqo-csrf": "1" },
      body: Buffer.from(body),
    });

    try {
      const entry = { accountId: account.id, accountName: account.name,
        kind: "voucher", direction: "debit", payment: "balance",
        currency: "ريال", entryDate: "2026-11-01" };
      const valid = await send("/ledger",
        JSON.stringify({ entry: { ...entry, amount: "١٢٫٥٠" } }));
      assert.equal(valid.status, 201, await valid.clone().text());
      const persisted = (await valid.json() as { entry: { id: string } }).entry;
      assert.equal(db.prepare("SELECT amount FROM ledger_entries WHERE id = ?")
        .get(persisted.id)?.amount, 12.5);
      const baseline = captureWorkspaceSnapshot(db, workspaceId);

      const moneyCases = [
        ["ambiguous-comma", '"1,23"'],
        ["inner-space", '"1 2"'],
        ["hexadecimal", '"0x10"'],
        ["empty-required", '""'],
        ["unsafe-string-magnitude", '"90071992547409.91"'],
        ["lossy-json-number", '90071992547409.91'],
        ["huge-exponent", '1e309'],
        ["underflowed-exponent", '1e-400'],
      ] as const;
      for (const [label, raw] of moneyCases) {
        const body = '{"entry":' + JSON.stringify(entry).slice(0, -1) +
          ',"amount":' + raw + '}}';
        const response = await send("/ledger", body);
        assert.equal(response.status, 400, label + " " + await response.clone().text());
        assert.deepEqual(captureWorkspaceSnapshot(db, workspaceId), baseline,
          label + " modified financial snapshot");
      }
      for (const [label, currency] of [
        ["negative-rate", { name: "QA Neg", ratePrimary: "-1" }],
        ["malformed-rate", { name: "QA Comma", ratePrimary: "1,23" }],
        ["zero-rate", { name: "QA Zero", ratePrimary: 0 }],
      ] as const) {
        const response = await send("/currencies", JSON.stringify({ currency }));
        assert.equal(response.status, 400, label + " " + await response.clone().text());
        assert.deepEqual(captureWorkspaceSnapshot(db, workspaceId), baseline, label);
      }

      verifyIntegrity(db);
      const opened = reopen();
      verifyIntegrity(opened);
      assert.deepEqual(captureWorkspaceSnapshot(opened, workspaceId), baseline,
        "rejected HTTP requests modified durable storage after SQLite reopen");
      assert.equal(opened.prepare("SELECT amount FROM ledger_entries WHERE id = ?")
        .get(persisted.id)?.amount, 12.5);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });
});

test("ACC-001 checksum-consistent restore refuses invalid opening amount after SQLite restart", async () => {
  await isolatedDb("restore-reopen", ({ db, reopen }) => {
    const account = upsertAccountRow(db, workspaceId, {
      name: "QA protected history", category: "clients", currency: "ريال",
      openingBalance: 12.3456,
    });
    const before = captureWorkspaceSnapshot(db, workspaceId);
    const backup = exportWorkspaceJsonBackup(db, workspaceId);
    const tables = structuredClone(backup.sqliteSnapshot.tables);
    const row = tables.accounts.find(record => record.id === account.id);
    assert(row, "authoritative fixture must contain protected account");
    row.opening_balance = "1,23";
    const modified = { ...backup, sqliteSnapshot: snapshotFromTables(tables) };
    assert.throws(() => restoreUnifiedJsonBundle(db, workspaceId, modified));
    assert.deepEqual(captureWorkspaceSnapshot(db, workspaceId), before);
    const opened = reopen();
    verifyIntegrity(opened);
    assert.deepEqual(captureWorkspaceSnapshot(opened, workspaceId), before);
    assert.equal(opened.prepare("SELECT opening_balance FROM accounts WHERE id = ?")
      .get(account.id)?.opening_balance, 12.3456);
  });
});

test("ACC-001 client backup inspection rejects lossy number yet accepts valid historical micro-rate", () => {
  const raw = (token: string) => new TextEncoder().encode(
    '{"format":"nasqo-pro-erp-backup","version":2,' +
    '"workspace":{"companyName":"QA history"},"accounts":[{"id":"a"}],"warehouses":[],' +
    '"ledger":[{"id":"e","exchangeRate":' + token + '}]}',
  );
  for (const token of ["90071992547409.91", "1e-400", "0.10000000000000001"]) {
    assert.equal(inspectBackupBytes(raw(token), "history.json").kind, "invalid-json", token);
  }
  const valid = inspectBackupBytes(raw("1e-5"), "history.json");
  assert.equal(valid.kind, "json");
  if (valid.kind === "json") {
    assert.equal((valid.payload.ledger?.[0] as { exchangeRate: number }).exchangeRate, 0.00001);
  }
});

test("ACC-001 React financial forms distinguish invalid/empty from zero and preserve historical rate policy", () => {
  for (const bad of ["", " ", "1,23", "1 2", "0x10", "1e4", "Infinity",
    "9007199254740993", "0.10000000000000001"]) {
    assert.equal(formNumber(bad, 2), null, bad);
  }
  assert.equal(formNumber("٠", 2), 0);
  assert.equal(formNumber("١٬٢٣٤٫٥٦", 2), 1234.56);
  assert.equal(exchangeQuote("50", "0.00001"), null,
    "interactive new exchange quote must not silently accept a sub-floor rate");
  assert.deepEqual(exchangeQuote("٥٠", "٠٫٠٠٠١"),
    { source: 50, rate: 0.0001, converted: 0.01 });
  assert.equal(invoiceOperands({ quantity: "1", price: "1,23" }, false), null);
});

test("ACC-001 Hybrid serialisation rejects nonfinite nested money before transport", async () => {
  const bridge = new NasqoHybridBridge();
  let transportCalls = 0;
  bridge.setTransportForTesting({ postMessage() { transportCalls++; } });
  for (const invalidAmount of [NaN, Infinity, -Infinity]) {
    await assert.rejects(() => bridge.invoke("createLedgerEntry", {
      workspaceId, payload: { accountId: "qa-account", accountName: "QA", amount: invalidAmount },
    }), (error: unknown) =>
      error instanceof HybridBridgeError && error.code === "VALIDATION_ERROR");
    assert.equal(transportCalls, 0);
  }
  bridge.resetForTesting();
  for (const token of ["90071992547409.91", "1e-400"]) {
    const response = '{"protocolVersion":"1.0.0","kind":"response",' +
      '"requestId":"req-fin-01","ok":true,"data":{"ledger":[{"amount":' + token + '}]}}';
    assert.equal(validateHybridInboundMessage(response).valid, false, token);
  }
  const historical = '{"protocolVersion":"1.0.0","kind":"response",' +
    '"requestId":"req-fin-02","ok":true,"data":{"ledger":[{"exchangeRate":1e-5}]}}';
  assert.equal(validateHybridInboundMessage(historical).valid, true);
});
