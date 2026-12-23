import { Logger } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import { EmailService } from '../src/email/email.service';

jest.mock('nodemailer', () => ({ createTransport: jest.fn() }));

describe('Email delivery isolation', () => {
  const keys = ['NODE_ENV', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM'] as const;
  const originalEnv = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const createTransport = jest.mocked(nodemailer.createTransport);
  const sendMail = jest.fn();
  const options = {
    to: 'synthetic-recipient@example.invalid',
    subject: 'Synthetic subject',
    html: 'Synthetic verification link token',
  };

  function configureSmtp() {
    process.env.SMTP_HOST = 'smtp.example.invalid';
    process.env.SMTP_PORT = '465';
    process.env.SMTP_SECURE = 'true';
    process.env.SMTP_USER = 'synthetic-user';
    process.env.SMTP_PASS = 'synthetic-password';
    process.env.SMTP_FROM = 'sender@example.invalid';
  }

  beforeEach(() => {
    for (const key of keys) delete process.env[key];
    process.env.NODE_ENV = 'production';
    jest.resetAllMocks();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    createTransport.mockReturnValue({ sendMail } as unknown as nodemailer.Transporter);
    sendMail.mockResolvedValue({ accepted: [options.to] });
  });

  afterEach(() => {
    for (const key of keys) {
      if (originalEnv[key] === undefined) delete process.env[key];
      else process.env[key] = originalEnv[key];
    }
    jest.restoreAllMocks();
  });

  it('does not create a transport or claim delivery without config', async () => {
    const email = new EmailService();
    await expect(email.send(options)).rejects.toThrow('Email delivery is disabled or not configured.');
    expect(createTransport).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
    expect(Logger.prototype.log).not.toHaveBeenCalled();
  });

  it.each(['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS'] as const)('does not create transport with missing %s', async key => {
    configureSmtp();
    delete process.env[key];
    await expect(new EmailService().send(options)).rejects.toThrow('Email delivery is disabled or not configured.');
    expect(createTransport).not.toHaveBeenCalled();
  });

  it('rejects invalid ports without creating a transport', async () => {
    configureSmtp();
    process.env.SMTP_PORT = 'not-a-port';
    await expect(new EmailService().send(options)).rejects.toThrow('Email delivery is disabled or not configured.');
    expect(createTransport).not.toHaveBeenCalled();
  });

  it('never creates a transport in tests even with full credentials', async () => {
    configureSmtp();
    process.env.NODE_ENV = 'test';
    await expect(new EmailService().send(options)).rejects.toThrow('Email delivery is disabled or not configured.');
    expect(createTransport).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('allows explicitly configured production delivery without logging private fields', async () => {
    configureSmtp();
    await new EmailService().send(options);
    expect(createTransport).toHaveBeenCalledWith({
      host: 'smtp.example.invalid', port: 465, secure: true,
      auth: { user: 'synthetic-user', pass: 'synthetic-password' },
    });
    expect(sendMail).toHaveBeenCalledWith({ ...options, from: 'sender@example.invalid', text: undefined });
    expect(Logger.prototype.log).toHaveBeenCalledTimes(1);
    expect(Logger.prototype.log).toHaveBeenCalledWith('SMTP email delivery completed.');
  });

  it('sanitizes provider errors instead of logging/rethrowing private content', async () => {
    configureSmtp();
    sendMail.mockRejectedValue(new Error('synthetic-recipient@example.invalid synthetic-password synthetic-reset-token'));
    await expect(new EmailService().send(options)).rejects.toThrow(/^Email delivery failed\.$/);
    expect(Logger.prototype.error).toHaveBeenCalledTimes(1);
    expect(Logger.prototype.error).toHaveBeenCalledWith('SMTP email delivery failed.');
  });
});
