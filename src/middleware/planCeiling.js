/**
 * Plan ceiling middleware.
 * Enforces a per-tenant daily request ceiling based on plan tier,
 * independent of per-endpoint rules.
 *
 * Plan ceilings (requests per 24h):
 *   - free:       1,000
 *   - pro:        100,000
 *   - enterprise: 1,000,000
 *
 * Fail-open: if Redis is unavailable, the request is allowed.
 */
const { getRedis } = require('../config/redis');
const logger = require('../utils/logger');

const PLAN_CEILINGS = {
  free: 1000,
  pro: 100000,
  enterprise: 1000000,
};

async function enforcePlanCeiling(req, res, next) {
  const tenant = req.tenant;
  if (!tenant || !tenant.plan) return next();

  const ceiling = PLAN_CEILINGS[tenant.plan];
  if (!ceiling) return next(); // unknown plan → no ceiling

  const redis = getRedis();
  const day = new Date().toISOString().split('T')[0];
  const key = `ratelimitr:plan:${tenant.id}:${day}`;

  try {
    const count = await redis.incr(key);
    await redis.expire(key, 86400 * 2); // 2-day TTL for safety

    req.planCeiling = ceiling;
    req.planRemaining = Math.max(0, ceiling - count);

    if (count > ceiling) {
      return res.status(429).json({
        allowed: false,
        error: 'plan_ceiling_exceeded',
        message: `Daily request ceiling of ${ceiling} exceeded for ${tenant.plan} plan`,
        ceiling,
        current: count,
      });
    }

    next();
  } catch (err) {
    logger.warn('Plan ceiling check failed, allowing request', { err: err.message });
    next(); // fail open
  }
}

module.exports = { enforcePlanCeiling, PLAN_CEILINGS };
