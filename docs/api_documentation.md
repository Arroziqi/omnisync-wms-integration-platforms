# API and database

## REST API

All paths start with `/api/v1`, except `GET /health`. Requests need `Authorization: Bearer <access_token>` unless the table says public. "Permission" is the key that the user's role must hold; the admin role passes every check.

### Login

| Endpoint | Body | Notes |
| :--- | :--- | :--- |
| `POST /auth/login` | `email`, `password` | Public. Returns `access_token` and `refresh_token` |
| `POST /auth/refresh-token` | `refresh_token` | Public. Returns a new `access_token` |
| `POST /auth/logout` | `refresh_token` | Revokes the refresh token |
| `GET /auth/me` | | Current user with permissions |

### Users and roles

| Endpoint | Permission |
| :--- | :--- |
| `GET /users`, `GET /users/:id` | `users:read` |
| `POST /users`, `PATCH /users/:id` | `users:write` |
| `DELETE /users/:id` | `users:delete` |
| `GET /roles`, `GET /roles/permissions`, `GET /roles/:id/permissions` | `roles:read` |
| `POST /roles`, `POST /roles/:id/permissions` | `roles:write` |

### Stores

| Endpoint | Permission | Notes |
| :--- | :--- | :--- |
| `GET /marketplace-accounts` | `marketplace:read` | Never returns tokens |
| `POST /marketplace-accounts/connect` | `marketplace:write` | Body: `marketplace` (`tiktok`, `shopee`, `lazada`). Returns the OAuth address |
| `GET /marketplace-accounts/oauth/callback` | public | Checks the OAuth `state`, saves the store, redirects to the dashboard |
| `POST /marketplace-accounts/:id/refresh-token` | `marketplace:write` | |
| `DELETE /marketplace-accounts/:id` | `marketplace:write` | Disconnects the store |
| `GET /marketplace-accounts/:id/health` | `marketplace:read` | Calls the marketplace |

### Products

| Endpoint | Permission | Notes |
| :--- | :--- | :--- |
| `GET /products`, `GET /products/:id` | `products:read` | |
| `POST /products` | `products:write` | `sku`, `name`, optional `variants` |
| `PATCH /products/:id`, `DELETE /products/:id` | `products:write` | An edit queues a listing update |
| `POST /products/:id/variants`, `PATCH /products/variants/:id` | `products:write` | |
| `POST /products/mapping` | `products:write` | Links a product to a marketplace listing |
| `POST /products/:id/sync` | `products:write` | Queues an update of all its listings |

### Inventory

| Endpoint | Permission | Notes |
| :--- | :--- | :--- |
| `GET /inventory`, `GET /inventory/movements`, `GET /inventory/warehouses` | `inventory:read` | |
| `POST /inventory/adjust` | `inventory:write` | `warehouseId`, `variantId`, `quantityDelta` |
| `POST /inventory/transfer` | `inventory:write` | `fromWarehouseId`, `toWarehouseId`, `variantId`, `quantity` |
| `POST /inventory/warehouses`, `PATCH` and `DELETE /inventory/warehouses/:id` | `inventory:write` | |

### Orders

| Endpoint | Permission | Notes |
| :--- | :--- | :--- |
| `GET /orders`, `GET /orders/:id`, `GET /orders/failed` | `orders:read` | |
| `POST /orders/sync-all` | `orders:write` | One bulk job per active store |
| `POST /orders/:id/resync` | `orders:write` | |
| `POST /orders/failed/:id/resync`, `POST /orders/failed/bulk-resync` | `orders:write` | |

### Queue

| Endpoint | Permission | Notes |
| :--- | :--- | :--- |
| `GET /queue/stats` | `sync:read` | Counters of both queues; `redisAvailable` is false when Redis is down |
| `GET /queue/failed-jobs` | `sync:read` | Filters: `marketplace`, `status` |
| `POST /queue/retry/:jobId` | `sync:write` | Puts a dead job back with new attempts |
| `DELETE /queue/failed-jobs/:id` | `sync:write` | Discards a dead job |

### Webhooks

| Endpoint | Access | Notes |
| :--- | :--- | :--- |
| `POST /webhooks/tiktok`, `/shopee`, `/lazada` | signature | Hex HMAC-SHA256 of the raw body in `x-tiktok-signature`, `authorization` (Shopee) or `x-lazada-signature` |
| `POST /webhooks/deauthorization` | signature | Header `x-webhook-signature` |
| `GET /webhooks`, `GET /webhooks/:id/logs` | `orders:read` | |
| `POST /webhooks/simulate` | `orders:write` | Signs a test event itself and runs it through the same checks |

### Monitoring and records

These need a login but no particular permission: `GET /monitoring/dashboard`, `/monitoring/sync-stats`, `/monitoring/marketplace-stats`, `/monitoring/webhook-stats`, `GET /audit-logs`, `GET /notifications`, `PATCH /notifications/:id/read`, `PATCH /notifications/read-all`, `DELETE /notifications/:id`.

## Database

The TypeORM entities in `apps/api/src/database/entities` are the source of truth. Primary keys are UUIDs.

| Table | Content | Unique |
| :--- | :--- | :--- |
| `users`, `roles`, `permissions`, `role_permissions`, `refresh_tokens` | Accounts and access; refresh tokens are stored as hashes | `email`, role `name`, permission `key` |
| `marketplace_accounts` | Connected stores with encrypted tokens | marketplace + seller ID |
| `oauth_states` | Open OAuth requests | `state` |
| `products`, `product_variants` | Catalog; stock and prices belong to variants | `sku`, `variant_sku` |
| `marketplace_products` | Link between a product and a listing, with `sync_status` and `last_synced_at` | store + listing + variant |
| `warehouses`, `inventories` | `quantity`, `reserved` and `available` per warehouse and variant | warehouse + variant |
| `inventory_movements` | History of stock changes | |
| `orders`, `order_items` | Imported orders | `order_number`, across all marketplaces |
| `order_sync_failures` | Orders that failed inside a bulk sync | |
| `sync_jobs` | One row per queued job, with status and attempts | |
| `failed_jobs` | Dead letters, with the data needed to run the job again | |
| `webhook_events`, `webhook_delivery_logs` | Accepted events and their processing | marketplace + idempotency key |
| `audit_logs`, `notifications` | Records for users | |

```text
marketplace_accounts ─┬─< marketplace_products >── products ──< product_variants
                      ├─< orders ──< order_items >──────────────────┤
                      └─< sync_jobs, failed_jobs                    │
                                       warehouses ──< inventories >─┘
```
