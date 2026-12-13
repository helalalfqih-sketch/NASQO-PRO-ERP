import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectBackupBytes } from '../src/utils/backupFormat.ts';

/**
 * ACC-002: original raw JSON token must be validated before any lossy Number
 * conversion in ordinary Web backup intake; already existing guard is reused.
 * This does not exercise encrypted/SQLite restore or native Android import.
 */
const backup = (token) =>
  new TextEncoder().encode('{"format":"nasqo-pro-erp-backup","version":2,' +
    '"workspace":{"companyName":"Synthetic only","defaultCurrency":"ريال"},' +
    '"accounts":[],"warehouses":[],"ledger":[{"amount":' + token + '}]}');

for (const token of ['90071992547409.91','12.5000000000000001','0.10000000000000001','1e-400','1e309']) {
  test('ACC-002: raw numeric backup token is rejected before JSON parse rounding: '+token,()=>{
    const r=inspectBackupBytes(backup(token),'synthetic.json');
    assert.equal(r.kind,'invalid-json');
    assert.match(r.reason,/دقة|قيمة رقمية/);
  });
}
for (const token of ['0','1.25','1e-3']) {
  test('ACC-002: compatible exact ordinary numeric token remains readable: '+token,()=>{
    const r=inspectBackupBytes(backup(token),'synthetic.json');
    assert.equal(r.kind,'json');
    assert.equal(r.payload.ledger[0].amount,Number(token));
  });
}
