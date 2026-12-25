import {
  CITIES, CUSTOMERS, MARKETPLACES, ORDER_PREFIX, PRODUCTS, SEEDED_ORDERS,
} from './catalog';
import { DemoStore, type MarketplaceOrder } from './store';
import type { AuditLog, Marketplace, Order } from './types';

const HOUR = 60;
const DAY = 24 * HOUR;
/** The Lazada token ran out this long ago; nothing from Lazada arrives after that. */
const LAZADA_EXPIRED = 40 * HOUR;

const PERMISSIONS: [string, string][] = [
  ['users:read', 'Read user list'],
  ['users:write', 'Create and update users'],
  ['users:delete', 'Delete users'],
  ['roles:read', 'Read roles'],
  ['roles:write', 'Create and assign roles'],
  ['marketplace:read', 'View marketplace accounts'],
  ['marketplace:write', 'Connect/disconnect marketplace accounts'],
  ['products:read', 'Read products'],
  ['products:write', 'Create and update products'],
  ['inventory:read', 'Read inventory'],
  ['inventory:write', 'Adjust inventory'],
  ['orders:read', 'Read orders'],
  ['orders:write', 'Update and resync orders'],
  ['sync:read', 'View sync jobs'],
  ['sync:write', 'Retry/cancel sync jobs'],
];

/** A made-up marketplace order. The same `n` always gives the same order. */
export function sampleOrder(
  store: DemoStore,
  n: number,
  marketplace: Marketplace,
  orderNumber: string,
  placedAt: string,
  status: Order['orderStatus'],
): MarketplaceOrder {
  // Hand grinders (the last variant) are not on sale.
  const sellable = store.data.variants.slice(0, -1);
  const pick = (k: number) => sellable[k % sellable.length].id;
  const lines = [{ variantId: pick(n * 5), quantity: 1 + (n % 3) }];
  if (n % 3 === 0) lines.push({ variantId: pick(n * 5 + 3), quantity: 1 });
  const unpaid = status === 'pending' && n % 2 === 0;
  return {
    accountId: store.accountOn(marketplace).id,
    orderNumber,
    customerName: CUSTOMERS[(n * 7) % CUSTOMERS.length],
    customerPhone: `0800-0000-${String((n * 37) % 10000).padStart(4, '0')}`,
    customerAddress: `Jl. Contoh No. ${1 + (n % 40)}, ${CITIES[n % CITIES.length]} (sample address)`,
    status,
    paymentStatus: status === 'cancelled' ? 'refunded' : unpaid ? 'pending' : 'paid',
    placedAt,
    lines,
  };
}

/** Builds the starting data. Only the dates depend on `now`. */
export function seedStore(now: Date): DemoStore {
  const store = new DemoStore();
  const { data } = store;
  const ago = (minutes: number, seconds = 0) =>
    new Date(now.getTime() - minutes * 60_000 + seconds * 1000).toISOString();
  const start = ago(60 * DAY);

  // ── People ────────────────────────────────────────────────────────────────
  for (const [key, description] of PERMISSIONS) {
    data.permissions.push({ id: store.nextId('permission'), key, description });
  }
  const addRole = (name: string, description: string, allows: (key: string) => boolean) => {
    const permissionIds = data.permissions.filter((p) => allows(p.key)).map((p) => p.id);
    const role = { id: store.nextId('role'), name, description, createdAt: start, permissionIds };
    data.roles.push(role);
    return role;
  };
  const admin = addRole('admin', 'Full system access', () => true);
  const operator = addRole(
    'operator',
    'Operational access to orders, inventory, and marketplace',
    (key) => !/^(users|roles):/.test(key),
  );
  const viewer = addRole('viewer', 'Read-only access', (key) => key.endsWith(':read'));

  const people = [
    { name: 'Demo Admin', email: 'demo@omnisync.example', role: admin, seen: 12 },
    { name: 'Rani Kusuma', email: 'rani@omnisync.example', role: operator, seen: 3 * HOUR },
    { name: 'Bayu Pratama', email: 'bayu@omnisync.example', role: operator, seen: 26 * HOUR },
    { name: 'Sinta Maharani', email: 'sinta@omnisync.example', role: viewer, seen: 6 * DAY },
  ];
  people.forEach(({ name, email, role, seen }, i) => {
    data.users.push({
      id: store.nextId('user'), name, email, roleId: role.id, isActive: i !== 3,
      lastLoginAt: ago(seen), createdAt: ago((58 - i * 9) * DAY), updatedAt: ago(seen),
    });
  });
  const [demoUser, rani, bayu] = data.users;

  // ── Stores, warehouses, catalog ───────────────────────────────────────────
  const names = { tiktok: 'TikTok', shopee: 'Shopee', lazada: 'Lazada' };
  MARKETPLACES.forEach((marketplace, i) => {
    const expired = marketplace === 'lazada';
    data.accounts.push({
      id: store.nextId('account'), marketplace, sellerId: `demo-${marketplace}-01`,
      sellerName: `Kopi Senja (${names[marketplace]})`,
      tokenExpiredAt: expired ? ago(LAZADA_EXPIRED) : ago(-(6 + i * 14) * DAY),
      status: expired ? 'expired' : 'active', createdBy: demoUser.id,
      createdAt: ago((50 - i) * DAY), updatedAt: ago(expired ? LAZADA_EXPIRED : 5 * DAY),
      deletedAt: null,
    });
  });

  const [jakarta, surabaya] = [
    ['WH-JKT-01', 'Jakarta Main Warehouse', 'Jl. Contoh No. 1, Jakarta Timur (sample address)'],
    ['WH-SBY-01', 'Surabaya Warehouse', 'Jl. Contoh No. 8, Surabaya (sample address)'],
  ].map(([code, name, address], i) => {
    const at = ago((55 - i) * DAY);
    const row = { id: store.nextId('warehouse'), code, name, address, isActive: true, createdAt: at, updatedAt: at };
    data.warehouses.push(row);
    return row;
  });

  PRODUCTS.forEach((product, i) => {
    const productId = store.nextId('product');
    const at = ago((48 - i) * DAY);
    const isOnSale = product.listedOn.length > 0;
    data.products.push({
      id: productId, sku: product.sku, name: product.name, description: product.description,
      category: product.category, brand: product.brand, status: isOnSale ? 'active' : 'draft',
      createdAt: at, updatedAt: at, deletedAt: null,
    });
    product.variants.forEach(({ name, sku, price, weight }) => {
      const variantId = store.nextId('variant');
      const n = data.variants.push({
        id: variantId, productId, variantName: name, variantSku: sku, price: price.toFixed(2),
        currency: 'IDR', weight, createdAt: at,
      });
      if (!isOnSale) return;
      const receipt = { variantId, type: 'receipt', userId: rani.id, description: 'Opening stock' };
      // Kettles run low and 1 kg Lampung is sold out in Surabaya, to show the stock alerts.
      const inJakarta = sku === 'KETTLE-600' ? 11 : 40 + ((n * 13) % 50);
      const inSurabaya = sku === 'LAMP-1000' ? 0 : 8 + ((n * 7) % 25);
      store.moveStock(ago(30 * DAY - n), { ...receipt, warehouseId: jakarta.id, quantityDelta: inJakarta });
      store.moveStock(ago(29 * DAY - n), { ...receipt, warehouseId: surabaya.id, quantityDelta: inSurabaya });
    });
    for (const marketplace of product.listedOn) {
      const listing = `${ORDER_PREFIX[marketplace]}-${product.sku.slice(3)}`;
      data.mappings.push({
        id: store.nextId('mapping'), marketplaceAccountId: store.accountOn(marketplace).id,
        productId, marketplaceProductId: listing, marketplaceVariantId: null, syncStatus: 'synced',
        lastSyncedAt: ago(marketplace === 'lazada' ? LAZADA_EXPIRED + 90 + i : 5 * HOUR + i * 7),
        createdAt: ago((40 - i) * DAY),
      });
    }
  });

  // ── Orders, each with the webhook and the sync job that brought it in ─────
  const lastNumber = { tiktok: 1000, shopee: 1000, lazada: 1000 };
  const nextNumber = (m: Marketplace) => `${ORDER_PREFIX[m]}-${++lastNumber[m]}`;

  const addWebhook = (marketplace: Marketplace, orderNumber: string, minutes: number, error?: string) => {
    const account = store.accountOn(marketplace);
    const [rawEventType, eventType] = {
      tiktok: ['order_create', 'order_created'],
      shopee: ['ORDER_CREATE', 'order_created'],
      lazada: ['ORDER_STATUS_UPDATE', 'order_updated'],
    }[marketplace];
    const id = store.nextId('event');
    const n = data.events.length + 1;
    const receivedAt = ago(minutes);
    data.events.push({
      id, marketplace, sellerId: account.sellerId, eventType, rawEventType,
      payload: { type: rawEventType, order_number: orderNumber }, signatureHeader: 'sample-signature',
      idempotencyKey: `${marketplace}:${rawEventType}:evt-${5000 + n}`, receivedAt,
      status: error ? 'failed' : 'processed', errorMessage: error ?? null,
      createdAt: receivedAt, updatedAt: ago(minutes, 1),
    });
    data.deliveries.push({
      id: store.nextId('delivery'), webhookEventId: id,
      action: error ? 'PROCESSING_ERROR' : 'ENQUEUED_ORDER_SYNC', status: error ? 'failed' : 'success',
      detail: error ?? `Order sync enqueued for Account ${account.id} | Order ${orderNumber}`,
      processingTimeMs: 14 + ((n * 11) % 40), createdAt: ago(minutes, 1),
    });
    return data.events[n - 1];
  };

  const duration = (n: number) => 180 + ((n * 137) % 900);

  // Oldest first, so stock is used up in the order it was sold.
  for (let i = SEEDED_ORDERS - 1; i >= 0; i--) {
    const placed = 25 + i * i * 11;
    let marketplace = MARKETPLACES[i % 3];
    if (marketplace === 'lazada' && placed <= LAZADA_EXPIRED + HOUR) {
      marketplace = i % 2 ? 'shopee' : 'tiktok';
    }
    const status =
      i % 10 === 7 ? 'cancelled' : placed < 30 * HOUR ? 'pending' : placed < 4 * DAY ? 'shipped' : 'delivered';
    const orderNumber = nextNumber(marketplace);
    addWebhook(marketplace, orderNumber, placed - 1);
    const attempts = i % 9 === 4 ? 2 : 1;
    store.addJob(ago(placed - 1), {
      marketplaceAccountId: store.accountOn(marketplace).id, orderNumber, jobType: 'order_sync',
      status: 'completed', attemptCount: attempts, processingTimeMs: duration(i),
      completedAt: ago(placed - 1, attempts * 2), updatedAt: ago(placed - 1, attempts * 2),
    });
    store.importOrder(
      sampleOrder(store, i, marketplace, orderNumber, ago(placed), status),
      ago(placed - 1, attempts * 2),
    );
  }

  // ── Scheduled-looking bulk and listing jobs ───────────────────────────────
  for (let i = 0; i < 6; i++) {
    const marketplace = i % 2 ? 'shopee' : 'tiktok';
    const minutes = 4 * HOUR + i * 11 * HOUR;
    store.addJob(ago(minutes), {
      marketplaceAccountId: store.accountOn(marketplace).id,
      jobType: i < 3 ? 'listing_sync' : 'bulk_sync', status: 'completed', attemptCount: 1,
      processingTimeMs: 400 + duration(i), completedAt: ago(minutes, 1), updatedAt: ago(minutes, 1),
    });
  }

  // ── What went wrong ───────────────────────────────────────────────────────
  const holdBack = (marketplace: Marketplace, minutes: number) => {
    const orderNumber = nextNumber(marketplace);
    const order = sampleOrder(store, 40 + store.notImported.size, marketplace, orderNumber, ago(minutes), 'pending');
    store.notImported.set(orderNumber, order);
    return order;
  };

  // The marketplace did not hand over the order: the job retries, then goes to the dead letters.
  const failFetch = (marketplace: Marketplace, minutes: number, attempts: number, reason: string) => {
    const { orderNumber, accountId } = holdBack(marketplace, minutes + 1);
    addWebhook(marketplace, orderNumber, minutes);
    const job = store.addJob(ago(minutes), {
      marketplaceAccountId: accountId, orderNumber, jobType: 'order_sync',
    });
    // 2 + 4 + 8 + 16 seconds of backoff before the fifth attempt.
    const diedAt = ago(minutes, attempts > 1 ? 32 : 1);
    store.bury(job, `Fetching order ${orderNumber} failed: ${reason}`, attempts, diedAt);
  };
  failFetch('lazada', LAZADA_EXPIRED, 1, 'HTTP 401 Invalid access token');
  failFetch('shopee', 6 * HOUR, 5, 'HTTP 503 Service unavailable');
  failFetch('shopee', 6 * HOUR - 3, 5, 'HTTP 503 Service unavailable');
  failFetch('tiktok', 95, 5, 'HTTP 429 Rate limit exceeded');

  // The order arrived in a bulk sync but could not be saved: it is listed in the retry manager.
  const failSave = (marketplace: Marketplace, minutes: number, errorMessage: string) => {
    const { orderNumber, accountId, customerName } = holdBack(marketplace, minutes + 20);
    data.failures.push({
      id: store.nextId('failure'), marketplaceAccountId: accountId, orderNumber, customerName,
      errorMessage, status: 'failed', retryCount: 0, createdAt: ago(minutes), updatedAt: ago(minutes),
    });
  };
  failSave('tiktok', 2 * HOUR, 'deadlock detected');
  failSave('shopee', 2 * HOUR - 1, 'Connection terminated unexpectedly');
  failSave('shopee', 2 * HOUR - 1, 'Connection terminated unexpectedly');

  const kettle = data.products.find((p) => p.sku === 'KS-KETTLE')!;
  const kettleListing = data.mappings.find((m) => m.productId === kettle.id)!;
  const kettleJob = store.addJob(ago(6 * HOUR - 8), {
    marketplaceAccountId: kettleListing.marketplaceAccountId, jobType: 'listing_sync',
  });
  store.bury(
    kettleJob,
    `Updating listing ${kettleListing.marketplaceProductId} failed: HTTP 503 Service unavailable`,
    5, ago(6 * HOUR - 8, 32), { mappingId: kettleListing.id },
  );
  kettleListing.syncStatus = 'failed';

  // One that an operator already retried with success.
  const recovered = data.jobs.find((j) => j.status === 'completed' && j.createdAt < ago(3 * DAY))!;
  const { attemptCount, updatedAt } = recovered;
  const retried = store.bury(
    recovered, `Fetching order ${recovered.orderNumber} failed: HTTP 429 Rate limit exceeded`, 5,
    recovered.createdAt,
  );
  Object.assign(recovered, { status: 'completed', errorMessage: null, attemptCount, updatedAt });
  Object.assign(retried, { status: 'retried', retriedAt: updatedAt, updatedAt });

  // Orders from a store that is not active are acknowledged but not synced.
  const ignored = addWebhook('lazada', 'LZ-1099', LAZADA_EXPIRED - 9 * HOUR);
  ignored.status = 'ignored';
  Object.assign(data.deliveries[data.deliveries.length - 1], {
    action: 'IGNORED_INACTIVE_ACCOUNT',
    detail: 'Account status is "expired" — only active accounts may receive order events',
  });

  const queueDown = 'The job queue is unavailable; nothing was synced';
  const failedEvent = addWebhook('tiktok', `${ORDER_PREFIX.tiktok}-1004`, 5 * DAY, queueDown);
  data.notifications.push({
    id: store.nextId('notification'), userId: null, type: 'webhook_failure', severity: 'error',
    title: 'Webhook Processing Failed — tiktok',
    message: `Event type "order_created" from tiktok failed to process. Error: ${queueDown}`,
    isRead: false, resourceType: 'webhook_event', resourceId: failedEvent.id,
    metadata: { marketplace: 'tiktok', eventType: 'order_created', error: queueDown },
    readAt: null, dismissedAt: null, createdAt: ago(5 * DAY), updatedAt: ago(5 * DAY),
  });
  for (const n of data.notifications) {
    if (n.createdAt < ago(2 * DAY)) Object.assign(n, { isRead: true, readAt: ago(DAY) });
  }

  // ── Manual stock work ─────────────────────────────────────────────────────
  const drip = data.variants.find((v) => v.variantSku === 'DRIP-10')!.id;
  const gayo = data.variants.find((v) => v.variantSku === 'GAYO-250')!.id;
  store.moveStock(ago(28 * HOUR), { warehouseId: jakarta.id, variantId: gayo, type: 'adjustment', quantityDelta: -2, description: 'Damaged packaging', userId: bayu.id });
  store.moveStock(ago(7 * HOUR), { warehouseId: jakarta.id, variantId: drip, type: 'transfer_out', quantityDelta: -10, description: 'Restock Surabaya', userId: rani.id });
  store.moveStock(ago(7 * HOUR), { warehouseId: surabaya.id, variantId: drip, type: 'transfer_in', quantityDelta: 10, description: 'Restock Surabaya', userId: rani.id });

  // ── Audit trail ───────────────────────────────────────────────────────────
  const trail: [number, string, typeof demoUser | null, AuditLog['status']?, string?][] = [
    [50 * DAY, 'marketplace.connect', demoUser],
    [49 * DAY, 'marketplace.connect', demoUser],
    [48 * DAY, 'marketplace.connect', demoUser],
    [40 * DAY, 'user.create', demoUser],
    [6 * DAY, 'user.login', data.users[3]],
    [3 * DAY - 30, 'order.resync', rani],
    [26 * HOUR + 1, 'user.login', null, 'failure', 'Invalid credentials'],
    [26 * HOUR, 'user.login', bayu],
    [17 * HOUR, 'user.logout', bayu],
    [3 * HOUR, 'user.login', rani],
    [2 * HOUR, 'order.sync_all', rani],
    [12, 'user.login', demoUser],
  ];
  for (const [minutes, action, actor, status = 'success', errorMessage = null] of trail) {
    data.audits.push({
      id: store.nextId('audit'), actorId: actor?.id ?? null, actorEmail: actor?.email ?? null, action,
      resourceType: null, resourceId: null, metadata: null, ipAddress: '203.0.113.10',
      userAgent: 'Mozilla/5.0 (sample)', status, errorMessage, createdAt: ago(minutes),
    });
  }

  store.finishSeeding();
  return store;
}
