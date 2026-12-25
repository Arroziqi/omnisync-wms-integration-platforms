/** Pulls orders from a marketplace into the WMS. */
export const ORDER_SYNC_QUEUE = 'order-sync';

/** Pushes product details, prices and stock to a marketplace listing. */
export const LISTING_SYNC_QUEUE = 'listing-sync';

export const SYNC_QUEUES = [ORDER_SYNC_QUEUE, LISTING_SYNC_QUEUE] as const;
export type SyncQueueName = (typeof SYNC_QUEUES)[number];
