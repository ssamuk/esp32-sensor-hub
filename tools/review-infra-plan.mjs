import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isAbsolute, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

// The raw plan and diagnostics can contain secrets: keep them local, never echo them.
process.umask(0o077);
const cwd = fileURLToPath(new URL('../infra/terraform/', import.meta.url));
const terraform = process.env.TERRAFORM_BIN ?? 'terraform';
if (terraform !== 'terraform' && !isAbsolute(terraform)) throw new Error('TERRAFORM_BIN: käytä absoluuttista polkua.');
const options = process.argv.slice(2);
if (options.some(option => option !== '--replace-workers') || options.length > 1) {
  throw new Error('Sallittu valinnainen argumentti: --replace-workers.');
}
const replacement = options.includes('--replace-workers')
  ? ['-replace=upcloud_kubernetes_node_group.workers'] : [];
mkdirSync(resolve(cwd, 'plans'), { recursive: true, mode: 0o700 });
const plan = spawnSync(terraform, ['plan', '-input=false', '-detailed-exitcode', '-out=plans/m5.tfplan', ...replacement], {
  cwd, env: { ...process.env, TF_LOG: '', TF_LOG_CORE: '', TF_LOG_PROVIDER: '', TF_LOG_PATH: '' }, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 180000,
});
writeFileSync(resolve(cwd, 'plans/plan.log'), `${plan.stdout ?? ''}${plan.stderr ?? ''}`, { mode: 0o600 });
if (![0, 2].includes(plan.status)) {
  console.error('Plan ei valmistunut. Tarkista paikallinen infra/terraform/plans/plan.log; älä jaa raakaa lokia.');
  process.exitCode = 1;
} else {
  const show = spawnSync(terraform, ['show', '-json', 'plans/m5.tfplan'], { cwd,
    env: { ...process.env, TF_LOG: '', TF_LOG_CORE: '', TF_LOG_PROVIDER: '', TF_LOG_PATH: '' }, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 30000 });
  try {
    if (show.status !== 0) throw new Error('Planin lukeminen epäonnistui.');
    const result = JSON.parse(show.stdout);
    const allowed = new Set(['upcloud_network', 'upcloud_kubernetes_cluster', 'upcloud_kubernetes_node_group']);
    const changes = (result.resource_changes ?? []).filter(change => change.mode === 'managed');
    const summary = changes.map(change => {
      if (!allowed.has(change.type)) throw new Error('Odottamaton resurssityyppi.');
      const item = { resource: change.type, actions: change.change.actions };
      if (change.change.actions.includes('update')) {
        // Print schema field names only, including for sensitive fields; never values or map keys.
        const fields = ['name', 'zone', 'network', 'plan', 'version', 'control_plane_ip_filter',
          'private_node_groups', 'fetch_kubeconfig', 'storage_encryption', 'upgrade_strategy_type',
          'labels', 'node_count', 'anti_affinity', 'cluster', 'ip_network', 'router'];
        item.changedFields = fields.filter(field =>
          !isDeepStrictEqual(change.change.before?.[field], change.change.after?.[field]));
      }
      return item;
    });
    // Explicitly selected non-secret inputs only. Never print all variables or outputs.
    const names = ['zone', 'worker_plan', 'worker_count', 'kubernetes_version'];
    const configuration = Object.fromEntries(names.map(name => [name, result.variables?.[name]?.value]));
    console.log(JSON.stringify({ configuration, changes: summary, applyExecuted: false }, null, 2));
    console.log('Tämä on rajattu plan-yhteenveto, ei hyväksyntä luontiin. Säilytä plan yksityisenä ja pyydä hyväksyntä.');
  } catch {
    console.error('Plan-yhteenvetoa ei voitu muodostaa turvallisesti. Raakaa plania ei tulostettu.');
    process.exitCode = 1;
  }
}
