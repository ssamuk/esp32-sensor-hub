CREATE TABLE measurements (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  device_id varchar(64) NOT NULL CHECK (device_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'),
  temperature_c double precision NOT NULL CHECK (temperature_c BETWEEN -40 AND 80),
  humidity_percent double precision NOT NULL CHECK (humidity_percent BETWEEN 0 AND 100),
  measured_at timestamptz CHECK (measured_at IS NULL OR isfinite(measured_at)),
  uptime_ms bigint NOT NULL CHECK (uptime_ms BETWEEN 0 AND 9007199254740991),
  received_at timestamptz NOT NULL CHECK (isfinite(received_at))
);
CREATE INDEX measurements_device_time_idx ON measurements (device_id, received_at DESC, id DESC);
CREATE INDEX measurements_time_idx ON measurements (received_at DESC, id DESC);
