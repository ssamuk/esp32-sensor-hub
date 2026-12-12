import React from 'react';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { Dashboard, type Devices } from '../src/App.tsx';
const checkedAt = '2026-11-29T12:00:00Z';
const data: Devices = { checkedAt, staleAfterMs: 300000, devices: [{ deviceId: 'sensor-01', status: 'online', latest: { id: '1', deviceId: 'sensor-01', temperatureC: 22.4, humidityPercent: 40, measuredAt: null, receivedAt: checkedAt, uptimeMs: 10 } }] };
test('empty state explains when devices appear', () => {
  const html = renderToStaticMarkup(<Dashboard data={{ ...data, devices: [] }} selected="" onSelect={() => {}} unavailable={false}/>);
  assert.match(html, /Ei vielä mittauksia/);
});
test('measurement uses Finnish values, status, selection button and unsynced explanation', () => {
  const html = renderToStaticMarkup(<Dashboard data={data} selected="sensor-01" onSelect={() => {}} unavailable={false}/>);
  for (const text of ['22,4', '40,0', 'Yhteydessä', 'aria-pressed="true"', 'kello ei ollut synkronoitu']) assert.ok(html.includes(text));
});
test('API error retains data and marks its status unverified', () => {
  const html = renderToStaticMarkup(<Dashboard data={data} selected="sensor-01" onSelect={() => {}} unavailable={true}/>);
  assert.match(html, /22,4/);
  assert.match(html, /tiedot ovat vanhentuneita/);
  assert.match(html, /Yhteystilaa ei voida varmistaa/);
});
