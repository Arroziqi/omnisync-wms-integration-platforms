# OmniSync

OmniSync keeps products, stock and orders in step between one warehouse system and several marketplace stores (TikTok Shop, Shopee, Lazada). It is a portfolio project: a NestJS API with BullMQ workers, a Next.js dashboard, and a mock marketplace server that stands in for the real platforms.

**[Open the demo](https://omnisync-wms-integration-platforms.vercel.app/demo)**: the dashboard with sample data, no login. The demo runs entirely in your browser; it does not talk to the API.

![Dashboard overview in the demo](docs/images/dashboard.jpg)

![Queue counters and dead letters in the demo](docs/images/queue.jpg)

## What it does

- **Order import.** A signed webhook, a manual resync or a bulk sync queues a job. The worker fetches the order from the marketplace, saves it, reserves stock, and pushes the new stock level to every connected store.
- **Listing sync.** A stock adjustment, transfer or product edit queues one job per marketplace listing. A listing is marked `SYNCED` only after the marketplace confirmed the update.
- **Retries and dead letters.** Failed jobs are retried by BullMQ after 2, 4, 8 and 16 seconds. After five attempts, or at once for an error that cannot succeed, the job goes to a dead-letter table in PostgreSQL. It can be retried from the dashboard, even when Redis has lost it.
- **Rate limit per seller.** A sliding window in Redis, checked by a Lua script. A job without quota waits without using up an attempt.
- **Webhooks.** HMAC-SHA256 over the raw request body, a five-minute time window, and a unique index in PostgreSQL that drops duplicates.
- **Access.** JWT login, roles and permissions, an audit log, and AES-256-GCM encryption of marketplace tokens.

## What is simulated

No real store has ever been connected to this project.

| Part | Status |
| :--- | :--- |
| Queue, workers, retries, dead letters, rate limit, webhooks, stock logic | Real code, tested against PostgreSQL, Redis and the mock server |
| Marketplace APIs | A mock HTTP server ([`packages/mock-marketplace`](packages/mock-marketplace)) with one simplified API for all three marketplaces. The real platforms use other paths, payloads and signatures |
| `MARKETPLACE_MODE=live` | Contains OAuth code for the real platforms, never tried with real credentials. Order and listing calls fail with "not implemented" |
| Webhook format | The project's own HMAC scheme, not each platform's exact one |
| Rate limit defaults | Placeholders, not the platforms' official limits |
| Public demo | The dashboard with an in-browser backend and made-up data; changes are lost on reload |

### Known limits

- Jobs are queued right after the database commit, without an outbox. If the process dies between the two, that push is lost until the next change.
- Listing jobs run one at a time per API process. Several processes could update the same listing out of order.
- Orders reserve stock in one warehouse: `WH-JKT-01`, or the first one found.
- In a bulk sync, an order that cannot be saved is recorded in `order_sync_failures` and retried by hand; the bulk job itself still completes.
- Tables are created by TypeORM `synchronize`. The files in `migrations/` are incomplete, so a production database cannot be set up yet. The API has not been deployed.

## Architecture

```mermaid
flowchart LR
  M["Marketplace<br/>(mock server)"] -- signed webhooks --> API
  W["Dashboard<br/>Next.js"] -- REST --> API["API<br/>NestJS on Express"]
  API -- add jobs --> Q[("Redis<br/>BullMQ, rate limit")]
  Q --> K["Workers<br/>orders, listings"]
  K -- connector interface --> M
  API --> DB[("PostgreSQL")]
  K -- orders, stock, dead letters --> DB
```

| Path | Content |
| :--- | :--- |
| `apps/api` | NestJS API and workers (one process) |
| `apps/web` | Dashboard; also built as the static demo |
| `apps/landing` | Landing page, documentation pages, and the demo under `/demo` |
| `packages/mock-marketplace` | Mock marketplace server, used by tests and local development |
| `packages/shared` | Shared types |

More detail: [architecture](docs/architecture_guide.md), [setup and tests](docs/onboarding_guide.md), [API and database](docs/api_documentation.md), [using the dashboard](docs/operational_handbook.md), [deployment status](docs/deployment_guide.md).

## Run it

### With Docker

```bash
cp .env.example .env
docker compose up -d --build
docker compose run --rm seed
```

Open <http://localhost:3000> and sign in with `admin@omnisync.io` / `Secret123!`. The seed creates this account together with two sample products and three mock stores. CI starts this setup on every pull request.

### Without Docker for the apps

You need Node.js 20 or newer, PostgreSQL and Redis. Compose can start the last two.

```bash
npm ci
cp .env.example .env
docker compose up -d postgres redis
npx nx run api:seed
```

Then start each of these in its own terminal:

```bash
npx nx serve mock-marketplace   # http://localhost:4010
npx nx serve api                # http://localhost:3001
npx nx dev web                  # http://localhost:3000
```

### Watch a job fail and recover

Each sample product is listed in three stores, and each job gets five attempts. Make the next 15 listing updates fail with HTTP 503, then change some stock in the dashboard:

```bash
curl -X POST http://localhost:4010/__mock/faults \
  -H 'Content-Type: application/json' \
  -d '{"pathPrefix":"/listings","status":503,"times":15}'
```

Three dead jobs show up under **Queue & DLQ** after about 30 seconds. Retry one there, and the update reaches the mock store.

### Only the demo

```bash
npx nx dev landing --port 4300  # http://localhost:4300/demo
```

## Tests

```bash
npx nx run-many -t lint test build
npx nx run api:test-integration   # needs PostgreSQL and Redis
npx nx run api-e2e:e2e            # needs PostgreSQL, Redis and a seeded database
```

The integration tests run the real API, queues and workers against the mock server: [`sync-flow.int-spec.ts`](apps/api/src/integration/sync-flow.int-spec.ts) covers import, stock push, retry, dead letters, rate limit, webhooks and OAuth.
