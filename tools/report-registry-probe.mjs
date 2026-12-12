import { pathToFileURL } from 'node:url';
import { Buffer } from 'node:buffer';

const namespace = 'sensor-hub-registry-probe';
const phases = new Set(['Pending', 'Running', 'Succeeded', 'Failed', 'Unknown']);
const reasons = new Set(['ImagePullBackOff', 'ErrImagePull', 'CreateContainerConfigError',
  'CreateContainerError', 'RunContainerError', 'InvalidImageName', 'ContainerCreating',
  'PodInitializing', 'OOMKilled', 'Error', 'Completed', 'DeadlineExceeded', 'StartError',
  'BackoffLimitExceeded', 'Failed', 'FailedScheduling', 'FailedMount', 'BackOff', 'FailedCreate',
  'FailedToRetrieveImagePullSecret', 'FailedKillPod', 'FailedPodCreate', 'Unhealthy']);
const safeReason = value => reasons.has(value) ? value : 'unrecognized';
const duration = value => typeof value === 'string' && /^(?:\d+(?:\.\d+)?(?:ns|us|µs|ms|s|m|h))+$/.test(value) ? value : null;

export function summarizeProbe(list, expected = {}) {
  if (!Array.isArray(list?.items)) throw new Error('Expected resource list.');
  const items = list.items.filter(item => item.metadata?.namespace === namespace);
  const job = items.find(item => item.kind === 'Job' && item.metadata?.name === 'registry-probe');
  const secret = items.find(item => item.kind === 'Secret' && item.metadata?.name === 'registry-pull');
  let secretChecks = null;
  if (secret) {
    secretChecks = { present: true, expectedType: secret.type === 'kubernetes.io/dockerconfigjson',
      validDockerConfig: false, hostMatchesInput: null, usernameMatches: null, passwordMatchesInput: null };
    try {
      const config = JSON.parse(Buffer.from(secret.data?.['.dockerconfigjson'] ?? '', 'base64').toString('utf8'));
      secretChecks.validDockerConfig = Boolean(config.auths && typeof config.auths === 'object');
      if (expected.host) {
        const entry = config.auths?.[expected.host];
        secretChecks.hostMatchesInput = Boolean(entry);
        if (typeof entry?.auth === 'string') {
          const decoded = Buffer.from(entry.auth, 'base64').toString('utf8');
          const separator = decoded.indexOf(':');
          secretChecks.usernameMatches = separator >= 0 && decoded.slice(0, separator) === 'k8s-puller';
          if (expected.password) secretChecks.passwordMatchesInput = separator >= 0 && decoded.slice(separator + 1) === expected.password;
        }
      }
    } catch { /* Report only booleans, never malformed secret content. */ }
  }
  const pods = items.filter(item => item.kind === 'Pod' && item.metadata?.labels?.app === 'registry-probe');
  const jobCreated = Date.parse(job?.metadata?.creationTimestamp);
  // Deadline handling can delete the Pod before this report; retain its scoped events.
  const relatedEvent = item => {
    if (item.kind !== 'Event') return false;
    const eventCreated = Date.parse(item.metadata?.creationTimestamp ?? item.firstTimestamp);
    if (Number.isFinite(jobCreated) && Number.isFinite(eventCreated) && eventCreated < jobCreated) return false;
    if (item.involvedObject?.kind === 'Job') {
      if (job?.metadata?.uid && item.involvedObject?.uid && job.metadata.uid !== item.involvedObject.uid) return false;
      return item.involvedObject?.name === 'registry-probe';
    }
    return (item.involvedObject?.kind === 'Pod' && item.involvedObject?.name?.startsWith('registry-probe-')) ||
      pods.some(pod => pod.metadata?.uid === item.involvedObject?.uid);
  };
  const events = items.filter(relatedEvent);
  const pullEvents = events.filter(item => item.reason === 'Pulled').map(item => {
    const match = /\bin ([^\s]+)(?:\s|$)/.exec(item.message ?? '');
    return { reason: 'Pulled', duration: duration(match?.[1]),
      cached: /already present on machine/.test(item.message ?? '') };
  });
  const milliseconds = Date.parse(job?.status?.completion_time ?? job?.status?.completionTime) -
    Date.parse(job?.status?.start_time ?? job?.status?.startTime);
  const bool = value => typeof value === 'boolean' ? value : null;
  const security = context => ({
    runAsNonRoot: bool(context?.runAsNonRoot),
    runAsUser: Number.isSafeInteger(context?.runAsUser) ? context.runAsUser : null,
    allowPrivilegeEscalation: bool(context?.allowPrivilegeEscalation),
    privileged: bool(context?.privileged),
    dropAllCapabilities: Array.isArray(context?.capabilities?.drop) ? context.capabilities.drop.includes('ALL') : null,
    seccompType: ['RuntimeDefault', 'Localhost', 'Unconfined'].includes(context?.seccompProfile?.type)
      ? context.seccompProfile.type : null,
  });
  return {
    jobSucceeded: Number.isSafeInteger(job?.status?.succeeded) ? job.status.succeeded : null,
    jobFailed: Number.isSafeInteger(job?.status?.failed) ? job.status.failed : null,
    secretChecks,
    jobElapsedSeconds: Number.isFinite(milliseconds) && milliseconds >= 0 ? milliseconds / 1000 : null,
    podPhases: pods.map(pod => phases.has(pod.status?.phase) ? pod.status.phase : 'unrecognized'),
    jobFailureReasons: (job?.status?.conditions ?? []).filter(condition =>
      condition.type === 'Failed' && condition.status === 'True').map(condition => safeReason(condition.reason)),
    containerReasons: pods.flatMap(pod => (pod.status?.containerStatuses ?? []).flatMap(status => {
      const state = status.state?.waiting ?? status.state?.terminated;
      return state?.reason ? [safeReason(state.reason)] : [];
    })),
    jobPodSecurity: job ? security(job.spec?.template?.spec?.securityContext) : null,
    jobContainerSecurity: (job?.spec?.template?.spec?.containers ?? []).map(container => security(container.securityContext)),
    warnings: events.filter(item => item.type === 'Warning').slice(-20).map(item => {
      const message = item.message ?? '';
      const patterns = {
        authorizationDenied: /\b403\b|\b401\b|forbidden|RBAC: access denied|unauthorized|authentication required|pull access denied/i,
        notFound: /\b404\b|manifest unknown|not found/i,
        dnsFailure: /no such host|name resolution/i,
        tlsFailure: /x509|certificate|TLS handshake/i,
        timeout: /deadline exceeded|i\/o timeout|timed out|DeadlineExceeded/i,
        secretProblem: /image pull secret|imagePullSecrets|dockerconfigjson|FailedToRetrieveImagePullSecret/i,
        schedulingProblem: /insufficient|unschedulable|didn't match|FailedScheduling/i,
        podSecurityProblem: /PodSecurity|violates.*restricted/i,
        executionProblem: /exec format error|executable file not found|permission denied/i,
      };
      const podSecurity = patterns.podSecurityProblem.test(message);
      const fields = ['runAsNonRoot', 'runAsUser', 'allowPrivilegeEscalation', 'capabilities',
        'seccompProfile', 'hostNetwork', 'hostPath'];
      const httpStatuses = [...new Set((message.match(/\b(?:401|403|404|407)\b/g) ?? []).map(Number))].sort();
      const authStages = [
        ['anonymousTokenFetch', /failed to fetch anonymous token/i],
        ['oauthTokenFetch', /failed to fetch oauth token/i],
        ['registryRbacDenied', /RBAC: access denied/i],
        ['invalidCredentials', /invalid credentials|incorrect password|authentication failed/i],
      ].filter(([, pattern]) => pattern.test(message)).map(([stage]) => stage);
      return { reason: safeReason(item.reason), categories: Object.entries(patterns)
        .filter(([category, pattern]) => pattern.test(message) && !(podSecurity && category === 'authorizationDenied'))
        .map(([category]) => category),
      ...(httpStatuses.length ? { httpStatuses } : {}),
      ...(authStages.length ? { authStages } : {}),
      ...(podSecurity ? { podSecurityFields: fields.filter(field => message.includes(field)) } : {}) };
    }),
    requestedImageDigests: [...new Set(pods.flatMap(pod => (pod.spec?.containers ?? []).flatMap(container => {
      const digest = /@((?:sha256:)[a-f0-9]{64})$/.exec(container.image ?? '');
      return digest ? [digest[1]] : [];
    })))],
    runtimeImageDigests: [...new Set(pods.flatMap(pod => (pod.status?.containerStatuses ?? []).flatMap(status => {
      const digest = /sha256:[a-f0-9]{64}/.exec(status.imageID ?? '');
      return digest ? [digest[0]] : [];
    })))],
    pullEvents,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    let input = '';
    for await (const chunk of process.stdin) {
      input += chunk;
      if (input.length > 4 * 1024 * 1024) throw new Error('Too much data.');
    }
    const secretOnly = process.argv.includes('--secret-only');
    const parsed = JSON.parse(input);
    if (secretOnly && parsed.kind !== 'Secret') throw new Error('Expected single Secret.');
    const report = summarizeProbe(secretOnly ? { items: [parsed] } : parsed, {
      host: process.env.TF_VAR_registry_host, password: process.env.TF_VAR_registry_password,
    });
    console.log(JSON.stringify(secretOnly ? { secretChecks: report.secretChecks } : report, null, 2));
  } catch {
    console.error('Kokeen rajattua raporttia ei voitu muodostaa. Raakaa sisältöä ei tulostettu.');
    process.exitCode = 1;
  }
}
