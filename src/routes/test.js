const express = require('express');
const autocannon = require('autocannon');

const router = express.Router();

/**
 * POST /api/v1/test/load
 *
 * Runs an in-process autocannon load test against the /check hot path.
 * Body:
 *   apiKey   {string}  - Tenant API key (required)
 *   connections {number} - Concurrent connections (default 500)
 *   duration   {number} - Test duration in seconds (default 30)
 *
 * Returns autocannon results summary.
 */
router.post('/load', async (req, res) => {
  const { apiKey, connections = 500, duration = 30 } = req.body;

  if (!apiKey) {
    return res.status(400).json({ error: 'apiKey is required' });
  }

  const instance = autocannon({
    url: 'http://localhost:3000/api/v1/check',
    connections,
    duration,
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
    },
    body: JSON.stringify({
      identifier: 'dashboard-load-test',
      endpoint: 'POST /api/demo',
    }),
  });

  const results = await new Promise((resolve, reject) => {
    instance.on('done', resolve);
    instance.on('error', reject);
  });

  res.json({
    requestsPerSec: results.requests.average,
    latencyP50: results.latency.p50,
    latencyP99: results.latency.p99,
    latencyMax: results.latency.max,
    allowed: results.statusCodes?.[200] ?? 0,
    denied: results.statusCodes?.[429] ?? 0,
    total: results.requests.total,
    duration: results.duration,
    bytesPerSec: results.throughput.average,
  });
});

module.exports = router;
