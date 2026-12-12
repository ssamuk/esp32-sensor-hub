import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.ts';
import { authConfiguration, hashPassword, type SessionStore } from '../src/auth.ts';
import type { MeasurementStore } from '../src/store.ts';

const password = 'test-password-only';
const passwordHash = await hashPassword(password);
const origin = 'https://hub.example.invalid';
const measurement = { deviceId: 'test-01', temperatureC: 20, humidityPercent: 40, measuredAt: null, uptimeMs: 1000 };
function fixture() {
  let instant = new Date('2030-01-01T00:00:00Z'); let failed = false;
  const values = new Map<string, { principal: string; expiry: number }>();
  const sessions: SessionStore = {
    async create(hash, principal, expiry) { if (failed) throw new Error('private database details'); values.clear(); values.set(hash, { principal, expiry: expiry.getTime() }); },
    async exists(hash, principal, now) { if (failed) throw new Error('private database details'); const row = values.get(hash); return !!row && row.principal === principal && row.expiry > now.getTime(); },
    async remove(hash) { if (failed) throw new Error('private database details'); values.delete(hash); },
  };
  const store: MeasurementStore = { async save(value, receivedAt) { return { ...value, id: '1', receivedAt }; }, async latest() { return []; },
    async history() { return { measurements: [], truncated: false }; }, async ready() { return true; }, async close() {} };
  const options = { origin, username: 'operator', passwordHash, sessions };
  const app = buildApp('synthetic-device-key', store, false, undefined, () => instant, 300000, options);
  return { app, values, options, fail(value: boolean) { failed = value; }, advance(ms: number) { instant = new Date(instant.getTime() + ms); } };
}
function cookie(headers: Record<string, unknown>) { return String(headers['set-cookie']).split(';')[0]!; }

test('public mode fails closed for missing settings; local mode stays compatible', async () => {
  const f = fixture();
  try {
    assert.throws(() => authConfiguration({ AUTH_MODE: 'public' }, f.options.sessions));
    assert.throws(() => authConfiguration({ AUTH_MODE: 'typo' }, f.options.sessions));
    assert.equal(authConfiguration({}, f.options.sessions), undefined);
    assert.throws(() => authConfiguration({ AUTH_MODE: 'public', PUBLIC_ORIGIN: 'http://hub.example.invalid', LOGIN_USERNAME: 'operator', LOGIN_PASSWORD_HASH: passwordHash }, f.options.sessions));
  } finally { await f.app.close(); }
});
test('login, protected reads, cookie flags, CSRF, logout and rotation', async t => {
  const f = fixture(); t.after(() => f.app.close());
  const login = (value = password) => f.app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin }, payload: { username: 'operator', password: value } });
  assert.equal((await f.app.inject('/api/v1/devices')).statusCode, 401);
  assert.equal((await f.app.inject({ method: 'HEAD', url: '/api/v1/devices' })).statusCode, 401);
  assert.equal((await f.app.inject('/internal/session-check')).statusCode, 401);
  assert.equal((await login('incorrect')).statusCode, 401);
  const result = await login(); assert.equal(result.statusCode, 200);
  const raw = String(result.headers['set-cookie']); const session = cookie(result.headers);
  for (const flag of ['__Host-sensor-session=', 'Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/']) assert.ok(raw.includes(flag));
  assert.ok(!raw.includes('Domain='));
  assert.ok(!JSON.stringify([...f.values]).includes(session.split('=')[1]!));
  assert.equal((await f.app.inject({ url: '/api/v1/devices', headers: { cookie: session } })).statusCode, 200);
  assert.equal((await f.app.inject({ url: '/api/v1/devices/test-01/measurements', headers: { cookie: session } })).statusCode, 200);
  const info = await f.app.inject({ url: '/api/v1/auth/session', headers: { cookie: session } });
  assert.equal(info.headers['cache-control'], 'no-store');
  const logout = (headers: Record<string, string>) => f.app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: { cookie: session, ...headers } });
  assert.equal((await logout({ origin })).statusCode, 403);
  assert.equal((await logout({ origin: 'https://evil.invalid', 'x-csrf-token': info.json().csrfToken })).statusCode, 403);
  const out = await logout({ origin, 'x-csrf-token': info.json().csrfToken });
  assert.equal(out.statusCode, 200); assert.ok(String(out.headers['set-cookie']).includes('Max-Age=0'));
  assert.equal((await f.app.inject({ url: '/api/v1/devices', headers: { cookie: session } })).statusCode, 401);
  const next = cookie((await login()).headers);
  assert.notEqual(next, session);
  await login();
  assert.equal((await f.app.inject({ url: '/api/v1/devices', headers: { cookie: next } })).statusCode, 401);
});
test('session expiry, duplicate cookies, database failures and recovery', async t => {
  const f = fixture(); t.after(() => f.app.close());
  const login = () => f.app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin }, payload: { username: 'operator', password } });
  f.fail(true); const failed = await login(); assert.equal(failed.statusCode, 503);
  assert.ok(!failed.body.includes('private database')); assert.equal(failed.headers['set-cookie'], undefined);
  f.fail(false); const session = cookie((await login()).headers);
  assert.equal((await f.app.inject({ url: '/api/v1/devices', headers: { cookie: `${session}; ${session}` } })).statusCode, 401);
  f.fail(true);
  assert.equal((await f.app.inject({ url: '/api/v1/devices', headers: { cookie: session } })).statusCode, 503);
  assert.equal((await f.app.inject('/health/live')).statusCode, 200);
  f.fail(false);
  assert.equal((await f.app.inject({ url: '/api/v1/devices', headers: { cookie: session } })).statusCode, 200);
  f.advance(12 * 60 * 60 * 1000);
  assert.equal((await f.app.inject({ url: '/api/v1/devices', headers: { cookie: session } })).statusCode, 401);
});
test('origin validation and bounded global throttle cannot be bypassed with forwarded headers', async t => {
  const f = fixture(); t.after(() => f.app.close());
  assert.equal((await f.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'operator', password } })).statusCode, 403);
  for (let index = 0; index < 5; index++) {
    assert.equal((await f.app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin, 'x-forwarded-for': `192.0.2.${index}` }, payload: { username: 'unknown', password: 'bad' } })).statusCode, 401);
  }
  assert.equal((await f.app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin }, payload: { username: 'operator', password } })).statusCode, 429);
  f.advance(60000);
  assert.equal((await f.app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin }, payload: { username: 'operator', password } })).statusCode, 200);
});
test('device key stays separate from browser sessions and read access', async t => {
  const f = fixture(); t.after(() => f.app.close());
  const post = (key?: string) => f.app.inject({ method: 'POST', url: '/api/v1/measurements', headers: key ? { 'x-device-key': key } : {}, payload: measurement });
  assert.equal((await post()).statusCode, 401);
  assert.equal((await post('synthetic-device-key')).statusCode, 202);
  assert.equal((await f.app.inject({ url: '/api/v1/devices', headers: { 'x-device-key': 'synthetic-device-key' } })).statusCode, 401);
});

test('authentication failures do not log passwords, hashes or cookie headers', async t => {
  const f = fixture();
  const lines: string[] = [];
  const store: MeasurementStore = { async save(value, receivedAt) { return { ...value, id: '1', receivedAt }; }, async latest() { return []; },
    async history() { return { measurements: [], truncated: false }; }, async ready() { return true; }, async close() {} };
  const app = buildApp('synthetic-device-key', store, true, { write(line) { lines.push(line); } }, undefined, 300000, f.options);
  t.after(async () => { await app.close(); await f.app.close(); });
  await app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin, cookie: 'private-cookie-marker' }, payload: { username: 'operator', password: 'private-password-marker' } });
  await app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin }, payload: { username: 'operator', password, extra: 'private-payload-marker' } });
  const log = lines.join('');
  for (const forbidden of [password, passwordHash, 'private-cookie-marker', 'private-password-marker', 'private-payload-marker']) assert.ok(!log.includes(forbidden));
});
