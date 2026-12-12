import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateRoot, expectedRootFingerprint } from './check-device-tls.mjs';

// This is a limited, redacted publication check, not a comprehensive secret scanner.
const root = fileURLToPath(new URL('../', import.meta.url));
let temporary;
function git(args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
  if (result.status !== 0) throw new Error('Git-tarkistus epäonnistui.');
  return result.stdout;
}
function report(path, type, action) { console.log(JSON.stringify({ path, type, action })); }
const forbidden = /(^|\/)(?:\.env(?:\..*)?|config\.local\.h|node_modules|\.pio|\.venv|dist|build|\.codex|\.idea|\.vscode|test-results|playwright-report|\.terraform|\.kube|secrets|backups|exports|logs|data)(?:\/|$)|(?:\.tfstate(?:\..*)?|\.tfplan|\.tfvars(?:\.json)?|\.pem|\.key|\.p12|\.pfx|\.dump|\.backup|\.sqlite3?|\.db|\.log|\.csv|\.tsv)$|^docs\/images\/hardware\//;
const example = /(?:^|\/)\.env(?:\.[a-z_-]+)?\.example$/;
const rules = [
  ['personal_absolute_path', /\/(?:Users|home)\/[A-Za-z0-9_.-]+\//],
  ['private_network_address', /\b(?:192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)\b/],
  ['hardware_address', /\b(?:[a-f\d]{2}:){5}[a-f\d]{2}\b/i],
  ['personal_serial_port', /\/dev\/cu\.usbserial-\d+/],
  ['private_key_material', /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/],
  ['known_token_pattern', /\b(?:ucat_[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|AKIA[A-Z0-9]{16})\b/],
  ['long_credential_assignment', /(?:password|device_?key|api_?key|token|secret)\s*(?:\[\])?\s*[:=]\s*["']?[A-Za-z0-9_+\x2f-]{24,}/i],
];
try {
  let prefix = [];
  const probe = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8' });
  if (probe.status !== 0 || resolve(probe.stdout.trim()) !== resolve(root)) {
    // A temporary bare index honors this worktree's .gitignore without creating .git here.
    temporary = await mkdtemp(join(tmpdir(), 'publication-inventory-'));
    git(['init', '--bare', '--initial-branch=main', join(temporary, 'inventory.git')]);
    prefix = [`--git-dir=${join(temporary, 'inventory.git')}`, `--work-tree=${root}`];
    console.log('Aktiivista Git-repositoriota ei ole. Tarkistetaan ehdokastiedostot väliaikaisella Git-inventoinnilla; historiaa ei ole tarkistettavaksi.');
  }
  const files = [...new Set(git([...prefix, 'ls-files', '--cached', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean))].sort();
  let findings = 0;
  for (const path of files) {
    // Refuse before reading: even a mistakenly tracked local setting stays unread.
    const publicRoot = path === 'firmware/certs/sectigo-e46.public.pem';
    if (path === 'firmware/include/cloud.local.h' || (path.endsWith('.sql') && !/^apps\/api\/migrations\/\d{3}_[a-z_]+\.sql$/.test(path)) || (forbidden.test(path) && !publicRoot && !example.test(path) && !path.endsWith('.example.tfvars')) || path === '.sandbox-deny-check') {
      report(path, 'excluded_content_in_candidate_set', 'Poista julkaistavasta tiedostojoukosta; älä lue tai kopioi paikallista sisältöä.'); findings++; continue;
    }
    const absolute = resolve(root, path);
    const info = await lstat(absolute);
    if (info.isSymbolicLink() || !info.isFile()) { report(path, 'symlink_or_nonfile', 'Tarkista erikseen; sisältöä ei luettu.'); findings++; continue; }
    const buffer = await readFile(absolute);
    // Exact demo screenshot reviewed visually and for PNG metadata.
    // Any replacement must be reviewed again; this is not a general image exemption.
    if (path === 'docs/images/screenshots/dashboard-demo.png' &&
      createHash('sha256').update(buffer).digest('hex') === 'c08022767d8c4e3adfb702d8476d902a3e0d0372f4dc28669e9c4b2eb36c47f9') continue;
    if (buffer.includes(0)) { report(path, 'binary_requires_review', 'Tarkista julkaisulupa, sisältö ja metatiedot erikseen.'); findings++; continue; }
    const text = buffer.toString('utf8');
    if (publicRoot) { validateRoot(text); continue; } // Only the fingerprint-verified public CA is exempt.
    // Exact documented fixture in the isolated test database; never a production credential.
    let scanText = path === 'compose.integration.yaml'
      ? text.replaceAll('synthetic-integration-password', '<synthetic-test-fixture>') : text;
    if (['tools/check-device-tls.mjs', 'docs/M6_FIRMWARE_HTTPS.md'].includes(path)) {
      scanText = scanText.replaceAll(expectedRootFingerprint, '<verified-public-root-fingerprint>');
    }
    // These are declared synthetic topology examples, never a blanket infra exemption.
    if (['infra/terraform/variables.tf', 'infra/terraform/terraform.tfvars.example', 'infra/kubernetes/variables.tf', 'infra/kubernetes/terraform.tfvars.example', 'tools/prepare-app-settings.mjs'].includes(path)) {
      scanText = scanText.replaceAll([172, 20, 50, 0].join('.'), '<synthetic-cluster-subnet>');
    }
    if (path === 'infra/terraform/tests/guards.tftest.hcl') {
      scanText = scanText.replaceAll([172, 31, 240, 0].join('.'), '<official-control-plane-range-under-test>');
    }
    if (path === 'infra/kubernetes/tests/guards.tftest.hcl') {
      scanText = scanText.replaceAll('d'.repeat(64), '<synthetic-database-password>');
    }
    if (path === 'tools/check-public-auth.mjs') {
      scanText = scanText.replaceAll('synthetic-password-for-auth-test', '<synthetic-login-fixture>');
    }
    for (const [type, pattern] of rules) if (pattern.test(scanText)) {
      report(path, type, 'Korvaa julkisella esimerkillä tai poista tunniste; arvioi tunnusten vaihto, jos arvo on todellinen.'); findings++;
    }
    if (example.test(path) && /^(?:DEVICE_KEY|POSTGRES_PASSWORD|DATABASE_URL|WIFI_PASSWORD)=.+/m.test(text)) {
      report(path, 'nonempty_example_credential', 'Jätä salaisuusarvo tyhjäksi.'); findings++;
    }
  }
  console.log(JSON.stringify({ candidateFiles: files.length, findings, scope: 'current publication candidates only; no ignored file contents or history scanned' }));
  process.exitCode = findings ? 1 : 0;
} catch {
  console.error('Julkaisutarkistus epäonnistui; sisältöä tai salaisuusarvoja ei tulostettu.');
  process.exitCode = 1;
} finally { if (temporary) await rm(temporary, { recursive: true, force: true }); }
