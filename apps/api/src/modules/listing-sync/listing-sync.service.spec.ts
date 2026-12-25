import { ConfigService } from '@nestjs/config';
import { TikTokConnectorService } from '../marketplace/connectors/tiktok-connector.service';
import { MarketplaceApiError } from '../marketplace/marketplace-api.error';
import { QuotaExceededError } from '../queue/api-quota-manager.service';
import { ListingSyncService } from './listing-sync.service';

describe('ListingSyncService', () => {
  const mappings = { findOne: jest.fn(), update: jest.fn() };
  const products = { findOne: jest.fn() };
  const inventory = { find: jest.fn() };
  const connector = { updateListing: jest.fn() };
  const gateway = { call: jest.fn() };
  const service = new ListingSyncService(
    mappings as any,
    products as any,
    inventory as any,
    gateway as any,
  );
  const statuses = () => mappings.update.mock.calls.map(([, fields]) => fields.syncStatus);

  beforeEach(() => {
    jest.resetAllMocks();
    gateway.call.mockImplementation((_id, request) => request(connector, { sellerId: 's' }));
    mappings.findOne.mockResolvedValue({
      id: 'map',
      productId: 'p',
      marketplaceAccountId: 'acc',
      marketplaceProductId: 'L-1',
    });
    products.findOne.mockResolvedValue({
      name: 'Beans',
      description: null,
      variants: [
        { id: 'v1', variantSku: 'A', price: '85000.00' },
        { id: 'v2', variantSku: 'B', price: '1.50' },
      ],
    });
    inventory.find.mockResolvedValue([
      { variantId: 'v1', available: 5, warehouse: { isActive: true } },
      { variantId: 'v1', available: 3, warehouse: { isActive: true } },
      { variantId: 'v1', available: 100, warehouse: { isActive: false } },
      { variantId: 'v2', available: -2, warehouse: { isActive: true } },
    ]);
  });

  it('sends stock summed over active warehouses, never below zero', async () => {
    await service.pushListing('map');
    expect(connector.updateListing).toHaveBeenCalledWith(
      { sellerId: 's' },
      {
        listingId: 'L-1',
        name: 'Beans',
        description: null,
        items: [
          { sku: 'A', price: 85000, stock: 8 },
          { sku: 'B', price: 1.5, stock: 0 },
        ],
      },
    );
    expect(statuses()).toEqual(['synced']);
  });

  it('marks the listing failed, not synced, when the call fails', async () => {
    connector.updateListing.mockRejectedValue(new MarketplaceApiError('HTTP 503', true, 503));
    await expect(service.pushListing('map')).rejects.toThrow('HTTP 503');
    expect(statuses()).toEqual(['failed']);
  });

  it('leaves the listing pending while it waits for quota', async () => {
    gateway.call.mockRejectedValue(new QuotaExceededError('k', 100));
    await expect(service.pushListing('map')).rejects.toThrow(QuotaExceededError);
    expect(statuses()).toEqual([]);
  });

  it('never marks a live marketplace listing synced, because that call is not implemented', async () => {
    const live = new TikTokConnectorService(new ConfigService());
    gateway.call.mockImplementation((_id, request) => request(live, { sellerId: 's' }));
    await expect(service.pushListing('map')).rejects.toThrow('not implemented');
    expect(statuses()).toEqual(['failed']);
  });
});
