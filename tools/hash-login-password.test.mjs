import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, copyFile, writeFile, readFile, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

for (const scenario of ['success', 'too-short', 'too-long', 'newline', 'existing-file']) {
  test(`password hash tool redacts values and identifies failure: ${scenario}`, async t => {
    const directory = await mkdtemp(join(tmpdir(), 'login-hash-test-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    await mkdir(join(directory, 'tools'));
    await mkdir(join(directory, 'apps/api/src'), { recursive: true });
    await copyFile(resolve('tools/hash-login-password.mjs'), join(directory, 'tools/hash-login-password.mjs'));
    await copyFile(resolve('apps/api/src/auth.ts'), join(directory, 'apps/api/src/auth.ts'));
    const target = join(directory, 'secrets/login-password-hash');
    if (scenario === 'existing-file') {
      await mkdir(join(directory, 'secrets'));
      await writeFile(target, 'preserve-synthetic-existing-hash');
    }
    const input = scenario === 'too-short' ? 'short' : scenario === 'too-long' ? 'x'.repeat(257) :
      scenario === 'newline' ? 'test-password-only\n' : 'test-password-only';
    const result = spawnSync(process.execPath, [join(directory, 'tools/hash-login-password.mjs')], { cwd: directory, input, encoding: 'utf8' });
    assert.equal(result.status, scenario === 'success' ? 0 : 1);
    assert.ok(!`${result.stdout}${result.stderr}`.includes(input));
    if (scenario === 'success') {
      const hash = await readFile(target, 'utf8');
      assert.match(hash, /^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
      assert.ok(!`${result.stdout}${result.stderr}`.includes(hash));
      assert.equal((await stat(target)).mode & 0o777, 0o600);
    } else if (scenario === 'existing-file') {
      assert.match(result.stderr, /jo olemassa/);
      assert.equal(await readFile(target, 'utf8'), 'preserve-synthetic-existing-hash');
    } else {
      assert.match(result.stderr, scenario === 'too-short' ? /liian lyhyt/ : scenario === 'too-long' ? /liian pitkä/ : /rivinvaihdon/);
      await assert.rejects(stat(target));
    }
  });
}
