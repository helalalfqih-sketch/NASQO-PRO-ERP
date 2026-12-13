import assert from "node:assert/strict";
import { test } from "node:test";
import { HybridSnapshotReader } from "../src/hybrid/snapshotDelta.ts";

const workspaceId = "local-erp-workspace";
const revision = "a".repeat(64);
const nextRevision = "b".repeat(64);
const request = { workspaceId, forceRefresh: true, timeoutMs: 1500 };
const snapshot = (amount = 12.34, capability = true): any => ({
  workspaceId, workspace: { id: workspaceId, ownerId: workspaceId },
  currencies: [], accountGroups: [], accounts: [{ id: "account-1", currency: "ريال" }],
  cashboxes: [], ledger: [{ id: "posted-1", amount, currency: "ريال", journalLines: [
    { accountId: "account-1", debitMinor: 1234, creditMinor: 0 },
    { accountId: "account-2", debitMinor: 0, creditMinor: 1234 },
  ] }], warehouses: [], inventory: [], capabilities: { incrementalSnapshotRead: capability },
});
const full = (value = snapshot(), token = revision) => ({ workspaceId, revision: token, unchanged: false, snapshot: value });
const same = (token = revision) => ({ workspaceId, revision: token, unchanged: true });
const deferred = () => { let resolve!: (v: unknown) => void; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

test("legacy hosts receive only the original command and timeout/payload semantics", async () => {
  const calls: any[] = [];
  const reader = new HybridSnapshotReader(async (...args) => { calls.push(args); return snapshot(12.34, false); });
  await reader.read(request); await reader.read(request);
  assert.deepEqual(calls, [0, 1].map(() => ["getSnapshot", { workspaceId, forceRefresh: true }, { timeoutMs: 1500 }]));
});

test("advertised native revision permits a zero delta with exact immutable financial values", async () => {
  const calls: any[] = [];
  const responses = [snapshot(), full(), same()];
  const reader = new HybridSnapshotReader(async (...args) => { calls.push(args); return responses.shift(); });
  reader.observeAppliedSnapshot(await reader.read(request));
  const initial = await reader.read(request);
  reader.observeAppliedSnapshot(initial);
  initial.ledger[0].amount = 999; // A consuming screen must not poison the cache.
  const reused = await reader.read(request);
  assert.deepEqual(reused, snapshot());
  assert.deepEqual(calls[2], ["getSnapshotDelta", { workspaceId, forceRefresh: true, knownRevision: revision }, { timeoutMs: 1500 }]);
  assert.equal(reused.ledger[0].amount, 12.34);
});

test("changed database snapshot replaces the cache without dropping original financial fields", async () => {
  const updated = snapshot(99.99);
  const responses = [snapshot(), full(), full(updated, nextRevision), same(nextRevision)];
  const reader = new HybridSnapshotReader(async () => responses.shift());
  await reader.read(request); await reader.read(request);
  assert.deepEqual(await reader.read(request), updated);
  assert.deepEqual(await reader.read(request), updated);
});

test("only explicit unsupported optional action falls back, preserving legacy valid reads", async () => {
  const actions: string[] = [];
  const reader = new HybridSnapshotReader(async action => {
    actions.push(action);
    if (action === "getSnapshotDelta") throw { code: "UNAUTHORIZED_ACTION" };
    return snapshot();
  });
  await reader.read(request); await reader.read(request); await reader.read(request);
  assert.deepEqual(actions, ["getSnapshot", "getSnapshotDelta", "getSnapshot", "getSnapshot"]);
});

test("native failure/timeout/invalid data never silently downgrades or publishes cached values", async () => {
  for (const code of ["TIMEOUT", "VALIDATION_ERROR", "SERVICE_UNAVAILABLE"]) {
    const actions: string[] = [];
    const reader = new HybridSnapshotReader(async action => { actions.push(action); if (action === "getSnapshot") return snapshot(); throw { code }; });
    await reader.read(request);
    await assert.rejects(reader.read(request), (e: any) => e.code === code);
    assert.deepEqual(actions, ["getSnapshot", "getSnapshotDelta"]);
  }
});

test("unsolicited unchanged, wrong revision/workspace, incomplete snapshot and injected fields reject", async () => {
  for (const bad of [same(), { ...full(), workspaceId: "foreign" }, { ...full(), revision: "bad" },
    { ...full(), snapshot: { ...snapshot(), workspaceId: "foreign" } },
    { ...full(), snapshot: { ...snapshot(), ledger: null } },
    { ...full(), sql: "SELECT secret" }]) {
    const responses = [snapshot(), bad];
    const reader = new HybridSnapshotReader(async () => responses.shift());
    await reader.read(request);
    await assert.rejects(reader.read(request));
  }
  const responses = [snapshot(), full(), same(nextRevision)];
  const reader = new HybridSnapshotReader(async () => responses.shift());
  await reader.read(request); await reader.read(request);
  await assert.rejects(reader.read(request));
});

test("host/mutation snapshot invalidation rejects an older in-flight refresh and clears its token", async () => {
  const pending = deferred();
  const calls: any[] = [];
  const responses: any[] = [snapshot(), full(), pending.promise, full(snapshot(18), nextRevision)];
  const reader = new HybridSnapshotReader(async (...args) => { calls.push(args); return responses.shift(); });
  await reader.read(request); await reader.read(request);
  const old = reader.read(request); const rejected = assert.rejects(old, /تغيّرت البيانات/);
  reader.observeAppliedSnapshot(snapshot(18));
  pending.resolve(same()); await rejected;
  assert.equal((await reader.read(request)).ledger[0].amount, 18);
  assert.equal(calls[3][1].knownRevision, undefined);
});

test("out-of-order completed refresh cannot replace a later accepted snapshot", async () => {
  const older = deferred(), newer = deferred();
  const responses: any[] = [snapshot(), older.promise, newer.promise, same(nextRevision)];
  const reader = new HybridSnapshotReader(async () => responses.shift());
  await reader.read(request);
  const a = reader.read(request), rejected = assert.rejects(a, /تغيّرت البيانات/);
  const b = reader.read(request);
  newer.resolve(full(snapshot(20), nextRevision)); assert.equal((await b).ledger[0].amount, 20);
  older.resolve(full()); await rejected;
  assert.equal((await reader.read(request)).ledger[0].amount, 20);
});

test("cancellation rejects immediately and never installs a late result or loses known state", async () => {
  const pending = deferred(); const responses: any[] = [snapshot(), full(), pending.promise, same()];
  const reader = new HybridSnapshotReader(async () => responses.shift());
  await reader.read(request); await reader.read(request);
  const controller = new AbortController();
  const cancelled = reader.read({ ...request, signal: controller.signal });
  const rejected = assert.rejects(cancelled, { name: "AbortError" });
  controller.abort(); await rejected;
  pending.resolve(full(snapshot(777), nextRevision));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await reader.read(request)).ledger[0].amount, 12.34);
});

test("invalid workspace, non-finite timeout and already aborted requests cause zero bridge calls", async () => {
  let calls = 0; const reader = new HybridSnapshotReader(async () => { calls++; return snapshot(); });
  await assert.rejects(reader.read({ ...request, workspaceId: "foreign" }));
  await assert.rejects(reader.read({ ...request, timeoutMs: NaN }));
  await assert.rejects(reader.read({ ...request, timeoutMs: Infinity }));
  const controller = new AbortController(); controller.abort();
  await assert.rejects(reader.read({ ...request, signal: controller.signal }), { name: "AbortError" });
  assert.equal(calls, 0);
});
