import axios, { AxiosInstance } from 'axios';
import {
  ExternalOrder,
  IMarketplaceConnector,
  ListingUpdate,
  OrderPage,
  StoreCredentials,
} from '../interfaces/marketplace-connector.interface';
import { MarketplaceTokens } from '../interfaces/marketplace-tokens.interface';
import { MarketplaceApiError } from '../marketplace-api.error';

export interface SandboxOptions {
  /** Where the API reaches the mock marketplace. */
  baseUrl: string;
  /** Where the user's browser reaches it (differs from baseUrl inside Docker). */
  publicUrl: string;
  /** Public URL of this API, used to build the OAuth redirect. */
  apiUrl: string;
}

/**
 * Talks HTTP to the mock marketplace in packages/mock-marketplace.
 * Used for every marketplace while MARKETPLACE_MODE=sandbox.
 */
export class SandboxConnector implements IMarketplaceConnector {
  private readonly http: AxiosInstance;

  constructor(
    private readonly marketplace: string,
    private readonly options: SandboxOptions,
  ) {
    this.http = axios.create({ baseURL: options.baseUrl, timeout: 10_000 });
  }

  getAuthorizationUrl(state: string): string {
    const url = new URL('/oauth/authorize', this.options.publicUrl);
    url.searchParams.set('marketplace', this.marketplace);
    url.searchParams.set('state', state);
    url.searchParams.set(
      'redirect_uri',
      `${this.options.apiUrl}/api/v1/marketplace-accounts/oauth/callback`,
    );
    return url.toString();
  }

  exchangeCodeForTokens(code: string): Promise<MarketplaceTokens> {
    return this.requestTokens('Token exchange', { grant_type: 'authorization_code', code });
  }

  refreshTokens(refreshToken: string): Promise<MarketplaceTokens> {
    return this.requestTokens('Token refresh', {
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
  }

  async getAccountHealth(accessToken: string): Promise<boolean> {
    try {
      await this.http.get('/shop', { headers: bearer(accessToken) });
      return true;
    } catch (err) {
      const error = MarketplaceApiError.from(err, 'Health check');
      if (error.status === 401) return false;
      throw error;
    }
  }

  async fetchOrders(
    store: StoreCredentials,
    query: { since: Date; cursor?: string | null },
  ): Promise<OrderPage> {
    return this.call('Fetching orders', async () => {
      const { data } = await this.http.get<OrderPage>('/orders', {
        headers: bearer(store.accessToken),
        params: { since: query.since.toISOString(), cursor: query.cursor ?? undefined },
      });
      return data;
    });
  }

  async fetchOrder(store: StoreCredentials, orderNumber: string): Promise<ExternalOrder> {
    return this.call(`Fetching order ${orderNumber}`, async () => {
      const { data } = await this.http.get<ExternalOrder>(
        `/orders/${encodeURIComponent(orderNumber)}`,
        { headers: bearer(store.accessToken) },
      );
      return data;
    });
  }

  async updateListing(store: StoreCredentials, update: ListingUpdate): Promise<void> {
    const { listingId, ...body } = update;
    await this.call(`Updating listing ${listingId}`, () =>
      this.http.put(`/listings/${encodeURIComponent(listingId)}`, body, {
        headers: bearer(store.accessToken),
      }),
    );
  }

  private async requestTokens(
    action: string,
    body: Record<string, string>,
  ): Promise<MarketplaceTokens> {
    return this.call(action, async () => {
      const { data } = await this.http.post('/oauth/token', body);
      return {
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        expiresIn: data.expires_in,
        sellerId: data.seller_id,
        sellerName: data.seller_name,
      };
    });
  }

  private async call<T>(action: string, request: () => Promise<T>): Promise<T> {
    try {
      return await request();
    } catch (err) {
      throw MarketplaceApiError.from(err, action);
    }
  }
}

function bearer(accessToken: string) {
  return { Authorization: `Bearer ${accessToken}` };
}
