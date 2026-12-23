import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

// Domain separation means changing the Cartesia cipher does not expose or reuse
// keys that are used for other application secrets.
function credentialKey(): Buffer {
  const master = process.env.ENCRYPTION_MASTER_KEY;
  if (!master || !/^[0-9a-f]{64}$/i.test(master)) {
    throw new Error('Transcription credential encryption is not configured');
  }
  return Buffer.from(hkdfSync('sha256', Buffer.from(master, 'hex'),
    'aureum-call-intelligence', 'cartesia-credential-v1', 32));
}

function binding(tenantId: string, version: string): Buffer {
  return Buffer.from(JSON.stringify(['cartesia', 'v1', tenantId, version]), 'utf8');
}

export function validCredential(apiKey: string): boolean {
  return typeof apiKey === 'string' && /^[a-zA-Z0-9._~-]{16,512}$/.test(apiKey);
}

export function encryptCredential(tenantId: string, version: string, apiKey: string): string {
  if (!validCredential(apiKey)) throw new Error('Invalid transcription credential format');
  const key = credentialKey();
  try {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(binding(tenantId, version));
    const ciphertext = Buffer.concat([cipher.update(apiKey, 'utf8'), cipher.final()]);
    return ['v1', nonce.toString('base64url'), cipher.getAuthTag().toString('base64url'),
      ciphertext.toString('base64url')].join('.');
  } finally {
    key.fill(0);
  }
}

export function decryptCredential(tenantId: string, version: string, envelope: string): string {
  const key = credentialKey();
  try {
    const match = /^v1\.([\w-]{16})\.([\w-]{22})\.([\w-]{22,683})$/.exec(envelope);
    if (!match) throw new Error('Invalid envelope');
    const [, nonceEncoded, tagEncoded, dataEncoded] = match;
    const nonce = Buffer.from(nonceEncoded, 'base64url');
    const tag = Buffer.from(tagEncoded, 'base64url');
    const data = Buffer.from(dataEncoded, 'base64url');
    if ([nonce, tag, data].some((b, i) => b.toString('base64url') !== match[i + 1])) throw new Error('Invalid envelope');
    if (nonce.length !== 12 || tag.length !== 16) throw new Error('Invalid envelope');
    const decipher = createDecipheriv('aes-256-gcm', key, nonce);
    decipher.setAAD(binding(tenantId, version));
    decipher.setAuthTag(tag);
    const clear = Buffer.concat([decipher.update(data), decipher.final()]);
    try {
      const apiKey = clear.toString('utf8');
      if (!validCredential(apiKey)) throw new Error('Invalid credential');
      return apiKey;
    } finally {
      clear.fill(0);
    }
  } catch {
    throw new Error('Unable to decrypt transcription credential');
  } finally {
    key.fill(0);
  }
}
