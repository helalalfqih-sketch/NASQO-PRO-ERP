import test from 'node:test';
import assert from 'node:assert/strict';
import {sumUnverifiedInventoryEstimate} from '../src/utils/balanceSheetInventoryEstimate.ts';
const row={id:'a',currencyCode:'ريال',quantityUnverified:true,remainingValue:100};
test('an explicit unavailable historical cost cannot reappear as a numeric summary',()=>{
  assert.equal(sumUnverifiedInventoryEstimate([{...row,costAvailability:'unavailable'}],new Set(['a']),'ريال'),undefined);
});
test('unavailable takes precedence over stale estimated values, including zero',()=>{
  for(const estimatedRemainingValue of [0,20]) assert.equal(sumUnverifiedInventoryEstimate([
    {...row,costAvailability:'unavailable',balanceBasis:'historical',estimatedRemainingValue},
  ],new Set(['a']),'ريال'),undefined);
});
test('verified zero and other currencies retain their previous semantics',()=>{
  assert.equal(sumUnverifiedInventoryEstimate([{...row,costAvailability:'verified',remainingValue:0},
    {...row,id:'b',currencyCode:'دولار',costAvailability:'unavailable'}],new Set(['a','b']),'ريال'),0);
});
