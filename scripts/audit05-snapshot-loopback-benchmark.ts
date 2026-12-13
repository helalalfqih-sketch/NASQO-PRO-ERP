/**
 * AUDIT-05 measured JS/bridge loopback: not an Android/SQLite/Profile benchmark.
 *
 * A baseline and a candidate are run in separate Node processes on the same
 * CI runner with the exact bridge source swapped by the workflow. The mock
 * host performs JSON serialization and deserialization for each actual RPC.
 * Its purpose is to measure duplicate transport work while preserving
 * exact synthetic data, not to claim a production performance improvement.
 */
import fs from "node:fs";
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { NasqoHybridBridge } from "../src/hybrid/bridge.ts";
import { HYBRID_PROTOCOL_VERSION } from "../src/hybrid/contracts.ts";

const argv = process.argv.slice(2);
const phaseAt = argv.indexOf("--phase");
const outAt = argv.indexOf("--output");
if (phaseAt < 0 || outAt < 0 || !argv[phaseAt + 1] || !argv[outAt + 1])
  throw Error("usage: --phase baseline|candidate --output PATH");
const phase = argv[phaseAt + 1], outfile = argv[outAt + 1];
if (!["baseline","candidate"].includes(phase)) throw Error("unsupported phase");

const sizes = [10_000, 50_000, 100_000];
const percentages = [0, 5];
const samples = 5;
const warmups = 1;
const sha256 = (data: string) => createHash("sha256").update(data, "utf8").digest("hex");
const middle = (input: number[]) => {
  const sorted = [...input].sort((a, b) => a - b);
  return {p50Ms: sorted[Math.floor((sorted.length - 1) * 0.50)],p95Ms: sorted[Math.ceil(sorted.length * .95) - 1]};
};
function fixture(n: number, unverified: number) {
  const inventory: Record<string,unknown>[] = [];
  let totalQty = 0n, verifiedValueMinor = 0n, unverifiedCount = 0;
  for (let i = 0; i < n; i++) {
    const qty = (i % 17) + 1, unitCostMinor = (i % 103) + 111;
    const pending = unverified === 5 && i % 20 === 0;
    if (pending) unverifiedCount++;
    totalQty += BigInt(qty);
    if (!pending) verifiedValueMinor += BigInt(qty) * BigInt(unitCostMinor);
    inventory.push({
      id: "synthetic-stock-" + i, warehouseId: "test-warehouse-" + (i%8),
      name: "صنف اصطناعي " + i, unit: "حبة", currencyCode: "ريال",
      quantity:qty, avgCost:unitCostMinor/100, quantityUnverified:pending,
      valuationMinor: pending ? null : qty * unitCostMinor,
    });
  }
  const accounts = Array.from({length:Math.max(1,Math.floor(n/50))},(_,i)=>({
    id:"a"+i,accountName:"حساب اختباري "+i,category:"clients",currency:"ريال",codeNumber:i+1,
  }));
  const ledger = Array.from({length:Math.floor(n/10)},(_,i)=>({
    id:"doc-"+i,accountId:"a"+(i%accounts.length),currency:"ريال",
    entryDate:"2026-12-12",amount:(i%313)+1,kind:"voucher",direction:i%2?"debit":"credit",
    postingStatus:"posted",deleted:false,
  }));
  const snapshot = {workspaceId:"local-erp-workspace",
    workspace:{id:"local-erp-workspace",ownerId:"local-erp-workspace",companyName:"بيانات اصطناعية",defaultCurrency:"ريال"},
    snapshotVersion:1,currencies:[],accountGroups:[],accounts,cashboxes:[],ledger,
    warehouses:Array.from({length:8},(_,i)=>({id:"test-warehouse-"+i,name:"مخزن "+i})),inventory};
  return {snapshot,totals:{inventoryCount:n,unverifiedCount,quantity:totalQty.toString(),
    verifiedValueMinor:verifiedValueMinor.toString(),ledgerCount:ledger.length,
    accountsCount:accounts.length}};
}
type BenchResult = {durationMs:number;hostRequests:number;nativeEquivalentTransportBytes:number;
  maximumMessageBytes:number;nodeHostRssMiB:number;retainedDigest:string};
async function onePair(snapshot: unknown): Promise<BenchResult> {
  const bridge = new NasqoHybridBridge();
  let requests = 0, bytes=0, maximum=0;
  bridge.setTransportForTesting({
    postMessage(raw: string) {
      requests++;
      const req = JSON.parse(raw) as {action:string;requestId:string};
      // The mock models serialization + JSON parse on a local host boundary;
      // it has no SQLite reads, no actual Flutter and no WebView timing.
      const response = JSON.stringify({protocolVersion:HYBRID_PROTOCOL_VERSION,
        kind:"response",requestId:req.requestId,action:req.action,ok:true,data:snapshot});
      const length = Buffer.byteLength(response);
      bytes += length;
      maximum = Math.max(maximum,length);
      const received = JSON.parse(response);
      queueMicrotask(() => {bridge.handleInbound(received);});
    },
  });
  const started=performance.now();
  const a=bridge.invoke("getSnapshot",{workspaceId:"local-erp-workspace",forceRefresh:true},{timeoutMs:120_000});
  const b=bridge.invoke("getSnapshot",{workspaceId:"local-erp-workspace",forceRefresh:true},{timeoutMs:120_000});
  const [first,second]=await Promise.all([a,b]);
  const durationMs=performance.now()-started;
  const hash1=sha256(JSON.stringify(first)),hash2=sha256(JSON.stringify(second));
  if (hash1!==hash2)throw Error("Financial/historical synthetic content differed between concurrent callers");
  bridge.resetForTesting();
  return {durationMs,hostRequests:requests,nativeEquivalentTransportBytes:bytes,
    maximumMessageBytes:maximum,nodeHostRssMiB:process.memoryUsage().rss/1048576,
    retainedDigest:hash1};
}
const observations=[];
for(const n of sizes)for(const pct of percentages){
  const {snapshot,totals}=fixture(n,pct);
  const independentDigest=sha256(JSON.stringify(snapshot));
  for(let i=0;i<warmups;i++)await onePair(snapshot);
  const runs:BenchResult[]=[];
  for(let i=0;i<samples;i++){
    const observation=await onePair(snapshot);
    if(observation.retainedDigest!==independentDigest)
      throw Error("Baseline / candidate snapshot bytes diverged from independent synthetic fixture");
    runs.push(observation);
  }
  const reqCounts=[...new Set(runs.map(r=>r.hostRequests))];
  if (reqCounts.length!==1 || reqCounts[0] !== (phase==="baseline"?2:1))
    throw Error("Actual bridge request count does not match the expected baseline/candidate behavior");
  const durations=runs.map(r=>r.durationMs);
  const summary=middle(durations);
  observations.push({inventoryRows:n,unverifiedQuantityPercent:pct,samples,warmups,
    ...summary,perSampleMs:durations,bridgeRpcPerPair:reqCounts[0],
    serializedMessageBytesPerPair:runs.map(r=>r.nativeEquivalentTransportBytes),
    maxMessageBytes:runs[0].maximumMessageBytes,
    peakNodeHostRssMiB:Math.max(...runs.map(r=>r.nodeHostRssMiB)),
    actualNativeMemoryMiB:null,actualWebviewMemoryMiB:null,
    actualSqliteQueryCount:null,actualColdStartMs:null,actualWarmStartMs:null,
    actualFirstUsableScreenMs:null,actualFrameTimingMs:null,
    actualAccountSelectorMs:null,actualSearchLatencyMs:null,
    observedPhysicalANR:null,observedInstalledFreeze:null,
    syntheticFinancialOracle:totals,rawSnapshotSHA256:independentDigest,
    allCallerOutputsExact:true});
  process.stderr.write(phase+" "+n+" "+pct+"%: "+reqCounts[0]+" request(s), host p50="+summary.p50Ms.toFixed(2)+" ms\n");
}
fs.writeFileSync(outfile,JSON.stringify({phase,sourceHead:process.env.GITHUB_SHA??"LOCAL_UNVERIFIED",
  environment:{node:process.version,platform:process.platform,arch:process.arch},
  method:"same CI runner, no native, deterministic JS loopback, per scenario one warmup + five samples",
  sourceUsed:"src/hybrid/bridge.ts",baselineSourceSHA:"4001cbcae9700e0a0445cdefca27bcb046de5f18",
  physicalProfileAcceptance:"NOT_TESTED",realInstalledAndroidAcceptance:"NOT_TESTED",
  independentFinancialAcceptance:"NOT_TESTED",
  scenarios:observations},null,2)+"\n");
