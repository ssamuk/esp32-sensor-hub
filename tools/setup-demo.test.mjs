import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';

test('demo setup generates private independent keys, hides them and refuses overwrite', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'upcloud-demo-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const script = resolve('tools/setup-demo.mjs');
  const run = () => spawnSync(process.execPath, [script], { cwd: directory, encoding: 'utf8' });
  const first = run();
  assert.equal(first.status, 0);
  const content = await readFile(join(directory, '.env'), 'utf8');
  const keys = [...content.matchAll(/^(?:POSTGRES_PASSWORD|DEVICE_KEY)=([a-f0-9]{64})$/gm)].map(match => match[1]);
  assert.equal(keys.length, 2);
  assert.notEqual(keys[0], keys[1]);
  for (const key of keys) assert.ok(!`${first.stdout}${first.stderr}`.includes(key));
  if (process.platform !== 'win32') assert.equal((await stat(join(directory, '.env'))).mode & 0o777, 0o600);
  const second = run();
  assert.equal(second.status, 1);
  assert.equal(await readFile(join(directory, '.env'), 'utf8'), content);
  for (const key of keys) assert.ok(!`${second.stdout}${second.stderr}`.includes(key));
});
