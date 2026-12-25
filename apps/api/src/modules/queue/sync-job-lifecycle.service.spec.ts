import { DelayedError, Job, UnrecoverableError } from 'bullmq';
import { MarketplaceApiError } from '../marketplace/marketplace-api.error';
import { QuotaExceededError } from './api-quota-manager.service';
import { SyncJobData } from './sync-job-dispatcher.service';
import { SyncJobLifecycle } from './sync-job-lifecycle.service';

describe('SyncJobLifecycle', () => {
  const syncJobs = { update: jest.fn() };
  const failedJobs = { findOne: jest.fn(), save: jest.fn((row) => Promise.resolve({ id: 'dlq', ...row })) };
  const notifications = { sendDlqAlert: jest.fn().mockResolvedValue(undefined) };
  const lifecycle = new SyncJobLifecycle(syncJobs as any, failedJobs as any, notifications as any);

  const job = (overrides = {}) =>
    ({
      id: 'job-1',
      queueName: 'listing-sync',
      data: { syncJobId: 'job-1', accountId: 'acc', marketplace: 'tiktok' },
      attemptsMade: 0,
      opts: { attempts: 5 },
      moveToDelayed: jest.fn(),
      ...overrides,
    }) as unknown as Job<SyncJobData>;
  const lastStatus = () => syncJobs.update.mock.lastCall?.[1].status;

  beforeEach(() => jest.clearAllMocks());

  it('completes the row only after the work resolved', async () => {
    const statuses: string[] = [];
    await lifecycle.run(job(), 'token', async () => {
      statuses.push(lastStatus());
    });
    expect([...statuses, lastStatus()]).toEqual(['active', 'completed']);
  });

  it('passes retryable errors to BullMQ and never completes the row', async () => {
    const error = new MarketplaceApiError('HTTP 503', true, 503);
    await expect(lifecycle.run(job(), 'token', () => Promise.reject(error))).rejects.toBe(error);
    expect(lastStatus()).toBe('delayed');
  });

  it('stops retrying permanent errors', async () => {
    const error = new MarketplaceApiError('HTTP 422', false, 422);
    await expect(lifecycle.run(job(), 'token', () => Promise.reject(error))).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
  });

  it('delays the job until the quota frees up', async () => {
    const current = job();
    await expect(
      lifecycle.run(current, 'token', () => Promise.reject(new QuotaExceededError('k', 500))),
    ).rejects.toBeInstanceOf(DelayedError);
    expect(current.moveToDelayed).toHaveBeenCalledWith(expect.any(Number), 'token');
  });

  it('writes a dead letter on the last attempt only', async () => {
    await lifecycle.onFailed(job({ attemptsMade: 4 }), new Error('HTTP 503'));
    expect(failedJobs.save).not.toHaveBeenCalled();

    await lifecycle.onFailed(job({ attemptsMade: 5 }), new Error('HTTP 503'));
    expect(failedJobs.save).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'dead', queueName: 'listing-sync', finalError: 'HTTP 503' }),
    );
    expect(lastStatus()).toBe('dead');
    expect(notifications.sendDlqAlert).toHaveBeenCalledTimes(1);
  });

  it('writes a dead letter at once for a permanent error', async () => {
    await lifecycle.onFailed(job({ attemptsMade: 1 }), new UnrecoverableError('HTTP 404'));
    expect(failedJobs.save).toHaveBeenCalledTimes(1);
  });
});
