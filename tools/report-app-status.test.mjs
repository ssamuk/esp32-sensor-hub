import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeAppStatus } from './report-app-status.mjs';
const meta = (name, extra = {}) => ({ namespace: 'sensor-hub', name, ...extra });
test('app status separates completed database provisioning from a failed migration without exposing identifiers', () => {
  const result = summarizeAppStatus({ items: [
    { kind: 'StatefulSet', metadata: meta('postgres'), spec: { replicas: 1 }, status: { readyReplicas: 1 } },
    { kind: 'PersistentVolumeClaim', metadata: meta('postgres-data'), spec: { storageClassName: 'sensor-hub-standard-retain', resources: { requests: { storage: '20Gi' } } }, status: { phase: 'Bound' } },
    { kind: 'Job', metadata: meta('migrate-aaaaaaaaaaaa', { uid: 'private-marker', creationTimestamp: '2030-01-01T00:00:00Z' }), status: { failed: 1, conditions: [{ type: 'Failed', status: 'True', reason: 'DeadlineExceeded' }] } },
    { kind: 'Event', metadata: meta('private-event'), type: 'Warning', reason: 'Failed', involvedObject: { kind: 'Pod', name: 'migrate-aaaaaaaaaaaa-private' }, message: 'private-marker: 403 Forbidden https://private.invalid' },
    { kind: 'Secret', metadata: meta('app-settings'), data: { password: 'private-marker' } },
  ] });
  assert.equal(result.database.readyReplicas, 1);
  assert.equal(result.storage[0].phase, 'Bound');
  assert.equal(result.migration.jobFailed, 1);
  assert.deepEqual(result.migration.warnings[0].httpStatuses, [403]);
  assert.ok(!JSON.stringify(result).includes('private-marker'));
  assert.ok(!JSON.stringify(result).includes('private.invalid'));
});
test('app status reports container exit and ignores previous Job warnings', () => {
  const result = summarizeAppStatus({ items: [
    { kind: 'Job', metadata: meta('migrate-aaaaaaaaaaaa', { uid: 'old', creationTimestamp: '2030-01-01T00:00:00Z' }) },
    { kind: 'Job', metadata: meta('migrate-bbbbbbbbbbbb', { uid: 'current', creationTimestamp: '2030-01-02T00:00:00Z' }), status: { failed: 1 } },
    { kind: 'Pod', metadata: meta('private-pod', { labels: { app: 'migrate' }, ownerReferences: [{ uid: 'current' }] }), status: { phase: 'Failed', containerStatuses: [{ state: { terminated: { reason: 'Error', exitCode: 1 } } }] } },
    { kind: 'Event', metadata: meta('private-event', { creationTimestamp: '2030-01-01T00:00:00Z' }), involvedObject: { kind: 'Job', uid: 'old', name: 'migrate-aaaaaaaaaaaa' }, type: 'Warning', reason: 'FailedCreate', message: 'PodSecurity' },
  ] });
  assert.deepEqual(result.migration.containerReasons, ['Error']);
  assert.equal(result.migration.pods[0].containers[0].exitCode, 1);
  assert.deepEqual(result.migration.warnings, []);
  assert.equal(result.applications[0].present, false);
});

test('app status exposes web crash state and previous exit without leaking its logs or configuration', () => {
  const result = summarizeAppStatus({ items: [
    { kind: 'Deployment', metadata: meta('web'), status: { readyReplicas: 0 } },
    { kind: 'Pod', metadata: meta('private-marker', { uid: 'private-uid', labels: { app: 'web' } }),
      spec: { containers: [{ env: [{ name: 'SECRET', value: 'private-marker' }] }] },
      status: { phase: 'Running', containerStatuses: [{ state: { waiting: { reason: 'CrashLoopBackOff', message: 'private-marker' } },
        lastState: { terminated: { reason: 'Error', exitCode: 1, message: 'private-marker' } }, restartCount: 12 }] } },
    { kind: 'Event', metadata: meta('private-event'), type: 'Warning', reason: 'Unhealthy', involvedObject: { kind: 'Pod', uid: 'private-uid', name: 'private-marker' }, message: 'private-marker' },
  ] });
  const web = result.applications.find(app => app.role === 'web');
  assert.equal(web.readyReplicas, 0);
  assert.equal(web.pods[0].containers[0].reason, 'CrashLoopBackOff');
  assert.equal(web.pods[0].containers[0].lastTermination.exitCode, 1);
  assert.equal(web.warnings[0].reason, 'Unhealthy');
  assert.ok(!JSON.stringify(result).includes('private-marker'));
  assert.ok(!JSON.stringify(result).includes('private-uid'));
});
