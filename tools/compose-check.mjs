import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';

// No local env files. Each run owns its project and preserves its named volume.
const project = `upcloud-check-${Date.now()}`;
const env = { ...process.env, POSTGRES_PASSWORD: randomBytes(24).toString('hex'),
  DEVICE_KEY: randomBytes(24).toString('hex'), API_PORT: process.env.CHECK_API_PORT ?? '13000',
  WEB_PORT: process.env.CHECK_WEB_PORT ?? '18080', SIMULATOR_COUNT: '1' };
const base = ['compose', '--env-file', '/dev/null', '-p', project, '-f', 'compose.yaml'];
function compose(args, input) {
  const result = spawnSync('docker', [...base, ...args], { env, input, encoding: 'utf8', timeout: 300000, stdio: input ? ['pipe', 'pipe', 'pipe'] : 'inherit' });
  if (result.status !== 0) throw new Error('Compose-tarkistus epäonnistui. Tarkista palveluiden tila omassa Terminalissasi.');
  return result.stdout;
}
function check(script) {
  return compose(['exec', '-T', 'api', 'node', '--input-type=module'], `import assert from 'node:assert/strict';\n${script}`);
}
console.log(`Testiprojekti: ${project}. Portit ${env.API_PORT}/${env.WEB_PORT}; olemassa olevia palveluita ei pysäytetä.`);
try {
  compose(['up', '-d', '--build', '--wait', '--wait-timeout', '120']);
  compose(['--profile', 'simulator', 'run', '--rm', 'simulator']);
  compose(['--profile', 'simulator', 'run', '--rm', '-e', 'UNSYNCED_CLOCK=true', 'simulator']);
  check(`const devices=await (await fetch('http://localhost:3000/api/v1/devices')).json();
    assert.equal(devices.devices.length,1);
    const history=await (await fetch('http://localhost:3000/api/v1/devices/simulator-01/measurements')).json();
    assert.equal(history.measurements.length,2);
    assert.ok(history.measurements.some(m=>m.measuredAt===null));
    assert.ok(history.measurements.some(m=>m.measuredAt!==null));`);
  // Same-origin proxy and page are exercised from an existing container, without a host port dependency.
  check(`assert.equal((await fetch('http://web:8080')).status,200);
    assert.equal((await fetch('http://web:8080/api/v1/devices')).status,200);`);
  compose(['restart', 'db', 'api', 'web']);
  compose(['up', '-d', '--wait', '--wait-timeout', '120']);
  check(`const h=await (await fetch('http://localhost:3000/api/v1/devices/simulator-01/measurements')).json(); assert.equal(h.measurements.length,2);`);
  // API recreation may change its IP; the existing web container must recover by DNS.
  compose(['up', '-d', '--no-deps', '--force-recreate', '--wait', '--wait-timeout', '60', 'api']);
  check(`let recovered=false; for(let i=0;i<30;i++) {
      try { if((await fetch('http://web:8080/api/v1/devices',{signal:AbortSignal.timeout(5000)})).ok){recovered=true;break;} } catch {}
      await new Promise(resolve=>setTimeout(resolve,1000));
    } assert.ok(recovered);`);
  compose(['stop', 'db']);
  check(`assert.equal((await fetch('http://localhost:3000/health/live')).status,200);
    assert.equal((await fetch('http://localhost:3000/health/ready')).status,503);
    const response=await fetch('http://localhost:3000/api/v1/measurements',{method:'POST',headers:{'content-type':'application/json','x-device-key':process.env.DEVICE_KEY},body:JSON.stringify({deviceId:'outage-check',temperatureC:20,humidityPercent:40,measuredAt:null,uptimeMs:0})});
    assert.equal(response.status,503);
    const text=await response.text(); assert.ok(!text.includes(process.env.POSTGRES_PASSWORD));`);
  compose(['start', 'db']);
  check(`let ready=false; for(let i=0;i<30;i++) {
      if((await fetch('http://localhost:3000/health/ready')).status===200){ready=true;break;}
      await new Promise(resolve=>setTimeout(resolve,1000));
    } assert.ok(ready);`);
  compose(['--profile', 'simulator', 'run', '--rm', 'simulator']);
  check(`const h=await (await fetch('http://localhost:3000/api/v1/devices/simulator-01/measurements')).json(); assert.equal(h.measurements.length,3);`);
  console.log('OK: migraatiot, simulaattori, proxy, pysyvyys sekä tietokantakatko ja palautuminen. Selaimen visuaalinen tarkistus tehdään erikseen.');
} finally {
  try { compose(['down']); } catch { process.exitCode = 1; }
  assert.ok(project.startsWith('upcloud-check-'));
  console.log(`Testivolume säilytettiin: ${project}_measurements. Nollaus on erillinen tuhoava toimi.`);
}
