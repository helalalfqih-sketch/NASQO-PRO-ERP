import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import express from 'express';
import { mountSqliteApi } from '../server/sqliteApi.ts';
import { getSqliteDb, closeSqliteDb, ensureEmptyWorkspace, DEFAULT_WORKSPACE_ID as workspace,
  upsertAccountRow, insertJournalEntryRow, exportWorkspaceJsonBackup, exportCleanSqliteSnapshotBytes } from '../server/sqliteDb.ts';
import { captureWorkspaceSnapshot } from '../server/workspaceSnapshot.ts';

const csrf = { 'x-nasqo-csrf': '1' };
const TTL = 15 * 60_000;
type Database = ReturnType<typeof getSqliteDb>;
type Context = {
  db: Database; dir: string; dbPath: string; base: string;
  post: (suffix: string, body?: unknown) => Promise<Response>;
  upload: (bytes: Buffer) => Promise<string>;
  staging: () => string[];
};

async function fixture(run: (context: Context) => Promise<void>) {
  closeSqliteDb();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nasqo-audit04-http-'));
  const stagingRoot = path.join(dir, 'staging');
  fs.mkdirSync(stagingRoot);
  const dbPath = path.join(dir, 'synthetic.sqlite');
  const changes: Record<string, string | undefined> = {
    NODE_ENV: 'development', K_SERVICE: undefined, NASQO_SQLITE_STRICT_PRODUCTION: undefined,
    NASQO_SQLITE_PATH: dbPath, NASQO_AUTO_BOOTSTRAP_SQL: '0', NASQO_SKIP_AUTO_SQL_IMPORT: '1', TMPDIR: stagingRoot,
  };
  const previous = Object.fromEntries(Object.keys(changes).map(key => [key, process.env[key]]));
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  let server: ReturnType<ReturnType<typeof express>['listen']> | undefined;
  try {
    const db = getSqliteDb(dbPath);
    ensureEmptyWorkspace(db, workspace, 'AUDIT04 synthetic business');
    const a = upsertAccountRow(db, workspace, {name:'Synthetic A',category:'clients',currency:'ريال'});
    const b = upsertAccountRow(db, workspace, {name:'Synthetic B',category:'clients',currency:'ريال'});
    insertJournalEntryRow(db, workspace, {entryDate:'2026-11-27',description:'AUDIT04 synthetic exact journal',
      idempotencyKey:'audit04-journal',lines:[{accountId:a.id,debit:12.34},{accountId:b.id,credit:12.34}]});
    const app = express();
    mountSqliteApi(app);
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve, reject) => { server!.once('listening', resolve); server!.once('error', reject); });
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const base = `http://127.0.0.1:${address.port}/api/db/workspace/${workspace}`;
    const post = (suffix: string, body: unknown = {}) => fetch(base + suffix, {
      method:'POST',headers:{...csrf,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(15000),
    });
    const upload = async (bytes: Buffer) => {
      const init = await post('/restore/upload/init');
      assert.equal(init.status, 201);
      const { uploadId } = await init.json() as {uploadId:string};
      const chunk = await fetch(`${base}/restore/upload/${uploadId}/chunk`, {
        method:'POST',headers:{...csrf,'Content-Type':'application/octet-stream'},body:bytes,signal:AbortSignal.timeout(15000),
      });
      assert.equal(chunk.status, 200, await chunk.text());
      return uploadId;
    };
    const staging = () => fs.readdirSync(stagingRoot).filter(name => name.startsWith('nasqo-chunked-'));
    await run({db,dir,dbPath,base,post,upload,staging});
  } finally {
    if (server) { const ended = new Promise<void>(resolve => server!.close(() => resolve())); server.closeAllConnections(); await ended; }
    closeSqliteDb();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    fs.rmSync(dir, {recursive:true,force:true});
  }
}

function state(db: Database) {
  assert.equal(db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  return captureWorkspaceSnapshot(db, workspace);
}
function unchanged(db: Database, before: ReturnType<typeof state>, caseName: string) {
  const after = state(db);
  assert.deepEqual(after, before);
  console.log('AUDIT04_STATE ' + JSON.stringify({case:caseName,before:before.sha256,after:after.sha256,
    unchanged:true,integrity:'ok',foreignKeyErrors:0}));
}

for (const compressed of [false, true]) {
  test(`HTTP ${compressed ? 'gzip' : 'ordinary'} JSON restore preserves exact snapshot and restart`, async () => fixture(async c => {
    const original = exportWorkspaceJsonBackup(c.db, workspace);
    upsertAccountRow(c.db, workspace, {name:'Transient synthetic card',category:'clients',currency:'ريال'});
    const preflight = await c.post('/restore/prepare');
    assert.equal(preflight.status, 200);
    const {token} = await preflight.json() as {token:string};
    const bytes = Buffer.from(JSON.stringify(original));
    const id = await c.upload(compressed ? gzipSync(bytes) : bytes);
    const result = await c.post(`/restore/upload/${id}/commit`, {kind:'json',restoreToken:token});
    assert.equal(result.status, 200, await result.text());
    assert.deepEqual(state(c.db), original.sqliteSnapshot);
    assert.deepEqual(c.staging(), []);
    closeSqliteDb();
    const reopened = getSqliteDb(c.dbPath);
    assert.deepEqual(state(reopened), original.sqliteSnapshot);
  }));
}

test('HTTP gzip SQLite inspection opens a real generated file without destination mutation', async () => fixture(async c => {
  const bytes = await exportCleanSqliteSnapshotBytes(c.db, path.join(c.dir, 'portable.sqlite'), workspace);
  const before = state(c.db);
  const id = await c.upload(gzipSync(bytes));
  const result = await c.post(`/restore/upload/${id}/commit`, {kind:'sqlite',mode:'inspect'});
  assert.equal(result.status, 200, await result.text());
  unchanged(c.db, before, 'sqlite-inspection');
  assert.deepEqual(c.staging(), []);
}));

test('HTTP malformed gzip, truncated and bad checksum fail closed and remove their temporary uploads', async () => fixture(async c => {
  const before = state(c.db);
  const valid = gzipSync(Buffer.from(JSON.stringify(exportWorkspaceJsonBackup(c.db, workspace))));
  const corrupt = Buffer.from(valid); corrupt[corrupt.length - 8] ^= 1;
  for (const [name, bytes] of [['malformed',Buffer.from([0x1f,0x8b,0x00])],['truncated',valid.subarray(0,valid.length - 1)],['checksum',corrupt]] as const) {
    const id = await c.upload(bytes);
    const result = await c.post(`/restore/upload/${id}/commit`, {kind:'json'});
    assert.equal(result.status, 400, await result.text());
    unchanged(c.db, before, name);
    assert.deepEqual(c.staging(), []);
    assert.equal((await c.post(`/restore/upload/${id}/commit`, {kind:'json'})).status, 404);
  }
}));

test('HTTP gzip restore without approval preserves all destination records and cleans staging', async () => fixture(async c => {
  const before = state(c.db);
  const id = await c.upload(gzipSync(Buffer.from(JSON.stringify(exportWorkspaceJsonBackup(c.db, workspace)))));
  const result = await c.post(`/restore/upload/${id}/commit`, {kind:'json'});
  assert.equal(result.status, 400, await result.text());
  unchanged(c.db, before, 'missing-approval');
  assert.deepEqual(c.staging(), []);
}));

for (const operation of ['chunk','commit'] as const) {
  test(`HTTP lease expiry is enforced on ${operation} without another initialization`, async () => fixture(async c => {
    const before = state(c.db);
    const id = await c.upload(Buffer.from(JSON.stringify(exportWorkspaceJsonBackup(c.db, workspace))));
    assert.equal(c.staging().length, 1);
    const now = Date.now;
    Date.now = () => now() + TTL + 1;
    try {
      const result = operation === 'commit'
        ? await c.post(`/restore/upload/${id}/commit`, {kind:'json'})
        : await fetch(`${c.base}/restore/upload/${id}/chunk`, {method:'POST',headers:{...csrf,'Content-Type':'application/octet-stream'},body:Buffer.from(' '),signal:AbortSignal.timeout(15000)});
      assert.equal(result.status, 404, 'expired lease must be unusable before parsing/restoring');
    } finally { Date.now = now; }
    unchanged(c.db, before, 'expired-' + operation);
    assert.deepEqual(c.staging(), []);
  }));
}

test('HTTP foreign workspace cannot consume another workspace upload', async () => fixture(async c => {
  const before = state(c.db);
  const id = await c.upload(Buffer.from(JSON.stringify(exportWorkspaceJsonBackup(c.db, workspace))));
  const foreign = c.base.replace(workspace, 'synthetic-other-workspace');
  const denied = await fetch(`${foreign}/restore/upload/${id}/commit`, {method:'POST',headers:{...csrf,'Content-Type':'application/json'},body:JSON.stringify({kind:'json'}),signal:AbortSignal.timeout(15000)});
  assert.equal(denied.status, 404);
  assert.equal(c.staging().length, 1, 'foreign request must not remove the valid owner lease');
  const own = await c.post(`/restore/upload/${id}/commit`, {kind:'json'});
  assert.equal(own.status, 400, 'original owner can still reach mandatory approval check');
  unchanged(c.db, before, 'foreign-workspace');
  assert.deepEqual(c.staging(), []);
}));

test('HTTP duplicate concurrent commit consumes one lease without duplicate records', async () => fixture(async c => {
  const original = exportWorkspaceJsonBackup(c.db, workspace);
  const {token} = await (await c.post('/restore/prepare')).json() as {token:string};
  const id = await c.upload(gzipSync(Buffer.from(JSON.stringify(original))));
  const responses = await Promise.all([1,2].map(() => c.post(`/restore/upload/${id}/commit`, {kind:'json',restoreToken:token})));
  assert.deepEqual(responses.map(r=>r.status).sort(), [200,404]);
  for (const response of responses) await response.text();
  assert.deepEqual(state(c.db), original.sqliteSnapshot);
  assert.deepEqual(c.staging(), []);
}));

test('HTTP untrusted write is rejected before staging creation', async () => fixture(async c => {
  const before = state(c.db);
  const response = await fetch(c.base + '/restore/upload/init', {method:'POST',headers:{Origin:'https://invalid.example'},signal:AbortSignal.timeout(15000)});
  assert.equal(response.status, 403);
  unchanged(c.db, before, 'untrusted-write');
  assert.deepEqual(c.staging(), []);
}));
