import { Redis } from 'ioredis';
import { env } from './env.js';

export const redis = new Redis({
  host: env.REDIS_HOST,
  port: env.REDIS_PORT,
  maxRetriesPerRequest: 3,
});

redis.on('connect', () => {
  console.log('✅ Connected to Redis (Rate Limit & Semantic Cache)');
});

redis.on('error', (err) => {
  console.error('❌ Redis error:', err.message);
});
