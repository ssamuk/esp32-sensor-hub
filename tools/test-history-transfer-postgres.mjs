// User-run only. Isolated synthetic PostgreSQL; never the real Compose project or cloud.
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { snapshotSql, inspectSnapshot, buildImportSql, measurementChecksum } from './history-transfer.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const project = `upcloud-history-test-${Date.now()}`;
const compose = ['compose', '--env-file', '/dev/null', '-p', project, '-f', 'compose.integration.yaml'];
const run = (args, input) => spawnSync('docker', [...compose, ...args], { cwd: root, input, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: 180000 });
const query = sql => run(['exec', '-T', 'db-test', 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'test', '-d', 'upcloud_test'], sql);
const successful = sql => { const result = query(sql); assert.equal(result.status, 0, 'Synthetic SQL operation failed; raw output withheld'); return result.stdout.trim(); };
let stage = 'startup';
try {
  assert.equal(run(['up', '-d', '--wait', 'db-test']).status, 0, 'Isolated PostgreSQL startup failed');
  stage = 'schema-and-fixtures';
  const migration = await readFile(new URL('../apps/api/migrations/001_measurements.sql', import.meta.url), 'utf8');
  successful(`${migration}
CREATE TABLE public.schema_migrations (name text, checksum text);
INSERT INTO public.schema_migrations VALUES ('001_measurements.sql','${measurementChecksum}');
CREATE TABLE public.history_session_sentinel (value text);
INSERT INTO public.history_session_sentinel VALUES ('must-remain');
INSERT INTO public.measurements (${ 'id, device_id, temperature_c, humidity_percent, measured_at, uptime_ms, received_at' }) OVERRIDING SYSTEM VALUE VALUES
(7,'demo',20,40,NULL,9007199254740991,'2026-12-03 10:00:00.123456+00'),
(9,'demo',21.5,41,'2026-12-03 10:01:00+00',2000,'2026-12-03 10:01:01+00');`);
  stage = 'snapshot';
  const exported = query(snapshotSql);
  assert.equal(exported.status, 0);
  const snapshot = exported.stdout;
  assert.equal(inspectSnapshot(snapshot).nullMeasuredAt, 1);
  successful('TRUNCATE public.measurements;'); // This dedicated, ephemeral test database only.
  stage = 'import-and-roundtrip';
  successful(buildImportSql(snapshot));
  assert.equal(query(snapshotSql).stdout, snapshot, 'Full canonical snapshot round-trip');
  assert.equal(successful("SELECT nextval(pg_get_serial_sequence('public.measurements','id'));"), '10');
  assert.equal(successful('SELECT value FROM public.history_session_sentinel;'), 'must-remain');
  stage = 'repeat-guard';
  assert.notEqual(query(buildImportSql(snapshot)).status, 0, 'Repeated import must fail');
  assert.equal(successful('SELECT count(*) FROM public.measurements;'), '2');
  successful('TRUNCATE public.measurements;');
  stage = 'rollback';
  const corrupt = buildImportSql(snapshot).replace(inspectSnapshot(snapshot).sha256, '0'.repeat(64));
  assert.notEqual(query(corrupt).status, 0, 'Fingerprint mismatch must fail');
  assert.equal(successful('SELECT count(*) FROM public.measurements;'), '0', 'Failed verification must roll back');
  const invalid = buildImportSql(snapshot).replace('7\tdemo\t20\t40\t', '7\tdemo\t20\t101\t');
  assert.notEqual(query(invalid).status, 0, 'Database constraints must reject invalid import');
  assert.equal(successful('SELECT count(*) FROM public.measurements;'), '0');
  console.log('Isolated PostgreSQL history transfer passed: exact round-trip, null/microseconds/large uptime, sequence, repeat guard and rollback. No real data or cloud used.');
} catch {
  console.error(`Isolated history transfer check failed at ${stage}. Raw SQL output withheld; no real data or cloud used.`);
  process.exitCode = 1;
} finally {
  const cleanup = run(['down']); // No named volumes and no -v; only this unique test project.
  if (cleanup.status !== 0) { console.error(`Test container cleanup failed; isolated project: ${project}`); process.exitCode = 1; }
}
