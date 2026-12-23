import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { RecordingsController } from './recordings.controller';
import { RecordingsService } from './recordings.service';
import { createStorageBackend } from './s3-storage.service';

const STORAGE_BACKEND = 'STORAGE_BACKEND';

@Module({
  imports: [DatabaseModule],
  controllers: [RecordingsController],
  providers: [
    { provide: STORAGE_BACKEND, useFactory: createStorageBackend },
    RecordingsService,
  ],
  exports: [RecordingsService],
})
export class RecordingsModule {}
