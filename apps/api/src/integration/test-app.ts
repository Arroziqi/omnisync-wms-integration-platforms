import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { MockMarketplace, MockMarketplaceOptions } from '@omnisync-workspace/mock-marketplace';
import { Queue } from 'bullmq';
import { DataSource } from 'typeorm';

export const WEBHOOK_SECRETS = {
  tiktok: 'test-tiktok-secret',
  shopee: 'test-shopee-secret',
  lazada: 'test-lazada-secret',
};

export interface TestApp {
  app: INestApplication;
  apiUrl: string;
  db: DataSource;
  mock: MockMarketplace;
  close(): Promise<void>;
}

/** Boots the whole API against real PostgreSQL and Redis, with the mock marketplace over HTTP. */
export async function startTestApp(options: MockMarketplaceOptions): Promise<TestApp> {
  const databaseUrl =
    process.env.TEST_DATABASE_URL ??
    'postgresql://omnisync:omnisync_secret@localhost:5432/omnisync_test';
  if (!new URL(databaseUrl).pathname.endsWith('_test')) {
    throw new Error('TEST_DATABASE_URL must name a database ending in "_test": its tables are dropped');
  }

  const webhook = { apiUrl: '', secrets: WEBHOOK_SECRETS };
  const mock = new MockMarketplace({ ...options, webhook });

  Object.assign(process.env, {
    DATABASE_URL: databaseUrl,
    QUEUE_PREFIX: `omnisync-test-${process.pid}-${Date.now()}`,
    SYNC_JOB_MAX_ATTEMPTS: '5',
    SYNC_JOB_BACKOFF_MS: '40',
    TIKTOK_RATE_LIMIT: '50',
    SHOPEE_RATE_LIMIT: '50',
    // One Lazada call per window, so quota behaviour is easy to observe
    LAZADA_RATE_LIMIT: '1',
    LAZADA_RATE_WINDOW_MS: '1500',
    MARKETPLACE_MODE: 'sandbox',
    MOCK_MARKETPLACE_URL: await mock.listen(),
    JWT_SECRET: 'integration-test-secret',
    TIKTOK_WEBHOOK_SECRET: WEBHOOK_SECRETS.tiktok,
    SHOPEE_WEBHOOK_SECRET: WEBHOOK_SECRETS.shopee,
    LAZADA_WEBHOOK_SECRET: WEBHOOK_SECRETS.lazada,
  });

  // Loaded after the environment is set, because some settings are read on import.
  const { AppModule } = await import('../app/app.module');
  const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = module.createNestApplication({ rawBody: true, logger: false });
  await app.listen(0, '127.0.0.1');
  const apiUrl = await app.getUrl();
  webhook.apiUrl = apiUrl;

  const db = app.get(DataSource);
  await db.synchronize(true);

  return {
    app,
    apiUrl,
    db,
    mock,
    async close() {
      const { SYNC_QUEUES } = await import('../modules/queue/queue.constants');
      for (const name of SYNC_QUEUES) {
        await app.get<Queue>(getQueueToken(name), { strict: false }).obliterate({ force: true });
      }
      await app.close();
      await mock.close();
    },
  };
}

/** Polls until the callback returns something truthy. */
export async function waitFor<T>(
  what: string,
  check: () => Promise<T | null | undefined | false>,
  timeoutMs = 10_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for ${what}`);
}
