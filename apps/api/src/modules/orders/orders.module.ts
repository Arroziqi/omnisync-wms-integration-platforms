import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { OrderSyncService } from './order-sync.service';
import { OrderSyncQueueService } from './order-sync-queue.service';
import { OrderSyncProcessor } from './order-sync.processor';
import { OrderEntity } from '../../database/entities/order.entity';
import { OrderItemEntity } from '../../database/entities/order-item.entity';
import { MarketplaceAccountEntity } from '../../database/entities/marketplace-account.entity';
import { OrderSyncFailureEntity } from '../../database/entities/order-sync-failure.entity';
import { AuthModule } from '../auth/auth.module';
import { MarketplaceModule } from '../marketplace/marketplace.module';
import { ListingSyncModule } from '../listing-sync/listing-sync.module';
import { QueueModule } from '../queue/queue.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      OrderEntity,
      OrderItemEntity,
      MarketplaceAccountEntity,
      OrderSyncFailureEntity,
    ]),
    AuthModule,
    MarketplaceModule,
    ListingSyncModule,
    QueueModule,
  ],
  controllers: [OrdersController],
  providers: [
    OrdersService,
    OrderSyncService,
    OrderSyncQueueService,
    OrderSyncProcessor,
  ],
  exports: [
    OrdersService,
    OrderSyncService,
    OrderSyncQueueService,
  ],
})
export class OrdersModule {}
