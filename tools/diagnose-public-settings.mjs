// User-run only. Never run this against the user's private settings as an agent.
import { readdir, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
const keys = ['expose_public', 'public_network_controls_verified'];
export function extractPublicFlags(text, json = false) {
  if (json) {
    const value = JSON.parse(text);
    return Object.fromEntries(keys.filter(key => typeof value[key] === 'boolean').map(key => [key, [value[key]]]));
  }
  // Diagnostic for simple top-level boolean assignments, not a complete HCL parser.
  return Object.fromEntries(keys.map(key => [key, [...text.matchAll(new RegExp(`^\\s*${key}\\s*=\\s*(true|false)\\s*(?:#.*|//.*)?$`, 'gm'))].map(match => match[1] === 'true')]).filter(([_key, values]) => values.length));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const root = new URL('../infra/kubernetes/', import.meta.url);
    const names = (await readdir(root)).filter(name => ['terraform.tfvars', 'terraform.tfvars.json'].includes(name) || /\.auto\.tfvars(?:\.json)?$/.test(name)).sort();
    const files = [];
    for (const name of names) {
      const text = await readFile(new URL(name, root), 'utf8');
      files.push({ file: name, flags: extractPublicFlags(text, name.endsWith('.json')) });
    }
    const environment = Object.fromEntries(keys.map(key => [key, ['true', 'false'].includes(process.env[`TF_VAR_${key}`]) ? process.env[`TF_VAR_${key}`] === 'true' : null]));
    console.log(JSON.stringify({ readOnly: true, files, environment, note: 'Only simple boolean assignments shown; no secret values printed.' }, null, 2));
  } catch { console.error('Asetusdiagnoosi epäonnistui; tiedostosisältöä ei tulostettu.'); process.exitCode = 1; }
}
