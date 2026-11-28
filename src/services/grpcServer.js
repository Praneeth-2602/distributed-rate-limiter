const path = require('path');
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');
const { checkRateLimit } = require('../services/rateLimiter');
const Tenant = require('../models/Tenant');
const logger = require('../utils/logger');

let server;

/**
 * Start the gRPC server that exposes a Check method mirroring the REST
 * /api/v1/check hot path. Runs on a separate port (default 50051) since
 * gRPC uses HTTP/2 which cannot share a port with the Express HTTP/1.1 server.
 */
async function startGrpcServer() {
  const packageDefinition = protoLoader.loadSync(
    path.join(__dirname, '../../proto/ratelimitr.proto'),
    {
      keepCase: true,
      longs: String,
      enums: String,
      defaults: true,
      oneofs: true,
    }
  );
  const protoDescriptor = grpc.loadPackageDefinition(packageDefinition);
  const ratelimitr = protoDescriptor.ratelimitr;

  server = new grpc.Server();
  server.addService(ratelimitr.RateLimitr.service, {
    Check: async (call, callback) => {
      const { api_key, identifier, endpoint } = call.request;

      if (!api_key || !identifier || !endpoint) {
        return callback({
          code: grpc.status.INVALID_ARGUMENT,
          message: 'Missing required fields: api_key, identifier, endpoint',
        });
      }

      // Look up tenant by API key (mirrors authenticateApiKey middleware).
      let tenant;
      try {
        tenant = await Tenant.findOne({ where: { apiKey: api_key, isActive: true } });
      } catch (err) {
        logger.error('Tenant lookup failed in gRPC Check', { err });
        return callback({
          code: grpc.status.INTERNAL,
          message: 'Tenant lookup failed',
        });
      }

      if (!tenant) {
        return callback({
          code: grpc.status.UNAUTHENTICATED,
          message: 'Invalid or inactive API key',
        });
      }

      let result;
      try {
        result = await checkRateLimit(tenant, identifier, endpoint);
      } catch (err) {
        logger.error('gRPC Check rate limit failed', { err });
        return callback({
          code: grpc.status.INTERNAL,
          message: err.message || 'Rate limit check failed',
        });
      }

      callback(null, {
        allowed: result.allowed,
        remaining: result.remaining ?? 0,
        retryAfterMs: result.retryAfterMs ?? 0,
        algorithm: result.algorithm,
        reason: result.reason,
      });
    },
  });

  const port = parseInt(process.env.GRPC_PORT || '50051', 10);
  await new Promise((resolve, reject) => {
    server.bindAsync(
      `0.0.0.0:${port}`,
      grpc.ServerCredentials.createInsecure(),
      (err, bindPort) => {
        if (err) {
          reject(err);
          return;
        }
        server.start();
        logger.info(`gRPC server running on port ${bindPort}`);
        resolve();
      }
    );
  });
}

/**
 * Force-shutdown the gRPC server. Used during process exit.
 */
function stopGrpcServer() {
  if (server) {
    server.forceShutdown();
    server = null;
  }
}

module.exports = { startGrpcServer, stopGrpcServer };
