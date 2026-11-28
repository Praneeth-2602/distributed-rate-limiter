const Redis = require('ioredis');
const logger = require('../utils/logger');

let client;

async function connectRedis() {
  const clusterMode = process.env.REDIS_CLUSTER_MODE === 'true';

  if (clusterMode) {
    const nodes = process.env.REDIS_CLUSTER_NODES
      ? process.env.REDIS_CLUSTER_NODES.split(',').map((n) => {
        const [host, port] = n.split(':');
        return { host, port: parseInt(port, 10) };
      })
      : [{ host: '127.0.0.1', port: 7000 }];

    client = new Redis.Cluster(nodes, {
      maxRetriesPerRequest: 3,
      enableReadyCheck: true,
      lazyConnect: true,
    });

    client.on('error', (err) => logger.error('Redis Cluster error', { err }));
    client.on('connect', () => logger.info('Redis Cluster connected'));
  } else {
    client = new Redis(process.env.REDIS_URL || 'redis://localhost:6379', {
      maxRetriesPerRequest: 3,
      enableReadyCheck: true,
      lazyConnect: true,
    });

    client.on('error', (err) => logger.error('Redis error', { err }));
    client.on('connect', () => logger.info('Redis connected'));
  }

  await client.connect();
}

function getRedis() {
  if (!client) throw new Error('Redis not initialized. Call connectRedis() first.');
  return client;
}

module.exports = { connectRedis, getRedis };
