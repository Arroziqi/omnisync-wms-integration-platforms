import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  AccountStatus,
  MarketplaceAccountEntity,
} from '../../database/entities/marketplace-account.entity';
import { ApiQuotaManagerService } from '../queue/api-quota-manager.service';
import { EncryptionService } from './encryption.service';
import { IMarketplaceConnector, StoreCredentials } from './interfaces/marketplace-connector.interface';
import { MarketplaceApiError } from './marketplace-api.error';
import { MarketplaceConnectorResolver } from './marketplace-connector.resolver';

/**
 * The only path from a sync job to a marketplace. Checks that the account is
 * usable, takes a slot from that seller's quota, then runs the connector call.
 */
@Injectable()
export class MarketplaceGateway {
  constructor(
    @InjectRepository(MarketplaceAccountEntity)
    private readonly accountRepo: Repository<MarketplaceAccountEntity>,
    private readonly quota: ApiQuotaManagerService,
    private readonly encryption: EncryptionService,
    private readonly resolver: MarketplaceConnectorResolver,
  ) {}

  async call<T>(
    accountId: string,
    request: (connector: IMarketplaceConnector, store: StoreCredentials) => Promise<T>,
  ): Promise<T> {
    const account = await this.accountRepo.findOne({ where: { id: accountId } });
    if (!account) {
      throw new MarketplaceApiError(`Marketplace account ${accountId} not found`, false);
    }
    if (account.status !== AccountStatus.ACTIVE) {
      throw new MarketplaceApiError(
        `Store "${account.sellerName}" is ${account.status}; reconnect it first`,
        false,
      );
    }

    const connector = this.resolver.resolve(account.marketplace);
    const store = { sellerId: account.sellerId, accessToken: this.decryptToken(account) };
    await this.quota.acquire(account.marketplace, account.id);

    try {
      return await request(connector, store);
    } catch (err) {
      if (err instanceof MarketplaceApiError && err.status === 401) {
        await this.accountRepo.update({ id: account.id }, { status: AccountStatus.EXPIRED });
      }
      throw err;
    }
  }

  private decryptToken(account: MarketplaceAccountEntity): string {
    try {
      return this.encryption.decrypt(account.accessToken);
    } catch {
      throw new MarketplaceApiError(
        `Stored token of "${account.sellerName}" cannot be decrypted; reconnect the store`,
        false,
      );
    }
  }
}
