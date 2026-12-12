import { test, expect } from '@playwright/test';

test('empty database', async ({ page }) => {
  await page.route('**/api/v1/devices', route => route.fulfill({ json: { devices: [], checkedAt: new Date().toISOString(), staleAfterMs: 300000 } }));
  await page.goto('/');
  await expect(page.getByText('Ei vielä mittauksia')).toBeVisible();
});

test('measurement, null clock, truncation and retained data during API failure', async ({ page }) => {
  let failed = false;
  const receivedAt = new Date().toISOString();
  const measurement = { id: '1', deviceId: 'sensor-01', temperatureC: 22.4, humidityPercent: 40, measuredAt: null, uptimeMs: 5000, receivedAt };
  await page.clock.install();
  await page.route('**/api/v1/devices', route => failed ? route.fulfill({ status: 503, json: { error: 'unavailable' } }) : route.fulfill({ json: { devices: [{ deviceId: 'sensor-01', latest: measurement, status: 'online' }], checkedAt: receivedAt, staleAfterMs: 300000 } }));
  await page.route('**/api/v1/devices/sensor-01/measurements', route => failed ? route.fulfill({ status: 503 }) : route.fulfill({ json: { deviceId: 'sensor-01', from: new Date(Date.now() - 86400000).toISOString(), to: receivedAt, measurements: [measurement], truncated: true, limit: 2000 } }));
  await page.goto('/');
  await expect(page.getByRole('button', { name: /sensor-01/ })).toContainText('22,4');
  await expect(page.getByText(/Kaikkia aikavälin pisteitä/)).toBeVisible();
  await expect(page.getByText(/Osasta mittauksia puuttuu/)).toBeVisible();
  await page.getByRole('button', { name: /sensor-01/ }).focus();
  await expect(page.getByRole('button', { name: /sensor-01/ })).toBeFocused();
  failed = true;
  await page.clock.fastForward(16000);
  await expect(page.getByText('Palvelimeen ei saada yhteyttä.')).toBeVisible();
  await expect(page.getByRole('button', { name: /sensor-01/ })).toContainText('22,4');
  await expect(page.getByText(/Näytetyt tiedot ovat vanhentuneita/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
