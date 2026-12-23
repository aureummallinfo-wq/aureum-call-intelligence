import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { RecordingsModule } from '../recordings/recordings.module';
import { WebhooksModule } from '../webhooks/webhooks.module';
import { SchedulerService } from './scheduler.service';

@Module({
  imports: [WebhooksModule, DatabaseModule, RecordingsModule],
  providers: [SchedulerService],
})
export class QueueModule {}
