// Run by the user against a read-only Kubernetes resource list. Never prints raw events or env.
import { pathToFileURL } from 'node:url';
import { summarizeProbe } from './report-registry-probe.mjs';
const phases = new Set(['Pending', 'Running', 'Succeeded', 'Failed', 'Unknown']);
const reasons = new Set(['ImagePullBackOff', 'ErrImagePull', 'CreateContainerConfigError', 'CreateContainerError',
  'RunContainerError', 'CrashLoopBackOff', 'ContainerCreating', 'PodInitializing', 'OOMKilled', 'Error', 'Completed', 'StartError']);
const safeNumber = value => Number.isSafeInteger(value) ? value : null;
function podStatus(pod) {
  return { phase: phases.has(pod.status?.phase) ? pod.status.phase : 'unrecognized',
    ready: pod.status?.conditions?.some(condition => condition.type === 'Ready' && condition.status === 'True') ?? false,
    containers: (pod.status?.containerStatuses ?? []).map(status => {
      const state = status.state?.waiting ?? status.state?.terminated;
      return { reason: state?.reason ? (reasons.has(state.reason) ? state.reason : 'unrecognized') : null,
        exitCode: safeNumber(status.state?.terminated?.exitCode), restartCount: safeNumber(status.restartCount),
        lastTermination: status.lastState?.terminated ? {
          reason: reasons.has(status.lastState.terminated.reason) ? status.lastState.terminated.reason : 'unrecognized',
          exitCode: safeNumber(status.lastState.terminated.exitCode),
        } : null };
    }) };
}
function scopedReport(items, role, job) {
  const originalJobName = job?.metadata?.name;
  const rolePods = items.filter(item => item.kind === 'Pod' && item.metadata?.labels?.app === role &&
    (!job?.metadata?.uid || item.metadata?.ownerReferences?.some(owner => owner.uid === job.metadata.uid)));
  const podUids = new Set(rolePods.map(pod => pod.metadata?.uid).filter(Boolean));
  const selected = items.filter(item => item === job || rolePods.includes(item) || (item.kind === 'Event' &&
    ((originalJobName && (item.involvedObject?.name === originalJobName || item.involvedObject?.name?.startsWith(`${originalJobName}-`))) ||
      podUids.has(item.involvedObject?.uid) || (role === 'postgres' && item.involvedObject?.name?.startsWith('postgres-')))));
  const normalized = selected.map(item => {
    const result = { ...item, metadata: { ...item.metadata, namespace: 'sensor-hub-registry-probe' } };
    if (item === job) result.metadata.name = 'registry-probe';
    if (item.kind === 'Pod') result.metadata.labels = { app: 'registry-probe' };
    if (item.kind === 'Event') {
      result.involvedObject = { ...item.involvedObject };
      if (item.involvedObject?.kind === 'Job') result.involvedObject.name = 'registry-probe';
      if (item.involvedObject?.kind === 'Pod') result.involvedObject.name = 'registry-probe-pod';
    }
    return result;
  });
  return summarizeProbe({ items: normalized });
}
export function summarizeAppStatus(list) {
  if (!Array.isArray(list?.items)) throw new Error('resource list required');
  const items = list.items.filter(item => item.metadata?.namespace === 'sensor-hub');
  const jobs = items.filter(item => item.kind === 'Job' && /^migrate-[a-f0-9]{12}$/.test(item.metadata?.name ?? ''));
  const job = jobs.sort((a, b) => Date.parse(b.metadata.creationTimestamp) - Date.parse(a.metadata.creationTimestamp))[0];
  const postgres = items.find(item => item.kind === 'StatefulSet' && item.metadata?.name === 'postgres');
  const dbReport = scopedReport(items, 'postgres');
  return {
    readOnly: true,
    migration: { ...scopedReport(items, 'migrate', job),
      pods: items.filter(item => item.kind === 'Pod' && item.metadata?.labels?.app === 'migrate' &&
        (!job?.metadata?.uid || item.metadata?.ownerReferences?.some(owner => owner.uid === job.metadata.uid))).map(podStatus) },
    database: { desiredReplicas: postgres?.spec?.replicas ?? null, readyReplicas: safeNumber(postgres?.status?.readyReplicas),
      pods: items.filter(item => item.kind === 'Pod' && item.metadata?.labels?.app === 'postgres').map(podStatus),
      warnings: dbReport.warnings },
    storage: items.filter(item => item.kind === 'PersistentVolumeClaim' && item.metadata?.name === 'postgres-data').map(item => ({
      phase: ['Pending', 'Bound', 'Lost'].includes(item.status?.phase) ? item.status.phase : 'unrecognized',
      expectedClass: item.spec?.storageClassName === 'sensor-hub-standard-retain',
      requested20Gi: item.spec?.resources?.requests?.storage === '20Gi',
    })),
    applications: ['api', 'web'].map(role => {
      const deployment = items.find(item => item.kind === 'Deployment' && item.metadata?.name === role);
      return { role, present: Boolean(deployment), readyReplicas: safeNumber(deployment?.status?.readyReplicas),
        pods: items.filter(item => item.kind === 'Pod' && item.metadata?.labels?.app === role).map(podStatus),
        warnings: scopedReport(items, role).warnings };
    }),
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    let input = '';
    for await (const chunk of process.stdin) { input += chunk; if (input.length > 8 * 1024 * 1024) throw new Error('size'); }
    console.log(JSON.stringify(summarizeAppStatus(JSON.parse(input)), null, 2));
  } catch {
    console.error('Sovelluksen rajattua tilaraporttia ei voitu muodostaa. Raakaa sisältöä ei tulostettu.');
    process.exitCode = 1;
  }
}
