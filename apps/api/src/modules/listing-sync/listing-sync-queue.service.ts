import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  MarketplaceProductEntity,
  SyncStatus,
} from '../../database/entities/marketplace-product.entity';
import { ProductVariantEntity } from '../../database/entities/product-variant.entity';
import { SyncJobType } from '../../database/entities/sync-job.entity';
import { LISTING_SYNC_QUEUE } from '../queue/queue.constants';
import { SyncJobDispatcher } from '../queue/sync-job-dispatcher.service';

/**
 * Queues one job per marketplace listing, so a failing store does not hold back
 * or repeat the others.
 *
 * Call it after the database transaction has committed. It does not throw when
 * the queue is down: the caller's change is already saved, and the listing shows
 * up as FAILED until someone syncs it again.
 */
@Injectable()
export class ListingSyncQueueService {
  private readonly logger = new Logger(ListingSyncQueueService.name);

  constructor(
    @InjectRepository(MarketplaceProductEntity)
    private readonly mappingRepo: Repository<MarketplaceProductEntity>,
    @InjectRepository(ProductVariantEntity)
    private readonly variantRepo: Repository<ProductVariantEntity>,
    private readonly dispatcher: SyncJobDispatcher,
  ) {}

  async enqueueForVariants(variantIds: string[]): Promise<void> {
    if (variantIds.length === 0) return;
    const variants = await this.variantRepo.find({ where: { id: In(variantIds) } });
    for (const productId of new Set(variants.map((v) => v.productId))) {
      await this.enqueueForProduct(productId);
    }
  }

  async enqueueForProduct(productId: string): Promise<void> {
    const mappings = await this.mappingRepo.find({
      where: { productId },
      relations: { marketplaceAccount: true },
    });
    for (const mapping of mappings) {
      // Disconnected stores are soft-deleted, which leaves the relation empty.
      if (mapping.marketplaceAccount) await this.enqueue(mapping);
    }
  }

  private async enqueue(mapping: MarketplaceProductEntity): Promise<void> {
    await this.mappingRepo.update({ id: mapping.id }, { syncStatus: SyncStatus.PENDING });
    try {
      await this.dispatcher.dispatch({
        queue: LISTING_SYNC_QUEUE,
        jobType: SyncJobType.LISTING_SYNC,
        accountId: mapping.marketplaceAccountId,
        marketplace: mapping.marketplaceAccount.marketplace,
        payload: { mappingId: mapping.id },
      });
    } catch (err) {
      this.logger.error(`Listing ${mapping.marketplaceProductId} was not queued: ${err}`);
      await this.mappingRepo.update({ id: mapping.id }, { syncStatus: SyncStatus.FAILED });
    }
  }
}
