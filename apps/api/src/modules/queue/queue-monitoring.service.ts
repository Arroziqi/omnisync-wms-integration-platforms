import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { InjectRepository } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import { Repository } from 'typeorm';
import { LISTING_SYNC_QUEUE, ORDER_SYNC_QUEUE, SyncQueueName } from './queue.constants';
import { SyncJobData, SyncJobDispatcher } from './sync-job-dispatcher.service';
import { withTimeout } from './with-timeout';

const REDIS_TIMEOUT_MS = 1_000;
import { SyncJobEntity, SyncJobStatus } from '../../database/entities/sync-job.entity';
import { FailedJobEntity, FailedJobStatus } from '../../database/entities/failed-job.entity';

export interface QueueStats {
  /** False when Redis did not answer; the queue counts are then 0 and mean nothing. */
  redisAvailable: boolean;
  queue: {
    waiting: number;
    active: number;
    delayed: number;
    completed: number;
    failed: number;
    paused: number;
  };
  db: {
    totalSyncJobs: number;
    completedJobs: number;
    failedJobs: number;
    deadJobs: number;
  };
}

export interface FailedJobsPage {
  data: FailedJobEntity[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

/**
 * Queue Monitoring Service
 *
 * Provides real-time BullMQ statistics and queries the persistent failed_jobs
 * (DLQ) table for operator visibility and manual recovery workflows.
 */
@Injectable()
export class QueueMonitoringService {
  private readonly logger = new Logger(QueueMonitoringService.name);

  private readonly queues: Record<SyncQueueName, Queue>;

  constructor(
    @InjectQueue(ORDER_SYNC_QUEUE) orderQueue: Queue,
    @InjectQueue(LISTING_SYNC_QUEUE) listingQueue: Queue,
    @InjectRepository(SyncJobEntity)
    private readonly syncJobRepo: Repository<SyncJobEntity>,
    @InjectRepository(FailedJobEntity)
    private readonly failedJobRepo: Repository<FailedJobEntity>,
    private readonly dispatcher: SyncJobDispatcher,
  ) {
    this.queues = { [ORDER_SYNC_QUEUE]: orderQueue, [LISTING_SYNC_QUEUE]: listingQueue };
  }

  /**
   * Returns BullMQ counts summed over all sync queues + DB summary counts.
   */
  async getQueueStats(): Promise<QueueStats> {
    const counts = { waiting: 0, active: 0, delayed: 0, completed: 0, failed: 0, paused: 0 };
    let redisAvailable = true;

    try {
      const states = Object.keys(counts) as (keyof typeof counts)[];
      const perQueue = await withTimeout(
        Promise.all(Object.values(this.queues).map((queue) => queue.getJobCounts(...states))),
        REDIS_TIMEOUT_MS,
      );
      for (const queueCounts of perQueue) {
        for (const state of states) counts[state] += queueCounts[state] ?? 0;
      }
    } catch (err: any) {
      redisAvailable = false;
      this.logger.warn(`[QUEUE-MONITOR] Live queue counts are unavailable: ${err.message}`);
    }

    const [totalSyncJobs, completedJobs, failedJobs, deadJobs] =
      await Promise.all([
        this.syncJobRepo.count(),
        this.syncJobRepo.count({ where: { status: SyncJobStatus.COMPLETED } }),
        this.syncJobRepo.count({ where: { status: SyncJobStatus.FAILED } }),
        this.failedJobRepo.count({ where: { status: FailedJobStatus.DEAD } }),
      ]);

    return {
      redisAvailable,
      queue: counts,
      db: { totalSyncJobs, completedJobs, failedJobs, deadJobs },
    };
  }

  /**
   * Returns paginated failed_jobs (DLQ) records.
   */
  async getFailedJobs(options: {
    page?: number;
    limit?: number;
    marketplace?: string;
    status?: FailedJobStatus;
  }): Promise<FailedJobsPage> {
    const page = Math.max(1, Number(options.page || 1));
    const limit = Math.max(1, Math.min(100, Number(options.limit || 20)));
    const skip = (page - 1) * limit;

    const qb = this.failedJobRepo
      .createQueryBuilder('fj')
      .skip(skip)
      .take(limit)
      .orderBy('fj.createdAt', 'DESC');

    if (options.marketplace) {
      qb.andWhere('fj.marketplace = :marketplace', {
        marketplace: options.marketplace,
      });
    }
    if (options.status) {
      qb.andWhere('fj.status = :status', { status: options.status });
    }

    const [data, total] = await qb.getManyAndCount();

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Puts a dead job back in its queue with a fresh set of attempts. The record
   * becomes RETRIED only after Redis accepted the job.
   */
  async retryFailedJob(bullJobId: string): Promise<{ requeued: boolean; message: string }> {
    const record = await this.failedJobRepo.findOne({ where: { bullJobId } });
    if (!record) {
      return { requeued: false, message: `Failed job ${bullJobId} not found` };
    }
    if (record.status !== FailedJobStatus.DEAD) {
      return { requeued: false, message: `Job ${bullJobId} was already ${record.status}` };
    }

    // Before the job is queued: a worker may finish it, and write its result, at once.
    // The status condition lets only one of two simultaneous retries through.
    const claim = await this.failedJobRepo.update(
      { id: record.id, status: FailedJobStatus.DEAD },
      { status: FailedJobStatus.RETRIED, retriedAt: new Date() },
    );
    if (!claim.affected) {
      return { requeued: false, message: `Job ${bullJobId} is no longer dead` };
    }

    const queueName = record.queueName as SyncQueueName;
    try {
      const job = await withTimeout(this.queues[queueName].getJob(bullJobId), REDIS_TIMEOUT_MS);
      if (job) {
        await withTimeout(
          job.retry('failed', { resetAttemptsMade: true, resetAttemptsStarted: true }),
          REDIS_TIMEOUT_MS,
        );
      } else {
        // Redis lost the job (flushed or evicted): rebuild it from the stored data.
        await this.dispatcher.enqueue(queueName, bullJobId, record.jobData as SyncJobData);
      }
    } catch (err: any) {
      await this.failedJobRepo.update(
        { id: record.id },
        { status: FailedJobStatus.DEAD, retriedAt: null },
      );
      this.logger.error(`[QUEUE-MONITOR] Retry of job ${bullJobId} failed: ${err.message}`);
      throw new ServiceUnavailableException(`Job ${bullJobId} was not re-enqueued: ${err.message}`);
    }

    return { requeued: true, message: `Job ${bullJobId} has been re-enqueued for processing` };
  }

  /** Dismisses a dead job and removes it from Redis if it is still there. */
  async discardFailedJob(id: string): Promise<{ discarded: boolean; message: string }> {
    const record = await this.failedJobRepo.findOne({ where: { id } });
    if (!record) {
      return { discarded: false, message: `Failed job record ${id} not found` };
    }
    // A retried job may be running; discarding it now would hide a new failure.
    const claim = await this.failedJobRepo.update(
      { id, status: FailedJobStatus.DEAD },
      { status: FailedJobStatus.DISCARDED },
    );
    if (!claim.affected) {
      return { discarded: false, message: `Failed job ${id} is not dead, so it was not discarded` };
    }

    if (record.bullJobId) {
      try {
        const queue = this.queues[record.queueName as SyncQueueName];
        await withTimeout(queue.remove(record.bullJobId), REDIS_TIMEOUT_MS);
      } catch (err: any) {
        this.logger.warn(`[QUEUE-MONITOR] Job ${record.bullJobId} stays in Redis: ${err.message}`);
      }
    }

    return { discarded: true, message: `Failed job ${id} has been discarded` };
  }
}
