// Run on stdin inside the temporary CI container with an isolated SQLite volume.
import assert from 'node:assert/strict';

const root = 'http://127.0.0.1:3000';
const workspace = '/workspace/local-erp-workspace';
const call = (path, options) => fetch(root + '/api/db' + path, options);
function post(path, body, cookie = '', origin = root) {
  return call(path, { method: 'POST', headers: { 'content-type': 'application/json', origin, cookie },
    body: JSON.stringify(body) });
}

assert.deepEqual(await (await call('/auth/status')).json(), { mode: 'password', authenticated: false });
assert.equal((await call(workspace)).status, 401);
assert.equal((await post(workspace + '/reset', {})).status, 401);
const login = await post('/auth/login', { password: process.env.NASQO_SQLITE_ADMIN_PASSWORD });
assert.equal(login.status, 200);
const cookie = login.headers.get('set-cookie')?.split(';')[0];
assert.ok(cookie);
const session = { headers: { cookie } };
assert.deepEqual(await (await call('/auth/status', session)).json(), { mode: 'password', authenticated: true });
assert.equal((await call(workspace, session)).status, 200);
assert.equal((await call('/workspace/other', session)).status, 403);
assert.equal((await call('/status?uid=other', session)).status, 403);
assert.equal((await post('/workspace/other/accounts', {}, cookie)).status, 403);
assert.equal((await post(workspace + '/reset', {}, cookie)).status, 403);
const account = { account: { name: 'Synthetic CI account', category: 'clients', currency: 'ريال' } };
assert.equal((await post(workspace + '/accounts', account, cookie, 'https://other.test')).status, 403);
assert.equal((await post(workspace + '/accounts', {}, cookie)).status, 400);
assert.equal((await post(workspace + '/accounts', account, cookie)).status, 201);
assert.equal((await post('/auth/logout', {}, cookie)).status, 200);
assert.equal((await call(workspace, session)).status, 401);
console.log('Authenticated production SQLite smoke checks passed.');
