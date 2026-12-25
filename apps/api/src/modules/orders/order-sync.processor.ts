import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { ORDER_SYNC_QUEUE } from '../queue/queue.constants';
import { SyncJobData } from '../queue/sync-job-dispatcher.service';
import { SyncJobLifecycle } from '../queue/sync-job-lifecycle.service';
import { OrderSyncService } from './order-sync.service';

export interface OrderSyncJobData extends SyncJobData {
  /** Page to continue from, so a retried bulk job does not start over. */
  cursor?: string | null;
}

/** Runs order jobs: one order when orderNumber is set, otherwise the last 30 days. */
@Processor(ORDER_SYNC_QUEUE, { concurrency: Number(process.env.QUEUE_CONCURRENCY) || 5 })
export class OrderSyncProcessor extends WorkerHost {
  constructor(
    private readonly orders: OrderSyncService,
    private readonly lifecycle: SyncJobLifecycle,
  ) {
    super();
  }

  process(job: Job<OrderSyncJobData>, token?: string): Promise<void> {
    const { accountId, orderNumber, cursor } = job.data;
    return this.lifecycle.run(job, token, () =>
      orderNumber
        ? this.orders.syncOrder(accountId, orderNumber)
        : this.orders.syncRecentOrders(accountId, cursor, (next) =>
            job.updateData({ ...job.data, cursor: next }),
          ),
    );
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<OrderSyncJobData> | undefined, error: Error): Promise<void> {
    const isDead = await this.lifecycle.onFailed(job, error);
    if (isDead && job?.data.orderNumber) {
      await this.orders.reopenFailure(job.data.accountId, job.data.orderNumber, error.message);
    }
  }
}
