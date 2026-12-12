import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPool, createStore, migrate } from '../../src/database.ts';
import { buildApp } from '../../src/app.ts';

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith('_test')) throw new Error('TEST_DATABASE_URL vaaditaan eristettyyn _test-tietokantaan.');

test('PostgreSQL persistence, constraints, deterministic history, readiness and recovery', async t => {
  const pool = createPool(url);
  await migrate(pool);
  await migrate(pool); // Re-running migrations is idempotent.
  const store = await createStore(pool);
  const app = buildApp('synthetic-key', store, false, undefined, () => new Date('2026-11-29T12:00:00Z'));
  t.after(() => app.close());
  await pool.query('TRUNCATE measurements RESTART IDENTITY');
  const value = { deviceId: 'test-device', temperatureC: 20, humidityPercent: 45, measuredAt: null, uptimeMs: Number.MAX_SAFE_INTEGER };
  const timestamp = '2026-11-29T11:59:00.000Z';
  const first = await store.save(value, timestamp);
  let second = first;
  for (let index = 1; index <= 11; index++) second = await store.save({ ...value, temperatureC: 20 + index, measuredAt: timestamp }, timestamp);
  assert.equal(typeof first.id, 'string');
  assert.equal((await store.latest())[0]!.id, second.id);
  const history = await store.history(value.deviceId, { from: timestamp, to: timestamp, limit: 20 });
  assert.deepEqual(history.measurements.map(m => Number(m.id)), Array.from({ length: 12 }, (_, index) => index + 1));
  assert.equal(history.measurements[0]!.measuredAt, null);
  assert.equal(history.measurements[0]!.uptimeMs, Number.MAX_SAFE_INTEGER);
  const limited = await store.history(value.deviceId, { from: timestamp, to: timestamp, limit: 1 });
  assert.equal(limited.truncated, true);
  assert.equal(limited.measurements[0]!.id, second.id);
  assert.equal((await store.history(value.deviceId, { from: '2026-11-29T12:00:00Z', to: '2026-11-29T12:01:00Z', limit: 2 })).measurements.length, 0);
  for (const [column, invalid] of [['temperature_c', 81], ['humidity_percent', 101], ['uptime_ms', '9007199254740992'], ['device_id', 'invalid id']] as const) {
    await assert.rejects(pool.query(`UPDATE measurements SET ${column}=$1 WHERE id=$2`, [invalid, first.id]));
  }
  assert.equal((await app.inject('/health/ready')).statusCode, 200);
  const bounded = await app.inject('/api/v1/devices/test-device/measurements?from=2026-11-29T11:59:00Z&to=2026-11-29T11:59:00Z&limit=1');
  assert.equal(bounded.json().truncated, true);
  assert.equal(bounded.json().measurements[0].id, second.id);
  // A failed database operation must produce 503; restoring the schema recovers without rebuilding the app.
  await pool.query('ALTER TABLE measurements RENAME TO measurements_unavailable');
  const post = () => app.inject({ method: 'POST', url: '/api/v1/measurements', headers: { 'x-device-key': 'synthetic-key' }, payload: value });
  assert.equal((await post()).statusCode, 503);
  assert.equal((await app.inject('/health/live')).statusCode, 200);
  await pool.query('ALTER TABLE measurements_unavailable RENAME TO measurements');
  assert.equal((await post()).statusCode, 202);
  const storedThroughApi = (await app.inject('/api/v1/devices')).json().devices[0].latest;
  assert.equal(storedThroughApi.measuredAt, null);
  assert.equal(storedThroughApi.receivedAt, '2026-11-29T12:00:00.000Z');
  assert.equal(storedThroughApi.uptimeMs, Number.MAX_SAFE_INTEGER);
  await pool.query("UPDATE schema_migrations SET checksum='mismatch'");
  assert.equal((await app.inject('/health/ready')).statusCode, 503);
  await assert.rejects(migrate(pool));
  await pool.query('DROP TABLE measurements, browser_sessions, schema_migrations');
  await migrate(pool);
  assert.equal((await app.inject('/health/ready')).statusCode, 200);
});

test('PostgreSQL browser sessions persist, expire, rotate and recover from database failures', async t => {
  const { createSessionStore, hashPassword } = await import('../../src/auth.ts');
  const pool = createPool(url);
  await migrate(pool);
  await pool.query('TRUNCATE browser_sessions');
  const store = await createStore(pool);
  const password = 'test-password-only';
  const origin = 'https://integration.example.invalid';
  let instant = new Date('2030-01-01T00:00:00Z');
  const options = { origin, username: 'operator', passwordHash: await hashPassword(password), sessions: createSessionStore(pool) };
  const app = buildApp('synthetic-device-key', { ...store, async close() {} }, false, undefined, () => instant, 300000, options);
  t.after(async () => { await app.close(); await pool.end(); });
  const login = () => app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin }, payload: { username: 'operator', password } });
  const first = await login(); assert.equal(first.statusCode, 200);
  const cookie = String(first.headers['set-cookie']).split(';')[0]!;
  const rawToken = cookie.split('=')[1]!;
  const rows = await pool.query<{ token_hash: string }>('SELECT token_hash FROM browser_sessions');
  assert.equal(rows.rows.length, 1);
  assert.notEqual(rows.rows[0]!.token_hash, rawToken);
  const { createHash } = await import('node:crypto');
  const hash = createHash('sha256').update(rawToken).digest('hex');
  // A new pool represents a restarted API: session data survives the connection lifecycle.
  const reopened = createPool(url);
  assert.equal(await createSessionStore(reopened).exists(hash, createHash('sha256').update(`operator:${options.passwordHash}`).digest('hex'), instant), true);
  await reopened.end();
  assert.equal((await app.inject({ url: '/api/v1/devices', headers: { cookie } })).statusCode, 200);
  await pool.query('ALTER TABLE browser_sessions RENAME TO browser_sessions_unavailable');
  try {
    assert.equal((await login()).statusCode, 503);
    assert.equal((await app.inject({ url: '/api/v1/devices', headers: { cookie } })).statusCode, 503);
    assert.equal((await app.inject('/health/live')).statusCode, 200);
    assert.equal((await app.inject('/health/ready')).statusCode, 503);
  } finally { await pool.query('ALTER TABLE browser_sessions_unavailable RENAME TO browser_sessions'); }
  assert.equal((await app.inject({ url: '/api/v1/devices', headers: { cookie } })).statusCode, 200);
  const rotated = await login(); assert.equal(rotated.statusCode, 200);
  assert.equal((await app.inject({ url: '/api/v1/devices', headers: { cookie } })).statusCode, 401);
  const nextCookie = String(rotated.headers['set-cookie']).split(';')[0]!;
  const info = await app.inject({ url: '/api/v1/auth/session', headers: { cookie: nextCookie } });
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: { cookie: nextCookie, origin, 'x-csrf-token': info.json().csrfToken } })).statusCode, 200);
  assert.equal((await pool.query('SELECT 1 FROM browser_sessions')).rowCount, 0);
  const last = await login(); assert.equal(last.statusCode, 200);
  instant = new Date(instant.getTime() + 12 * 60 * 60 * 1000);
  assert.equal((await app.inject({ url: '/api/v1/devices', headers: { cookie: String(last.headers['set-cookie']).split(';')[0]! } })).statusCode, 401);
});
