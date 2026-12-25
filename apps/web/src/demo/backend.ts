import { ORDER_PREFIX } from './catalog';
import { sampleOrder, seedStore } from './seed';
import type { DemoStore } from './store';
import type { Account, Mapping, Order, OrderFailure, Product, Role, SyncJob, User, Variant } from './types';

/** How long a queued job waits before the pretend worker finishes it. */
const JOB_DURATION_MS = 900;
const DAY_MS = 24 * 3_600_000;

type Body = Record<string, any>;
interface Request { params: string[]; query: URLSearchParams; body: Body }
interface Result { status: number; body?: unknown }
type Handler = (req: Request) => unknown;

class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}
const badRequest = (message: string) => new ApiError(400, message);
const notFound = (message: string) => new ApiError(404, message);

const newestFirst = <T extends { createdAt: string }>(rows: T[]) =>
  [...rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

const contains = (term: string, ...fields: (string | null | undefined)[]) =>
  fields.some((f) => f?.toLowerCase().includes(term.toLowerCase()));

const countBy = <T extends { status: string }>(rows: T[], status: T['status']) =>
  rows.filter((r) => r.status === status).length;

const successRate = (completed: number, total: number) =>
  total > 0 ? `${((completed / total) * 100).toFixed(1)}%` : 'N/A';

function paginate<T>(rows: T[], query: URLSearchParams, defaultLimit: number) {
  const page = Math.max(1, Number(query.get('page')) || 1);
  const limit = Math.max(1, Number(query.get('limit')) || defaultLimit);
  const total = rows.length;
  return {
    data: rows.slice((page - 1) * limit, page * limit),
    meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
  };
}

/**
 * Answers the API routes the dashboard uses from in-memory data.
 * Queued jobs finish when their time has come, checked at the start of each
 * request, so there are no timers and tests can move the clock.
 */
export class DemoBackend {
  private readonly store: DemoStore;
  private readonly queue: { job: SyncJob; dueAt: number }[] = [];
  private readonly currentUser: User;
  private importedCount = 0;

  constructor(private readonly now: () => Date = () => new Date()) {
    this.store = seedStore(now());
    this.currentUser = this.store.data.users[0];
  }

  handle(method: string, path: string, body: Body = {}): Result {
    this.finishDueJobs();
    const url = new URL(path, 'http://demo');
    try {
      for (const [verb, pattern, handler, status = 200] of this.routes) {
        const match = verb === method ? pattern.exec(url.pathname) : null;
        if (!match) continue;
        const result = handler({ params: match.slice(1), query: url.searchParams, body });
        // Copy, so a page can never change the store by editing a response.
        return { status, body: status === 204 ? undefined : structuredClone(result) };
      }
      throw notFound(`Cannot ${method} ${url.pathname}`);
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      return { status: err.status, body: { statusCode: err.status, message: err.message } };
    }
  }

  private readonly routes: [string, RegExp, Handler, number?][] = [
    ['GET', /^\/auth\/me$/, () => this.me()],
    ['POST', /^\/auth\/logout$/, () => undefined, 204],

    ['GET', /^\/monitoring\/dashboard$/, () => this.dashboard()],
    ['GET', /^\/monitoring\/sync-stats$/, () => this.syncStats()],
    ['GET', /^\/monitoring\/webhook-stats$/, () => this.webhookStats()],
    ['GET', /^\/queue\/stats$/, () => this.queueStats()],
    ['GET', /^\/queue\/failed-jobs$/, (r) => this.listDeadJobs(r)],
    ['POST', /^\/queue\/retry\/([^/]+)$/, (r) => this.retryDeadJob(r.params[0])],
    ['DELETE', /^\/queue\/failed-jobs\/([^/]+)$/, (r) => this.discardDeadJob(r.params[0])],

    ['GET', /^\/orders$/, (r) => this.listOrders(r)],
    ['POST', /^\/orders\/sync-all$/, () => this.syncAll()],
    ['GET', /^\/orders\/failed$/, (r) => this.listFailures(r)],
    ['POST', /^\/orders\/failed\/bulk-resync$/, () => this.retryAllFailures()],
    ['POST', /^\/orders\/failed\/([^/]+)\/resync$/, (r) => this.retryFailure(r.params[0])],
    ['GET', /^\/orders\/([^/]+)$/, (r) => this.orderDetail(r.params[0])],
    ['POST', /^\/orders\/([^/]+)\/resync$/, (r) => this.resyncOrder(r.params[0])],

    ['GET', /^\/products$/, (r) => this.listProducts(r)],
    ['POST', /^\/products$/, (r) => this.createProduct(r.body), 201],
    ['POST', /^\/products\/mapping$/, (r) => this.mapProduct(r.body)],
    ['GET', /^\/products\/([^/]+)$/, (r) => this.productDetail(r.params[0])],
    ['POST', /^\/products\/([^/]+)\/variants$/, (r) => this.createVariant(r.params[0], r.body), 201],
    ['POST', /^\/products\/([^/]+)\/sync$/, (r) => this.syncProduct(r.params[0])],

    ['GET', /^\/inventory$/, (r) => this.listInventory(r)],
    ['GET', /^\/inventory\/movements$/, (r) => this.listMovements(r)],
    ['POST', /^\/inventory\/adjust$/, (r) => this.adjustStock(r.body)],
    ['POST', /^\/inventory\/transfer$/, (r) => this.transferStock(r.body)],
    ['GET', /^\/inventory\/warehouses$/, () => this.listWarehouses()],
    ['POST', /^\/inventory\/warehouses$/, (r) => this.createWarehouse(r.body), 201],
    ['PATCH', /^\/inventory\/warehouses\/([^/]+)$/, (r) => this.updateWarehouse(r.params[0], r.body)],

    ['GET', /^\/marketplace-accounts$/, () => this.connectedAccounts()],
    ['POST', /^\/marketplace-accounts\/connect$/, () => this.refuseConnect()],
    ['POST', /^\/marketplace-accounts\/health-check$/, () => this.checkAllHealth()],
    ['POST', /^\/marketplace-accounts\/check-expirations$/, () => ({ updatedCount: this.expireAccounts() })],
    ['POST', /^\/marketplace-accounts\/([^/]+)\/refresh-token$/, (r) => this.refreshToken(r.params[0])],
    ['GET', /^\/marketplace-accounts\/([^/]+)\/health$/, (r) => ({ active: this.checkHealth(this.account(r.params[0])) })],
    ['DELETE', /^\/marketplace-accounts\/([^/]+)$/, (r) => this.disconnect(r.params[0]), 204],

    ['GET', /^\/notifications$/, (r) => this.listNotifications(r)],
    ['GET', /^\/notifications\/unread-count$/, () => ({ count: this.unread().length })],
    ['PATCH', /^\/notifications\/read-all$/, () => this.markAllRead()],
    ['PATCH', /^\/notifications\/([^/]+)\/read$/, (r) => this.markRead(r.params[0])],
    ['DELETE', /^\/notifications\/([^/]+)$/, (r) => this.dismiss(r.params[0])],

    ['GET', /^\/audit-logs$/, (r) => this.listAudits(r)],
    ['GET', /^\/audit-logs\/actions$/, () => ({
      actions: [...new Set(this.data.audits.map((a) => a.action))].sort(),
    })],

    ['GET', /^\/users$/, () => newestFirst(this.data.users).map((u) => this.withRole(u))],
    ['POST', /^\/users$/, (r) => this.createUser(r.body), 201],
    ['PATCH', /^\/users\/([^/]+)$/, (r) => this.updateUser(r.params[0], r.body)],
    ['DELETE', /^\/users\/([^/]+)$/, (r) => this.deleteUser(r.params[0]), 204],

    ['GET', /^\/roles$/, () =>
      [...this.data.roles].sort((a, b) => a.name.localeCompare(b.name)).map(publicRole)],
    ['POST', /^\/roles$/, (r) => this.createRole(r.body), 201],
    ['GET', /^\/roles\/permissions$/, () =>
      [...this.data.permissions].sort((a, b) => a.key.localeCompare(b.key))],
    ['GET', /^\/roles\/([^/]+)\/permissions$/, (r) => ({ permissionIds: this.role(r.params[0]).permissionIds })],
    ['POST', /^\/roles\/([^/]+)\/permissions$/, (r) => this.setPermissions(r.params[0], r.body)],
  ];

  // ── Helpers ───────────────────────────────────────────────────────────────

  private get data() {
    return this.store.data;
  }

  private iso(offsetMs = 0): string {
    return new Date(this.now().getTime() + offsetMs).toISOString();
  }

  private audit(action: string) {
    this.data.audits.push({
      id: this.store.nextId('audit'), actorId: this.currentUser.id, actorEmail: this.currentUser.email,
      action, resourceType: null, resourceId: null, metadata: null, ipAddress: null,
      userAgent: null, status: 'success', errorMessage: null, createdAt: this.iso(),
    });
  }

  private connectedAccounts(): Account[] {
    return newestFirst(this.data.accounts.filter((a) => !a.deletedAt));
  }

  private activeAccounts(): Account[] {
    return this.connectedAccounts().filter((a) => a.status === 'active');
  }

  private account(id: string): Account {
    const account = this.connectedAccounts().find((a) => a.id === id);
    if (!account) throw notFound(`Marketplace account with ID "${id}" not found`);
    return account;
  }

  // ── Job queue ─────────────────────────────────────────────────────────────

  private enqueue(account: Account, jobType: string, orderNumber: string | null = null): SyncJob {
    const job = this.store.addJob(this.iso(), {
      marketplaceAccountId: account.id, jobType, orderNumber,
    });
    this.schedule(job);
    return job;
  }

  private schedule(job: SyncJob) {
    this.queue.push({ job, dueAt: this.now().getTime() + JOB_DURATION_MS });
  }

  /** Listing jobs carry the mapping they push, like the payload of the real job. */
  private readonly listingOf = new Map<string, string>();

  private enqueueListing(mapping: Mapping) {
    const job = this.enqueue(this.store.account(mapping.marketplaceAccountId), 'listing_sync');
    this.listingOf.set(job.id, mapping.id);
    mapping.syncStatus = 'pending';
  }

  private finishDueJobs() {
    const time = this.now().getTime();
    while (this.queue.length && this.queue[0].dueAt <= time) {
      const { job, dueAt } = this.queue.shift()!;
      this.finish(job, new Date(dueAt).toISOString());
    }
  }

  private finish(job: SyncJob, at: string) {
    const account = this.store.account(job.marketplaceAccountId);
    const deadJob = this.data.deadJobs.find((d) => d.bullJobId === job.bullJobId);
    const mappingId = this.listingOf.get(job.id) ?? deadJob?.jobData.mappingId;
    const mapping = this.data.mappings.find((m) => m.id === mappingId);

    if (account.status !== 'active') {
      // Trying again cannot help, so the job dies on its first attempt.
      const error = `Store "${account.sellerName}" is ${account.status}; reconnect it first`;
      this.store.bury(job, error, 1, at, mapping && { mappingId: mapping.id });
      if (mapping) mapping.syncStatus = 'failed';
      return;
    }

    if (mapping) {
      Object.assign(mapping, { syncStatus: 'synced', lastSyncedAt: at });
    } else if (job.orderNumber) {
      this.saveOrder(job.orderNumber, at);
    } else if (job.jobType === 'bulk_sync') {
      this.arriveNewOrder(account, at);
      for (const { accountId, orderNumber } of [...this.store.notImported.values()]) {
        if (accountId === account.id) this.saveOrder(orderNumber, at);
      }
    }

    Object.assign(job, {
      status: 'completed', attemptCount: 1, errorMessage: null,
      processingTimeMs: JOB_DURATION_MS, completedAt: at, updatedAt: at,
    });
  }

  /** Imports the order, or refreshes it if it is already here, and sends the new stock to stores. */
  private saveOrder(orderNumber: string, at: string) {
    const waiting = this.store.notImported.get(orderNumber);
    if (waiting) {
      this.store.importOrder(waiting, at);
      this.pushStock(waiting.lines.map((line) => line.variantId));
    } else {
      const order = this.data.orders.find((o) => o.orderNumber === orderNumber);
      if (order) order.updatedAt = at;
    }
    this.data.failures = this.data.failures.filter((f) => f.orderNumber !== orderNumber);
  }

  /** Each manual sync finds one new order per store, so the button visibly does something. */
  private arriveNewOrder(account: Account, at: string) {
    const n = 100 + ++this.importedCount;
    const orderNumber = `${ORDER_PREFIX[account.marketplace]}-${2000 + this.importedCount}`;
    const order = sampleOrder(this.store, n, account.marketplace, orderNumber, at, 'pending');
    this.store.notImported.set(orderNumber, order);
  }

  // ── Session and overview ──────────────────────────────────────────────────

  private me() {
    const role = this.data.roles.find((r) => r.id === this.currentUser.roleId);
    const allowed = new Set(role?.permissionIds);
    return {
      ...this.withRole(this.currentUser),
      permissions: this.data.permissions.filter((p) => allowed.has(p.id)).map((p) => p.key),
    };
  }

  private dashboard() {
    const { orders, jobs, deadJobs, events, failures } = this.data;
    const accounts = this.connectedAccounts();
    const midnight = this.now();
    midnight.setHours(0, 0, 0, 0);
    const today = <T extends { createdAt: string }>(rows: T[]) =>
      rows.filter((r) => r.createdAt >= midnight.toISOString()).length;

    return {
      orders: { totalToday: today(orders), totalAll: orders.length },
      syncJobs: {
        pending: countBy(jobs, 'pending'), active: countBy(jobs, 'active'),
        completed: countBy(jobs, 'completed'), failed: countBy(jobs, 'failed'),
        dead: countBy(deadJobs, 'dead'),
      },
      webhooks: {
        totalToday: today(events), processed: countBy(events, 'processed'), failed: countBy(events, 'failed'),
      },
      marketplace: {
        activeAccounts: countBy(accounts, 'active'), totalAccounts: accounts.length,
        expiredAccounts: countBy(accounts, 'expired'),
      },
      failedOrders: { total: failures.length, pending: countBy(failures, 'failed') },
    };
  }

  private syncStats() {
    const { jobs } = this.data;
    const dayAgo = this.iso(-DAY_MS);
    const recent = jobs.filter((j) => j.createdAt >= dayAgo);
    const durations = recent.filter((j) => j.status === 'completed').map((j) => j.processingTimeMs ?? 0);
    const isFailed = (j: SyncJob) => j.status === 'failed' || j.status === 'dead';
    const completed = countBy(jobs, 'completed');

    return {
      summary: {
        totalJobs: jobs.length, completedJobs: completed, failedJobs: countBy(jobs, 'failed'),
        deadJobs: countBy(jobs, 'dead'), successRate: successRate(completed, jobs.length),
      },
      last24h: {
        completed: durations.length, failed: recent.filter(isFailed).length,
        avgProcessingMs: durations.length
          ? Math.round(durations.reduce((sum, ms) => sum + ms, 0) / durations.length)
          : null,
      },
      byMarketplace: [...new Set(jobs.map((j) => j.marketplace))].sort().map((marketplace) => {
        const own = jobs.filter((j) => j.marketplace === marketplace);
        return {
          marketplace, total: own.length, completed: countBy(own, 'completed'),
          failed: own.filter(isFailed).length,
          successRate: successRate(countBy(own, 'completed'), own.length),
        };
      }),
      recentJobs: newestFirst(jobs).slice(0, 20),
    };
  }

  private webhookStats() {
    const { events, deliveries } = this.data;
    const lastHour = events.filter((e) => e.createdAt >= this.iso(-3_600_000));
    return {
      byStatus: {
        received: countBy(events, 'received'), processing: countBy(events, 'processing'),
        processed: countBy(events, 'processed'), failed: countBy(events, 'failed'),
        ignored: countBy(events, 'ignored'),
      },
      last1h: {
        received: lastHour.length, failed: countBy(lastHour, 'failed'), ignored: countBy(lastHour, 'ignored'),
      },
      recentDeliveryLogs: newestFirst(deliveries).slice(0, 15),
      recentEvents: newestFirst(events).slice(0, 20),
    };
  }

  // ── Queue and dead letters ────────────────────────────────────────────────

  private queueStats() {
    const { jobs } = this.data;
    return {
      redisAvailable: true,
      queue: {
        waiting: countBy(jobs, 'pending'), active: countBy(jobs, 'active'), delayed: countBy(jobs, 'delayed'),
        completed: countBy(jobs, 'completed'), failed: countBy(jobs, 'dead'), paused: 0,
      },
      db: {
        totalSyncJobs: jobs.length, completedJobs: countBy(jobs, 'completed'),
        failedJobs: countBy(jobs, 'failed'), deadJobs: countBy(jobs, 'dead'),
      },
    };
  }

  private listDeadJobs({ query }: Request) {
    const status = query.get('status');
    const marketplace = query.get('marketplace');
    const rows = this.data.deadJobs.filter(
      (d) => (!status || d.status === status) && (!marketplace || d.marketplace === marketplace),
    );
    return paginate(newestFirst(rows), query, 20);
  }

  private retryDeadJob(bullJobId: string) {
    const dead = this.data.deadJobs.find((d) => d.bullJobId === bullJobId);
    const job = this.data.jobs.find((j) => j.bullJobId === bullJobId);
    if (!dead || !job) return { requeued: false, message: `Failed job ${bullJobId} not found` };
    if (dead.status !== 'dead') {
      return { requeued: false, message: `Job ${bullJobId} was already ${dead.status}` };
    }

    Object.assign(dead, { status: 'retried', retriedAt: this.iso(), updatedAt: this.iso() });
    Object.assign(job, { status: 'pending', updatedAt: this.iso() });
    this.schedule(job);
    return { requeued: true, message: `Job ${bullJobId} has been re-enqueued for processing` };
  }

  private discardDeadJob(id: string) {
    const dead = this.data.deadJobs.find((d) => d.id === id);
    if (!dead) return { discarded: false, message: `Failed job ${id} not found` };
    Object.assign(dead, { status: 'discarded', updatedAt: this.iso() });
    return { discarded: true, message: `Failed job ${id} has been discarded` };
  }

  // ── Orders ────────────────────────────────────────────────────────────────

  private listOrders({ query }: Request) {
    const [search, status, accountId] = ['search', 'status', 'accountId'].map((k) => query.get(k));
    const rows = this.data.orders
      .filter(
        (o) =>
          (!search || contains(search, o.orderNumber, o.customerName, o.customerPhone)) &&
          (!status || o.orderStatus === status) &&
          (!accountId || o.marketplaceAccountId === accountId),
      )
      .sort((a, b) => b.marketplaceCreatedAt.localeCompare(a.marketplaceCreatedAt));
    const page = paginate(rows, query, 10);
    return { ...page, data: page.data.map((o) => this.withItems(o)) };
  }

  private withItems(order: Order) {
    return {
      ...order,
      marketplaceAccount: this.store.account(order.marketplaceAccountId),
      items: this.data.items.filter((i) => i.orderId === order.id),
    };
  }

  private order(id: string): Order {
    const order = this.data.orders.find((o) => o.id === id);
    if (!order) throw notFound(`Order with ID "${id}" not found`);
    return order;
  }

  private orderDetail(id: string) {
    const order = this.withItems(this.order(id));
    return {
      ...order,
      items: order.items.map((i) => ({ ...i, variant: this.withProduct(i.productVariantId) })),
    };
  }

  private resyncOrder(id: string) {
    const order = this.order(id);
    this.enqueue(this.store.account(order.marketplaceAccountId), 'order_sync', order.orderNumber);
    this.audit('order.resync');
    return { success: true, message: `Manual synchronization enqueued for order "${order.orderNumber}".` };
  }

  private syncAll() {
    const accounts = this.activeAccounts();
    if (!accounts.length) return { success: true, message: 'No active marketplace accounts connected.' };
    accounts.forEach((a) => this.enqueue(a, 'bulk_sync'));
    this.audit('order.sync_all');
    return {
      success: true,
      message: `Successfully enqueued order synchronization for ${accounts.length} channels.`,
    };
  }

  private listFailures({ query }: Request) {
    const [search, accountId] = ['search', 'accountId'].map((k) => query.get(k));
    const rows = this.data.failures.filter(
      (f) =>
        (!search || contains(search, f.orderNumber, f.customerName, f.errorMessage)) &&
        (!accountId || f.marketplaceAccountId === accountId),
    );
    const page = paginate(newestFirst(rows), query, 10);
    return {
      ...page,
      data: page.data.map((f) => ({ ...f, marketplaceAccount: this.store.account(f.marketplaceAccountId) })),
    };
  }

  private requeueFailure(failure: OrderFailure) {
    Object.assign(failure, {
      status: 'retrying', retryCount: failure.retryCount + 1, updatedAt: this.iso(),
    });
    this.enqueue(this.store.account(failure.marketplaceAccountId), 'order_sync', failure.orderNumber);
  }

  private retryFailure(id: string) {
    const failure = this.data.failures.find((f) => f.id === id);
    if (!failure) throw notFound(`Failed sync log with ID "${id}" not found`);
    this.requeueFailure(failure);
    this.audit('order.resync');
    return {
      success: true,
      message: `Manual synchronization retry enqueued for Order "${failure.orderNumber}".`,
    };
  }

  private retryAllFailures() {
    const failures = this.data.failures.filter((f) => f.status === 'failed');
    if (!failures.length) return { success: true, message: 'No failed order syncs to retry.' };
    failures.forEach((f) => this.requeueFailure(f));
    this.audit('order.bulk_resync');
    return { success: true, message: `Successfully enqueued resync for ${failures.length} failed orders.` };
  }

  // ── Products ──────────────────────────────────────────────────────────────

  private product(id: string): Product {
    const product = this.data.products.find((p) => p.id === id);
    if (!product) throw notFound(`Product with ID "${id}" not found`);
    return product;
  }

  private withVariants(product: Product) {
    return {
      ...product,
      variants: this.data.variants.filter((v) => v.productId === product.id),
      mappings: this.data.mappings.filter((m) => m.productId === product.id),
    };
  }

  /** A variant with its product, as joined into orders and stock rows. */
  private withProduct(variantId: string | null) {
    const variant = variantId ? this.store.variant(variantId) : undefined;
    return variant ? { ...variant, product: this.product(variant.productId) } : null;
  }

  private listProducts({ query }: Request) {
    const [search, category, brand] = ['search', 'category', 'brand'].map((k) => query.get(k));
    const rows = this.data.products
      .map((p) => this.withVariants(p))
      .filter(
        (p) =>
          (!search || contains(search, p.name, p.sku, ...p.variants.map((v) => v.variantSku))) &&
          (!category || p.category === category) &&
          (!brand || p.brand === brand),
      );
    const { data, meta } = paginate(newestFirst(rows), query, 50);
    return { data, total: meta.total, page: meta.page, limit: meta.limit };
  }

  private productDetail(id: string) {
    const product = this.withVariants(this.product(id));
    return {
      ...product,
      mappings: product.mappings.map((m) => ({
        ...m, marketplaceAccount: this.store.account(m.marketplaceAccountId),
      })),
    };
  }

  private createProduct(body: Body) {
    if (this.data.products.some((p) => p.sku === body.sku)) {
      throw badRequest(`Product with SKU "${body.sku}" already exists`);
    }
    const at = this.iso();
    const id = this.store.nextId('product');
    const variants = (body.variants ?? []).map((v: Body) => this.buildVariant(id, v, at));
    this.data.products.push({
      id, sku: body.sku, name: body.name, description: body.description || null,
      category: body.category || null, brand: body.brand || null, status: body.status ?? 'draft',
      createdAt: at, updatedAt: at, deletedAt: null,
    });
    this.data.variants.push(...variants);
    return this.productDetail(id);
  }

  private createVariant(productId: string, body: Body) {
    this.product(productId);
    const variant = this.buildVariant(productId, body, this.iso());
    this.data.variants.push(variant);
    return variant;
  }

  private buildVariant(productId: string, body: Body, createdAt: string): Variant {
    if (this.data.variants.some((v) => v.variantSku === body.variantSku)) {
      throw badRequest(`Variant with SKU "${body.variantSku}" already exists`);
    }
    return {
      id: this.store.nextId('variant'), productId, variantName: body.variantName,
      variantSku: body.variantSku, price: Number(body.price || 0).toFixed(2),
      currency: body.currency || 'USD', weight: Number(body.weight || 0).toFixed(3), createdAt,
    };
  }

  private mapProduct(body: Body) {
    this.product(body.productId);
    const account = this.account(body.marketplaceAccountId);
    const mapping: Mapping = {
      id: this.store.nextId('mapping'), marketplaceAccountId: account.id, productId: body.productId,
      marketplaceProductId: body.marketplaceProductId,
      marketplaceVariantId: body.marketplaceVariantId || null, syncStatus: 'pending',
      lastSyncedAt: null, createdAt: this.iso(),
    };
    this.data.mappings.push(mapping);
    this.enqueueListing(mapping);
    return mapping;
  }

  private syncProduct(id: string) {
    for (const mapping of this.withVariants(this.product(id)).mappings) {
      if (!this.store.account(mapping.marketplaceAccountId).deletedAt) this.enqueueListing(mapping);
    }
    return { message: 'Synchronization triggered successfully' };
  }

  // ── Inventory ─────────────────────────────────────────────────────────────

  private warehouse(id: string) {
    const warehouse = this.data.warehouses.find((w) => w.id === id);
    if (!warehouse) throw notFound(`Warehouse with ID ${id} not found.`);
    return warehouse;
  }

  private listInventory({ query }: Request) {
    const [search, warehouseId] = ['search', 'warehouseId'].map((k) => query.get(k));
    const rows = this.data.inventories
      .map((i) => ({
        ...i, warehouse: this.warehouse(i.warehouseId), variant: this.withProduct(i.variantId)!,
      }))
      .filter(
        (i) =>
          (!warehouseId || i.warehouseId === warehouseId) &&
          (!search ||
            contains(search, i.variant.variantSku, i.variant.variantName, i.variant.product.name)),
      )
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return paginate(rows, query, 10);
  }

  private listMovements({ query }: Request) {
    // Newest first; of two written at the same moment, the later one leads.
    const page = paginate(newestFirst([...this.data.movements].reverse()), query, 10);
    return {
      ...page,
      data: page.data.map((m) => ({
        ...m, warehouse: this.warehouse(m.warehouseId), variant: this.withProduct(m.variantId),
        user: this.data.users.find((u) => u.id === m.userId) ?? null,
      })),
    };
  }

  private adjustStock(body: Body) {
    const { warehouseId, variantId, description, type = 'adjustment' } = body;
    this.warehouse(warehouseId);
    if (!this.store.variant(variantId)) {
      throw notFound(`Product variant with ID ${variantId} not found.`);
    }
    const quantityDelta = Number(body.quantityDelta);
    const current = this.store.stock(warehouseId, variantId);
    const next = (current?.quantity ?? 0) + quantityDelta;
    const reserved = current?.reserved ?? 0;
    if (next < 0) throw badRequest('Physical inventory quantity cannot drop below zero.');
    if (next < reserved) {
      throw badRequest(
        `Cannot adjust physical quantity to ${next} because ${reserved} units are reserved for orders.`,
      );
    }
    const row = this.store.moveStock(this.iso(), {
      warehouseId, variantId, type, quantityDelta, description: description || null,
      userId: this.currentUser.id,
    });
    this.pushStock([variantId]);
    return row;
  }

  /** New stock levels are sent to every connected store that lists the products. */
  private pushStock(variantIds: string[]) {
    const productIds = new Set(variantIds.map((id) => this.store.variant(id)!.productId));
    productIds.forEach((id) => this.syncProduct(id));
  }

  private transferStock(body: Body) {
    const { fromWarehouseId, toWarehouseId, variantId } = body;
    const quantity = Number(body.quantity);
    if (fromWarehouseId === toWarehouseId) {
      throw badRequest('Source and destination warehouses cannot be the same.');
    }
    this.warehouse(fromWarehouseId);
    this.warehouse(toWarehouseId);
    const available = this.store.stock(fromWarehouseId, variantId)?.available ?? 0;
    if (available < quantity) {
      throw badRequest(`Insufficient stock. Available stock in source warehouse: ${available}`);
    }
    const move = { variantId, description: body.description || null, userId: this.currentUser.id };
    const at = this.iso();
    this.store.moveStock(at, { ...move, warehouseId: fromWarehouseId, type: 'transfer_out', quantityDelta: -quantity });
    this.store.moveStock(at, { ...move, warehouseId: toWarehouseId, type: 'transfer_in', quantityDelta: quantity });
    this.pushStock([variantId]);
    const sku = this.store.variant(variantId)!.variantSku;
    return { success: true, message: `Successfully transferred ${quantity} items of variant "${sku}".` };
  }

  private listWarehouses() {
    return newestFirst(this.data.warehouses).map((w) => {
      const rows = this.data.inventories.filter((i) => i.warehouseId === w.id);
      return {
        ...w, totalVariants: rows.length,
        totalPhysicalStock: rows.reduce((sum, i) => sum + i.quantity, 0),
      };
    });
  }

  private assertCodeIsFree(code: string, exceptId?: string) {
    if (this.data.warehouses.some((w) => w.code === code && w.id !== exceptId)) {
      throw badRequest(`Warehouse with code "${code}" already exists.`);
    }
  }

  private createWarehouse(body: Body) {
    this.assertCodeIsFree(body.code);
    const at = this.iso();
    const warehouse = {
      id: this.store.nextId('warehouse'), code: body.code, name: body.name,
      address: body.address || null, isActive: true, createdAt: at, updatedAt: at,
    };
    this.data.warehouses.push(warehouse);
    return warehouse;
  }

  private updateWarehouse(id: string, body: Body) {
    const warehouse = this.warehouse(id);
    if (body.code) this.assertCodeIsFree(body.code, id);
    return Object.assign(warehouse, body, { updatedAt: this.iso() });
  }

  // ── Stores ────────────────────────────────────────────────────────────────

  private refuseConnect(): never {
    throw badRequest('Connecting a store needs the API and an OAuth redirect, which this demo does not have.');
  }

  private expireAccounts(): number {
    const stale = this.activeAccounts().filter((a) => a.tokenExpiredAt <= this.iso());
    stale.forEach((a) => Object.assign(a, { status: 'expired', updatedAt: this.iso() }));
    return stale.length;
  }

  private checkHealth(account: Account): boolean {
    return account.status === 'active' && account.tokenExpiredAt > this.iso();
  }

  private checkAllHealth() {
    const accounts = this.connectedAccounts();
    return {
      checkedCount: accounts.length,
      unhealthyCount: accounts.filter((a) => !this.checkHealth(a)).length,
    };
  }

  private refreshToken(id: string) {
    return Object.assign(this.account(id), {
      status: 'active', tokenExpiredAt: this.iso(30 * DAY_MS), updatedAt: this.iso(),
    });
  }

  private disconnect(id: string) {
    Object.assign(this.account(id), { status: 'disconnected', deletedAt: this.iso(), updatedAt: this.iso() });
    this.audit('marketplace.disconnect');
  }

  // ── Notifications and audit ───────────────────────────────────────────────

  private visibleNotifications() {
    return this.data.notifications.filter((n) => !n.dismissedAt);
  }

  private unread() {
    return this.visibleNotifications().filter((n) => !n.isRead);
  }

  private notification(id: string) {
    const notification = this.visibleNotifications().find((n) => n.id === id);
    if (!notification) throw notFound(`Notification ${id} not found`);
    return notification;
  }

  private listNotifications({ query }: Request) {
    const [isRead, type, severity] = ['isRead', 'type', 'severity'].map((k) => query.get(k));
    const rows = this.visibleNotifications().filter(
      (n) =>
        (!isRead || String(n.isRead) === isRead) &&
        (!type || n.type === type) &&
        (!severity || n.severity === severity),
    );
    return paginate(newestFirst(rows), query, 20);
  }

  private markRead(id: string) {
    return Object.assign(this.notification(id), { isRead: true, readAt: this.iso(), updatedAt: this.iso() });
  }

  private markAllRead() {
    const unread = this.unread();
    unread.forEach((n) => this.markRead(n.id));
    return { updated: unread.length };
  }

  private dismiss(id: string) {
    this.notification(id).dismissedAt = this.iso();
    return { dismissed: true };
  }

  private listAudits({ query }: Request) {
    const [action, status, from, to, search] = ['action', 'status', 'from', 'to', 'search'].map((k) => query.get(k));
    const rows = this.data.audits.filter(
      (a) =>
        (!action || a.action === action) &&
        (!status || a.status === status) &&
        (!from || a.createdAt >= from) &&
        (!to || a.createdAt <= to) &&
        (!search || contains(search, a.actorEmail, a.action, a.resourceId)),
    );
    return paginate(newestFirst(rows), query, 20);
  }

  // ── Users and roles ───────────────────────────────────────────────────────

  private withRole(user: User) {
    const role = this.data.roles.find((r) => r.id === user.roleId);
    return { ...user, role: role ? publicRole(role) : null };
  }

  private user(id: string): User {
    const user = this.data.users.find((u) => u.id === id);
    if (!user) throw notFound(`User with ID "${id}" not found`);
    return user;
  }

  private createUser(body: Body) {
    if (this.data.users.some((u) => u.email === body.email)) {
      throw new ApiError(409, `User with email "${body.email}" already exists`);
    }
    const at = this.iso();
    // The password is dropped on purpose: nobody can sign in to the demo.
    const user: User = {
      id: this.store.nextId('user'), name: body.name, email: body.email, roleId: body.roleId ?? null,
      isActive: body.isActive ?? true, lastLoginAt: null, createdAt: at, updatedAt: at,
    };
    this.data.users.push(user);
    this.audit('user.create');
    return this.withRole(user);
  }

  private updateUser(id: string, { name, email, roleId, isActive }: Body) {
    const changes = Object.entries({ name, email, roleId, isActive }).filter(([, v]) => v !== undefined);
    Object.assign(this.user(id), Object.fromEntries(changes), { updatedAt: this.iso() });
    return this.withRole(this.user(id));
  }

  private deleteUser(id: string) {
    const user = this.user(id);
    if (user === this.currentUser) throw badRequest('The demo user cannot be deleted.');
    this.data.users = this.data.users.filter((u) => u !== user);
    this.audit('user.delete');
  }

  private role(id: string): Role {
    const role = this.data.roles.find((r) => r.id === id);
    if (!role) throw notFound(`Role with ID "${id}" not found`);
    return role;
  }

  private createRole(body: Body) {
    const name = String(body.name).toLowerCase();
    if (this.data.roles.some((r) => r.name === name)) {
      throw new ApiError(409, `Role "${name}" already exists`);
    }
    const role: Role = {
      id: this.store.nextId('role'), name, description: body.description || null,
      createdAt: this.iso(), permissionIds: [],
    };
    this.data.roles.push(role);
    return publicRole(role);
  }

  private setPermissions(id: string, body: Body) {
    this.role(id).permissionIds = [...body.permissionIds];
    return { message: 'Permissions updated successfully' };
  }
}

/** Permission IDs are served by their own route, not with the role. */
function publicRole({ permissionIds: _permissionIds, ...role }: Role) {
  return role;
}
