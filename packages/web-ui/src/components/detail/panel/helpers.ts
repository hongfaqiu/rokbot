import { type BotAvatarStyleId } from '@rokbot/design-tokens';
import type { AgentSummary } from '@rokbot/protocol';
import { CANONICAL_SWATCH_LIST } from '@/lib/avatar-shapes';
import { resolveAvatarStyle } from '@/components/common/LivingAvatar';

export interface BotVoiceOption {
  id: string;
  name: string;
  language?: string;
}

export const FALLBACK_BOT_VOICES: BotVoiceOption[] = [
  { id: 'alloy', name: 'Alloy' },
  { id: 'echo', name: 'Echo' },
  { id: 'fable', name: 'Fable' },
  { id: 'onyx', name: 'Onyx' },
  { id: 'nova', name: 'Nova' },
  { id: 'shimmer', name: 'Shimmer' },
];

export const BOT_VOICE_SPEED_OPTIONS = [0.75, 1.0, 1.25, 1.5, 2.0] as const;

export function resolveBotVoiceProfile(agent: AgentSummary | null | undefined): {
  voiceId: string;
  voiceSpeed: number;
} {
  if (!agent) return { voiceId: '', voiceSpeed: 1.0 };
  const ext = agent as AgentSummary & {
    voiceId?: string;
    voiceSpeed?: number;
    voice?: { id?: string; voiceId?: string; speed?: number };
  };
  const rawVoiceId =
    (typeof ext.voiceId === 'string' && ext.voiceId.trim()) ||
    (typeof ext.voice?.voiceId === 'string' && ext.voice.voiceId.trim()) ||
    (typeof ext.voice?.id === 'string' && ext.voice.id.trim()) ||
    '';
  const rawSpeed =
    typeof ext.voiceSpeed === 'number' && Number.isFinite(ext.voiceSpeed)
      ? ext.voiceSpeed
      : typeof ext.voice?.speed === 'number' && Number.isFinite(ext.voice.speed)
        ? ext.voice.speed
        : 1.0;
  const clampedSpeed = Math.max(0.5, Math.min(2.0, Math.round(rawSpeed * 100) / 100));
  return { voiceId: rawVoiceId, voiceSpeed: clampedSpeed };
}

export const CANONICAL_AVATAR_SWATCHES = CANONICAL_SWATCH_LIST;

export function resolveCanonicalStyle(raw?: string | null): BotAvatarStyleId {
  return resolveAvatarStyle(raw);
}

export const AI_AVATAR_PRESETS: ReadonlyArray<{ id: string; zh: string; en: string; promptZh: string; promptEn: string }> = [
  {
    id: 'cyber-engineer',
    zh: '赛博工程师',
    en: 'Cyber Engineer',
    promptZh: '赛博朋克风格的友善机器人工程师头像，干净极简插画',
    promptEn: 'Friendly cyberpunk robot engineer avatar, clean minimal illustration',
  },
  {
    id: 'starry-cat',
    zh: '星空猫咪',
    en: 'Starry Cat',
    promptZh: '星空主题的可爱猫咪助手头像，柔和发光质感',
    promptEn: 'Cute starry night cat assistant avatar, soft glowing palette',
  },
  {
    id: 'warm-shiba',
    zh: '温暖柴犬',
    en: 'Warm Shiba',
    promptZh: '温暖治愈的微笑柴犬头像，现代扁平插画风格',
    promptEn: 'Warm smiling shiba inu avatar, modern flat vector illustration',
  },
  {
    id: 'minimal-geo',
    zh: '极简几何',
    en: 'Minimal Geo',
    promptZh: '极简几何流体美学头像，高级渐变配色',
    promptEn: 'Minimal geometric fluid aesthetic avatar, crisp gradient colors',
  },
];

export function fileToBase64Png(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result ?? '');
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export async function fileToResizedPngBase64(file: File, targetSize = 256): Promise<string> {
  if (typeof document === 'undefined' || typeof Image === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return fileToBase64Png(file);
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      const timer = setTimeout(() => reject(new Error('decode-timeout')), 2000);
      el.onload = () => {
        clearTimeout(timer);
        resolve(el);
      };
      el.onerror = () => {
        clearTimeout(timer);
        reject(new Error('decode-error'));
      };
      el.src = objectUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) return fileToBase64Png(file);
    const iw = img.naturalWidth || img.width || targetSize;
    const ih = img.naturalHeight || img.height || targetSize;
    const scale = Math.max(targetSize / iw, targetSize / ih);
    const sw = targetSize / scale;
    const sh = targetSize / scale;
    const sx = (iw - sw) / 2;
    const sy = (ih - sh) / 2;
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetSize, targetSize);
    const dataUrl = canvas.toDataURL('image/png');
    const comma = dataUrl.indexOf(',');
    return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  } catch {
    return fileToBase64Png(file);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
