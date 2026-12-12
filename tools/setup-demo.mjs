import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Only .env in the current directory. Never read or modify ESP32/API local settings.
try {
  writeFileSync(resolve('.env'), [
    '# Generated local simulator demo settings. Do not commit this file.',
    `POSTGRES_PASSWORD=${randomBytes(32).toString('hex')}`,
    `DEVICE_KEY=${randomBytes(32).toString('hex')}`,
    'API_PORT=3000', 'WEB_PORT=8080', 'SIMULATOR_COUNT=5',
    'SIMULATOR_UNSYNCED_CLOCK=false', '',
  ].join('\n'), { flag: 'wx', mode: 0o600 });
  console.log('Demoasetukset luotu .env-tiedostoon. Salaisuuksia ei tulostettu.');
} catch (error) {
  console.error(error.code === 'EEXIST'
    ? '.env on jo olemassa. Mitään ei muutettu. Säilytä nykyinen laiteavain.'
    : 'Demoasetusten luonti epäonnistui. Tarkista työhakemisto ja kirjoitusoikeus.');
  process.exitCode = 1;
}
