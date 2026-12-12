import assert from 'node:assert/strict';
import {verify} from './verify-fullbundle-equivalence.mjs';
assert.equal(verify({meta:{same:true},financial:{amount:'1.23'}},{meta:{same:true},financial:{amount:'1.23'}}).accepted,true);
assert.equal(verify({financial:{amount:'1.23'}},{financial:{amount:'1.24'}}).accepted,false);
assert.equal(verify({a:[{x:1}]},{a:[{x:2}]}).differences[0].pointer,'/a/0/x');
assert.equal(verify({financial:{amount:2}},{financial:{amount:2},extra:1}).accepted,false);
assert.equal(verify({lastSyncedAt:'a'},{lastSyncedAt:'b'}).accepted,false);
console.log('PASS: 5/5 independent comparator self-tests');
