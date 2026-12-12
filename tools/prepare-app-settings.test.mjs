import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, copyFile, writeFile, readFile, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

for (const scenario of ['success', 'invalid-host', 'existing-file']) {
  test(`app settings preparation: ${scenario}`, async t => {
    const directory = await mkdtemp(join(tmpdir(), 'app-settings-test-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    await mkdir(join(directory, 'tools'));
    await mkdir(join(directory, 'infra/kubernetes'), { recursive: true });
    const script = join(directory, 'tools/prepare-app-settings.mjs');
    await copyFile(resolve('tools/prepare-app-settings.mjs'), script);
    const images = { api: `sha256:${'a'.repeat(64)}`, web: `sha256:${'b'.repeat(64)}`, postgres: `sha256:${'c'.repeat(64)}` };
    await writeFile(join(directory, 'infra/kubernetes/images.json'), JSON.stringify(images));
    const target = join(directory, 'infra/kubernetes/terraform.tfvars');
    if (scenario === 'existing-file') await writeFile(target, 'preserve-synthetic-existing-settings');
    const host = scenario === 'invalid-host' ? 'https://example-00000000.upcloudcr.com' : 'example-00000000.upcloudcr.com';
    const result = spawnSync(process.execPath, [script], { encoding: 'utf8', env: { ...process.env, REGISTRY_HOST: host } });
    assert.equal(result.status, scenario === 'success' ? 0 : 1);
    assert.ok(!`${result.stdout}${result.stderr}`.includes(host));
    if (scenario === 'success') {
      const content = await readFile(target, 'utf8');
      assert.ok(content.includes(`sensor-hub-api@${images.api}`));
      assert.ok(content.includes(`sensor-hub-web@${images.web}`));
      assert.ok(content.includes(`postgres:17-bookworm@${images.postgres}`));
      assert.match(content, /expose_public = false/);
      assert.match(content, /public_network_controls_verified = false/);
      assert.ok(!/password|device_key/i.test(content));
      assert.equal((await stat(target)).mode & 0o777, 0o600);
    } else if (scenario === 'existing-file') {
      assert.equal(await readFile(target, 'utf8'), 'preserve-synthetic-existing-settings');
    } else await assert.rejects(stat(target));
  });
}
