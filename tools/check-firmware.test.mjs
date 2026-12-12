import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
test('firmware check copies only public sources and generates isolated synthetic settings without upload', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'firmware-check-fixture-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const name of ['tools', 'firmware/include', 'firmware/src', 'firmware/certs', 'firmware/.venv/bin']) await mkdir(join(directory, name), { recursive: true });
  await copyFile(resolve('tools/check-firmware.mjs'), join(directory, 'tools/check-firmware.mjs'));
  for (const name of ['platformio.ini', 'src/main.cpp', 'include/config.example.h', 'include/cloud.example.h', 'include/transport_policy.h', 'certs/sectigo-e46.public.pem']) {
    await copyFile(resolve('firmware', name), join(directory, 'firmware', name));
  }
  await writeFile(join(directory, 'firmware/include/config.local.h'), 'private-marker');
  await writeFile(join(directory, 'firmware/include/cloud.local.h'), 'private-marker');
  await writeFile(join(directory, 'firmware/.venv/bin/pio'), `#!${process.execPath}
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
assert.equal(process.argv[2], 'run');
assert.ok(!process.argv.includes('--target'));
const project = process.argv[process.argv.indexOf('--project-dir') + 1];
assert.notEqual(project, path.resolve('firmware'));
const config = fs.readFileSync(path.join(project,'include/config.local.h'),'utf8');
assert.ok(config.includes('synthetic-key-only'));
assert.ok(!config.includes('private-marker'));
assert.ok(fs.readFileSync(path.join(project,'include/cloud.local.h'),'utf8').includes('lb-synthetic.upcloudlb.com'));
`, { mode: 0o700 });
  const result = spawnSync(process.execPath, [join(directory, 'tools/check-firmware.mjs')], { cwd: directory, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim().split('\n').length, 3);
  assert.ok(!`${result.stdout}${result.stderr}`.includes('private-marker'));
  // Generated project is intentionally retained by the CLI for toolchain diagnosis.
});
