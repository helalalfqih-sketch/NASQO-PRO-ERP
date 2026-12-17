// Exercise the comparator only on disposable copies of the real benchmark.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [source, head] = process.argv.slice(2);
const dir = mkdtempSync(join(tmpdir(),'nasqo-oracle-'));
const script = fileURLToPath(new URL('compare-journal.mjs',import.meta.url));
const check = () => spawnSync(process.execPath,[script,dir,head],{encoding:'utf8'});
try {
  for (const n of [10000,50000,100000]) for (const tag of ['before','candidate']) {
    const name = tag+'-'+n+'.json';
    copyFileSync(join(source,name),join(dir,name));
  }
  assert.equal(check().status,0);
  const target = join(dir,'candidate-10000.json');
  const original = readFileSync(target,'utf8');
  const failures = [r=>r.writes=1, r=>r.integrity='failed', r=>r.foreignKeyErrors=1, r=>r.reopened=false,
    r=>r.projection.medianMs++, r=>r.trial.p95Ms++, r=>r.dataset[1]='', r=>r.projection.sha256='',
    r=>r.trial.samplesMs.pop(), r=>r.head='main'];
  for (const mutate of failures) {
    const row = JSON.parse(original);
    mutate(row);
    writeFileSync(target,JSON.stringify(row));
    const result = check();
    assert.equal(result.status,1);
    assert.match(result.stderr,/AssertionError/);
  }
  console.log('Corrupted evidence rejected:',failures.length);
} finally { rmSync(dir,{recursive:true,force:true}); }
