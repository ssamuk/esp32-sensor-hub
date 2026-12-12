// Run only by the user. Reads the private app-plan log; prints allowlisted diagnostics.
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const variables = new Set(['api_image', 'web_image', 'postgres_image', 'registry_host', 'registry_password',
  'database_password', 'device_key', 'login_username', 'login_password_hash', 'secret_revision',
  'expose_public', 'public_network_controls_verified', 'lb_backend_cidr', 'dns_egress_cidrs', 'dns_backend_selectors']);
const categories = [
  ['missing_variable', /No value for required variable/i],
  ['invalid_variable', /Invalid value for (?:input )?variable/i],
  ['ephemeral_value', /ephemeral value|ephemeral variable/i],
  ['sensitive_value', /sensitive value|sensitive values/i],
  ['missing_kubeconfig', /(?:config|kubeconfig).*(?:no such file|not found|does not exist)|no such file.*(?:config|kube)/is],
  ['kubernetes_credentials', /(?:provide credentials|Unauthorized|invalid bearer token|expired.*token|token.*expired)/i],
  ['kubernetes_forbidden', /Forbidden|forbidden|HTTP\s*403/i],
  ['tls_certificate', /x509|certificate.*(?:expired|unknown authority|not valid)|TLS handshake/i],
  ['network_connection', /connection refused|no route to host|network is unreachable|no such host|i\/o timeout|context deadline exceeded|can't assign requested address/i],
  ['missing_provider_initialization', /Required plugins are not installed|Inconsistent dependency lock|terraform init|Failed to load plugin schemas/i],
  ['public_network_guard', /Julkinen Service vaatii/i],
  ['destroy_protection', /Instance cannot be destroyed|prevent_destroy/i],
  ['invalid_configuration', /Invalid (?:index|function argument|for_each argument|reference|attribute)|Unsupported (?:attribute|argument|block)|Cycle:/i],
  ['provider_error', /Provider produced|Plugin did not respond|Unrecognized remote plugin message/i],
];
export function summarizeAppPlanLog(input) {
  const log = input.replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'), '').replaceAll('│', '');
  const starts = [...log.matchAll(/^\s*Error:/gm)].map(match => match.index);
  const sections = starts.length ? starts.map((start, index) => log.slice(start, starts[index + 1] ?? log.length)) : [log];
  const errors = sections.slice(0, 20).map(section => {
    const category = categories.find(([_name, pattern]) => pattern.test(section))?.[0] ?? 'unclassified';
    const location = /on (main|network|variables|versions)\.tf line ([0-9]{1,6})/.exec(section);
    const variable = /variable "([a-z_]+)"/.exec(section)?.[1];
    return { category, ...(location ? { file: `${location[1]}.tf`, line: Number(location[2]) } : {}),
      ...(variable && variables.has(variable) ? { variable } : {}) };
  });
  return { readOnly: true, errorCount: starts.length, errors };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const log = await readFile(new URL('../infra/kubernetes/plans/plan.log', import.meta.url), 'utf8');
    if (log.length > 16 * 1024 * 1024) throw new Error('size');
    console.log(JSON.stringify(summarizeAppPlanLog(log), null, 2));
  } catch {
    console.error('Sovellusplanin lokia ei voitu luokitella. Raakaa sisältöä ei tulostettu.');
    process.exitCode = 1;
  }
}
