import { randomUUID } from 'node:crypto';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import { ORDER_SYNC_QUEUE } from './queue.constants';

/** Thrown when a seller has no quota left. Sync workers delay the job instead of failing it. */
export class QuotaExceededError extends Error {
  constructor(
    key: string,
    readonly retryAfterMs: number,
  ) {
    super(`Quota for ${key} is used up; retry in ${retryAfterMs} ms`);
    this.name = 'QuotaExceededError';
  }
}

/**
 * Sliding-window log in a sorted set, one per seller. Runs as a script so that
 * several workers cannot pass the check at the same time. Redis provides the
 * clock, so workers with different clocks agree on the window.
 *
 * Returns 0 when a slot was taken, otherwise the wait in milliseconds.
 */
const ACQUIRE_SCRIPT = `
local time = redis.call('TIME')
local now = time[1] * 1000 + math.floor(time[2] / 1000)
local max = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - window)
if redis.call('ZCARD', KEYS[1]) < max then
  redis.call('ZADD', KEYS[1], now, ARGV[3])
  redis.call('PEXPIRE', KEYS[1], window)
  return 0
end
local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
return math.max(1, tonumber(oldest[2]) + window - now)
`;

function limitFromEnv(marketplace: string, max: number, windowMs: number) {
  return {
    max: Number(process.env[`${marketplace}_RATE_LIMIT`]) || max,
    windowMs: Number(process.env[`${marketplace}_RATE_WINDOW_MS`]) || windowMs,
  };
}

/** Limits calls per seller account, shared by all API instances through Redis. */
@Injectable()
export class ApiQuotaManagerService {
  // Conservative placeholders, not the platforms' official limits.
  private readonly limits: Record<string, { max: number; windowMs: number }> = {
    tiktok: limitFromEnv('TIKTOK', 40, 10_000),
    shopee: limitFromEnv('SHOPEE', 100, 60_000),
    lazada: limitFromEnv('LAZADA', 100, 60_000),
  };

  constructor(
    // Only used for its Redis connection.
    @InjectQueue(ORDER_SYNC_QUEUE) private readonly queue: Queue,
  ) {}

  async acquire(marketplace: string, accountId: string): Promise<void> {
    const limit = this.limits[marketplace.toLowerCase()];
    if (!limit) throw new Error(`No quota configured for marketplace ${marketplace}`);

    const client = await this.queue.client;
    client.defineCommand('acquireQuota', { numberOfKeys: 1, lua: ACQUIRE_SCRIPT });
    const key = `${this.queue.opts.prefix}:quota:${marketplace.toLowerCase()}:${accountId}`;
    const waitMs = Number(
      await client.runCommand('acquireQuota', [key, limit.max, limit.windowMs, randomUUID()]),
    );
    if (waitMs > 0) throw new QuotaExceededError(`${marketplace}/${accountId}`, waitMs);
  }
}
