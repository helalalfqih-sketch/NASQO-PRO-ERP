import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const [out, head] = process.argv.slice(2);
assert.match(head, /^[a-f0-9]{40}$/);
const baseline = '65a58f1a3eca5431491f1ba8c9cc868cd081ba68';
assert.notEqual(head,baseline);
const delta = (a,b) => +(100*(b/a-1)).toFixed(1);
const summaries = [];
for (const n of [10000,50000,100000]) {
  const [before,after] = ['before','candidate'].map(tag =>
    JSON.parse(readFileSync(path.join(out,tag+'-'+n+'.json'))));
  assert.equal(before.head,baseline);
  assert.equal(after.head,head);
  for (const key of ['mode','cpu','os','node','sqlite','n','dataset','expectedDebitMinor']) {
    assert.deepEqual(before[key],after[key],key);
  }
  assert.equal(before.n,n);
  for (const run of [before,after]) {
    assert.equal(run.mode,'backend-node-sqlite');
    assert.equal(run.writes,0);
    assert.equal(run.foreignKeyErrors,0);
    assert.equal(run.integrity,'ok');
    assert.equal(run.reopened,true);
    assert.equal(run.dataset.length,3);
    for (const digest of run.dataset) assert.match(digest,/^[a-f0-9]{64}$/);
    const expected = {YER:0,USD:0};
    for (let i=0;i<n;++i) expected[i%5?'YER':'USD'] += 111+i%103;
    assert.deepEqual(run.expectedDebitMinor,expected);
    assert.ok(run.cpu && run.os && run.node && run.sqlite);
  }
  for (const key of ['projection','trial']) {
    const a=before[key], b=after[key];
    assert.equal(a.sha256,b.sha256,key);
    const count = key==='projection'?9:5;
    for (const r of [a,b]) {
      assert.match(r.sha256,/^[a-f0-9]{64}$/);
      assert.ok(Number.isSafeInteger(r.peakRssKiB) && r.peakRssKiB>0);
      assert.ok(Number.isFinite(r.coldMs) && r.coldMs>0);
      assert.equal(r.samplesMs.length,count);
      assert.ok(r.samplesMs.every(x=>Number.isFinite(x)&&x>0));
      const sorted = [...r.samplesMs].sort((x,y)=>x-y);
      assert.equal(r.medianMs,sorted[Math.floor(count/2)]);
      assert.equal(r.p95Ms,sorted[Math.ceil(count*.95)-1]);
    }
    summaries.push({n,key,first:[a.coldMs,b.coldMs],median:[a.medianMs,b.medianMs],p95:[a.p95Ms,b.p95Ms],
      peakKiB:[a.peakRssKiB,b.peakRssKiB],medianDeltaPct:delta(a.medianMs,b.medianMs),
      p95DeltaPct:delta(a.p95Ms,b.p95Ms),rssDeltaPct:delta(a.peakRssKiB,b.peakRssKiB)});
  }
}
console.log(JSON.stringify({baseline,head,exact:true,summaries}));
