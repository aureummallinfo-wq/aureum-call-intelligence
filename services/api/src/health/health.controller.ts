import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';

import { Public } from '../auth/auth.guard';
import { DatabaseService } from '../database/database.service';

@Controller('health')
export class HealthController {
  constructor(private readonly database: DatabaseService) {}

  @Get()
  @Public()
  async health() {
    const checks: Record<string, string> = {};
    let healthy = true;

    // Database
    try {
      const start = Date.now();
      await this.database.health();
      checks.database = `ok (${Date.now() - start}ms)`;
    } catch {
      checks.database = 'unavailable';
      healthy = false;
    }

    // Redis
    try {
      const redisUrl = new URL(process.env.REDIS_URL || 'redis://localhost:6379');
      const start = Date.now();
      await pingRedis(redisUrl);
      checks.redis = `ok (${Date.now() - start}ms)`;
    } catch {
      checks.redis = 'unavailable';
      healthy = false;
    }

    // Disk (recording storage)
    try {
      const fs = await import('fs/promises');
      const path = process.env.RECORDING_STORAGE_PATH || '/data/recordings';
      if (!(await fs.stat(path)).isDirectory()) throw new Error('Not a directory');
      await fs.access(path, fs.constants.R_OK | fs.constants.W_OK);
      checks.storage = 'ok';
    } catch {
      checks.storage = 'check failed';
      healthy = false;
    }

    if (!healthy) {
      throw new ServiceUnavailableException({ status: 'degraded', checks, time: new Date().toISOString() });
    }

    return {
      status: 'ok',
      version: process.env.npm_package_version || '1.0.0',
      uptime: Math.floor(process.uptime()),
      checks,
      time: new Date().toISOString(),
    };
  }

  @Get('ready')
  @Public()
  async readiness() {
    try {
      await this.database.health();
      return { status: 'ready' };
    } catch {
      throw new ServiceUnavailableException({ status: 'not ready' });
    }
  }

  @Get('metrics')
  @Public()
  async metrics() {
    const mem = process.memoryUsage();
    const cpu = process.cpuUsage();

    const lines = [
      `# HELP process_heap_bytes Node.js heap size in bytes`,
      `# TYPE process_heap_bytes gauge`,
      `process_heap_bytes ${mem.heapUsed}`,
      `# HELP process_rss_bytes Resident set size in bytes`,
      `# TYPE process_rss_bytes gauge`,
      `process_rss_bytes ${mem.rss}`,
      `# HELP process_uptime_seconds Process uptime`,
      `# TYPE process_uptime_seconds gauge`,
      `process_uptime_seconds ${Math.floor(process.uptime())}`,
      `# HELP process_cpu_user_microseconds CPU user time`,
      `# TYPE process_cpu_user_microseconds counter`,
      `process_cpu_user_microseconds ${cpu.user}`,
      `# HELP process_cpu_system_microseconds CPU system time`,
      `# TYPE process_cpu_system_microseconds counter`,
      `process_cpu_system_microseconds ${cpu.system}`,
    ];

    // DB pool stats
    try {
      const poolResult = await this.database.query(
        `SELECT count(*) as active FROM pg_stat_activity WHERE state = 'active'`,
        [],
      );
      lines.push(
        `# HELP db_active_connections Active database connections`,
        `# TYPE db_active_connections gauge`,
        `db_active_connections ${poolResult.rows[0].active}`,
      );
    } catch {}

    return lines.join('\n') + '\n';
  }
}

// Use the configured Redis authentication and require a real RESP PONG,
// rather than treating any listening TCP service as healthy.
export async function pingRedis(url: URL): Promise<void> {
  if (!['redis:', 'rediss:'].includes(url.protocol)) throw new Error('Unsupported Redis URL');
  const net = await import('node:net');
  const tls = await import('node:tls');
  const username = decodeURIComponent(url.username);
  const password = decodeURIComponent(url.password);
  const commands = password ? [username ? ['AUTH', username, password] : ['AUTH', password], ['PING']] : [['PING']];
  const encode = (parts: string[]) => `*${parts.length}\r\n` + parts.map(p => `$${Buffer.byteLength(p)}\r\n${p}\r\n`).join('');
  await new Promise<void>((resolve, reject) => {
    const options = { host: url.hostname, port: Number(url.port || 6379) };
    const socket = url.protocol === 'rediss:' ? tls.connect({ ...options, servername: url.hostname }) : net.createConnection(options);
    let received = '';
    const finish = (err?: Error) => { socket.destroy(); err ? reject(err) : resolve(); };
    socket.once(url.protocol === 'rediss:' ? 'secureConnect' : 'connect', () => socket.write(commands.map(encode).join('')));
    socket.once('error', finish);
    socket.once('end', () => finish(new Error('Redis closed before PONG')));
    socket.setTimeout(2000, () => finish(new Error('Redis health timeout')));
    socket.on('data', chunk => {
      received += chunk.toString('utf8');
      if (received.length > 1024 || received.startsWith('-') || received.includes('\r\n-')) return finish(new Error('Redis rejected health check'));
      if (received === (password ? '+OK\r\n+PONG\r\n' : '+PONG\r\n')) finish();
    });
  });
}
