import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { QueueModule } from '../queue/queue.module';
import { MarketplaceAccountEntity } from '../../database/entities/marketplace-account.entity';
import { OAuthStateEntity } from '../../database/entities/oauth-state.entity';
import { EncryptionService } from './encryption.service';
import { TikTokConnectorService } from './connectors/tiktok-connector.service';
import { ShopeeConnectorService } from './connectors/shopee-connector.service';
import { LazadaConnectorService } from './connectors/lazada-connector.service';
import { MarketplaceConnectorResolver } from './marketplace-connector.resolver';
import { MarketplaceGateway } from './marketplace-gateway.service';
import { MarketplaceService } from './marketplace.service';
import { MarketplaceController } from './marketplace.controller';
import { WebhooksController } from './webhooks.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([MarketplaceAccountEntity, OAuthStateEntity]),
    AuthModule,
    QueueModule,
  ],
  controllers: [MarketplaceController, WebhooksController],
  providers: [
    EncryptionService,
    TikTokConnectorService,
    ShopeeConnectorService,
    LazadaConnectorService,
    MarketplaceConnectorResolver,
    MarketplaceGateway,
    MarketplaceService,
  ],
  exports: [MarketplaceService, MarketplaceGateway, EncryptionService, MarketplaceConnectorResolver],
})
export class MarketplaceModule {}
