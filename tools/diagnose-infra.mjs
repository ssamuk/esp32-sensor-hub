import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';

const states = new Set(['running', 'scaling-up', 'scaling-down', 'pending', 'creating', 'error', 'stopped', 'maintenance', 'deleting']);
const plans = new Set(['STARTER-1xCPU-2GB', 'STARTER-2xCPU-2GB', 'STARTER-2xCPU-4GB']);

export function summarizeQuota(accountBody, usageBody) {
  const account = accountBody?.account ?? accountBody;
  const limits = account?.resource_limits;
  const fields = ['cores', 'memory', 'storage_total', 'storage_standard', 'storage_maxiops',
    'public_ipv4', 'public_ipv6', 'networks', 'routers', 'managed_kubernetes'];
  const numeric = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
  return Object.fromEntries(fields.map(field => [field, {
    limit: numeric(limits?.[field]), used: numeric(usageBody?.[field]),
  }]));
}

export function summarizeConfiguration(clusterBody, planBody, zoneBody, networkBody, expectedZone = 'fi-hel2') {
  const cluster = clusterBody?.cluster ?? clusterBody;
  const network = networkBody?.network ?? networkBody;
  const availablePlans = planBody?.plans?.plan;
  const availableZones = zoneBody?.zones?.zone;
  const worker = Array.isArray(availablePlans)
    ? availablePlans.find(item => item.name === 'STARTER-2xCPU-4GB') : null;
  const zone = Array.isArray(availableZones)
    ? availableZones.find(item => item.id === expectedZone) : null;
  const numeric = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
  const boolean = value => typeof value === 'boolean' ? value : null;
  const subnets = network?.ip_networks?.ip_network;
  return {
    clusterRunning: typeof cluster?.state === 'string' ? cluster.state === 'running' : null,
    clusterZoneMatches: typeof cluster?.zone === 'string' ? cluster.zone === expectedZone : null,
    clusterVersionMatches: typeof cluster?.version === 'string' ? cluster.version === '1.35' : null,
    clusterDevelopmentPlan: typeof cluster?.plan === 'string' ? cluster.plan === 'dev-md' : null,
    privateNodeGroups: boolean(cluster?.private_node_groups),
    workerPlanListed: Array.isArray(availablePlans) ? Boolean(worker) : null,
    workerCores: numeric(worker?.core_number), workerMemoryMiB: numeric(worker?.memory_amount),
    workerStorageGiB: numeric(worker?.storage_size),
    zoneListed: Array.isArray(availableZones) ? Boolean(zone) : null,
    zonePublic: zone && ['yes', 'no'].includes(zone.public) ? zone.public === 'yes' : null,
    networkZoneMatches: typeof network?.zone === 'string' ? network.zone === expectedZone : null,
    networkRouterAttached: typeof network?.router === 'string' ? network.router.length > 0 : null,
    ipv4DhcpEnabled: Array.isArray(subnets)
      ? subnets.some(item => item.family === 'IPv4' && ['yes', true].includes(item.dhcp)) : null,
  };
}

async function getJson(path) {
  const response = await fetch(`https://api.upcloud.com/1.3${path}`, {
    method: 'GET', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { Authorization: `Bearer ${process.env.UPCLOUD_TOKEN}`, Accept: 'application/json' },
  });
  return { status: response.status, body: response.ok ? await response.json() : null };
}

// Only schema-defined fields and known values; no IDs, addresses, names or raw errors.
export function summarizeGroup(body) {
  const group = body?.node_group ?? body;
  return {
    state: states.has(group?.state) ? group.state : 'unrecognized-or-missing',
    count: Number.isSafeInteger(group?.count) && group.count >= 0 ? group.count : null,
    plan: plans.has(group?.plan) ? group.plan : 'unrecognized-or-missing',
    antiAffinity: typeof group?.anti_affinity === 'boolean' ? group.anti_affinity : null,
    nodeCount: Array.isArray(group?.nodes) ? group.nodes.length : null,
    nodeStates: Array.isArray(group?.nodes) ? group.nodes.map(node =>
      states.has(node.state) ? node.state : 'unrecognized-or-missing') : [],
    errorPresent: Boolean(group?.error || group?.errors?.length),
  };
}

async function main() {
  const zoneArgument = process.argv.slice(2).find(argument => argument.startsWith('--zone='));
  const expectedZone = zoneArgument ? zoneArgument.slice('--zone='.length) : 'fi-hel2';
  if (!['fi-hel1', 'fi-hel2', 'uk-lon1'].includes(expectedZone)) {
    console.error('Tuntematon diagnostiikan sijainti.');
    process.exitCode = 1;
    return;
  }
  if (!process.env.UPCLOUD_TOKEN) {
    console.error('UPCLOUD_TOKEN puuttuu tästä Terminal-istunnosta. Älä anna tokenia komentoriviargumenttina.');
    process.exitCode = 1;
    return;
  }
  if (process.argv.includes('--quotas')) {
    try {
      const account = await getJson('/account');
      const usage = await getJson('/account/resource-usage');
      console.log(JSON.stringify({ readOnly: true, accountHttpStatus: account.status,
        usageHttpStatus: usage.status, memoryUnit: 'MiB', storageUnit: 'GiB',
        resources: summarizeQuota(account.body, usage.body) }, null, 2));
      if (account.status !== 200 || usage.status !== 200) process.exitCode = 1;
    } catch {
      console.error('Kiintiökysely epäonnistui tai ylitti aikarajan. Yksityiskohtia ei tulostettu.');
      process.exitCode = 1;
    }
    return;
  }
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  let id;
  try { id = (await prompt.question('Klusterin UUID (vain paikalliseen kyselyyn): ')).trim(); }
  finally { prompt.close(); }
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)) {
    console.error('Virheellinen UUID. Kyselyä ei tehty.');
    process.exitCode = 1;
    return;
  }
  try {
    if (process.argv.includes('--configuration')) {
      const cluster = await getJson(`/kubernetes/${id}`);
      const plan = await getJson('/plan');
      const zone = await getJson('/zone');
      const clusterData = cluster.body?.cluster ?? cluster.body;
      const networkId = clusterData?.network;
      const network = typeof networkId === 'string' && /^[a-f0-9-]{36}$/i.test(networkId)
        ? await getJson(`/network/${networkId}`) : { status: null, body: null };
      console.log(JSON.stringify({ readOnly: true, httpStatuses: {
        cluster: cluster.status, plans: plan.status, zones: zone.status, network: network.status,
      }, configuration: summarizeConfiguration(cluster.body, plan.body, zone.body, network.body, expectedZone) }, null, 2));
      if ([cluster, plan, zone, network].some(item => item.status !== 200)) process.exitCode = 1;
      return;
    }
    const response = await getJson(`/kubernetes/${id}/node-groups/workers`);
    if (response.status !== 200) {
      console.log(JSON.stringify({ httpStatus: response.status, readOnly: true }));
      process.exitCode = 1;
      return;
    }
    console.log(JSON.stringify({ httpStatus: response.status, readOnly: true,
      group: summarizeGroup(response.body) }, null, 2));
  } catch {
    console.error('Read-only-kysely epäonnistui tai ylitti 15 sekuntia. Yksityiskohtia ei tulostettu.');
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
