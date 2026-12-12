import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { validCloudHost, validateRoot } from './check-device-tls.mjs';
test('only bare UpCloud LB hostnames are accepted', () => {
  assert.equal(validCloudHost('lb-demo.upcloudlb.com'), true);
  for (const host of ['', 'https://lb-demo.upcloudlb.com', 'lb-demo.upcloudlb.com.evil.invalid', '127.0.0.1', 'user@lb-demo.upcloudlb.com']) assert.equal(validCloudHost(host), false);
});
test('versioned certificate is the intended self-signed public CA', async () => {
  validateRoot(await readFile(new URL('../firmware/certs/sectigo-e46.public.pem', import.meta.url), 'utf8'));
  assert.throws(() => validateRoot('not a certificate'));
});
