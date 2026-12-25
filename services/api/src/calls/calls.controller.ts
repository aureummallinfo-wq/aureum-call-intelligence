import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  PayloadTooLargeException,
  HttpException,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { Request } from 'express';
import multer = require('multer');

import { CallsService, IngestionResponse } from './calls.service';
import { BatchCallIngestionDto } from './dto/batch-call-ingestion.dto';
import { CurrentUser, Public, Roles } from '../auth/auth.guard';
import { AccessTokenPayload } from '../auth/jwt.service';
import { Response } from 'express';

const MAX_RECORDING_SIZE = 50 * 1024 * 1024;
const MAX_MULTIPART_SIZE = 55 * 1024 * 1024;
let activeUploads = 0;

@Controller('calls')
export class CallsController {
  constructor(private readonly calls: CallsService) {}

  @Get('client-event/:eventId')
  async byClientEvent(
    @CurrentUser() user: AccessTokenPayload,
    @Param('eventId', new ParseUUIDPipe({ version: '4' })) eventId: string,
  ) {
    const call = await this.calls.findByClientEvent(user, eventId);
    if (!call) throw new NotFoundException({ code: 'CALL_NOT_FOUND', message: 'Call has not synced or is unavailable.' });
    return call;
  }

  @Get()
  async list(
    @CurrentUser() user: AccessTokenPayload,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.calls.findCalls(user, page ? parseInt(page, 10) : 1, limit ? parseInt(limit, 10) : 50);
  }

  @Get('export/csv')
  @Roles('owner', 'admin', 'manager')
  async exportCsv(
    @CurrentUser() user: AccessTokenPayload,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Res() res?: Response,
  ) {
    const rows = await this.calls.exportCalls(user, from, to);
    const header = 'ID,Date,Direction,Result,Duration(s),RemoteNumberLast4,HasRecording,DeviceId\n';
    const csv = header + rows.map((r: any) =>
      `${r.id},${r.occurredAt},${r.direction},${r.result},${r.durationSeconds},${r.remoteNumberLast4 || ''},${r.hasRecording},${r.deviceId}`
    ).join('\n');
    res!.setHeader('Content-Type', 'text/csv');
    res!.setHeader('Content-Disposition', `attachment; filename="calls-export-${new Date().toISOString().slice(0, 10)}.csv"`);
    res!.send(csv);
  }

  @Get(':id')
  async detail(
    @CurrentUser() user: AccessTokenPayload,
    @Param('id') id: string,
  ) {
    const call = await this.calls.findById(user, id);
    if (!call) throw new NotFoundException({ code: 'CALL_NOT_FOUND', message: 'Call not found.' });
    return call;
  }

  @Post('batch')
  @Public()
  @HttpCode(200)
  async ingestJson(
    @Headers('x-tenant-id') tenantId: string | undefined,
    @Headers('x-device-id') deviceId: string | undefined,
    @Headers('x-device-token') deviceToken: string | undefined,
    @Headers('idempotency-key') batchKey: string | undefined,
    @Headers('x-correlation-id') correlationId: string | undefined,
    @Body() body: unknown,
    @Req() req: Request,
  ): Promise<IngestionResponse> {
    // If this is multipart, delegate to the multipart handler
    const ct = req.headers['content-type'] ?? '';
    if (ct.includes('multipart/form-data')) {
      if (activeUploads >= 2) throw new HttpException('Upload capacity reached; retry shortly', 429);
      activeUploads++;
      try {
        return await this.ingestMultipart(tenantId, deviceId, deviceToken, batchKey, correlationId, req);
      } finally { activeUploads--; }
    }

    this.validateHeaders(tenantId, deviceId, deviceToken, batchKey, correlationId);
    const events = this.validateEvents(body).events;
    this.validateRecordingClaims(events, new Map());

    return this.calls.ingestBatch({
      tenantId: tenantId!,
      deviceId: deviceId!,
      deviceToken: deviceToken!,
      batchKey: batchKey!,
      correlationId: correlationId || randomUUID(),
      events,
    });
  }

  private async ingestMultipart(
    tenantId: string | undefined,
    deviceId: string | undefined,
    deviceToken: string | undefined,
    batchKey: string | undefined,
    correlationId: string | undefined,
    req: Request,
  ): Promise<IngestionResponse> {
    this.validateHeaders(tenantId, deviceId, deviceToken, batchKey, correlationId);
    // Authenticate before allocating buffers or parsing multipart data.
    await this.calls.authorizeDevice(tenantId!, deviceId!, deviceToken!, correlationId || randomUUID());
    const contentLength = Number(req.headers['content-length']);
    if (!Number.isSafeInteger(contentLength) || contentLength <= 0 || contentLength > MAX_MULTIPART_SIZE) {
      throw new PayloadTooLargeException('Multipart request must provide a content length no greater than 55 MiB');
    }

    // Multer exports a CommonJS function (`export = multer` in its types).
    // A dynamic import transpiles to require() here and provides no `.default`.
    const upload = multer({
      storage: multer.memoryStorage(),
      limits: { fileSize: MAX_RECORDING_SIZE, files: 101, fields: 1, fieldSize: 1024 * 1024, parts: 102 },
    });

    await new Promise<void>((resolve, reject) => {
      upload.any()(req as any, {} as any, (err: any) => {
        if (err) reject(new BadRequestException(err.message));
        else resolve();
      });
    });

    const files = (req as any).files as Express.Multer.File[] | undefined;

    // Parse events JSON
    const eventsFiles = files?.filter((f) => f.fieldname === 'events') ?? [];
    const eventsField = (req as any).body?.events;
    if (eventsFiles.length > 1 || (eventsFiles.length && eventsField !== undefined)) {
      throw new BadRequestException({ code: 'INVALID_EVENTS_JSON', message: 'Provide exactly one events part.' });
    }
    const eventsJson = eventsFiles[0]?.buffer.toString('utf-8') ?? eventsField;
    if (typeof eventsJson !== 'string') {
      throw new BadRequestException({
        code: 'MISSING_EVENTS',
        message: 'Multipart request must include an "events" part.',
      });
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(eventsJson);
    } catch {
      throw new BadRequestException({
        code: 'INVALID_EVENTS_JSON',
        message: 'The "events" part must contain valid JSON.',
      });
    }

    const body = this.validateEvents(parsed);

    // Extract recording buffers
    const recordings = new Map<string, Buffer>();
    if (files) {
      const eventFields = new Set(body.events.map(event => 'recording_' + event.eventId));
      for (const file of files) {
        if (file.fieldname === 'events') continue;
        if (!eventFields.has(file.fieldname) || recordings.has(file.fieldname) || !file.buffer?.length ||
            file.mimetype !== 'audio/mp4') {
          throw new BadRequestException({ code: 'INVALID_RECORDING_ATTACHMENT',
            message: 'Each recording must be a nonempty audio/mp4 file matching exactly one event ID.' });
        }
        recordings.set(file.fieldname, file.buffer);
      }
    }
    this.validateRecordingClaims(body.events, recordings);

    return this.calls.ingestBatch({
      tenantId: tenantId!,
      deviceId: deviceId!,
      deviceToken: deviceToken!,
      batchKey: batchKey!,
      correlationId: correlationId || randomUUID(),
      events: body.events,
      recordings: recordings.size > 0 ? recordings : undefined,
    });
  }

  private validateEvents(parsed: unknown): BatchCallIngestionDto {
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Expected an events object.' });
    }
    const body = plainToInstance(BatchCallIngestionDto, parsed);
    const errors = validateSync(body, { whitelist: true, forbidNonWhitelisted: true });
    if (errors.length) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Invalid call event data.' });
    if (new Set(body.events.map(event => event.eventId.toLowerCase())).size !== body.events.length) {
      throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Duplicate event IDs in a batch.' });
    }
    return body;
  }

  private validateRecordingClaims(events: BatchCallIngestionDto['events'], recordings: Map<string, Buffer>): void {
    for (const event of events) {
      const attached = recordings.has('recording_' + event.eventId);
      if ((event.hasRecording === true && !attached) || (event.hasRecording === false && attached)) {
        throw new BadRequestException({ code: 'INVALID_RECORDING_ATTACHMENT',
          message: 'hasRecording must match the actual recording attachment.' });
      }
    }
  }

  private validateHeaders(
    tenantId: string | undefined,
    deviceId: string | undefined,
    deviceToken: string | undefined,
    batchKey: string | undefined,
    correlationId: string | undefined,
  ): void {
    if (!tenantId || !UUID_V4.test(tenantId)) {
      throw new BadRequestException(headerError('X-Tenant-Id'));
    }
    if (!deviceId || !UUID_V4.test(deviceId)) {
      throw new BadRequestException(headerError('X-Device-Id'));
    }
    if (!deviceToken || deviceToken.length < 32 || deviceToken.length > 512) {
      throw new UnauthorizedException({
        code: 'DEVICE_CREDENTIAL_REQUIRED',
        message: 'A valid device credential is required.',
      });
    }
    if (!batchKey || batchKey.length > 180) {
      throw new BadRequestException(headerError('Idempotency-Key'));
    }
    if (correlationId !== undefined && correlationId.length > 180) {
      throw new BadRequestException(headerError('X-Correlation-Id'));
    }
  }
}

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function headerError(header: string): object {
  return {
    code: 'INVALID_REQUEST_HEADER',
    message: `${header} is missing or invalid.`,
    field: header,
  };
}
