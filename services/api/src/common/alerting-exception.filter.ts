import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { Request, Response } from 'express';

import { ErrorAlertingService } from './error-alerting.service';

@Catch()
export class AlertingExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(AlertingExceptionFilter.name);

  constructor(private readonly alerting: ErrorAlertingService) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const isHttpException = exception instanceof HttpException;
    const status = isHttpException ? exception.getStatus() : 500;
    const body = isHttpException ? exception.getResponse() : null;

    if (!isHttpException || status >= 500) {
      const err = exception instanceof Error ? exception : new Error(String(exception));
      void this.alerting.alertException(err, {
        method: request.method,
        path: request.path,
        status,
      });
    }

    if (status >= 500) {
      // Provider/database exception messages can embed private conversation
      // text or credential-bearing values. Keep only the exception class for
      // transcription routes, not a raw message or stack.
      const sensitiveRoute = request.path.startsWith('/v1/transcriptions') || request.path.startsWith('/transcriptions');
      this.logger.error(
        `${request.method} ${request.path} → ${status}`,
        exception instanceof Error ? (sensitiveRoute ? exception.name : exception.stack) : undefined,
      );
      response.status(status).json({
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred.',
      });
      return;
    }

    response.status(status).json(body ?? { message: 'Request failed.' });
  }
}
