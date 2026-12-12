// PERF-001 financial equivalence policy. The source's current time is not
// financial data; only the EXACT /stats/lastSyncedAt JSON pointer is exempt.
// Every other change, including other metadata and historical records, fails.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { diffExact } from './verify-fullbundle-equivalence.mjs';

const exactTimestamp = value => typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(Date.parse(value)).toISOString() === value;

export function evaluateFinancialParity(before, after) {
  const exactDifferences = diffExact(before,after);
  const permitted = exactDifferences.filter(d => d.pointer === '/stats/lastSyncedAt' &&
    exactTimestamp(d.before) && exactTimestamp(d.after));
  const unexpected = exactDifferences.filter(d => !permitted.includes(d));
  return {
    accepted: unexpected.length === 0,
    exactEquality: exactDifferences.length === 0,
    permittedNondeterministicMetadataPointer: '/stats/lastSyncedAt',
    permittedMetadataDifferences: permitted.length,
    unexpectedDifferenceCount: unexpected.length,
    unexpectedDifferences: unexpected.slice(0,100),
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [baseline,candidate]=process.argv.slice(2);
  if (!baseline || !candidate) {console.error('Usage: node verify-fullbundle-financial-parity.mjs before.json after.json');process.exit(2);}
  try {
    const result=evaluateFinancialParity(JSON.parse(fs.readFileSync(baseline,'utf8')),JSON.parse(fs.readFileSync(candidate,'utf8')));
    console.log(JSON.stringify(result,null,2));
    process.exit(result.accepted?0:1);
  } catch(error) {console.error(String(error));process.exit(2);}
}
