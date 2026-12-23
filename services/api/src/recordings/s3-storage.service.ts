import { Injectable, Logger } from '@nestjs/common';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Readable } from 'node:stream';

export interface StorageBackend {
  store(key: string, data: Buffer, mimeType: string): Promise<void>;
  getStream(key: string): Promise<{ stream: Readable; mimeType: string; sizeBytes: number }>;
  delete(key: string): Promise<void>;
  getSignedUrl(key: string, expiresInSeconds?: number): Promise<string | null>;
}

@Injectable()
export class LocalStorageBackend implements StorageBackend {
  private readonly root: string;

  constructor() {
    this.root = process.env.RECORDING_STORAGE_PATH || '/data/recordings';
    fs.mkdirSync(this.root, { recursive: true });
  }

  async store(key: string, data: Buffer, _mimeType: string): Promise<void> {
    const fullPath = path.join(this.root, key);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, data);
  }

  async getStream(key: string): Promise<{ stream: Readable; mimeType: string; sizeBytes: number }> {
    const fullPath = path.join(this.root, key);
    const stat = fs.statSync(fullPath);
    const ext = path.extname(key);
    const mimeType = ext === '.m4a' ? 'audio/mp4' : ext === '.ogg' ? 'audio/ogg' : 'application/octet-stream';
    return { stream: fs.createReadStream(fullPath), mimeType, sizeBytes: stat.size };
  }

  async delete(key: string): Promise<void> {
    const fullPath = path.join(this.root, key);
    if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
  }

  async getSignedUrl(_key: string, _expiresInSeconds?: number): Promise<string | null> {
    return null;
  }
}

@Injectable()
export class S3StorageBackend implements StorageBackend {
  private readonly logger = new Logger(S3StorageBackend.name);
  private s3: any;
  private sdk: any;
  private presigner: any;
  private readonly bucket: string;

  constructor() {
    this.bucket = process.env.S3_BUCKET || 'aureum-recordings';
    this.initClient();
  }

  private async initClient() {
    try {
      this.sdk = await (Function('return import("@aws-sdk/client-s3")')() as Promise<any>);
      this.s3 = new this.sdk.S3Client({
        region: process.env.AWS_REGION || 'us-east-1',
        ...(process.env.S3_ENDPOINT ? { endpoint: process.env.S3_ENDPOINT, forcePathStyle: true } : {}),
      });
      try {
        this.presigner = await (Function('return import("@aws-sdk/s3-request-presigner")')() as Promise<any>);
      } catch { /* presigner optional */ }
    } catch {
      this.logger.warn('AWS SDK not installed — S3 storage unavailable. Install @aws-sdk/client-s3');
    }
  }

  async store(key: string, data: Buffer, mimeType: string): Promise<void> {
    if (!this.s3) throw new Error('S3 client not initialized');
    await this.s3.send(new this.sdk.PutObjectCommand({
      Bucket: this.bucket, Key: key, Body: data,
      ContentType: mimeType, ServerSideEncryption: 'AES256',
    }));
  }

  async getStream(key: string): Promise<{ stream: Readable; mimeType: string; sizeBytes: number }> {
    if (!this.s3) throw new Error('S3 client not initialized');
    const result = await this.s3.send(new this.sdk.GetObjectCommand({ Bucket: this.bucket, Key: key }));
    return {
      stream: result.Body as Readable,
      mimeType: result.ContentType || 'audio/mp4',
      sizeBytes: result.ContentLength || 0,
    };
  }

  async delete(key: string): Promise<void> {
    if (!this.s3) return;
    await this.s3.send(new this.sdk.DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async getSignedUrl(key: string, expiresInSeconds = 3600): Promise<string | null> {
    if (!this.s3 || !this.presigner) return null;
    try {
      return await this.presigner.getSignedUrl(
        this.s3,
        new this.sdk.GetObjectCommand({ Bucket: this.bucket, Key: key }),
        { expiresIn: expiresInSeconds },
      );
    } catch {
      return null;
    }
  }
}

export function createStorageBackend(): StorageBackend {
  if (process.env.STORAGE_BACKEND === 's3') {
    return new S3StorageBackend();
  }
  return new LocalStorageBackend();
}
