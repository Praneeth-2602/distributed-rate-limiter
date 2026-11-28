require('dotenv').config();
require('express-async-errors');

const express = require('express');
const http = require('http');
const swaggerUi = require('swagger-ui-express');
const YAML = require('yamljs');
const path = require('path');
const { connectRedis } = require('./config/redis');
const { connectDB } = require('./config/database');
const { setupWebSocketServer } = require('./config/wsServer');
const { startGrpcServer, stopGrpcServer } = require('./services/grpcServer');
const logger = require('./utils/logger');
const errorHandler = require('./middleware/errorHandler');

// Routes
const authRoutes = require('./routes/auth');
const tenantRoutes = require('./routes/tenants');
const ruleRoutes = require('./routes/rules');
const checkRoutes = require('./routes/check');
const analyticsRoutes = require('./routes/analytics');
const metricsRoutes = require('./routes/metrics');
const testRoutes = require('./routes/test');

const app = express();
app.use(express.json());

// ─── API Routes ───────────────────────────────────────────────────────────────
app.use('/api/v1/auth', authRoutes);            // register, login
app.use('/api/v1/tenants', tenantRoutes);       // tenant profile
app.use('/api/v1/rules', ruleRoutes);           // per-endpoint rule config
app.use('/api/v1/check', checkRoutes);          // 🔥 hot path: is this request allowed?
app.use('/api/v1/analytics', analyticsRoutes);  // daily usage stats
app.use('/api/v1/test', testRoutes);            // 🧪 test utilities (load test)

// ─── Observability ────────────────────────────────────────────────────────────
app.use('/metrics', metricsRoutes);             // Prometheus scrape endpoint

// ─── API Docs (Swagger UI) ────────────────────────────────────────────────────
const openapiSpec = YAML.load(path.join(__dirname, '../docs/openapi.yaml'));

// Serve raw spec for tooling (Postman import, code gen, etc.)
app.get('/docs/spec', (req, res) => res.json(openapiSpec));

app.use('/docs', swaggerUi.serve, swaggerUi.setup(openapiSpec, {
  customSiteTitle: 'RateLimitr API Docs',
  customCss: '.swagger-ui .topbar { display: none }',
  swaggerOptions: { persistAuthorization: true },
}));

// ─── Health ───────────────────────────────────────────────────────────────────
app.get('/health', (req, res) => res.json({ status: 'ok', ts: Date.now() }));

// ─── Live Dashboard ───────────────────────────────────────────────────────────
app.get('/dashboard', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/dashboard.html'));
});

app.use(errorHandler);

const PORT = process.env.PORT || 3000;

async function bootstrap() {
  await connectRedis();
  await connectDB();
}

// Only start the server when run directly, not when imported (e.g. by tests)
if (require.main === module) {
  bootstrap().then(() => {
    const server = http.createServer(app);
    setupWebSocketServer(server);
    server.listen(PORT, () => {
      logger.info(`RateLimitr running on port ${PORT}`);
      logger.info(`API docs  → http://localhost:${PORT}/docs`);
      logger.info(`Metrics   → http://localhost:${PORT}/metrics`);
      logger.info(`Health    → http://localhost:${PORT}/health`);
      logger.info(`Dashboard → http://localhost:${PORT}/dashboard`);
      logger.info(`WebSocket → ws://localhost:${PORT}/ws`);
    });

    // Start gRPC server on a separate port (HTTP/2 cannot share with HTTP/1.1)
    startGrpcServer().catch((err) => {
      logger.error('Failed to start gRPC server', { err });
    });

    // Graceful shutdown
    process.on('SIGTERM', () => {
      logger.info('SIGTERM received, shutting down');
      stopGrpcServer();
      server.close(() => process.exit(0));
    });
    process.on('SIGINT', () => {
      logger.info('SIGINT received, shutting down');
      stopGrpcServer();
      server.close(() => process.exit(0));
    });
  }).catch((err) => {
    logger.error('Failed to start server', { err });
    process.exit(1);
  });
}

module.exports = app; // for tests
