import { MockMarketplace } from './server';
import { sampleOrders, sampleStores } from './fixtures';

describe('MockMarketplace', () => {
  let mock: MockMarketplace;
  let url: string;
  const auth = { authorization: 'Bearer mock-access-demo-tiktok-01', 'content-type': 'application/json' };

  const start = async (options = {}) => {
    mock = new MockMarketplace({ stores: sampleStores(), orders: sampleOrders(), ...options });
    url = await mock.listen();
  };

  afterEach(() => mock.close());

  it('rejects unknown tokens', async () => {
    await start();
    expect((await fetch(`${url}/orders`)).status).toBe(401);
  });

  it('pages through the orders of the calling seller only', async () => {
    await start();
    const first = await (await fetch(`${url}/orders?limit=1`, { headers: auth })).json();
    expect(first.orders).toHaveLength(1);
    const second = await (
      await fetch(`${url}/orders?limit=1&cursor=${first.nextCursor}`, { headers: auth })
    ).json();
    expect(second.nextCursor).toBeNull();
    expect([...first.orders, ...second.orders].map((o) => o.orderNumber)).toEqual(['TT-1001', 'TT-1002']);
  });

  it('updates stock for known SKUs and rejects unknown ones', async () => {
    await start();
    const put = (sku: string) =>
      fetch(`${url}/listings/TT-GAYO`, {
        method: 'PUT',
        headers: auth,
        body: JSON.stringify({ items: [{ sku, stock: 7 }] }),
      });
    expect((await put('GAYO-250')).status).toBe(200);
    expect(mock.store('demo-tiktok-01').listings['TT-GAYO'].skus['GAYO-250'].stock).toBe(7);
    expect((await put('NOPE')).status).toBe(422);
  });

  it('returns 429 with Retry-After once a seller is over its limit', async () => {
    await start({ rateLimit: { max: 1, windowMs: 5_000 } });
    expect((await fetch(`${url}/shop`, { headers: auth })).status).toBe(200);
    const limited = await fetch(`${url}/shop`, { headers: auth });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('fails exactly the requested number of calls', async () => {
    await start();
    mock.failNext({ times: 1, status: 503 });
    expect((await fetch(`${url}/shop`, { headers: auth })).status).toBe(503);
    expect((await fetch(`${url}/shop`, { headers: auth })).status).toBe(200);
  });

  it('exchanges a one-time code for tokens and refuses to reuse it', async () => {
    await start();
    const redirect = encodeURIComponent('http://localhost:3001/callback');
    const page = await (
      await fetch(`${url}/oauth/authorize?marketplace=shopee&state=s1&redirect_uri=${redirect}`)
    ).text();
    const code = /code=([a-f0-9]+)/.exec(page)?.[1];
    const exchange = () =>
      fetch(`${url}/oauth/token`, {
        method: 'POST',
        body: JSON.stringify({ grant_type: 'authorization_code', code }),
      });
    expect((await (await exchange()).json()).seller_id).toBe('demo-shopee-01');
    expect((await exchange()).status).toBe(400);
  });
});
