import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LazadaConnectorService } from './connectors/lazada-connector.service';
import { SandboxConnector } from './connectors/sandbox-connector';
import { ShopeeConnectorService } from './connectors/shopee-connector.service';
import { TikTokConnectorService } from './connectors/tiktok-connector.service';
import { IMarketplaceConnector } from './interfaces/marketplace-connector.interface';

/**
 * Picks the connector for a marketplace.
 *
 * MARKETPLACE_MODE=sandbox (default) sends every call to the mock marketplace.
 * MARKETPLACE_MODE=live uses the real platforms, which only support OAuth so far.
 */
@Injectable()
export class MarketplaceConnectorResolver {
  private readonly connectors: Record<string, IMarketplaceConnector>;

  constructor(
    config: ConfigService,
    tiktok: TikTokConnectorService,
    shopee: ShopeeConnectorService,
    lazada: LazadaConnectorService,
  ) {
    const mode = config.get<string>('MARKETPLACE_MODE') || 'sandbox';
    if (mode === 'live') {
      this.connectors = { tiktok, shopee, lazada };
    } else if (mode === 'sandbox') {
      const baseUrl = config.get<string>('MOCK_MARKETPLACE_URL') || 'http://localhost:4010';
      const options = {
        baseUrl,
        publicUrl: config.get<string>('MOCK_MARKETPLACE_PUBLIC_URL') || baseUrl,
        apiUrl: config.get<string>('NEXT_PUBLIC_API_URL') || 'http://localhost:3001',
      };
      this.connectors = {
        tiktok: new SandboxConnector('tiktok', options),
        shopee: new SandboxConnector('shopee', options),
        lazada: new SandboxConnector('lazada', options),
      };
    } else {
      throw new Error(`MARKETPLACE_MODE must be "sandbox" or "live", got "${mode}"`);
    }
  }

  resolve(marketplace: string): IMarketplaceConnector {
    const connector = this.connectors[marketplace.toLowerCase()];
    if (!connector) throw new Error(`Unsupported marketplace: ${marketplace}`);
    return connector;
  }
}
