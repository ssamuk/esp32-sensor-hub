// Run by the user: reads only the public release manifest and REGISTRY_HOST.
// Never reads an existing local settings file or creates cloud resources.
import { readFile, writeFile } from 'node:fs/promises';
process.umask(0o077);
try {
  const host = process.env.REGISTRY_HOST ?? '';
  if (!/^[a-z0-9-]+\.upcloudcr\.com$/.test(host)) throw new Error('host');
  const images = JSON.parse(await readFile(new URL('../infra/kubernetes/images.json', import.meta.url), 'utf8'));
  if (!['api', 'web', 'postgres'].every(key => /^sha256:[a-f0-9]{64}$/.test(images[key] ?? ''))) throw new Error('digest');
  const settings = {
    api_image: `${host}/sensor-hub-api@${images.api}`,
    web_image: `${host}/sensor-hub-web@${images.web}`,
    postgres_image: `postgres:17-bookworm@${images.postgres}`,
    registry_host: host,
    login_username: 'operator',
    lb_backend_cidr: '172.20.50.0/24',
    expose_public: false,
    public_network_controls_verified: false,
  };
  const content = '# Local settings generated from verified image digests. No credentials.\n' +
    Object.entries(settings).map(([key, value]) => `${key} = ${JSON.stringify(value)}`).join('\n') + '\n';
  await writeFile(new URL('../infra/kubernetes/terraform.tfvars', import.meta.url), content, { flag: 'wx', mode: 0o600 });
  console.log('Paikallinen infra/kubernetes/terraform.tfvars luotu. Julkinen pääsy on pois. Asetusarvoja ei tulosteta.');
} catch {
  console.error('Asetuksia ei luotu. Tarkista REGISTRY_HOST ja julkinen images.json. Olemassa olevaa terraform.tfvars-tiedostoa ei lueta tai ylikirjoiteta.');
  process.exitCode = 1;
}
