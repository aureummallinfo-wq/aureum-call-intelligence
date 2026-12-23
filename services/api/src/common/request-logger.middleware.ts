import { Injectable, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Request, Response, NextFunction } from 'express';

@Injectable()
export class RequestLoggerMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    const requestId = (req.headers['x-request-id'] as string) || randomUUID();
    const start = Date.now();

    res.setHeader('X-Request-Id', requestId);

    res.on('finish', () => {
      const duration = Date.now() - start;
      const log = {
        timestamp: new Date().toISOString(),
        requestId,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        duration,
        ip: req.ip,
        userAgent: req.headers['user-agent']?.slice(0, 120),
        tenantId: (req as any).user?.tenantId,
        userId: (req as any).user?.sub,
      };

      if (res.statusCode >= 500) {
        console.error(JSON.stringify(log));
      } else if (res.statusCode >= 400) {
        console.warn(JSON.stringify(log));
      } else {
        console.log(JSON.stringify(log));
      }
    });

    next();
  }
}
