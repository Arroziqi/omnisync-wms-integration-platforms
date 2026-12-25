import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FailedJobEntity } from '../../database/entities/failed-job.entity';
import { SyncJobEntity } from '../../database/entities/sync-job.entity';
import { AuthModule } from '../auth/auth.module';
import { NotificationModule } from '../notifications/notification.module';
import { ApiQuotaManagerService } from './api-quota-manager.service';
import { QueueMonitoringController } from './queue-monitoring.controller';
import { QueueMonitoringService } from './queue-monitoring.service';
import { SYNC_QUEUES } from './queue.constants';
import { SyncJobDispatcher } from './sync-job-dispatcher.service';
import { SyncJobLifecycle } from './sync-job-lifecycle.service';

/** BullMQ setup plus the parts all sync workers share. */
@Module({
  imports: [
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        prefix: config.get<string>('QUEUE_PREFIX', 'omnisync'),
        connection: {
          host: config.get<string>('REDIS_HOST', 'localhost'),
          port: Number(config.get('REDIS_PORT', 6379)),
          password: config.get<string>('REDIS_PASSWORD') || undefined,
        },
      }),
    }),
    BullModule.registerQueue(...SYNC_QUEUES.map((name) => ({ name }))),
    TypeOrmModule.forFeature([SyncJobEntity, FailedJobEntity]),
    AuthModule,
    NotificationModule,
  ],
  controllers: [QueueMonitoringController],
  providers: [ApiQuotaManagerService, QueueMonitoringService, SyncJobDispatcher, SyncJobLifecycle],
  exports: [
    BullModule,
    ApiQuotaManagerService,
    QueueMonitoringService,
    SyncJobDispatcher,
    SyncJobLifecycle,
  ],
})
export class QueueModule {}
