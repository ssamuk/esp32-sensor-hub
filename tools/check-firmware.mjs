// Compile only public sources plus generated synthetic settings in a fresh temporary project.
// Never reads config.local.h, cloud.local.h or firmware/.pio/build.
import { mkdtemp, mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root = fileURLToPath(new URL('../', import.meta.url));
try {
  const directory = await mkdtemp(join(tmpdir(), 'upcloud-firmware-synthetic-'));
  for (const name of ['src', 'include', 'certs']) await mkdir(join(directory, name));
  for (const name of ['platformio.ini', 'src/main.cpp', 'include/config.example.h', 'include/cloud.example.h',
    'include/transport_policy.h', 'certs/sectigo-e46.public.pem']) {
    await copyFile(join(root, 'firmware', name), join(directory, name));
  }
  let settings = await readFile(join(directory, 'include/config.example.h'), 'utf8');
  for (const [key, value] of Object.entries({ kWifiSsid: 'synthetic-only', kWifiPassword: 'synthetic-only',
    kDeviceId: 'synthetic-device', kDeviceKey: 'synthetic-key-only', kApiHost: [10, 0, 0, 2].join('.') })) {
    settings = settings.replace(`constexpr char ${key}[] = "";`, `constexpr char ${key}[] = "${value}";`);
  }
  settings = settings.replace('kAllowInsecureHttp = false', 'kAllowInsecureHttp = true');
  await writeFile(join(directory, 'include/config.local.h'), settings, { flag: 'wx' });
  await writeFile(join(directory, 'include/cloud.local.h'), '#pragma once\nnamespace cloudConfig { constexpr char kApiHost[] = "lb-synthetic.upcloudlb.com"; }\n', { flag: 'wx' });
  for (const profile of ['esp32doit-devkit-v1', 'esp32doit-devkit-v1-no-sntp', 'esp32doit-devkit-v1-https']) {
    const result = spawnSync(join(root, 'firmware/.venv/bin/pio'), ['run', '--project-dir', directory, '-e', profile], {
      cwd: directory, encoding: 'utf8', env: { ...process.env, PLATFORMIO_CORE_DIR: join(root, 'firmware/.pio/core') },
      maxBuffer: 8 * 1024 * 1024, timeout: 600000,
    });
    if (result.status !== 0 || result.error) {
      // Only a generated synthetic project was compiled; retain it for diagnosing toolchain failures.
      await writeFile(join(directory, 'synthetic-build.log'), `${result.stdout ?? ''}\n${result.stderr ?? ''}`, { mode: 0o600 });
      console.error(`Synthetic firmware build failed: ${profile}. Temporary project: ${directory}`);
      const diagnostics = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.split('\n').filter(line => /error:|Error:|Error |FAILED|Permission|No such file|UnknownPackage|HTTPClientError|PackageException|ConnectionError/.test(line));
      console.error(diagnostics.slice(-12).join('\n'));
      process.exitCode = 1;
      break;
    }
    console.log(JSON.stringify({ profile, compiled: true, settings: 'synthetic', flashed: false }));
  }
} catch { console.error('Synthetic firmware check could not start. No real local settings read.'); process.exitCode = 1; }
