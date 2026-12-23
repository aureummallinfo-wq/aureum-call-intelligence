import { Module } from '@nestjs/common';

import { PhoneProtectionService } from '../security/phone-protection.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { RecordingsModule } from '../recordings/recordings.module';
import { TranscriptionModule } from '../transcription/transcription.module';
import { CallsController } from './calls.controller';
import { CallsService } from './calls.service';

@Module({
  imports: [RecordingsModule, NotificationsModule, TranscriptionModule],
  controllers: [CallsController],
  providers: [CallsService, PhoneProtectionService],
})
export class CallsModule {}
