import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeGroup, summarizeQuota, summarizeConfiguration } from './diagnose-infra.mjs';

test('diagnostic reports desired count separately from provisioned nodes', () => {
  assert.deepEqual(summarizeGroup({ state: 'scaling-up', count: 1,
    plan: 'STARTER-2xCPU-4GB', anti_affinity: true, nodes: [] }), {
    state: 'scaling-up', count: 1, plan: 'STARTER-2xCPU-4GB', antiAffinity: true,
    nodeCount: 0, nodeStates: [], errorPresent: false,
  });
});

test('diagnostic never echoes arbitrary strings, IDs or error details', () => {
  const marker = 'synthetic-private-marker';
  const result = summarizeGroup({ node_group: { state: marker, plan: marker, uuid: marker,
    count: marker, anti_affinity: marker, error: marker,
    nodes: [{ name: marker, state: marker, ip: marker }] } });
  assert.ok(!JSON.stringify(result).includes(marker));
  assert.equal(result.errorPresent, true);
  assert.equal(result.nodeCount, 1);
});

test('missing API fields are not reported as zero nodes', () => {
  assert.equal(summarizeGroup({}).nodeCount, null);
  assert.equal(summarizeGroup({}).count, null);
});

test('quota diagnostic exposes only selected numeric limits and usage', () => {
  const marker = 'synthetic-private-marker';
  const result = summarizeQuota({ account: { username: marker, credits: marker,
    resource_limits: { cores: 2, memory: 4096, public_ipv4: marker } } },
  { cores: 0, memory: 0, username: marker });
  assert.deepEqual(result.cores, { limit: 2, used: 0 });
  assert.deepEqual(result.memory, { limit: 4096, used: 0 });
  assert.deepEqual(result.public_ipv4, { limit: null, used: null });
  assert.ok(!JSON.stringify(result).includes(marker));
});

test('configuration diagnostic compares expected settings without exposing identifiers', () => {
  const marker = 'synthetic-private-marker';
  const result = summarizeConfiguration({ state: 'running', zone: 'fi-hel2', version: '1.35',
    plan: 'dev-md', private_node_groups: false, network: marker, kubeconfig: marker },
  { plans: { plan: [{ name: 'STARTER-2xCPU-4GB', core_number: 2, memory_amount: 4096,
    storage_size: 30 }] } }, { zones: { zone: [{ id: 'fi-hel2', public: 'yes' }] } },
  { network: { zone: 'fi-hel2', router: marker,
    ip_networks: { ip_network: [{ family: 'IPv4', dhcp: 'yes', address: marker }] } } });
  assert.equal(result.clusterRunning, true);
  assert.equal(result.privateNodeGroups, false);
  assert.equal(result.workerPlanListed, true);
  assert.equal(result.workerMemoryMiB, 4096);
  assert.equal(result.ipv4DhcpEnabled, true);
  assert.ok(!JSON.stringify(result).includes(marker));
  assert.equal(summarizeConfiguration(null, null, null, null).zoneListed, null);
});

test('configuration diagnostic supports the selected trial London zone', () => {
  const result = summarizeConfiguration({ zone: 'uk-lon1' }, null,
    { zones: { zone: [{ id: 'uk-lon1', public: 'yes' }] } },
    { network: { zone: 'uk-lon1' } }, 'uk-lon1');
  assert.equal(result.clusterZoneMatches, true);
  assert.equal(result.networkZoneMatches, true);
  assert.equal(result.zoneListed, true);
});
