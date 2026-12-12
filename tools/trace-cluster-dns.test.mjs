import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeDnsDrops, droppedDnsTargets, summarizeDnsTranslations } from './trace-cluster-dns.mjs';
test('DNS drop report distinguishes the pod query and reply without reflecting packet contents', () => {
  const event = (src, dst, sourcePort, targetPort) => JSON.stringify({ type: 'drop', reason: 'Policy denied private-marker', summary: {
    l3: { src, dst }, l4: { src: sourcePort, dst: targetPort }, udp: 'private-marker', payload: 'private-marker' } });
  const report = summarizeDnsDrops([
    event('192.0.2.10', '192.0.2.53', '40000', '53'),
    event('192.0.2.53', '192.0.2.10', '53', '40000'),
    event('192.0.2.20', '192.0.2.53', '40001', '53'),
  ].join('\n'), ['192.0.2.10'], ['192.0.2.53']);
  assert.equal(report.podDnsDropEvents, 2);
  assert.equal(report.resolverDnsDropEvents, 3);
  assert.equal(report.queryDropped, true);
  assert.equal(report.replyDropped, true);
  assert.deepEqual(report.categories, ['policyDenied']);
  assert.ok(!JSON.stringify(report).includes('192.0.2.10'));
  assert.ok(!JSON.stringify(report).includes('private-marker'));
});
test('DNS drop report does not call absent or undecoded packets allowed', () => {
  const report = summarizeDnsDrops(JSON.stringify({ type: 'drop', reason: 'private-marker' }), [], []);
  assert.equal(report.totalDropEvents, 1);
  assert.equal(report.undecodedDropEvents, 1);
  assert.equal(report.podDnsDropEvents, 0);
  assert.deepEqual(report.categories, []);
});

test('DNS drop report retains safe details for pod packets after destination translation', () => {
  const report = summarizeDnsDrops(JSON.stringify({ type: 'drop', reason: 'Policy denied private-marker', summary: {
    l3: { src: '192.0.2.10', dst: '192.0.2.99' }, l4: { src: '40000', dst: '5353' }, udp: 'private-marker' } }), ['192.0.2.10'], ['192.0.2.53']);
  assert.equal(report.podDnsDropEvents, 0);
  assert.deepEqual(report.dropGroups, [{ fromObservedPod: true, toObservedPod: false, protocol: 'UDP',
    sourcePortIsDns: false, destinationPort: 5353, destinationIsConfiguredResolver: false, category: 'policyDenied', count: 1 }]);
  assert.ok(!JSON.stringify(report).includes('192.0.2.99'));
  assert.ok(!JSON.stringify(report).includes('private-marker'));
});

test('DNS destination correlation verifies a service translation without reflecting addresses', () => {
  const text = JSON.stringify({ type: 'drop', summary: { l3: { src: '192.0.2.10', dst: '192.0.2.99' }, l4: { dst: '53' }, udp: 'private-marker' } });
  assert.deepEqual(droppedDnsTargets(text, ['192.0.2.10']), ['192.0.2.99']);
  assert.deepEqual(droppedDnsTargets(text, ['192.0.2.20']), []);
  const result = summarizeDnsTranslations([{ spec: { 'frontend-address': { ip: '192.0.2.53', port: 53 },
    'backend-addresses': [{ ip: '192.0.2.99', port: 53 }] } }], ['192.0.2.53'], ['192.0.2.99']);
  assert.deepEqual(result, { serviceModelRecognized: true, configuredResolverHasService: true, everyDroppedTargetIsBackend: true });
  assert.ok(!JSON.stringify(result).includes('192.0.2.99'));
});
