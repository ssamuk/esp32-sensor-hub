// Runs only against the isolated compose.auth-test.yaml services with synthetic credentials.
import assert from 'node:assert/strict';
const base = 'http://web:8080';
const origin = 'https://auth.example.invalid';
const fetchWeb = (path, options = {}) => fetch(`${base}${path}`, { ...options, signal: AbortSignal.timeout(10000), redirect: 'manual' });
try {
  const page = await fetchWeb('/');
  assert.match(await page.text(), /Kirjaudu mittausnäkymään/);
  assert.equal((await fetchWeb('/api/v1/devices')).status, 401);
  assert.equal((await fetchWeb('/internal/session-check')).status, 404);
  assert.equal((await fetchWeb('/health/ready')).status, 404);
  assert.equal((await fetchWeb('/_session')).status, 404);
  const login = body => fetchWeb('/api/v1/auth/login', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await login({ username: 'operator', password: 'wrong' })).status, 401);
  const response = await login({ username: 'operator', password: 'synthetic-password-for-auth-test' });
  assert.equal(response.status, 200);
  const rawCookie = response.headers.get('set-cookie');
  assert.ok(rawCookie?.includes('Secure') && rawCookie.includes('HttpOnly') && rawCookie.includes('SameSite=Lax'));
  // Deliberately attach the cookie in the HTTP-only isolated proxy test. This is not a TLS/browser proof.
  const cookie = rawCookie.split(';')[0];
  assert.equal((await fetchWeb('/api/v1/devices', { headers: { cookie } })).status, 200);
  assert.match(await (await fetchWeb('/', { headers: { cookie } })).text(), /<div id="root">/);
  const payload = JSON.stringify({ deviceId: 'auth-test', temperatureC: 20, humidityPercent: 40, measuredAt: null, uptimeMs: 1000 });
  assert.equal((await fetchWeb('/api/v1/measurements', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: payload })).status, 401);
  assert.equal((await fetchWeb('/api/v1/measurements', { method: 'POST', headers: { 'x-device-key': 'test-device-key-only', 'content-type': 'application/json' }, body: payload })).status, 202);
  const devices = await (await fetchWeb('/api/v1/devices', { headers: { cookie } })).json();
  assert.equal(devices.devices[0].latest.measuredAt, null);
  assert.equal((await fetchWeb('/api/v1/devices', { headers: { 'x-device-key': 'test-device-key-only' } })).status, 401);
  const info = await (await fetchWeb('/api/v1/auth/session', { headers: { cookie } })).json();
  assert.equal((await fetchWeb('/api/v1/auth/logout', { method: 'POST', headers: { cookie, origin } })).status, 403);
  assert.equal((await fetchWeb('/api/v1/auth/logout', { method: 'POST', headers: { cookie, origin, 'x-csrf-token': info.csrfToken } })).status, 200);
  assert.equal((await fetchWeb('/api/v1/devices', { headers: { cookie } })).status, 401);
  console.log('Isolated public-auth proxy check passed. TLS and live cluster were not tested.');
} catch {
  console.error('Isolated public-auth proxy check failed. No credentials or response bodies were printed.');
  process.exitCode = 1;
}
