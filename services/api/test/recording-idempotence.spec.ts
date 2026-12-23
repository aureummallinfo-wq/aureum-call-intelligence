import { ConflictException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { RecordingsService } from '../src/recordings/recordings.service';
import type { DatabaseService } from '../src/database/database.service';

describe('immutable recording persistence', () => {
  const tenant = randomUUID();
  const call = randomUUID();
  const audio = Buffer.from('unit-test-audio');
  let root: string;
  let previous: string | undefined;
  let stored: any;
  let insertCount: number;
  let service: RecordingsService;
  let tenantExists: boolean;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'aureum-recording-unit-'));
    previous = process.env.RECORDING_STORAGE_PATH;
    process.env.RECORDING_STORAGE_PATH = root;
    stored = undefined;
    insertCount = 0;
    tenantExists = true;
    const client = { query: jest.fn(async (sql: string, args: any[]) => {
      if (sql.includes('FROM call_events')) return { rowCount: tenantExists ? 1 : 0, rows: tenantExists ? [{ id: call }] : [] };
      if (sql.includes('FROM call_recordings')) return { rowCount: stored ? 1 : 0, rows: stored ? [stored] : [] };
      if (sql.includes('INSERT INTO call_recordings')) {
        insertCount++;
        stored = { id: args[0], file_path: args[3], mime_type: args[4], size_bytes: String(args[5]),
          sha256: args[6], duration_ms: null, created_at: new Date() };
        return { rowCount: 1, rows: [] };
      }
      throw new Error('Unexpected mock query');
    }) };
    const database = { inTenantTransaction: async (id: string, fn: any) => {
      expect(id).toBe(tenant);
      return fn(client);
    } } as unknown as DatabaseService;
    service = new RecordingsService(database);
  });

  afterEach(() => {
    if (previous === undefined) delete process.env.RECORDING_STORAGE_PATH;
    else process.env.RECORDING_STORAGE_PATH = previous;
    // Only the unique test fixture directory created above, never app data.
    const resolved = fs.realpathSync(root);
    const tempRoot = fs.realpathSync(os.tmpdir());
    if (path.dirname(resolved) !== tempRoot || !path.basename(resolved).startsWith('aureum-recording-unit-')) {
      throw new Error('Refusing to clean up outside unique unit-test directory');
    }
    fs.rmSync(resolved, { recursive: true, force: true });
  });

  it('returns identical recording ID and leaves bytes/metadata untouched on exact retry', async () => {
    const first = await service.storeRecording(tenant, call, audio, 'audio/mp4');
    const second = await service.storeRecording(tenant, call, audio, 'audio/mp4');
    expect(second.id).toBe(first.id);
    expect(second.filePath).toBe(first.filePath);
    expect(insertCount).toBe(1);
    expect(fs.readFileSync(path.join(root, first.filePath))).toEqual(audio);
    expect(fs.readdirSync(path.join(root, tenant))).toHaveLength(1);
  });

  it('rejects different audio and MIME without replacing an existing original', async () => {
    const first = await service.storeRecording(tenant, call, audio, 'audio/mp4');
    await expect(service.storeRecording(tenant, call, Buffer.from('other-audio'), 'audio/mp4')).rejects.toBeInstanceOf(ConflictException);
    await expect(service.storeRecording(tenant, call, audio, 'audio/ogg')).rejects.toBeInstanceOf(ConflictException);
    expect(insertCount).toBe(1);
    expect(fs.readFileSync(path.join(root, first.filePath))).toEqual(audio);
  });

  it('repairs only a missing original using identical audio and existing ID', async () => {
    const first = await service.storeRecording(tenant, call, audio, 'audio/mp4');
    fs.unlinkSync(path.join(root, first.filePath));
    await expect(service.storeRecording(tenant, call, Buffer.from('replacement'), 'audio/mp4')).rejects.toBeInstanceOf(ConflictException);
    const repaired = await service.storeRecording(tenant, call, audio, 'audio/mp4');
    expect(repaired.id).toBe(first.id);
    expect(fs.readFileSync(path.join(root, first.filePath))).toEqual(audio);
    expect(insertCount).toBe(1);
  });

  it('refuses to overwrite corrupted original bytes even on exact upload retry', async () => {
    const first = await service.storeRecording(tenant, call, audio, 'audio/mp4');
    const corrupted = Buffer.alloc(audio.length, 'x');
    fs.writeFileSync(path.join(root, first.filePath), corrupted);
    await expect(service.storeRecording(tenant, call, audio, 'audio/mp4')).rejects.toBeInstanceOf(ConflictException);
    expect(fs.readFileSync(path.join(root, first.filePath))).toEqual(corrupted);
  });

  it('will not create a file when the canonical tenant call does not exist', async () => {
    tenantExists = false;
    await expect(service.storeRecording(tenant, call, audio, 'audio/mp4')).rejects.toBeInstanceOf(NotFoundException);
    expect(fs.readdirSync(root)).toHaveLength(0);
  });
});
