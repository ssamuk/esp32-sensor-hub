export interface Measurement {
  deviceId: string;
  temperatureC: number;
  humidityPercent: number;
  measuredAt: string | null;
  uptimeMs: number;
}
export interface StoredMeasurement extends Measurement { id: string; receivedAt: string }
export interface HistoryRange { from: string; to: string; limit: number }
export interface MeasurementStore {
  save(value: Measurement, receivedAt: string): Promise<StoredMeasurement>;
  latest(): Promise<StoredMeasurement[]>;
  history(deviceId: string, range: HistoryRange): Promise<{ measurements: StoredMeasurement[]; truncated: boolean }>;
  ready(): Promise<boolean>;
  close(): Promise<void>;
}
