import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { buildApp as createApp } from '../src/app.ts';
import { memoryStore } from './memory-store.ts';
const buildApp = (key: string | undefined, logging = false, stream?: { write(message: string): void }) => createApp(key, memoryStore(), logging, stream);

const key = randomBytes(24).toString('hex');
const valid = {
  deviceId: 'sensor-01', temperatureC: 22.4, humidityPercent: 40,
  measuredAt: '2026-11-29T12:00:00Z', uptimeMs: 5000,
};

for (const measuredAt of [valid.measuredAt, null]) {
  test(`accepts measurement with timestamp ${measuredAt === null ? 'null' : 'UTC'}`, async t => {
    const app = buildApp(key, false);
    t.after(() => app.close());
    const before = Date.now();
    const response = await app.inject({
      method: 'POST', url: '/api/v1/measurements',
      headers: { 'x-device-key': key }, payload: { ...valid, measuredAt },
    });
    assert.equal(response.statusCode, 202);
    const body = response.json();
    assert.deepEqual(Object.keys(body), ['receivedAt']);
    assert.ok(Date.parse(body.receivedAt) >= before && Date.parse(body.receivedAt) <= Date.now());
    assert.notEqual(body.receivedAt, measuredAt);
  });
}

const invalidCases = [
  { deviceId: '' }, { deviceId: 'a'.repeat(65) }, { deviceId: 'with space' },
  { temperatureC: -40.1 }, { temperatureC: 80.1 }, { temperatureC: '22' },
  { temperatureC: NaN }, { temperatureC: Infinity },
  { humidityPercent: -1 }, { humidityPercent: 101 }, { humidityPercent: null },
  { measuredAt: '2026-11-29T12:00:00+02:00' }, { measuredAt: 'invalid' },
  { measuredAt: '2026-02-30T12:00:00Z' }, { uptimeMs: -1 }, { uptimeMs: 1.2 },
  { uptimeMs: Number.MAX_SAFE_INTEGER + 1 }, { uptimeMs: '5000' },
  { receivedAt: '2026-11-29T12:00:00Z' },
];
for (const [index, patch] of invalidCases.entries()) {
  test(`rejects invalid payload ${index + 1}`, async t => {
    const app = buildApp(key, false);
    t.after(() => app.close());
    const response = await app.inject({
      method: 'POST', url: '/api/v1/measurements',
      headers: { 'x-device-key': key }, payload: { ...valid, ...patch },
    });
    assert.equal(response.statusCode, 400);
  });
}

test('rejects missing fields and oversized bodies', async t => {
  const app = buildApp(key, false);
  t.after(() => app.close());
  for (const field of Object.keys(valid)) {
    const payload = { ...valid } as Record<string, unknown>;
    delete payload[field];
    const response = await app.inject({ method: 'POST', url: '/api/v1/measurements', headers: { 'x-device-key': key }, payload });
    assert.equal(response.statusCode, 400);
  }
  const large = await app.inject({ method: 'POST', url: '/api/v1/measurements', headers: { 'x-device-key': key }, payload: { ...valid, padding: 'x'.repeat(1024) } });
  assert.equal(large.statusCode, 413);
});

test('rejects missing and incorrect keys without reflecting them', async t => {
  const app = buildApp(key, false);
  t.after(() => app.close());
  for (const supplied of [undefined, randomBytes(24).toString('hex')]) {
    const response = await app.inject({ method: 'POST', url: '/api/v1/measurements', headers: supplied ? { 'x-device-key': supplied } : {}, payload: valid });
    assert.equal(response.statusCode, 401);
    assert.ok(!response.body.includes(key));
    if (supplied) assert.ok(!response.body.includes(supplied));
  }
});

test('requires configured key and provides liveness', async t => {
  for (const value of [undefined, '', '   ']) assert.throws(() => buildApp(value, false));
  const app = buildApp(key, false);
  t.after(() => app.close());
  const response = await app.inject({ method: 'GET', url: '/health/live' });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { status: 'ok' });
});

test('logs reception without exposing keys, arbitrary headers or rejected input', async t => {
  const messages: string[] = [];
  const app = buildApp(key, true, { write(message) { messages.push(message); } });
  t.after(() => app.close());
  const privateHeader = randomBytes(12).toString('hex');
  await app.inject({ method: 'POST', url: '/api/v1/measurements',
    headers: { 'x-device-key': key, 'x-private': privateHeader }, payload: valid });
  await app.inject({ method: 'POST', url: '/api/v1/measurements',
    headers: { 'x-device-key': key }, payload: { ...valid, deviceId: privateHeader + ' invalid' } });
  const output = messages.join('');
  assert.ok(!output.includes(key));
  assert.ok(!output.includes(privateHeader));
  const event = messages.map(line => JSON.parse(line)).find(line => line.event === 'measurement_received');
  assert.equal(event.deviceId, valid.deviceId);
  assert.equal(event.measuredAt, valid.measuredAt);
  assert.ok(Number.isFinite(Date.parse(event.receivedAt)));
});

test('rejects malformed JSON and nonfinite JSON exponent', async t => {
  const app = buildApp(key, false);
  t.after(() => app.close());
  for (const payload of ['{', JSON.stringify(valid).replace('22.4', '1e400')]) {
    const response = await app.inject({ method: 'POST', url: '/api/v1/measurements',
      headers: { 'x-device-key': key, 'content-type': 'application/json' }, payload });
    assert.equal(response.statusCode, 400);
  }
});
