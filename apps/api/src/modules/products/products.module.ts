import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';
import { ProductEntity } from '../../database/entities/product.entity';
import { ProductVariantEntity } from '../../database/entities/product-variant.entity';
import { MarketplaceProductEntity } from '../../database/entities/marketplace-product.entity';
import { AuthModule } from '../auth/auth.module';
import { ListingSyncModule } from '../listing-sync/listing-sync.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ProductEntity,
      ProductVariantEntity,
      MarketplaceProductEntity,
    ]),
    AuthModule,
    ListingSyncModule,
  ],
  controllers: [ProductsController],
  providers: [
    ProductsService,
  ],
  exports: [
    ProductsService,
  ],
})
export class ProductsModule {}
