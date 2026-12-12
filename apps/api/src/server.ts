import { authConfiguration, createSessionStore } from './auth.js';
import { buildApp } from './app.js';
import { createPool, createStore } from './database.js';

async function main() {
  const port = Number(process.env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Virheellinen PORT.');
  const staleAfterMs = Number(process.env.STALE_AFTER_MS ?? 300000);
  if (!Number.isSafeInteger(staleAfterMs) || staleAfterMs < 1000) throw new Error('Virheellinen STALE_AFTER_MS.');
  if (!process.env.DEVICE_KEY?.trim()) throw new Error('DEVICE_KEY puuttuu.');
  const pool = createPool(process.env.DATABASE_URL);
  let app;
  try {
    const store = await createStore(pool);
    if (!await store.ready()) throw new Error('Tietokanta ei ole valmis.');
    app = buildApp(process.env.DEVICE_KEY, store, true, undefined, undefined, staleAfterMs, authConfiguration(process.env, createSessionStore(pool)));
    let closing = false;
    async function shutdown() {
      if (closing) return;
      closing = true;
      app!.log.info({ event: 'shutdown' }, 'Palvelin sulkeutuu');
      const deadline = setTimeout(() => process.exit(1), 8000);
      deadline.unref();
      try { await app!.close(); } finally { clearTimeout(deadline); }
    }
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      process.once(signal, () => { void shutdown().catch(() => { process.exitCode = 1; }); });
    }
    await app.listen({ host: process.env.HOST ?? '0.0.0.0', port });
  } catch (error) {
    if (app) await app.close(); else await pool.end();
    throw error;
  }
}
main().catch(() => {
  console.log('API ei käynnistynyt. Tarkista paikalliset asetukset, migraatiot ja palveluiden saatavuus.');
  process.exitCode = 1;
});
