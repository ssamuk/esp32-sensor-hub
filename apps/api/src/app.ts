import { installAuth, type AuthOptions } from './auth.ts';
import Fastify, { LogController, type FastifyError } from 'fastify';
import { createHash, timingSafeEqual } from 'node:crypto';

import type { Measurement, MeasurementStore } from './store.js';

export function buildApp(deviceKey: string | undefined, store: MeasurementStore, logging = true,
  stream?: { write(message: string): void }, now: () => Date = () => new Date(), staleAfterMs = 300000, auth?: AuthOptions) {
  if (!deviceKey?.trim()) throw new Error('DEVICE_KEY puuttuu.');
  const expectedKeyHash = createHash('sha256').update(deviceKey).digest();
  const app = Fastify({
    logger: logging ? {
      level: 'info',
      ...(stream ? { stream } : {}),
      redact: ['req.headers', 'headers', 'deviceKey'],
      // Never serialize user-controlled URLs, headers or bodies automatically.
      serializers: { req: req => ({ method: req.method }), res: res => ({ statusCode: res.statusCode }) },
    } : false,
    logController: new LogController({ disableRequestLogging: true }),
    bodyLimit: 1024,
    requestTimeout: 5000,
    connectionTimeout: 5000,
    keepAliveTimeout: 5000,
    forceCloseConnections: true,
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false, useDefaults: false } },
  });

  installAuth(app, auth, now);
  app.addHook('onClose', async () => { await store.close(); });
  app.get('/health/live', async () => ({ status: 'ok' }));
  app.get('/health/ready', async (_request, reply) => {
    if (!await store.ready()) return reply.code(503).send({ status: 'unavailable' });
    return { status: 'ok' };
  });
  app.get('/api/v1/devices', async () => {
    const checkedAt = now();
    const latest = await store.latest();
    return { checkedAt: checkedAt.toISOString(), staleAfterMs,
      devices: latest.map(value => ({ deviceId: value.deviceId, latest: value,
        status: checkedAt.getTime() - Date.parse(value.receivedAt) <= staleAfterMs ? 'online' : 'stale' })) };
  });
  app.get<{ Params: { deviceId: string }; Querystring: { from?: string; to?: string; limit?: string } }>(
    '/api/v1/devices/:deviceId/measurements', async (request, reply) => {
      const { deviceId } = request.params;
      const query = request.query;
      if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(deviceId) ||
          Object.keys(query).some(key => !['from', 'to', 'limit'].includes(key))) {
        return reply.code(400).send({ error: 'Virheellinen historiarajaus.' });
      }
      const to = query.to === undefined ? now().toISOString() : query.to;
      if (!validUtc(to)) return reply.code(400).send({ error: 'Virheellinen päättymisaika.' });
      const from = query.from === undefined ? new Date(Date.parse(to) - 86400000).toISOString() : query.from;
      const limit = query.limit === undefined ? 2000 : Number(query.limit);
      if (!validUtc(to) || !validUtc(from) || Date.parse(from) > Date.parse(to) ||
          Date.parse(to) - Date.parse(from) > 7 * 86400000 ||
          !Number.isInteger(limit) || limit < 1 || limit > 5000 ||
          (query.limit !== undefined && !/^[1-9][0-9]*$/.test(query.limit))) {
        return reply.code(400).send({ error: 'Virheellinen historiarajaus. Enimmäisaikaväli on seitsemän päivää.' });
      }
      return { deviceId, from, to, limit, order: 'receivedAt,id:asc',
        ...await store.history(deviceId, { from, to, limit }) };
    });
  app.post<{ Body: Measurement }>('/api/v1/measurements', {
    onRequest: async (request, reply) => {
      const supplied = request.headers['x-device-key'];
      if (typeof supplied !== 'string' || !timingSafeEqual(
        createHash('sha256').update(supplied).digest(), expectedKeyHash,
      )) {
        return reply.code(401).send({ error: 'Laitteen tunnistus epäonnistui.' });
      }
    },
    schema: {
      body: {
        type: 'object', additionalProperties: false,
        required: ['deviceId', 'temperatureC', 'humidityPercent', 'measuredAt', 'uptimeMs'],
        properties: {
          deviceId: { type: 'string', minLength: 1, maxLength: 64, pattern: '^[A-Za-z0-9][A-Za-z0-9_-]*$' },
          temperatureC: { type: 'number', minimum: -40, maximum: 80 },
          humidityPercent: { type: 'number', minimum: 0, maximum: 100 },
          measuredAt: {
            anyOf: [
              { type: 'string', format: 'date-time', pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,3})?Z$' },
              { type: 'null' },
            ],
          },
          uptimeMs: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
        },
      },
    },
  }, async (request, reply) => {
    const measuredAt = request.body.measuredAt;
    if (measuredAt !== null) {
      const milliseconds = Date.parse(measuredAt);
      if (!Number.isFinite(milliseconds) ||
          new Date(milliseconds).toISOString() !== measuredAt.replace(/(?:\.(\d{1,3}))?Z$/, (_match, fraction: string | undefined) => `.${(fraction ?? '').padEnd(3, '0')}Z`)) {
        return reply.code(400).send({ error: 'Virheellinen mittausajankohta.' });
      }
    }
    const receivedAt = now().toISOString();
    await store.save(request.body, receivedAt);
    app.log.info({ event: 'measurement_received', ...request.body, receivedAt }, 'Mittaus vastaanotettu');
    return reply.code(202).send({ receivedAt });
  });

  // Do not reflect validation details, payload values, or request headers into logs.
  app.setErrorHandler<FastifyError>((error, request, reply) => {
    const statusCode = error.statusCode && error.statusCode >= 400 && error.statusCode < 500
      ? error.statusCode : 503;
    request.log.warn({ event: 'request_rejected', statusCode }, 'Pyyntö epäonnistui');
    reply.code(statusCode).send({ error: statusCode === 503 ? 'Palvelu ei ole tilapäisesti käytettävissä.' : 'Virheellinen pyyntö.' });
  });
  return app;
}

function validUtc(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value.replace(/(?:\.(\d{1,3}))?Z$/, (_match, fraction: string | undefined) => `.${(fraction ?? '').padEnd(3, '0')}Z`);
}
