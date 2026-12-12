import type { MeasurementStore, StoredMeasurement } from '../src/store.ts';
// Explicit test double only; the production server always requires PostgreSQL.
export function memoryStore(): MeasurementStore {
  const values: StoredMeasurement[] = [];
  return {
    async save(value, receivedAt) { const stored = { ...value, receivedAt, id: String(values.length + 1) }; values.push(stored); return stored; },
    async latest() { return [...new Set(values.map(v => v.deviceId))].map(id => values.filter(v => v.deviceId === id).at(-1)!); },
    async history(deviceId, range) { const matching = values.filter(v => v.deviceId === deviceId && v.receivedAt >= range.from && v.receivedAt <= range.to); return { measurements: matching.slice(-range.limit), truncated: matching.length > range.limit }; },
    async ready() { return true; },
    async close() {},
  };
}
