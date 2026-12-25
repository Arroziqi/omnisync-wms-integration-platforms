import { PRODUCTS, SEEDED_ORDERS } from './catalog';
import { seedId } from './ids';

const ids = (kind: 'order' | 'product', count: number) =>
  Array.from({ length: count }, (_, i) => seedId(kind, i + 1));

/** Records that exist when the demo starts; the static export makes one page for each. */
export const demoOrderIds = () => ids('order', SEEDED_ORDERS);
export const demoProductIds = () => ids('product', PRODUCTS.length);
