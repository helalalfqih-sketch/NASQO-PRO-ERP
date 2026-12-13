import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as zlib from 'node:zlib';
import test from 'node:test';

// This is a baseline-only root-cause witness, not an HTTP acceptance test.
// It executes the exact decode expression found in the pinned production route.
const source = readFileSync('server/sqliteApi.ts', 'utf8');
const match = source.match(/rawBuffer\s*=\s*(zlib\.gunzipSync\(rawBuffer\));/);
assert.ok(match, 'Pinned baseline unbounded expression must exist; never silently change witness');
const limit = 8 * 1024;
const runBaseline = (bytes) => vm.runInNewContext(match[1], {
  zlib, rawBuffer: bytes, MAX_CHUNKED_UPLOAD_BYTES: limit,
}, { timeout: 1000 });

test('baseline preserves valid small gzip bytes', () => {
  const plain = Buffer.from('NASQO synthetic ordinary backup');
  assert.deepEqual(runBaseline(zlib.gzipSync(plain)), plain);
});

test('baseline must reject decoded output above the configured small test budget', () => {
  // At most 8193 decoded bytes: no memory-stress/exploit payload or live service.
  const input = zlib.gzipSync(Buffer.alloc(limit + 1, 0x41));
  assert.throws(() => runBaseline(input), { code: 'ERR_BUFFER_TOO_LARGE' });
});
