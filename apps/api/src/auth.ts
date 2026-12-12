import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';

const cookieName = '__Host-sensor-session';
const lifetimeMs = 12 * 60 * 60 * 1000;
const passwordPattern = /^scrypt\$([a-f0-9]{32})\$([a-f0-9]{128})$/;
export interface SessionStore {
  create(hash: string, principal: string, expiresAt: Date): Promise<void>;
  exists(hash: string, principal: string, now: Date): Promise<boolean>;
  remove(hash: string): Promise<void>;
}
export interface AuthOptions {
  origin: string;
  username: string;
  passwordHash: string;
  sessions: SessionStore;
}
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const csrf = (token: string) => createHmac('sha256', token).update('sensor-hub/logout').digest('hex');
function equal(left: string, right: string) {
  const a = Buffer.from(left); const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}
async function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => scrypt(password, salt, 64,
    { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
    (error, key) => error ? reject(error) : resolve(key)));
}
export async function hashPassword(password: string) {
  if (password.length < 16 || Buffer.byteLength(password) > 256) throw new Error('Salasanan pituus ei kelpaa.');
  const salt = randomBytes(16).toString('hex');
  return `scrypt$${salt}$${(await derive(password, salt)).toString('hex')}`;
}
export function authConfiguration(env: NodeJS.ProcessEnv, sessions: SessionStore): AuthOptions | undefined {
  const mode = env.AUTH_MODE ?? 'local';
  if (mode === 'local') return undefined;
  if (mode !== 'public') throw new Error('Virheellinen AUTH_MODE.');
  const value = { origin: env.PUBLIC_ORIGIN ?? '', username: env.LOGIN_USERNAME ?? '',
    passwordHash: env.LOGIN_PASSWORD_HASH ?? '', sessions };
  validate(value);
  return value;
}
function validate(value: AuthOptions) {
  let origin: URL;
  try { origin = new URL(value.origin); } catch { throw new Error('PUBLIC_ORIGIN puuttuu tai on virheellinen.'); }
  if (origin.protocol !== 'https:' || origin.origin !== value.origin || !/^[A-Za-z0-9_-]{1,64}$/.test(value.username) ||
      !passwordPattern.test(value.passwordHash)) throw new Error('Julkisen tilan kirjautumisasetukset ovat virheelliset.');
}
function sessionToken(request: FastifyRequest) {
  const values = (request.headers.cookie ?? '').split(';').map(value => value.trim()).filter(value => value.startsWith(`${cookieName}=`));
  if (values.length !== 1) return undefined;
  const value = values[0]!.slice(cookieName.length + 1);
  return /^[a-f0-9]{64}$/.test(value) ? value : undefined;
}
export function createSessionStore(pool: pg.Pool): SessionStore {
  return {
    async create(hash, principal, expiresAt) {
      // Single-user app: bound sessions and invalidate earlier logins atomically.
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(74322105)');
        await client.query('DELETE FROM browser_sessions');
        await client.query('INSERT INTO browser_sessions (token_hash, principal, expires_at) VALUES ($1,$2,$3)', [hash, principal, expiresAt]);
        await client.query('COMMIT');
      } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
      finally { client.release(); }
    },
    async exists(hash, principal, now) {
      const result = await pool.query('SELECT 1 FROM browser_sessions WHERE token_hash=$1 AND principal=$2 AND expires_at > $3', [hash, principal, now]);
      return result.rowCount === 1;
    },
    async remove(hash) { await pool.query('DELETE FROM browser_sessions WHERE token_hash=$1', [hash]); },
  };
}
export function installAuth(app: FastifyInstance, options: AuthOptions | undefined, now: () => Date) {
  if (!options) {
    app.get('/api/v1/auth/session', async (_request, reply) => reply.header('Cache-Control', 'no-store').send({ enabled: false }));
    return;
  }
  validate(options);
  const principal = digest(`${options.username}:${options.passwordHash}`);
  let windowStart = now().getTime(); let attempts = 0; let verifying = false;
  async function authenticated(request: FastifyRequest) {
    const token = sessionToken(request);
    if (!token || !await options!.sessions.exists(digest(token), principal, now())) return undefined;
    return token;
  }
  app.addHook('onRequest', async (request, reply) => {
    if (request.url.startsWith('/api/') || request.url.startsWith('/internal/')) reply.header('Cache-Control', 'no-store');
    const route = request.routeOptions.url;
    if (route === '/health/live' || route === '/health/ready' ||
        (route === '/api/v1/measurements' && request.method === 'POST') ||
        route === '/api/v1/auth/login') return;
    // Fail closed for all other API routes, including future additions and HEAD.
    if (!await authenticated(request)) return reply.code(401).send({ error: 'Kirjautuminen vaaditaan.' });
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) &&
        (request.headers.origin !== options!.origin || !equal(String(request.headers['x-csrf-token'] ?? ''), csrf(sessionToken(request)!)))) {
      return reply.code(403).send({ error: 'Pyyntöä ei voitu vahvistaa.' });
    }
  });
  app.post<{ Body: { username: string; password: string } }>('/api/v1/auth/login', {
    schema: { body: { type: 'object', additionalProperties: false, required: ['username', 'password'],
      properties: { username: { type: 'string', maxLength: 64 }, password: { type: 'string', maxLength: 256 } } } },
  }, async (request, reply) => {
    if (request.headers.origin !== options.origin) return reply.code(403).send({ error: 'Pyyntöä ei voitu vahvistaa.' });
    // Global single-replica throttle, independent of spoofable forwarding headers.
    const current = now().getTime();
    if (current - windowStart >= 60000) { windowStart = current; attempts = 0; }
    if (attempts >= 5 || verifying) return reply.header('Retry-After', '60').code(429).send({ error: 'Liian monta yritystä. Odota minuutti.' });
    attempts++; verifying = true;
    try {
      const match = passwordPattern.exec(options.passwordHash)!;
      const key = await derive(request.body.password, match[1]!);
      if (!equal(request.body.username, options.username) || !timingSafeEqual(key, Buffer.from(match[2]!, 'hex'))) {
        return reply.code(401).send({ error: 'Käyttäjätunnus tai salasana on väärä.' });
      }
      const token = randomBytes(32).toString('hex');
      await options.sessions.create(digest(token), principal, new Date(current + lifetimeMs));
      reply.header('Set-Cookie', `${cookieName}=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${lifetimeMs / 1000}`);
      return { ok: true };
    } finally { verifying = false; }
  });
  app.get('/api/v1/auth/session', async request => ({ enabled: true, username: options.username, csrfToken: csrf(sessionToken(request)!) }));
  app.get('/internal/session-check', async (_request, reply) => reply.code(204).send());
  app.post('/api/v1/auth/logout', async (request, reply) => {
    await options.sessions.remove(digest(sessionToken(request)!));
    reply.header('Set-Cookie', `${cookieName}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`);
    return { ok: true };
  });
}
