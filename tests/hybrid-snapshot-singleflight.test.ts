import test from "node:test";
import assert from "node:assert/strict";
import { NasqoHybridBridge, HybridBridgeError } from "../src/hybrid/bridge.ts";
import { HYBRID_PROTOCOL_VERSION } from "../src/hybrid/contracts.ts";

const WORKSPACE = "local-erp-workspace";
type Request = { requestId: string; action: string; payload: Record<string, unknown> };

function instrumentedBridge() {
  const bridge = new NasqoHybridBridge();
  const sent: Request[] = [];
  bridge.setTransportForTesting({ postMessage(raw) { sent.push(JSON.parse(raw) as Request); } });
  const respond = (request: Request, data: unknown, ok = true) =>
    bridge.handleInbound({ protocolVersion: HYBRID_PROTOCOL_VERSION, kind: "response",
      requestId: request.requestId, action: request.action, ok,
      ...(ok ? {data} : {error:{code:"VALIDATION_ERROR",message:"بيانات خاطئة"}}) });
  return {bridge,sent,respond};
}
const payload = {workspaceId:WORKSPACE,forceRefresh:true} as const;
const options = {timeoutMs:1500};

test("same cold bootstrap + subscribed read sends one identical native snapshot and returns the same value", async() => {
  const h=instrumentedBridge();
  const start=h.bridge.invoke("getSnapshot",payload,options);
  const subscribed=h.bridge.invoke("getSnapshot",{...payload},options);
  assert.equal(h.sent.length,1,"Two identical inflight requests must not both materialize the SQLite snapshot");
  assert.equal(h.sent[0].action,"getSnapshot");
  assert.equal(h.respond(h.sent[0],{workspaceId:WORKSPACE,snapshotVersion:7}),true);
  const [a,b]=await Promise.all([start,subscribed]);
  assert.deepEqual(a,{workspaceId:WORKSPACE,snapshotVersion:7});
  assert.deepEqual(b,a);
  const later=h.bridge.invoke("getSnapshot",payload,options);
  assert.equal(h.sent.length,2,"Completed reads must not be cached across sequential refresh");
  h.respond(h.sent[1],{workspaceId:WORKSPACE,snapshotVersion:8});
  assert.deepEqual(await later,{workspaceId:WORKSPACE,snapshotVersion:8});
  h.bridge.resetForTesting();
});

test("different workspace, refresh flag and timeouts retain distinct request and acknowledgement identities", async() => {
  const h=instrumentedBridge();
  const a=h.bridge.invoke("getSnapshot",payload,options);
  const b=h.bridge.invoke("getSnapshot",{workspaceId:WORKSPACE,forceRefresh:false},options);
  const c=h.bridge.invoke("getSnapshot",{workspaceId:"synthetic-second-workspace",forceRefresh:true},options);
  const d=h.bridge.invoke("getSnapshot",payload,{timeoutMs:1600});
  assert.equal(h.sent.length,4);
  for(const [i,q] of h.sent.entries()) h.respond(q,{sample:i});
  assert.deepEqual(await Promise.all([a,b,c,d]),[{sample:0},{sample:1},{sample:2},{sample:3}]);
  h.bridge.resetForTesting();
});

test("a financial mutation between reads prevents sharing a potentially stale snapshot", async() => {
  const h=instrumentedBridge();
  const before=h.bridge.invoke("getSnapshot",payload,options);
  const write=h.bridge.invoke("saveAccount",{
    workspaceId:WORKSPACE,
    payload:{name:"حساب اصطناعي",category:"clients",currency:"ريال"},
  },{timeoutMs:1500});
  const after=h.bridge.invoke("getSnapshot",payload,options);
  assert.deepEqual(h.sent.map(x=>x.action),["getSnapshot","saveAccount","getSnapshot"]);
  h.respond(h.sent[1],{id:"account-new"});
  h.respond(h.sent[2],{snapshotVersion:2});
  h.respond(h.sent[0],{snapshotVersion:1});
  assert.deepEqual(await before,{snapshotVersion:1});
  assert.deepEqual(await write,{id:"account-new"});
  assert.deepEqual(await after,{snapshotVersion:2});
  h.bridge.resetForTesting();
});

test("snapshotUpdated invalidates an older in-flight read, including when it arrives after another read", async() => {
  const h=instrumentedBridge();
  const old=h.bridge.invoke("getSnapshot",payload,options);
  assert.equal(h.bridge.handleInbound({protocolVersion:HYBRID_PROTOCOL_VERSION,
    kind:"event",event:"snapshotUpdated",payload:{workspaceId:WORKSPACE}}),true);
  const refreshed=h.bridge.invoke("getSnapshot",payload,options);
  assert.equal(h.sent.length,2);
  h.respond(h.sent[1],{snapshotVersion:5});
  h.respond(h.sent[0],{snapshotVersion:3});
  assert.deepEqual(await old,{snapshotVersion:3});
  assert.deepEqual(await refreshed,{snapshotVersion:5});
  h.bridge.resetForTesting();
});

test("host rejection is shared without fake success, and the following attempt makes a fresh request", async() => {
  const h=instrumentedBridge();
  const a=h.bridge.invoke("getSnapshot",payload,options);
  const b=h.bridge.invoke("getSnapshot",payload,options);
  assert.equal(h.sent.length,1);
  h.respond(h.sent[0],null,false);
  for(const pending of [a,b])await assert.rejects(pending,
    (error:unknown)=>error instanceof HybridBridgeError && error.code==="VALIDATION_ERROR");
  const retry=h.bridge.invoke("getSnapshot",payload,options);
  assert.equal(h.sent.length,2);
  h.respond(h.sent[1],{snapshotVersion:9});
  assert.deepEqual(await retry,{snapshotVersion:9});
  h.bridge.resetForTesting();
});

test("timeout releases the shared read and a later retry does not reuse the timed-out request", async() => {
  const h=instrumentedBridge();
  const a=h.bridge.invoke("getSnapshot",payload,{timeoutMs:15});
  const b=h.bridge.invoke("getSnapshot",payload,{timeoutMs:15});
  assert.equal(h.sent.length,1);
  const failures=await Promise.allSettled([a,b]);
  assert.equal(failures.every(x=>x.status==="rejected"&&x.reason instanceof HybridBridgeError&&x.reason.code==="TIMEOUT"),true);
  const newAttempt=h.bridge.invoke("getSnapshot",payload,{timeoutMs:1500});
  assert.equal(h.sent.length,2);
  assert.equal(h.respond(h.sent[0],{snapshotVersion:1}),false,"late response cannot acknowledge a new request");
  h.respond(h.sent[1],{snapshotVersion:10});
  assert.deepEqual(await newAttempt,{snapshotVersion:10});
  h.bridge.resetForTesting();
});

test("response action mismatch cannot acknowledge a different pending native read", async () => {
  const h = instrumentedBridge();
  const pending = h.bridge.invoke("getSnapshot", payload, options);
  assert.equal(h.sent.length, 1);
  const bad = h.bridge.handleInbound({
    protocolVersion: HYBRID_PROTOCOL_VERSION, kind: "response",
    requestId: h.sent[0].requestId, action: "getCashboxesReport",
    ok: true, data: {snapshotVersion: 999},
  });
  assert.equal(bad, false, "an ACK for a different command cannot complete Home");
  assert.equal(h.respond(h.sent[0], {snapshotVersion: 17}), true);
  assert.deepEqual(await pending, {snapshotVersion: 17});
  h.bridge.resetForTesting();
});

test("mismatched ACK must not release the durable financial submission lock", async () => {
  const h = instrumentedBridge();
  const body = {workspaceId: WORKSPACE,
    payload: {name: "حساب اصطناعي", category: "clients", currency: "ريال"}};
  const pending = h.bridge.invoke("saveAccount", body, {dedupeKey: "synthetic-account-save", timeoutMs:1500});
  assert.equal(h.bridge.isFinancialOperationInFlight("synthetic-account-save"), true);
  assert.equal(h.sent.length, 1);
  assert.equal(h.bridge.handleInbound({
    protocolVersion: HYBRID_PROTOCOL_VERSION, kind: "response",
    requestId: h.sent[0].requestId, action: "getSnapshot",
    ok: true, data: {id: "wrong-command"},
  }), false);
  assert.equal(h.bridge.isFinancialOperationInFlight("synthetic-account-save"), true);
  await assert.rejects(
    () => h.bridge.invoke("saveAccount", body, {dedupeKey: "synthetic-account-save", timeoutMs:1500}),
    (error: unknown) => error instanceof HybridBridgeError && error.code === "DUPLICATE_REQUEST",
  );
  assert.equal(h.respond(h.sent[0], {id: "saved-account"}), true);
  assert.deepEqual(await pending, {id: "saved-account"});
  assert.equal(h.bridge.isFinancialOperationInFlight("synthetic-account-save"), false);
  h.bridge.resetForTesting();
});

test("legacy host responses without action remain compatible under strict request-id binding", async () => {
  const h = instrumentedBridge();
  const pending = h.bridge.invoke("getSnapshot", payload, options);
  assert.equal(h.bridge.handleInbound({
    protocolVersion: HYBRID_PROTOCOL_VERSION, kind: "response",
    requestId: "another-request", ok: true, data: {snapshotVersion: 111},
  }), false);
  assert.equal(h.bridge.handleInbound({
    protocolVersion: HYBRID_PROTOCOL_VERSION, kind: "response",
    requestId: h.sent[0].requestId, ok: true, data: {snapshotVersion: 12},
  }), true);
  assert.deepEqual(await pending, {snapshotVersion: 12});
  h.bridge.resetForTesting();
});
