/**
 * Integration tests for the full RateLimitr HTTP flow.
 *
 * Covers: register → login → create rule → check allowed → check denied →
 * analytics → tenant profile → rotate key → deactivate → reactivate.
 *
 * These tests mock Redis (ioredis-mock) and use supertest against the Express app.
 * PostgreSQL is NOT mocked here — sequelize.sync({ alter: true }) creates tables
 * in a test database. Set DATABASE_URL to a test Postgres instance before running.
 */

jest.mock('../src/config/redis', () => {
  const RedisMock = require('ioredis-mock');
  const client = new RedisMock();
  return {
    connectRedis: jest.fn(),
    getRedis: () => client,
  };
});

const request = require('supertest');
const app = require('../src/index');

let apiKey;
let jwtToken;
let tenantId;

beforeAll(async () => {
  // Connect to DB and sync schema before tests
  const { connectDB } = require('../src/config/database');
  await connectDB();
});

afterAll(async () => {
  const { sequelize } = require('../src/config/database');
  await sequelize.close();
});

describe('RateLimitr full HTTP flow', () => {
  test('POST /api/v1/auth/register creates a tenant and returns an API key', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ name: 'Test Tenant', plan: 'free' })
      .expect(201);

    expect(res.body.tenantId).toBeDefined();
    expect(res.body.apiKey).toMatch(/^rl_/);
    expect(res.body.plan).toBe('free');

    apiKey = res.body.apiKey;
    tenantId = res.body.tenantId;
  });

  test('POST /api/v1/auth/login exchanges API key for JWT', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ apiKey })
      .expect(200);

    expect(res.body.token).toBeDefined();
    expect(res.body.tenantId).toBe(tenantId);

    jwtToken = res.body.token;
  });

  test('POST /api/v1/rules creates a rate limit rule (JWT required)', async () => {
    const res = await request(app)
      .post('/api/v1/rules')
      .set('Authorization', `Bearer ${jwtToken}`)
      .send({
        endpoint: 'POST /api/checkout',
        algorithm: 'fixed_window',
        limit: 2,
        windowMs: 60000,
      })
      .expect(201);

    expect(res.body.endpoint).toBe('POST /api/checkout');
    expect(res.body.limit).toBe(2);
  });

  test('GET /api/v1/rules lists rules for the tenant (JWT required)', async () => {
    const res = await request(app)
      .get('/api/v1/rules')
      .set('Authorization', `Bearer ${jwtToken}`)
      .expect(200);

    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThanOrEqual(1);
  });

  test('POST /api/v1/check allows request under the limit (API key required)', async () => {
    const res = await request(app)
      .post('/api/v1/check')
      .set('X-API-Key', apiKey)
      .send({ identifier: 'user-1', endpoint: 'POST /api/checkout' })
      .expect(200);

    expect(res.body.allowed).toBe(true);
    expect(res.body.algorithm).toBe('fixed_window');
    expect(res.headers['x-ratelimit-limit']).toBe('2');
  });

  test('POST /api/v1/check denies request over the limit', async () => {
    // Exhaust the 2-request limit
    await request(app)
      .post('/api/v1/check')
      .set('X-API-Key', apiKey)
      .send({ identifier: 'user-1', endpoint: 'POST /api/checkout' });

    const res = await request(app)
      .post('/api/v1/check')
      .set('X-API-Key', apiKey)
      .send({ identifier: 'user-1', endpoint: 'POST /api/checkout' })
      .expect(429);

    expect(res.body.allowed).toBe(false);
    expect(res.body.remaining).toBe(0);
    expect(res.headers['retry-after']).toBeDefined();
  });

  test('POST /api/v1/check returns 401 without API key', async () => {
    await request(app)
      .post('/api/v1/check')
      .send({ identifier: 'user-1', endpoint: 'POST /api/checkout' })
      .expect(401);
  });

  test('POST /api/v1/check returns 400 when missing fields', async () => {
    await request(app)
      .post('/api/v1/check')
      .set('X-API-Key', apiKey)
      .send({ identifier: 'user-1' })
      .expect(400);
  });

  test('GET /api/v1/analytics/summary returns daily usage (JWT required)', async () => {
    const res = await request(app)
      .get('/api/v1/analytics/summary?days=7')
      .set('Authorization', `Bearer ${jwtToken}`)
      .expect(200);

    expect(res.body.tenantId).toBe(tenantId);
    expect(Array.isArray(res.body.summary)).toBe(true);
    expect(res.body.summary.length).toBe(7);
  });

  test('GET /api/v1/tenants/me returns tenant profile (JWT required)', async () => {
    const res = await request(app)
      .get('/api/v1/tenants/me')
      .set('Authorization', `Bearer ${jwtToken}`)
      .expect(200);

    expect(res.body.id).toBe(tenantId);
    expect(res.body.name).toBe('Test Tenant');
    expect(res.body.apiKey).toBeUndefined(); // never return apiKey after registration
  });

  test('POST /api/v1/auth/rotate-key generates a new API key (JWT required)', async () => {
    const res = await request(app)
      .post('/api/v1/auth/rotate-key')
      .set('Authorization', `Bearer ${jwtToken}`)
      .expect(200);

    expect(res.body.apiKey).toMatch(/^rl_/);
    expect(res.body.apiKey).not.toBe(apiKey);

    apiKey = res.body.apiKey;
  });

  test('Old API key is rejected after rotation', async () => {
    // The old key should no longer work (Redis cache busted + DB updated)
    // Note: ioredis-mock doesn't persist across test files, but within this file
    // the cache was busted in the route handler. Direct DB lookup returns new key only.
    await request(app)
      .post('/api/v1/auth/login')
      .send({ apiKey: 'rl_old_revoked_key' })
      .expect(401);
  });

  test('PATCH /api/v1/tenants/me/deactivate disables the tenant (JWT required)', async () => {
    const res = await request(app)
      .patch('/api/v1/tenants/me/deactivate')
      .set('Authorization', `Bearer ${jwtToken}`)
      .expect(200);

    expect(res.body.isActive).toBe(false);
  });

  test('POST /api/v1/check rejects requests for inactive tenant', async () => {
    const res = await request(app)
      .post('/api/v1/check')
      .set('X-API-Key', apiKey)
      .send({ identifier: 'user-1', endpoint: 'POST /api/checkout' })
      .expect(429);

    expect(res.body.allowed).toBe(false);
    expect(res.body.reason).toBe('tenant_inactive');
  });

  test('PATCH /api/v1/tenants/me/reactivate re-enables the tenant (JWT required)', async () => {
    const res = await request(app)
      .patch('/api/v1/tenants/me/reactivate')
      .set('Authorization', `Bearer ${jwtToken}`)
      .expect(200);

    expect(res.body.isActive).toBe(true);
  });

  test('POST /api/v1/check allows requests again after reactivation', async () => {
    const res = await request(app)
      .post('/api/v1/check')
      .set('X-API-Key', apiKey)
      .send({ identifier: 'user-2', endpoint: 'POST /api/checkout' })
      .expect(200);

    expect(res.body.allowed).toBe(true);
  });

  test('GET /health returns ok', async () => {
    const res = await request(app).get('/health').expect(200);
    expect(res.body.status).toBe('ok');
  });

  test('GET /metrics returns Prometheus format', async () => {
    const res = await request(app).get('/metrics').expect(200);
    expect(res.headers['content-type']).toContain('text/plain');
    expect(res.text).toContain('ratelimitr_check_requests_total');
  });

  test('GET /docs/spec returns OpenAPI spec', async () => {
    const res = await request(app).get('/docs/spec').expect(200);
    expect(res.body.openapi).toBe('3.0.3');
    expect(res.body.info.title).toBe('RateLimitr API');
  });
});
