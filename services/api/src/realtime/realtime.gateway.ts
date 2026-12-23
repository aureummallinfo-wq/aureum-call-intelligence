import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
} from '@nestjs/websockets';
import { Injectable, Logger } from '@nestjs/common';
import { Server, Socket } from 'socket.io';

import { JwtService } from '../auth/jwt.service';

@Injectable()
@WebSocketGateway({
  cors: {
    origin: (process.env.CORS_ORIGINS || '*').split(',').map((o) => o.trim()),
    credentials: true,
  },
  namespace: '/events',
})
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(RealtimeGateway.name);
  private readonly expirationTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly jwt: JwtService) {}

  handleConnection(client: Socket) {
    const token = this.extractToken(client);
    if (!token) {
      this.logger.warn(`Client ${client.id} rejected: no auth token`);
      client.emit('error', { code: 'UNAUTHORIZED', message: 'Auth token required' });
      client.disconnect(true);
      return;
    }

    try {
      const payload = this.jwt.verifyAccess(token);
      const requestedTenant = client.handshake.query['tenantId'];

      if (requestedTenant && requestedTenant !== payload.tenantId) {
        this.logger.warn(
          `Client ${client.id} rejected: tenant mismatch ` +
          `(token=${payload.tenantId}, requested=${requestedTenant})`,
        );
        client.emit('error', { code: 'TENANT_MISMATCH', message: 'Cannot join another tenant' });
        client.disconnect(true);
        return;
      }

      client.data.userId = payload.sub;
      client.data.tenantId = payload.tenantId;
      client.data.role = payload.role;

      const remaining = (payload.exp ?? 0) * 1000 - Date.now();
      if (remaining <= 0) throw new Error('Expired token');
      const timer = setTimeout(() => client.disconnect(true), Math.min(remaining, 2_147_483_647));
      timer.unref();
      this.expirationTimers.set(client.id, timer);
      void client.join(`tenant:${payload.tenantId}`);
      this.logger.debug(`Client ${client.id} joined tenant:${payload.tenantId} as user ${payload.sub}`);
    } catch (err: any) {
      this.logger.warn(`Client ${client.id} rejected: invalid token (${err.message})`);
      client.emit('error', { code: 'INVALID_TOKEN', message: 'Invalid or expired token' });
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket) {
    clearTimeout(this.expirationTimers.get(client.id));
    this.expirationTimers.delete(client.id);
    this.logger.debug(`Client ${client.id} disconnected`);
  }

  private extractToken(client: Socket): string | null {
    const authHeader = client.handshake.headers['authorization'];
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      return authHeader.slice(7);
    }
    const authQuery = client.handshake.auth?.token;
    if (typeof authQuery === 'string') return authQuery;
    return null;
  }

  emitToTenant(tenantId: string, event: string, payload: any) {
    this.server?.to(`tenant:${tenantId}`).emit(event, payload);
  }

  emitCallIngested(tenantId: string, callData: any) {
    this.emitToTenant(tenantId, 'call:ingested', callData);
  }

  emitDeviceStatus(tenantId: string, deviceData: any) {
    this.emitToTenant(tenantId, 'device:status', deviceData);
  }

  emitWebhookDelivered(tenantId: string, webhookData: any) {
    this.emitToTenant(tenantId, 'webhook:delivered', webhookData);
  }
}
