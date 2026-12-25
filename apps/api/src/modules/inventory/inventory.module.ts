import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';
import { WarehouseEntity } from '../../database/entities/warehouse.entity';
import { InventoryEntity } from '../../database/entities/inventory.entity';
import { InventoryMovementEntity } from '../../database/entities/inventory-movement.entity';
import { ProductVariantEntity } from '../../database/entities/product-variant.entity';
import { RoleEntity } from '../../database/entities/role.entity';
import { RolePermissionEntity } from '../../database/entities/role-permission.entity';
import { AuthModule } from '../auth/auth.module';
import { ListingSyncModule } from '../listing-sync/listing-sync.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      WarehouseEntity,
      InventoryEntity,
      InventoryMovementEntity,
      ProductVariantEntity,
      RoleEntity,
      RolePermissionEntity,
    ]),
    AuthModule,
    ListingSyncModule,
  ],
  controllers: [InventoryController],
  providers: [InventoryService],
  exports: [InventoryService],
})
export class InventoryModule {}
