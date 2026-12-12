import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requireSqliteAccess, sqliteLogin, sqliteStatus, validateSqliteProductionConfig } from '../server/sqliteAccess.ts';
import { closeSqliteDb, getSqliteDb } from '../server/sqliteDb.ts';

function setup(t, config = {}) {
  const original = process.env;
  process.env = { ...original };
  for (const name of Object.keys(process.env)) {
    if (name.startsWith('NASQO_SQLITE_') || name === 'K_SERVICE') delete process.env[name];
  }
  Object.assign(process.env, { NODE_ENV: 'production' }, config);
  t.after(() => { closeSqliteDb(); process.env = original; });
}
function request(local, method = 'GET', headers = {}) {
  const values = { host: local ? 'localhost:3000' : 'example.test', ...headers };
  return { socket: { remoteAddress: local ? '127.0.0.1' : '192.0.2.1' }, method, get: key => values[key] };
}
function check(req, handler = requireSqliteAccess) {
  const res = { code: 200, status(code) { this.code = code; return this; }, json() {}, setHeader() {} };
  handler(req, res, () => { res.code = 204; });
  return res.code;
}
const credentials = {
  NASQO_SQLITE_ADMIN_PASSWORD: 'synthetic-test-password',
  NASQO_SQLITE_SESSION_SECRET: 'independent-synthetic-session-secret',
};

for (const profile of [
  { NODE_ENV: 'development', K_SERVICE: 'example' },
  { NODE_ENV: 'production', K_SERVICE: 'example' },
  { NODE_ENV: 'production' },
]) {
  test('missing credentials stop startup and deny reads and writes ' + JSON.stringify(profile), t => {
    setup(t, profile);
    for (const local of [false, true]) {
      assert.deepEqual(sqliteStatus(request(local)), { mode: 'unconfigured', authenticated: false });
      assert.equal(check(request(local)), 503);
      assert.equal(check(request(local, 'POST', { 'x-nasqo-csrf': '1' })), 503);
    }
    assert.throws(validateSqliteProductionConfig, /password/i);
    assert.throws(() => getSqliteDb(':memory:'), /NASQO_SQLITE_PATH/);
  });
}

test('invalid credentials or public origin fail closed', t => {
  setup(t);
  for (const overrides of [
    { NASQO_SQLITE_ADMIN_PASSWORD: ' '.repeat(15) },
    { NASQO_SQLITE_SESSION_SECRET: ' '.repeat(35) },
    { NASQO_SQLITE_SESSION_SECRET: 'too-short' },
    { NASQO_SQLITE_PUBLIC_ORIGIN: 'invalid origin' },
    { NASQO_SQLITE_PUBLIC_ORIGIN: 'https://example.test' },
    { NASQO_SQLITE_PUBLIC_ORIGIN: 'https://example.test/path', NASQO_SQLITE_SECURE_COOKIE: '1' },
  ]) {
    Object.assign(process.env, credentials, overrides);
    assert.throws(validateSqliteProductionConfig);
    assert.equal(check(request(false)), 503);
  }
});

test('a production admin session is required even on loopback and only trusted writes reach login', t => {
  setup(t, { ...credentials, NASQO_SQLITE_PUBLIC_ORIGIN: 'https://example.test', NASQO_SQLITE_SECURE_COOKIE: '1' });
  validateSqliteProductionConfig();
  for (const local of [true, false]) {
    assert.deepEqual(sqliteStatus(request(local)), { mode: 'password', authenticated: false });
    assert.equal(check(request(local)), 401);
    const trusted = request(local, 'POST', { origin: 'https://example.test' });
    assert.equal(check(trusted), 401);
    assert.equal(check({ ...trusted, body: { password: credentials.NASQO_SQLITE_ADMIN_PASSWORD } }, sqliteLogin), 200);
    for (const headers of [{ origin: 'http://example.test' }, { origin: 'https://another.test' }, {}]) {
      const untrusted = request(local, 'POST', headers);
      assert.equal(check(untrusted), 403);
      assert.equal(check(untrusted, sqliteLogin), 403);
    }
  }
});

test('local development with a loopback peer and a loopback host retains direct access', t => {
  setup(t, { NODE_ENV: 'development' });
  assert.equal(check(request(true)), 204);
  assert.equal(check(request(true, 'GET', { host: 'example.test' })), 503);
  assert.equal(check(request(false, 'GET', { host: 'localhost' })), 503);
});
