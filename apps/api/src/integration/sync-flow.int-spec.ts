import { getQueueToken } from '@nestjs/bullmq';
import { sampleOrders, sampleStores, MockOrder } from '@omnisync-workspace/mock-marketplace';
import { Queue } from 'bullmq';
import { FailedJobEntity } from '../database/entities/failed-job.entity';
import { InventoryEntity } from '../database/entities/inventory.entity';
import { MarketplaceAccountEntity } from '../database/entities/marketplace-account.entity';
import { MarketplaceProductEntity } from '../database/entities/marketplace-product.entity';
import { NotificationEntity } from '../database/entities/notification.entity';
import { OrderEntity } from '../database/entities/order.entity';
import { ProductVariantEntity } from '../database/entities/product-variant.entity';
import { SyncJobEntity } from '../database/entities/sync-job.entity';
import { WebhookEventEntity } from '../database/entities/webhook-event.entity';
import { seedSampleData } from '../database/sample-data';
import { EncryptionService } from '../modules/marketplace/encryption.service';
import { InventoryService } from '../modules/inventory/inventory.service';
import { ListingSyncQueueService } from '../modules/listing-sync/listing-sync-queue.service';
import { MarketplaceService } from '../modules/marketplace/marketplace.service';
import { OrderSyncQueueService } from '../modules/orders/order-sync-queue.service';
import { LISTING_SYNC_QUEUE } from '../modules/queue/queue.constants';
import { QueueMonitoringService } from '../modules/queue/queue-monitoring.service';
import { OrderSyncFailureEntity, SyncFailureStatus } from '../database/entities/order-sync-failure.entity';
import { OrdersService } from '../modules/orders/orders.service';
import { startTestApp, TestApp, waitFor } from './test-app';

const TIKTOK = 'demo-tiktok-01';
const SHOPEE = 'demo-shopee-01';
const LAZADA = 'demo-lazada-01';

describe('Sync pipeline (PostgreSQL + Redis + mock marketplace over HTTP)', () => {
  let t: TestApp;
  const accounts: Record<string, MarketplaceAccountEntity> = {};

  const repo = <T extends object>(entity: new () => T) => t.db.getRepository(entity);
  const listing = (id: string) =>
    repo(MarketplaceProductEntity).findOneByOrFail({ marketplaceProductId: id });
  const remoteStock = (seller: string, id: string, sku: string) =>
    t.mock.store(seller).listings[id].skus[sku].stock;
  const jobDone = (where: Partial<SyncJobEntity>, status = 'completed') =>
    waitFor(`${JSON.stringify(where)} to be ${status}`, () =>
      repo(SyncJobEntity).findOneBy({ ...where, status } as any),
    );
  const quiet = () =>
    waitFor('all jobs to finish', async () => {
      const open = await repo(SyncJobEntity).countBy([
        { status: 'pending' as any },
        { status: 'active' as any },
        { status: 'delayed' as any },
      ]);
      return open === 0;
    });

  /** Queues a push for one TikTok-only product and returns its sync_jobs row ID. */
  const pushDripBags = async () => {
    const before = await repo(SyncJobEntity).find();
    const product = await listing('TT-DRIP');
    await t.app.get(ListingSyncQueueService).enqueueForProduct(product.productId);
    const seen = new Set(before.map((j) => j.id));
    const jobs = await repo(SyncJobEntity).find();
    const job = jobs.find((j) => !seen.has(j.id) && j.marketplace === 'tiktok');
    if (!job) throw new Error('No TikTok job was queued');
    return job.id;
  };

  beforeAll(async () => {
    t = await startTestApp({ stores: sampleStores(), orders: sampleOrders() });
  });

  afterAll(() => t?.close());

  beforeEach(async () => {
    await quiet();
    t.mock.clearFaults();
    await t.db.synchronize(true);
    await seedSampleData(t.db, t.app.get(EncryptionService));
    for (const account of await repo(MarketplaceAccountEntity).find()) {
      accounts[account.sellerId] = account;
    }
    t.mock.calls.length = 0;
    for (const store of sampleStores()) Object.assign(t.mock.store(store.sellerId), store);
  });

  it('imports orders, reserves stock and pushes the new stock to every store', async () => {
    const variant = await repo(ProductVariantEntity).findOneByOrFail({ variantSku: 'GAYO-250' });
    const before = await repo(InventoryEntity).findOneByOrFail({ variantId: variant.id });

    await t.app.get(OrderSyncQueueService).addSyncJob(accounts[TIKTOK].id);
    await jobDone({ jobType: 'bulk_sync' as any });
    await quiet();

    const orders = await repo(OrderEntity).find({ relations: { items: true } });
    expect(orders.map((o) => o.orderNumber).sort()).toEqual(['TT-1001', 'TT-1002']);

    const after = await repo(InventoryEntity).findOneByOrFail({ variantId: variant.id });
    expect(after.available).toBe(before.available - 2);
    expect(remoteStock(TIKTOK, 'TT-GAYO', 'GAYO-250')).toBe(after.available);
    expect(remoteStock(SHOPEE, 'SP-GAYO', 'GAYO-250')).toBe(after.available);
    expect(remoteStock(LAZADA, 'LZ-GAYO', 'GAYO-250')).toBe(after.available);
  });

  it('does not reserve twice when the same order is synced again', async () => {
    const queue = t.app.get(OrderSyncQueueService);
    const variant = await repo(ProductVariantEntity).findOneByOrFail({ variantSku: 'GAYO-250' });
    const available = async () =>
      (await repo(InventoryEntity).findOneByOrFail({ variantId: variant.id })).available;

    await jobDone({ id: await queue.addSyncJob(accounts[TIKTOK].id, 'TT-1001') });
    const afterFirst = await available();
    await jobDone({ id: await queue.addSyncJob(accounts[TIKTOK].id, 'TT-1001') });

    expect(await available()).toBe(afterFirst);
    expect(await repo(OrderEntity).count()).toBe(1);
  });

  it('marks a listing synced only after the marketplace accepted the update', async () => {
    t.mock.failNext({ times: 1, status: 503, pathPrefix: '/listings/TT-DRIP' });
    const jobId = await pushDripBags();
    await waitFor('the first call to fail', async () => t.mock.callsTo('/listings/TT-DRIP').length === 1);
    expect((await listing('TT-DRIP')).syncStatus).not.toBe('synced');

    await jobDone({ id: jobId });
    expect((await listing('TT-DRIP')).syncStatus).toBe('synced');
    expect(t.mock.callsTo('/listings/TT-DRIP').at(-1)?.status).toBe(200);
  });

  it('retries transient errors with exponential backoff', async () => {
    t.mock.failNext({ times: 3, status: 503, pathPrefix: '/listings/TT-DRIP' });
    const job = await jobDone({ id: await pushDripBags() });

    const calls = t.mock.callsTo('/listings/TT-DRIP');
    expect(calls.map((c) => c.status)).toEqual([503, 503, 503, 200]);
    expect(job.attemptCount).toBe(4);
    // Base delay is 40 ms in tests: 40, 80, 160
    const gaps = calls.slice(1).map((c, i) => c.at - calls[i].at);
    expect(gaps[0]).toBeGreaterThanOrEqual(38);
    expect(gaps[1]).toBeGreaterThanOrEqual(78);
    expect(gaps[2]).toBeGreaterThanOrEqual(158);
  });

  it('moves a job to the dead-letter table after five attempts, then recovers on manual retry', async () => {
    t.mock.failNext({ times: 5, status: 503, pathPrefix: '/listings/TT-DRIP' });
    const jobId = await pushDripBags();
    await jobDone({ id: jobId }, 'dead');

    expect(t.mock.callsTo('/listings/TT-DRIP')).toHaveLength(5);
    expect((await listing('TT-DRIP')).syncStatus).toBe('failed');
    const dead = await repo(FailedJobEntity).findOneByOrFail({ bullJobId: jobId });
    expect(dead).toMatchObject({ status: 'dead', totalAttempts: 5, queueName: LISTING_SYNC_QUEUE });
    expect(dead.finalError).toContain('HTTP 503');
    await waitFor('the alert', () => repo(NotificationEntity).findOneBy({ resourceId: dead.id }));

    const result = await t.app.get(QueueMonitoringService).retryFailedJob(jobId);
    expect(result.requeued).toBe(true);
    await jobDone({ id: jobId });
    expect((await listing('TT-DRIP')).syncStatus).toBe('synced');
    expect((await repo(FailedJobEntity).findOneByOrFail({ id: dead.id })).status).toBe('retried');
  });

  it('gives a manually retried job five new attempts and reuses its dead-letter row', async () => {
    t.mock.failNext({ times: 10, status: 503, pathPrefix: '/listings/TT-DRIP' });
    const jobId = await pushDripBags();
    await jobDone({ id: jobId }, 'dead');

    await t.app.get(QueueMonitoringService).retryFailedJob(jobId);
    await waitFor('ten calls', async () => t.mock.callsTo('/listings/TT-DRIP').length === 10);
    await waitFor('the row to be dead again', () =>
      repo(FailedJobEntity).findOneBy({ bullJobId: jobId, status: 'dead' as any }),
    );
    expect(await repo(FailedJobEntity).countBy({ bullJobId: jobId })).toBe(1);
  });

  it('rebuilds a dead job from PostgreSQL when Redis no longer has it', async () => {
    t.mock.failNext({ times: 5, status: 503, pathPrefix: '/listings/TT-DRIP' });
    const jobId = await pushDripBags();
    await jobDone({ id: jobId }, 'dead');
    await t.app.get<Queue>(getQueueToken(LISTING_SYNC_QUEUE), { strict: false }).remove(jobId);

    expect((await t.app.get(QueueMonitoringService).retryFailedJob(jobId)).requeued).toBe(true);
    await jobDone({ id: jobId });
  });

  it('puts a failed order back on the list when its retry fails too', async () => {
    const failures = repo(OrderSyncFailureEntity);
    const failure = await failures.save({
      marketplaceAccountId: accounts[TIKTOK].id,
      orderNumber: 'TT-0000', // the marketplace does not know it, so the retry gets a 404
      customerName: 'Sample',
      errorMessage: 'first error',
      status: SyncFailureStatus.FAILED,
      retryCount: 0,
    });
    await t.app.get(OrdersService).resyncFailedOrder(failure.id);
    const reopened = await waitFor('the failure to reopen', () =>
      failures.findOneBy({ id: failure.id, status: SyncFailureStatus.FAILED }),
    );
    expect(reopened).toMatchObject({ retryCount: 1, errorMessage: expect.stringContaining('404') });
  });

  it('does not retry an error that cannot succeed', async () => {
    delete t.mock.store(TIKTOK).listings['TT-DRIP'];
    const jobId = await pushDripBags();
    await jobDone({ id: jobId }, 'dead');

    expect(t.mock.callsTo('/listings/TT-DRIP').map((c) => c.status)).toEqual([404]);
    const dead = await repo(FailedJobEntity).findOneByOrFail({ bullJobId: jobId });
    expect(dead.totalAttempts).toBe(1);
  });

  it('delays jobs of a seller that is out of quota without using an attempt', async () => {
    const queue = t.app.get(OrderSyncQueueService);
    const first = await queue.addSyncJob(accounts[LAZADA].id, 'LZ-3001');
    const second = await queue.addSyncJob(accounts[LAZADA].id, 'LZ-3001');
    // Another seller is not held back by Lazada's limit
    const other = await queue.addSyncJob(accounts[SHOPEE].id, 'SP-2001');

    await jobDone({ id: other });
    const jobs = await Promise.all([jobDone({ id: first }), jobDone({ id: second })]);
    expect(jobs.map((j) => j.attemptCount)).toEqual([1, 1]);

    const calls = t.mock.callsTo('/orders', LAZADA);
    expect(calls.map((c) => c.status)).toEqual([200, 200]);
    expect(calls[1].at - calls[0].at).toBeGreaterThanOrEqual(1400);
  });

  it('turns a signed webhook into a saved order and ignores its redelivery', async () => {
    const order: MockOrder = { ...sampleOrders()[2], orderNumber: 'SP-9001' };
    await t.mock.placeOrder(order);
    await jobDone({ orderNumber: 'SP-9001' });
    expect(await repo(OrderEntity).findOneBy({ orderNumber: 'SP-9001' })).not.toBeNull();

    const event = await repo(WebhookEventEntity).findOneByOrFail({ sellerId: SHOPEE });
    const redelivery = await fetch(`${t.apiUrl}/webhooks/shopee`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: event.signatureHeader },
      body: JSON.stringify(event.payload, ['type', 'shop_id', 'message_id', 'timestamp', 'data', 'order_id', 'ordersn']),
    });
    expect((await redelivery.json()).message).toContain('Duplicate');
    expect(await repo(SyncJobEntity).countBy({ orderNumber: 'SP-9001' })).toBe(1);
  });

  it('rejects an unsigned webhook', async () => {
    const response = await fetch(`${t.apiUrl}/webhooks/tiktok`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'order_create', shop_id: TIKTOK, timestamp: Date.now() }),
    });
    expect(response.status).toBe(400);
    expect(await repo(WebhookEventEntity).count()).toBe(0);
  });

  it('connects a store through OAuth and imports its orders', async () => {
    await repo(MarketplaceAccountEntity).delete({ sellerId: SHOPEE });
    const marketplace = t.app.get(MarketplaceService);
    const { url, state } = await marketplace.connect('shopee', 'user');
    const code = /code=([a-f0-9]+)/.exec(await (await fetch(url)).text())?.[1] ?? '';
    const account = await marketplace.handleCallback(code, state);

    const saved = await repo(MarketplaceAccountEntity).findOneByOrFail({ id: account.id });
    expect(saved.accessToken).not.toContain('mock-access');
    await waitFor('the import', () => repo(OrderEntity).findOneBy({ orderNumber: 'SP-2001' }));
  });

  it('pushes stock after a manual adjustment', async () => {
    const variant = await repo(ProductVariantEntity).findOneByOrFail({ variantSku: 'DRIP-10' });
    const stock = await repo(InventoryEntity).findOneByOrFail({ variantId: variant.id });
    await t.app.get(InventoryService).adjustStock(
      { warehouseId: stock.warehouseId, variantId: variant.id, quantityDelta: 7 },
      null,
    );
    await quiet();
    expect(remoteStock(TIKTOK, 'TT-DRIP', 'DRIP-10')).toBe(stock.available + 7);
  });
});
