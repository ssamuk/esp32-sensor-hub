import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isAbsolute, resolve } from 'node:path';

process.umask(0o077);
const cwd = fileURLToPath(new URL('../infra/kubernetes/', import.meta.url));
const terraform = process.env.TERRAFORM_BIN ?? 'terraform';
if (terraform !== 'terraform' && !isAbsolute(terraform)) throw new Error('TERRAFORM_BIN: käytä absoluuttista polkua.');
const env = { ...process.env, TF_LOG: '', TF_LOG_CORE: '', TF_LOG_PROVIDER: '', TF_LOG_PATH: '',
  TF_CLI_ARGS: '', TF_CLI_ARGS_plan: '', TF_CLI_ARGS_apply: '' };
mkdirSync(resolve(cwd, 'plans'), { recursive: true, mode: 0o700 });
const run = args => spawnSync(terraform, args, { cwd, env, encoding: 'utf8',
  maxBuffer: 16 * 1024 * 1024, timeout: 180000 });
const inspectSaved = process.argv.includes('--inspect-saved');
const publicCandidate = process.argv.includes('--public-candidate');
const plan = inspectSaved ? { status: 0 } : run(['plan', '-input=false', '-detailed-exitcode', '-out=plans/app.tfplan',
  ...(publicCandidate ? ['-var=expose_public=true', '-var=public_network_controls_verified=true'] : [])]);
if (!inspectSaved) writeFileSync(resolve(cwd, 'plans/plan.log'), `${plan.stdout ?? ''}${plan.stderr ?? ''}`, { mode: 0o600 });
if (![0, 2].includes(plan.status)) {
  console.error('Sovellusplan ei valmistunut. Tarkista yksityinen infra/kubernetes/plans/plan.log; älä jaa raakaa lokia.');
  process.exitCode = 1;
} else {
  try {
    const show = run(['show', '-json', 'plans/app.tfplan']);
    if (show.status !== 0) throw new Error('Planin lukeminen epäonnistui.');
    const result = JSON.parse(show.stdout);
    const allowed = new Set(['kubernetes_namespace_v1', 'kubernetes_secret_v1', 'kubernetes_job_v1',
      'kubernetes_storage_class_v1', 'kubernetes_persistent_volume_claim_v1', 'kubernetes_stateful_set_v1',
      'kubernetes_service_v1', 'kubernetes_config_map_v1', 'kubernetes_deployment_v1', 'kubernetes_network_policy_v1']);
    const changes = (result.resource_changes ?? []).filter(change => change.mode === 'managed').map(change => {
      if (!allowed.has(change.type)) throw new Error('Odottamaton resurssityyppi.');
      const summary = { resource: change.type, actions: change.change.actions };
      if (change.type === 'kubernetes_service_v1' && ['api', 'web', 'postgres'].includes(change.name)) {
        summary.role = change.name;
        const type = change.change.after?.spec?.[0]?.type;
        if (['ClusterIP', 'LoadBalancer', 'NodePort'].includes(type)) summary.serviceType = type;
        summary.changedSections = [
          ['annotations', value => value?.metadata?.[0]?.annotations],
          ['spec', value => value?.spec],
          ['waitForLoadBalancer', value => value?.wait_for_load_balancer],
          ['timeouts', value => value?.timeouts],
        ].filter(([_key, get]) => JSON.stringify(get(change.change.before)) !== JSON.stringify(get(change.change.after))).map(([key]) => key);
        const configKey = 'service.beta.kubernetes.io/upcloud-load-balancer-config';
        summary.loadBalancerConfigChanged = change.change.before?.metadata?.[0]?.annotations?.[configKey] !== change.change.after?.metadata?.[0]?.annotations?.[configKey];
        summary.valuesUnchanged = JSON.stringify(change.change.before) === JSON.stringify(change.change.after);
      }
      if (change.type === 'kubernetes_deployment_v1') {
        if (['api', 'web'].includes(change.index)) summary.role = change.index;
        if (['replace_because_tainted', 'replace_because_cannot_update', 'replace_by_request'].includes(change.action_reason)) {
          summary.reason = change.action_reason;
        }
        const before = change.change.before?.spec?.[0]?.template?.[0];
        const after = change.change.after?.spec?.[0]?.template?.[0];
        summary.changedFields = [];
        for (const key of ['config-checksum', 'secret-revision']) {
          if (before?.metadata?.[0]?.annotations?.[key] !== after?.metadata?.[0]?.annotations?.[key]) {
            summary.changedFields.push(key);
          }
        }
        if (before?.spec?.[0]?.container?.[0]?.image !== after?.spec?.[0]?.container?.[0]?.image) {
          summary.changedFields.push('image');
        }
        // Fixed schema paths only: never reflect arbitrary map keys or values.
        const paths = [
          ['metadata', value => value?.metadata],
          ['replicas', value => value?.spec?.[0]?.replicas],
          ['strategy', value => value?.spec?.[0]?.strategy],
          ['podMetadata', value => value?.spec?.[0]?.template?.[0]?.metadata],
          ['podSpec', value => value?.spec?.[0]?.template?.[0]?.spec],
          ['waitForRollout', value => value?.wait_for_rollout],
          ['timeouts', value => value?.timeouts],
        ];
        summary.changedSections = paths.filter(([_name, get]) =>
          JSON.stringify(get(change.change.before)) !== JSON.stringify(get(change.change.after))
        ).map(([name]) => name);
        summary.valuesUnchanged = JSON.stringify(change.change.before) === JSON.stringify(change.change.after);
        summary.sensitivityChanged = JSON.stringify(change.change.before_sensitive) !== JSON.stringify(change.change.after_sensitive);
      }
      return summary;
    });
    const webService = (result.resource_changes ?? []).find(change =>
      change.mode === 'managed' && change.type === 'kubernetes_service_v1' && change.name === 'web');
    const serviceType = webService?.change.after?.spec?.[0]?.type;
    if (!['ClusterIP', 'LoadBalancer'].includes(serviceType)) throw new Error('Web Service type missing or unexpected.');
    const exposePublic = serviceType === 'LoadBalancer';
    console.log(JSON.stringify({ configuration: {
      namespace: 'sensor-hub', exposePublic, databaseStorage: '20Gi',
      loadBalancerPlan: exposePublic ? 'development' : null,
      estimatedAdditionalMonthlyEurExTax: exposePublic ? 12.30 : 2.30,
    }, changes, applyExecuted: false }, null, 2));
    console.log('Sovellusplanin rajattu yhteenveto. Ei luontilupaa tai applyta. CCM/CSI luovat Servicestä/PVC:stä erikseen laskutettavat LB:n/levyn. Älä jaa raakaa plania, kubeconfigia tai tunnuksia.');
  } catch {
    console.error('Sovellusplanin yhteenveto epäonnistui; raakaa sisältöä ei tulostettu.');
    process.exitCode = 1;
  }
}
