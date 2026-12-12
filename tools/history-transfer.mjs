// User-run only: real snapshots, database outputs and backups must never be read by the agent.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

export const columns = 'id, device_id, temperature_c, humidity_percent, measured_at, uptime_ms, received_at';
export const measurementChecksum = '210ded705bed6d8771d30bda91e20c5157bdb157a9090ffbac9ec8228cd02bca';
const fingerprintSql = `encode(sha256(convert_to(COALESCE(string_agg(concat_ws(E'\\t', id::text, device_id, temperature_c::text, humidity_percent::text, COALESCE(measured_at::text, chr(92)||'N'), uptime_ms::text, received_at::text)||E'\\n', '' ORDER BY id), ''), 'UTF8')), 'hex')`;
const schemaGuard = `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM public.schema_migrations WHERE name='001_measurements.sql' AND checksum='${measurementChecksum}') THEN RAISE EXCEPTION 'history_schema_mismatch'; END IF; END $$;`;
export const snapshotSql = `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';
${schemaGuard}
COPY (SELECT ${columns} FROM public.measurements ORDER BY id) TO STDOUT;
COMMIT;`;
export function inspectSnapshot(text) {
  if (!text || !text.endsWith('\n')) throw new Error('Empty or incomplete snapshot');
  const rows = text.slice(0, -1).split('\n');
  let previous = 0n;
  let nullMeasuredAt = 0;
  for (const row of rows) {
    const fields = row.split('\t');
    if (fields.length !== 7 || !/^[1-9][0-9]*$/.test(fields[0]) ||
      !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(fields[1])) throw new Error('Invalid snapshot');
    const id = BigInt(fields[0]);
    if (id <= previous || id >= 9223372036854775807n) throw new Error('Invalid ID order');
    previous = id;
    if (!fields[2] || !Number.isFinite(Number(fields[2])) || Number(fields[2]) < -40 || Number(fields[2]) > 80 ||
      !fields[3] || !Number.isFinite(Number(fields[3])) || Number(fields[3]) < 0 || Number(fields[3]) > 100 ||
      !/^[0-9]+$/.test(fields[5]) || BigInt(fields[5]) > 9007199254740991n) throw new Error('Invalid measurement');
    for (const index of [4, 6]) {
      if (index === 4 && fields[index] === '\\N') { nullMeasuredAt++; continue; }
      if (!/^\d{4}-\d\d-\d\d [0-9:.]+\+00$/.test(fields[index]) || !Number.isFinite(Date.parse(fields[index]))) throw new Error('Invalid UTC timestamp');
    }
  }
  return { rows: rows.length, nullMeasuredAt, nextId: String(previous + 1n), sha256: createHash('sha256').update(text).digest('hex') };
}
export function buildImportSql(text) {
  const summary = inspectSnapshot(text);
  // Compare PostgreSQL's canonical text representation to the exact snapshot.
  // COPY fields cannot contain escapes: device IDs are restricted and all others are numeric/UTC timestamps.
  return `BEGIN;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
${schemaGuard}
LOCK TABLE public.measurements IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM public.measurements) THEN RAISE EXCEPTION 'history_target_not_empty'; END IF; END $$;
\\copy public.measurements (${columns}) FROM stdin
${text}\\.
DO $$ BEGIN
IF (SELECT count(*) FROM public.measurements) <> ${summary.rows} OR
   (SELECT ${fingerprintSql} FROM public.measurements) <> '${summary.sha256}'
THEN RAISE EXCEPTION 'history_verification_failed'; END IF;
EXECUTE format('ALTER SEQUENCE %s RESTART WITH %s', pg_get_serial_sequence('public.measurements','id'), '${summary.nextId}');
END $$;
COMMIT;`;
}
export const reviewSql = `BEGIN READ ONLY;
SET LOCAL TIME ZONE 'UTC';
${schemaGuard}
SELECT json_build_object('rows', count(*), 'nullMeasuredAt', count(*) FILTER (WHERE measured_at IS NULL), 'sha256', ${fingerprintSql}) FROM public.measurements;
COMMIT;`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077);
  const root = fileURLToPath(new URL('../', import.meta.url));
  const command = process.argv[2];
  const run = (binary, args, input) => {
    const result = spawnSync(binary, args, { cwd: root, input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 180000 });
    if (result.status !== 0 || result.error) throw new Error('Database operation failed');
    return result.stdout;
  };
  const localPsql = sql => run('docker', ['compose', 'exec', '-T', 'db', 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'upcloud', '-d', 'upcloud'], sql);
  const cloudArgs = ['--kubeconfig', resolve(root, '.kube/london.yaml'), '-n', 'sensor-hub', 'exec', '-i', 'statefulset/postgres', '-c', 'postgres', '--'];
  const cloudPsql = sql => run('kubectl', [...cloudArgs, 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'upcloud', '-d', 'upcloud'], sql);
  try {
    if (command === 'snapshot') {
      const text = localPsql(snapshotSql);
      const summary = inspectSnapshot(text);
      const directory = resolve(root, 'exports', `history-${new Date().toISOString().replaceAll(/[-:.]/g, '')}`);
      await mkdir(resolve(root, 'exports'), { recursive: true, mode: 0o700 });
      await mkdir(directory, { mode: 0o700 });
      await writeFile(resolve(directory, 'measurements.tsv'), text, { flag: 'wx', mode: 0o600 });
      await writeFile(resolve(directory, 'manifest.json'), JSON.stringify(summary), { flag: 'wx', mode: 0o600 });
      console.log(JSON.stringify({ snapshotDirectory: relative(root, directory), rows: summary.rows, nullMeasuredAt: summary.nullMeasuredAt, cloudModified: false }, null, 2));
    } else if (['review', 'import'].includes(command)) {
      const directory = resolve(root, process.argv[3] ?? '');
      const relativePath = relative(resolve(root, 'exports'), directory);
      if (!relativePath || relativePath.startsWith(`..${sep}`) || relativePath === '..' || isAbsolute(relativePath)) throw new Error('Snapshot path');
      const text = await readFile(resolve(directory, 'measurements.tsv'), 'utf8');
      const summary = inspectSnapshot(text);
      const manifest = JSON.parse(await readFile(resolve(directory, 'manifest.json'), 'utf8'));
      if (JSON.stringify(summary) !== JSON.stringify(manifest)) throw new Error('Snapshot integrity');
      const target = JSON.parse(cloudPsql(reviewSql).trim());
      if (command === 'review') {
        console.log(JSON.stringify({ sourceRows: summary.rows, sourceNullMeasuredAt: summary.nullMeasuredAt, targetRows: target.rows, targetEmpty: target.rows === 0, targetMatchesSnapshot: target.sha256 === summary.sha256, snapshotIntegrity: true, measurementMigrationMatches: true, cloudModified: false }, null, 2));
      } else {
        if (!process.argv.includes('--approve-empty-target-import') || target.rows !== 0) throw new Error('Import not authorized or target not empty');
        // Back up the entire cloud database privately before writing. Never transfer local session tables.
        const backup = spawnSync('kubectl', [...cloudArgs, 'pg_dump', '-U', 'upcloud', '-d', 'upcloud', '--format=custom'], { cwd: root, maxBuffer: 64 * 1024 * 1024, timeout: 180000 });
        if (backup.status !== 0 || backup.error || !backup.stdout?.length) throw new Error('Cloud backup failed');
        const backupPath = resolve(directory, `cloud-before-import-${new Date().toISOString().replaceAll(/[-:.]/g, '')}.dump`);
        await writeFile(backupPath, backup.stdout, { flag: 'wx', mode: 0o600 });
        const listing = spawnSync('kubectl', [...cloudArgs, 'pg_restore', '--list'], { cwd: root, input: backup.stdout, maxBuffer: 4 * 1024 * 1024, timeout: 60000 });
        if (listing.status !== 0 || listing.error) throw new Error('Cloud backup archive check failed');
        cloudPsql(buildImportSql(text));
        console.log(JSON.stringify({ importedRows: summary.rows, nullMeasuredAt: summary.nullMeasuredAt, contentVerifiedInTransaction: true, sequenceRestarted: true, cloudBackupCreated: true, localDataModified: false }, null, 2));
      }
    } else throw new Error('Use snapshot, review, or explicitly authorized import');
  } catch {
    console.error('Historiasiirto keskeytyi. Raakaa tietokantatulostetta ei näytetä. Älä toista tuontia ennen kohteen read-only-tarkistusta; yhteyskatkossa commitin lopputulos voi olla epäselvä.');
    process.exitCode = 1;
  }
}
