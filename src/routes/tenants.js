const express = require('express');
const Tenant = require('../models/Tenant');
const { authenticateJWT } = require('../middleware/auth');
const { getRedis } = require('../config/redis');

const router = express.Router();
router.use(authenticateJWT);

// GET /api/v1/tenants/me
router.get('/me', async (req, res) => {
  const tenant = await Tenant.findByPk(req.user.tenantId, {
    attributes: { exclude: ['apiKey'] }, // never return apiKey after registration
  });
  res.json(tenant);
});

// PATCH /api/v1/tenants/me
router.patch('/me', async (req, res) => {
  const tenant = await Tenant.findByPk(req.user.tenantId);
  const { name } = req.body;
  await tenant.update({ name });
  res.json({ id: tenant.id, name: tenant.name, plan: tenant.plan });
});

// PATCH /api/v1/tenants/me/deactivate
router.patch('/me/deactivate', async (req, res) => {
  const tenant = await Tenant.findByPk(req.user.tenantId);
  await tenant.update({ isActive: false });

  // Bust API key cache so checks reject immediately
  try {
    const redis = getRedis();
    await redis.del(`ratelimitr:tenant:apikey:${tenant.apiKey}`);
  } catch {
    // Redis unavailable — cache will expire naturally
  }

  res.json({ id: tenant.id, name: tenant.name, isActive: false });
});

// PATCH /api/v1/tenants/me/reactivate
router.patch('/me/reactivate', async (req, res) => {
  const tenant = await Tenant.findByPk(req.user.tenantId);
  await tenant.update({ isActive: true });

  // Bust API key cache so the key is re-fetched from DB
  try {
    const redis = getRedis();
    await redis.del(`ratelimitr:tenant:apikey:${tenant.apiKey}`);
  } catch {
    // Redis unavailable — cache will expire naturally
  }

  res.json({ id: tenant.id, name: tenant.name, isActive: true });
});

module.exports = router;
