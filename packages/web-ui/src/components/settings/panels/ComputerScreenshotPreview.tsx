import React from 'react';
import { Maximize2, RefreshCw, X } from 'lucide-react';
import { bi, type Lang } from '@/lib/i18n';

export interface ComputerShotPreview {
  dataUrl: string;
  width?: number;
  height?: number;
  activeWindowLabel?: string;
  capturedAtMs: number;
}

export function extractComputerScreenshot(
  res: Record<string, unknown>,
  fallbackError: string,
): ComputerShotPreview | null {
  if (res.ok === false) {
    throw new Error(typeof res.error === 'string' && res.error ? res.error : fallbackError);
  }
  const nested =
    res.data && typeof res.data === 'object' && !Array.isArray(res.data)
      ? (res.data as Record<string, unknown>)
      : undefined;
  const rawDataUrl =
    (typeof res.dataUrl === 'string' && res.dataUrl) ||
    (typeof nested?.dataUrl === 'string' && nested.dataUrl) ||
    '';
  const rawBase64 =
    (typeof res.screenshotBase64 === 'string' && res.screenshotBase64) ||
    (typeof nested?.screenshotBase64 === 'string' && nested.screenshotBase64) ||
    '';
  const mimeType =
    (typeof res.mimeType === 'string' && res.mimeType) ||
    (typeof nested?.mimeType === 'string' && nested.mimeType) ||
    'image/jpeg';
  const dataUrl = rawDataUrl || (rawBase64 ? `data:${mimeType};base64,${rawBase64}` : '');
  if (!dataUrl) return null;

  const width =
    typeof res.width === 'number'
      ? res.width
      : typeof nested?.width === 'number'
        ? nested.width
        : undefined;
  const height =
    typeof res.height === 'number'
      ? res.height
      : typeof nested?.height === 'number'
        ? nested.height
        : undefined;
  const win = res.activeWindow ?? nested?.activeWindow;
  let activeWindowLabel: string | undefined;
  if (win && typeof win === 'object' && !Array.isArray(win)) {
    const w = win as { appName?: unknown; title?: unknown };
    const parts = [
      typeof w.appName === 'string' ? w.appName.trim() : '',
      typeof w.title === 'string' ? w.title.trim() : '',
    ].filter(Boolean);
    if (parts.length > 0) activeWindowLabel = parts.join(' — ');
  }
  return {
    dataUrl,
    ...(width ? { width } : {}),
    ...(height ? { height } : {}),
    ...(activeWindowLabel ? { activeWindowLabel } : {}),
    capturedAtMs: Date.now(),
  };
}

export const ComputerScreenshotPreview: React.FC<{
  computerId: string;
  label: string;
  shot: ComputerShotPreview;
  busy?: boolean;
  lang: Lang;
  onRefresh: () => void;
  onZoom: () => void;
  onClose: () => void;
}> = ({ computerId, label, shot, busy = false, lang, onRefresh, onZoom, onClose }) => {
  const timeText = new Date(shot.capturedAtMs).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  return (
    <div
      data-testid={`computer-screenshot-preview-${computerId}`}
      className="mt-2.5 p-2.5 rounded-[12px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] space-y-2"
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="min-w-0 flex items-center gap-2 text-[11px] text-[var(--rok-text-muted)] flex-wrap">
          <span className="font-semibold text-[var(--rok-text-secondary)]">
            {bi('屏幕截图', 'Screenshot', lang)}
          </span>
          {shot.width && shot.height && (
            <span className="font-mono tabular-nums">
              {shot.width}×{shot.height}
            </span>
          )}
          <span className="tabular-nums">{timeText}</span>
          {shot.activeWindowLabel && (
            <span className="truncate max-w-[220px]" title={shot.activeWindowLabel}>
              {shot.activeWindowLabel}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={busy}
            onClick={onRefresh}
            title={bi('重新截屏', 'Refresh screenshot', lang)}
            aria-label={bi('重新截屏', 'Refresh screenshot', lang)}
            className="w-6 h-6 rounded-full hover:bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-secondary)] flex items-center justify-center cursor-pointer disabled:opacity-40"
          >
            <RefreshCw className={`w-3 h-3 ${busy ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={onZoom}
            title={bi('查看大图', 'Expand screenshot', lang)}
            aria-label={bi('查看大图', 'Expand screenshot', lang)}
            className="w-6 h-6 rounded-full hover:bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-secondary)] flex items-center justify-center cursor-pointer"
          >
            <Maximize2 className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title={bi('关闭截图预览', 'Close screenshot preview', lang)}
            aria-label={bi('关闭截图预览', 'Close screenshot preview', lang)}
            className="w-6 h-6 rounded-full hover:bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-secondary)] flex items-center justify-center cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      </div>
      <button
        type="button"
        onClick={onZoom}
        className="block w-full rounded-[10px] overflow-hidden border border-[var(--rok-border-subtle)] bg-black/5 cursor-zoom-in"
      >
        <img
          src={shot.dataUrl}
          alt={`${label} screenshot`}
          className="max-h-56 w-auto max-w-full mx-auto object-contain"
        />
      </button>
    </div>
  );
};
