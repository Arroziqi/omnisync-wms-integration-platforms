import { DEMO_CREATED_ID_PREFIX } from './created-id-prefix';

const KINDS = [
  'role', 'permission', 'user', 'account', 'warehouse', 'product', 'variant', 'mapping',
  'inventory', 'movement', 'order', 'item', 'failure', 'job', 'deadJob', 'event', 'delivery',
  'notification', 'audit',
] as const;
export type Kind = (typeof KINDS)[number];

const tail = (n: number) => String(n).padStart(12, '0');

/** Stable ID of the n-th seeded record of a kind (1-based). */
export function seedId(kind: Kind, n: number): string {
  const group = String(KINDS.indexOf(kind) + 1).padStart(2, '0');
  return `d30000${group}-0000-4000-8000-${tail(n)}`;
}

/** ID of the n-th record created while the demo runs. */
export function createdId(n: number): string {
  return `${DEMO_CREATED_ID_PREFIX}-0000-4000-8000-${tail(n)}`;
}
