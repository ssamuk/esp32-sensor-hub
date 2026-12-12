import { test, expect } from '@playwright/test';

test('login is keyboard accessible and distinguishes failed credentials from an API outage', async ({ page }) => {
  let status = 401;
  await page.route('**/api/v1/auth/login', route => route.fulfill({ status, json: { error: 'synthetic' } }));
  await page.goto('/login.html');
  await page.getByLabel('Käyttäjätunnus').fill('operator');
  await page.getByLabel('Salasana', { exact: true }).fill('synthetic-password');
  await page.getByLabel('Salasana', { exact: true }).press('Enter');
  await expect(page.getByRole('status')).toContainText('Käyttäjätunnus tai salasana on väärä.');
  await expect(page.getByLabel('Salasana', { exact: true })).toHaveValue('');
  status = 503;
  await page.getByLabel('Salasana', { exact: true }).fill('synthetic-password');
  await page.getByRole('button', { name: 'Kirjaudu', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Yritä hetken kuluttua uudelleen.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('successful login opens dashboard and logout clears the view', async ({ page }) => {
  await page.route('**/api/v1/auth/login', route => route.fulfill({ json: { ok: true } }));
  await page.route('**/api/v1/auth/session', route => route.fulfill({ json: { enabled: true, username: 'operator', csrfToken: 'synthetic' } }));
  await page.route('**/api/v1/auth/logout', route => {
    expect(route.request().headers()['x-csrf-token']).toBe('synthetic');
    return route.fulfill({ json: { ok: true } });
  });
  await page.route('**/api/v1/devices', route => route.fulfill({ json: { devices: [], checkedAt: new Date().toISOString(), staleAfterMs: 300000 } }));
  await page.goto('/login.html');
  await page.getByLabel('Käyttäjätunnus').fill('operator');
  await page.getByLabel('Salasana', { exact: true }).fill('synthetic-password');
  await page.getByRole('button', { name: 'Kirjaudu', exact: true }).click();
  await expect(page.getByText('Ei vielä mittauksia')).toBeVisible();
  await page.getByRole('button', { name: 'Kirjaudu ulos', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Kirjaudu mittausnäkymään' })).toBeVisible();
});
