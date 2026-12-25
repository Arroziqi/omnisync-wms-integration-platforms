import { randomUUID } from 'node:crypto';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import { Repository } from 'typeorm';
import { SyncJobEntity, SyncJobStatus, SyncJobType } from '../../database/entities/sync-job.entity';
import { LISTING_SYNC_QUEUE, ORDER_SYNC_QUEUE, SyncQueueName } from './queue.constants';
import { withTimeout } from './with-timeout';

const REDIS_TIMEOUT_MS = 3_000;

/** Fields every sync job carries, whichever queue it runs on. */
export interface SyncJobData {
  syncJobId: string;
  accountId: string;
  marketplace: string;
  orderNumber?: string;
}

export interface DispatchRequest<T> {
  queue: SyncQueueName;
  jobType: SyncJobType;
  accountId: string;
  marketplace: string;
  orderNumber?: string;
  payload?: T;
}

/** Adds sync jobs to BullMQ and keeps one sync_jobs row per job in PostgreSQL. */
@Injectable()
export class SyncJobDispatcher {
  private readonly logger = new Logger(SyncJobDispatcher.name);
  private readonly maxAttempts = Number(process.env.SYNC_JOB_MAX_ATTEMPTS) || 5;
  private readonly backoffMs = Number(process.env.SYNC_JOB_BACKOFF_MS) || 2_000;
  private readonly queues: Record<SyncQueueName, Queue>;

  constructor(
    @InjectQueue(ORDER_SYNC_QUEUE) orderQueue: Queue,
    @InjectQueue(LISTING_SYNC_QUEUE) listingQueue: Queue,
    @InjectRepository(SyncJobEntity)
    private readonly syncJobRepo: Repository<SyncJobEntity>,
  ) {
    this.queues = { [ORDER_SYNC_QUEUE]: orderQueue, [LISTING_SYNC_QUEUE]: listingQueue };
  }

  /** Resolves with the job ID once Redis accepted the job; rejects otherwise. */
  async dispatch<T extends object>(request: DispatchRequest<T>): Promise<string> {
    const { queue, jobType, accountId, marketplace, orderNumber, payload } = request;
    const id = randomUUID();

    await this.syncJobRepo.save(
      this.syncJobRepo.create({
        id,
        bullJobId: id,
        marketplaceAccountId: accountId,
        marketplace,
        orderNumber: orderNumber ?? null,
        jobType,
        status: SyncJobStatus.PENDING,
        maxAttempts: this.maxAttempts,
        attemptCount: 0,
      }),
    );

    const data = { ...payload, syncJobId: id, accountId, marketplace, orderNumber };
    try {
      await this.enqueue(queue, id, data);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.logger.error(`Could not enqueue ${jobType} job ${id}: ${reason}`);
      await this.syncJobRepo.update(
        { id },
        { status: SyncJobStatus.FAILED, errorMessage: `Not queued: ${reason}` },
      );
      throw new ServiceUnavailableException('The job queue is unavailable; nothing was synced');
    }
    return id;
  }

  /** Also used to put a dead job back when Redis no longer has it. */
  async enqueue(queue: SyncQueueName, jobId: string, data: SyncJobData): Promise<void> {
    await withTimeout(
      this.queues[queue].add(queue, data, {
        jobId,
        attempts: this.maxAttempts,
        backoff: { type: 'exponential', delay: this.backoffMs },
        removeOnComplete: { count: 500 },
        removeOnFail: false,
      }),
      REDIS_TIMEOUT_MS,
    );
  }
}
