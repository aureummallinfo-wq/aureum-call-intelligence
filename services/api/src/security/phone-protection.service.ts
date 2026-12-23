import { Injectable } from '@nestjs/common';
import { createCipheriv, createHmac, randomBytes } from 'node:crypto';

export interface ProtectedPhoneNumber {
  ciphertext: Buffer;
  matchingHash: Buffer;
  lastFour: string;
}

@Injectable()
export class PhoneProtectionService {
  private readonly encryptionKey = readKey('PHONE_ENCRYPTION_KEY_B64', 32, true);
  private readonly matchingKey = readKey('PHONE_MATCH_KEY_B64', 32, false);

  protect(tenantId: string, e164: string): ProtectedPhoneNumber {
    const normalized = normalizeE164(e164);
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey, nonce);
    cipher.setAAD(Buffer.from(`tenant:${tenantId}`, 'utf8'));
    const encrypted = Buffer.concat([
      cipher.update(normalized, 'utf8'),
      cipher.final(),
    ]);
    const authenticationTag = cipher.getAuthTag();

    return {
      ciphertext: Buffer.concat([nonce, authenticationTag, encrypted]),
      matchingHash: createHmac('sha256', this.matchingKey)
        .update(tenantId, 'utf8')
        .update('\0', 'utf8')
        .update(normalized, 'utf8')
        .digest(),
      lastFour: normalized.slice(-4),
    };
  }
}

function normalizeE164(value: string): string {
  const normalized = value.replace(/[\s()-]/g, '');
  if (!/^\+[1-9]\d{6,14}$/.test(normalized)) {
    throw new Error('The phone number is not valid E.164.');
  }
  return normalized;
}

function readKey(
  name: string,
  requiredLength: number,
  exactLength: boolean,
): Buffer {
  const encoded = process.env[name];
  if (!encoded) throw new Error(`${name} must be configured`);
  const key = Buffer.from(encoded, 'base64');
  if (exactLength && key.length !== requiredLength) {
    throw new Error(`${name} must contain exactly ${requiredLength} bytes`);
  }
  if (!exactLength && key.length < requiredLength) {
    throw new Error(`${name} must contain at least ${requiredLength} bytes`);
  }
  return key;
}
