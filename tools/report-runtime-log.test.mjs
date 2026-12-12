import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeRuntimeLog } from './report-runtime-log.mjs';
test('runtime report exposes known events and failure categories without reflecting secrets', () => {
  const report = summarizeRuntimeLog(JSON.stringify({ event: 'migration_failed', password: 'private-marker', message: 'private-marker' }) + '\nError: connect ECONNREFUSED private-marker\nERR_MODULE_NOT_FOUND private-marker');
  assert.deepEqual(report.knownEvents, ['migration_failed']);
  assert.deepEqual(report.categories, ['connectionRefused', 'moduleMissing']);
  assert.ok(!JSON.stringify(report).includes('private-marker'));
});
test('runtime report distinguishes database logs and ignores arbitrary JSON and unknown events', () => {
  const report = summarizeRuntimeLog('listening on IPv4 address "private-marker"\ndatabase system is ready to accept connections\npassword authentication failed for user "private-marker"\n' + JSON.stringify({ event: 'private-marker' }));
  assert.deepEqual(report.categories, ['databaseAuthentication']);
  assert.equal(report.databaseMarkers.ready, true);
  assert.equal(report.databaseMarkers.listeningIpv4, true);
  assert.deepEqual(report.knownEvents, []);
  assert.ok(!JSON.stringify(report).includes('private-marker'));
});

test('runtime report recognizes an nginx resolver failure without exposing the hostname or config path', () => {
  const result = summarizeRuntimeLog('nginx: [emerg] host not found in resolver "private-marker.invalid" in /private-marker/config:12');
  assert.deepEqual(result.categories, ['dnsFailure']);
  assert.equal(result.nginxMarkers.resolverHostNotFound, true);
  assert.ok(!JSON.stringify(result).includes('private-marker'));
});

test('nginx entrypoint warning is distinguished from a fatal read-only error', () => {
  const warning = summarizeRuntimeLog('10-listen: info: can not modify /private-marker/default.conf (read-only file system?)');
  assert.equal(warning.nginxMarkers.entrypointConfigReadOnly, true);
  assert.equal(warning.nginxMarkers.fatalReadOnly, false);
  const fatal = summarizeRuntimeLog('nginx: [emerg] open() "/private-marker/pid" failed (30: Read-only file system)');
  assert.equal(fatal.nginxMarkers.fatalReadOnly, true);
  assert.ok(!JSON.stringify([warning, fatal]).includes('private-marker'));
});
