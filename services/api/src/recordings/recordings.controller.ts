import {
  Controller,
  Get,
  Param,
  Res,
} from '@nestjs/common';
import { Response } from 'express';
import { CurrentUser } from '../auth/auth.guard';
import type { AccessTokenPayload } from '../auth/jwt.service';

import { RecordingsService } from './recordings.service';

@Controller('recordings')
export class RecordingsController {
  constructor(private readonly recordings: RecordingsService) {}

  @Get(':id/stream')
  async stream(
    @Param('id') id: string,
    @CurrentUser() user: AccessTokenPayload,
    @Res() res: Response,
  ): Promise<void> {
    await this.recordings.assertRecordingAccess(user, id, 'recording');
    const recording = await this.recordings.streamRecording(id, user.tenantId);
    res.setHeader('Content-Type', recording.mimeType);
    res.setHeader('Content-Length', recording.sizeBytes);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    recording.stream.once('error', () => res.destroy());
    res.once('close', () => recording.stream.destroy());
    recording.stream.pipe(res);
  }

  @Get('call/:callEventId')
  async getForCall(
    @Param('callEventId') callEventId: string,
    @CurrentUser() user: AccessTokenPayload,
  ): Promise<{ hasRecording: boolean; recordingUrl: string | null; signedUrlExpiresIn?: number }> {
    const tenantId = user.tenantId;
    await this.recordings.assertRecordingAccess(user, callEventId, 'call');

    const signedUrl = await this.recordings.getSignedUrl(tenantId, callEventId, 3600);
    if (signedUrl) {
      return { hasRecording: true, recordingUrl: signedUrl, signedUrlExpiresIn: 3600 };
    }
    const baseUrl = (process.env.API_BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
    const url = await this.recordings.getRecordingUrl(tenantId, callEventId, baseUrl);
    return { hasRecording: url !== null, recordingUrl: url };
  }
}
