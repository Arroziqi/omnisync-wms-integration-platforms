import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { getRepositoryToken } from '@nestjs/typeorm';
import { QueueMonitoringService } from './queue-monitoring.service';
import { SyncJobEntity } from '../../database/entities/sync-job.entity';
import { FailedJobEntity, FailedJobStatus } from '../../database/entities/failed-job.entity';
import { LISTING_SYNC_QUEUE, ORDER_SYNC_QUEUE } from './queue.constants';
import { SyncJobDispatcher } from './sync-job-dispatcher.service';

const mockQueue = {
  getJobCounts: jest.fn(),
  getJob: jest.fn(),
  remove: jest.fn(),
};

const mockListingQueue = {
  getJobCounts: jest.fn(),
  getJob: jest.fn(),
  remove: jest.fn(),
};

const mockDispatcher = { enqueue: jest.fn() };

const mockSyncJobRepo = {
  count: jest.fn(),
  update: jest.fn(),
};

const mockFailedJobRepo = {
  count: jest.fn(),
  createQueryBuilder: jest.fn(),
  findOne: jest.fn(),
  update: jest.fn(),
};

describe('QueueMonitoringService', () => {
  let service: QueueMonitoringService;

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        QueueMonitoringService,
        {
          provide: getQueueToken(ORDER_SYNC_QUEUE),
          useValue: mockQueue,
        },
        { provide: getQueueToken(LISTING_SYNC_QUEUE), useValue: mockListingQueue },
        { provide: SyncJobDispatcher, useValue: mockDispatcher },
        {
          provide: getRepositoryToken(SyncJobEntity),
          useValue: mockSyncJobRepo,
        },
        {
          provide: getRepositoryToken(FailedJobEntity),
          useValue: mockFailedJobRepo,
        },
      ],
    }).compile();

    service = module.get<QueueMonitoringService>(QueueMonitoringService);
  });

  describe('getQueueStats', () => {
    it('reports that Redis is unavailable instead of showing plain zeros', async () => {
      mockQueue.getJobCounts.mockRejectedValue(new Error('ECONNREFUSED'));
      mockListingQueue.getJobCounts.mockResolvedValue({});
      mockSyncJobRepo.count.mockResolvedValueOnce(1).mockResolvedValueOnce(1).mockResolvedValueOnce(0);
      mockFailedJobRepo.count.mockResolvedValue(0);

      expect((await service.getQueueStats()).redisAvailable).toBe(false);
    });

    it('should return combined BullMQ queue stats and DB counts', async () => {
      // Arrange
      mockQueue.getJobCounts.mockResolvedValue({
        waiting: 3,
        active: 2,
        delayed: 1,
        completed: 50,
        failed: 5,
        paused: 0,
      });
      mockListingQueue.getJobCounts.mockResolvedValue({ waiting: 1, failed: 2 });

      mockSyncJobRepo.count
        .mockResolvedValueOnce(100) // totalSyncJobs
        .mockResolvedValueOnce(80)  // completedJobs
        .mockResolvedValueOnce(15); // failedJobs
      mockFailedJobRepo.count.mockResolvedValue(7); // deadJobs

      // Act
      const result = await service.getQueueStats();

      // Assert
      expect(result.redisAvailable).toBe(true);
      expect(result.queue.waiting).toBe(4);
      expect(result.queue.active).toBe(2);
      expect(result.queue.delayed).toBe(1);
      expect(result.queue.completed).toBe(50);
      expect(result.queue.failed).toBe(7);
      expect(result.queue.paused).toBe(0);
      expect(result.db.totalSyncJobs).toBe(100);
      expect(result.db.completedJobs).toBe(80);
      expect(result.db.failedJobs).toBe(15);
      expect(result.db.deadJobs).toBe(7);
    });
  });

  describe('getFailedJobs', () => {
    it('should return paginated failed job records', async () => {
      const mockJobs = [
        { id: 'uuid-1', status: FailedJobStatus.DEAD, marketplace: 'tiktok' },
        { id: 'uuid-2', status: FailedJobStatus.DEAD, marketplace: 'shopee' },
      ];

      const mockQb = {
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([mockJobs, 2]),
      };
      mockFailedJobRepo.createQueryBuilder.mockReturnValue(mockQb);

      const result = await service.getFailedJobs({ page: 1, limit: 20 });

      expect(result.data).toHaveLength(2);
      expect(result.meta.total).toBe(2);
      expect(result.meta.page).toBe(1);
      expect(result.meta.totalPages).toBe(1);
    });

    it('should apply marketplace filter when provided', async () => {
      const mockQb = {
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      };
      mockFailedJobRepo.createQueryBuilder.mockReturnValue(mockQb);

      await service.getFailedJobs({ marketplace: 'lazada' });

      expect(mockQb.andWhere).toHaveBeenCalledWith(
        'fj.marketplace = :marketplace',
        { marketplace: 'lazada' },
      );
    });
  });

  describe('retryFailedJob', () => {
    beforeEach(() => mockFailedJobRepo.update.mockResolvedValue({ affected: 1 }));

    const record = {
      id: 'db-uuid-1',
      bullJobId: 'bull-job-123',
      queueName: LISTING_SYNC_QUEUE,
      status: FailedJobStatus.DEAD,
      jobData: { syncJobId: 'bull-job-123', accountId: 'acc', marketplace: 'tiktok' },
    };

    it('retries the job in its own queue with fresh attempts', async () => {
      const job = { retry: jest.fn().mockResolvedValue(undefined) };
      mockFailedJobRepo.findOne.mockResolvedValue(record);
      mockListingQueue.getJob.mockResolvedValue(job);

      const result = await service.retryFailedJob('bull-job-123');

      expect(result.requeued).toBe(true);
      expect(job.retry).toHaveBeenCalledWith(
        'failed',
        expect.objectContaining({ resetAttemptsMade: true }),
      );
      expect(mockQueue.getJob).not.toHaveBeenCalled();
      expect(mockFailedJobRepo.update).toHaveBeenCalledWith(
        { id: 'db-uuid-1', status: FailedJobStatus.DEAD },
        expect.objectContaining({ status: FailedJobStatus.RETRIED }),
      );
      // The worker can write DEAD again right away, so nothing may overwrite it later.
      expect(mockFailedJobRepo.update).toHaveBeenCalledTimes(1);
      expect(mockFailedJobRepo.update.mock.invocationCallOrder[0]).toBeLessThan(
        job.retry.mock.invocationCallOrder[0],
      );
    });

    it('rebuilds the job from the stored data when Redis lost it', async () => {
      mockFailedJobRepo.findOne.mockResolvedValue(record);
      mockListingQueue.getJob.mockResolvedValue(undefined);

      expect((await service.retryFailedJob('bull-job-123')).requeued).toBe(true);
      expect(mockDispatcher.enqueue).toHaveBeenCalledWith(
        LISTING_SYNC_QUEUE,
        'bull-job-123',
        record.jobData,
      );
    });

    it('leaves the record dead when Redis is down', async () => {
      mockFailedJobRepo.findOne.mockResolvedValue(record);
      mockListingQueue.getJob.mockRejectedValue(new Error('ECONNREFUSED'));

      await expect(service.retryFailedJob('bull-job-123')).rejects.toThrow('was not re-enqueued');
      expect(mockFailedJobRepo.update).toHaveBeenLastCalledWith(
        { id: 'db-uuid-1' },
        { status: FailedJobStatus.DEAD, retriedAt: null },
      );
    });

    it('lets only one of two simultaneous retries through', async () => {
      mockFailedJobRepo.findOne.mockResolvedValue(record);
      mockFailedJobRepo.update.mockResolvedValue({ affected: 0 });
      expect((await service.retryFailedJob('bull-job-123')).requeued).toBe(false);
      expect(mockListingQueue.getJob).not.toHaveBeenCalled();
    });

    it('does not retry a job twice', async () => {
      mockFailedJobRepo.findOne.mockResolvedValue({ ...record, status: FailedJobStatus.RETRIED });
      expect((await service.retryFailedJob('bull-job-123')).requeued).toBe(false);
      expect(mockListingQueue.getJob).not.toHaveBeenCalled();
    });

    it('returns requeued:false for an unknown job', async () => {
      mockFailedJobRepo.findOne.mockResolvedValue(null);
      const result = await service.retryFailedJob('missing');
      expect(result).toEqual({ requeued: false, message: 'Failed job missing not found' });
    });
  });

  describe('discardFailedJob', () => {
    it('should discard existing failed job record', async () => {
      const mockRecord = {
        id: 'db-uuid-1',
        bullJobId: 'bull-123',
        queueName: ORDER_SYNC_QUEUE,
        status: FailedJobStatus.DEAD,
      };
      mockFailedJobRepo.findOne.mockResolvedValue(mockRecord);
      mockFailedJobRepo.update.mockResolvedValue({ affected: 1 });

      const result = await service.discardFailedJob('db-uuid-1');

      expect(result.discarded).toBe(true);
      expect(mockQueue.remove).toHaveBeenCalledWith('bull-123');
      expect(mockFailedJobRepo.update).toHaveBeenCalledWith(
        { id: 'db-uuid-1', status: FailedJobStatus.DEAD },
        { status: FailedJobStatus.DISCARDED },
      );
    });

    it('does not discard a job that is being retried', async () => {
      mockFailedJobRepo.findOne.mockResolvedValue({ id: 'db-uuid-1', bullJobId: 'bull-123' });
      mockFailedJobRepo.update.mockResolvedValue({ affected: 0 });

      expect((await service.discardFailedJob('db-uuid-1')).discarded).toBe(false);
      expect(mockQueue.remove).not.toHaveBeenCalled();
    });

    it('should return discarded:false when record not found', async () => {
      mockFailedJobRepo.findOne.mockResolvedValue(null);

      const result = await service.discardFailedJob('missing-uuid');

      expect(result.discarded).toBe(false);
    });
  });
});
