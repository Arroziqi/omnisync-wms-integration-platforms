# Using the dashboard

The [live demo](https://omnisync-wms-integration-platforms.vercel.app/demo) has the same screens with sample data.

## Stores

**Integrations** lists the connected stores. *Connect* starts an OAuth flow; in sandbox mode the mock server approves it at once. New stores import the orders of the last 30 days.

- **Active:** jobs run for this store. Tokens that expire within 24 hours are refreshed by an hourly check.
- **Expired:** the token could not be refreshed in time. Connect the store again.
- **Disconnected:** a user removed the store, or a signed deauthorization webhook arrived. Jobs for it go straight to the dead letters.

## Products and listings

A product has variants, and is linked to a marketplace listing by the listing's ID. Every change of name, price or stock queues an update for each linked listing. The status of a listing is `PENDING` while its job waits, `SYNCED` after the marketplace accepted it, and `FAILED` otherwise.

## Stock

Each warehouse row has a quantity, a reserved part and what is available. *Adjust* and *Transfer* change the quantity and write a stock movement. The sum of the available stock of all active warehouses is what the stores see, never below zero.

## Orders

Orders arrive through webhooks or a sync. *Resync* on an order fetches it again. An order that failed inside a bulk sync appears in the list of failed orders, where it can be retried on its own.

A new order reserves stock in the default warehouse. If the product has no stock record there, nothing is reserved and the API logs a warning.

## Failed jobs

**Queue & DLQ** shows the queue counters and the jobs that gave up.

1. Read the error. "HTTP 503" or a timeout is usually temporary; "reconnect the store" needs a new connection first.
2. *Retry* puts the job back with five new attempts.
3. *Discard* closes it without another attempt.

If Redis is not reachable, the page says so and a retry returns an error; nothing is marked as retried.

## Records

- **Webhooks:** every accepted event, with its processing result.
- **Audit log:** who did what, when, and whether it worked.
- **Notifications:** dead jobs and store problems.
