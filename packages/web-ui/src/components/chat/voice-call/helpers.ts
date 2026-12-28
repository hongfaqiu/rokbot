import { createContext } from 'react';
import { DEFAULT_VAD_SILENCE_MS, VOICE_VAD_PACING_OPTIONS, resolveVoiceVadPacing, type VoiceVadPacing } from '@/lib/voice-audio';
import { getVadThresholdsForSensitivity, type MicSensitivityPreset } from '@/lib/mic-capture';

export const VoiceCallHostContext = createContext(false);

export type VoiceCallActivity = 'quiet' | 'caller-speaking' | 'agent-thinking' | 'agent-speaking';

export interface VoiceTranscriptLine {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestampMs?: number;
}

/**
 * Appends a finalized voice turn while preserving alternating history across barge-in
 * and deduplicating repeated events (`audio_transcript.done` + `response.done`) for the same turn.
 */
export function appendVoiceTranscriptLine(
  prev: readonly VoiceTranscriptLine[],
  next: VoiceTranscriptLine,
): VoiceTranscriptLine[] {
  const cleanText = next.text.trim();
  if (!cleanText) return [...prev];
  const existingIdx = prev.findIndex((item) => item.id === next.id && item.role === next.role);
  if (existingIdx >= 0) {
    const existing = prev[existingIdx]!;
    if (existing.text === cleanText) return [...prev];
    const updated = [...prev];
    updated[existingIdx] = {
      ...existing,
      text: cleanText.length >= existing.text.length ? cleanText : existing.text,
    };
    return updated;
  }
  const last = prev[prev.length - 1];
  if (last && last.role === next.role && last.text === cleanText) {
    return [...prev];
  }
  return [...prev.slice(-29), { ...next, text: cleanText }];
}

export interface VoiceOptionPill {
  id: string;
  label: string;
  language?: string;
}

export const SPEED_PRESETS = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0] as const;

export const VOICE_LANGUAGES = [
  { code: 'auto', zh: '自动', en: 'Auto' },
  { code: 'zh-CN', zh: '中文', en: 'Chinese' },
  { code: 'en-US', zh: 'English', en: 'English' },
  { code: 'ja-JP', zh: '日本語', en: 'Japanese' },
  { code: 'ko-KR', zh: '한국어', en: 'Korean' },
  { code: 'es-ES', zh: 'Español', en: 'Spanish' },
  { code: 'fr-FR', zh: 'Français', en: 'French' },
  { code: 'de-DE', zh: 'Deutsch', en: 'German' },
] as const;

export const CURATED_TTS_VOICES: Array<{ id: string; name: string; language: string }> = [
  { id: 'zh-CN-XiaoxiaoNeural', name: '晓晓 · 女声', language: 'zh-CN' },
  { id: 'zh-CN-YunxiNeural', name: '云希 · 男声', language: 'zh-CN' },
  { id: 'zh-CN-YunjianNeural', name: '云健 · 沉稳', language: 'zh-CN' },
  { id: 'zh-CN-XiaoyiNeural', name: '晓伊 · 清新', language: 'zh-CN' },
  { id: 'alloy', name: 'Alloy', language: 'en' },
  { id: 'nova', name: 'Nova', language: 'en' },
  { id: 'shimmer', name: 'Shimmer', language: 'en' },
  { id: 'echo', name: 'Echo', language: 'en' },
  { id: 'fable', name: 'Fable', language: 'en' },
  { id: 'onyx', name: 'Onyx', language: 'en' },
];

export function formatCallDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatSpeedChip(spd: number): string {
  if (spd === 1) return '1×';
  if (spd === 2) return '2×';
  return `${spd}×`;
}

export interface StoredVoicePref {
  voiceId: string;
  speed: number;
  language?: string;
  vadPacing?: VoiceVadPacing;
}

export function turnDetectionForPacing(
  pacing: VoiceVadPacing,
  sensitivity: MicSensitivityPreset = 'auto',
): Record<string, unknown> | null {
  const opt = VOICE_VAD_PACING_OPTIONS.find((o) => o.id === pacing) ?? VOICE_VAD_PACING_OPTIONS[1]!;
  if (opt.silenceMs === null) return null;
  const th = getVadThresholdsForSensitivity(sensitivity);
  return {
    type: 'server_vad',
    silence_duration_ms: opt.silenceMs,
    threshold: th.hostSpeechThreshold,
    silence_threshold: th.hostSilenceThreshold,
  };
}

export function silenceMsForPacing(pacing: VoiceVadPacing): number {
  const opt = VOICE_VAD_PACING_OPTIONS.find((o) => o.id === pacing) ?? VOICE_VAD_PACING_OPTIONS[1]!;
  return opt.silenceMs ?? DEFAULT_VAD_SILENCE_MS;
}

export function clampVoiceSpeed(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return 1.0;
  return Math.round(Math.min(2.0, Math.max(0.5, n)) * 100) / 100;
}

export function voicePrefStorageKey(hostId: string | null, agentId: string): string {
  return `rb:${hostId ?? 'default'}:voicePref:${agentId}`;
}

export function readStoredVoicePref(hostId: string | null, agentId: string): StoredVoicePref | null {
  try {
    const raw = localStorage.getItem(voicePrefStorageKey(hostId, agentId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredVoicePref>;
    return {
      voiceId: typeof parsed.voiceId === 'string' ? parsed.voiceId : '',
      speed: clampVoiceSpeed(parsed.speed ?? 1.0),
      language: typeof parsed.language === 'string' ? parsed.language : 'auto',
      vadPacing: resolveVoiceVadPacing(parsed.vadPacing),
    };
  } catch {
    return null;
  }
}

export function writeStoredVoicePref(hostId: string | null, agentId: string, pref: StoredVoicePref): void {
  try {
    localStorage.setItem(voicePrefStorageKey(hostId, agentId), JSON.stringify(pref));
  } catch {
    // ignore storage errors
  }
}

export function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const clean = b64.replace(/^data:[^;]+;base64,/i, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export function base64ToAudioUrl(b64: string, mimeType: string): { url: string; revoke: boolean } {
  const clean = b64.replace(/^data:[^;]+;base64,/i, '');
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && typeof Blob !== 'undefined') {
    try {
      const bin = atob(clean);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: mimeType || 'audio/mpeg' });
      return { url: URL.createObjectURL(blob), revoke: true };
    } catch {
      // fall back to data URI
    }
  }
  return { url: `data:${mimeType || 'audio/mpeg'};base64,${clean}`, revoke: false };
}

export function measureAnalyserLevel(analyser: AnalyserNode | null, buf: Uint8Array | null): number | null {
  if (!analyser || !buf) return null;
  try {
    if (typeof analyser.getByteTimeDomainData === 'function') {
      analyser.getByteTimeDomainData(buf as Uint8Array<ArrayBuffer>);
      let sumSq = 0;
      for (let i = 0; i < buf.length; i += 1) {
        const centered = ((buf[i] ?? 128) - 128) / 128;
        sumSq += centered * centered;
      }
      const rms = Math.sqrt(sumSq / Math.max(1, buf.length));
      return Math.max(0.06, Math.min(1, rms * 3.5));
    }
    if (typeof analyser.getByteFrequencyData === 'function') {
      analyser.getByteFrequencyData(buf as Uint8Array<ArrayBuffer>);
      let sum = 0;
      for (let i = 0; i < buf.length; i += 1) sum += buf[i] ?? 0;
      const avg = sum / Math.max(1, buf.length) / 255;
      return Math.max(0.06, Math.min(1, avg * 2.2));
    }
  } catch {
    // ignore analyser errors
  }
  return null;
}
