import { Response, NextFunction } from 'express';
import { AuthRequest } from './auth.js';
import { redis } from '../config/redis.js';

export function tenantRateLimit(maxRequests = 20, windowSeconds = 60) {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const orgId = req.user?.orgId;
      if (!orgId) {
        next();
        return;
      }

      const key = `ratelimit:chat:${orgId}`;
      const now = Date.now();
      const windowStart = now - windowSeconds * 1000;
      const member = `${now}-${Math.random().toString(36).slice(2, 8)}`;

      const pipeline = redis.multi();
      pipeline.zremrangebyscore(key, 0, windowStart);
      pipeline.zadd(key, now, member);
      pipeline.zcard(key);
      pipeline.expire(key, windowSeconds);

      const results = await pipeline.exec();
      const currentCount = (results?.[2]?.[1] as number) || 0;

      res.setHeader('X-RateLimit-Limit', maxRequests.toString());
      res.setHeader('X-RateLimit-Remaining', Math.max(0, maxRequests - currentCount).toString());

      if (currentCount > maxRequests) {
        res.setHeader('Retry-After', windowSeconds.toString());
        res.status(429).json({
          error: `Rate limit exceeded (${maxRequests} queries per ${windowSeconds}s). Try again shortly.`,
        });
        return;
      }

      next();
    } catch (err) {
      // Fail open if Redis is temporarily unreachable
      console.error('Rate limiter warning:', err);
      next();
    }
  };
}
