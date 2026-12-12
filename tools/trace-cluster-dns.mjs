// Run only by the user. Bounded observation on an existing agent + one read-only DNS lookup.
import { spawn, spawnSync } from 'node:child_process';
import { isIP } from 'node:net';
import { pathToFileURL } from 'node:url';
import { summarizeDnsIdentity } from './diagnose-dns-identity.mjs';
export function summarizeDnsDrops(text, podAddresses, resolvers) {
  const categories = new Set(); const groups = new Map(); let total = 0; let dns = 0; let podDns = 0; let undecoded = 0;
  let queryDropped = false; let replyDropped = false;
  for (const line of text.split('\n')) {
    let event; try { event = JSON.parse(line); } catch { continue; }
    if (event.type !== 'drop') continue;
    total++;
    const l3 = event.summary?.l3; const l4 = event.summary?.l4;
    if (!l3 || !l4) { undecoded++; continue; }
    const reason = String(event.reason ?? '');
    const category = /policy denied/i.test(reason) ? 'policyDenied' :
      /conntrack|\bCT\b/i.test(reason) ? 'connectionTracking' :
        /no service backend|no backend/i.test(reason) ? 'missingBackend' :
          /unroutable|unreachable|no route|FIB lookup/i.test(reason) ? 'routingFailure' :
            /invalid|unknown/i.test(reason) ? 'invalidOrUnknownPacket' : 'otherDrop';
    const group = {
      fromObservedPod: podAddresses.includes(l3.src), toObservedPod: podAddresses.includes(l3.dst),
      protocol: event.summary.udp ? 'UDP' : event.summary.tcp ? 'TCP' : 'other',
      sourcePortIsDns: ['53', '5353'].includes(String(l4.src)),
      destinationPort: ['53', '5353', '5432'].includes(String(l4.dst)) ? Number(l4.dst) : 'other',
      destinationIsConfiguredResolver: resolvers.includes(l3.dst), category,
    };
    const key = JSON.stringify(group);
    groups.set(key, (groups.get(key) ?? 0) + 1);
    const query = resolvers.includes(l3.dst) && String(l4.dst) === '53';
    const reply = resolvers.includes(l3.src) && String(l4.src) === '53';
    if (!query && !reply) continue;
    dns++;
    const fromPod = query && podAddresses.includes(l3.src);
    const toPod = reply && podAddresses.includes(l3.dst);
    if (!fromPod && !toPod) continue;
    podDns++;
    queryDropped ||= fromPod; replyDropped ||= toPod;
    categories.add(category);
  }
  return { totalDropEvents: total, resolverDnsDropEvents: dns, podDnsDropEvents: podDns,
    undecodedDropEvents: undecoded, queryDropped, replyDropped, categories: [...categories],
    dropGroups: [...groups.entries()].slice(0, 20).map(([key, count]) => ({ ...JSON.parse(key), count })) };
}
export function droppedDnsTargets(text, podAddresses) {
  const targets = new Set();
  for (const line of text.split('\n')) {
    let event; try { event = JSON.parse(line); } catch { continue; }
    if (event.type === 'drop' && podAddresses.includes(event.summary?.l3?.src) &&
        event.summary?.udp && String(event.summary?.l4?.dst) === '53' && isIP(event.summary?.l3?.dst)) targets.add(event.summary.l3.dst);
  }
  return [...targets].slice(0, 3);
}
export function summarizeDnsTranslations(services, resolvers, targets) {
  if (!Array.isArray(services)) return { serviceModelRecognized: false, configuredResolverHasService: null, everyDroppedTargetIsBackend: null };
  const specs = services.map(service => service.status?.realized ?? service.spec).filter(Boolean);
  const matching = specs.filter(spec => resolvers.includes(spec['frontend-address']?.ip) && spec['frontend-address']?.port === 53);
  const backends = matching.flatMap(spec => spec['backend-addresses'] ?? []).filter(backend => backend.port === 53).map(backend => backend.ip);
  return { serviceModelRecognized: true, configuredResolverHasService: matching.length > 0,
    everyDroppedTargetIsBackend: targets.length > 0 && targets.every(target => backends.includes(target)) };
}
function run(args, stage) {
  const result = spawnSync('kubectl', ['--request-timeout=10s', ...args], { encoding: 'utf8', timeout: 12000, maxBuffer: 8 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(stage);
  return result.stdout;
}
async function trace() {
  const pod = JSON.parse(run(['-n', 'sensor-hub', 'get', 'pod', 'postgres-0', '-o', 'json'], 'pod_read'));
  const resolv = run(['-n', 'sensor-hub', 'exec', 'postgres-0', '--', 'cat', '/etc/resolv.conf'], 'resolver_read');
  const resolvers = [...resolv.matchAll(/^\s*nameserver\s+([^\s#]+)/gm)].map(match => match[1]).filter(address => isIP(address));
  if (!resolvers.length) throw new Error('resolver_missing');
  const agents = JSON.parse(run(['-n', 'kube-system', 'get', 'pods', '-l', 'k8s-app=cilium', '-o', 'json'], 'agent_discovery'));
  const agent = agents.items?.find(item => item.spec?.nodeName === pod.spec?.nodeName && item.status?.phase === 'Running');
  if (!agent?.metadata?.name) throw new Error('agent_missing');
  let output = ''; let stderr = ''; let overflow = false;
  const observer = spawn('kubectl', ['-n', 'kube-system', 'exec', agent.metadata.name, '--', 'sh', '-c',
    'command -v timeout >/dev/null 2>&1 || exit 127; exec timeout 12s cilium-dbg monitor --type drop -j']);
  let ready;
  const started = new Promise(resolve => { ready = resolve; });
  observer.stdout.on('data', chunk => {
    if (output.length + chunk.length > 2 * 1024 * 1024) { overflow = true; return; }
    output += chunk;
  });
  observer.stderr.on('data', chunk => {
    if (stderr.length < 65536) stderr += chunk;
    if (/listening for events/i.test(stderr)) ready();
  });
  const finished = new Promise(resolve => {
    observer.once('error', () => resolve(null));
    observer.once('close', code => resolve(code));
  });
  const deadline = setTimeout(() => observer.kill('SIGTERM'), 18000);
  try {
    await Promise.race([started, finished, new Promise(resolve => setTimeout(resolve, 1500))]);
    const lookup = JSON.parse(run(['-n', 'sensor-hub', 'exec', 'postgres-0', '--', 'sh', '-c',
      'timeout 8s getent ahostsv4 postgres.sensor-hub.svc.cluster.local. >/dev/null 2>&1; code=$?; printf "{\\"lookupExitCode\\":%s}\\n" "$code"'], 'lookup_execution'));
    const code = await finished;
    const podAddresses = (pod.status?.podIPs ?? []).map(item => item.ip).filter(address => isIP(address));
    const targets = droppedDnsTargets(output, podAddresses);
    let targetIdentity = null; let translation = null; let enrichmentAvailable = false;
    if (targets.length) {
      try {
        const cache = JSON.parse(run(['-n', 'kube-system', 'exec', agent.metadata.name, '--', 'cilium-dbg', 'bpf', 'ipcache', 'list', '-o', 'json'], 'ipcache_read'));
        const identities = JSON.parse(run(['-n', 'kube-system', 'exec', agent.metadata.name, '--', 'cilium-dbg', 'identity', 'list', '-o', 'json'], 'identities_read'));
        targetIdentity = summarizeDnsIdentity(targets.map(target => `nameserver ${target}`).join('\n'), cache, identities);
        const services = JSON.parse(run(['-n', 'kube-system', 'exec', agent.metadata.name, '--', 'cilium-dbg', 'service', 'list', '-o', 'json'], 'service_map_read'));
        translation = summarizeDnsTranslations(services, resolvers, targets);
        enrichmentAvailable = true;
      } catch { /* No raw errors; collected drop evidence remains usable. */ }
    }
    return { readOnly: true, observationSeconds: 12, monitorAvailable: [0, 124].includes(code), monitorExitCode: code,
      lookupExitCode: Number.isSafeInteger(lookup.lookupExitCode) ? lookup.lookupExitCode : null,
      outputTruncated: overflow, enrichmentAvailable, droppedTargetIdentity: targetIdentity, translation,
      ...summarizeDnsDrops(output, podAddresses, resolvers) };
  } finally { clearTimeout(deadline); observer.kill('SIGTERM'); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(await trace(), null, 2)); }
  catch (error) {
    const stages = new Set(['pod_read', 'resolver_read', 'resolver_missing', 'agent_discovery', 'agent_missing', 'lookup_execution']);
    console.log(JSON.stringify({ readOnly: true, failedStage: stages.has(error.message) ? error.message : 'unrecognized_output' }));
    process.exitCode = 1;
  }
}
