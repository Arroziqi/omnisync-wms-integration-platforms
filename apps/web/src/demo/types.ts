/** The API's entities as they look in JSON: dates are ISO strings, decimals are strings. */
export type Marketplace = 'tiktok' | 'shopee' | 'lazada';
type Iso = string;

export interface Role { id: string; name: string; description: string | null; createdAt: Iso; permissionIds: string[] }
export interface Permission { id: string; key: string; description: string }
export interface User {
  id: string; name: string; email: string; roleId: string | null; isActive: boolean;
  lastLoginAt: Iso | null; createdAt: Iso; updatedAt: Iso;
}
export interface Account {
  id: string; marketplace: Marketplace; sellerId: string; sellerName: string; tokenExpiredAt: Iso;
  status: 'active' | 'inactive' | 'expired' | 'disconnected'; createdBy: string;
  createdAt: Iso; updatedAt: Iso; deletedAt: Iso | null;
}
export interface Warehouse {
  id: string; code: string; name: string; address: string | null; isActive: boolean;
  createdAt: Iso; updatedAt: Iso;
}
export interface Product {
  id: string; sku: string; name: string; description: string | null; category: string | null;
  brand: string | null; status: string; createdAt: Iso; updatedAt: Iso; deletedAt: Iso | null;
}
export interface Variant {
  id: string; productId: string; variantName: string; variantSku: string; price: string;
  currency: string; weight: string | null; createdAt: Iso;
}
export interface Mapping {
  id: string; marketplaceAccountId: string; productId: string; marketplaceProductId: string;
  marketplaceVariantId: string | null; syncStatus: 'synced' | 'failed' | 'pending';
  lastSyncedAt: Iso | null; createdAt: Iso;
}
export interface Inventory {
  id: string; warehouseId: string; variantId: string; quantity: number; reserved: number;
  available: number; createdAt: Iso; updatedAt: Iso;
}
export interface Movement {
  id: string; warehouseId: string; variantId: string; type: string; quantityDelta: number;
  previousQuantity: number; newQuantity: number; referenceId: string | null;
  description: string | null; userId: string | null; createdAt: Iso;
}
export interface Order {
  id: string; marketplaceAccountId: string; orderNumber: string; customerName: string;
  customerPhone: string; customerAddress: string;
  orderStatus: 'pending' | 'shipped' | 'delivered' | 'cancelled';
  paymentStatus: 'pending' | 'paid' | 'refunded'; totalAmount: string; currency: string;
  marketplaceCreatedAt: Iso; createdAt: Iso; updatedAt: Iso; deletedAt: Iso | null;
}
export interface OrderItem {
  id: string; orderId: string; productVariantId: string | null; productName: string;
  quantity: number; price: string; subtotal: string;
}
/** An order the marketplace has but OmniSync could not import. */
export interface OrderFailure {
  id: string; marketplaceAccountId: string; orderNumber: string; customerName: string | null;
  errorMessage: string; status: 'failed' | 'retrying' | 'resolved'; retryCount: number;
  createdAt: Iso; updatedAt: Iso;
}
export interface SyncJob {
  id: string; bullJobId: string; marketplaceAccountId: string; marketplace: Marketplace;
  orderNumber: string | null; jobType: string;
  status: 'pending' | 'active' | 'completed' | 'failed' | 'delayed' | 'dead';
  attemptCount: number; maxAttempts: number; processingTimeMs: number | null;
  errorMessage: string | null; completedAt: Iso | null; createdAt: Iso; updatedAt: Iso;
}
export interface DeadJob {
  id: string; bullJobId: string; queueName: string; syncJobId: string; marketplaceAccountId: string;
  marketplace: Marketplace; orderNumber: string | null; jobData: Record<string, unknown>;
  finalError: string; totalAttempts: number; status: 'dead' | 'retried' | 'discarded';
  retriedAt: Iso | null; createdAt: Iso; updatedAt: Iso;
}
export interface WebhookEvent {
  id: string; marketplace: Marketplace; sellerId: string; eventType: string; rawEventType: string;
  payload: Record<string, unknown>; signatureHeader: string; idempotencyKey: string;
  receivedAt: Iso; status: 'received' | 'processing' | 'processed' | 'failed' | 'ignored';
  errorMessage: string | null; createdAt: Iso; updatedAt: Iso;
}
export interface DeliveryLog {
  id: string; webhookEventId: string; action: string; status: 'success' | 'failed' | 'skipped';
  detail: string; processingTimeMs: number; createdAt: Iso;
}
export interface Notification {
  id: string; userId: string | null; type: string; severity: string; title: string; message: string;
  isRead: boolean; resourceType: string | null; resourceId: string | null;
  metadata: Record<string, unknown> | null; readAt: Iso | null; dismissedAt: Iso | null;
  createdAt: Iso; updatedAt: Iso;
}
export interface AuditLog {
  id: string; actorId: string | null; actorEmail: string | null; action: string;
  resourceType: string | null; resourceId: string | null; metadata: Record<string, unknown> | null;
  ipAddress: string | null; userAgent: string | null; status: 'success' | 'failure';
  errorMessage: string | null; createdAt: Iso;
}

export interface DemoData {
  roles: Role[]; permissions: Permission[]; users: User[]; accounts: Account[];
  warehouses: Warehouse[]; products: Product[]; variants: Variant[]; mappings: Mapping[];
  inventories: Inventory[]; movements: Movement[]; orders: Order[]; items: OrderItem[];
  failures: OrderFailure[]; jobs: SyncJob[]; deadJobs: DeadJob[]; events: WebhookEvent[];
  deliveries: DeliveryLog[]; notifications: Notification[]; audits: AuditLog[];
}
