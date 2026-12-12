import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { summarizeProbe } from './report-registry-probe.mjs';

test('probe report separates Job elapsed time from kubelet pull duration and redacts identifiers', () => {
  const marker = 'synthetic-private-marker';
  const metadata = { namespace: 'sensor-hub-registry-probe', name: marker, uid: marker, labels: { app: 'registry-probe' } };
  const digest = `sha256:${'a'.repeat(64)}`;
  const result = summarizeProbe({ items: [
    { kind: 'Job', metadata: { ...metadata, name: 'registry-probe' }, status: {
      succeeded: 1, startTime: '2026-01-01T00:00:00Z', completionTime: '2026-01-01T00:00:05Z' } },
    { kind: 'Pod', metadata, spec: { containers: [{ image: `${marker}@${digest}` }] },
      status: { phase: 'Succeeded', containerStatuses: [{ imageID: `${marker}@${digest}` }] } },
    { kind: 'Event', metadata, reason: 'Pulled', involvedObject: { uid: marker },
      message: `Successfully pulled image "${marker}" in 1.5s (1.5s including waiting).` },
    { kind: 'Secret', metadata, data: marker },
  ] });
  assert.equal(result.jobElapsedSeconds, 5);
  assert.equal(result.jobSucceeded, 1);
  assert.deepEqual(result.requestedImageDigests, [digest]);
  assert.deepEqual(result.runtimeImageDigests, [digest]);
  assert.deepEqual(result.pullEvents, [{ reason: 'Pulled', duration: '1.5s', cached: false }]);
  assert.ok(!JSON.stringify(result).includes(marker));
});

test('unknown or cached duration is not reported as zero seconds', () => {
  const metadata = { namespace: 'sensor-hub-registry-probe', uid: 'synthetic-pod', labels: { app: 'registry-probe' } };
  const result = summarizeProbe({ items: [
    { kind: 'Pod', metadata, status: { phase: 'Pending' } },
    { kind: 'Event', metadata, reason: 'Pulled', involvedObject: { uid: metadata.uid },
      message: 'Container image already present on machine' },
    { kind: 'Job', metadata: { namespace: 'default', name: 'registry-probe' }, status: { succeeded: 5 } },
  ] });
  assert.equal(result.jobSucceeded, null);
  assert.equal(result.jobElapsedSeconds, null);
  assert.deepEqual(result.pullEvents, [{ reason: 'Pulled', duration: null, cached: true }]);
  assert.throws(() => summarizeProbe({}));
});

test('failed Job diagnosis keeps warning categories after Pod deletion without raw messages', () => {
  const marker = 'synthetic-private-marker';
  const metadata = { namespace: 'sensor-hub-registry-probe' };
  const result = summarizeProbe({ items: [
    { kind: 'Job', metadata: { ...metadata, name: 'registry-probe' }, status: {
      conditions: [{ type: 'Failed', status: 'True', reason: 'DeadlineExceeded', message: marker }] } },
    { kind: 'Event', metadata, type: 'Warning', reason: 'Failed',
      involvedObject: { kind: 'Pod', name: 'registry-probe-synthetic', uid: marker },
      message: `Failed to pull image ${marker}: 403 Forbidden RBAC: access denied` },
    { kind: 'Event', metadata, type: 'Warning', reason: 'Failed',
      involvedObject: { kind: 'Pod', name: 'other-pod' }, message: 'no such host' },
  ] });
  assert.deepEqual(result.jobFailureReasons, ['DeadlineExceeded']);
  assert.deepEqual(result.warnings, [{ reason: 'Failed', categories: ['authorizationDenied'],
    httpStatuses: [403], authStages: ['registryRbacDenied'] }]);
  assert.ok(!JSON.stringify(result).includes(marker));
  assert.deepEqual(result.podPhases, []);
});

test('Pod Security violations are not reported as registry authentication errors', () => {
  const metadata = { namespace: 'sensor-hub-registry-probe' };
  const result = summarizeProbe({ items: [
    { kind: 'Job', metadata: { ...metadata, name: 'registry-probe' }, spec: { template: { spec: {
      securityContext: { runAsNonRoot: true, runAsUser: 1000 },
      containers: [{ securityContext: { runAsNonRoot: false, allowPrivilegeEscalation: false } }],
    } } } },
    { kind: 'Event', metadata, type: 'Warning', reason: 'FailedCreate',
      involvedObject: { kind: 'Job', name: 'registry-probe' },
      message: 'forbidden: violates PodSecurity restricted: runAsNonRoot != true (synthetic-private-marker)' },
  ] });
  assert.equal(result.jobPodSecurity.runAsNonRoot, true);
  assert.equal(result.jobContainerSecurity[0].runAsNonRoot, false);
  assert.deepEqual(result.warnings[0], { reason: 'FailedCreate',
    categories: ['podSecurityProblem'], podSecurityFields: ['runAsNonRoot'] });
  assert.ok(!JSON.stringify(result).includes('synthetic-private-marker'));
});

test('a replaced Job does not inherit the previous Job warning events', () => {
  const metadata = { namespace: 'sensor-hub-registry-probe' };
  const result = summarizeProbe({ items: [
    { kind: 'Job', metadata: { ...metadata, name: 'registry-probe', uid: 'new-job', creationTimestamp: '2026-01-01T00:05:00Z' } },
    { kind: 'Event', metadata: { ...metadata, creationTimestamp: '2026-01-01T00:00:00Z' }, type: 'Warning',
      reason: 'FailedCreate', involvedObject: { kind: 'Job', name: 'registry-probe', uid: 'old-job' },
      message: 'forbidden: violates PodSecurity runAsNonRoot' },
    { kind: 'Event', metadata: { ...metadata, creationTimestamp: '2026-01-01T00:06:00Z' }, type: 'Warning',
      reason: 'FailedCreate', involvedObject: { kind: 'Job', name: 'registry-probe', uid: 'old-job' },
      message: 'forbidden: violates PodSecurity runAsNonRoot' },
    { kind: 'Event', metadata: { ...metadata, creationTimestamp: '2026-01-01T00:05:10Z' }, type: 'Warning',
      reason: 'Failed', involvedObject: { kind: 'Pod', name: 'registry-probe-synthetic' },
      message: 'failed to pull image: 403 Forbidden' },
  ] });
  assert.deepEqual(result.warnings, [{ reason: 'Failed', categories: ['authorizationDenied'], httpStatuses: [403] }]);
});

test('pull secret checks compare only in memory and never expose credentials', () => {
  const host = 'synthetic.example.invalid';
  const password = 'synthetic-only';
  const list = { items: [{ kind: 'Secret', metadata: {
    namespace: 'sensor-hub-registry-probe', name: 'registry-pull',
  }, type: 'kubernetes.io/dockerconfigjson', data: {
    '.dockerconfigjson': Buffer.from(JSON.stringify({ auths: {
      [host]: { auth: Buffer.from(`k8s-puller:${password}`).toString('base64') },
    } })).toString('base64'),
  } }] };
  const result = summarizeProbe(list, { host, password });
  assert.deepEqual(result.secretChecks, { present: true, expectedType: true, validDockerConfig: true,
    hostMatchesInput: true, usernameMatches: true, passwordMatchesInput: true });
  assert.ok(!JSON.stringify(result).includes(password));
  assert.ok(!JSON.stringify(result).includes(host));
  assert.equal(summarizeProbe(list, { host, password: 'different' }).secretChecks.passwordMatchesInput, false);
  assert.equal(summarizeProbe(list, { host: 'different' }).secretChecks.hostMatchesInput, false);
  assert.equal(summarizeProbe(list).secretChecks.passwordMatchesInput, null);
  assert.equal(summarizeProbe({ items: [] }).secretChecks, null);
});
