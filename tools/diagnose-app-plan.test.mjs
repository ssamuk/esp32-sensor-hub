import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeAppPlanLog } from './diagnose-app-plan.mjs';

test('app plan diagnosis identifies missing variables without exposing supplied values', () => {
  const result = summarizeAppPlanLog(`Error: No value for required variable\n on variables.tf line 41:\n variable "registry_password" {\nprivate-marker token https://private.invalid`);
  assert.deepEqual(result.errors, [{ category: 'missing_variable', file: 'variables.tf', line: 41, variable: 'registry_password' }]);
  assert.equal(result.errorCount, 1);
  assert.ok(!JSON.stringify(result).includes('private-marker'));
  assert.ok(!JSON.stringify(result).includes('private.invalid'));
});
test('app plan diagnosis classifies network and certificate failures and ignores arbitrary fields', () => {
  const result = summarizeAppPlanLog(`Error: Kubernetes unreachable: dial tcp private-address:443: i/o timeout\n on main.tf line 7\nError: x509: certificate has expired\nvariable "private-marker"\nprivate-marker`);
  assert.deepEqual(result.errors.map(error => error.category), ['network_connection', 'tls_certificate']);
  assert.ok(!JSON.stringify(result).includes('private-marker'));
  assert.ok(!JSON.stringify(result).includes('private-address'));
});
test('app plan diagnosis redacts unknown errors and recognizes color and configuration locations', () => {
  const color = String.fromCharCode(27);
  const result = summarizeAppPlanLog(`${color}[31mError:${color}[0m Invalid index\n on main.tf line 5:\nprivate-marker\nError: private-marker`);
  assert.deepEqual(result.errors, [{ category: 'invalid_configuration', file: 'main.tf', line: 5 }, { category: 'unclassified' }]);
  assert.ok(!JSON.stringify(result).includes('private-marker'));
});
