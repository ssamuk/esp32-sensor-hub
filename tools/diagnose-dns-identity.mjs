// Run only by the user. Reads pod resolver settings and Cilium maps, never writes cluster/local settings.
import { spawnSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { isIP, BlockList } from 'node:net';
import { pathToFileURL } from 'node:url';
const allowedLabels = new Set(['reserved:host', 'reserved:world', 'reserved:world-ipv4', 'reserved:world-ipv6',
  'reserved:remote-node', 'reserved:kube-apiserver', 'reserved:health', 'reserved:init', 'reserved:ingress']);
export function summarizeDnsIdentity(resolv, cache, identities) {
  const resolvers = [...new Set([...resolv.matchAll(/^\s*nameserver\s+([^\s#]+)/gm)].map(match => match[1]))];
  if (!resolvers.length || resolvers.some(address => !isIP(address))) throw new Error('invalid resolvers');
  const records = Array.isArray(identities) ? identities : [];
  return { readOnly: true, resolverCount: resolvers.length, resolvers: resolvers.map(address => {
    const family = isIP(address) === 4 ? 'ipv4' : 'ipv6';
    const matches = [];
    for (const [cidr, entries] of Object.entries(cache)) {
      const [base, suffix] = cidr.split('/'); const prefix = Number(suffix);
      if (isIP(base) !== isIP(address) || !Number.isInteger(prefix) || prefix < 0 || prefix > (family === 'ipv4' ? 32 : 128)) continue;
      const block = new BlockList(); block.addSubnet(base, prefix, family);
      if (block.check(address, family)) matches.push({ prefix, entries });
    }
    const match = matches.sort((a, b) => b.prefix - a.prefix)[0];
    const values = Array.isArray(match?.entries) ? match.entries : match ? [match.entries] : [];
    const ids = values.flatMap(value => {
      const number = typeof value === 'number' ? value : Number(/\bidentity=(\d+)\b/.exec(String(value))?.[1]);
      return Number.isSafeInteger(number) && number >= 0 ? [number] : [];
    });
    const labels = [...new Set(records.filter(record => ids.includes(Number(record.id))).flatMap(record =>
      Array.isArray(record.labels) ? record.labels.filter(label => allowedLabels.has(label)) : []))];
    return { family, ipcacheEntryFound: Boolean(match), identityDecoded: ids.length > 0, reservedLabels: labels,
      nonReservedIdentity: ids.some(id => records.some(record => Number(record.id) === id &&
        Array.isArray(record.labels) && record.labels.length > 0 && !record.labels.some(label => allowedLabels.has(label)))) };
  }) };
}
export function dnsBackendSelectors(resolv, services, cache, identities) {
  const resolvers = [...resolv.matchAll(/^\s*nameserver\s+([^\s#]+)/gm)].map(match => match[1]).filter(address => isIP(address));
  if (!resolvers.length || !Array.isArray(services) || !Array.isArray(identities)) throw new Error('unrecognized topology');
  const specs = services.map(service => service.status?.realized ?? service.spec).filter(Boolean);
  const backends = [...new Set(specs.filter(spec => resolvers.includes(spec['frontend-address']?.ip) && spec['frontend-address']?.port === 53)
    .flatMap(spec => spec['backend-addresses'] ?? []).filter(backend => backend.port === 53 && isIP(backend.ip)).map(backend => backend.ip))];
  if (!backends.length || backends.length > 10) throw new Error('unrecognized backends');
  const selectors = []; const checks = [];
  for (const address of backends) {
    const family = isIP(address) === 4 ? 'ipv4' : 'ipv6';
    const matches = Object.entries(cache).flatMap(([cidr, entries]) => {
      const [base, suffix] = cidr.split('/'); const prefix = Number(suffix);
      if (isIP(base) !== isIP(address) || !Number.isInteger(prefix) || prefix < 0 || prefix > (family === 'ipv4' ? 32 : 128)) return [];
      const block = new BlockList(); block.addSubnet(base, prefix, family);
      return block.check(address, family) ? [{ prefix, entries }] : [];
    }).sort((a, b) => b.prefix - a.prefix);
    const values = Array.isArray(matches[0]?.entries) ? matches[0].entries : [];
    const ids = values.map(value => Number(/\bidentity=(\d+)\b/.exec(String(value))?.[1])).filter(Number.isSafeInteger);
    const labels = identities.filter(record => ids.includes(Number(record.id))).flatMap(record => Array.isArray(record.labels) ? record.labels : []);
    const namespace = labels.find(label => label.startsWith('k8s:io.kubernetes.pod.namespace='))?.split('=')[1];
    const namespaceMatches = Boolean(namespace && labels.includes(`k8s:io.cilium.k8s.namespace.labels.kubernetes.io/metadata.name=${namespace}`));
    const podLabels = {};
    for (const key of ['k8s-app', 'app.kubernetes.io/name', 'app']) {
      const prefix = `k8s:${key}=`;
      const value = labels.find(label => label.startsWith(prefix))?.slice(prefix.length);
      if (value && /dns/i.test(value) && /^[A-Za-z0-9_.-]{1,63}$/.test(value)) podLabels[key] = value;
    }
    const podNamespaceIdentified = typeof namespace === 'string' && /^[a-z0-9][a-z0-9-]{0,62}$/.test(namespace);
    const stableDnsPodLabelFound = Object.keys(podLabels).length > 0;
    checks.push({ podNamespaceIdentified, namespaceMetadataLabelMatches: namespaceMatches, stableDnsPodLabelFound });
    if (podNamespaceIdentified && namespaceMatches && stableDnsPodLabelFound) selectors.push({ namespace, pod_labels: podLabels });
  }
  return { selectors: [...new Map(selectors.map(selector => [JSON.stringify(selector), selector])).values()],
    report: { readOnly: true, backendCount: backends.length, checks,
      nativeSelectorsAvailable: selectors.length === backends.length } };
}
export async function writeDnsBackendSettings(result, destination) {
  if (!result.report.nativeSelectorsAvailable || result.selectors.length < 1) throw new Error('backend_labels_unavailable');
  await writeFile(destination, JSON.stringify({ dns_backend_selectors: result.selectors }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return { created: true, selectorCount: result.selectors.length, valuesPrinted: false, terraformExecuted: false };
}
export function summarizeDnsPolicy(resolv, list) {
  const resolvers = [...new Set([...resolv.matchAll(/^\s*nameserver\s+([^\s#]+)/gm)].map(match => match[1]))];
  if (!resolvers.length || resolvers.some(address => !isIP(address))) throw new Error('invalid resolvers');
  const policy = list.items?.find(item => item.metadata?.namespace === 'sensor-hub' && item.metadata?.name === 'dns');
  const egress = policy?.spec?.egress ?? [];
  const expected = resolvers.map(address => `${address}/${isIP(address) === 4 ? 32 : 128}`);
  const matchingRules = egress.filter(rule => rule.to?.some(peer => expected.includes(peer.ipBlock?.cidr)));
  const destinations = egress.flatMap(rule => rule.to ?? []);
  return { readOnly: true, resolverCount: resolvers.length, dnsPolicyPresent: Boolean(policy),
    selectsAllNamespacePods: Boolean(policy && Object.keys(policy.spec?.podSelector?.matchLabels ?? {}).length === 0 &&
      (policy.spec?.podSelector?.matchExpressions ?? []).length === 0),
    egressPolicyType: policy?.spec?.policyTypes?.includes('Egress') ?? false,
    everyResolverHasExactRule: expected.every(cidr => destinations.some(peer => peer.ipBlock?.cidr === cidr)),
    udp53Allowed: expected.every(cidr => matchingRules.some(rule => rule.to.some(peer => peer.ipBlock?.cidr === cidr) &&
      rule.ports?.some(port => String(port.port) === '53' && port.protocol === 'UDP'))),
    tcp53Allowed: expected.every(cidr => matchingRules.some(rule => rule.to.some(peer => peer.ipBlock?.cidr === cidr) &&
      rule.ports?.some(port => String(port.port) === '53' && port.protocol === 'TCP'))),
    onlyDnsPortsInResolverRules: matchingRules.length > 0 && matchingRules.every(rule => rule.ports?.length > 0 &&
      rule.ports.every(port => String(port.port) === '53' && ['TCP', 'UDP'].includes(port.protocol))),
    otherPolicyCount: (list.items ?? []).filter(item => item.metadata?.namespace === 'sensor-hub' && item.metadata?.name !== 'dns').length,
  };
}
function run(args, stage) {
  const result = spawnSync('kubectl', ['--request-timeout=10s', ...args], { encoding: 'utf8', timeout: 12000, maxBuffer: 8 * 1024 * 1024 });
  if (result.status !== 0) {
    const error = new Error(stage);
    error.permissionDenied = /forbidden|unauthorized/i.test(result.stderr ?? '');
    throw error;
  }
  return result.stdout;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.includes('--policy-only')) {
      const resolv = run(['-n', 'sensor-hub', 'exec', 'postgres-0', '--', 'cat', '/etc/resolv.conf'], 'resolver_read');
      const list = JSON.parse(run(['-n', 'sensor-hub', 'get', 'networkpolicies', '-o', 'json'], 'policy_read'));
      console.log(JSON.stringify(summarizeDnsPolicy(resolv, list), null, 2));
      process.exit(0);
    }
    const pod = JSON.parse(run(['-n', 'sensor-hub', 'get', 'pod', 'postgres-0', '-o', 'json'], 'database_pod_read'));
    const resolv = run(['-n', 'sensor-hub', 'exec', 'postgres-0', '--', 'cat', '/etc/resolv.conf'], 'resolver_read');
    const agents = JSON.parse(run(['-n', 'kube-system', 'get', 'pods', '-l', 'k8s-app=cilium', '-o', 'json'], 'agent_discovery'));
    const agent = agents.items?.find(item => item.spec?.nodeName === pod.spec?.nodeName && item.status?.phase === 'Running');
    if (!agent?.metadata?.name) throw new Error('agent_not_found');
    const cache = JSON.parse(run(['-n', 'kube-system', 'exec', agent.metadata.name, '--', 'cilium-dbg', 'bpf', 'ipcache', 'list', '-o', 'json'], 'ipcache_read'));
    const identities = JSON.parse(run(['-n', 'kube-system', 'exec', agent.metadata.name, '--', 'cilium-dbg', 'identity', 'list', '-o', 'json'], 'identities_read'));
    if (process.argv.includes('--backend-labels') || process.argv.includes('--prepare-backend-selectors')) {
      const services = JSON.parse(run(['-n', 'kube-system', 'exec', agent.metadata.name, '--', 'cilium-dbg', 'service', 'list', '-o', 'json'], 'service_map_read'));
      const result = dnsBackendSelectors(resolv, services, cache, identities);
      if (process.argv.includes('--prepare-backend-selectors')) {
        process.umask(0o077);
        console.log(JSON.stringify(await writeDnsBackendSettings(result, new URL('../infra/kubernetes/dns-selectors.auto.tfvars.json', import.meta.url)), null, 2));
      } else console.log(JSON.stringify(result.report, null, 2));
      process.exit(0);
    }
    console.log(JSON.stringify(summarizeDnsIdentity(resolv, cache, identities), null, 2));
  } catch (error) {
    const stages = new Set(['database_pod_read', 'resolver_read', 'agent_discovery', 'agent_not_found', 'ipcache_read', 'identities_read', 'policy_read', 'service_map_read']);
    console.log(JSON.stringify({ readOnly: true, failedStage: error.code === 'EEXIST' ? 'local_file_already_exists' : stages.has(error.message) ? error.message : 'unrecognized_output', permissionDenied: error.permissionDenied === true }));
    process.exitCode = 1;
  }
}
