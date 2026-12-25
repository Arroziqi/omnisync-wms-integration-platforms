import {
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Subscription } from 'rxjs';
import { Repository } from 'typeorm';
import { MarketplaceAccountEntity } from '../../database/entities/marketplace-account.entity';
import { SyncJobType } from '../../database/entities/sync-job.entity';
import { MarketplaceService } from '../marketplace/marketplace.service';
import { ORDER_SYNC_QUEUE } from '../queue/queue.constants';
import { SyncJobDispatcher } from '../queue/sync-job-dispatcher.service';

/** Queues order syncs, and starts a 30-day import when a store connects. */
@Injectable()
export class OrderSyncQueueService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OrderSyncQueueService.name);
  private subscription: Subscription | null = null;

  constructor(
    @InjectRepository(MarketplaceAccountEntity)
    private readonly accountRepo: Repository<MarketplaceAccountEntity>,
    private readonly marketplaceService: MarketplaceService,
    private readonly dispatcher: SyncJobDispatcher,
  ) {}

  onModuleInit() {
    this.subscription = this.marketplaceService.accountConnected$.subscribe((accountId) => {
      this.addSyncJob(accountId).catch((err) =>
        this.logger.error(`Initial order import for ${accountId} was not queued: ${err.message}`),
      );
    });
  }

  onModuleDestroy() {
    this.subscription?.unsubscribe();
  }

  /** Omit orderNumber to sync the last 30 days. Rejects when the job was not queued. */
  async addSyncJob(accountId: string, orderNumber?: string): Promise<string> {
    const account = await this.accountRepo.findOne({ where: { id: accountId } });
    if (!account) throw new NotFoundException(`Marketplace account ${accountId} not found`);

    return this.dispatcher.dispatch({
      queue: ORDER_SYNC_QUEUE,
      jobType: orderNumber ? SyncJobType.ORDER_SYNC : SyncJobType.BULK_SYNC,
      accountId,
      marketplace: account.marketplace,
      orderNumber,
    });
  }
}
