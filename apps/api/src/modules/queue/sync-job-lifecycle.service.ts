import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DelayedError, Job, UnrecoverableError } from 'bullmq';
import { Repository } from 'typeorm';
import { FailedJobEntity, FailedJobStatus } from '../../database/entities/failed-job.entity';
import { SyncJobEntity, SyncJobStatus } from '../../database/entities/sync-job.entity';
import { MarketplaceApiError } from '../marketplace/marketplace-api.error';
import { NotificationService } from '../notifications/notification.service';
import { QuotaExceededError } from './api-quota-manager.service';
import { SyncJobData } from './sync-job-dispatcher.service';

/**
 * What every sync worker does around its actual work:
 *  - success: the sync_jobs row becomes COMPLETED
 *  - seller out of quota: the job is delayed and no attempt is used
 *  - retryable error: BullMQ retries with exponential backoff
 *  - permanent error, or attempts used up: a failed_jobs (DLQ) row is written
 */
@Injectable()
export class SyncJobLifecycle {
  private readonly logger = new Logger(SyncJobLifecycle.name);

  constructor(
    @InjectRepository(SyncJobEntity)
    private readonly syncJobRepo: Repository<SyncJobEntity>,
    @InjectRepository(FailedJobEntity)
    private readonly failedJobRepo: Repository<FailedJobEntity>,
    private readonly notifications: NotificationService,
  ) {}

  async run<T extends SyncJobData>(
    job: Job<T>,
    token: string | undefined,
    work: () => Promise<void>,
  ): Promise<void> {
    const startedAt = Date.now();
    const attempt = job.attemptsMade + 1;
    const update = (fields: Partial<SyncJobEntity>) =>
      this.syncJobRepo.update({ id: job.data.syncJobId }, fields);

    await update({ status: SyncJobStatus.ACTIVE, attemptCount: attempt });

    try {
      await work();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await update({ status: SyncJobStatus.DELAYED, errorMessage: message });

      if (err instanceof QuotaExceededError) {
        await job.moveToDelayed(Date.now() + err.retryAfterMs, token);
        throw new DelayedError();
      }
      this.logger.warn(`Job ${job.id} attempt ${attempt}/${job.opts.attempts} failed: ${message}`);
      if (err instanceof MarketplaceApiError && !err.retryable) {
        throw new UnrecoverableError(message);
      }
      throw err;
    }

    await update({
      status: SyncJobStatus.COMPLETED,
      errorMessage: null,
      completedAt: new Date(),
      processingTimeMs: Date.now() - startedAt,
    });
  }

  /**
   * Call from the worker's "failed" event, which BullMQ emits after every failed attempt.
   * Resolves to true when the job is dead.
   */
  async onFailed<T extends SyncJobData>(job: Job<T> | undefined, error: Error): Promise<boolean> {
    if (!job) return false;
    const isFinal =
      error.name === 'UnrecoverableError' || job.attemptsMade >= (job.opts.attempts ?? 1);
    if (!isFinal) return false;

    try {
      const record = await this.writeDeadLetter(job, error);
      await this.syncJobRepo.update(
        { id: job.data.syncJobId },
        { status: SyncJobStatus.DEAD, errorMessage: error.message, attemptCount: job.attemptsMade },
      );
      await this.notifications.sendDlqAlert({
        marketplace: job.data.marketplace,
        marketplaceAccountId: job.data.accountId,
        orderNumber: job.data.orderNumber ?? null,
        failedJobId: record.id,
        error: error.message,
        totalAttempts: job.attemptsMade,
      });
    } catch (err) {
      // The job stays in BullMQ's failed set, so it is not lost.
      this.logger.error(`Could not write the dead letter of job ${job.id}: ${err}`);
    }
    return true;
  }

  /** One row per job: a retried job that dies again reuses its row. */
  private async writeDeadLetter<T extends SyncJobData>(
    job: Job<T>,
    error: Error,
  ): Promise<FailedJobEntity> {
    const bullJobId = job.id ?? null;
    const existing = await this.failedJobRepo.findOne({ where: { bullJobId } });
    return this.failedJobRepo.save({
      ...(existing ?? {}),
      bullJobId,
      queueName: job.queueName,
      syncJobId: job.data.syncJobId,
      marketplaceAccountId: job.data.accountId,
      marketplace: job.data.marketplace,
      orderNumber: job.data.orderNumber ?? null,
      jobData: job.data,
      finalError: error.message,
      totalAttempts: job.attemptsMade,
      status: FailedJobStatus.DEAD,
      retriedAt: null,
    });
  }
}
