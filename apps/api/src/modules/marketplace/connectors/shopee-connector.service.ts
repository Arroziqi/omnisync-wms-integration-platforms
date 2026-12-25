import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MarketplaceApiError } from '../marketplace-api.error';
import { OAuthOnlyConnector } from './oauth-only-connector';
import { MarketplaceTokens } from '../interfaces/marketplace-tokens.interface';
import * as crypto from 'crypto';
import axios from 'axios';

@Injectable()
export class ShopeeConnectorService extends OAuthOnlyConnector {
  protected readonly displayName = 'Shopee';
  private readonly partnerId: string;
  private readonly partnerKey: string;
  private readonly baseUrl = 'https://partner.shopeemobile.com';

  constructor(private readonly config: ConfigService) {
    super();
    this.partnerId = this.config.get<string>('SHOPEE_PARTNER_ID') || '';
    this.partnerKey = this.config.get<string>('SHOPEE_PARTNER_KEY') || '';
  }

  getAuthorizationUrl(state: string): string {
    const redirectUri = `${this.config.get<string>('NEXT_PUBLIC_API_URL') || 'http://localhost:3001'}/api/v1/marketplace-accounts/oauth/callback`;
    const path = '/api/v2/shop/auth_partner';
    const timestamp = Math.floor(Date.now() / 1000);
    const sign = this.generateSignature(path, timestamp);

    return `https://partner.shopeemobile.com/api/v2/shop/auth_partner?partner_id=${this.partnerId}&timestamp=${timestamp}&sign=${sign}&redirect=${encodeURIComponent(redirectUri)}&state=${state}`;
  }

  async exchangeCodeForTokens(code: string): Promise<MarketplaceTokens> {
    this.requireCredentials(this.partnerId, this.partnerKey);

    try {
      const path = '/api/v2/auth/token/get';
      const timestamp = Math.floor(Date.now() / 1000);
      const sign = this.generateSignature(path, timestamp);

      const response = await axios.post(
        `${this.baseUrl}${path}?partner_id=${this.partnerId}&timestamp=${timestamp}&sign=${sign}`,
        {
          code,
          partner_id: parseInt(this.partnerId, 10),
        }
      );

      const { error, access_token, refresh_token, expire_in, shop_id } = response.data;
      if (error) {
        throw new Error(`Shopee token exchange error: ${error}`);
      }

      return {
        accessToken: access_token,
        refreshToken: refresh_token,
        expiresIn: expire_in || 14400,
        sellerId: shop_id?.toString(),
        sellerName: `Shopee Store ${shop_id || ''}`,
      };
    } catch (err) {
      throw MarketplaceApiError.from(err, 'Shopee token exchange');
    }
  }

  async refreshTokens(refreshToken: string): Promise<MarketplaceTokens> {
    this.requireCredentials(this.partnerId, this.partnerKey);

    try {
      const path = '/api/v2/auth/access_token/get';
      const timestamp = Math.floor(Date.now() / 1000);
      const sign = this.generateSignature(path, timestamp);

      const response = await axios.post(
        `${this.baseUrl}${path}?partner_id=${this.partnerId}&timestamp=${timestamp}&sign=${sign}`,
        {
          refresh_token: refreshToken,
          partner_id: parseInt(this.partnerId, 10),
        }
      );

      const { error, access_token, refresh_token: newRefreshToken, expire_in, shop_id } = response.data;
      if (error) {
        throw new Error(`Shopee token refresh error: ${error}`);
      }

      return {
        accessToken: access_token,
        refreshToken: newRefreshToken,
        expiresIn: expire_in || 14400,
        sellerId: shop_id?.toString(),
        sellerName: `Shopee Refreshed Store ${shop_id || ''}`,
      };
    } catch (err) {
      throw MarketplaceApiError.from(err, 'Shopee token refresh');
    }
  }

  async getAccountHealth(_accessToken: string): Promise<boolean> {
    throw this.notImplemented('health check');
  }

  private generateSignature(path: string, timestamp: number): string {
    const baseString = `${this.partnerId}${path}${timestamp}`;
    return crypto.createHmac('sha256', this.partnerKey).update(baseString).digest('hex');
  }
}
