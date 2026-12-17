/** Exercise the real Flutter host and native spool against the isolated offline home fixture. */
import { _android, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import type { PrintState } from "../../src/hybrid/printer.ts";

const pkg = "com.indexesstore.nasqo_pro_erp";
const workspaceId = "local-erp-workspace";
const out = "test-results/print360-device";
const adb = (...args: string[]) => execFileSync("adb", args, {timeout:30000, maxBuffer:16*1024*1024});
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.match(adb("get-serialno").toString().trim(), /^emulator-\d+$/);
assert.equal(adb("shell", "getprop", "ro.kernel.qemu").toString().trim(), "1");

async function session(restart: boolean) {
  adb("shell", "am", "force-stop", pkg);
  adb("shell", "am", "start", "-W", "-n", pkg + "/.MainActivity");
  const [device] = await _android.devices({omitDriverInstall:true});
  try {
    const view = await device.webView({pkg}, {timeout:60000});
    const page = await view.page();
    await expect(page.getByTestId("home-freshness")).toContainText("محدّث من السجلات", {timeout:60000});
    const invoke = (command: string, data: Record<string,unknown> = {}) =>
      page.evaluate(({command, data, workspaceId}) => new Promise<PrintState>((resolve, reject) => {
        const w = window as any, prior = w.__nasqoHybridReceive;
        const requestId = "printer-qa-" + Date.now() + "-" + Math.random().toString(36).slice(2);
        const timer = setTimeout(() => { w.__nasqoHybridReceive = prior; reject(Error("timeout")); }, 20000);
        w.__nasqoHybridReceive = (raw: unknown) => {
          const r = typeof raw === "string" ? JSON.parse(raw) : raw as any;
          if (r.requestId !== requestId) return prior(raw);
          clearTimeout(timer);
          w.__nasqoHybridReceive = prior;
          if (r.ok) resolve(r.data); else reject(Error(r.error.message));
          return true;
        };
        (w.NasqoHome ?? w.NasqoFlutterBridge).postMessage(JSON.stringify({
          protocolVersion:"1.0.0", kind:"request", requestId, action:"printerAction",
          payload:{workspaceId, command, data},
        }));
      }), {command, data, workspaceId});
    const state = await invoke("status");
    assert.equal(state.profiles.length, 1);
    assert.equal(state.profiles[0].address, "1FC9:2016:d00000000");
    assert.equal(state.jobs.length, restart ? 1 : 0);
    if (!restart) {
      await assert.rejects(invoke("enqueue", {document:{id:"fake"}}), /الطباعة/);
      await assert.rejects(invoke("document", {id:"home-qa-debit", amount:2}), /الطباعة/);
      await assert.rejects(invoke("document", {id:"home-qa-credit"}), /طابعة/);
      assert.equal((await invoke("status")).jobs.length, 0);
      const added = await invoke("document", {id:"home-qa-debit"});
      assert.equal(added.duplicate, false);
      assert.equal(added.jobs.length,1);
      await expect.poll(async () => (await invoke("status")).jobs[0].state, {timeout:25000}).toBe("failed");
    }
    const [job] = (await invoke("status")).jobs;
    assert.equal(job.attempts,1);
    assert.equal(job.state,"failed");
    assert.match(job.error, /^USB_(DISCONNECTED|UNAVAILABLE)$/);
    assert.match(job.id,/^[a-f0-9-]{36}$/);
    const preview = await invoke("preview",{id:job.id,page:0});
    assert.equal(preview.pages,1);
    assert.match(preview.preview!, /^iVBOR/);
    const bytes=adb("exec-out","run-as",pkg,"cat","no_backup/nasqo-print-v1/"+job.id+".pdf");
    assert.equal(bytes.subarray(0,5).toString(),"%PDF-");
    writeFileSync(out+"/offline-invoice"+(restart?"-restart":"")+".png",Buffer.from(preview.preview!,"base64"));
    return {id:job.id, error:job.error, bytes};
  } finally { await device.close(); }
}
const initial = await session(false);
const restarted = await session(true);
assert.deepEqual(restarted,initial);
writeFileSync(out+"/offline-invoice.pdf", initial.bytes);
console.log("PRINT360_LIVE_BRIDGE_PASS",initial.error,"receipt retained, no automatic replay");
