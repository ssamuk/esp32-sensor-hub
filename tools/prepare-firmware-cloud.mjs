// Run only by the user. Writes one new local hostname file; no credential reads, build or upload.
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { validCloudHost } from './check-device-tls.mjs';
export async function createCloudSettings(host, destination) {
  if (!validCloudHost(host)) throw Object.assign(new Error('host'), { code: 'INVALID_HOST' });
  await writeFile(destination, `#pragma once\n\nnamespace cloudConfig {\nconstexpr char kApiHost[] = "${host}";\n}\n`, { flag: 'wx', mode: 0o600 });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await createCloudSettings(process.env.SENSOR_HUB_HOST, new URL('../firmware/include/cloud.local.h', import.meta.url));
    console.log('cloud.local.h luotu. Nykyisiä LAN-, Wi-Fi- tai laiteavainasetuksia ei muutettu. Ei käännöstä tai flashausta.');
  } catch (error) {
    const reasons = {
      INVALID_HOST: 'Hostname puuttuu tai sen muoto ei ole sallittu.',
      EEXIST: 'cloud.local.h on jo olemassa; sitä ei luettu tai ylikirjoitettu.',
      EACCES: 'Hostname-asetuksen kirjoitusoikeus puuttuu.',
      EPERM: 'Hostname-asetuksen kirjoittaminen estettiin.',
      ENOENT: 'Hostname-asetuksen kohdehakemistoa ei löydy.',
    };
    console.error(reasons[error?.code] ?? 'Hostname-asetusta ei luotu. Raakaa virhettä tai asetuksia ei tulosteta.');
    process.exitCode = 1;
  }
}
