import { Injectable, Logger } from '@nestjs/common';
import * as nodemailer from 'nodemailer';

export interface EmailOptions {
  to: string;
  subject: string;
  html: string;
  text?: string;
}

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private readonly transporter?: nodemailer.Transporter;

  constructor() {
    // Tests must remain offline even when a developer or CI runner inherits
    // valid SMTP credentials. Never attempt anonymous/default-host delivery.
    if (process.env.NODE_ENV === 'test') return;
    const host = process.env.SMTP_HOST?.trim();
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;
    const port = Number(process.env.SMTP_PORT || '587');
    if (!host || !user?.trim() || !pass?.trim() || !Number.isInteger(port) || port < 1 || port > 65535) {
      this.logger.warn('SMTP delivery is disabled: configuration is incomplete or invalid.');
      return;
    }
    try {
      this.transporter = nodemailer.createTransport({
        host,
        port,
        secure: process.env.SMTP_SECURE === 'true',
        auth: { user, pass },
      });
    } catch {
      this.logger.warn('SMTP delivery is disabled: transport initialization failed.');
    }
  }

  async send(options: EmailOptions): Promise<void> {
    if (!this.transporter) throw new Error('Email delivery is disabled or not configured.');
    try {
      await this.transporter.sendMail({
        from: process.env.SMTP_FROM || '"Aureum Call Intelligence" <noreply@aureum.io>',
        to: options.to,
        subject: options.subject,
        html: options.html,
        text: options.text,
      });
      this.logger.log('SMTP email delivery completed.');
    } catch {
      // Provider errors may include recipient addresses, message content,
      // credentials or authentication/reset links. Do not log or rethrow them.
      this.logger.error('SMTP email delivery failed.');
      throw new Error('Email delivery failed.');
    }
  }

  async sendPasswordReset(email: string, token: string): Promise<void> {
    const resetUrl = `${process.env.APP_URL || 'https://app.aureum.io'}/reset-password?token=${token}`;
    await this.send({
      to: email,
      subject: 'Reset your password — Aureum',
      html: `
        <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:32px">
          <h2 style="color:#1a1a1a;margin-bottom:16px">Reset your password</h2>
          <p style="color:#555;line-height:1.6">You requested a password reset for your Aureum account. Click the button below to set a new password:</p>
          <a href="${resetUrl}" style="display:inline-block;background:#D4AF37;color:#000;padding:12px 32px;border-radius:8px;text-decoration:none;font-weight:600;margin:24px 0">Reset password</a>
          <p style="color:#888;font-size:13px">This link expires in 1 hour. If you didn't request this, ignore this email.</p>
        </div>
      `,
      text: `Reset your password: ${resetUrl}`,
    });
  }

  async sendWelcome(email: string, tenantName: string): Promise<void> {
    await this.send({
      to: email,
      subject: `Welcome to Aureum — ${tenantName} is ready`,
      html: `
        <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:32px">
          <h2 style="color:#1a1a1a;margin-bottom:16px">Welcome to Aureum Call Intelligence</h2>
          <p style="color:#555;line-height:1.6">Your workspace <strong>${tenantName}</strong> has been created. Here's what to do next:</p>
          <ol style="color:#555;line-height:2">
            <li>Download the Aureum app on your team's Android devices</li>
            <li>Generate enrollment codes from your admin dashboard</li>
            <li>Start tracking calls automatically</li>
          </ol>
          <a href="${process.env.APP_URL || 'https://app.aureum.io'}/login" style="display:inline-block;background:#D4AF37;color:#000;padding:12px 32px;border-radius:8px;text-decoration:none;font-weight:600;margin:24px 0">Go to dashboard</a>
        </div>
      `,
    });
  }

  async sendEmailVerification(email: string, token: string): Promise<void> {
    const verifyUrl = `${process.env.APP_URL || 'https://app.aureum.io'}/verify-email?token=${token}`;
    await this.send({
      to: email,
      subject: 'Verify your email — Aureum',
      html: `
        <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:32px">
          <h2 style="color:#1a1a1a;margin-bottom:16px">Verify your email</h2>
          <p style="color:#555;line-height:1.6">Please confirm your email address to activate your Aureum account:</p>
          <a href="${verifyUrl}" style="display:inline-block;background:#D4AF37;color:#000;padding:12px 32px;border-radius:8px;text-decoration:none;font-weight:600;margin:24px 0">Verify email</a>
          <p style="color:#888;font-size:13px">This link expires in 24 hours.</p>
        </div>
      `,
      text: `Verify your email: ${verifyUrl}`,
    });
  }

  async sendBillingReceipt(email: string, plan: string, amount: string, currency: string): Promise<void> {
    await this.send({
      to: email,
      subject: `Payment receipt — Aureum ${plan}`,
      html: `
        <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:32px">
          <h2 style="color:#1a1a1a;margin-bottom:16px">Payment received</h2>
          <table style="width:100%;border-collapse:collapse;margin:16px 0">
            <tr><td style="padding:8px 0;color:#888">Plan</td><td style="padding:8px 0;text-align:right;font-weight:600">${plan}</td></tr>
            <tr><td style="padding:8px 0;color:#888">Amount</td><td style="padding:8px 0;text-align:right;font-weight:600">${currency} ${amount}</td></tr>
            <tr><td style="padding:8px 0;color:#888">Date</td><td style="padding:8px 0;text-align:right">${new Date().toLocaleDateString('en-PK')}</td></tr>
          </table>
          <p style="color:#888;font-size:13px">Thank you for choosing Aureum. Manage your subscription in the admin dashboard.</p>
        </div>
      `,
    });
  }
}
