# Setup and tests

## Requirements

- Node.js 20 or newer
- PostgreSQL 16 and Redis 7, or Docker to run them

## Setup

```bash
npm ci
cp .env.example .env
docker compose up -d postgres redis
npx nx run api:seed
```

The seed creates the tables, the roles, sample data and the login `admin@omnisync.io` / `Secret123!`. It can run again without adding anything twice, and it refuses to run with `NODE_ENV=production`.

Start each of these in its own terminal:

```bash
npx nx serve mock-marketplace
npx nx serve api
npx nx dev web
```

| Service | Address |
| :--- | :--- |
| Dashboard | http://localhost:3000 |
| API | http://localhost:3001/api/v1 |
| Health check | http://localhost:3001/health |
| Mock marketplace | http://localhost:4010 |

All settings are explained in `.env.example`.

## Mock marketplace

The mock server keeps three stores and a few orders in memory. These extra endpoints control it:

| Endpoint | Use |
| :--- | :--- |
| `GET /__mock/state` | Show stores and orders |
| `POST /__mock/faults` | Make the next calls fail: `{"pathPrefix":"/listings","status":503,"times":2}` |
| `POST /__mock/orders` | Place an order and send the signed webhook to the API |

It also limits calls per store and answers HTTP 429 above `MOCK_RATE_LIMIT`.

## Tests

| Command | What it runs | Needs |
| :--- | :--- | :--- |
| `npx nx run-many -t lint test build` | ESLint, unit tests and builds of all projects | |
| `npx nx run api:test-integration` | API, queues and workers against the mock server | PostgreSQL, Redis |
| `npx nx run api-e2e:e2e` | HTTP tests against a running API | PostgreSQL, Redis, seeded database |

The integration tests drop all tables in `TEST_DATABASE_URL`. Its name must end in `_test`:

```bash
createdb omnisync_test
TEST_DATABASE_URL=postgresql://localhost/omnisync_test npx nx run api:test-integration
```

The end-to-end tests need `TIKTOK_WEBHOOK_SECRET` to have the same value for the tests and the API.

## Demo build

```bash
npx nx run web:build-demo
```

This builds the dashboard as static files with `NEXT_PUBLIC_DEMO_MODE=true` into `apps/landing/public/demo`. An in-browser backend answers the API calls with sample data. The landing build runs this step by itself.

## Adding a real marketplace

1. Implement `fetchOrders`, `fetchOrder` and `updateListing` in the connector under `apps/api/src/modules/marketplace/connectors/`, including the platform's request signature.
2. Throw `MarketplaceApiError` for failed calls, with `retryable` set to `false` when another attempt cannot help.
3. Adapt the signature check in `webhook-signature.ts` to the platform's scheme.
4. Set the platform's real rate limits.
5. For a new platform, also add it to `MarketplaceConnectorResolver`.

The queues, retries and dead letters stay as they are.
