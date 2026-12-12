import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.ts';
import { memoryStore } from './memory-store.ts';
const key = 'synthetic-test-key';
const now = new Date('2026-11-29T12:00:00Z');
const value = { deviceId: 'sensor-01', temperatureC: 20, humidityPercent: 40, measuredAt: null, uptimeMs: 0 };

test('status uses injected server time and five minute boundary', async t => {
  const store = memoryStore();
  await store.save(value, '2026-11-29T11:55:00Z');
  let clock = now;
  const app = buildApp(key, store, false, undefined, () => clock);
  t.after(() => app.close());
  assert.equal((await app.inject('/api/v1/devices')).json().devices[0].status, 'online');
  clock = new Date(now.getTime() + 1);
  assert.equal((await app.inject('/api/v1/devices')).json().devices[0].status, 'stale');
});

test('history defaults and rejects invalid, impossible, oversized and ambiguous ranges', async t => {
  const app = buildApp(key, memoryStore(), false, undefined, () => now);
  t.after(() => app.close());
  const response = await app.inject('/api/v1/devices/sensor-01/measurements');
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().from, '2026-11-28T12:00:00.000Z');
  for (const query of ['to=garbage','to=2026-02-30T00:00:00Z', 'from=2026-11-01T00:00:00Z', 'from=2026-11-30T00:00:00Z', 'limit=5001', 'limit=0', 'limit=1.5', 'limit=1&limit=2', 'extra=x', 'to=2026-11-29']) {
    assert.equal((await app.inject(`/api/v1/devices/sensor-01/measurements?${query}`)).statusCode, 400, query);
  }
});

test('database outage returns safe 503, liveness stays up, readiness and writes recover', async t => {
  const store = memoryStore();
  let down = true;
  const save = store.save;
  store.save = async (...args) => { if (down) throw new Error('postgres://secret:password@private/db'); return save(...args); };
  store.ready = async () => !down;
  const app = buildApp(key, store, false);
  t.after(() => app.close());
  const post = () => app.inject({ method: 'POST', url: '/api/v1/measurements', headers: { 'x-device-key': key }, payload: value });
  const failed = await post();
  assert.equal(failed.statusCode, 503);
  assert.ok(!failed.body.includes('password'));
  assert.equal((await app.inject('/health/live')).statusCode, 200);
  assert.equal((await app.inject('/health/ready')).statusCode, 503);
  down = false;
  assert.equal((await post()).statusCode, 202);
  assert.equal((await app.inject('/health/ready')).statusCode, 200);
});

test('202 is sent only after store resolves', async t => {
  const store = memoryStore();
  let complete!: () => void;
  let started!: () => void;
  const entered = new Promise<void>(resolve => { started = resolve; });
  const gate = new Promise<void>(resolve => { complete = resolve; });
  const save = store.save;
  store.save = async (...args) => { started(); await gate; return save(...args); };
  const app = buildApp(key, store, false);
  t.after(() => app.close());
  let responded = false;
  const pending = app.inject({ method: 'POST', url: '/api/v1/measurements', headers: { 'x-device-key': key }, payload: value }).then(response => { responded = true; return response; });
  await entered;
  assert.equal(responded, false);
  complete();
  assert.equal((await pending).statusCode, 202);
});

test('failed reads return 503 without leaking database details', async t => {
  const store = memoryStore();
  store.latest = async () => { throw new Error('postgres://private:secret@host/db'); };
  store.history = async () => { throw new Error('internal query details'); };
  const app = buildApp(key, store, false);
  t.after(() => app.close());
  for (const url of ['/api/v1/devices', '/api/v1/devices/sensor-01/measurements']) {
    const result = await app.inject(url);
    assert.equal(result.statusCode, 503);
    assert.ok(!/secret|internal|postgres/.test(result.body));
  }
});

test('closing the HTTP application closes its connection store', async () => {
  const store = memoryStore();
  let closed = false;
  store.close = async () => { closed = true; };
  const app = buildApp(key, store, false);
  await app.ready();
  await app.close();
  assert.equal(closed, true);
});
