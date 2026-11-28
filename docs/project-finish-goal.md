# RateLimitr — Project Finish Goal

## What "Finished" Looks Like

RateLimitr is a production-ready, distributed rate limiting service as a standalone infra primitive. When finished, it will be:

- **Fully functional v1 core**: all three algorithms (token bucket, sliding window, fixed window), multi-tenant with plan-based defaults, per-endpoint rule CRUD, Redis-cached rule resolution, fail-open resilience, usage analytics, Prometheus metrics, OpenAPI docs, Node.js SDK with Express middleware, Docker Compose deployment, Jest test coverage.
- **Production-hardened**: integration/E2E tests covering the full HTTP flow (register → login → create rule → check → deny → analytics), Grafana dashboard JSON provisioned, API key rotation, tenant deactivation/reactivation, configurable fail-open vs fail-closed, circuit breaker for Redis outages, and rate limit headers per RFC 6585.
- **Deployable**: `docker-compose up` brings up API + Redis + PostgreSQL + Prometheus + Grafana with zero config; the Dockerfile builds a clean production image; `.env.example` documents every required variable.
- **Documented**: OpenAPI spec at `/docs/spec` and Swagger UI at `/docs`; README reflects the final feature set; resume bullet in README is accurate and verifiable.

## Current State (v1 — essentially complete)

| Feature | Status |
|---|---|
| Fixed window algorithm (Lua script) | ✅ Implemented + tested |
| Sliding window algorithm (Lua script) | ✅ Implemented + tested |
| Token bucket algorithm (Lua script) | ✅ Implemented + tested |
| Multi-tenant + plan defaults (free/pro/enterprise) | ✅ Implemented |
| Rule CRUD with Redis 60s cache TTL | ✅ Implemented |
| API key auth (X-API-Key, Redis-cached 5min) | ✅ Implemented |
| JWT auth for management API | ✅ Implemented |
| Check hot path with rate limit headers | ✅ Implemented |
| Analytics (8-day usage in Redis) | ✅ Implemented |
| Prometheus metrics endpoint (`/metrics`) | ✅ Implemented |
| OpenAPI spec + Swagger UI (`/docs`, `/docs/spec`) | ✅ Implemented |
| Node.js SDK (Express middleware + raw client, fail-open) | ✅ Implemented |
| Docker Compose (API + Redis + Postgres + Prometheus + Grafana) | ✅ Implemented |
| Jest unit tests (3 algorithm test files) | ✅ Implemented |
| Load test script (autocannon) | ✅ Implemented |
| Health check (`/health`) | ✅ Implemented |
| Global error handler | ✅ Implemented |
| Winston structured logging | ✅ Implemented |
| Rate limit by user tier (plan ceiling) | ✅ Implemented |
| Python SDK (httpx-based) | ✅ Implemented |
| Go SDK (net/http-based) | ✅ Implemented |

## Remaining Work to Reach "Finished"

### P1 — Must ship before calling it done

1. **Integration/E2E test suite** (`tests/integration.test.js`)
   - Full HTTP flow: register tenant → login (JWT) → create rule → check allowed → check denied → analytics summary → tenant profile.
   - Uses `supertest` against the Express app with mocked Redis/Postgres, or against a testcontainers-backed instance.
   - Asserts 200/429/401/404 status codes and response shapes.
   - Asserts rate limit headers (`X-RateLimit-Limit`, `X-RateLimit-Remaining`, `Retry-After`).

2. **Grafana dashboard JSON** (`monitoring/grafana/provisioning/dashboards/ratelimitr.json`)
   - The `dashboard.yml` provisioner exists but references a dashboard file that doesn't exist.
   - Panels: check requests/sec (by result/algorithm), p99 latency histogram, rule cache hit ratio, denials by tenant plan, active tenants gauge.

3. **API key rotation** (`POST /api/v1/auth/rotate-key`, JWT-protected)
   - Generates a new `apiKey` for the tenant, invalidates the old one's Redis cache entry.
   - Old key returns 401 after rotation.

4. **Tenant deactivation/reactivation** (`PATCH /api/v1/tenants/me/deactivate`, `PATCH /api/v1/tenants/me/reactivate`, JWT-protected)
   - `isActive = false` blocks all checks for that tenant (`tenant_inactive` reason).
   - Redis API-key cache entry must be busted on deactivate/reactivate.

5. **Configurable fail-open vs fail-closed**
   - Env var `RATELIMITR_FAIL_MODE=open|closed` (default: `open`).
   - When `closed` and Redis is unreachable, `/check` returns 503 instead of allowing the request.
   - Circuit breaker: after N consecutive Redis failures, trip open and return 503 until a cooldown elapses.

### P2 — Should ship (polish + roadmap v2/v3)

6. ✅ **Rate limit by user tier** — `src/middleware/planCeiling.js` enforces per-tier daily ceilings (free: 1,000/day, pro: 100,000/day, enterprise: 1,000,000/day) via `X-RateLimit-Plan-Remaining` / `X-RateLimit-Plan-Ceiling` headers. Wired into `POST /api/v1/check` via `enforcePlanCeiling` middleware.
7. ✅ **Python SDK** — `sdk/python/src/ratelimitr/client.py` with `CheckResult`, async `check()`, decorator API, fail-open behavior. Includes `pyproject.toml` and `README.md`.
8. ✅ **Go SDK** — `sdk/go/ratelimitr.go` with `Client`, `Check`, `Middleware()`, fail-open behavior. Includes `go.mod` and `README.md`.
9. **WebSocket live dashboard** — optional v2 feature: live websocket stream of check events (allowed/denied) for a real-time admin dashboard.
10. **Redis Cluster support** — v3: `ioredis-cluster` client option for horizontal Redis scaling.

### P3 — Nice to have (roadmap v4)

11. **gRPC check endpoint** — lower-latency protobuf-based `/check` alongside the REST endpoint.
12. **OpenAPI code generation** — generate client stubs from `/docs/spec` for CI.

## Definition of Done

The project is "shipped" when all of the following are true:

- [ ] `npm test` passes (unit + integration tests, coverage ≥ 80% on `src/`).
- [ ] `docker-compose up` starts all services and `/health` returns 200.
- [ ] `docker build -t ratelimitr .` succeeds and the image runs.
- [ ] OpenAPI spec validates (`swagger-parser` or `yamljs` load in `src/index.js`).
- [ ] Grafana dashboard JSON file exists and is referenced by `dashboard.yml`.
- [ ] API key rotation endpoint works and old keys are rejected.
- [ ] Tenant deactivate/reactivate endpoints work and block/unblock checks.
- [ ] `RATELIMITR_FAIL_MODE=closed` returns 503 when Redis is down (testable by pointing REDIS_URL at a dead port).
- [ ] README resume bullet accurately reflects the final feature set.
- [ ] All P1 items committed and pushed to `main`.
- [ ] No `Co-Authored-By` attribution lines in commit messages (per CLAUDE.md).

## Suggested Commit Sequence

1. `feat(test): add integration test suite for full HTTP flow`
2. `feat(ops): add Grafana dashboard JSON for rate limit observability`
3. `feat(auth): add API key rotation endpoint`
4. `feat(tenant): add deactivate/reactivate endpoints`
5. `feat(resilience): add configurable fail-open/fail-closed with circuit breaker`
6. `docs: update README resume bullet and project statement`
7. `chore: bump version to 2.0.0 and finalize release`

## References

- `README.md` — project statement, architecture, algorithms, roadmap, resume bullet
- `src/index.js` — route mounting, Swagger UI, health check
- `src/services/rateLimiter.js` — rule resolution + algorithm dispatch + usage tracking
- `src/services/algorithms/{fixedWindow,slidingWindow,tokenBucket}.js` — the three algorithms
- `src/routes/{auth,check,rules,tenants,analytics,metrics}.js` — all HTTP routes
- `src/middleware/planCeiling.js` — per-tier daily plan ceiling enforcement
- `src/middleware/auth.js` — API key + JWT middleware (with circuit breaker + fail-mode)
- `src/config/circuitBreaker.js` — circuit breaker for Redis dependency
- `src/config/metrics.js` — Prometheus custom metrics
- `docs/openapi.yaml` — OpenAPI 3.0.3 spec
- `docker-compose.yml` — multi-service deployment
- `src/sdk/RateLimitr.js` — Node.js SDK
- `sdk/python/src/ratelimitr/client.py` — Python SDK
- `sdk/go/ratelimitr.go` — Go SDK
- `tests/{fixedWindow,slidingWindow,tokenBucket}.test.js` — existing unit tests
- `tests/integration.test.js` — E2E integration test suite