import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { InventoryEntity } from '../../database/entities/inventory.entity';
import { MarketplaceProductEntity } from '../../database/entities/marketplace-product.entity';
import { ProductVariantEntity } from '../../database/entities/product-variant.entity';
import { ProductEntity } from '../../database/entities/product.entity';
import { MarketplaceModule } from '../marketplace/marketplace.module';
import { QueueModule } from '../queue/queue.module';
import { ListingSyncQueueService } from './listing-sync-queue.service';
import { ListingSyncProcessor } from './listing-sync.processor';
import { ListingSyncService } from './listing-sync.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      MarketplaceProductEntity,
      ProductEntity,
      ProductVariantEntity,
      InventoryEntity,
    ]),
    MarketplaceModule,
    QueueModule,
  ],
  providers: [ListingSyncService, ListingSyncQueueService, ListingSyncProcessor],
  exports: [ListingSyncQueueService],
})
export class ListingSyncModule {}
