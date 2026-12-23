import { Injectable, Logger } from '@nestjs/common';

@Injectable()
export class ErrorAlertingService {
  private readonly logger = new Logger(ErrorAlertingService.name);
  private readonly slackWebhook = process.env.SLACK_WEBHOOK_URL;
  private readonly environment = process.env.NODE_ENV || 'development';
  private readonly throttleMs = 60_000;
  private readonly recent = new Map<string, number>();

  async alert(severity: 'error' | 'warning' | 'info', title: string, details?: Record<string, any>) {
    this.logger[severity === 'error' ? 'error' : 'warn'](
      `[alert] ${title}`,
      details ? JSON.stringify(details) : undefined,
    );

    if (!this.slackWebhook) return;

    const key = `${severity}:${title}`;
    const now = Date.now();
    const last = this.recent.get(key) ?? 0;
    if (now - last < this.throttleMs) return;
    this.recent.set(key, now);

    if (this.recent.size > 100) {
      const cutoff = now - this.throttleMs * 2;
      for (const [k, t] of this.recent) if (t < cutoff) this.recent.delete(k);
    }

    const emoji = severity === 'error' ? ':rotating_light:' : severity === 'warning' ? ':warning:' : ':information_source:';
    const color = severity === 'error' ? '#dc2626' : severity === 'warning' ? '#f59e0b' : '#3b82f6';
    const payload = {
      text: `${emoji} *${title}*`,
      attachments: [
        {
          color,
          fields: [
            { title: 'Environment', value: this.environment, short: true },
            { title: 'Severity', value: severity, short: true },
            ...(details
              ? Object.entries(details).map(([k, v]) => ({
                  title: k,
                  value: typeof v === 'string' ? v : JSON.stringify(v),
                  short: true,
                }))
              : []),
          ],
          ts: Math.floor(now / 1000),
        },
      ],
    };

    try {
      await fetch(this.slackWebhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(5000),
      });
    } catch (err: any) {
      this.logger.warn(`Failed to post alert to Slack: ${err.message}`);
    }
  }

  alertException(err: Error, context?: Record<string, any>) {
    // Database/provider exceptions can include sensitive values. Never send
    // exception messages or stack traces to the external alert destination.
    return this.alert('error', 'Unhandled exception', {
      ...context,
      errorType: err.name,
    });
  }
}
