import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dnsEgressSettings } from './prepare-dns-egress.mjs';
import { mkdtemp, mkdir, copyFile, writeFile, readFile, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

test('DNS configuration uses exact host CIDRs, ignores search domains and removes duplicates', () => {
  assert.deepEqual(dnsEgressSettings('search private.invalid\nnameserver 192.0.2.53\nnameserver 2001:db8::53\nnameserver 192.0.2.53\n'), { dns_egress_cidrs: ['192.0.2.53/32', '2001:db8::53/128'] });
  for (const invalid of ['', 'nameserver private.invalid', 'nameserver 192.0.2.53/24', 'nameserver fe80::1%eth0']) assert.throws(() => dnsEgressSettings(invalid));
});
test('DNS preparation writes a private new file, redacts addresses and refuses overwrite', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'dns-egress-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(join(directory, 'tools'));
  await mkdir(join(directory, 'infra/kubernetes'), { recursive: true });
  const script = join(directory, 'tools/prepare-dns-egress.mjs');
  await copyFile(resolve('tools/prepare-dns-egress.mjs'), script);
  const input = 'nameserver 192.0.2.53\n';
  const run = () => spawnSync(process.execPath, [script], { input, encoding: 'utf8' });
  const result = run();
  assert.equal(result.status, 0);
  assert.ok(!`${result.stdout}${result.stderr}`.includes('192.0.2.53'));
  const target = join(directory, 'infra/kubernetes/dns.auto.tfvars.json');
  assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), { dns_egress_cidrs: ['192.0.2.53/32'] });
  assert.equal((await stat(target)).mode & 0o777, 0o600);
  await writeFile(target, 'preserve-synthetic-existing-settings');
  assert.equal(run().status, 1);
  assert.equal(await readFile(target, 'utf8'), 'preserve-synthetic-existing-settings');
});
