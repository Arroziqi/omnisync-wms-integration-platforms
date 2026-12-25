import { sampleStores } from '@omnisync-workspace/mock-marketplace';
import { DataSource } from 'typeorm';
import { EncryptionService } from '../modules/marketplace/encryption.service';
import { InventoryEntity } from './entities/inventory.entity';
import {
  AccountStatus,
  MarketplaceAccountEntity,
  MarketplaceType,
} from './entities/marketplace-account.entity';
import { MarketplaceProductEntity } from './entities/marketplace-product.entity';
import { ProductVariantEntity } from './entities/product-variant.entity';
import { ProductEntity, ProductStatus } from './entities/product.entity';
import { WarehouseEntity } from './entities/warehouse.entity';

const PRODUCTS = [
  {
    sku: 'GAYO',
    name: 'Gayo Arabica Beans',
    category: 'Coffee',
    variants: [
      { variantName: '250 g', variantSku: 'GAYO-250', price: 85000, weight: 0.25, stock: 120 },
      { variantName: '1 kg', variantSku: 'GAYO-1000', price: 310000, weight: 1, stock: 40 },
    ],
  },
  {
    sku: 'DRIP',
    name: 'Drip Bag Sampler',
    category: 'Coffee',
    variants: [
      { variantName: '10 bags', variantSku: 'DRIP-10', price: 65000, weight: 0.12, stock: 75 },
    ],
  },
];

/** Fictional catalogue linked to the mock marketplace stores. Expects empty tables. */
export async function seedSampleData(db: DataSource, encryption: EncryptionService): Promise<void> {
  await db.transaction(async (manager) => {
    const warehouse = await manager.save(WarehouseEntity, {
      code: 'WH-JKT-01',
      name: 'Jakarta Main Warehouse',
      address: 'Jl. Contoh No. 1, Jakarta (sample address)',
    });

    const productIds = new Map<string, string>();
    for (const { variants, ...fields } of PRODUCTS) {
      const product = await manager.save(ProductEntity, {
        ...fields,
        brand: 'Kopi Senja',
        status: ProductStatus.ACTIVE,
      });
      productIds.set(product.sku, product.id);
      for (const { stock, ...variantFields } of variants) {
        const variant = await manager.save(ProductVariantEntity, {
          ...variantFields,
          productId: product.id,
          currency: 'IDR',
        });
        await manager.save(InventoryEntity, {
          warehouseId: warehouse.id,
          variantId: variant.id,
          quantity: stock,
          reserved: 0,
          available: stock,
        });
      }
    }

    for (const store of sampleStores()) {
      const account = await manager.save(MarketplaceAccountEntity, {
        marketplace: store.marketplace as MarketplaceType,
        sellerId: store.sellerId,
        sellerName: store.sellerName,
        accessToken: encryption.encrypt(store.accessToken),
        refreshToken: encryption.encrypt(store.refreshToken),
        tokenExpiredAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        status: AccountStatus.ACTIVE,
      });
      for (const listingId of Object.keys(store.listings)) {
        await manager.save(MarketplaceProductEntity, {
          marketplaceAccountId: account.id,
          productId: productIds.get(listingId.split('-')[1]),
          marketplaceProductId: listingId,
          marketplaceVariantId: null,
        });
      }
    }
  });
}
