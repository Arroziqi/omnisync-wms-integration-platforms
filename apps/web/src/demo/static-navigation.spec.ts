import { withoutRscHeader } from './static-navigation';

const send = jest.fn();
const request = withoutRscHeader(send);

beforeEach(() => send.mockClear());

it('drops only the RSC header from page data requests', () => {
  request('/demo/dashboard.txt', { headers: { rsc: '1', 'next-url': '/' }, priority: 'low' });

  const [url, init] = send.mock.calls[0];
  expect(url).toBe('/demo/dashboard.txt');
  expect(init.priority).toBe('low');
  expect([...init.headers]).toEqual([['next-url', '/']]);
});

it('passes every other request through untouched', () => {
  const init = { method: 'HEAD' };
  request('/demo/dashboard', init);
  request('/demo');

  expect(send.mock.calls[0][1]).toBe(init);
  expect(send).toHaveBeenLastCalledWith('/demo', undefined);
});
