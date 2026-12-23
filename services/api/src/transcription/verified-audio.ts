import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdtemp, open, realpath, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path = require('node:path');
import { promisify } from 'node:util';
import { AudioPayload, MAX_RECORDING_BYTES, TranscriptionFailure } from './cartesia.provider';

const run = promisify(execFile);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface RecordingSource {
  tenantId: string;
  storagePath: string;
  mimeType: string;
  fileSha256: string;
  sizeBytes: number;
  durationSeconds: number;
}

/** Read exactly the immutable, tenant-owned bytes; verify actual audio using a
 * bounded, no-shell local ffprobe. No URL, playlist, symlink or arbitrary path. */
export async function readVerifiedAudio(job: RecordingSource): Promise<AudioPayload> {
  if ((process.env.STORAGE_BACKEND ?? 'local') !== 'local') throw new TranscriptionFailure('invalid_recording', 'permanent');
  const extension = job.mimeType === 'audio/mp4' ? 'm4a' : job.mimeType === 'audio/ogg' ? 'ogg' : null;
  if (!extension || !UUID.test(job.tenantId) || !/^[a-f0-9]{64}$/.test(job.fileSha256) ||
      !Number.isSafeInteger(job.sizeBytes) || job.sizeBytes <= 0 || job.sizeBytes > MAX_RECORDING_BYTES ||
      !Number.isSafeInteger(job.durationSeconds) || job.durationSeconds <= 0 || job.durationSeconds > 86400) {
    throw new TranscriptionFailure('invalid_recording', 'permanent');
  }
  const parts = job.storagePath.replace(/\\/g, '/').split('/');
  if (parts.length !== 2 || parts[0] !== job.tenantId || !parts[1].endsWith(`.${extension}`) ||
      !UUID.test(parts[1].slice(0, -(extension.length + 1)))) {
    throw new TranscriptionFailure('invalid_recording', 'permanent');
  }

  let file: Buffer;
  try {
    const root = await realpath(process.env.RECORDING_STORAGE_PATH || '/data/recordings');
    const tenantPath = path.join(root, job.tenantId);
    const requested = path.join(tenantPath, parts[1]);
    // Disallow symlink directories and files, including a path redirect into
    // another tenant. open uses O_NOFOLLOW where supported as additional defense.
    if (!(await lstat(tenantPath)).isDirectory() || await realpath(tenantPath) !== tenantPath ||
        !(await lstat(requested)).isFile() || await realpath(requested) !== requested) {
      throw new TranscriptionFailure('invalid_recording', 'permanent');
    }
    const handle = await open(requested, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW));
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size !== job.sizeBytes) throw new TranscriptionFailure('recording_integrity_failed', 'permanent');
      file = Buffer.alloc(info.size);
      let offset = 0;
      while (offset < file.length) {
        const { bytesRead } = await handle.read(file, offset, file.length - offset, offset);
        if (!bytesRead) throw new TranscriptionFailure('recording_integrity_failed', 'permanent');
        offset += bytesRead;
      }
      if ((await handle.stat()).size !== file.length) throw new TranscriptionFailure('recording_integrity_failed', 'permanent');
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (error instanceof TranscriptionFailure) throw error;
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new TranscriptionFailure('recording_missing', 'permanent');
    throw new TranscriptionFailure('recording_integrity_failed', 'permanent');
  }
  if (createHash('sha256').update(file).digest('hex') !== job.fileSha256) {
    throw new TranscriptionFailure('recording_integrity_failed', 'permanent');
  }
  const { seconds, decoded } = await measureAudio(file, extension);
  const expected = Math.max(seconds, job.durationSeconds);
  const incomplete = decoded < expected - Math.max(2, expected * 0.05);
  // Reserve the conservative maximum of actual decoded and container duration.
  return { file, mimeType: job.mimeType, extension, actualSeconds: Math.ceil(Math.max(seconds, decoded)), incomplete };
}

async function measureAudio(file: Buffer, extension: 'm4a' | 'ogg'): Promise<{ seconds: number; decoded: number }> {
  // Probe a unique local copy of the exact hashed payload, so another process
  // cannot alter the bytes between validation and upload. Use only trusted
  // demuxers and local protocol; ffprobe receives no attacker-controlled argv.
  let directory: string | undefined;
  let sample: string | undefined;
  try {
    directory = await mkdtemp(path.join(tmpdir(), 'aureum-stt-'));
    sample = path.join(directory, `audio.${extension}`);
    await writeFile(sample, file, { flag: 'wx', mode: 0o600 });
    // Explicitly disable external MP4 track/data references even if the
    // ffmpeg build's defaults change. A supplied container cannot reference
    // another local file or URL during probing or decoding.
    const demuxerArgs = extension === 'm4a' ? ['-f', 'mov', '-enable_drefs', '0', '-use_absolute_path', '0'] : ['-f', 'ogg'];
    const { stdout } = await run('ffprobe', [
      '-v', 'error', '-protocol_whitelist', 'file,pipe', ...demuxerArgs,
      '-show_entries', 'format=duration:stream=codec_type,duration', '-of', 'json', '-i', sample,
    ], { timeout: 20_000, maxBuffer: 64 * 1024, windowsHide: true, encoding: 'utf8' });
    const seconds = parseProbe(JSON.parse(stdout));
    // Container metadata alone is not sufficient proof of decodability. Decode
    // the entire audio to a null sink without changing the uploaded original.
    const decodedResponse = await run('ffmpeg', [
      '-v', 'error', '-nostdin', '-xerror', '-err_detect', 'explode', '-threads', '1', '-protocol_whitelist', 'file,pipe',
      ...demuxerArgs, '-i', sample, '-map', '0:a:0', '-vn', '-sn', '-dn',
      '-progress', 'pipe:1', '-nostats', '-f', 'null', '-',
    ], { timeout: 90_000, maxBuffer: 512 * 1024, windowsHide: true, encoding: 'utf8' });
    const times = [...decodedResponse.stdout.matchAll(/^out_time_us=(\d+)\r?$/gm)];
    const decoded = times.length ? Number(times[times.length - 1][1]) / 1_000_000 : 0;
    if (!/^progress=end\r?$/m.test(decodedResponse.stdout) || !Number.isFinite(decoded) || decoded <= 0 || decoded > 86400) {
      throw new TranscriptionFailure('invalid_recording', 'permanent');
    }
    return { seconds, decoded };
  } catch (error) {
    if (error instanceof TranscriptionFailure) throw error;
    const processError = error as NodeJS.ErrnoException & { killed?: boolean };
    if (['ENOENT', 'ENOSPC', 'EACCES', 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'].includes(processError.code ?? '') || processError.killed) {
      throw new TranscriptionFailure('probe_unavailable', 'retryable');
    }
    throw new TranscriptionFailure('invalid_recording', 'permanent');
  } finally {
    if (sample) await unlink(sample).catch(() => undefined);
    if (directory) await rmdir(directory).catch(() => undefined);
  }
}

export function parseProbe(result: unknown): number {
  if (!result || typeof result !== 'object') throw new TranscriptionFailure('invalid_recording', 'permanent');
  const r = result as { format?: { duration?: unknown }; streams?: Array<{ codec_type?: unknown; duration?: unknown }> };
  // Telephony uploads must be one audio stream, not a video or ambiguous
  // multi-track container. Estimate budget conservatively from available durations.
  if (!Array.isArray(r.streams) || r.streams.length !== 1 || !r.streams[0] || r.streams[0].codec_type !== 'audio') {
    throw new TranscriptionFailure('invalid_recording', 'permanent');
  }
  const durations = [r.format?.duration, r.streams[0].duration].filter(v => v !== undefined && v !== 'N/A');
  if (!durations.length || durations.some(v => (typeof v !== 'string' && typeof v !== 'number') ||
      !Number.isFinite(Number(v)) || Number(v) <= 0 || Number(v) > 86400)) {
    throw new TranscriptionFailure('invalid_recording', 'permanent');
  }
  return Math.max(...durations.map(Number));
}
