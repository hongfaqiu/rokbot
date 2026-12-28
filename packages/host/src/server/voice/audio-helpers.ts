import type { WebSocket } from 'ws';
import type { FetchLike } from '../../kernel/providers/types.js';
import { fetchWithTransientRetry } from '../../util/fetch-retry.js';
import { readVoiceConfig, streamTtsResponseToChunks, synthesizeSpeechFromConfig, synthesizeSpeechStreamFromConfig, type VoiceTtsStreamChunk } from '../external-services.js';
import { PcmResampler, PcmStreamCoalescer, VOICE_CHUNK_DEFAULTS, VoiceSentenceChunker, WavStreamDecoder, createVoiceSynthesisPipeline, parseSampleRateHeader } from '../voice-stream-audio.js';

export {
  PcmResampler,
  PcmStreamCoalescer,
  VOICE_CHUNK_DEFAULTS,
  VoiceSentenceChunker,
  WavStreamDecoder,
  createVoiceSynthesisPipeline,
  parseSampleRateHeader,
};

export const VOICE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const VOICE_CACHE_MAX_BYTES = 100 * 1024 * 1024;

export const VOICE_CALL_DEDUPE_WINDOW_MS = 10_000;

export const SAMPLE_RATE = 24_000;

export const DEFAULT_VAD_SPEECH_THRESHOLD = 0.015;

export const DEFAULT_VAD_SILENCE_THRESHOLD = 0.010;

export const DEFAULT_VAD_ONSET_MS = 120;

export const DEFAULT_VAD_SILENCE_MS = 1500;

export const VAD_FRAME_MS = 20;

export const VAD_FRAME_BYTES = (SAMPLE_RATE * 2 * VAD_FRAME_MS) / 1000;

export function stripMarkdownForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/(^|\n)\s{0,3}#{1,6}\s+/g, '$1')
    .replace(/(^|\n)\s*>\s?/g, '$1')
    .replace(/[*_~`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractSpeakableSegments(
  buffer: string,
  isFirstChunk: boolean,
): { ready: string[]; rest: string } {
  const chunker = new VoiceSentenceChunker();
  chunker.emittedFirst = !isFirstChunk;
  const ready = chunker.push(buffer);
  return { ready, rest: chunker.getRemainder() };
}

export interface VoiceVadConfig {
  vadEnabled: boolean;
  speechThreshold: number;
  silenceThreshold: number;
  onsetMs: number;
  silenceMs: number;
}

export function computePcm16Rms(pcm: Buffer): number {
  const sampleCount = Math.floor(pcm.length / 2);
  if (sampleCount <= 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < sampleCount; i++) {
    const sample = pcm.readInt16LE(i * 2) / 32768;
    sumSq += sample * sample;
  }
  return Math.sqrt(sumSq / sampleCount);
}

export function trimTrailingSilenceFrames(frames: Buffer[], silenceThreshold: number): Buffer[] {
  const activeFloor = Math.max(0.002, silenceThreshold * 0.5);
  let lastActiveIdx = -1;
  for (let i = frames.length - 1; i >= 0; i--) {
    if (computePcm16Rms(frames[i]!) >= activeFloor) {
      lastActiveIdx = i;
      break;
    }
  }
  if (lastActiveIdx < 0) return frames;
  return frames.slice(0, Math.min(frames.length, lastActiveIdx + 1 + 15));
}

export function normalizePcm16ForStt(pcm: Buffer): Buffer {
  const sampleCount = Math.floor(pcm.length / 2);
  if (sampleCount <= 0) return pcm;

  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < sampleCount; i++) {
    const sample = pcm.readInt16LE(i * 2) / 32768;
    sumSq += sample * sample;
    const abs = Math.abs(sample);
    if (abs > peak) peak = abs;
  }
  const rms = Math.sqrt(sumSq / sampleCount);
  if (rms < 0.001 || peak < 0.004) return pcm;
  if (rms >= 0.09 || peak >= 0.65) return pcm;

  const gain = Math.min(10.0, 0.11 / rms, 0.85 / peak);
  if (gain <= 1.15) return pcm;

  const out = Buffer.allocUnsafe(sampleCount * 2);
  for (let i = 0; i < sampleCount; i++) {
    const scaled = Math.round(pcm.readInt16LE(i * 2) * gain);
    out.writeInt16LE(Math.max(-32768, Math.min(32767, scaled)), i * 2);
  }
  return out;
}

export function normalizeVadThreshold(raw: unknown, fallback: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return fallback;
  return raw > 1 ? Math.min(1, raw / 32768) : raw;
}

export function resolveVadConfigUpdate(
  sessionObj: Record<string, unknown>,
  current: VoiceVadConfig = {
    vadEnabled: true,
    speechThreshold: DEFAULT_VAD_SPEECH_THRESHOLD,
    silenceThreshold: DEFAULT_VAD_SILENCE_THRESHOLD,
    onsetMs: DEFAULT_VAD_ONSET_MS,
    silenceMs: DEFAULT_VAD_SILENCE_MS,
  },
): VoiceVadConfig {
  const next: VoiceVadConfig = { ...current };
  let speechThresholdUpdated = false;
  let silenceThresholdExplicit = false;
  if (typeof sessionObj.vadEnabled === 'boolean') {
    next.vadEnabled = sessionObj.vadEnabled;
  }
  if (typeof sessionObj.silenceMs === 'number' && Number.isFinite(sessionObj.silenceMs)) {
    next.silenceMs = Math.max(20, Math.round(sessionObj.silenceMs));
  }
  if (typeof sessionObj.onsetMs === 'number' && Number.isFinite(sessionObj.onsetMs)) {
    next.onsetMs = Math.max(20, Math.round(sessionObj.onsetMs));
  }
  if (sessionObj.speechThreshold !== undefined) {
    next.speechThreshold = normalizeVadThreshold(sessionObj.speechThreshold, next.speechThreshold);
    speechThresholdUpdated = true;
  }
  if (sessionObj.silenceThreshold !== undefined) {
    next.silenceThreshold = normalizeVadThreshold(sessionObj.silenceThreshold, next.silenceThreshold);
    silenceThresholdExplicit = true;
  }
  if ('turn_detection' in sessionObj) {
    const rawTd = sessionObj.turn_detection;
    if (rawTd === null) {
      next.vadEnabled = false;
    } else if (rawTd && typeof rawTd === 'object' && !Array.isArray(rawTd)) {
      const td = rawTd as Record<string, unknown>;
      if (td.type === 'none' || td.enabled === false || td.vadEnabled === false) {
        next.vadEnabled = false;
      } else if (td.type === 'server_vad' || td.enabled === true || td.vadEnabled === true) {
        next.vadEnabled = true;
      }
      if (td.threshold !== undefined) {
        next.speechThreshold = normalizeVadThreshold(td.threshold, next.speechThreshold);
        speechThresholdUpdated = true;
      }
      if (td.speech_threshold !== undefined) {
        next.speechThreshold = normalizeVadThreshold(td.speech_threshold, next.speechThreshold);
        speechThresholdUpdated = true;
      }
      if (td.speechThreshold !== undefined) {
        next.speechThreshold = normalizeVadThreshold(td.speechThreshold, next.speechThreshold);
        speechThresholdUpdated = true;
      }
      if (td.silence_threshold !== undefined) {
        next.silenceThreshold = normalizeVadThreshold(td.silence_threshold, next.silenceThreshold);
        silenceThresholdExplicit = true;
      }
      if (td.silenceThreshold !== undefined) {
        next.silenceThreshold = normalizeVadThreshold(td.silenceThreshold, next.silenceThreshold);
        silenceThresholdExplicit = true;
      }
      if (typeof td.silence_duration_ms === 'number' && Number.isFinite(td.silence_duration_ms)) {
        next.silenceMs = Math.max(20, Math.round(td.silence_duration_ms));
      }
      if (typeof td.silenceMs === 'number' && Number.isFinite(td.silenceMs)) {
        next.silenceMs = Math.max(20, Math.round(td.silenceMs));
      }
      if (typeof td.onset_ms === 'number' && Number.isFinite(td.onset_ms)) {
        next.onsetMs = Math.max(20, Math.round(td.onset_ms));
      }
      if (typeof td.onsetMs === 'number' && Number.isFinite(td.onsetMs)) {
        next.onsetMs = Math.max(20, Math.round(td.onsetMs));
      }
    }
  }
  if (speechThresholdUpdated && !silenceThresholdExplicit) {
    next.silenceThreshold = Math.min(next.silenceThreshold, next.speechThreshold * 0.65);
  }
  return next;
}

export interface NormalizedVoicePreference {
  id: string;
  voiceId: string;
  speed: number;
  language?: string;
}

export const LEGACY_VOICE_ALIAS: Record<string, string> = {
  'gentle-female': 'zh-CN-XiaoxiaoNeural',
  'calm-narrator': 'zh-CN-YunxiNeural',
  'crisp-studio': 'nova',
};

export function resolveTtsEndpointUrl(): string | null {
  const raw = process.env.ROKBOT_TTS_URL?.trim();
  if (raw !== undefined && raw.length > 0) {
    const lower = raw.toLowerCase();
    if (lower === 'off' || lower === 'disabled' || lower === 'none' || lower === '0' || lower === 'false') {
      return null;
    }
    return raw;
  }
  if (process.env.VITEST === 'true' || process.env.NODE_ENV === 'test') {
    return null;
  }
  return 'http://host.docker.internal:5050/v1/audio/speech';
}

export function resolveTtsVoiceId(voice: string | undefined, text: string): string {
  const trimmed = voice?.trim() ?? '';
  if (!trimmed || trimmed.toLowerCase() === 'auto') {
    return /[\u4e00-\u9fff]/.test(text) ? 'zh-CN-XiaoxiaoNeural' : 'alloy';
  }
  return LEGACY_VOICE_ALIAS[trimmed] ?? trimmed;
}

export function stripId3v2Header(buf: Buffer): Buffer {
  if (buf.length >= 10 && buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) {
    const tagSize =
      ((buf[6]! & 0x7f) << 21) |
      ((buf[7]! & 0x7f) << 14) |
      ((buf[8]! & 0x7f) << 7) |
      (buf[9]! & 0x7f);
    const hasFooter = (buf[5]! & 0x10) !== 0;
    const total = 10 + tagSize + (hasFooter ? 10 : 0);
    if (total > 0 && total < buf.length) {
      return buf.subarray(total);
    }
  }
  return buf;
}

export function isValidMp3Buffer(buf: Buffer): boolean {
  if (buf.length < 4) return false;
  // ID3v2 header
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return true;
  // MPEG ADTS / layer III frame sync (11 set bits)
  if (buf[0] === 0xff && (buf[1]! & 0xe0) === 0xe0) return true;
  return false;
}

export const MP3_BITRATES_V1_L1 = [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448, 0];

export const MP3_BITRATES_V1_L2 = [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 0];

export const MP3_BITRATES_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];

export const MP3_BITRATES_V2_L1 = [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256, 0];

export const MP3_BITRATES_V2_L23 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];

export const MP3_SAMPLE_RATES: Record<number, readonly [number, number, number]> = {
  3: [44100, 48000, 32000], // MPEG 1
  2: [22050, 24000, 16000], // MPEG 2
  0: [11025, 12000, 8000], // MPEG 2.5
};

export interface ParsedMpegFrameHeader {
  version: number;
  layer: number;
  bitrateBps: number;
  sampleRate: number;
  samplesPerFrame: number;
  frameLength: number;
  isMono: boolean;
}

export function parseMpegFrameHeader(buf: Buffer, offset: number): ParsedMpegFrameHeader | null {
  if (offset + 4 > buf.length) return null;
  const b0 = buf[offset]!;
  const b1 = buf[offset + 1]!;
  const b2 = buf[offset + 2]!;
  const b3 = buf[offset + 3]!;
  if (b0 !== 0xff || (b1 & 0xe0) !== 0xe0) return null;

  const version = (b1 >> 3) & 0x03; // 3=MPEG1, 2=MPEG2, 0=MPEG2.5, 1=reserved
  const layer = (b1 >> 1) & 0x03; // 3=L1, 2=L2, 1=L3, 0=reserved
  const bitrateIdx = (b2 >> 4) & 0x0f;
  const sampleRateIdx = (b2 >> 2) & 0x03;
  const padding = (b2 >> 1) & 0x01;
  const isMono = ((b3 >> 6) & 0x03) === 3;

  if (version === 1 || layer === 0 || bitrateIdx === 0 || bitrateIdx === 15 || sampleRateIdx === 3) {
    return null;
  }
  const srTable = MP3_SAMPLE_RATES[version];
  if (!srTable) return null;
  const sampleRate = srTable[sampleRateIdx]!;

  const bitrateTable =
    version === 3
      ? layer === 3
        ? MP3_BITRATES_V1_L1
        : layer === 2
          ? MP3_BITRATES_V1_L2
          : MP3_BITRATES_V1_L3
      : layer === 3
        ? MP3_BITRATES_V2_L1
        : MP3_BITRATES_V2_L23;
  const bitrateKbps = bitrateTable[bitrateIdx]!;
  if (bitrateKbps <= 0) return null;
  const bitrateBps = bitrateKbps * 1000;

  const samplesPerFrame = layer === 3 ? 384 : layer === 2 || version === 3 ? 1152 : 576;
  const frameLength =
    layer === 3
      ? (Math.floor((12 * bitrateBps) / sampleRate) + padding) * 4
      : Math.floor(((samplesPerFrame / 8) * bitrateBps) / sampleRate) + padding;
  if (frameLength < 4) return null;

  return { version, layer, bitrateBps, sampleRate, samplesPerFrame, frameLength, isMono };
}

export function parseMp3DurationMs(buf: Buffer): number | null {
  if (buf.length < 4) return null;
  let audioStart = 0;
  // Skip leading ID3v2 tag(s)
  while (
    audioStart + 10 <= buf.length &&
    buf[audioStart] === 0x49 &&
    buf[audioStart + 1] === 0x44 &&
    buf[audioStart + 2] === 0x33
  ) {
    const flags = buf[audioStart + 5]!;
    const tagSize =
      ((buf[audioStart + 6]! & 0x7f) << 21) |
      ((buf[audioStart + 7]! & 0x7f) << 14) |
      ((buf[audioStart + 8]! & 0x7f) << 7) |
      (buf[audioStart + 9]! & 0x7f);
    audioStart += 10 + tagSize + (flags & 0x10 ? 10 : 0);
  }
  if (audioStart >= buf.length) return null;

  let audioEnd = buf.length;
  // Exclude trailing ID3v1 tag if present
  if (
    audioEnd - audioStart >= 128 &&
    buf[audioEnd - 128] === 0x54 &&
    buf[audioEnd - 127] === 0x41 &&
    buf[audioEnd - 126] === 0x47
  ) {
    audioEnd -= 128;
  }
  if (audioEnd - audioStart < 4) return null;

  const scanLimit = Math.min(audioEnd - 4, audioStart + 4096);
  let firstOffset = -1;
  let firstHeader: ParsedMpegFrameHeader | null = null;
  for (let i = audioStart; i <= scanLimit; i++) {
    const hdr = parseMpegFrameHeader(buf, i);
    if (!hdr) continue;
    // Check Xing / Info / VBRI headers on Layer III first frame
    if (hdr.layer === 1) {
      const sideInfoSize = hdr.version === 3 ? (hdr.isMono ? 17 : 32) : hdr.isMono ? 9 : 17;
      const xingOffset = i + 4 + sideInfoSize;
      if (xingOffset + 12 <= audioEnd) {
        const tag = buf.toString('ascii', xingOffset, xingOffset + 4);
        if (tag === 'Xing' || tag === 'Info') {
          const flags = buf.readUInt32BE(xingOffset + 4);
          if ((flags & 0x01) !== 0) {
            const totalFrames = buf.readUInt32BE(xingOffset + 8);
            if (totalFrames > 0) {
              return Math.max(250, Math.round(((totalFrames * hdr.samplesPerFrame) / hdr.sampleRate) * 1000));
            }
          }
        }
      }
      const vbriOffset = i + 4 + 32;
      if (vbriOffset + 18 <= audioEnd && buf.toString('ascii', vbriOffset, vbriOffset + 4) === 'VBRI') {
        const totalFrames = buf.readUInt32BE(vbriOffset + 14);
        if (totalFrames > 0) {
          return Math.max(250, Math.round(((totalFrames * hdr.samplesPerFrame) / hdr.sampleRate) * 1000));
        }
      }
    }

    // Confirm sync with a valid second frame (or exact single-frame payload)
    const nextPos = i + hdr.frameLength;
    if (nextPos === audioEnd || (nextPos + 4 <= audioEnd && parseMpegFrameHeader(buf, nextPos) !== null)) {
      firstOffset = i;
      firstHeader = hdr;
      break;
    }
  }

  if (firstOffset < 0 || !firstHeader) return null;

  let pos = firstOffset;
  let totalSec = 0;
  let frames = 0;
  let consistentBitrate = firstHeader.bitrateBps;
  let isCbr = true;

  while (pos + 4 <= audioEnd && frames < 50_000) {
    const hdr = parseMpegFrameHeader(buf, pos);
    if (!hdr) break;
    if (pos + hdr.frameLength > audioEnd) break;
    totalSec += hdr.samplesPerFrame / hdr.sampleRate;
    if (hdr.bitrateBps !== consistentBitrate) isCbr = false;
    pos += hdr.frameLength;
    frames += 1;
  }

  const totalAudioBytes = audioEnd - firstOffset;
  if (frames === 0 || totalAudioBytes <= 0) return null;
  const bytesWalked = pos - firstOffset;
  if (bytesWalked >= totalAudioBytes * 0.85) {
    return Math.max(250, Math.round(totalSec * 1000));
  }
  if (frames >= 2 && isCbr && consistentBitrate > 0) {
    return Math.max(250, Math.round(((totalAudioBytes * 8) / consistentBitrate) * 1000));
  }
  return null;
}

export function estimateMp3DurationMs(buf: Buffer, text: string, speed = 1.0): number {
  if (buf.length > 0) {
    const parsed = parseMp3DurationMs(buf);
    if (parsed !== null) return parsed;
    // Fallback when buffer is non-MPEG or lacks valid sync headers (~48kbps mono MP3).
    return Math.max(250, Math.round((buf.length / 6000) * 1000));
  }
  const cleanLen = Math.max(1, text.trim().length);
  return Math.max(250, Math.round((cleanLen * 90) / Math.max(0.5, speed)));
}

export const SPOKEN_CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/;

export function estimateSpokenVoiceDurationMs(text: string, speed = 1.0): number {
  const clean = text.trim();
  if (!clean) return 1000;
  let cjkCount = 0;
  let nonCjkChars = 0;
  for (const ch of clean) {
    if (/\s/.test(ch)) continue;
    if (SPOKEN_CJK_RE.test(ch)) {
      cjkCount += 1;
    } else {
      nonCjkChars += 1;
    }
  }
  const wordCount =
    nonCjkChars > 0
      ? clean.split(/\s+/).filter((part) => {
          for (const ch of part) {
            if ((ch.codePointAt(0) ?? 0) < 0x2e80 && /[A-Za-z0-9]/.test(ch)) return true;
          }
          return false;
        }).length
      : 0;
  const cjkMs = cjkCount * 240;
  const wordMs = Math.max(wordCount * 380, nonCjkChars * 75);
  const clampedSpeed = Number.isFinite(speed) ? Math.max(0.5, Math.min(2.0, speed)) : 1.0;
  const rawMs = (cjkMs + wordMs) / clampedSpeed;
  return Math.min(600_000, Math.max(1000, Math.round(rawMs)));
}

export const CJK_DIGIT_MAP: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

export function normalizeChineseNumerals(input: string): string {
  // Normalize 0–99 Chinese numeral sequences (e.g. "四点二十四分" -> "4点24分") so echo matching works across STT digit formats.
  return input.replace(/[一二两三四五六七八九]?十[一二三四五六七八九]?|[零〇一二两三四五六七八九]/g, (m) => {
    if (m.includes('十')) {
      const [tensRaw, onesRaw] = m.split('十');
      const tens = tensRaw ? (CJK_DIGIT_MAP[tensRaw] ?? 1) : 1;
      const ones = onesRaw ? (CJK_DIGIT_MAP[onesRaw] ?? 0) : 0;
      return String(tens * 10 + ones);
    }
    const d = CJK_DIGIT_MAP[m];
    return d !== undefined ? String(d) : m;
  });
}

export function normalizeForEchoMatch(raw: string): string {
  return normalizeChineseNumerals(raw.toLowerCase()).replace(/[^\p{L}\p{N}]/gu, '');
}

export function isEligibleEchoClause(normClause: string): boolean {
  const cjkCount = (normClause.match(/[\u4e00-\u9fff]/g) ?? []).length;
  if (cjkCount >= 5) return true;
  if (cjkCount >= 2 && normClause.length >= 8) return true;
  return normClause.length >= 14;
}

export function lcsLength(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0 || n === 0) return 0;
  let prev = new Uint16Array(n + 1);
  let curr = new Uint16Array(n + 1);
  for (let i = 1; i <= m; i++) {
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      curr[j] = ca === b.charCodeAt(j - 1) ? prev[j - 1]! + 1 : Math.max(prev[j]!, curr[j - 1]!);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
    curr.fill(0);
  }
  return prev[n]!;
}

export function computeEchoOverlapScore(normClause: string, normAssistant: string): number {
  if (!normClause || !normAssistant) return 0;
  if (normAssistant.includes(normClause)) return 1;
  const clen = normClause.length;
  const winLen = Math.min(normAssistant.length, clen + 4);
  const step = Math.max(1, Math.floor(clen / 4));
  let best = 0;
  for (let start = 0; start <= Math.max(0, normAssistant.length - clen + 2); start += step) {
    const window = normAssistant.slice(start, start + winLen);
    if (window.length < Math.min(4, clen)) break;
    const score = lcsLength(normClause, window) / clen;
    if (score > best) best = score;
    if (best >= 0.85) break;
  }
  return best;
}

export function stripAssistantEchoFromTranscript(transcript: string, recentAssistantText: string): string {
  const trimmed = transcript.trim();
  if (!trimmed || !recentAssistantText.trim()) return trimmed;
  const normAssistant = normalizeForEchoMatch(recentAssistantText);
  if (!normAssistant) return trimmed;

  // Split by strong sentence terminators FIRST so a long echo prefix followed by a short user barge-in is never dropped wholesale.
  const strongClauses = (trimmed.match(/[^。！？!?…\n]+(?:[。！？!?…\n]+|$)/gu) ?? [trimmed])
    .map((c) => c.trim())
    .filter(Boolean);

  let current = trimmed;
  if (strongClauses.length > 1) {
    let dropCount = 0;
    while (dropCount < strongClauses.length) {
      const normClause = normalizeForEchoMatch(strongClauses[dropCount]!);
      if (!isEligibleEchoClause(normClause)) break;
      if (computeEchoOverlapScore(normClause, normAssistant) >= 0.65) {
        dropCount += 1;
      } else {
        break;
      }
    }
    if (dropCount >= strongClauses.length) return '';
    if (dropCount > 0) {
      current = strongClauses
        .slice(dropCount)
        .join(' ')
        .replace(/^[。！？!?….,，、\s]+/u, '')
        .trim();
    }
  }

  const normCurr = normalizeForEchoMatch(current);
  if (!normCurr) return '';
  if (!isEligibleEchoClause(normCurr) || computeEchoOverlapScore(normCurr, normAssistant) < 0.7) {
    return current;
  }

  // Rescue non-echo trailing user barge-in clauses separated by soft punctuation (e.g. comma).
  const softClauses = (current.match(/[^,，、;；]+(?:[,，、;；]+|$)/gu) ?? [current])
    .map((c) => c.trim())
    .filter(Boolean);
  if (softClauses.length > 1) {
    let softDrop = 0;
    while (softDrop < softClauses.length) {
      const normSub = normalizeForEchoMatch(softClauses[softDrop]!);
      if (!normSub) {
        softDrop += 1;
        continue;
      }
      const isEchoSub = isEligibleEchoClause(normSub)
        ? computeEchoOverlapScore(normSub, normAssistant) >= 0.65
        : normAssistant.includes(normSub);
      if (isEchoSub) {
        softDrop += 1;
      } else {
        break;
      }
    }
    if (softDrop < softClauses.length) {
      const tail = softClauses
        .slice(softDrop)
        .join(' ')
        .replace(/^[,，、;；。！？!?….\s]+/u, '')
        .trim();
      const normTail = normalizeForEchoMatch(tail);
      if (normTail.length >= 2 && computeEchoOverlapScore(normTail, normAssistant) < 0.45) {
        return tail;
      }
    }
  }

  return '';
}

export async function synthesizeSpeechAudio(opts: {
  text: string;
  voice?: string;
  speed?: number;
  signal?: AbortSignal;
  dataDir?: string;
  fetchImpl?: FetchLike;
  onError?: (err: string) => void;
}): Promise<{ buffer: Buffer; contentType: string; isFallback: boolean }> {
  const inputText = opts.text.trim() || ' ';
  const resolvedVoice = resolveTtsVoiceId(opts.voice, inputText);
  const resolvedSpeed =
    typeof opts.speed === 'number' && Number.isFinite(opts.speed)
      ? Math.round(Math.max(0.5, Math.min(2.0, opts.speed)) * 100) / 100
      : 1.0;

  if (opts.dataDir) {
    const cfgRes = await synthesizeSpeechFromConfig(opts.dataDir, {
      text: inputText,
      voice: opts.voice,
      speed: resolvedSpeed,
      signal: opts.signal,
      fetchImpl: opts.fetchImpl,
      onError: opts.onError,
    });
    if (cfgRes) {
      return cfgRes;
    }
    if (opts.signal?.aborted) {
      return { buffer: Buffer.alloc(0), contentType: 'audio/wav', isFallback: true };
    }
  }

  const ttsUrl = resolveTtsEndpointUrl();
  if (ttsUrl) {
    if (opts.signal?.aborted) {
      return { buffer: Buffer.alloc(0), contentType: 'audio/wav', isFallback: true };
    }
    const fetchFn: FetchLike = opts.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
    const apiKey = process.env.ROKBOT_TTS_API_KEY?.trim();
    const timeoutSig = AbortSignal.timeout(12000);
    const signal = opts.signal ? AbortSignal.any([timeoutSig, opts.signal]) : timeoutSig;
    try {
      const resp = await fetchWithTransientRetry(
        fetchFn,
        ttsUrl,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
          },
          body: JSON.stringify({
            model: 'tts-1',
            input: inputText,
            voice: resolvedVoice,
            speed: resolvedSpeed,
            response_format: 'mp3',
          }),
          signal,
        },
        { delaysMs: [350], signal },
      );
      if (resp.ok) {
        const buf = Buffer.from(await resp.arrayBuffer());
        const rawCt = (resp.headers.get('content-type') ?? '').toLowerCase();
        if (buf.length > 0 && !rawCt.includes('application/json') && !rawCt.includes('text/')) {
          const contentType = rawCt.includes('wav')
            ? 'audio/wav'
            : rawCt.includes('audio/')
              ? rawCt.split(';')[0]!.trim()
              : 'audio/mpeg';
          return { buffer: buf, contentType, isFallback: false };
        }
      }
    } catch {
      if (opts.signal?.aborted) {
        return { buffer: Buffer.alloc(0), contentType: 'audio/wav', isFallback: true };
      }
      // Fall through to deterministic local WAV synthesis when rokbot-tts is unreachable
    }
  }

  const { wav } = synthesizeDemoWav(inputText, { voiceId: resolvedVoice, speed: resolvedSpeed });
  return { buffer: wav, contentType: 'audio/wav', isFallback: true };
}

export function hasConfiguredVoiceTts(dataDir: string | undefined): boolean {
  if (!dataDir) return false;
  const cfg = readVoiceConfig(dataDir);
  if (!cfg || cfg.tts?.enabled === false) return false;
  if (cfg.tts?.endpoint?.trim()) return true;
  return Array.isArray(cfg.ttsFallbacks) && cfg.ttsFallbacks.some((fb) => fb && fb.enabled !== false && fb.endpoint?.trim());
}

export async function* synthesizeSpeechStreamAudio(opts: {
  text: string;
  voice?: string;
  speed?: number;
  signal?: AbortSignal;
  dataDir?: string;
  fetchImpl?: FetchLike;
  allowDemoFallback?: boolean;
  onError?: (err: string) => void;
}): AsyncGenerator<VoiceTtsStreamChunk> {
  const inputText = opts.text.trim() || ' ';
  const resolvedVoice = resolveTtsVoiceId(opts.voice, inputText);
  const resolvedSpeed =
    typeof opts.speed === 'number' && Number.isFinite(opts.speed)
      ? Math.round(Math.max(0.5, Math.min(2.0, opts.speed)) * 100) / 100
      : 1.0;

  if (opts.signal?.aborted) return;

  if (hasConfiguredVoiceTts(opts.dataDir)) {
    try {
      let yieldedAny = false;
      for await (const chunk of synthesizeSpeechStreamFromConfig(opts.dataDir!, {
        text: inputText,
        voice: opts.voice,
        speed: resolvedSpeed,
        signal: opts.signal,
        fetchImpl: opts.fetchImpl,
        onError: opts.onError,
      })) {
        yieldedAny = true;
        yield chunk;
      }
      if (!yieldedAny && !opts.signal?.aborted) {
        opts.onError?.('Configured TTS returned no audio');
      }
      return;
    } catch (err) {
      if (opts.signal?.aborted) return;
      opts.onError?.(err instanceof Error ? err.message : String(err));
      return;
    }
  }

  const ttsUrl = resolveTtsEndpointUrl();
  if (ttsUrl) {
    if (opts.signal?.aborted) return;
    const fetchFn: FetchLike = opts.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
    const apiKey = process.env.ROKBOT_TTS_API_KEY?.trim();
    const timeoutSig = AbortSignal.timeout(20_000);
    const signal = opts.signal ? AbortSignal.any([timeoutSig, opts.signal]) : timeoutSig;
    let lastError = '';
    for (const fmt of ['wav', 'pcm', 'mp3'] as const) {
      try {
        const resp = await fetchWithTransientRetry(
          fetchFn,
          ttsUrl,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
            },
            body: JSON.stringify({
              model: 'tts-1',
              input: inputText,
              voice: resolvedVoice,
              speed: resolvedSpeed,
              response_format: fmt,
            }),
            signal,
          },
          { delaysMs: [350], signal },
        );
        if (!resp.ok) {
          lastError = `TTS HTTP ${resp.status}`;
          const canRetryFmt = fmt !== 'mp3' && [400, 415, 422].includes(resp.status) && !signal.aborted;
          await resp.body?.cancel().catch(() => {});
          if (canRetryFmt) continue;
          break;
        }
        yield* streamTtsResponseToChunks(resp, { signal });
        return;
      } catch (err) {
        if (opts.signal?.aborted) return;
        lastError = err instanceof Error ? err.message : String(err);
        break;
      }
    }
    if (opts.allowDemoFallback) {
      yield { kind: 'pcm', data: synthesizeDemoWav(inputText, { voiceId: resolvedVoice, speed: resolvedSpeed }).pcm };
      return;
    }
    if (lastError) opts.onError?.(lastError);
    return;
  }

  if (opts.allowDemoFallback) {
    yield { kind: 'pcm', data: synthesizeDemoWav(inputText, { voiceId: resolvedVoice, speed: resolvedSpeed }).pcm };
    return;
  }
  opts.onError?.('TTS provider is unavailable');
}

export async function fetchTtsVoices(): Promise<Array<{ id: string; name: string; language?: string }>> {
  const ttsUrl = resolveTtsEndpointUrl();
  if (!ttsUrl) return [];
  const voicesUrl = ttsUrl.replace(/\/v1\/audio\/speech\/?$/, '/v1/voices');
  const apiKey = process.env.ROKBOT_TTS_API_KEY?.trim();
  try {
    const resp = await fetch(voicesUrl, {
      method: 'GET',
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
      signal: AbortSignal.timeout(3000),
    });
    if (!resp.ok) return [];
    const data = (await resp.json()) as { voices?: Array<{ name?: string; language?: string }> };
    if (!Array.isArray(data.voices)) return [];
    return data.voices
      .filter((v) => typeof v?.name === 'string' && v.name.trim().length > 0)
      .map((v) => ({
        id: v.name!.trim(),
        name: v.name!.trim(),
        ...(typeof v.language === 'string' && v.language.trim() ? { language: v.language.trim() } : {}),
      }));
  } catch {
    return [];
  }
}

export interface VoiceCallTurnRecord {
  speaker: 'user' | 'assistant';
  text: string;
  timestampMs: number;
  hasCachedAudio: boolean;
}

export interface VoiceCallRecord {
  id: string;
  agentId: string;
  userId: string;
  startedAtMs: number;
  endedAtMs: number | null;
  durationMs: number;
  status: 'active' | 'completed' | 'failed';
  turns: VoiceCallTurnRecord[];
  summary: string;
  receiptEntryId: string | null;
  createdAtMs: number;
}

export interface IncomingVoiceCall {
  callId: string;
  agentId: string;
  userId: string;
  agentName?: string;
  agentTitle?: string;
  avatarColor?: string;
  avatarShape?: string;
  avatarStyle?: string;
  avatarUrl?: string | null;
  reason?: string;
  openingLine?: string;
  urgent?: boolean;
  status: 'ringing' | 'accepted' | 'declined' | 'missed' | 'cancelled';
  createdAtMs: number;
  expiresAtMs: number;
  acceptedByDeviceId?: string | null;
}

export const INCOMING_CALL_RING_TIMEOUT_MS = 45_000;

export interface PendingVoiceSession {
  secret: string;
  callId: string;
  agentId: string;
  userId: string;
  deviceId: string | null;
  audioProcessing: string;
  voice: NormalizedVoicePreference;
  expiresAtMs: number;
  openingLine?: string;
  callReason?: string;
}

export interface ActiveAgentCall {
  callId: string;
  agentId?: string;
  userId: string;
  startedAt: number;
  ws: WebSocket;
  voice: NormalizedVoicePreference;
  onTransferred?: (toAgentId: string) => void;
  onEndRequested?: (params: { reason?: string; farewell?: string }) => void;
  onMainThreadNotice?: (notice: {
    kind: 'approval-needed' | 'task-completed' | 'task-failed';
    summary: string;
    subagentId?: string;
    origin?: 'voice' | 'main';
  }) => void;
}

export function normalizeVoicePreference(
  raw: unknown,
  fallback: Partial<NormalizedVoicePreference> = {},
): NormalizedVoicePreference {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const idRaw =
    (typeof obj.id === 'string' && obj.id.trim()) ||
    (typeof obj.voiceId === 'string' && obj.voiceId.trim()) ||
    fallback.voiceId ||
    fallback.id ||
    'alloy';
  const speedRaw = typeof obj.speed === 'number' && Number.isFinite(obj.speed) ? obj.speed : (fallback.speed ?? 1.0);
  const speed = Math.round(Math.max(0.5, Math.min(2.0, speedRaw)) * 100) / 100;
  const languageRaw =
    (typeof obj.language === 'string' && obj.language.trim()) ||
    (typeof fallback.language === 'string' && fallback.language.trim()) ||
    undefined;
  return {
    id: idRaw,
    voiceId: idRaw,
    speed,
    ...(languageRaw ? { language: languageRaw } : {}),
  };
}

export function encodePcm16ToWav(pcm: Buffer, sampleRate = SAMPLE_RATE, channels = 1): Buffer {
  const bytesPerSample = 2;
  const blockAlign = channels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const wav = Buffer.alloc(44 + pcm.length);
  wav.write('RIFF', 0, 'ascii');
  wav.writeUInt32LE(36 + pcm.length, 4);
  wav.write('WAVE', 8, 'ascii');
  wav.write('fmt ', 12, 'ascii');
  wav.writeUInt32LE(16, 16); // PCM fmt chunk size
  wav.writeUInt16LE(1, 20); // PCM format
  wav.writeUInt16LE(channels, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(byteRate, 28);
  wav.writeUInt16LE(blockAlign, 32);
  wav.writeUInt16LE(16, 34); // bits per sample
  wav.write('data', 36, 'ascii');
  wav.writeUInt32LE(pcm.length, 40);
  pcm.copy(wav, 44);
  return wav;
}

export function isValidWavBuffer(buf: Buffer): boolean {
  return (
    buf.length >= 44 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WAVE'
  );
}

export function estimateWavDurationMs(wav: Buffer): number {
  if (!isValidWavBuffer(wav)) return 0;
  const byteRate = wav.readUInt32LE(28);
  if (byteRate <= 0) return 0;
  const dataBytes = Math.max(0, wav.length - 44);
  return Math.max(1, Math.round((dataBytes / byteRate) * 1000));
}

export function synthesizeDemoWav(
  text: string,
  voice?: Partial<NormalizedVoicePreference>,
): { wav: Buffer; pcm: Buffer; durationMs: number } {
  const pref = normalizeVoicePreference(voice);
  const voiceBaseFreq: Record<string, number> = {
    alloy: 330,
    nova: 440,
    shimmer: 523.25,
    echo: 261.63,
    fable: 392,
    onyx: 220,
  };
  const baseFreq = voiceBaseFreq[pref.voiceId.toLowerCase()] ?? 349.23;
  const cleanLen = Math.max(1, Math.min(80, text.trim().length));
  // Short, crisp audible clip (220ms..900ms) scaled inversely by speed
  const baseDurationMs = Math.min(900, Math.max(220, 180 + cleanLen * 12));
  const durationMs = Math.max(150, Math.round(baseDurationMs / pref.speed));
  const totalSamples = Math.max(160, Math.floor((SAMPLE_RATE * durationMs) / 1000));
  const pcm = Buffer.alloc(totalSamples * 2);

  // Subtle harmonic progression based on text hash so distinct replies sound distinct
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  }
  const ratios = [1.0, 1.125, 1.25, 1.5];

  for (let i = 0; i < totalSamples; i++) {
    const t = i / SAMPLE_RATE;
    const progress = i / totalSamples;
    const seg = Math.min(3, Math.floor(progress * 4));
    const ratio = ratios[(seg + (hash % ratios.length)) % ratios.length]!;
    const freq = baseFreq * ratio;
    const env = Math.sin(Math.PI * Math.min(1, progress)) * 0.25;
    const sample = Math.sin(2 * Math.PI * freq * t) * 0.7 + Math.sin(2 * Math.PI * freq * 2 * t) * 0.3;
    const val = Math.max(-32767, Math.min(32767, Math.round(sample * env * 32767)));
    pcm.writeInt16LE(val, i * 2);
  }

  const wav = encodePcm16ToWav(pcm, SAMPLE_RATE, 1);
  return { wav, pcm, durationMs };
}

export function normalizeCacheText(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

export function isAutoVoiceSummary(summary: string): boolean {
  return /^Voice call \(\d+(?: turns?|s)\)$/.test(summary.trim());
}

export function mergeVoiceCallTurns(
  existing: VoiceCallTurnRecord[],
  incoming: VoiceCallTurnRecord[],
): VoiceCallTurnRecord[] {
  if (incoming.length === 0) return existing.map((t) => ({ ...t }));
  if (existing.length === 0) return incoming.map((t) => ({ ...t }));
  const merged = existing.map((t) => ({ ...t }));
  const matchedIdx = new Set<number>();
  for (const inc of incoming) {
    const incNorm = normalizeCacheText(inc.text);
    if (!incNorm) continue;
    let match = -1;
    for (let i = 0; i < merged.length; i++) {
      if (matchedIdx.has(i)) continue;
      const ex = merged[i]!;
      if (ex.speaker === inc.speaker && normalizeCacheText(ex.text) === incNorm) {
        match = i;
        break;
      }
    }
    if (match >= 0) {
      matchedIdx.add(match);
      const ex = merged[match]!;
      ex.hasCachedAudio = Boolean(ex.hasCachedAudio || inc.hasCachedAudio);
    } else {
      merged.push({ ...inc });
    }
  }
  return merged;
}
