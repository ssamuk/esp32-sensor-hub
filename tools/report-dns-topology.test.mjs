import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeDnsTopology } from './report-dns-topology.mjs';
const metadata = (name, labels = {}) => ({ namespace: 'kube-system', name, labels });
test('DNS report detects endpoints outside policy pod selection without exposing addresses', () => {
  const result = summarizeDnsTopology({ items: [
    { kind: 'Service', metadata: metadata('kube-dns'), spec: { clusterIP: 'private-marker', ports: [{ port: 53, protocol: 'UDP' }, { port: 53, protocol: 'TCP' }] } },
    { kind: 'EndpointSlice', metadata: metadata('private-marker', { 'kubernetes.io/service-name': 'kube-dns' }), addressType: 'IPv4', endpoints: [{ addresses: ['private-marker'] }] },
  ] });
  assert.equal(result.servicePresent, true);
  assert.equal(result.matchingPodCount, 0);
  assert.equal(result.endpointsWithoutPodReference, 1);
  assert.equal(result.endpointsMatchingAllowedPod, 0);
  assert.ok(!JSON.stringify(result).includes('private-marker'));
});
test('DNS report recognizes policy-matching ready pods and ignores unrelated resources', () => {
  const result = summarizeDnsTopology({ items: [
    { kind: 'Pod', metadata: { ...metadata('private-marker', { 'k8s-app': 'kube-dns' }), uid: 'private-uid' }, status: { conditions: [{ type: 'Ready', status: 'True' }] } },
    { kind: 'EndpointSlice', metadata: metadata('private-marker', { 'kubernetes.io/service-name': 'kube-dns' }), addressType: 'IPv4', endpoints: [{ addresses: ['private-marker'], targetRef: { kind: 'Pod', uid: 'private-uid' } }] },
    { kind: 'Secret', metadata: metadata('private-marker'), data: { password: 'private-marker' } },
  ] });
  assert.equal(result.matchingReadyPodCount, 1);
  assert.equal(result.endpointsMatchingAllowedPod, 1);
  assert.ok(!JSON.stringify(result).includes('private-marker'));
  assert.ok(!JSON.stringify(result).includes('private-uid'));
});
