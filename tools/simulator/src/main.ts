import { setTimeout as sleep } from 'node:timers/promises';

async function main() {
  const key = process.env.DEVICE_KEY;
  if (!key?.trim()) throw new Error('DEVICE_KEY puuttuu.');
  const endpoint = new URL(process.env.API_URL ?? 'http://127.0.0.1:3000/api/v1/measurements');
  if (endpoint.username || endpoint.password) throw new Error('URL ei saa sisältää tunnuksia.');
  if (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && process.env.ALLOW_INSECURE_HTTP === 'true')) {
    throw new Error('HTTP vaatii ALLOW_INSECURE_HTTP=true.');
  }
  const deviceId = process.env.DEVICE_ID ?? 'simulator-01';
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(deviceId)) throw new Error('Virheellinen DEVICE_ID.');
  const count = Number(process.env.COUNT ?? 1);
  if (!Number.isInteger(count) || count < 1 || count > 1000) throw new Error('COUNT: 1–1000.');
  const started = performance.now();
  for (let index = 0; index < count; index++) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3000),
        headers: { 'Content-Type': 'application/json', 'X-Device-Key': key },
        body: JSON.stringify({
          deviceId, temperatureC: 22 + index / 100, humidityPercent: 40,
          measuredAt: process.env.UNSYNCED_CLOCK === 'true' ? null : new Date().toISOString(),
          uptimeMs: Math.floor(performance.now() - started),
        }),
      });
      const result = await response.json() as { receivedAt?: string };
      console.log(JSON.stringify({ event: 'simulator_response', status: response.status, receivedAt: result.receivedAt }));
      if (response.status !== 202) process.exitCode = 1;
    } catch {
      console.error('Lähetys epäonnistui tai aikakatkaistiin.');
      process.exitCode = 1;
    }
    if (index + 1 < count) await sleep(30000);
  }
}
main().catch(() => { console.error('Tarkista simulaattorin paikalliset asetukset.'); process.exitCode = 1; });
