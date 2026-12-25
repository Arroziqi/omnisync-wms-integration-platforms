import { MarketplaceTokens } from './marketplace-tokens.interface';

/** Identifies the store a call is made for. */
export interface StoreCredentials {
  sellerId: string;
  accessToken: string;
}

export interface ExternalOrder {
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  status: 'pending' | 'shipped' | 'delivered' | 'cancelled';
  paymentStatus: 'pending' | 'paid' | 'refunded';
  currency: string;
  totalAmount: number;
  createdAt: string;
  items: { sku: string; productName: string; quantity: number; price: number }[];
}

export interface OrderPage {
  orders: ExternalOrder[];
  /** Pass back to fetch the next page; null on the last page. */
  nextCursor: string | null;
}

export interface ListingUpdate {
  listingId: string;
  name: string;
  description: string | null;
  items: { sku: string; price: number; stock: number }[];
}

/**
 * Everything OmniSync needs from a marketplace.
 *
 * Methods resolve only when the marketplace confirmed the call. Every failure
 * is thrown as a MarketplaceApiError; connectors never invent a result.
 */
export interface IMarketplaceConnector {
  getAuthorizationUrl(state: string): string;
  exchangeCodeForTokens(code: string): Promise<MarketplaceTokens>;
  refreshTokens(refreshToken: string): Promise<MarketplaceTokens>;
  getAccountHealth(accessToken: string): Promise<boolean>;

  fetchOrders(
    store: StoreCredentials,
    query: { since: Date; cursor?: string | null },
  ): Promise<OrderPage>;
  fetchOrder(store: StoreCredentials, orderNumber: string): Promise<ExternalOrder>;
  updateListing(store: StoreCredentials, update: ListingUpdate): Promise<void>;
}
