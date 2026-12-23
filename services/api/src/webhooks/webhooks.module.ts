import { Module } from '@nestjs/common';

import { RecordingsModule } from '../recordings/recordings.module';
import { OutboxProcessorService } from './outbox-processor.service';
import { WebhooksController } from './webhooks.controller';
import { WebhooksService } from './webhooks.service';

@Module({
  imports: [RecordingsModule],
  controllers: [WebhooksController],
  providers: [WebhooksService, OutboxProcessorService],
  exports: [WebhooksService, OutboxProcessorService],
})
export class WebhooksModule {}
