import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sha256Hex } from '../../util/ids.js';
import { BoxdError } from '../boxd-types.js';
import type { BoxClientLike } from './types.js';

export const MAX_CHUNK_BYTES = 8 * 1024 * 1024;
export const DEFAULT_LOCAL_FS_TIMEOUT_MS = 15_000;

const OPEN_NONBLOCK_FLAGS = (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0);
const HASH_READ_CHUNK_BYTES = 256 * 1024;

interface FilePaths {
  resolvePath(input: string): string;
  resolveWorkspaceFile(input: string, openedFd?: number): string;
  resolvePathAsync?(input: string): Promise<string>;
  resolveWorkspaceFileAsync?(input: string, openedStat?: fs.Stats): Promise<string>;
}

function resolveLocalFsTimeoutMs(overrideMs?: number): number {
  if (typeof overrideMs === 'number' && Number.isFinite(overrideMs) && overrideMs > 0) {
    return Math.max(10, Math.round(overrideMs));
  }
  const envVal = Number(process.env.ROKBOT_LOCAL_FS_TIMEOUT_MS);
  if (Number.isFinite(envVal) && envVal > 0) {
    return Math.max(10, Math.round(envVal));
  }
  return DEFAULT_LOCAL_FS_TIMEOUT_MS;
}

export async function withFsTimeout<T>(
  op: () => Promise<T>,
  label: string,
  timeoutMs?: number,
): Promise<T> {
  const ms = resolveLocalFsTimeoutMs(timeoutMs);
  let timer: ReturnType<typeof setTimeout> | null = null;
  const opPromise = Promise.resolve().then(op);
  // Prevent unhandled rejections if the timeout settles first.
  opPromise.catch(() => {});
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        new BoxdError(
          504,
          'fs_timeout',
          `Filesystem operation timed out after ${ms}ms (${label}): target may be blocked by a FIFO/device, hung mount, or macOS permission prompt`,
        ),
      );
    }, ms);
    timer.unref?.();
  });
  try {
    return await Promise.race([opPromise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function isMissingFsError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

function formatOctalMode(mode: number): string {
  return '0' + (mode & 0o777).toString(8).padStart(3, '0');
}

function statType(st: fs.Stats): 'file' | 'dir' | 'symlink' | 'other' {
  if (st.isSymbolicLink()) return 'symlink';
  if (st.isDirectory()) return 'dir';
  if (st.isFile()) return 'file';
  return 'other';
}

async function resolvePath(paths: FilePaths, filePath: string): Promise<string> {
  return paths.resolvePathAsync ? await paths.resolvePathAsync(filePath) : paths.resolvePath(filePath);
}

async function resolveWorkspaceFile(
  paths: FilePaths,
  filePath: string,
  openedStat?: fs.Stats,
  openedFd?: number,
): Promise<string> {
  if (paths.resolveWorkspaceFileAsync) {
    return await paths.resolveWorkspaceFileAsync(filePath, openedStat);
  }
  return paths.resolveWorkspaceFile(filePath, openedFd);
}

async function sha256RegularFileAsync(resolved: string): Promise<string> {
  const fh = await fs.promises.open(resolved, fs.constants.O_RDONLY | OPEN_NONBLOCK_FLAGS);
  try {
    const st = await fh.stat();
    if (!st.isFile()) {
      throw new BoxdError(400, 'bad_request', `Not a regular file: ${resolved}`);
    }
    const hash = createHash('sha256');
    const buf = Buffer.allocUnsafe(HASH_READ_CHUNK_BYTES);
    while (true) {
      const { bytesRead } = await fh.read(buf, 0, buf.length, null);
      if (bytesRead <= 0) break;
      hash.update(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
    }
    return hash.digest('hex');
  } finally {
    await fh.close().catch(() => {});
  }
}

export async function statFile(
  paths: FilePaths,
  filePath: string,
  hash: boolean,
  timeoutMs?: number,
): Promise<Record<string, unknown>> {
  return withFsTimeout(async () => {
    const resolved = await resolvePath(paths, filePath);
    let st: fs.Stats;
    try {
      st = await fs.promises.lstat(resolved);
    } catch (err) {
      if (isMissingFsError(err)) return { path: filePath, exists: false };
      throw err;
    }
    const out: Record<string, unknown> = {
      path: filePath,
      exists: true,
      type: statType(st),
      size: st.size,
      mode: formatOctalMode(st.mode),
      mtimeMs: Math.round(st.mtimeMs),
    };
    if (hash && st.isFile()) {
      out.sha256 = await sha256RegularFileAsync(resolved);
    }
    return out;
  }, `statFile:${filePath}`, timeoutMs);
}

export async function listFiles(
  paths: FilePaths,
  dirPath: string,
  hidden: boolean,
  timeoutMs?: number,
): Promise<Record<string, unknown>> {
  return withFsTimeout(async () => {
    const resolved = await resolvePath(paths, dirPath);
    let st: fs.Stats;
    try {
      st = await fs.promises.stat(resolved);
    } catch (err) {
      if (isMissingFsError(err)) {
        throw new BoxdError(404, 'not_found', `Directory not found: ${dirPath}`);
      }
      throw err;
    }
    if (!st.isDirectory()) {
      throw new BoxdError(400, 'bad_request', `Not a directory: ${dirPath}`);
    }
    const names = (await fs.promises.readdir(resolved)).sort((a, b) => a.localeCompare(b));
    const entries: Record<string, unknown>[] = [];
    for (const name of names) {
      if (!hidden && name.startsWith('.')) continue;
      const full = path.join(resolved, name);
      try {
        const est = await fs.promises.lstat(full);
        entries.push({
          name,
          type: statType(est),
          size: est.size,
          mode: formatOctalMode(est.mode),
          mtimeMs: Math.round(est.mtimeMs),
        });
      } catch {
        // skip unreadable entry
      }
    }
    return { path: dirPath, entries };
  }, `listFiles:${dirPath}`, timeoutMs);
}

export async function readFileChunk(
  paths: FilePaths,
  filePath: string,
  offset: number,
  length: number,
  workspaceOnly: boolean,
  timeoutMs?: number,
): Promise<Awaited<ReturnType<BoxClientLike['readFileChunk']>>> {
  return withFsTimeout(async () => {
    const resolved = workspaceOnly
      ? await resolveWorkspaceFile(paths, filePath)
      : await resolvePath(paths, filePath);
    let lst: fs.Stats;
    try {
      lst = await fs.promises.lstat(resolved);
    } catch (err) {
      if (isMissingFsError(err)) {
        throw new BoxdError(404, 'not_found', `File not found: ${filePath}`);
      }
      throw err;
    }
    const st = !workspaceOnly && lst.isSymbolicLink() ? await fs.promises.stat(resolved) : lst;
    if (!st.isFile()) {
      throw new BoxdError(400, 'bad_request', `Not a regular file: ${filePath}`);
    }
    const safeOffset = Math.max(0, Math.floor(offset));
    const safeLength = Math.max(1, Math.min(MAX_CHUNK_BYTES, Math.floor(length)));
    if (safeOffset >= st.size) {
      const empty = Buffer.alloc(0);
      return {
        path: filePath,
        offset: safeOffset,
        length: 0,
        size: st.size,
        eof: true,
        data: '',
        sha256: sha256Hex(empty),
      };
    }
    const toRead = Math.min(safeLength, st.size - safeOffset);
    const buf = Buffer.alloc(toRead);
    const fh = await fs.promises.open(resolved, fs.constants.O_RDONLY | OPEN_NONBLOCK_FLAGS);
    let dataBuf = buf;
    try {
      const openedStat = await fh.stat();
      if (!openedStat.isFile()) {
        throw new BoxdError(400, 'bad_request', `Not a regular file: ${filePath}`);
      }
      if (workspaceOnly) {
        await resolveWorkspaceFile(paths, resolved, openedStat, fh.fd);
      }
      const { bytesRead } = await fh.read(buf, 0, toRead, safeOffset);
      if (workspaceOnly && bytesRead !== toRead) {
        throw new BoxdError(409, 'short_read', 'Incomplete workspace read');
      }
      if (bytesRead < toRead) {
        dataBuf = buf.subarray(0, bytesRead);
      }
    } finally {
      await fh.close().catch(() => {});
    }
    return {
      path: filePath,
      offset: safeOffset,
      length: dataBuf.length,
      size: st.size,
      eof: safeOffset + dataBuf.length >= st.size,
      data: dataBuf.toString('base64'),
      sha256: sha256Hex(dataBuf),
    };
  }, `readFileChunk:${filePath}`, timeoutMs);
}

export async function writeFileChunk(
  paths: FilePaths,
  params: Parameters<BoxClientLike['writeFileChunk']>[0] & { workspaceOnly?: boolean },
  timeoutMs?: number,
): Promise<Record<string, unknown>> {
  return withFsTimeout(async () => {
    const resolved = params.workspaceOnly
      ? await resolveWorkspaceFile(paths, params.path)
      : await resolvePath(paths, params.path);
    const buf = Buffer.from(params.data ?? '', 'base64');
    if (buf.length > MAX_CHUNK_BYTES) {
      throw new BoxdError(413, 'too_large', `Chunk exceeds ${MAX_CHUNK_BYTES} bytes`);
    }
    const chunkSha = sha256Hex(buf);
    if (params.sha256 && params.sha256.toLowerCase() !== chunkSha.toLowerCase()) {
      throw new BoxdError(409, 'checksum_mismatch', 'Chunk sha256 mismatch');
    }
    if (params.mkdirs !== false) {
      await fs.promises.mkdir(path.dirname(resolved), { recursive: true });
    }
    // Reject FIFOs, devices, directories, sockets, and symlinks before open().
    const existing = await fs.promises.lstat(resolved).catch((err) => {
      if (isMissingFsError(err)) return null;
      throw err;
    });
    if (existing && !existing.isFile()) {
      throw new BoxdError(400, 'bad_request', `Not a regular file: ${params.path}`);
    }
    const safeOffset = Math.max(0, Math.floor(params.offset ?? 0));
    const fh = await fs.promises.open(resolved, fs.constants.O_RDWR | fs.constants.O_CREAT | OPEN_NONBLOCK_FLAGS);
    let st: fs.Stats;
    try {
      const openedStat = await fh.stat();
      if (!openedStat.isFile()) {
        throw new BoxdError(400, 'bad_request', `Not a regular file: ${params.path}`);
      }
      if (params.workspaceOnly) {
        await resolveWorkspaceFile(paths, resolved, openedStat, fh.fd);
      }
      if (params.truncate) {
        await fh.truncate(safeOffset);
      }
      if (buf.length > 0) {
        const { bytesWritten } = await fh.write(buf, 0, buf.length, safeOffset);
        if (params.workspaceOnly && bytesWritten !== buf.length) {
          throw new BoxdError(409, 'short_write', 'Incomplete workspace write');
        }
      }
      if (params.final) {
        await fh.truncate(safeOffset + buf.length);
      }
      st = await fh.stat();
    } finally {
      await fh.close().catch(() => {});
    }
    const out: Record<string, unknown> = {
      path: params.path,
      offset: safeOffset,
      written: buf.length,
      size: st.size,
      sha256: chunkSha,
    };
    if (params.final && params.fileSha256) {
      const actual = await sha256RegularFileAsync(resolved);
      if (actual.toLowerCase() !== params.fileSha256.toLowerCase()) {
        throw new BoxdError(409, 'checksum_mismatch', 'Final file sha256 mismatch');
      }
      out.fileSha256 = actual;
    }
    return out;
  }, `writeFileChunk:${params.path}`, timeoutMs);
}

export async function mkdir(
  paths: FilePaths,
  dirPath: string,
  parents: boolean,
  timeoutMs?: number,
): Promise<{ ok: boolean }> {
  return withFsTimeout(async () => {
    const resolved = await resolvePath(paths, dirPath);
    await fs.promises.mkdir(resolved, { recursive: parents });
    return { ok: true };
  }, `mkdir:${dirPath}`, timeoutMs);
}

export async function removeFile(
  paths: FilePaths,
  allowedRoots: readonly string[],
  filePath: string,
  recursive: boolean,
  workspaceOnly: boolean,
  timeoutMs?: number,
): Promise<{ ok: boolean }> {
  return withFsTimeout(async () => {
    const resolved = workspaceOnly
      ? await resolveWorkspaceFile(paths, filePath)
      : await resolvePath(paths, filePath);
    if (allowedRoots.some((r) => path.resolve(r) === path.resolve(resolved))) {
      throw new BoxdError(403, 'path_forbidden', 'Cannot remove allowed root directory itself');
    }
    try {
      await fs.promises.lstat(resolved);
    } catch (err) {
      if (isMissingFsError(err)) {
        throw new BoxdError(404, 'not_found', `Path not found: ${filePath}`);
      }
      throw err;
    }
    await fs.promises.rm(resolved, { recursive, force: false });
    return { ok: true };
  }, `removeFile:${filePath}`, timeoutMs);
}
