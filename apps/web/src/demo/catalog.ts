import type { Marketplace } from './types';

/** What the fictional shop "Kopi Senja" sells. Everything else in the demo refers to this list. */
export const PRODUCTS: {
  sku: string; name: string; category: string; brand: string; description: string;
  /** Marketplaces that list it. */
  listedOn: Marketplace[];
  variants: { name: string; sku: string; price: number; weight: string }[];
}[] = [
  { sku: 'KS-GAYO', name: 'Gayo Arabica Beans', category: 'Coffee Beans', brand: 'Kopi Senja', description: 'Single-origin beans from Aceh, medium roast.', listedOn: ['tiktok', 'shopee', 'lazada'], variants: [{ name: '250 g', sku: 'GAYO-250', price: 85000, weight: '0.270' }, { name: '1 kg', sku: 'GAYO-1000', price: 310000, weight: '1.050' }] },
  { sku: 'KS-TORAJA', name: 'Toraja Arabica Beans', category: 'Coffee Beans', brand: 'Kopi Senja', description: 'Single-origin beans from Sulawesi, medium-dark roast.', listedOn: ['tiktok', 'shopee'], variants: [{ name: '250 g', sku: 'TORAJA-250', price: 92000, weight: '0.270' }, { name: '1 kg', sku: 'TORAJA-1000', price: 335000, weight: '1.050' }] },
  { sku: 'KS-KINTAMANI', name: 'Kintamani Arabica Beans', category: 'Coffee Beans', brand: 'Kopi Senja', description: 'Beans from Bali with a citrus note, light roast.', listedOn: ['shopee', 'lazada'], variants: [{ name: '250 g', sku: 'KINTA-250', price: 88000, weight: '0.270' }] },
  { sku: 'KS-FLORES', name: 'Flores Bajawa Beans', category: 'Coffee Beans', brand: 'Kopi Senja', description: 'Beans from Flores, medium roast.', listedOn: ['tiktok', 'shopee'], variants: [{ name: '250 g', sku: 'FLORES-250', price: 90000, weight: '0.270' }] },
  { sku: 'KS-LAMPUNG', name: 'Lampung Robusta Beans', category: 'Coffee Beans', brand: 'Kopi Senja', description: 'Robusta for milk drinks, dark roast.', listedOn: ['tiktok', 'shopee', 'lazada'], variants: [{ name: '250 g', sku: 'LAMP-250', price: 48000, weight: '0.270' }, { name: '1 kg', sku: 'LAMP-1000', price: 170000, weight: '1.050' }] },
  { sku: 'KS-HOUSE', name: 'House Blend Espresso', category: 'Coffee Beans', brand: 'Kopi Senja', description: 'Arabica and robusta blend for espresso.', listedOn: ['tiktok', 'shopee'], variants: [{ name: '250 g', sku: 'HOUSE-250', price: 72000, weight: '0.270' }, { name: '1 kg', sku: 'HOUSE-1000', price: 265000, weight: '1.050' }] },
  { sku: 'KS-DRIP', name: 'Drip Bag Sampler', category: 'Ready to Brew', brand: 'Kopi Senja', description: 'Ten single-serve drip bags, five origins.', listedOn: ['tiktok', 'shopee', 'lazada'], variants: [{ name: 'Box of 10', sku: 'DRIP-10', price: 65000, weight: '0.180' }] },
  { sku: 'KS-COLD', name: 'Cold Brew Bags', category: 'Ready to Brew', brand: 'Kopi Senja', description: 'Steep one bag overnight in a litre of water.', listedOn: ['tiktok', 'lazada'], variants: [{ name: 'Pack of 5', sku: 'COLD-5', price: 75000, weight: '0.400' }] },
  { sku: 'KS-DRIPPER', name: 'Ceramic Dripper', category: 'Equipment', brand: 'Senja Tools', description: 'Cone dripper with spiral ribs.', listedOn: ['tiktok', 'shopee'], variants: [{ name: '1-2 cups', sku: 'DRIPPER-01', price: 145000, weight: '0.450' }, { name: '1-4 cups', sku: 'DRIPPER-02', price: 165000, weight: '0.600' }] },
  { sku: 'KS-FILTER', name: 'Paper Filters', category: 'Equipment', brand: 'Senja Tools', description: 'Unbleached cone filters.', listedOn: ['tiktok', 'shopee', 'lazada'], variants: [{ name: '100 sheets', sku: 'FILTER-100', price: 38000, weight: '0.120' }] },
  { sku: 'KS-KETTLE', name: 'Gooseneck Kettle', category: 'Equipment', brand: 'Senja Tools', description: 'Stainless steel pour-over kettle.', listedOn: ['shopee'], variants: [{ name: '600 ml', sku: 'KETTLE-600', price: 285000, weight: '0.700' }] },
  { sku: 'KS-GRINDER', name: 'Hand Grinder', category: 'Equipment', brand: 'Senja Tools', description: 'Not on sale yet: waiting for the first delivery.', listedOn: [], variants: [{ name: 'Steel burr', sku: 'GRINDER-01', price: 420000, weight: '0.650' }] },
];

export const CUSTOMERS = [
  'Andi Wijaya', 'Sari Puspita', 'Rina Oktaviani', 'Agus Setiawan', 'Maya Anggraini', 'Dimas Prakoso',
  'Fitri Handayani', 'Yoga Saputra', 'Nadia Permata', 'Hendra Kurnia', 'Lina Marlina', 'Bagus Nugroho',
];
export const CITIES = ['Jakarta', 'Surabaya', 'Bandung', 'Semarang', 'Yogyakarta'];

export const MARKETPLACES: Marketplace[] = ['tiktok', 'shopee', 'lazada'];
export const ORDER_PREFIX: Record<Marketplace, string> = { tiktok: 'TT', shopee: 'SP', lazada: 'LZ' };

export const SHIPPING_FEE = 15000;
export const SEEDED_ORDERS = 36;
