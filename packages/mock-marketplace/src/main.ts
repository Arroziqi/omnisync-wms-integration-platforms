import { sampleOrders, sampleStores } from './fixtures';
import { MockMarketplace } from './server';

async function main() {
  const env = process.env;
  const mock = new MockMarketplace({
    stores: sampleStores(),
    orders: sampleOrders(),
    rateLimit: { max: Number(env['MOCK_RATE_LIMIT'] ?? 60), windowMs: 10_000 },
    webhook: {
      apiUrl: env['MOCK_WEBHOOK_API_URL'] ?? 'http://localhost:3001/api/v1',
      secrets: {
        tiktok: env['TIKTOK_WEBHOOK_SECRET'] ?? '',
        shopee: env['SHOPEE_WEBHOOK_SECRET'] ?? '',
        lazada: env['LAZADA_WEBHOOK_SECRET'] ?? '',
      },
    },
  });
  const port = Number(env['MOCK_MARKETPLACE_PORT'] ?? 4010);
  await mock.listen(port, env['MOCK_MARKETPLACE_HOST'] ?? '127.0.0.1');
  console.log(`Mock marketplace listening on http://localhost:${port}`);
}

void main();
