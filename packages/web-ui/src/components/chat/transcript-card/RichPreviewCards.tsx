import { formatCronSchedule } from '@rokbot/protocol';
import React, { useEffect, useMemo, useState } from 'react';
import { CalendarClock, Check, ExternalLink, Globe, Loader2, Maximize2, Plus } from 'lucide-react';
import { type LinkPreview } from '@rokbot/protocol';
import { bi } from '@/lib/i18n';
import { getSafeOrigin, seedOriginFavicon, useVerifiedFavicon } from '@/lib/link-favicon';
import { resolveEffectiveTheme } from '@/lib/theme';
import { useRosterStore } from '@/stores/roster-store';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';
import { api } from '@/transport';
import { usePluginRuntime } from '@/components/plugins/PluginSlotRenderer';
import { buildSandboxedHtmlSrcDoc } from '../AttachmentPreview';
import { renderTextWithBotChips } from '../InlineBotChip';
import { linkPreviewCache, extractFirstPreviewableUrl, canvasPreviewCache, setCanvasPreviewCache, resolvePeerRef, EMPTY_AGENTS, type CanvasPreviewTarget } from './helpers';

export const CanvasPreviewCard: React.FC<{ target: CanvasPreviewTarget }> = ({ target }) => {
  const lang = useSessionStore((s) => s.lang);
  const appearance = useSessionStore((s) => s.appearance);
  const effectiveTheme = resolveEffectiveTheme(appearance);
  const cachedInit = canvasPreviewCache.get(target.id);
  const [fetchedTitle, setFetchedTitle] = useState<string | null>(() => cachedInit?.title ?? null);
  const [fetchedHtml, setFetchedHtml] = useState<string | null>(() => cachedInit?.html ?? null);

  useEffect(() => {
    if (target.html) return;
    if (!/^(?:[0-9a-f-]{36}|cnv-[A-Za-z0-9-]+)$/i.test(target.id)) return;
    let cancelled = false;
    void api
      .getCanvas(target.id)
      .then(async (res) => {
        if (cancelled) return;
        const row = (
          (res as { canvas?: Record<string, unknown> }).canvas ?? res
        ) as Record<string, unknown>;
        const rowTitle = typeof row.title === 'string' && row.title ? row.title : undefined;
        const rowVersion =
          typeof row.version === 'number'
            ? row.version
            : row.version != null
              ? Number(row.version) || undefined
              : undefined;
        if (rowTitle) setFetchedTitle(rowTitle);

        let html = typeof row.html === 'string' && row.html ? row.html : '';
        if (!html) {
          const cached = canvasPreviewCache.get(target.id);
          if (cached && cached.html && rowVersion !== undefined && cached.version === rowVersion) {
            html = cached.html;
          } else if (typeof api.getCanvasFrameHtml === 'function') {
            html = await api.getCanvasFrameHtml(target.id).catch(() => '');
          }
        }
        if (cancelled) return;
        if (html) {
          setFetchedHtml(html);
          setCanvasPreviewCache(target.id, { title: rowTitle, html, version: rowVersion });
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [target.id, target.html]);

  const effectiveTitle = fetchedTitle || target.title;
  const effectiveHtml = target.html || fetchedHtml || undefined;
  const srcDoc = useMemo(
    () => (effectiveHtml ? buildSandboxedHtmlSrcDoc(effectiveHtml, effectiveTheme) : undefined),
    [effectiveHtml, effectiveTheme],
  );
  const resolvedUrl = target.url ? api.transport.assetUrl(target.url) : undefined;

  const canFetchCanvasHtml = /^(?:[0-9a-f-]{36}|cnv-[A-Za-z0-9-]+)$/i.test(target.id);

  const handleOpenCanvas = () => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('rokbot:open-canvas', {
          detail: {
            canvasId: target.id,
            title: effectiveTitle,
            html: effectiveHtml,
            url: target.url,
          },
        }),
      );
    }
  };

  return (
    <button
      type="button"
      data-testid="canvas-preview-card"
      onClick={handleOpenCanvas}
      className="mt-2 block w-full max-w-md rounded-[24px] rok-squircle border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-card)] overflow-hidden text-left shadow-[0_4px_22px_rgba(0,0,0,0.035)] dark:shadow-none hover:border-[var(--rok-text-primary)]/35 transition cursor-pointer group/canvas"
    >
      <div className="relative aspect-[708/372] w-full overflow-hidden bg-[var(--rok-bg-surface-2)]">
        {srcDoc ? (
          <iframe
            key={`canvas-srcdoc-${target.id}-${effectiveTheme}`}
            title={effectiveTitle}
            sandbox="allow-scripts"
            srcDoc={srcDoc}
            className="w-[200%] h-[200%] origin-top-left scale-50 border-0 pointer-events-none"
          />
        ) : resolvedUrl && !canFetchCanvasHtml ? (
          <iframe
            key={`canvas-url-${target.id}`}
            title={effectiveTitle}
            sandbox="allow-scripts"
            src={resolvedUrl}
            className="w-[200%] h-[200%] origin-top-left scale-50 border-0 pointer-events-none"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-muted)] text-xs">
            Canvas
          </div>
        )}
        <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-[var(--rok-bg-card)] via-[var(--rok-bg-card)]/70 to-transparent pointer-events-none" />
      </div>
      <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 border-t border-[var(--rok-border-subtle)] bg-[var(--rok-bg-card)]">
        <div className="min-w-0">
          <div className="text-[13.5px] font-semibold text-[var(--rok-text-primary)] truncate">
            {effectiveTitle}
          </div>
          <div className="text-[11.5px] text-[var(--rok-text-muted)]">
            {bi('交互式画布 · 点击打开', 'Interactive Canvas · Tap to open', lang)}
          </div>
        </div>
        <span className="h-7 px-2.5 rounded-full bg-[var(--rok-bg-surface-2)] group-hover/canvas:bg-[var(--rok-accent)] group-hover/canvas:text-[var(--rok-accent-text)] text-[11.5px] font-semibold inline-flex items-center gap-1 shrink-0 transition">
          <Maximize2 className="w-3 h-3" />
          <span>{bi('打开', 'Open', lang)}</span>
        </span>
      </div>
    </button>
  );
};

export const LinkPreviewCard: React.FC<{ url: string; fullWidth?: boolean; fallbackToCompactUrl?: boolean }> = ({
  url,
  fullWidth = false,
  fallbackToCompactUrl = false,
}) => {
  const lang = useSessionStore((s) => s.lang);
  const [preview, setPreview] = useState<LinkPreview | null>(() =>
    linkPreviewCache.has(url) ? (linkPreviewCache.get(url) ?? null) : null,
  );
  const [loading, setLoading] = useState(() => !linkPreviewCache.has(url));
  const [failed, setFailed] = useState(false);
  const [retrySeq, setRetrySeq] = useState(0);
  const origin = useMemo(() => getSafeOrigin(url), [url]);
  const { src: resolvedFaviconSrc, reportError: handleCardFaviconError } = useVerifiedFavicon(
    origin,
    preview?.faviconDataUrl,
    { enabled: Boolean(origin), probe: Boolean(origin) },
  );

  useEffect(() => {
    if (linkPreviewCache.has(url) && retrySeq === 0) {
      const cached = linkPreviewCache.get(url) ?? null;
      setPreview(cached);
      if (origin && cached?.faviconDataUrl) {
        seedOriginFavicon(origin, cached.faviconDataUrl);
      }
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    void api
      .getLinkPreview(url)
      .then((res) => {
        const p = res?.ok && res.preview ? res.preview : null;
        linkPreviewCache.set(url, p);
        if (origin && p?.faviconDataUrl) {
          seedOriginFavicon(origin, p.faviconDataUrl);
        }
        if (!cancelled) {
          setPreview(p);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFailed(true);
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [url, origin, retrySeq]);

  if (loading) {
    return (
      <div
        data-testid="link-preview-loading"
        className={`mt-2 ${fullWidth ? 'w-full' : 'max-w-md'} rounded-[24px] rok-squircle border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-card)] p-3.5 flex items-center gap-2.5 shadow-[0_4px_22px_rgba(0,0,0,0.035)] dark:shadow-none`}
      >
        <div className="w-11 h-11 rounded-[8px] rok-shimmer shrink-0" />
        <div className="flex-1 min-w-0 space-y-2">
          <div className="h-3.5 w-3/4 rounded rok-shimmer" />
          <div className="h-3 w-1/2 rounded rok-shimmer" />
        </div>
      </div>
    );
  }

  if (failed || !preview || (!preview.title && !preview.description)) {
    if (!fallbackToCompactUrl) return null;
    let hostname = url;
    try {
      const parsed = new URL(url);
      hostname = parsed.hostname.replace(/^www\./, '') || url;
    } catch {
      // keep raw url
    }
    void lang;
    return (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        data-testid="link-preview-compact-fallback"
        className={`mt-2 ${fullWidth ? 'w-full' : 'max-w-md'} rounded-[16px] border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-card)] px-3.5 py-2.5 flex items-center justify-between gap-2 text-[13px] no-underline hover:bg-[var(--rok-bg-surface-2)]/60 transition`}
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          {resolvedFaviconSrc && (
            <img
              src={resolvedFaviconSrc}
              alt=""
              onError={handleCardFaviconError}
              className="w-4 h-4 rounded-[4px] shrink-0 object-contain"
            />
          )}
          <span className="truncate text-[var(--rok-text-primary)] font-medium">{hostname}</span>
        </span>
        <ExternalLink className="w-3.5 h-3.5 text-[var(--rok-text-muted)] shrink-0" />
      </a>
    );
  }

  // Full-width RichLinkCardFace when hero image exists
  if (preview.imageDataUrl) {
    return (
      <a
        href={preview.canonicalUrl || preview.url}
        target="_blank"
        rel="noopener noreferrer"
        data-testid="link-preview-card"
        data-rich-face="true"
        className="mt-2 block w-full max-w-md rounded-[24px] rok-squircle border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)]/60 active:opacity-60 transition overflow-hidden no-underline text-left shadow-[0_4px_22px_rgba(0,0,0,0.035)] dark:shadow-none"
      >
        <img
          src={preview.imageDataUrl}
          alt={preview.title || preview.hostname}
          className="w-full aspect-[708/372] object-cover block bg-[var(--rok-bg-surface-2)] border-b border-[var(--rok-border-subtle)]"
        />
        <div className="px-4 py-2.5 space-y-1">
          {preview.title && (
            <div className="text-[15px] leading-[19px] font-semibold text-[var(--rok-text-primary)] line-clamp-2">
              {preview.title}
            </div>
          )}
          <div className="flex items-center gap-1.5 text-[13px] text-[var(--rok-text-secondary)]">
            {resolvedFaviconSrc ? (
              <img
                src={resolvedFaviconSrc}
                alt=""
                onError={handleCardFaviconError}
                className="w-3.5 h-3.5 rounded-[3px] shrink-0 object-contain"
              />
            ) : (
              <Globe className="w-3.5 h-3.5 shrink-0 text-[var(--rok-text-muted)]" />
            )}
            <span className="truncate">{preview.siteName || preview.hostname}</span>
            <ExternalLink className="w-2.5 h-2.5 shrink-0 opacity-60" />
          </div>
        </div>
      </a>
    );
  }

  return (
    <a
      href={preview.canonicalUrl || preview.url}
      target="_blank"
      rel="noopener noreferrer"
      data-testid="link-preview-card"
      className="mt-2 block max-w-md rounded-[24px] rok-squircle border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)]/60 active:opacity-60 transition overflow-hidden no-underline text-left shadow-[0_4px_22px_rgba(0,0,0,0.035)] dark:shadow-none"
    >
      <div className="flex items-center gap-2.5 p-3.5">
        <div className="w-11 h-11 rounded-[8px] bg-[var(--rok-bg-surface-2)] flex items-center justify-center shrink-0 overflow-hidden">
          {resolvedFaviconSrc ? (
            <img
              src={resolvedFaviconSrc}
              alt=""
              onError={handleCardFaviconError}
              className="w-full h-full object-cover"
            />
          ) : (
            <Globe className="w-5 h-5 text-[var(--rok-text-muted)]" />
          )}
        </div>
        <div className="flex-1 min-w-0 space-y-0.5">
          {preview.title && (
            <div className="text-[15px] leading-[19px] font-semibold text-[var(--rok-text-primary)] line-clamp-2">
              {preview.title}
            </div>
          )}
          <div className="flex items-center gap-1 text-[13px] text-[var(--rok-text-muted)]">
            <span className="truncate">{preview.siteName || preview.hostname}</span>
            <ExternalLink className="w-2.5 h-2.5 shrink-0 opacity-60" />
          </div>
        </div>
      </div>
    </a>
  );
};

export const UserTextWithMentions: React.FC<{ text: string; highlightQuery?: string }> = React.memo(({
  text,
  highlightQuery,
}) => {
  const hasAt = text.includes('@');
  const agents = useRosterStore((s) => (hasAt ? s.agents : EMPTY_AGENTS));
  return (
    <>
      {renderTextWithBotChips(text, agents, {
        highlightQuery,
        inUserBubble: true,
        linkifyUrls: true,
      })}
    </>
  );
});
UserTextWithMentions.displayName = 'UserTextWithMentions';

export const StreamingHeightBubble: React.FC<{
  streaming: boolean;
  className: string;
  style?: React.CSSProperties;
  'data-bot-color'?: string;
  onContextMenu?: (e: React.MouseEvent<HTMLDivElement>) => void;
  children: React.ReactNode;
}> = ({ className, style, 'data-bot-color': dataBotColor, onContextMenu, children }) => (
  <div
    data-bot-color={dataBotColor}
    style={style}
    onContextMenu={onContextMenu}
    className={`${className} select-text cursor-text`}
  >
    {children}
  </div>
);

export const RoutineSuggestionCard: React.FC<{
  agentId: string;
  suggestion: { name: string; cron?: string; prompt: string; triggerType?: 'cron' | 'webhook' };
}> = ({ agentId, suggestion }) => {
  const lang = useSessionStore((s) => s.lang);
  const pushToast = useUiStore((s) => s.pushToast);
  const { runtime: pluginRuntime } = usePluginRuntime(agentId);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState(false);

  const handleCreate = async () => {
    if (creating || created) return;
    setCreating(true);
    try {
      await api.createAgentAutomation(agentId, {
        name: suggestion.name,
        prompt: suggestion.prompt,
        cron: suggestion.cron || '0 9 * * *',
        triggerType: suggestion.triggerType || 'cron',
        schedule:
          suggestion.triggerType === 'webhook'
            ? { kind: 'webhook' }
            : { kind: 'cron', cron: suggestion.cron || '0 9 * * *' },
        enabled: true,
      });
      setCreated(true);
      pushToast(bi('已创建例行任务', 'Routine created', lang), 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('创建失败', 'Create failed', lang), 'danger');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div
      data-testid="routine-suggestion-card"
      className="my-2 max-w-md p-3.5 rounded-[18px] bg-[var(--rok-bg-card)] border border-[var(--rok-border)] shadow-xs space-y-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-7 h-7 rounded-[9px] bg-[var(--rok-blue-accent)]/12 text-[var(--rok-blue-accent)] flex items-center justify-center shrink-0">
            <CalendarClock className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <div className="text-[14px] font-semibold text-[var(--rok-text-primary)] truncate">
              {suggestion.name}
            </div>
            {suggestion.cron && (
              <div
                className="text-[11px] text-[var(--rok-text-muted)] truncate"
                title={suggestion.cron}
                data-raw-cron={suggestion.cron}
              >
                {suggestion.triggerType === 'webhook'
                  ? bi('当 Webhook 被触发时', 'When webhook is triggered', lang)
                  : formatCronSchedule(suggestion.cron, lang)}
              </div>
            )}
          </div>
        </div>
        <button
          type="button"
          data-testid="routine-suggestion-create-btn"
          disabled={creating || created}
          onClick={() => void handleCreate()}
          className={`h-8 px-3 rounded-full text-[12px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer transition ${
            created
              ? 'bg-[var(--rok-success)]/15 text-[var(--rok-success)]'
              : 'bg-[var(--rok-accent)] text-[var(--rok-accent-text)] hover:opacity-90'
          }`}
        >
          {creating ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : created ? (
            <Check className="w-3.5 h-3.5" />
          ) : (
            <Plus className="w-3.5 h-3.5" />
          )}
          <span>
            {created
              ? bi('已创建', 'Created', lang)
              : bi('创建例行任务', 'Create Routine', lang)}
          </span>
        </button>
      </div>
      <div className="text-[12.5px] text-[var(--rok-text-secondary)] line-clamp-2">
        {suggestion.prompt}
      </div>
    </div>
  );
};
