import pg from 'pg';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import type { HistoryRange, Measurement, MeasurementStore, StoredMeasurement } from './store.js';

export function createPool(connectionString: string | undefined) {
  if (!connectionString) throw new Error('DATABASE_URL puuttuu.');
  const pool = new pg.Pool({ connectionString, max: 10, connectionTimeoutMillis: 1500,
    idleTimeoutMillis: 10000, statement_timeout: 2000, query_timeout: 2500,
    options: '-c timezone=UTC -c lock_timeout=1500' });
  // Idle connection failures must not terminate the process or expose connection details.
  pool.on('error', () => console.log(JSON.stringify({ event: 'database_connection_lost' })));
  return pool;
}

async function migrations() {
  const directory = new URL('../migrations/', import.meta.url);
  const names = (await readdir(directory)).filter(name => /^\d{3}_[a-z_]+\.sql$/.test(name)).sort();
  return Promise.all(names.map(async name => {
    const sql = await readFile(new URL(name, directory), 'utf8');
    return { name, sql, checksum: createHash('sha256').update(sql).digest('hex') };
  }));
}

export async function migrate(pool: pg.Pool) {
  const expected = await migrations();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(74322104)');
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
    const applied = await client.query<{ name: string; checksum: string }>('SELECT name, checksum FROM schema_migrations ORDER BY name');
    if (applied.rows.some(row => !expected.some(m => m.name === row.name && m.checksum === row.checksum))) throw new Error('Migraatiotila ei vastaa lähdekoodia.');
    for (const migration of expected) {
      if (applied.rows.some(row => row.name === migration.name)) continue;
      await client.query(migration.sql);
      await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1,$2)', [migration.name, migration.checksum]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}

const columns = 'id::text, device_id, temperature_c, humidity_percent, measured_at, uptime_ms::text, received_at';
interface Row { id: string; device_id: string; temperature_c: number; humidity_percent: number; measured_at: Date | null; uptime_ms: string; received_at: Date }
function measurement(row: Row): StoredMeasurement {
  const uptimeMs = Number(row.uptime_ms);
  if (!Number.isSafeInteger(uptimeMs)) throw new Error('Virheellinen uptimeMs.');
  return { id: row.id, deviceId: row.device_id, temperatureC: row.temperature_c,
    humidityPercent: row.humidity_percent, measuredAt: row.measured_at?.toISOString() ?? null,
    uptimeMs, receivedAt: row.received_at.toISOString() };
}
export async function createStore(pool: pg.Pool): Promise<MeasurementStore> {
  const expected = await migrations();
  return {
    async save(value: Measurement, receivedAt: string) {
      const result = await pool.query<Row>(`INSERT INTO measurements
        (device_id, temperature_c, humidity_percent, measured_at, uptime_ms, received_at)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${columns}`,
      [value.deviceId, value.temperatureC, value.humidityPercent, value.measuredAt, value.uptimeMs, receivedAt]);
      return measurement(result.rows[0]!);
    },
    async latest() {
      const result = await pool.query<Row>(`SELECT DISTINCT ON (device_id) ${columns} FROM measurements ORDER BY device_id, received_at DESC, measurements.id DESC`);
      return result.rows.map(measurement);
    },
    async history(deviceId: string, range: HistoryRange) {
      const result = await pool.query<Row>(`SELECT ${columns} FROM measurements
        WHERE device_id=$1 AND received_at >= $2 AND received_at <= $3
        ORDER BY received_at DESC, measurements.id DESC LIMIT $4`, [deviceId, range.from, range.to, range.limit + 1]);
      return { measurements: result.rows.slice(0, range.limit).map(measurement).reverse(), truncated: result.rows.length > range.limit };
    },
    async ready() {
      try {
        await pool.query('SELECT id FROM measurements LIMIT 0');
        await pool.query('SELECT token_hash FROM browser_sessions LIMIT 0');
        const result = await pool.query<{ name: string; checksum: string }>('SELECT name, checksum FROM schema_migrations ORDER BY name');
        return result.rows.length === expected.length && expected.every((m, i) => result.rows[i]?.name === m.name && result.rows[i]?.checksum === m.checksum);
      } catch { return false; }
    },
    async close() { await pool.end(); },
  };
}
