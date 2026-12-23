import { Body, Controller, Delete, Get, Header, Param, ParseUUIDPipe, Post, Put, Query, StreamableFile } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/auth.guard';
import { AccessTokenPayload } from '../auth/jwt.service';
import { RecordingsService } from '../recordings/recordings.service';
import { CorrectionHistoryQueryDto, CorrectionJobQueryDto, ProviderAcknowledgementDto, RevisionQueryDto, TranscriptCorrectionDto, TranscriptExportQueryDto, TranscriptionListDto, TranscriptionSettingsDto } from './transcription.dto';
import { TranscriptionService } from './transcription.service';

@Controller('transcriptions')
@Roles('owner', 'admin', 'manager', 'agent')
export class TranscriptionController {
  constructor(private readonly transcriptions: TranscriptionService, private readonly recordings: RecordingsService) {}

  @Get('settings') @Roles('owner', 'admin') @Header('Cache-Control', 'private, no-store')
  getSettings(@CurrentUser() user: AccessTokenPayload) { return this.transcriptions.getSettings(user); }

  @Put('settings') @Roles('owner', 'admin') @Header('Cache-Control', 'private, no-store')
  updateSettings(@CurrentUser() user: AccessTokenPayload, @Body() input: TranscriptionSettingsDto) {
    return this.transcriptions.updateSettings(user, input);
  }

  @Post('settings/test') @Roles('owner', 'admin') @Header('Cache-Control', 'private, no-store')
  test(@CurrentUser() user: AccessTokenPayload, @Body() input: ProviderAcknowledgementDto) {
    return this.transcriptions.testConnection(user, input.acknowledgeProviderRequest === true);
  }

  @Delete('settings/key') @Roles('owner', 'admin') @Header('Cache-Control', 'private, no-store')
  disconnect(@CurrentUser() user: AccessTokenPayload) { return this.transcriptions.disconnect(user); }

  // Keep transcripts/search terms out of proxy access logs.
  @Post('query') @Header('Cache-Control', 'private, no-store')
  list(@CurrentUser() user: AccessTokenPayload, @Body() input: TranscriptionListDto) { return this.transcriptions.list(user, input); }

  @Get('call/:callId') @Header('Cache-Control', 'private, no-store')
  getCall(@CurrentUser() user: AccessTokenPayload, @Param('callId', ParseUUIDPipe) callId: string, @Query() query: RevisionQueryDto) {
    return this.transcriptions.getCall(user, callId, query.jobId);
  }

  @Post('call/:callId') @Roles('owner', 'admin') @Header('Cache-Control', 'private, no-store')
  queue(@CurrentUser() user: AccessTokenPayload, @Param('callId', ParseUUIDPipe) callId: string, @Body() input: ProviderAcknowledgementDto) {
    return this.transcriptions.enqueueManual(user, callId, input.acknowledgeProviderRequest === true);
  }

  @Get('call/:callId/export') @Roles('owner', 'admin') @Header('Cache-Control', 'private, no-store')
  export(@CurrentUser() user: AccessTokenPayload, @Param('callId', ParseUUIDPipe) callId: string, @Query() query: TranscriptExportQueryDto) {
    return this.transcriptions.exportCall(user, callId, query.jobId, query.correctionId, query.source === 'original');
  }

  @Get('call/:callId/corrections') @Header('Cache-Control', 'private, no-store')
  corrections(@CurrentUser() user: AccessTokenPayload, @Param('callId', ParseUUIDPipe) callId: string, @Query() query: CorrectionHistoryQueryDto) {
    return this.transcriptions.listCorrections(user, callId, query.jobId, query.limit, query.offset);
  }

  @Get('call/:callId/corrections/:correctionId') @Header('Cache-Control', 'private, no-store')
  correction(@CurrentUser() user: AccessTokenPayload, @Param('callId', ParseUUIDPipe) callId: string, @Param('correctionId', ParseUUIDPipe) correctionId: string, @Query() query: CorrectionJobQueryDto) {
    return this.transcriptions.getCorrection(user, callId, query.jobId, correctionId);
  }

  @Post('call/:callId/corrections') @Roles('owner', 'admin') @Header('Cache-Control', 'private, no-store')
  correct(@CurrentUser() user: AccessTokenPayload, @Param('callId', ParseUUIDPipe) callId: string, @Body() input: TranscriptCorrectionDto) {
    return this.transcriptions.correctCall(user, callId, input);
  }

  @Post('jobs/:jobId/retry') @Roles('owner','admin') @Header('Cache-Control','private, no-store')
  retry(@CurrentUser() user:AccessTokenPayload,@Param('jobId',ParseUUIDPipe) jobId:string,@Body() input:ProviderAcknowledgementDto){
    return this.transcriptions.retry(user,jobId,input.acknowledgeProviderRequest===true);
  }

  @Get('call/:callId/recording') @Header('Cache-Control', 'private, no-store') @Header('X-Content-Type-Options','nosniff')
  async recording(@CurrentUser() user: AccessTokenPayload, @Param('callId', ParseUUIDPipe) callId: string): Promise<StreamableFile> {
    const recordingId = await this.transcriptions.scopedRecordingId(user, callId);
    const audio = await this.recordings.streamRecording(recordingId, user.tenantId);
    return new StreamableFile(audio.stream, { type: audio.mimeType, length: Number(audio.sizeBytes) });
  }
}
