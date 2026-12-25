import type { MockOrder, MockStore } from './server';

/**
 * Fictional stores used by local development, the sample database seed and the
 * integration tests. Tokens are fixed so the seeded API can talk to the mock
 * without going through OAuth first. They grant access to nothing real.
 */
export function sampleStores(): MockStore[] {
  return [
    {
      marketplace: 'tiktok',
      sellerId: 'demo-tiktok-01',
      sellerName: 'Kopi Senja (TikTok mock)',
      accessToken: 'mock-access-demo-tiktok-01',
      refreshToken: 'mock-refresh-demo-tiktok-01',
      listings: sampleListings('TT'),
    },
    {
      marketplace: 'shopee',
      sellerId: 'demo-shopee-01',
      sellerName: 'Kopi Senja (Shopee mock)',
      accessToken: 'mock-access-demo-shopee-01',
      refreshToken: 'mock-refresh-demo-shopee-01',
      listings: sampleListings('SP'),
    },
    {
      marketplace: 'lazada',
      sellerId: 'demo-lazada-01',
      sellerName: 'Kopi Senja (Lazada mock)',
      accessToken: 'mock-access-demo-lazada-01',
      refreshToken: 'mock-refresh-demo-lazada-01',
      listings: sampleListings('LZ'),
    },
  ];
}

function sampleListings(prefix: string): MockStore['listings'] {
  return {
    [`${prefix}-GAYO`]: {
      name: 'Gayo Arabica Beans',
      skus: {
        'GAYO-250': { price: 85000, stock: 0 },
        'GAYO-1000': { price: 310000, stock: 0 },
      },
    },
    [`${prefix}-DRIP`]: {
      name: 'Drip Bag Sampler',
      skus: { 'DRIP-10': { price: 65000, stock: 0 } },
    },
  };
}

export function sampleOrders(): MockOrder[] {
  const order = (
    sellerId: string,
    orderNumber: string,
    customerName: string,
    status: MockOrder['status'],
    sku: string,
    productName: string,
    quantity: number,
    price: number,
    hoursAgo: number,
  ): MockOrder => ({
    sellerId,
    orderNumber,
    customerName,
    customerPhone: '0800000000',
    customerAddress: 'Jl. Contoh No. 1, Jakarta (sample address)',
    status,
    paymentStatus: status === 'pending' ? 'pending' : 'paid',
    currency: 'IDR',
    totalAmount: price * quantity,
    createdAt: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(),
    items: [{ sku, productName, quantity, price }],
  });

  return [
    order('demo-tiktok-01', 'TT-1001', 'Sample Buyer A', 'pending', 'GAYO-250', 'Gayo Arabica Beans 250 g', 2, 85000, 3),
    order('demo-tiktok-01', 'TT-1002', 'Sample Buyer B', 'shipped', 'DRIP-10', 'Drip Bag Sampler', 1, 65000, 26),
    order('demo-shopee-01', 'SP-2001', 'Sample Buyer C', 'pending', 'GAYO-1000', 'Gayo Arabica Beans 1 kg', 1, 310000, 5),
    order('demo-lazada-01', 'LZ-3001', 'Sample Buyer D', 'delivered', 'DRIP-10', 'Drip Bag Sampler', 3, 65000, 50),
  ];
}
