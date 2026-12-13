import assert from 'node:assert/strict';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { decodeRestorePayload, MAX_RESTORE_BYTES, RestoreInputError } from '../server/restoreInput.ts';

const limit = 8192;
const expectInputError = (status: number, code: string) => (error: unknown) => {
  assert.ok(error instanceof RestoreInputError);
  assert.equal(error.status, status);
  assert.equal(error.code, code);
  return true;
};

test('restore bound preserves the existing 256 MiB raw upload ceiling', () => {
  assert.equal(MAX_RESTORE_BYTES, 256 * 1024 * 1024);
});
for (const [name, bytes] of [
  ['JSON with exact historical monetary text', Buffer.from('{"amount":"123.456789","price":0,"name":"سجل اصطناعي"}')],
  ['SQL text', Buffer.from("INSERT INTO synthetic VALUES ('00123','0.00001');")],
  ['SQLite byte header', Buffer.concat([Buffer.from('SQLite format 3\0'), Buffer.alloc(64)])],
] as const) {
  test('plain ' + name + ' is returned byte-for-byte without normalization', async () => {
    assert.deepEqual(await decodeRestorePayload(bytes, limit), bytes);
  });
  test('gzip ' + name + ' is returned byte-for-byte without normalization', async () => {
    assert.deepEqual(await decodeRestorePayload(gzipSync(bytes), limit), bytes);
  });
}

test('decoded output at the limit remains supported', async () => {
  const bytes = Buffer.alloc(limit, 0x41);
  assert.deepEqual(await decodeRestorePayload(gzipSync(bytes), limit), bytes);
  assert.deepEqual(await decodeRestorePayload(bytes, limit), bytes);
});

test('decoded output one byte above limit is rejected before parsing', async () => {
  await assert.rejects(decodeRestorePayload(gzipSync(Buffer.alloc(limit + 1, 0x41)), limit),
    expectInputError(413, 'RESTORE_TOO_LARGE'));
});

test('oversized plain input is rejected by the same explicit size policy', async () => {
  await assert.rejects(decodeRestorePayload(Buffer.alloc(limit + 1), limit),
    expectInputError(413, 'RESTORE_TOO_LARGE'));
});

test('concatenated gzip members preserve bytes below cap and share one cumulative cap', async () => {
  const first = Buffer.alloc(limit / 2, 0x41);
  const second = Buffer.alloc(limit / 2, 0x42);
  assert.deepEqual(await decodeRestorePayload(Buffer.concat([gzipSync(first), gzipSync(second)]), limit),
    Buffer.concat([first, second]));
  await assert.rejects(decodeRestorePayload(Buffer.concat([gzipSync(first), gzipSync(second), gzipSync(Buffer.from('x'))]), limit),
    expectInputError(413, 'RESTORE_TOO_LARGE'));
});

test('corrupt gzip checksum is rejected, never returned as a successful backup', async () => {
  const bytes = gzipSync(Buffer.from('Synthetic backup'));
  bytes[bytes.length - 8] ^= 0x01;
  await assert.rejects(decodeRestorePayload(bytes, limit), expectInputError(400, 'RESTORE_GZIP_INVALID'));
});

test('truncated and malformed gzip inputs are rejected', async () => {
  const bytes = gzipSync(Buffer.from('Synthetic backup'));
  for (const bad of [bytes.subarray(0, bytes.length - 1), Buffer.from([0x1f, 0x8b, 0x00])]) {
    await assert.rejects(decodeRestorePayload(bad, limit), expectInputError(400, 'RESTORE_GZIP_INVALID'));
  }
});

test('empty ordinary and empty expanded backups are rejected', async () => {
  for (const bytes of [Buffer.alloc(0), gzipSync(Buffer.alloc(0))]) {
    await assert.rejects(decodeRestorePayload(bytes, limit), expectInputError(400, 'RESTORE_EMPTY'));
  }
});

test('nested gzip is not recursively expanded or silently reinterpreted', async () => {
  const inner = gzipSync(Buffer.from('Synthetic backup'));
  assert.deepEqual(await decodeRestorePayload(gzipSync(inner), limit), inner);
});

test('invalid internal limits cannot disable or enlarge the production cap', async () => {
  for (const cap of [0, -1, NaN, Infinity, 1.5, MAX_RESTORE_BYTES + 1]) {
    await assert.rejects(decodeRestorePayload(Buffer.from('a'), cap), RangeError);
  }
});
