import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspectSnapshot, buildImportSql } from './history-transfer.mjs';
const snapshot = '7\tdemo\t20\t40\t\\N\t9007199254740991\t2026-12-03 10:00:00.123456+00\n9\tdemo\t21.5\t41\t2026-12-03 10:01:00+00\t2000\t2026-12-03 10:01:01+00\n';
test('snapshot preserves nulls, microseconds and large integers', () => {
  const summary = inspectSnapshot(snapshot);
  assert.equal(summary.rows, 2);
  assert.equal(summary.nullMeasuredAt, 1);
  assert.equal(summary.nextId, '10');
  assert.equal(inspectSnapshot(snapshot.replace(/^7\t/, '9007199254740993\t').replace(/\n9\t/, '\n9007199254740994\t')).nextId, '9007199254740995');
});
test('incomplete, duplicate, reordered and unsafe COPY input is rejected', () => {
  for (const text of ['', snapshot.trimEnd(), snapshot.replace('\n9\t', '\n7\t'), snapshot.replace('\tdemo\t', '\t\\.\t'), snapshot.replace('\t40\t', '\t101\t')]) {
    assert.throws(() => inspectSnapshot(text));
  }
});
test('import has atomic empty-target guard, content verification and transactional sequence restart', () => {
  const sql = buildImportSql(snapshot);
  assert.ok(sql.startsWith('BEGIN;'));
  assert.ok(sql.indexOf('LOCK TABLE') < sql.indexOf('\\copy'));
  assert.ok(sql.indexOf('history_target_not_empty') < sql.indexOf('\\copy'));
  assert.ok(sql.includes(inspectSnapshot(snapshot).sha256));
  assert.ok(sql.includes('ALTER SEQUENCE %s RESTART WITH %s'));
  assert.ok(sql.endsWith('COMMIT;'));
  assert.ok(!sql.includes('TRUNCATE') && !sql.includes('browser_sessions'));
});
