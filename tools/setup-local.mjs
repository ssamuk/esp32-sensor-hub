import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const files = ['apps/api/.env', 'tools/simulator/.env', 'firmware/include/config.local.h'];
if (files.some(file => existsSync(resolve(root, file)))) {
  console.error('Paikallisia asetuksia on jo olemassa. Niitä ei muutettu.');
  process.exitCode = 1;
} else {
  const key = randomBytes(32).toString('hex');
  const api = readFileSync(resolve(root, 'apps/api/.env.example'), 'utf8').replace('DEVICE_KEY=', `DEVICE_KEY=${key}`);
  const simulator = readFileSync(resolve(root, 'tools/simulator/.env.example'), 'utf8').replace('DEVICE_KEY=', `DEVICE_KEY=${key}`).replace('ALLOW_INSECURE_HTTP=false', 'ALLOW_INSECURE_HTTP=true');
  const firmware = readFileSync(resolve(root, 'firmware/include/config.example.h'), 'utf8').replace('kDeviceKey[] = ""', `kDeviceKey[] = "${key}"`);
  for (const [file, content] of [[files[0], api], [files[1], simulator], [files[2], firmware]]) {
    writeFileSync(resolve(root, file), content, { flag: 'wx', mode: 0o600 });
  }
  console.log('Kolme paikallista asetustiedostoa luotu samalla satunnaisella laiteavaimella. Avainta ei tulostettu.');
  console.log('Täytä firmware/include/config.local.h: Wi-Fi, deviceId, Macin IPv4 ja HTTP-valinta.');
}
