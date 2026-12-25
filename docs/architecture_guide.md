# Architecture

One NestJS process on Express serves the REST API, receives webhooks and runs the queue workers. PostgreSQL holds all business data, the history of every sync job, and the dead letters. Redis holds the BullMQ queues and the rate-limit windows.

```text
 Marketplace (mock server)            Dashboard (Next.js)
      │ signed webhooks                      │ REST + JWT
      ▼                                      ▼
┌──────────────────────────────────────────────────────┐
│ API: controllers, guards, services                   │
│   └─ after commit: SyncJobDispatcher ──► Redis       │
│                                          order-sync  │
│                                          listing-sync│
│ Workers: OrderSyncProcessor, ListingSyncProcessor    │
│   └─ MarketplaceGateway ──► rate limit ──► connector │
└──────────────────────────────────────────────────────┘
      │                                      │
      ▼                                      ▼
  PostgreSQL                          Marketplace (mock server)
```

## Sync flow

1. Something changes: a webhook arrives, a user adjusts stock, edits a product or asks for a resync.
2. The service commits its database transaction, then `SyncJobDispatcher` writes a `sync_jobs` row and adds a BullMQ job. If Redis does not accept the job within three seconds, the row is marked `FAILED` and the caller gets HTTP 503.
3. A worker takes the job. `MarketplaceGateway` loads the store, checks that it is active, decrypts its token, takes a slot from the rate limit and calls the connector.
4. `SyncJobLifecycle` records the result.

### Orders

`order-sync` jobs fetch one order, or the last 30 days page by page. The cursor is saved in the job, so a retry continues where the last attempt stopped. Order lines are matched to local variants by SKU.

- A new order reserves stock. A shipped or delivered order deducts it. A cancelled order releases it.
- Stock rows are locked while they change, so two orders cannot overwrite each other.
- Syncing the same order again changes nothing.
- Changed variants are pushed to every store that lists them.

### Listings

`listing-sync` jobs push the name, prices and stock of one product to one marketplace listing in a single call. Stock is read when the job runs, so a late job still sends the current number. The mapping becomes `SYNCED` only after the marketplace accepted the call; it becomes `FAILED` when the call failed.

## Retries and dead letters

| Result of an attempt | What happens |
| :--- | :--- |
| Success | The `sync_jobs` row becomes `COMPLETED` |
| Rate limit used up | The job is delayed until a slot is free; no attempt is used |
| Timeout, HTTP 429 or 5xx | BullMQ retries after 2, 4, 8 and 16 seconds |
| Fifth failure | A row in `failed_jobs`, a dashboard notification, status `DEAD` |
| Error that cannot succeed (other 4xx, store not connected) | Same as a fifth failure, but at once |

`SYNC_JOB_MAX_ATTEMPTS` and `SYNC_JOB_BACKOFF_MS` change these numbers. A manual retry gives the job a new set of attempts. When Redis no longer has the job, it is rebuilt from the data stored in `failed_jobs`.

Redis must run with `maxmemory-policy noeviction`, as in the Compose files; any other policy may delete queued jobs.

## Rate limit

`ApiQuotaManagerService` keeps one sliding window per seller account in a Redis sorted set. A Lua script checks and takes a slot in one step, so parallel workers and API processes share the limit. The defaults are placeholders: 40 calls per 10 seconds for TikTok, 100 per minute for Shopee and Lazada.

## Webhooks

1. The signature is HMAC-SHA256 over the raw request body with the marketplace's secret. Without a configured secret, every webhook is rejected.
2. The timestamp is part of the signed body and must be within five minutes of the server's clock.
3. The event is inserted into `webhook_events`. A unique index on the idempotency key (event ID, or a hash of the body) drops duplicates.
4. The order job is queued. If that fails, the answer is HTTP 503 and the marketplace can deliver again.

## Connectors

Workers only know the `IMarketplaceConnector` interface: OAuth, `fetchOrders`, `fetchOrder` and `updateListing`. `MarketplaceConnectorResolver` picks the implementation:

- `MARKETPLACE_MODE=sandbox` (default): `SandboxConnector` calls the mock server for all three marketplaces.
- `MARKETPLACE_MODE=live`: the TikTok, Shopee and Lazada connectors. They contain OAuth code only. The other calls throw an error, so nothing is reported as synced.

`MarketplaceApiError.retryable` tells the workers whether another attempt makes sense.

## Security

| Area | Implementation |
| :--- | :--- |
| Login | Passwords hashed with bcrypt, JWT access tokens, refresh tokens |
| Authorization | Permission checks per endpoint, such as `orders:write`; the admin role passes all of them |
| Marketplace tokens | AES-256-GCM; the key comes from `ENCRYPTION_KEY`, or from `JWT_SECRET` when that is not set |
| HTTP | Helmet headers, rate limiting per client, strict input validation |
| Audit | Actions of users are stored with their result |

## Limits

See [Known limits](../README.md#known-limits) in the README.
