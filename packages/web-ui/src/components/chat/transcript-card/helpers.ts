import { type AgentSummary } from '@rokbot/protocol';
import React from 'react';
import { type LinkPreview, type TolerantTranscriptEntry, type ToolCallTranscriptEntry, type ToolResultTranscriptEntry } from '@rokbot/protocol';
import { clearLinkFaviconCacheForTesting } from '@/lib/link-favicon';
import { type LightboxImageItem, type RightPanelTab } from '@/stores/ui-store';
import { api } from '@/transport';

export function extractToolScreenshotUrl(result?: ToolResultTranscriptEntry): string | null {
  if (!result) return null;
  const r = result as Record<string, unknown>;
  const candidates = [r, r.output, r.result, r.metadata];
  for (const c of candidates) {
    if (!c || typeof c !== 'object') continue;
    const obj = c as Record<string, unknown>;
    if (typeof obj.dataUrl === 'string' && obj.dataUrl.startsWith('data:image/')) {
      return obj.dataUrl;
    }
    if (typeof obj.screenshotBase64 === 'string' && obj.screenshotBase64.length > 16) {
      return `data:${String(obj.mimeType ?? 'image/png')};base64,${obj.screenshotBase64}`;
    }
  }
  return null;
}

export const linkPreviewCache = new Map<string, LinkPreview | null>();

export function extractPreviewableUrls(text: string, max = 3): string[] {
  if (!text) return [];
  const cleaned = text.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, ' ');
  const isAllowed = (candidate: string): boolean => {
    if (!/^https?:\/\//i.test(candidate)) return false;
    if (/\.(png|jpe?g|gif|webp|svg|mp4|mov|webm|mp3|wav)(\?.*)?$/i.test(candidate)) return false;
    if (/\/canvas(?:es)?\//i.test(candidate)) return false;
    try {
      const host = new URL(candidate).hostname.toLowerCase();
      if (!host || host === 'localhost' || host === '127.0.0.1' || host === '::1') return false;
      if (host.startsWith('10.') || host.startsWith('192.168.') || host.startsWith('169.254.')) return false;
    } catch {
      return false;
    }
    return true;
  };
  const seen = new Set<string>();
  const urls: string[] = [];
  const addUrl = (raw: string) => {
    const trimmed = raw.replace(/[.,;:!?。，！？]+$/, '');
    if (isAllowed(trimmed) && !seen.has(trimmed)) {
      seen.add(trimmed);
      urls.push(trimmed);
    }
  };
  const whole = cleaned.trim();
  // Lone single markdown link message: `[label](https://...)`
  const loneMd = /^\[[^\]\n]+\]\((https?:\/\/[^\s<>()]+)\)[.,;:!?。，！？]?$/i.exec(whole);
  if (loneMd) {
    addUrl(loneMd[1]!);
    return urls.slice(0, max);
  }
  // Only extract standalone link lines (bare URL, `<URL>`, or self-labeled `[URL](URL)`).
  // Never extract inline links buried inside prose sentences.
  for (const rawLine of cleaned.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const bare = /^(https?:\/\/[^\s<>"'`]+)[.,;:!?。，！？]?$/i.exec(line);
    if (bare) {
      addUrl(bare[1]!);
    } else {
      const angle = /^<(https?:\/\/[^\s<>]+)>[.,;:!?。，！？]?$/i.exec(line);
      if (angle) {
        addUrl(angle[1]!);
      } else {
        const selfMd = /^\[(https?:\/\/[^\s\]<>]+)\]\((https?:\/\/[^\s<>()]+)\)[.,;:!?。，！？]?$/i.exec(line);
        if (selfMd && selfMd[1] === selfMd[2]) {
          addUrl(selfMd[2]!);
        }
      }
    }
    if (urls.length >= max) break;
  }
  return urls;
}

export function extractFirstPreviewableUrl(text: string): string | null {
  return extractPreviewableUrls(text, 1)[0] ?? null;
}

export function isLoneLinksMessage(text: string, urls: readonly string[]): boolean {
  if (urls.length === 0) return false;
  let leftover = text.trim();
  for (const u of urls) {
    leftover = leftover.split(u).join(' ');
  }
  leftover = leftover.replace(/[<>[\]()\s,.;:!?]+/g, '');
  return leftover.length === 0;
}

export function clearLinkPreviewCacheForTesting(): void {
  linkPreviewCache.clear();
  clearLinkFaviconCacheForTesting();
}

/** Parses incoming ProseMirror `entry.richText` JSON blocks cleanly into markdown/text. */
export function extractProseMirrorText(richText: unknown): string {
  if (!richText) return '';
  let node: unknown = richText;
  if (typeof node === 'string') {
    const trimmed = node.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return trimmed;
    try {
      node = JSON.parse(trimmed);
    } catch {
      return trimmed;
    }
  }

  const walk = (n: unknown): string => {
    if (!n || typeof n !== 'object') return '';
    if (Array.isArray(n)) return n.map(walk).join('');
    const rec = n as {
      type?: string;
      text?: string;
      attrs?: Record<string, unknown>;
      marks?: Array<{ type?: string; attrs?: Record<string, unknown> }>;
      content?: unknown[];
    };
    const children = Array.isArray(rec.content) ? rec.content.map(walk).join('') : '';
    switch (rec.type) {
      case 'text': {
        let out = rec.text ?? '';
        for (const m of rec.marks ?? []) {
          if (m.type === 'code') out = `\`${out}\``;
          else if (m.type === 'bold' || m.type === 'strong') out = `**${out}**`;
          else if (m.type === 'italic' || m.type === 'em') out = `*${out}*`;
          else if (m.type === 'link' && typeof m.attrs?.href === 'string') {
            out = `[${out}](${m.attrs.href})`;
          }
        }
        return out;
      }
      case 'mention': {
        const label = String(rec.attrs?.label ?? rec.attrs?.name ?? rec.attrs?.id ?? '').trim();
        return label ? (label.startsWith('@') ? label : `@${label}`) : '';
      }
      case 'hardBreak':
        return '\n';
      case 'paragraph':
        return `${children}\n`;
      case 'heading': {
        const lvl = Math.min(6, Math.max(1, Number(rec.attrs?.level ?? 2)));
        return `${'#'.repeat(lvl)} ${children}\n`;
      }
      case 'blockquote':
        return children
          .trimEnd()
          .split('\n')
          .map((l) => `> ${l}`)
          .join('\n') + '\n';
      case 'codeBlock': {
        const lang = typeof rec.attrs?.language === 'string' ? rec.attrs.language : '';
        return `\`\`\`${lang}\n${children}\n\`\`\`\n`;
      }
      case 'listItem':
        return `- ${children.trim()}\n`;
      case 'bulletList':
      case 'orderedList':
      case 'doc':
        return children;
      default:
        return children || (typeof rec.text === 'string' ? rec.text : '');
    }
  };

  return walk(node).trim();
}

export const SCREEN_CONTEXT_PREFIX_RE = /^(?:\[Screen Context #\d+:[^\n]*\]\s*\n?)+/i;

export function stripScreenContextPrefix(raw: string): string {
  if (!raw || !raw.includes('[Screen Context #')) return raw;
  return raw.replace(SCREEN_CONTEXT_PREFIX_RE, '').trimStart();
}

export interface CanvasPreviewTarget {
  id: string;
  title: string;
  url?: string;
  html?: string;
}

export function extractCanvasTargets(
  text: string,
  attachments: ReadonlyArray<{ kind?: string; name: string; url?: string; html?: string }>,
  rawCanvas?: unknown,
): CanvasPreviewTarget[] {
  const targets: CanvasPreviewTarget[] = [];
  const seen = new Set<string>();

  if (rawCanvas && typeof rawCanvas === 'object') {
    const c = rawCanvas as { id?: string; title?: string; appUrl?: string; url?: string; html?: string };
    const key = c.id || c.appUrl || c.url || 'canvas';
    if (!seen.has(key)) {
      seen.add(key);
      targets.push({
        id: c.id || 'canvas',
        title: c.title || 'Interactive Canvas',
        url: c.appUrl || c.url,
        html: c.html,
      });
    }
  }

  for (const att of attachments) {
    if (att.kind === 'canvas') {
      const key = att.url || att.name;
      if (!seen.has(key)) {
        seen.add(key);
        targets.push({ id: key, title: att.name, url: att.url, html: att.html });
      }
    }
  }

  if (text) {
    const re = /(?:rokbot-canvas:\/\/[^\s<>)"']+|rokbot:\/\/(?:app\/v\d+\/)?canvas\/[A-Za-z0-9_-]+|canvas:\/\/[A-Za-z0-9_-]+|(?:https?:\/\/[^\s<>)"']+)?\/canvas(?:es)?\/(?:app\/)?[A-Za-z0-9_-]+)/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const rawUrl = m[0];
      const slug = rawUrl.split('/').filter(Boolean).pop() || 'Canvas';
      if (!seen.has(slug) && !seen.has(rawUrl)) {
        seen.add(slug);
        seen.add(rawUrl);
        const appUrl =
          rawUrl.startsWith('http://') || rawUrl.startsWith('https://') || rawUrl.startsWith('/')
            ? rawUrl
            : `/canvas/app/${slug}`;
        targets.push({ id: slug, title: slug, url: appUrl });
      }
    }
  }

  return targets;
}

export const CANVAS_PREVIEW_CACHE_MAX = 64;

export const canvasPreviewCache = new Map<string, { title?: string; html: string; version?: number }>();

export function setCanvasPreviewCache(
  id: string,
  entry: { title?: string; html: string; version?: number },
): void {
  if (canvasPreviewCache.has(id)) {
    canvasPreviewCache.delete(id);
  } else if (canvasPreviewCache.size >= CANVAS_PREVIEW_CACHE_MAX) {
    const oldest = canvasPreviewCache.keys().next().value;
    if (oldest !== undefined) canvasPreviewCache.delete(oldest);
  }
  canvasPreviewCache.set(id, entry);
}

export function computeDampedLeftPeek(rawLeftPx: number): number {
  if (rawLeftPx <= 0) return 0;
  if (rawLeftPx <= 56) return rawLeftPx;
  return Math.min(82, 56 + Math.sqrt(rawLeftPx - 56) * 3.2);
}

export function resolvePeerRef(raw: unknown): { id?: string; name?: string } | null {
  if (!raw) return null;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed ? { id: trimmed, name: trimmed } : null;
  }
  if (typeof raw === 'object') {
    const rec = raw as { id?: unknown; name?: unknown };
    const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : undefined;
    const name = typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : undefined;
    if (id || name) return { id, name };
  }
  return null;
}

export const EMPTY_AGENTS: AgentSummary[] = [];

export interface ToolMediaItem {
  kind: 'tool-media';
  id: string;
  timestampMs: number;
  imageUrl: string;
  name: string;
}

export interface AgentCommGroupItem {
  kind: 'agent-comm-group';
  id: string;
  timestampMs: number;
  entries: TolerantTranscriptEntry[];
}

export type RenderRowItem =
  | { kind: 'entry'; entry: TolerantTranscriptEntry }
  | ToolMediaItem
  | AgentCommGroupItem;

export interface EntryCardProps {
  agentId: string;
  item: RenderRowItem;
  allEntries?: TolerantTranscriptEntry[];
  allImages?: LightboxImageItem[];
  allImagesRef?: React.RefObject<LightboxImageItem[]>;
  replyToEntry?: TolerantTranscriptEntry;
  isGroup?: boolean;
  showAuthorHeader: boolean;
  groupedWithPrev?: boolean;
  groupedWithNext?: boolean;
  isHighlighted?: boolean;
  highlightQuery?: string;
  enterAnimation?: 'new' | 'user' | 'after-collapse';
  onOpenToolDrawer: (call: ToolCallTranscriptEntry, result?: ToolResultTranscriptEntry) => void;
  onJumpToEntry?: (entryId: string) => void;
  onOpenDetailTab?: (tab: RightPanelTab) => void;
  onPeekSwipeChange?: (peekPx: number) => void;
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(bin);
}

export function buildAttachmentStreamUrl(agentId: string, att: { path?: string; url?: string }): string {
  if (att.url) return api.transport.assetUrl(att.url);
  if (att.path) {
    return api.transport.assetUrl(
      `/local/attachments/stream?agentId=${encodeURIComponent(agentId)}&path=${encodeURIComponent(att.path)}`,
    );
  }
  return '';
}
