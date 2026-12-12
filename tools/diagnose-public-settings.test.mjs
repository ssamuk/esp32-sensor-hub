import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractPublicFlags } from './diagnose-public-settings.mjs';
test('only known boolean flags are returned from HCL', () => {
  const result = extractPublicFlags('password = "private-marker"\nexpose_public = false\nexpose_public = true # saved\npublic_network_controls_verified = true\n');
  assert.deepEqual(result, { expose_public: [false, true], public_network_controls_verified: [true] });
  assert.ok(!JSON.stringify(result).includes('private-marker'));
});
test('JSON settings do not expose credentials or non-boolean flag values', () => {
  assert.deepEqual(extractPublicFlags('{"password":"private-marker","expose_public":true,"public_network_controls_verified":"private-marker"}', true), { expose_public: [true] });
});
