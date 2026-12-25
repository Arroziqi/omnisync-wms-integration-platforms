import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { InventoryEntity } from '../../database/entities/inventory.entity';
import {
  MarketplaceProductEntity,
  SyncStatus,
} from '../../database/entities/marketplace-product.entity';
import { ProductEntity } from '../../database/entities/product.entity';
import { MarketplaceApiError } from '../marketplace/marketplace-api.error';
import { MarketplaceGateway } from '../marketplace/marketplace-gateway.service';
import { QuotaExceededError } from '../queue/api-quota-manager.service';

/** Pushes the current name, prices and stock of a product to one marketplace listing. */
@Injectable()
export class ListingSyncService {
  constructor(
    @InjectRepository(MarketplaceProductEntity)
    private readonly mappingRepo: Repository<MarketplaceProductEntity>,
    @InjectRepository(ProductEntity)
    private readonly productRepo: Repository<ProductEntity>,
    @InjectRepository(InventoryEntity)
    private readonly inventoryRepo: Repository<InventoryEntity>,
    private readonly gateway: MarketplaceGateway,
  ) {}

  /** The listing is marked SYNCED only after the marketplace confirmed the update. */
  async pushListing(mappingId: string): Promise<void> {
    const mapping = await this.mappingRepo.findOne({ where: { id: mappingId } });
    if (!mapping) throw new MarketplaceApiError(`Listing mapping ${mappingId} not found`, false);

    try {
      const product = await this.productRepo.findOne({
        where: { id: mapping.productId },
        relations: { variants: true },
      });
      if (!product) throw new MarketplaceApiError(`Product ${mapping.productId} not found`, false);

      // Read at run time, not at enqueue time, so a late job still sends current stock.
      const stock = await this.availableStock(product.variants.map((v) => v.id));

      await this.gateway.call(mapping.marketplaceAccountId, (connector, store) =>
        connector.updateListing(store, {
          listingId: mapping.marketplaceProductId,
          name: product.name,
          description: product.description,
          items: product.variants.map((v) => ({
            sku: v.variantSku,
            price: Number(v.price),
            stock: stock.get(v.id) ?? 0,
          })),
        }),
      );
    } catch (err) {
      // Waiting for quota is not a failure; the listing stays PENDING.
      if (!(err instanceof QuotaExceededError)) {
        await this.mappingRepo.update({ id: mappingId }, { syncStatus: SyncStatus.FAILED });
      }
      throw err;
    }

    await this.mappingRepo.update(
      { id: mappingId },
      { syncStatus: SyncStatus.SYNCED, lastSyncedAt: new Date() },
    );
  }

  /** Sellable units per variant, summed over active warehouses. */
  private async availableStock(variantIds: string[]): Promise<Map<string, number>> {
    const totals = new Map<string, number>();
    if (variantIds.length === 0) return totals;
    const rows = await this.inventoryRepo.find({
      where: { variantId: In(variantIds) },
      relations: { warehouse: true },
    });
    for (const row of rows) {
      if (!row.warehouse?.isActive) continue;
      totals.set(row.variantId, (totals.get(row.variantId) ?? 0) + row.available);
    }
    for (const [id, total] of totals) totals.set(id, Math.max(0, total));
    return totals;
  }
}
