#!/usr/bin/env node
// PERF-001: fail closed on ANY FullBundle difference; no implicit normalization.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
export function diffExact(a,b,p='') {
  if (Object.is(a,b)) return [];
  if (typeof a!==typeof b || a===null || b===null || typeof a!=='object')
    return [{pointer:p||'/',before:a,after:b}];
  if (Array.isArray(a)!==Array.isArray(b))
    return [{pointer:p||'/',before:a,after:b}];
  return [...new Set([...Object.keys(a),...Object.keys(b)])].sort().flatMap(k=>{
    const pointer=p+'/'+k.replaceAll('~','~0').replaceAll('/','~1');
    if (!Object.hasOwn(a,k)||!Object.hasOwn(b,k))
      return [{pointer,before:a[k],after:b[k]}];
    return diffExact(a[k],b[k],pointer);
  });
}
export function verify(a,b) {
  const differences=diffExact(a,b);
  return {accepted:differences.length===0,differenceCount:differences.length,differences:differences.slice(0,100)};
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [baseline,optimized]=process.argv.slice(2);
  if (!baseline||!optimized) {
    console.error('Usage: node verify-fullbundle-equivalence.mjs baseline.json optimized.json');
    process.exit(2);
  }
  try {
    const result=verify(JSON.parse(fs.readFileSync(baseline,'utf8')),JSON.parse(fs.readFileSync(optimized,'utf8')));
    console.log(JSON.stringify(result,null,2));
    process.exit(result.accepted?0:1);
  } catch(e) { console.error(String(e)); process.exit(2); }
}
