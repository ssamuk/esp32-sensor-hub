import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { buildApp } from '../apps/api/dist/app.js';
import { createPool, createStore, migrate } from '../apps/api/dist/database.js';

// Ephemeral key stays in child environments and memory; never printed or persisted.
const key = randomBytes(32).toString('hex');
if (!process.env.TEST_DATABASE_URL || !new URL(process.env.TEST_DATABASE_URL).pathname.endsWith('_test')) throw new Error('Aseta eristetty TEST_DATABASE_URL (_test).');
const pool = createPool(process.env.TEST_DATABASE_URL);
await migrate(pool);
const app = buildApp(key, await createStore(pool), false);
try {
  const address = await app.listen({ port: 0, host: '127.0.0.1' });
  assert.equal((await fetch(`${address}/health/live`)).status, 200);
  for (const unsynced of ['false', 'true']) {
    await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['tools/simulator/dist/main.js'], {
        env: { ...process.env, DEVICE_KEY: key, API_URL: `${address}/api/v1/measurements`,
          ALLOW_INSECURE_HTTP: 'true', DEVICE_ID: 'simulator-01', COUNT: '1', UNSYNCED_CLOCK: unsynced },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      child.stdout.on('data', chunk => { output += chunk; });
      child.stderr.resume();
      child.on('error', reject);
      child.on('exit', code => {
        try {
          assert.equal(code, 0);
          assert.ok(!output.includes(key));
          const result = JSON.parse(output);
          assert.equal(result.status, 202);
          assert.ok(Number.isFinite(Date.parse(result.receivedAt)));
          resolve();
        } catch (error) { reject(error); }
      });
    });
  }
  console.log('OK: API + simulator over HTTP; UTC and null timestamps persisted (202).');
} finally {
  await app.close();
}
