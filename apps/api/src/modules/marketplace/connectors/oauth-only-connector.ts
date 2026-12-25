import {
  ExternalOrder,
  IMarketplaceConnector,
  ListingUpdate,
  OrderPage,
  StoreCredentials,
} from '../interfaces/marketplace-connector.interface';
import { MarketplaceTokens } from '../interfaces/marketplace-tokens.interface';
import { MarketplaceApiError } from '../marketplace-api.error';

/**
 * Base for the real marketplaces. Only their OAuth calls are written; order and
 * listing calls fail loudly, so a live account can never look synced.
 */
export abstract class OAuthOnlyConnector implements IMarketplaceConnector {
  protected abstract readonly displayName: string;

  abstract getAuthorizationUrl(state: string): string;
  abstract exchangeCodeForTokens(code: string): Promise<MarketplaceTokens>;
  abstract refreshTokens(refreshToken: string): Promise<MarketplaceTokens>;
  abstract getAccountHealth(accessToken: string): Promise<boolean>;

  async fetchOrders(_store: StoreCredentials, _query: unknown): Promise<OrderPage> {
    throw this.notImplemented('order API');
  }

  async fetchOrder(_store: StoreCredentials, _orderNumber: string): Promise<ExternalOrder> {
    throw this.notImplemented('order API');
  }

  async updateListing(_store: StoreCredentials, _update: ListingUpdate): Promise<void> {
    throw this.notImplemented('listing API');
  }

  protected notImplemented(feature: string): MarketplaceApiError {
    return new MarketplaceApiError(
      `The live ${this.displayName} ${feature} is not implemented. Use MARKETPLACE_MODE=sandbox.`,
      false,
    );
  }

  protected requireCredentials(...values: string[]): void {
    if (values.some((v) => !v || v.startsWith('your-'))) {
      throw new MarketplaceApiError(`${this.displayName} app credentials are not configured`, false);
    }
  }
}
