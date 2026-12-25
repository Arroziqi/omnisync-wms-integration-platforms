/** The mode is read when the module loads, so each test loads a fresh copy. */
async function loadClient(demo: boolean) {
  jest.resetModules();
  process.env.NEXT_PUBLIC_DEMO_MODE = demo ? 'true' : '';
  return import('./api-client');
}

const storage = new Map<string, string>();
const fetchMock = jest.fn();

beforeEach(() => {
  storage.clear();
  fetchMock.mockReset().mockResolvedValue(new Response('{}'));
  global.fetch = fetchMock;
  global.localStorage = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
  } as Storage;
});

describe('normal mode', () => {
  it('calls the API with the stored token and a JSON body', async () => {
    const { apiFetch, session } = await loadClient(false);
    expect(session.isSignedIn()).toBe(false);
    session.save({ access_token: 'a', refresh_token: 'r' });
    expect(session.isSignedIn()).toBe(true);

    await apiFetch('/products', { method: 'POST', body: '{"sku":"X"}' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://localhost:3001/api/v1/products');
    expect(init).toMatchObject({ method: 'POST', body: '{"sku":"X"}' });
    expect(init.headers.get('authorization')).toBe('Bearer a');
    expect(init.headers.get('content-type')).toBe('application/json');

    session.clear();
    expect(storage.size).toBe(0);
  });
});

describe('demo mode', () => {
  it('is signed in and answers without the network', async () => {
    const { apiFetch, session } = await loadClient(true);
    expect(session.isSignedIn()).toBe(true);
    const ok = await apiFetch('/orders?page=1&limit=5');
    expect(ok.status).toBe(200);
    expect((await ok.json()).data).toHaveLength(5);
    expect((await apiFetch('/auth/logout', { method: 'POST' })).status).toBe(204);
    expect((await apiFetch('/nowhere')).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
