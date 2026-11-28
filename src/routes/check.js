const express = require('express');
const { checkRateLimit } = require('../services/rateLimiter');
const { authenticateApiKey } = require('../middleware/auth');
const { enforcePlanCeiling } = require('../middleware/planCeiling');
const {
  checkRequestsTotal,
  checkDurationMs,
  deniedByTenant,
} = require('../config/metrics');
const { emitCheckEvent } = require('../services/checkEvents');

const router = express.Router();

/**
 * POST /api/v1/check
 *
 * The hot path — called by client SDKs on every incoming request.
 * Must be fast: target p99 < 10ms (all computation in Redis Lua scripts).
 *
 * Body:
 *   identifier  {string}  - End-user key: IP address, userId, sessionId, etc.
 *   endpoint    {string}  - The route being protected: "POST /api/checkout"
 *
 * Response 200 (allowed):
 *   { allowed: true, remaining: 42, limit: 100, algorithm: "sliding_window" }
 *
 * Response 429 (denied):
 *   { allowed: false, retryAfterMs: 3200, limit: 100, algorithm: "sliding_window" }
 */
router.post('/', authenticateApiKey, enforcePlanCeiling, async (req, res) => {
  const { identifier, endpoint } = req.body;

  if (!identifier || !endpoint) {
    return res.status(400).json({
      error: 'Missing required fields: identifier, endpoint',
    });
  }

  // Start latency timer
  const end = checkDurationMs.startTimer({ algorithm: 'unknown' });

  const result = await checkRateLimit(req.tenant, identifier, endpoint);

  // Record latency with actual algorithm label
  end({ algorithm: result.algorithm || 'unknown' });

  // Record counters
  const labels = {
    result: result.allowed ? 'allowed' : 'denied',
    algorithm: result.algorithm || 'unknown',
    tenant_plan: req.tenant.plan,
  };
  checkRequestsTotal.inc(labels);

  if (!result.allowed) {
    deniedByTenant.inc({
      tenant_plan: req.tenant.plan,
      algorithm: result.algorithm || 'unknown',
    });
  }

  // Broadcast check event to WebSocket dashboard clients (fire-and-forget).
  // EventEmitter.emit() is synchronous and returns a boolean, not a Promise.
  try {
    emitCheckEvent({
      tenantId: req.tenant.id,
      tenantPlan: req.tenant.plan,
      identifier,
      endpoint,
      algorithm: result.algorithm,
      limit: result.rule?.limit,
      windowMs: result.rule?.windowMs,
      allowed: result.allowed,
      remaining: result.remaining ?? 0,
      retryAfterMs: result.retryAfterMs ?? 0,
      reason: result.reason,
      timestamp: Date.now(),
    });
  } catch {
    // Never block the hot path on dashboard events
  }

  // Standard rate limit headers (RFC 6585 + GitHub style)
  res.set({
    'X-RateLimit-Limit': result.rule?.limit,
    'X-RateLimit-Remaining': result.remaining ?? 0,
    'X-RateLimit-Algorithm': result.algorithm,
    ...(req.planRemaining !== undefined && {
      'X-RateLimit-Plan-Remaining': req.planRemaining,
      'X-RateLimit-Plan-Ceiling': req.planCeiling,
    }),
    ...(result.retryAfterMs && {
      'Retry-After': Math.ceil(result.retryAfterMs / 1000),
    }),
  });

  const statusCode = result.allowed ? 200 : 429;
  return res.status(statusCode).json(result);
});

module.exports = router;
