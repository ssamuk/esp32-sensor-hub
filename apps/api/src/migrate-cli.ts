import { createPool, migrate } from './database.js';
const pool = createPool(process.env.DATABASE_URL);
try {
  await migrate(pool);
  console.log(JSON.stringify({ event: 'migrations_complete' }));
} catch {
  console.log(JSON.stringify({ event: 'migration_failed', message: 'Migraatio epäonnistui. Tarkista tietokantayhteys ja migraatiotila.' }));
  process.exitCode = 1;
} finally { await pool.end(); }
