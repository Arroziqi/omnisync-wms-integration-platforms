import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import { OrderEntity, OrderStatus, PaymentStatus } from '../../database/entities/order.entity';
import { OrderItemEntity } from '../../database/entities/order-item.entity';
import { ProductVariantEntity } from '../../database/entities/product-variant.entity';
import { InventoryEntity } from '../../database/entities/inventory.entity';
import { InventoryMovementEntity, MovementType } from '../../database/entities/inventory-movement.entity';
import { WarehouseEntity } from '../../database/entities/warehouse.entity';
import { OrderSyncFailureEntity, SyncFailureStatus } from '../../database/entities/order-sync-failure.entity';
import { ListingSyncQueueService } from '../listing-sync/listing-sync-queue.service';
import { ExternalOrder } from '../marketplace/interfaces/marketplace-connector.interface';
import { MarketplaceGateway } from '../marketplace/marketplace-gateway.service';

const HISTORY_DAYS = 30;

@Injectable()
export class OrderSyncService {
  private readonly logger = new Logger(OrderSyncService.name);

  constructor(
    @InjectRepository(OrderSyncFailureEntity)
    private readonly failureRepo: Repository<OrderSyncFailureEntity>,
    private readonly dataSource: DataSource,
    private readonly gateway: MarketplaceGateway,
    private readonly listingQueue: ListingSyncQueueService,
  ) {}

  /** Fetches one order and saves it. Throws on any failure so the job is retried. */
  async syncOrder(accountId: string, orderNumber: string): Promise<void> {
    const order = await this.gateway.call(accountId, (connector, store) =>
      connector.fetchOrder(store, orderNumber),
    );
    await this.saveOrder(accountId, order);
  }

  /**
   * Fetches the last 30 days page by page. One bad order does not stop the rest:
   * it is recorded in order_sync_failures, where it can be retried on its own.
   */
  async syncRecentOrders(
    accountId: string,
    startCursor?: string | null,
    onPageDone?: (nextCursor: string) => Promise<void>,
  ): Promise<void> {
    const since = new Date(Date.now() - HISTORY_DAYS * 24 * 60 * 60 * 1000);
    let cursor = startCursor ?? null;

    do {
      const page = await this.gateway.call(accountId, (connector, store) =>
        connector.fetchOrders(store, { since, cursor }),
      );
      for (const order of page.orders) {
        try {
          await this.saveOrder(accountId, order);
        } catch (err) {
          this.logger.error(`Order ${order.orderNumber} was not saved: ${err.message}`);
          await this.recordFailure(accountId, order, err.message);
        }
      }
      cursor = page.nextCursor;
      if (cursor) await onPageDone?.(cursor);
    } while (cursor);
  }

  /** Saves the order and its stock changes, then pushes the new stock to every store. */
  private async saveOrder(accountId: string, order: ExternalOrder): Promise<void> {
    const changedVariantIds = await this.syncSingleOrder(accountId, order);
    await this.resolveFailure(accountId, order.orderNumber);
    await this.listingQueue.enqueueForVariants(changedVariantIds);
  }

  /**
   * Records a failed synchronization in the database.
   */
  private async recordFailure(
    accountId: string,
    extOrder: ExternalOrder,
    errorMessage: string,
  ): Promise<void> {
    const orderNumber = extOrder.orderNumber;
    const customerName = extOrder.customerName || 'Unknown';

    let failure = await this.failureRepo.findOne({
      where: { marketplaceAccountId: accountId, orderNumber },
    });

    if (failure) {
      failure.errorMessage = errorMessage;
      failure.status = SyncFailureStatus.FAILED;
      failure.retryCount += 1;
      await this.failureRepo.save(failure);
      this.logger.warn(
        `[SYNC-FAILURE] Updated sync failure log for Order ${orderNumber}. Retry count: ${failure.retryCount}`,
      );
    } else {
      failure = this.failureRepo.create({
        marketplaceAccountId: accountId,
        orderNumber,
        customerName,
        errorMessage,
        status: SyncFailureStatus.FAILED,
        retryCount: 0,
      });
      await this.failureRepo.save(failure);
      this.logger.error(
        `[SYNC-FAILURE] Logged new order sync failure for Order ${orderNumber}: ${errorMessage}`,
      );
    }
  }

  /** A retry that failed for good puts the order back on the list of failed orders. */
  async reopenFailure(accountId: string, orderNumber: string, errorMessage: string): Promise<void> {
    await this.failureRepo.update(
      { marketplaceAccountId: accountId, orderNumber, status: SyncFailureStatus.RETRYING },
      { status: SyncFailureStatus.FAILED, errorMessage },
    );
  }

  /**
   * Marks a previously failed sync log as resolved or deletes it.
   */
  private async resolveFailure(accountId: string, orderNumber: string): Promise<void> {
    const failure = await this.failureRepo.findOne({
      where: { marketplaceAccountId: accountId, orderNumber },
    });

    if (failure) {
      await this.failureRepo.remove(failure);
      this.logger.log(
        `[SYNC-FAILURE] Resolved sync failure for Order ${orderNumber}. Log entry cleared.`,
      );
    }
  }

  /**
   * Transforms and syncs a single order payload into our local DB, using transactions to maintain stock logic.
   */
  private async syncSingleOrder(accountId: string, extOrder: ExternalOrder): Promise<string[]> {
    const orderNumber = extOrder.orderNumber;

    return this.dataSource.transaction(async (manager) => {
      // 1. Check for duplicate/existing order
      let order = await manager.findOne(OrderEntity, {
        where: { orderNumber },
        relations: { items: true },
      });

      const oldStatus = order ? order.orderStatus : null;
      const newStatus = extOrder.status as OrderStatus;

      // Prepare order header data
      const orderData = {
        marketplaceAccountId: accountId,
        orderNumber,
        customerName: extOrder.customerName,
        customerPhone: extOrder.customerPhone,
        customerAddress: extOrder.customerAddress,
        orderStatus: newStatus,
        paymentStatus: extOrder.paymentStatus as PaymentStatus,
        totalAmount: extOrder.totalAmount,
        currency: extOrder.currency || 'IDR',
        marketplaceCreatedAt: new Date(extOrder.createdAt),
      };

      if (order) {
        // IDEMPOTENT UPDATE: Update order details
        Object.assign(order, orderData);
        order = await manager.save(OrderEntity, order);
        this.logger.log(`[SYNC] Order ${orderNumber} already exists. Updated status from "${oldStatus}" to "${newStatus}".`);
      } else {
        // INSERT NEW ORDER
        const newOrder = manager.create(OrderEntity, orderData);
        order = await manager.save(OrderEntity, newOrder);
        this.logger.log(`[SYNC] Created new order ${orderNumber} with status "${newStatus}".`);

        // Create order items
        const variantIds = await this.findVariantIds(manager, extOrder);
        const itemsToCreate = [];
        for (const extItem of extOrder.items) {
          const item = manager.create(OrderItemEntity, {
            orderId: order.id,
            productVariantId: variantIds.get(extItem.sku) ?? null,
            productName: extItem.productName,
            quantity: extItem.quantity,
            price: extItem.price,
            subtotal: extItem.price * extItem.quantity,
          });
          itemsToCreate.push(item);
        }
        await manager.save(OrderItemEntity, itemsToCreate);
        order.items = itemsToCreate;
      }

      // 2. STOCK RESERVATION / INVENTORY INTEGRATION LOGIC
      return this.handleInventoryStockTransition(manager, order, oldStatus, newStatus);
    });
  }

  /**
   * Transitions inventory stock locks/reservations based on order status change.
   */
  private async handleInventoryStockTransition(
    manager: EntityManager,
    order: OrderEntity,
    oldStatus: OrderStatus | null,
    newStatus: OrderStatus,
  ): Promise<string[]> {
    const changedVariantIds: string[] = [];
    // We synchronize inventory with default warehouse WH-JKT-01 if it exists, or fall back to the first warehouse found.
    let warehouse = await manager.findOne(WarehouseEntity, { where: { code: 'WH-JKT-01' } });
    if (!warehouse) {
      warehouse = await manager.findOne(WarehouseEntity, {});
    }
    if (!warehouse) {
      this.logger.warn(`No warehouse facilities found in system. Skipping stock reservation logic.`);
      return changedVariantIds;
    }

    for (const item of order.items) {
      if (!item.productVariantId) continue;

      // Lock the row so two orders for the same item cannot overwrite each other's change
      const inventory = await manager.findOne(InventoryEntity, {
        where: { warehouseId: warehouse.id, variantId: item.productVariantId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!inventory) {
        this.logger.warn(
          `Order ${order.orderNumber}: ${item.productName} has no stock record in ${warehouse.code}; nothing reserved.`,
        );
        continue;
      }
      const availableBefore = inventory.available;

      // Stock logic state machine
      if (oldStatus === null) {
        // A: Brand new order
        if (newStatus === OrderStatus.PENDING || newStatus === OrderStatus.SHIPPED || newStatus === OrderStatus.DELIVERED) {
          // Reserve the stock
          inventory.reserved += item.quantity;
          inventory.available = inventory.quantity - inventory.reserved;
          await manager.save(InventoryEntity, inventory);

          // Log reservation movement
          await manager.save(
            InventoryMovementEntity,
            manager.create(InventoryMovementEntity, {
              warehouseId: warehouse.id,
              variantId: item.productVariantId,
              type: MovementType.ADJUSTMENT,
              quantityDelta: 0, // reserved, not deducted yet
              previousQuantity: inventory.quantity,
              newQuantity: inventory.quantity,
              referenceId: order.orderNumber,
              description: `Reserved ${item.quantity} stock units for Order #${order.orderNumber}`,
            }),
          );
        }

        if (newStatus === OrderStatus.SHIPPED || newStatus === OrderStatus.DELIVERED) {
          // Deduct physical inventory (shipment out)
          const prevQty = inventory.quantity;
          inventory.quantity -= item.quantity;
          inventory.reserved -= item.quantity;
          inventory.available = inventory.quantity - inventory.reserved;
          await manager.save(InventoryEntity, inventory);

          // Log deduction movement
          await manager.save(
            InventoryMovementEntity,
            manager.create(InventoryMovementEntity, {
              warehouseId: warehouse.id,
              variantId: item.productVariantId,
              type: MovementType.ADJUSTMENT,
              quantityDelta: -item.quantity,
              previousQuantity: prevQty,
              newQuantity: inventory.quantity,
              referenceId: order.orderNumber,
              description: `Shipped / Deducted ${item.quantity} units for Order #${order.orderNumber}`,
            }),
          );
        }
      } else {
        // B: Existing order transitioning statuses
        const isReservedAlready = oldStatus === OrderStatus.PENDING;

        if (isReservedAlready && newStatus === OrderStatus.CANCELLED) {
          // Release reservation
          inventory.reserved -= item.quantity;
          inventory.available = inventory.quantity - inventory.reserved;
          await manager.save(InventoryEntity, inventory);

          await manager.save(
            InventoryMovementEntity,
            manager.create(InventoryMovementEntity, {
              warehouseId: warehouse.id,
              variantId: item.productVariantId,
              type: MovementType.ADJUSTMENT,
              quantityDelta: 0,
              previousQuantity: inventory.quantity,
              newQuantity: inventory.quantity,
              referenceId: order.orderNumber,
              description: `Released ${item.quantity} reserved units (Order #${order.orderNumber} Cancelled)`,
            }),
          );
        } else if (isReservedAlready && (newStatus === OrderStatus.SHIPPED || newStatus === OrderStatus.DELIVERED)) {
          // Commit reservation: deduct physical stock
          const prevQty = inventory.quantity;
          inventory.quantity -= item.quantity;
          inventory.reserved -= item.quantity;
          inventory.available = inventory.quantity - inventory.reserved;
          await manager.save(InventoryEntity, inventory);

          await manager.save(
            InventoryMovementEntity,
            manager.create(InventoryMovementEntity, {
              warehouseId: warehouse.id,
              variantId: item.productVariantId,
              type: MovementType.ADJUSTMENT,
              quantityDelta: -item.quantity,
              previousQuantity: prevQty,
              newQuantity: inventory.quantity,
              referenceId: order.orderNumber,
              description: `Committed reservation: Shipped ${item.quantity} units for Order #${order.orderNumber}`,
            }),
          );
        }
      }

      if (inventory.available !== availableBefore) changedVariantIds.push(item.productVariantId);
    }

    return changedVariantIds;
  }

  /** Matches order lines to local variants by SKU. Unknown SKUs are kept without a link. */
  private async findVariantIds(
    manager: EntityManager,
    order: ExternalOrder,
  ): Promise<Map<string, string>> {
    const variants = await manager.find(ProductVariantEntity, {
      where: { variantSku: In(order.items.map((i) => i.sku)) },
    });
    return new Map(variants.map((v) => [v.variantSku, v.id]));
  }
}
