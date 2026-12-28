import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

export const execFileAsync = promisify(execFile);

export const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));

export const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');

export const DELTA_MAGIC = Buffer.from('RBDELTA1', 'ascii');

export const LEGACY_DELTA_MAGIC = Buffer.from('GBDELTA1', 'ascii');

export const BUNDLE_MAGIC = Buffer.from('RBBUNDLE1', 'ascii');

export const OP_EOF = 0x00;

export const OP_COPY = 0x01;

export const OP_INSERT = 0x02;

export const MIN_MATCH = 64;

export const MAX_OP_LEN = 0x7fffffff;

export const MAX_DELTA_RATIO = 0.92;

export const BUNDLE_DELTA_FILE_RATIO = 0.7;

export const CDC_MASK_SMALL = 0x7ff;

export const CDC_MASK_LARGE = 0xfff;

export const CDC_LARGE_THRESHOLD = 40 * 1024 * 1024;

export const CDC_WARMUP_BYTES = 31;

export const CDC_MAX_CANDIDATES = 4;

export const GEAR_TABLE = (() => {
  const table = new Uint32Array(256);
  let seed = 0x243f6a88;
  for (let i = 0; i < 256; i++) {
    seed = (seed + 0x9e3779b9) >>> 0;
    let z = seed;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    table[i] = (z ^ (z >>> 16)) >>> 0;
  }
  return table;
})();

export function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function sha256File(filePath) {
  return sha256Hex(fs.readFileSync(filePath));
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function escapeXml(raw) {
  return escapeHtml(raw);
}

export function hashSlice32(buf, off, len) {
  let h = 0x811c9dc5;
  const end = off + len;
  for (let i = off; i < end; i++) {
    h ^= buf[i];
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function indexBaseGearCdc(buf, mask) {
  const map = new Map();
  const limit = buf.length - MIN_MATCH;
  if (limit < 0) return map;
  let fp = 0;
  for (let i = 0; i <= limit; i++) {
    fp = ((fp << 1) + GEAR_TABLE[buf[i]]) >>> 0;
    if ((fp & mask) === 0) {
      const key = hashSlice32(buf, i, MIN_MATCH);
      let arr = map.get(key);
      if (!arr) {
        arr = [];
        map.set(key, arr);
      }
      if (arr.length < CDC_MAX_CANDIDATES) {
        arr.push(i);
      }
    }
  }
  return map;
}

export function matchLength(baseBuf, baseOff, targetBuf, targetOff) {
  const maxLen = Math.min(baseBuf.length - baseOff, targetBuf.length - targetOff, MAX_OP_LEN);
  let matched = 0;
  const CHUNK = 65536;
  while (matched + CHUNK <= maxLen) {
    if (
      baseBuf.compare(
        targetBuf,
        targetOff + matched,
        targetOff + matched + CHUNK,
        baseOff + matched,
        baseOff + matched + CHUNK,
      ) === 0
    ) {
      matched += CHUNK;
    } else {
      break;
    }
  }
  while (matched < maxLen && baseBuf[baseOff + matched] === targetBuf[targetOff + matched]) {
    matched++;
  }
  return matched;
}

export function warmGearFp(buf, pos) {
  let fp = 0;
  const start = Math.max(0, pos - CDC_WARMUP_BYTES);
  for (let k = start; k < pos; k++) {
    fp = ((fp << 1) + GEAR_TABLE[buf[k]]) >>> 0;
  }
  return fp;
}

export function generateDeltaRaw(baseBuf, targetBuf, opts = {}) {
  if (!Buffer.isBuffer(baseBuf) || !Buffer.isBuffer(targetBuf)) {
    throw new TypeError('baseBuf and targetBuf must be Buffers');
  }

  const mask =
    typeof opts.cdcMask === 'number'
      ? opts.cdcMask
      : Math.max(baseBuf.length, targetBuf.length) > CDC_LARGE_THRESHOLD
        ? CDC_MASK_LARGE
        : CDC_MASK_SMALL;

  const cdcIndex = indexBaseGearCdc(baseBuf, mask);

  const ops = [];
  let pendingInsertStart = -1;
  let pendingInsertEnd = -1;

  const flushInsert = () => {
    if (pendingInsertStart >= 0 && pendingInsertEnd > pendingInsertStart) {
      ops.push({ type: OP_INSERT, start: pendingInsertStart, len: pendingInsertEnd - pendingInsertStart });
    }
    pendingInsertStart = -1;
    pendingInsertEnd = -1;
  };

  const pushCopy = (baseOff, len) => {
    flushInsert();
    const prev = ops[ops.length - 1];
    if (prev && prev.type === OP_COPY && prev.baseOff + prev.len === baseOff && prev.len + len <= MAX_OP_LEN) {
      prev.len += len;
    } else {
      ops.push({ type: OP_COPY, baseOff, len });
    }
  };

  let tPos = 0;
  let expectedBasePos = 0;
  let fp = 0;
  const tLen = targetBuf.length;

  while (tPos < tLen) {
    let bestBaseOff = -1;
    let bestBack = 0;
    let bestFwd = 0;

    // Fast path: continue sequentially from previous match end
    if (expectedBasePos >= 0 && expectedBasePos + MIN_MATCH <= baseBuf.length && tPos + MIN_MATCH <= tLen) {
      if (
        baseBuf[expectedBasePos] === targetBuf[tPos] &&
        baseBuf[expectedBasePos + 31] === targetBuf[tPos + 31] &&
        baseBuf[expectedBasePos + 63] === targetBuf[tPos + 63]
      ) {
        const m = matchLength(baseBuf, expectedBasePos, targetBuf, tPos);
        if (m >= MIN_MATCH) {
          bestBaseOff = expectedBasePos;
          bestBack = 0;
          bestFwd = m;
        }
      }
    }

    if (bestFwd < MIN_MATCH) {
      fp = ((fp << 1) + GEAR_TABLE[targetBuf[tPos]]) >>> 0;
      if ((fp & mask) === 0 && tPos + MIN_MATCH <= tLen) {
        const candidates = cdcIndex.get(hashSlice32(targetBuf, tPos, MIN_MATCH));
        if (candidates) {
          const pendingStart = pendingInsertStart >= 0 ? pendingInsertStart : tPos;
          for (const candOff of candidates) {
            if (
              baseBuf[candOff] !== targetBuf[tPos] ||
              baseBuf[candOff + MIN_MATCH - 1] !== targetBuf[tPos + MIN_MATCH - 1]
            ) {
              continue;
            }
            const fwd = matchLength(baseBuf, candOff, targetBuf, tPos);
            if (fwd < MIN_MATCH) continue;
            let back = 0;
            const maxBack = Math.min(candOff, tPos - pendingStart);
            while (back < maxBack && baseBuf[candOff - 1 - back] === targetBuf[tPos - 1 - back]) {
              back++;
            }
            if (back + fwd > bestBack + bestFwd) {
              bestBaseOff = candOff;
              bestBack = back;
              bestFwd = fwd;
            }
          }
        }
      }
    }

    if (bestFwd >= MIN_MATCH) {
      if (bestBack > 0 && pendingInsertStart >= 0) {
        pendingInsertEnd = tPos - bestBack;
        if (pendingInsertEnd <= pendingInsertStart) {
          pendingInsertStart = -1;
          pendingInsertEnd = -1;
        }
      }
      pushCopy(bestBaseOff - bestBack, bestBack + bestFwd);
      tPos += bestFwd;
      expectedBasePos = bestBaseOff + bestFwd;
      fp = warmGearFp(targetBuf, tPos);
    } else {
      if (pendingInsertStart < 0) pendingInsertStart = tPos;
      tPos += 1;
      pendingInsertEnd = tPos;
    }
  }
  flushInsert();

  let rawLen = 44 + 1;
  for (const op of ops) {
    rawLen += op.type === OP_COPY ? 1 + 8 + 4 : 1 + 4 + op.len;
  }

  const raw = Buffer.allocUnsafe(rawLen);
  let p = 0;
  DELTA_MAGIC.copy(raw, p);
  p += 8;
  raw.writeBigUInt64BE(BigInt(baseBuf.length), p);
  p += 8;
  raw.writeBigUInt64BE(BigInt(targetBuf.length), p);
  p += 8;
  raw.writeUInt32BE(ops.length >>> 0, p);
  p += 4;
  raw.fill(0, p, p + 16);
  p += 16;

  for (const op of ops) {
    if (op.type === OP_COPY) {
      raw[p++] = OP_COPY;
      raw.writeBigUInt64BE(BigInt(op.baseOff), p);
      p += 8;
      raw.writeUInt32BE(op.len >>> 0, p);
      p += 4;
    } else {
      raw[p++] = OP_INSERT;
      raw.writeUInt32BE(op.len >>> 0, p);
      p += 4;
      targetBuf.copy(raw, p, op.start, op.start + op.len);
      p += op.len;
    }
  }
  raw[p++] = OP_EOF;
  return raw;
}

export function generateDelta(baseBuf, targetBuf, opts = {}) {
  return zlib.gzipSync(generateDeltaRaw(baseBuf, targetBuf, opts), { level: 6 });
}

export function applyDeltaRaw(baseBuf, raw) {
  if (!Buffer.isBuffer(baseBuf) || !Buffer.isBuffer(raw)) {
    throw new TypeError('baseBuf and raw must be Buffers');
  }
  if (raw.length < 45) throw new Error('Delta stream truncated');

  const magic = raw.subarray(0, 8);
  if (!magic.equals(DELTA_MAGIC) && !magic.equals(LEGACY_DELTA_MAGIC)) {
    throw new Error('Invalid delta magic header');
  }
  const baseSize = Number(raw.readBigUInt64BE(8));
  const targetSize = Number(raw.readBigUInt64BE(16));
  if (baseSize !== baseBuf.length) {
    throw new Error(`Base size mismatch: expected ${baseSize}, got ${baseBuf.length}`);
  }
  if (targetSize < 0 || targetSize > 512 * 1024 * 1024) {
    throw new Error(`Invalid target size: ${targetSize}`);
  }

  const out = Buffer.allocUnsafe(targetSize);
  let inPos = 44;
  let outPos = 0;
  let sawEof = false;

  while (inPos < raw.length) {
    const op = raw[inPos++];
    if (op === OP_EOF) {
      sawEof = true;
      break;
    }
    if (op === OP_COPY) {
      if (inPos + 12 > raw.length) throw new Error('Truncated OP_COPY');
      const baseOff = Number(raw.readBigUInt64BE(inPos));
      inPos += 8;
      const len = raw.readUInt32BE(inPos);
      inPos += 4;
      if (baseOff < 0 || baseOff + len > baseBuf.length) {
        throw new Error(`OP_COPY out of base bounds: off=${baseOff} len=${len}`);
      }
      if (outPos + len > targetSize) {
        throw new Error(`OP_COPY exceeds target size: outPos=${outPos} len=${len}`);
      }
      baseBuf.copy(out, outPos, baseOff, baseOff + len);
      outPos += len;
    } else if (op === OP_INSERT) {
      if (inPos + 4 > raw.length) throw new Error('Truncated OP_INSERT header');
      const len = raw.readUInt32BE(inPos);
      inPos += 4;
      if (inPos + len > raw.length) throw new Error('Truncated OP_INSERT payload');
      if (outPos + len > targetSize) {
        throw new Error(`OP_INSERT exceeds target size: outPos=${outPos} len=${len}`);
      }
      raw.copy(out, outPos, inPos, inPos + len);
      inPos += len;
      outPos += len;
    } else {
      throw new Error(`Unknown delta opcode: 0x${op.toString(16)}`);
    }
  }

  if (!sawEof) throw new Error('Delta stream missing OP_EOF');
  if (outPos !== targetSize) {
    throw new Error(`Reconstructed size mismatch: expected ${targetSize}, got ${outPos}`);
  }
  return out;
}

export function applyDelta(baseBuf, deltaGzipBuf) {
  if (!Buffer.isBuffer(baseBuf) || !Buffer.isBuffer(deltaGzipBuf)) {
    throw new TypeError('baseBuf and deltaGzipBuf must be Buffers');
  }
  return applyDeltaRaw(baseBuf, zlib.gunzipSync(deltaGzipBuf));
}
