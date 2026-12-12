import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
test('firmware transport policy rejects unsafe hosts and unsynchronized clocks', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'firmware-policy-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const source = join(directory, 'test.cpp');
  await writeFile(source, `#include "transport_policy.h"
#include <cassert>
int main() {
  using namespace transportPolicy;
  assert(validCloudHost("lb-demo.upcloudlb.com"));
  assert(!validCloudHost("https://lb-demo.upcloudlb.com"));
  assert(!validCloudHost("lb-demo.upcloudlb.com.evil.invalid"));
  assert(!validCloudHost("lb-demo.upcloudlb.com:443"));
  assert(!validCloudHost("-demo.upcloudlb.com"));
  assert(!validCloudHost("demo-.upcloudlb.com"));
  assert(!validCloudHost("127.0.0.1"));
  assert(!validCloudHost(""));
  assert(!tlsClockReady(false, 126));
  assert(!tlsClockReady(true, 70));
  assert(!tlsClockReady(true, 200));
  assert(tlsClockReady(true, 126));
}`);
  const executable = join(directory, 'test');
  const build = spawnSync('c++', ['-std=c++11', '-Wall', '-Wextra', '-Werror', '-I', resolve('firmware/include'), source, '-o', executable], { encoding: 'utf8' });
  assert.equal(build.status, 0, build.stderr);
  assert.equal(spawnSync(executable).status, 0);
});
