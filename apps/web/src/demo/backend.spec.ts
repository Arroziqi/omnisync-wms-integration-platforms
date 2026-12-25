import { DemoBackend } from './backend';
import { PRODUCTS, SEEDED_ORDERS } from './catalog';
import { demoOrderIds, demoProductIds } from './static-ids';

let clock: Date;
let api: DemoBackend;

const wait = (ms: number) => (clock = new Date(clock.getTime() + ms));
const call = (method: string, path: string, body?: Record<string, unknown>, status = 200) => {
  const res = api.handle(method, path, body);
  expect({ path, status: res.status }).toEqual({ path, status });
  return res.body as any;
};
const get = (path: string) => call('GET', path);

beforeEach(() => {
  clock = new Date('2026-03-10T15:00:00');
  api = new DemoBackend(() => new Date(clock));
});

describe('reads', () => {
  const meta = { total: expect.any(Number), page: 1, limit: expect.any(Number), totalPages: expect.any(Number) };
  const page = (row: object) => ({
    data: expect.arrayContaining([expect.objectContaining(row)]),
    meta,
  });
  const text = expect.any(String);
  const count = expect.any(Number);

  it.each<[string, unknown]>([
    ['/auth/me', expect.objectContaining({ name: text, email: text, role: expect.objectContaining({ name: 'admin' }), permissions: expect.arrayContaining(['orders:write']) })],
    ['/monitoring/dashboard', {
      orders: { totalToday: count, totalAll: count },
      syncJobs: { pending: count, active: count, completed: count, failed: count, dead: count },
      webhooks: { totalToday: count, processed: count, failed: count },
      marketplace: { activeAccounts: 2, totalAccounts: 3, expiredAccounts: 1 },
      failedOrders: { total: count, pending: count },
    }],
    ['/monitoring/sync-stats', {
      summary: { totalJobs: count, completedJobs: count, failedJobs: count, deadJobs: count, successRate: expect.stringMatching(/^\d+\.\d%$/) },
      last24h: { completed: count, failed: count, avgProcessingMs: count },
      byMarketplace: expect.arrayContaining([{ marketplace: 'shopee', total: count, completed: count, failed: count, successRate: text }]),
      recentJobs: expect.arrayContaining([expect.objectContaining({ jobType: text, status: text, attemptCount: count })]),
    }],
    ['/monitoring/webhook-stats', {
      byStatus: { received: count, processing: count, processed: count, failed: count, ignored: count },
      last1h: { received: count, failed: count, ignored: count },
      recentDeliveryLogs: expect.arrayContaining([expect.objectContaining({ action: text, detail: text, processingTimeMs: count })]),
      recentEvents: expect.arrayContaining([expect.objectContaining({ sellerId: text, eventType: text, idempotencyKey: text })]),
    }],
    ['/queue/stats', {
      redisAvailable: true,
      queue: { waiting: count, active: count, delayed: count, completed: count, failed: count, paused: count },
      db: { totalSyncJobs: count, completedJobs: count, failedJobs: count, deadJobs: count },
    }],
    ['/queue/failed-jobs?page=1&limit=10', page({ bullJobId: text, finalError: text, totalAttempts: count, status: 'dead' })],
    ['/orders?page=1&limit=10', page({ orderNumber: text, totalAmount: expect.stringMatching(/^\d+\.00$/), marketplaceAccount: expect.objectContaining({ sellerName: text }), items: expect.any(Array) })],
    ['/orders/failed?page=1&limit=10', page({ errorMessage: text, retryCount: count, marketplaceAccount: expect.objectContaining({ marketplace: text }) })],
    ['/products', { data: expect.arrayContaining([expect.objectContaining({ sku: text, variants: expect.any(Array), mappings: expect.any(Array) })]), total: PRODUCTS.length, page: 1, limit: 50 }],
    ['/inventory?page=1&limit=10', page({ quantity: count, reserved: count, available: count, warehouse: expect.objectContaining({ code: text }), variant: expect.objectContaining({ product: expect.objectContaining({ name: text }) }) })],
    ['/inventory/movements?limit=15', page({ type: text, quantityDelta: count, warehouse: expect.objectContaining({ code: text }), variant: expect.objectContaining({ variantSku: text }) })],
    ['/inventory/warehouses', expect.arrayContaining([expect.objectContaining({ code: 'WH-JKT-01', totalVariants: count, totalPhysicalStock: count })])],
    ['/marketplace-accounts', expect.arrayContaining([expect.objectContaining({ marketplace: 'lazada', status: 'expired', tokenExpiredAt: text })])],
    ['/notifications?page=1&limit=20', page({ type: 'dlq_alert', severity: 'critical', title: text, isRead: false })],
    ['/notifications/unread-count', { count }],
    ['/audit-logs?page=1&limit=20', page({ action: text, actorEmail: text, status: 'success' })],
    ['/audit-logs/actions', { actions: expect.arrayContaining(['user.login']) }],
    ['/users', expect.arrayContaining([expect.objectContaining({ email: text, role: expect.objectContaining({ name: 'viewer' }) })])],
    ['/roles', expect.arrayContaining([{ id: text, name: 'operator', description: text, createdAt: text }])],
    ['/roles/permissions', expect.arrayContaining([{ id: text, key: 'orders:read', description: text }])],
  ])('GET %s has the shape of the API response', (path, shape) => {
    expect(get(path)).toEqual(shape);
  });

  it('serves the detail routes', () => {
    const order = get(`/orders/${get('/orders').data[0].id}`);
    expect(order.items[0].variant.product.brand).toEqual(text);
    const product = get(`/products/${demoProductIds()[0]}`);
    expect(product.mappings[0].marketplaceAccount.sellerName).toEqual(text);
    expect(get(`/roles/${get('/roles')[0].id}/permissions`).permissionIds).toHaveLength(15);
    expect(call('GET', '/orders/nope', undefined, 404).message).toBe('Order with ID "nope" not found');
  });

  it('filters and searches', () => {
    const shipped = get('/orders?status=shipped&limit=100').data;
    expect(new Set(shipped.map((o: any) => o.orderStatus))).toEqual(new Set(['shipped']));
    expect(get('/products?search=gayo').total).toBe(1);
    expect(get('/audit-logs?status=failure').meta.total).toBe(1);
  });
});

describe('seed data', () => {
  it('is the same every time and matches the pages of the static export', () => {
    const ids = (path: string) => get(path).data.map((r: any) => r.id).sort();
    expect(ids('/orders?limit=100')).toEqual(demoOrderIds());
    expect(ids('/products')).toEqual(demoProductIds());
    const first = get('/orders?limit=100');
    api = new DemoBackend(() => new Date(clock));
    expect(get('/orders?limit=100')).toEqual(first);
  });

  it('adds up', () => {
    const orders = get('/orders?limit=100').data;
    const overview = get('/monitoring/dashboard');
    expect(overview.orders.totalAll).toBe(SEEDED_ORDERS);
    expect(overview.failedOrders).toEqual({ total: 3, pending: 3 });
    expect(get('/orders/failed').meta.total).toBe(3);
    expect(overview.syncJobs.dead).toBe(get('/queue/failed-jobs?status=dead').meta.total);
    expect(overview.syncJobs.dead).toBe(get('/queue/stats').db.deadJobs);

    for (const order of orders) {
      const items = order.items.reduce((sum: number, i: any) => sum + Number(i.subtotal), 0);
      expect(Number(order.totalAmount)).toBe(items + 15000);
      expect(order.marketplaceCreatedAt <= order.createdAt).toBe(true);
    }

    const stock = get('/inventory?limit=100').data;
    const units = (key: string) => stock.reduce((sum: number, i: any) => sum + i[key], 0);
    const pendingUnits = orders
      .filter((o: any) => o.orderStatus === 'pending')
      .flatMap((o: any) => o.items)
      .reduce((sum: number, i: any) => sum + i.quantity, 0);
    expect(units('reserved')).toBe(pendingUnits);
    expect(units('available')).toBe(units('quantity') - pendingUnits);
    expect(stock.every((i: any) => i.available >= 0)).toBe(true);
    expect(stock.some((i: any) => i.available > 0 && i.available <= 5)).toBe(true);
    const deltas = get('/inventory/movements?limit=1000').data;
    expect(deltas.reduce((sum: number, m: any) => sum + m.quantityDelta, 0)).toBe(units('quantity'));
  });

  it('shows no date in the future', () => {
    const now = clock.toISOString();
    for (const path of ['/orders?limit=100', '/queue/failed-jobs', '/notifications', '/audit-logs', '/inventory/movements?limit=500']) {
      expect(get(path).data.every((r: any) => r.createdAt <= now)).toBe(true);
    }
  });
});

describe('dead letters', () => {
  it('retrying one imports its order and clears it everywhere', () => {
    const before = get('/monitoring/dashboard');
    const dead = get('/queue/failed-jobs').data.find((d: any) => d.finalError.includes('429') && d.status === 'dead');
    expect(dead.totalAttempts).toBe(5);

    expect(call('POST', `/queue/retry/${dead.bullJobId}`)).toEqual({
      requeued: true,
      message: `Job ${dead.bullJobId} has been re-enqueued for processing`,
    });
    expect(get('/queue/stats').queue.waiting).toBe(1);
    expect(get(`/orders?search=${dead.orderNumber}`).meta.total).toBe(0);

    wait(1000);
    const [order] = get(`/orders?search=${dead.orderNumber}`).data;
    expect(order.orderNumber).toBe(dead.orderNumber);
    expect(demoOrderIds()).not.toContain(order.id);
    expect(get('/queue/failed-jobs').data.find((d: any) => d.id === dead.id).status).toBe('retried');
    const after = get('/monitoring/dashboard');
    expect(after.orders.totalAll).toBe(before.orders.totalAll + 1);
    expect(after.syncJobs.dead).toBe(before.syncJobs.dead - 1);
    expect(call('POST', `/queue/retry/${dead.bullJobId}`)).toMatchObject({ requeued: false });
  });

  it('retrying against an expired store dies again until its token is rotated', () => {
    const lazada = () => get('/queue/failed-jobs?marketplace=lazada').data[0];
    const { bullJobId, marketplaceAccountId, orderNumber } = lazada();
    const unread = get('/notifications/unread-count').count;

    call('POST', `/queue/retry/${bullJobId}`);
    wait(1000);
    expect(lazada()).toMatchObject({ status: 'dead', totalAttempts: 1, finalError: 'Store "Kopi Senja (Lazada)" is expired; reconnect it first' });
    expect(get('/notifications/unread-count').count).toBe(unread + 1);

    expect(call('POST', `/marketplace-accounts/${marketplaceAccountId}/refresh-token`).status).toBe('active');
    call('POST', `/queue/retry/${bullJobId}`);
    wait(1000);
    expect(get(`/orders?search=${orderNumber}`).meta.total).toBe(1);
  });

  it('can be discarded, and a retried listing job marks the listing synced', () => {
    const jobs = get('/queue/failed-jobs').data;
    const listing = jobs.find((d: any) => d.queueName === 'listing-sync');
    call('POST', `/queue/retry/${listing.bullJobId}`);
    wait(1000);
    const [kettle] = get('/products?search=KETTLE').data;
    expect(kettle.mappings[0].syncStatus).toBe('synced');

    const other = jobs.find((d: any) => d.status === 'dead' && d.id !== listing.id);
    expect(call('DELETE', `/queue/failed-jobs/${other.id}`).discarded).toBe(true);
    expect(get('/queue/failed-jobs?status=discarded').data[0].id).toBe(other.id);
  });
});

describe('orders', () => {
  it('retries orders that could not be saved, one by one and all together', () => {
    const [failure] = get('/orders/failed').data;
    call('POST', `/orders/failed/${failure.id}/resync`);
    expect(get(`/orders/failed?search=${failure.orderNumber}`).data[0]).toMatchObject({ status: 'retrying', retryCount: 1 });
    wait(1000);
    expect(get('/orders/failed').meta.total).toBe(2);
    expect(get(`/orders?search=${failure.orderNumber}`).meta.total).toBe(1);

    expect(call('POST', '/orders/failed/bulk-resync').message).toBe('Successfully enqueued resync for 2 failed orders.');
    wait(1000);
    expect(get('/orders/failed').meta.total).toBe(0);
    expect(call('POST', '/orders/failed/bulk-resync').message).toBe('No failed order syncs to retry.');
  });

  it('sync-all brings in new orders and the ones that failed before, but only from active stores', () => {
    expect(call('POST', '/orders/sync-all').message).toContain('2 channels');
    wait(1000);
    // One new order from each of two stores, three undelivered ones and three unsaved ones.
    expect(get('/orders').meta.total).toBe(SEEDED_ORDERS + 8);
    expect(get('/orders/failed').meta.total).toBe(0);
    expect(get('/orders?search=LZ&limit=100').data.every((o: any) => demoOrderIds().includes(o.id))).toBe(true);
    expect(get('/audit-logs').data[0].action).toBe('order.sync_all');
  });

  it('resyncs a single order', () => {
    const id = demoOrderIds()[35];
    const jobs = get('/queue/stats').db.completedJobs;
    call('POST', `/orders/${id}/resync`);
    wait(1000);
    expect(get('/queue/stats').db.completedJobs).toBe(jobs + 1);
    expect(get(`/orders/${id}`).updatedAt > get(`/orders/${id}`).createdAt).toBe(true);
  });
});

describe('inventory', () => {
  const find = (sku: string, code: string) =>
    get(`/inventory?limit=100&search=${sku}`).data.find((i: any) => i.warehouse.code === code);

  it('an adjustment shows up in stock, movements and warehouse totals', () => {
    const before = find('DRIP-10', 'WH-JKT-01');
    const total = () => get('/inventory/warehouses').find((w: any) => w.code === 'WH-JKT-01').totalPhysicalStock;
    const units = total();
    call('POST', '/inventory/adjust', { warehouseId: before.warehouseId, variantId: before.variantId, quantityDelta: 7, type: 'receipt' });
    expect(find('DRIP-10', 'WH-JKT-01')).toMatchObject({ quantity: before.quantity + 7, available: before.available + 7 });
    expect(total()).toBe(units + 7);
    expect(get('/inventory/movements?limit=15').data[0]).toMatchObject({ quantityDelta: 7, type: 'receipt', user: { name: 'Demo Admin' } });
  });

  it('moves stock between warehouses and refuses what is not there', () => {
    const jakarta = find('GAYO-250', 'WH-JKT-01');
    const surabaya = find('GAYO-250', 'WH-SBY-01');
    const move = { fromWarehouseId: jakarta.warehouseId, toWarehouseId: surabaya.warehouseId, variantId: jakarta.variantId };
    expect(call('POST', '/inventory/transfer', { ...move, quantity: 3 }).message).toBe('Successfully transferred 3 items of variant "GAYO-250".');
    expect(find('GAYO-250', 'WH-SBY-01').quantity).toBe(surabaya.quantity + 3);
    expect(call('POST', '/inventory/transfer', { ...move, quantity: 9999 }, 400).message).toContain('Insufficient stock');
    const tooMuch = { ...move, warehouseId: jakarta.warehouseId, quantityDelta: -9999 };
    expect(call('POST', '/inventory/adjust', tooMuch, 400).message).toContain('below zero');
  });

  it('creates and edits warehouses', () => {
    const created = call('POST', '/inventory/warehouses', { code: 'WH-BDG-01', name: 'Bandung' }, 201);
    expect(call('PATCH', `/inventory/warehouses/${created.id}`, { isActive: false }).isActive).toBe(false);
    expect(get('/inventory/warehouses')[0]).toMatchObject({ code: 'WH-BDG-01', totalPhysicalStock: 0 });
    call('POST', '/inventory/warehouses', { code: 'WH-BDG-01', name: 'Again' }, 400);
  });
});

describe('products', () => {
  it('creates a product with variants, links it and syncs it', () => {
    const body = { sku: 'KS-NEW', name: 'New blend', status: 'active', variants: [{ variantName: '250 g', variantSku: 'NEW-250', price: 80000, currency: 'IDR' }] };
    const { id } = call('POST', '/products', body, 201);
    call('POST', '/products', body, 400);
    expect(get('/products').data[0]).toMatchObject({ id, variants: [{ price: '80000.00', currency: 'IDR' }] });
    call('POST', `/products/${id}/variants`, { variantName: '1 kg', variantSku: 'NEW-1000', price: 300000, currency: 'IDR' }, 201);

    const shopee = get('/marketplace-accounts').find((a: any) => a.marketplace === 'shopee');
    const mapping = call('POST', '/products/mapping', { productId: id, marketplaceAccountId: shopee.id, marketplaceProductId: 'SP-NEW' });
    expect(mapping.syncStatus).toBe('pending');
    wait(1000);
    const detail = get(`/products/${id}`);
    expect(detail.variants).toHaveLength(2);
    expect(detail.mappings[0]).toMatchObject({ syncStatus: 'synced', lastSyncedAt: expect.any(String) });
  });

  it('a sync only marks listings of reachable stores as synced', () => {
    const id = demoProductIds()[0];
    call('POST', `/products/${id}/sync`);
    wait(1000);
    const status = Object.fromEntries(get(`/products/${id}`).mappings.map((m: any) => [m.marketplaceAccount.marketplace, m.syncStatus]));
    expect(status).toEqual({ tiktok: 'synced', shopee: 'synced', lazada: 'failed' });
  });
});

describe('everything else the dashboard can change', () => {
  it('stores: health, expirations, disconnect, and a clear refusal to connect', () => {
    expect(call('POST', '/marketplace-accounts/health-check')).toEqual({ checkedCount: 3, unhealthyCount: 1 });
    expect(call('POST', '/marketplace-accounts/check-expirations')).toEqual({ updatedCount: 0 });
    const [account] = get('/marketplace-accounts');
    expect(get(`/marketplace-accounts/${account.id}/health`)).toEqual({ active: expect.any(Boolean) });
    expect(api.handle('DELETE', `/marketplace-accounts/${account.id}`)).toEqual({ status: 204, body: undefined });
    expect(get('/marketplace-accounts')).toHaveLength(2);
    expect(call('POST', '/marketplace-accounts/connect', { marketplace: 'tiktok' }, 400).message).toContain('OAuth');
  });

  it('notifications: read, read all, dismiss', () => {
    const unread = () => get('/notifications/unread-count').count;
    const start = unread();
    const [first, second] = get('/notifications?isRead=false').data;
    expect(call('PATCH', `/notifications/${first.id}/read`).isRead).toBe(true);
    expect(unread()).toBe(start - 1);
    expect(call('DELETE', `/notifications/${second.id}`)).toEqual({ dismissed: true });
    expect(call('PATCH', '/notifications/read-all')).toEqual({ updated: start - 2 });
    expect(unread()).toBe(0);
  });

  it('users and roles', () => {
    const user = { name: 'New Person', email: 'new@omnisync.example', password: 'not-kept' };
    const created = call('POST', '/users', user, 201);
    expect(JSON.stringify(created)).not.toContain('not-kept');
    call('POST', '/users', user, 409);
    const viewer = get('/roles').find((r: any) => r.name === 'viewer');
    expect(call('PATCH', `/users/${created.id}`, { roleId: viewer.id }).role.name).toBe('viewer');
    call('DELETE', `/users/${created.id}`, undefined, 204);
    expect(get('/users')).toHaveLength(4);

    const role = call('POST', '/roles', { name: 'Packer', description: '' }, 201);
    const [permission] = get('/roles/permissions');
    call('POST', `/roles/${role.id}/permissions`, { permissionIds: [permission.id] });
    expect(get(`/roles/${role.id}/permissions`)).toEqual({ permissionIds: [permission.id] });
  });
});
