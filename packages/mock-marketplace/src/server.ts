import { createHmac, randomBytes } from 'node:crypto';
import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export type MockMarketplaceName = 'tiktok' | 'shopee' | 'lazada';

export interface MockListing {
  name: string;
  description?: string | null;
  skus: Record<string, { price: number; stock: number }>;
}

export interface MockStore {
  marketplace: MockMarketplaceName;
  sellerId: string;
  sellerName: string;
  accessToken: string;
  refreshToken: string;
  listings: Record<string, MockListing>;
}

export interface MockOrder {
  sellerId: string;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  status: 'pending' | 'shipped' | 'delivered' | 'cancelled';
  paymentStatus: 'pending' | 'paid' | 'refunded';
  currency: string;
  totalAmount: number;
  createdAt: string;
  items: { sku: string; productName: string; quantity: number; price: number }[];
}

/** Makes the next `times` store API calls fail with `status`. */
export interface MockFault {
  times: number;
  status: number;
  /** Only match calls whose path starts with this prefix. */
  pathPrefix?: string;
}

export interface MockCall {
  method: string;
  path: string;
  sellerId: string;
  status: number;
  at: number;
}

export interface MockMarketplaceOptions {
  stores?: MockStore[];
  orders?: MockOrder[];
  /** Per-seller request limit; calls over it get HTTP 429 with Retry-After. */
  rateLimit?: { max: number; windowMs: number };
  /** When set, placing an order also sends a signed webhook to this API. */
  webhook?: { apiUrl: string; secrets: Record<MockMarketplaceName, string> };
}

const SIGNATURE_HEADERS: Record<MockMarketplaceName, string> = {
  tiktok: 'x-tiktok-signature',
  shopee: 'authorization',
  lazada: 'x-lazada-signature',
};

const MAX_BODY_BYTES = 1_000_000;

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

/**
 * A small HTTP server that behaves like a marketplace seller API.
 *
 * It is NOT a copy of the TikTok Shop, Shopee or Lazada contracts. It gives the
 * sync pipeline something real to call over HTTP: bearer tokens, OAuth, paged
 * orders, listing updates, per-seller rate limits and injected failures.
 */
export class MockMarketplace {
  readonly calls: MockCall[] = [];
  private readonly stores: MockStore[];
  private readonly orders: MockOrder[];
  private readonly codes = new Map<string, string>();
  private readonly windows = new Map<string, { startedAt: number; count: number }>();
  private faults: MockFault[] = [];
  private server: Server | null = null;

  constructor(private readonly options: MockMarketplaceOptions = {}) {
    this.stores = options.stores ?? [];
    this.orders = options.orders ?? [];
  }

  async listen(port = 0, host = '127.0.0.1'): Promise<string> {
    const server = createServer((req, res) => void this.handle(req, res));
    this.server = server;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, resolve);
    });
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  async close(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (!server) return;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  failNext(fault: MockFault): void {
    this.faults.push({ ...fault });
  }

  clearFaults(): void {
    this.faults = [];
  }

  store(sellerId: string): MockStore {
    const store = this.stores.find((s) => s.sellerId === sellerId);
    if (!store) throw new HttpError(404, `Unknown seller ${sellerId}`);
    return store;
  }

  callsTo(pathPrefix: string, sellerId?: string): MockCall[] {
    return this.calls.filter(
      (c) => c.path.startsWith(pathPrefix) && (!sellerId || c.sellerId === sellerId),
    );
  }

  /** Creates or replaces an order, then sends the order webhook if configured. */
  async placeOrder(order: MockOrder): Promise<void> {
    const store = this.store(order.sellerId);
    const index = this.orders.findIndex((o) => o.orderNumber === order.orderNumber);
    if (index >= 0) this.orders[index] = order;
    else this.orders.push(order);

    const { webhook } = this.options;
    if (!webhook) return;

    const body = JSON.stringify({
      type: index >= 0 ? 'order_status_change' : 'order_create',
      shop_id: store.sellerId,
      message_id: randomBytes(8).toString('hex'),
      timestamp: Math.floor(Date.now() / 1000),
      data: { order_id: order.orderNumber, ordersn: order.orderNumber },
    });
    const signature = createHmac('sha256', webhook.secrets[store.marketplace])
      .update(body)
      .digest('hex');
    const response = await fetch(`${webhook.apiUrl}/webhooks/${store.marketplace}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [SIGNATURE_HEADERS[store.marketplace]]: signature,
      },
      body,
    });
    if (!response.ok) {
      throw new HttpError(502, `Webhook was rejected with HTTP ${response.status}`);
    }
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://mock');
    try {
      const body = await readJson(req);
      const result = await this.route(req, url, body);
      if (typeof result === 'string') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(result);
      } else {
        send(res, 200, result);
      }
    } catch (err) {
      if (err instanceof HttpError) {
        send(res, err.status, { error: err.message }, err.headers);
      } else {
        send(res, 500, { error: err instanceof Error ? err.message : 'Unknown error' });
      }
    }
  }

  private async route(req: IncomingMessage, url: URL, body: any): Promise<unknown> {
    const path = url.pathname;
    const key = `${req.method} ${path}`;

    switch (key) {
      case 'GET /health':
        return { status: 'ok' };
      case 'GET /oauth/authorize':
        return this.authorizePage(url);
      case 'POST /oauth/token':
        return this.issueToken(body);
      case 'GET /__mock/state':
        return { stores: this.stores.map(withoutTokens), orders: this.orders, calls: this.calls };
      case 'POST /__mock/faults':
        if (!(body?.times > 0 && body?.status >= 400)) {
          throw new HttpError(400, 'Expected {"times": 1 or more, "status": 400 or more, "pathPrefix"?}');
        }
        this.failNext(body);
        return { ok: true };
      case 'DELETE /__mock/faults':
        this.clearFaults();
        return { ok: true };
      case 'POST /__mock/orders':
        await this.placeOrder(body);
        return { ok: true };
    }

    return this.storeApi(req, url, body);
  }

  /** Everything a seller's access token can reach. Every call is recorded. */
  private storeApi(req: IncomingMessage, url: URL, body: any): unknown {
    const token = (req.headers.authorization ?? '').replace(/^Bearer /, '');
    const store = this.stores.find((s) => s.accessToken === token);
    if (!store) throw new HttpError(401, 'Invalid access token');

    const call: MockCall = {
      method: req.method ?? 'GET',
      path: url.pathname,
      sellerId: store.sellerId,
      status: 200,
      at: Date.now(),
    };
    this.calls.push(call);

    try {
      this.enforceRateLimit(store.sellerId);
      this.applyFault(url.pathname);
      return this.storeResource(store, call.method, url, body);
    } catch (err) {
      call.status = err instanceof HttpError ? err.status : 500;
      throw err;
    }
  }

  private storeResource(store: MockStore, method: string, url: URL, body: any): unknown {
    const [resource, id] = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);

    if (method === 'GET' && resource === 'shop') return withoutTokens(store);

    if (method === 'GET' && resource === 'orders') {
      const orders = this.orders.filter((o) => o.sellerId === store.sellerId);
      if (id) {
        const order = orders.find((o) => o.orderNumber === id);
        if (!order) throw new HttpError(404, `Order ${id} not found`);
        return order;
      }
      const since = Date.parse(url.searchParams.get('since') ?? '') || 0;
      const offset = Number(url.searchParams.get('cursor') ?? 0);
      const limit = Number(url.searchParams.get('limit') ?? 50);
      const matching = orders.filter((o) => Date.parse(o.createdAt) >= since);
      const end = offset + limit;
      return {
        orders: matching.slice(offset, end),
        nextCursor: end < matching.length ? String(end) : null,
      };
    }

    if (method === 'PUT' && resource === 'listings') {
      const listing = store.listings[id];
      if (!listing) throw new HttpError(404, `Listing ${id} not found`);

      const items: { sku: string; stock?: number; price?: number }[] = body?.items ?? [];
      for (const { sku } of items) {
        if (!listing.skus[sku]) throw new HttpError(422, `SKU ${sku} is not in listing ${id}`);
      }
      listing.name = body?.name ?? listing.name;
      listing.description = body?.description ?? listing.description;
      for (const { sku, stock, price } of items) {
        const current = listing.skus[sku];
        listing.skus[sku] = { stock: stock ?? current.stock, price: price ?? current.price };
      }
      return { listingId: id, ...listing };
    }

    throw new HttpError(404, `No route for ${method} ${url.pathname}`);
  }

  private enforceRateLimit(sellerId: string): void {
    const limit = this.options.rateLimit;
    if (!limit) return;
    const now = Date.now();
    const window = this.windows.get(sellerId);
    if (!window || now - window.startedAt >= limit.windowMs) {
      this.windows.set(sellerId, { startedAt: now, count: 1 });
      return;
    }
    window.count += 1;
    if (window.count > limit.max) {
      const retryAfter = Math.ceil((limit.windowMs - (now - window.startedAt)) / 1000);
      throw new HttpError(429, 'Rate limit exceeded', { 'retry-after': String(retryAfter) });
    }
  }

  private applyFault(path: string): void {
    const fault = this.faults.find((f) => f.times > 0 && path.startsWith(f.pathPrefix ?? '/'));
    if (!fault) return;
    fault.times -= 1;
    throw new HttpError(fault.status, `Injected failure (HTTP ${fault.status})`);
  }

  private authorizePage(url: URL): string {
    const redirectUri = new URL(url.searchParams.get('redirect_uri') ?? 'invalid:');
    if (!['localhost', '127.0.0.1'].includes(redirectUri.hostname)) {
      throw new HttpError(400, 'redirect_uri must point to localhost');
    }
    const links = this.stores
      .filter((s) => s.marketplace === url.searchParams.get('marketplace'))
      .map((s) => {
        const code = randomBytes(12).toString('hex');
        this.codes.set(code, s.sellerId);
        const target = new URL(redirectUri);
        target.searchParams.set('code', code);
        target.searchParams.set('state', url.searchParams.get('state') ?? '');
        return `<li><a href="${escapeHtml(target.toString())}">Authorize as ${escapeHtml(s.sellerName)}</a></li>`;
      });
    return `<!doctype html><title>Mock marketplace</title><h1>Mock marketplace</h1>
<p>This page stands in for a marketplace login. No real store is involved.</p><ul>${links.join('')}</ul>`;
  }

  private issueToken(body: any) {
    let store: MockStore | undefined;
    if (body?.grant_type === 'authorization_code') {
      const sellerId = this.codes.get(body.code);
      this.codes.delete(body.code);
      store = this.stores.find((s) => s.sellerId === sellerId);
    } else if (body?.grant_type === 'refresh_token') {
      store = this.stores.find((s) => s.refreshToken === body.refresh_token);
    }
    if (!store) throw new HttpError(400, 'invalid_grant');

    store.accessToken = `mock-access-${randomBytes(12).toString('hex')}`;
    store.refreshToken = `mock-refresh-${randomBytes(12).toString('hex')}`;
    return {
      access_token: store.accessToken,
      refresh_token: store.refreshToken,
      expires_in: 14_400,
      seller_id: store.sellerId,
      seller_name: store.sellerName,
    };
  }
}

function withoutTokens({ accessToken: _a, refreshToken: _r, ...store }: MockStore) {
  return store;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
}

function send(res: ServerResponse, status: number, body: unknown, headers = {}): void {
  res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'Body too large');
    chunks.push(chunk as Buffer);
  }
  if (size === 0) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Invalid JSON');
  }
}
