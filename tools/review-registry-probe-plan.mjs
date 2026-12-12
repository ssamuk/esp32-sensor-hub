import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isAbsolute, resolve } from 'node:path';

process.umask(0o077);
const cwd = fileURLToPath(new URL('../infra/registry-probe/', import.meta.url));
const terraform = process.env.TERRAFORM_BIN ?? 'terraform';
if (terraform !== 'terraform' && !isAbsolute(terraform)) throw new Error('TERRAFORM_BIN: käytä absoluuttista polkua.');
const env = { ...process.env, TF_LOG: '', TF_LOG_CORE: '', TF_LOG_PROVIDER: '', TF_LOG_PATH: '',
  TF_CLI_ARGS: '', TF_CLI_ARGS_plan: '', TF_CLI_ARGS_apply: '' };
mkdirSync(resolve(cwd, 'plans'), { recursive: true, mode: 0o700 });
const run = args => spawnSync(terraform, args, { cwd, env, encoding: 'utf8',
  maxBuffer: 16 * 1024 * 1024, timeout: 180000 });
const plan = run(['plan', '-input=false', '-detailed-exitcode', '-out=plans/probe.tfplan']);
writeFileSync(resolve(cwd, 'plans/plan.log'), `${plan.stdout ?? ''}${plan.stderr ?? ''}`, { mode: 0o600 });
if (![0, 2].includes(plan.status)) {
  console.error('Probe-plan ei valmistunut. Tarkista yksityinen infra/registry-probe/plans/plan.log; älä jaa raakaa lokia.');
  process.exitCode = 1;
} else {
  try {
    const show = run(['show', '-json', 'plans/probe.tfplan']);
    if (show.status !== 0) throw new Error('Planin lukeminen epäonnistui.');
    const result = JSON.parse(show.stdout);
    const allowed = new Set(['kubernetes_namespace_v1', 'kubernetes_secret_v1', 'kubernetes_job_v1']);
    const changes = (result.resource_changes ?? []).filter(change => change.mode === 'managed').map(change => {
      if (!allowed.has(change.type)) throw new Error('Odottamaton resurssityyppi.');
      return { resource: change.type, actions: change.change.actions };
    });
    console.log(JSON.stringify({ configuration: {
      namespace: result.variables?.namespace?.value,
      image_digest: result.variables?.image_digest?.value,
    }, changes, applyExecuted: false }, null, 2));
    console.log('Rajattu koesuunnitelma. Ei luontilupaa tai applyta. Älä jaa raakaa plania, kubeconfigia tai tunnuksia.');
  } catch {
    console.error('Probe-planin yhteenveto epäonnistui; raakaa sisältöä ei tulostettu.');
    process.exitCode = 1;
  }
}
