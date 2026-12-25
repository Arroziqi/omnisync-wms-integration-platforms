import { createdId, seedId, type Kind } from './ids';
import type {
  Account, DeadJob, DemoData, Inventory, Marketplace, Movement, Order, SyncJob, Variant,
} from './types';
import { SHIPPING_FEE } from './catalog';

export const MAX_ATTEMPTS = 5;
export const ORDER_WAREHOUSE = 'WH-JKT-01';

/** An order as the marketplace would report it. */
export interface MarketplaceOrder {
  accountId: string;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  status: Order['orderStatus'];
  paymentStatus: Order['paymentStatus'];
  placedAt: string;
  lines: { variantId: string; quantity: number }[];
}

const EMPTY: () => DemoData = () => ({
  roles: [], permissions: [], users: [], accounts: [], warehouses: [], products: [], variants: [],
  mappings: [], inventories: [], movements: [], orders: [], items: [], failures: [], jobs: [],
  deadJobs: [], events: [], deliveries: [], notifications: [], audits: [],
});

/** In-memory tables, plus the write rules the seed and the backend share. */
export class DemoStore {
  readonly data = EMPTY();
  /** Orders OmniSync has not imported yet, by order number. */
  readonly notImported = new Map<string, MarketplaceOrder>();

  private readonly seeded: Partial<Record<Kind, number>> = {};
  private created = 0;
  private isSeeding = true;

  finishSeeding() {
    this.isSeeding = false;
  }

  nextId(kind: Kind): string {
    if (!this.isSeeding) return createdId(++this.created);
    const n = (this.seeded[kind] ?? 0) + 1;
    this.seeded[kind] = n;
    return seedId(kind, n);
  }

  account(id: string): Account {
    return this.data.accounts.find((a) => a.id === id)!;
  }

  accountOn(marketplace: Marketplace): Account {
    return this.data.accounts.find((a) => a.marketplace === marketplace)!;
  }

  variant(id: string): Variant | undefined {
    return this.data.variants.find((v) => v.id === id);
  }

  stock(warehouseId: string, variantId: string): Inventory | undefined {
    return this.data.inventories.find(
      (i) => i.warehouseId === warehouseId && i.variantId === variantId,
    );
  }

  /** Changes a stock level and writes the movement, as the API does in one transaction. */
  moveStock(
    at: string,
    move: Pick<Movement, 'warehouseId' | 'variantId' | 'type' | 'quantityDelta'> &
      Partial<Pick<Movement, 'referenceId' | 'description' | 'userId'>>,
  ): Inventory {
    let row = this.stock(move.warehouseId, move.variantId);
    if (!row) {
      row = {
        id: this.nextId('inventory'), warehouseId: move.warehouseId, variantId: move.variantId,
        quantity: 0, reserved: 0, available: 0, createdAt: at, updatedAt: at,
      };
      this.data.inventories.push(row);
    }
    const previousQuantity = row.quantity;
    row.quantity += move.quantityDelta;
    row.available = row.quantity - row.reserved;
    row.updatedAt = at;
    this.data.movements.push({
      referenceId: null, description: null, userId: null, ...move,
      id: this.nextId('movement'), previousQuantity, newQuantity: row.quantity, createdAt: at,
    });
    return row;
  }

  /** Saves a marketplace order: open orders reserve stock, shipped ones deduct it. */
  importOrder(source: MarketplaceOrder, at: string): Order {
    const id = this.nextId('order');
    const warehouse = this.data.warehouses.find((w) => w.code === ORDER_WAREHOUSE)!;
    let total = SHIPPING_FEE;

    for (const { variantId, quantity } of source.lines) {
      const variant = this.variant(variantId)!;
      const product = this.data.products.find((p) => p.id === variant.productId)!;
      const subtotal = Number(variant.price) * quantity;
      total += subtotal;
      this.data.items.push({
        id: this.nextId('item'), orderId: id, productVariantId: variantId,
        productName: `${product.name} — ${variant.variantName}`, quantity,
        price: variant.price, subtotal: subtotal.toFixed(2),
      });

      if (source.status === 'pending') {
        const row = this.moveStock(at, {
          warehouseId: warehouse.id, variantId, type: 'adjustment', quantityDelta: 0,
          referenceId: source.orderNumber,
          description: `Reserved ${quantity} stock units for Order #${source.orderNumber}`,
        });
        row.reserved += quantity;
        row.available = row.quantity - row.reserved;
      } else if (source.status !== 'cancelled') {
        this.moveStock(at, {
          warehouseId: warehouse.id, variantId, type: 'adjustment', quantityDelta: -quantity,
          referenceId: source.orderNumber,
          description: `Shipped / Deducted ${quantity} units for Order #${source.orderNumber}`,
        });
      }
    }

    const order: Order = {
      id, marketplaceAccountId: source.accountId, orderNumber: source.orderNumber,
      customerName: source.customerName, customerPhone: source.customerPhone,
      customerAddress: source.customerAddress, orderStatus: source.status,
      paymentStatus: source.paymentStatus, totalAmount: total.toFixed(2), currency: 'IDR',
      marketplaceCreatedAt: source.placedAt, createdAt: at, updatedAt: at, deletedAt: null,
    };
    this.data.orders.push(order);
    this.notImported.delete(source.orderNumber);
    return order;
  }

  addJob(
    at: string,
    job: Pick<SyncJob, 'marketplaceAccountId' | 'jobType'> & Partial<SyncJob>,
  ): SyncJob {
    const id = this.nextId('job');
    const row: SyncJob = {
      orderNumber: null, status: 'pending', attemptCount: 0, maxAttempts: MAX_ATTEMPTS,
      processingTimeMs: null, errorMessage: null, completedAt: null, createdAt: at, updatedAt: at,
      ...job, id, bullJobId: id, marketplace: this.account(job.marketplaceAccountId).marketplace,
    };
    this.data.jobs.push(row);
    return row;
  }

  /** Dead-letters a job and raises the alert. A job that dies again reuses its row. */
  bury(job: SyncJob, error: string, attempts: number, at: string, jobData = {}): DeadJob {
    Object.assign(job, { status: 'dead', errorMessage: error, attemptCount: attempts, updatedAt: at });

    let dead = this.data.deadJobs.find((d) => d.bullJobId === job.bullJobId);
    if (!dead) {
      dead = {
        id: this.nextId('deadJob'), bullJobId: job.bullJobId, syncJobId: job.id,
        queueName: job.jobType === 'listing_sync' ? 'listing-sync' : 'order-sync',
        marketplaceAccountId: job.marketplaceAccountId, marketplace: job.marketplace,
        orderNumber: job.orderNumber, finalError: error, totalAttempts: attempts, status: 'dead',
        jobData: {
          syncJobId: job.id, accountId: job.marketplaceAccountId, marketplace: job.marketplace,
          ...(job.orderNumber && { orderNumber: job.orderNumber }), ...jobData,
        },
        retriedAt: null, createdAt: at, updatedAt: at,
      };
      this.data.deadJobs.push(dead);
    }
    Object.assign(dead, {
      status: 'dead', finalError: error, totalAttempts: attempts, retriedAt: null, updatedAt: at,
    });

    const { marketplace, orderNumber } = job;
    this.data.notifications.push({
      id: this.nextId('notification'), userId: null, type: 'dlq_alert', severity: 'critical',
      title: `Sync Job Permanently Failed — ${marketplace}`,
      message:
        `Sync job stopped after ${attempts} attempt${attempts === 1 ? '' : 's'}. ` +
        `Marketplace: ${marketplace}${orderNumber ? `, Order: ${orderNumber}` : ''}. Error: ${error}`,
      isRead: false, resourceType: 'failed_job', resourceId: dead.id,
      metadata: {
        marketplace, marketplaceAccountId: job.marketplaceAccountId, orderNumber,
        totalAttempts: attempts, error,
      },
      readAt: null, dismissedAt: null, createdAt: at, updatedAt: at,
    });
    return dead;
  }
}
