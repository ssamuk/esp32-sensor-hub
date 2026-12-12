import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeDnsIdentity, summarizeDnsPolicy, dnsBackendSelectors } from './diagnose-dns-identity.mjs';
test('DNS identity diagnosis recognizes control-plane labels without reflecting addresses or arbitrary labels', () => {
  const report = summarizeDnsIdentity('nameserver 192.0.2.53\nsearch private-marker', {
    '192.0.2.0/24': ['identity=2 tunnelendpoint=private-marker'],
    '192.0.2.53/32': ['identity=7 encryptkey=0 tunnelendpoint=private-marker'],
  }, [{ id: 2, labels: ['reserved:world'] }, { id: 7, labels: ['reserved:kube-apiserver', 'reserved:remote-node', 'private-marker'] }]);
  assert.deepEqual(report.resolvers[0].reservedLabels, ['reserved:kube-apiserver', 'reserved:remote-node']);
  assert.equal(report.resolvers[0].ipcacheEntryFound, true);
  assert.ok(!JSON.stringify(report).includes('192.0.2.53'));
  assert.ok(!JSON.stringify(report).includes('private-marker'));
});
test('DNS identity diagnosis reports unknown targets rather than inventing an identity', () => {
  const report = summarizeDnsIdentity('nameserver 2001:db8::53', {}, []);
  assert.equal(report.resolvers[0].ipcacheEntryFound, false);
  assert.equal(report.resolvers[0].identityDecoded, false);
  assert.deepEqual(report.resolvers[0].reservedLabels, []);
});

test('live DNS policy report verifies actual resolver and both protocols without printing its address', () => {
  const result = summarizeDnsPolicy('nameserver 192.0.2.53', { items: [{ metadata: { namespace: 'sensor-hub', name: 'dns' },
    spec: { podSelector: {}, policyTypes: ['Egress'], egress: [{ to: [{ ipBlock: { cidr: '192.0.2.53/32' } }], ports: [{ port: 53, protocol: 'UDP' }, { port: 53, protocol: 'TCP' }] }] } }] });
  assert.equal(result.everyResolverHasExactRule, true);
  assert.equal(result.selectsAllNamespacePods, true);
  assert.equal(result.udp53Allowed, true);
  assert.equal(result.tcp53Allowed, true);
  assert.equal(result.onlyDnsPortsInResolverRules, true);
  assert.ok(!JSON.stringify(result).includes('192.0.2.53'));
});
test('live DNS policy report does not consider a mismatched resolver or missing protocol sufficient', () => {
  const result = summarizeDnsPolicy('nameserver 192.0.2.53', { items: [{ metadata: { namespace: 'sensor-hub', name: 'dns' },
    spec: { podSelector: {}, policyTypes: ['Egress'], egress: [{ to: [{ ipBlock: { cidr: '192.0.2.54/32' } }], ports: [{ port: 53, protocol: 'UDP' }] }] } }] });
  assert.equal(result.everyResolverHasExactRule, false);
  assert.equal(result.udp53Allowed, false);
  assert.equal(result.tcp53Allowed, false);
});

test('DNS backend labels support a native selector only with namespace metadata and stable DNS labels', () => {
  const services = [{ spec: { 'frontend-address': { ip: '192.0.2.53', port: 53 }, 'backend-addresses': [{ ip: '192.0.2.99', port: 53 }] } }];
  const cache = { '192.0.2.99/32': ['identity=10000 tunnelendpoint=private-marker'] };
  const labels = ['k8s:io.kubernetes.pod.namespace=private-system', 'k8s:io.cilium.k8s.namespace.labels.kubernetes.io/metadata.name=private-system', 'k8s:k8s-app=kube-dns', 'private-marker'];
  const result = dnsBackendSelectors('nameserver 192.0.2.53', services, cache, [{ id: 10000, labels }]);
  assert.equal(result.report.nativeSelectorsAvailable, true);
  assert.deepEqual(result.selectors, [{ namespace: 'private-system', pod_labels: { 'k8s-app': 'kube-dns' } }]);
  assert.ok(!JSON.stringify(result.report).includes('private-system'));
  assert.ok(!JSON.stringify(result.report).includes('private-marker'));
  assert.ok(!JSON.stringify(result.report).includes('192.0.2.99'));
  const unavailable = dnsBackendSelectors('nameserver 192.0.2.53', services, cache, [{ id: 10000, labels: labels.filter(label => !label.includes('metadata.name=')) }]);
  assert.equal(unavailable.report.nativeSelectorsAvailable, false);
  assert.deepEqual(unavailable.selectors, []);
});

test('DNS backend settings writer keeps private selectors off stdout and refuses overwrite', async t => {
  const { writeDnsBackendSettings } = await import('./diagnose-dns-identity.mjs');
  const { mkdtemp, readFile, stat, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const directory = await mkdtemp(join(tmpdir(), 'dns-selector-settings-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'settings.json');
  const value = { report: { nativeSelectorsAvailable: true }, selectors: [{ namespace: 'private-marker', pod_labels: { app: 'coredns' } }] };
  const result = await writeDnsBackendSettings(value, path);
  assert.equal(result.created, true);
  assert.ok(!JSON.stringify(result).includes('private-marker'));
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { dns_backend_selectors: value.selectors });
  await assert.rejects(writeDnsBackendSettings(value, path), { code: 'EEXIST' });
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { dns_backend_selectors: value.selectors });
});
