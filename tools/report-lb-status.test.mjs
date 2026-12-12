import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeLoadBalancer } from './report-lb-status.mjs';
test('LB report redacts addresses and messages and scopes events to current Service', () => {
  const report = summarizeLoadBalancer({ items: [
    { kind: 'Service', metadata: { name: 'web', uid: 'current' }, spec: { type: 'LoadBalancer' }, status: { loadBalancer: { ingress: [{ hostname: 'private-marker', ip: 'private-marker' }] } } },
    { kind: 'Event', involvedObject: { kind: 'Service', name: 'web', uid: 'current' }, type: 'Warning', reason: 'SyncLoadBalancerFailed', message: '403 private-marker' },
    { kind: 'Event', involvedObject: { kind: 'Service', name: 'web', uid: 'old' }, message: 'quota' },
  ] });
  assert.equal(report.hostnamePresent, true);
  assert.equal(report.events.length, 1);
  assert.deepEqual(report.events[0].categories, ['authorization']);
  assert.ok(!JSON.stringify(report).includes('private-marker'));
});
test('pending Service has no ingress and no fabricated hostname', () => {
  const report = summarizeLoadBalancer({ items: [{ kind: 'Service', metadata: { name: 'web' }, spec: { type: 'LoadBalancer' } }] });
  assert.equal(report.ingressCount, 0);
  assert.equal(report.hostnamePresent, false);
});
test('CCM details expose only known tokens and HTTP statuses', () => {
  const report = summarizeLoadBalancer({ items: [{ kind: 'Event', involvedObject: { kind: 'Service', name: 'web' },
    reason: 'SyncLoadBalancerFailed', type: 'Warning', message: 'request 422 cannot unmarshal frontend private-marker.invalid' }] });
  assert.deepEqual(report.events[0].httpStatuses, [422]);
  assert.deepEqual(report.events[0].markers, ['frontend', 'request']);
  assert.ok(report.events[0].categories.includes('requestDecode'));
  assert.ok(!JSON.stringify(report).includes('private-marker'));
});
test('new Event note field is classified without reflecting raw text', () => {
  const report = summarizeLoadBalancer({ items: [{ kind: 'Event', involvedObject: { kind: 'Service', name: 'web' },
    reason: 'SyncLoadBalancerFailed', type: 'Warning', note: 'invalid frontend private-marker' }] });
  assert.equal(report.events[0].textPresent, true);
  assert.deepEqual(report.events[0].categories, ['configuration']);
  assert.ok(!JSON.stringify(report).includes('private-marker'));
});
