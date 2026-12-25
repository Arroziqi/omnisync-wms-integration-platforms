import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { LISTING_SYNC_QUEUE } from '../queue/queue.constants';
import { SyncJobData } from '../queue/sync-job-dispatcher.service';
import { SyncJobLifecycle } from '../queue/sync-job-lifecycle.service';
import { ListingSyncService } from './listing-sync.service';

export interface ListingSyncJobData extends SyncJobData {
  mappingId: string;
}

/**
 * Runs one job at a time: two pushes for the same listing in parallel could
 * finish in the wrong order and leave old stock on the marketplace. This holds
 * per API process, so run the worker in a single instance.
 */
@Processor(LISTING_SYNC_QUEUE, { concurrency: 1 })
export class ListingSyncProcessor extends WorkerHost {
  constructor(
    private readonly listings: ListingSyncService,
    private readonly lifecycle: SyncJobLifecycle,
  ) {
    super();
  }

  process(job: Job<ListingSyncJobData>, token?: string): Promise<void> {
    return this.lifecycle.run(job, token, () => this.listings.pushListing(job.data.mappingId));
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<ListingSyncJobData> | undefined, error: Error): Promise<void> {
    await this.lifecycle.onFailed(job, error);
  }
}
