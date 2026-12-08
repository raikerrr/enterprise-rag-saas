import { Redis, type RedisOptions } from 'ioredis';
import { env } from './env.js';

const sharedOptions: RedisOptions = {
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
  keepAlive: 10000,
};

export function createRedisClient(label = 'Redis'): Redis {
  const client = env.REDIS_URL
    ? new Redis(env.REDIS_URL, sharedOptions)
    : new Redis({ host: env.REDIS_HOST, port: env.REDIS_PORT, ...sharedOptions });

  client.on('connect', () => {
    console.log(`✅ Connected to ${label}`);
  });

  client.on('error', (err) => {
    console.error(`❌ ${label} error:`, err.message);
  });

  return client;
}

export const redis = createRedisClient('Redis (Rate Limit & Semantic Cache)');
