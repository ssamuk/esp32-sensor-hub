import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCloudSettings } from './prepare-firmware-cloud.mjs';
test('new synthetic cloud hostname file has private mode and cannot be overwritten', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'cloud-settings-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const destination = join(directory, 'cloud.local.h');
  await createCloudSettings('lb-demo.upcloudlb.com', destination);
  const text = await readFile(destination, 'utf8');
  assert.ok(text.includes('lb-demo.upcloudlb.com'));
  assert.ok(!text.includes('kDeviceKey') && !text.includes('kWifiPassword'));
  if (process.platform !== 'win32') assert.equal((await stat(destination)).mode & 0o777, 0o600);
  await assert.rejects(createCloudSettings('lb-other.upcloudlb.com', destination));
  assert.equal(await readFile(destination, 'utf8'), text);
  await assert.rejects(createCloudSettings('https://bad.invalid', join(directory, 'invalid.h')));
});
