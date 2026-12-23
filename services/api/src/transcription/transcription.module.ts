import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { RecordingsModule } from '../recordings/recordings.module';
import { CartesiaProvider } from './cartesia.provider';
import { TranscriptionController } from './transcription.controller';
import { TranscriptionService } from './transcription.service';

@Module({
  imports: [DatabaseModule, RecordingsModule],
  controllers: [TranscriptionController],
  providers: [TranscriptionService, CartesiaProvider],
  exports: [TranscriptionService, CartesiaProvider],
})
export class TranscriptionModule {}
