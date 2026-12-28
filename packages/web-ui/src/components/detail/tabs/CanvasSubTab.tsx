import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Eye, Globe, Lock, Trash2 } from 'lucide-react';
import { type CanvasMetadata } from '@rokbot/protocol';
import { copyTextToClipboard } from '@/lib/clipboard';
import { bi } from '@/lib/i18n';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';
import { api } from '@/transport';
import { CanvasViewerModal } from '@/components/canvas/CanvasViewerModal';

export const CanvasSubTab: React.FC<{ agentId: string }> = ({ agentId }) => {
  const lang = useSessionStore((s) => s.lang);
  const activeAccount = useSessionStore((s) => s.activeAccount);
  const pushToast = useUiStore((s) => s.pushToast);
  const taskProgressRevision = useUiStore((s) => s.taskProgressRevision);
  const [canvases, setCanvases] = useState<CanvasMetadata[]>([]);
  const [viewerCanvas, setViewerCanvas] = useState<CanvasMetadata | null>(null);
  const [copiedCanvasId, setCopiedCanvasId] = useState<string | null>(null);

  const load = useCallback(() => {
    void api
      .listCanvases(agentId)
      .then((r) => {
        setCanvases(r.canvases ?? []);
      })
      .catch(() => setCanvases([]));
  }, [agentId]);

  useEffect(() => {
    load();
  }, [load, taskProgressRevision]);

  const resolvePublicCanvasUrl = (publicUrl: string): string => {
    if (/^https?:\/\//i.test(publicUrl)) return publicUrl;
    const base =
      activeAccount?.gatewayUrl?.replace(/\/+$/, '') ||
      (typeof window !== 'undefined' && window.location.protocol.startsWith('http')
        ? window.location.origin
        : '');
    return base ? `${base}${publicUrl.startsWith('/') ? publicUrl : `/${publicUrl}`}` : publicUrl;
  };

  const handleCopyPublicUrl = async (c: CanvasMetadata) => {
    if (!c.publicUrl) return;
    const fullUrl = resolvePublicCanvasUrl(c.publicUrl);
    try {
      await copyTextToClipboard(fullUrl);
      setCopiedCanvasId(c.id);
      setTimeout(() => setCopiedCanvasId((cur) => (cur === c.id ? null : cur)), 1500);
      pushToast(bi('已复制公开链接', 'Public URL copied', lang), 'success');
    } catch {
      pushToast(bi('复制失败', 'Copy failed', lang), 'danger');
    }
  };

  return (
    <div data-testid="detail-canvas-tab" className="space-y-2.5 pt-3 border-t border-[var(--rok-border-subtle)]">
      <div className="px-0.5 flex items-center justify-between text-[12px] font-medium text-[var(--rok-text-muted)]">
        <span>{bi('交互式画布', 'Interactive Canvases', lang)}</span>
        <span className="tabular-nums">{canvases.length}</span>
      </div>
      {canvases.length === 0 ? (
        <div className="py-5 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] text-center text-[12.5px] text-[var(--rok-text-muted)]">
          {bi('暂无交互式画布', 'No canvases yet', lang)}
        </div>
      ) : (
        <div className="rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] divide-y divide-[var(--rok-border-subtle)] overflow-hidden">
          {canvases.map((c) => (
            <div
              key={c.id}
              className="px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-[var(--rok-bg-surface-2)]/40 transition"
            >
              <button
                type="button"
                onClick={() => setViewerCanvas(c)}
                className="flex-1 text-left min-w-0 cursor-pointer"
              >
                <div className="text-[13.5px] font-medium text-[var(--rok-text-primary)] truncate">
                  {c.title || c.id}
                </div>
                <div className="text-[11px] text-[var(--rok-text-muted)] inline-flex items-center gap-1 mt-0.5">
                  {c.visibility === 'public' ? <Globe className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                  <span>{c.visibility === 'public' ? bi('公开链接', 'Public', lang) : bi('仅自己可见', 'Private', lang)}</span>
                </div>
              </button>
              <div className="flex items-center gap-1 shrink-0">
                {c.visibility === 'public' && c.publicUrl && (
                  <button
                    type="button"
                    data-testid="canvas-copy-public-url"
                    onClick={() => void handleCopyPublicUrl(c)}
                    className="w-7 h-7 rounded-full hover:bg-[var(--rok-bg-surface-2)] flex items-center justify-center cursor-pointer"
                    title={bi('复制公开链接', 'Copy Public Link', lang)}
                    aria-label={bi('复制公开链接', 'Copy Public Link', lang)}
                  >
                    {copiedCanvasId === c.id ? (
                      <Check className="w-3.5 h-3.5 text-[var(--rok-success)]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setViewerCanvas(c)}
                  className="w-7 h-7 rounded-full hover:bg-[var(--rok-bg-surface-2)] flex items-center justify-center cursor-pointer"
                  title={bi('打开画布', 'Open Canvas', lang)}
                  aria-label={bi('打开画布', 'Open Canvas', lang)}
                >
                  <Eye className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void api.deleteCanvas(c.id).then(load)}
                  className="w-7 h-7 rounded-full hover:bg-[var(--rok-danger)]/10 text-[var(--rok-danger)] flex items-center justify-center cursor-pointer"
                  title={bi('删除画布', 'Delete Canvas', lang)}
                  aria-label={bi('删除画布', 'Delete Canvas', lang)}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {viewerCanvas && (
        <CanvasViewerModal
          open
          canvasId={viewerCanvas.id}
          initialTitle={viewerCanvas.title}
          initialUrl={viewerCanvas.appUrl}
          onClose={() => setViewerCanvas(null)}
          onUpdated={load}
        />
      )}
    </div>
  );
};
