import React, { useCallback, useEffect, useState } from 'react';
import { StructuredMemoryList } from '@/components/common/StructuredMemoryList';
import type { BotMemoryEntry } from '@/transport/api-client';
import { Brain, Loader2, RefreshCw, Sparkles, Zap } from 'lucide-react';
import { bi } from '@/lib/i18n';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';
import { api, type ContextOverviewItem } from '@/transport';
import { MarkdownDocumentEditor } from '@/components/common/MarkdownDocumentEditor';

export const ContextSubTab: React.FC<{ agentId: string }> = ({ agentId }) => {
  const lang = useSessionStore((s) => s.lang);
  const pushToast = useUiStore((s) => s.pushToast);
  const [ctx, setCtx] = useState<ContextOverviewItem | null>(null);
  const [compacting, setCompacting] = useState(false);
  const [slimming, setSlimming] = useState(false);

  const [memoryContent, setMemoryContent] = useState('');
  const [savedMemoryContent, setSavedMemoryContent] = useState('');
  const [memoryEntries, setMemoryEntries] = useState<BotMemoryEntry[]>([]);
  const [memoryReadOnly, setMemoryReadOnly] = useState(false);
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [memorySaving, setMemorySaving] = useState(false);
  const [memoryExtracting, setMemoryExtracting] = useState(false);
  const [memoryDreaming, setMemoryDreaming] = useState(false);
  const [memoryLearnEnabled, setMemoryLearnEnabled] = useState(false);
  const [memorySharedAccess, setMemorySharedAccess] = useState<'read_write' | 'read_only' | 'disabled'>('read_write');
  const [memoryExternalEnabled, setMemoryExternalEnabled] = useState(true);
  const [memoryExternalLabel, setMemoryExternalLabel] = useState('');
  const [memoryBudget, setMemoryBudget] = useState<{ usedChars: number; budgetChars: number; usagePct: number } | null>(null);
  const [memoryError, setMemoryError] = useState<string | null>(null);

  const load = useCallback(() => {
    void api.getContextDetail(agentId, true).then(setCtx).catch(() => setCtx(null));
  }, [agentId]);

  const loadMemory = useCallback(() => {
    setMemoryLoading(true);
    setMemoryError(null);
    void api
      .getAgentMemory(agentId)
      .then((res) => {
        setMemoryContent(res.content ?? '');
        setSavedMemoryContent(res.content ?? '');
        setMemoryEntries((res.entries ?? []) as BotMemoryEntry[]);
        setMemoryReadOnly(Boolean((res as { readOnly?: boolean }).readOnly));
        if (typeof res.learnEnabled === 'boolean') setMemoryLearnEnabled(res.learnEnabled);
        if (res.policy) {
          setMemoryLearnEnabled(Boolean(res.policy.learnEnabled));
          setMemorySharedAccess(res.policy.sharedMemoryAccess);
          setMemoryExternalEnabled(res.policy.externalProviderEnabled !== false);
        }
        setMemoryExternalLabel(res.externalProviderLabel || res.externalProviderKind || '');
        if (typeof res.budgetChars === 'number' && typeof res.usedChars === 'number') {
          setMemoryBudget({
            usedChars: res.usedChars,
            budgetChars: res.budgetChars,
            usagePct: typeof res.usagePct === 'number' ? res.usagePct : Math.round((res.usedChars / Math.max(1, res.budgetChars)) * 100),
          });
        } else {
          setMemoryBudget(null);
        }
      })
      .catch((err) => {
        setMemoryError(err instanceof Error ? err.message : bi('读取记忆失败', 'Failed to load memory', lang));
      })
      .finally(() => setMemoryLoading(false));
  }, [agentId, lang]);

  const handleToggleLearn = async () => {
    const next = !memoryLearnEnabled;
    setMemoryLearnEnabled(next);
    try {
      await api.setAgentMemoryLearnEnabled(agentId, next);
      pushToast(
        next
          ? bi('已开启此 Bot 自动记忆提炼', 'Auto-extraction enabled for this Bot', lang)
          : bi('已关闭此 Bot 自动记忆提炼', 'Auto-extraction paused for this Bot', lang),
        'success',
      );
    } catch (err) {
      setMemoryLearnEnabled(!next);
      pushToast(err instanceof Error ? err.message : 'Update failed', 'danger');
    }
  };

  const handleChangeSharedAccess = async (next: 'read_write' | 'read_only' | 'disabled') => {
    const prev = memorySharedAccess;
    setMemorySharedAccess(next);
    try {
      await api.updateAgentMemoryPolicy(agentId, { sharedMemoryAccess: next });
      pushToast(bi('已更新共享记忆权限', 'Shared memory access updated', lang), 'success');
    } catch (err) {
      setMemorySharedAccess(prev);
      pushToast(err instanceof Error ? err.message : 'Update failed', 'danger');
    }
  };

  const handleToggleExternal = async () => {
    const next = !memoryExternalEnabled;
    setMemoryExternalEnabled(next);
    try {
      await api.updateAgentMemoryPolicy(agentId, { externalProviderEnabled: next });
      pushToast(
        next
          ? bi('已为此 Bot 启用外部记忆插件', 'External memory provider enabled for this Bot', lang)
          : bi('已为此 Bot 停用外部记忆插件', 'External memory provider disabled for this Bot', lang),
        'success',
      );
    } catch (err) {
      setMemoryExternalEnabled(!next);
      pushToast(err instanceof Error ? err.message : 'Update failed', 'danger');
    }
  };

  const handleExtractNow = async () => {
    setMemoryExtracting(true);
    try {
      const res = await api.extractAgentMemoryNow(agentId);
      loadMemory();
      pushToast(
        bi(
          `提炼完成：新增 ${res.added}，替代 ${res.superseded}，强化 ${res.reinforced}`,
          `Extracted: +${res.added}, superseded ${res.superseded}, reinforced ${res.reinforced}`,
          lang,
        ),
        'success',
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Extract failed', 'danger');
    } finally {
      setMemoryExtracting(false);
    }
  };

  const handleDreamNow = async () => {
    setMemoryDreaming(true);
    try {
      const res = await api.runMemoryDream(agentId);
      loadMemory();
      pushToast(
        bi(
          `整理完成：替代 ${res.superseded}，归档 ${res.archived}`,
          `Auto Dream: superseded ${res.superseded}, archived ${res.archived}`,
          lang,
        ),
        'success',
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Dream failed', 'danger');
    } finally {
      setMemoryDreaming(false);
    }
  };

  useEffect(() => {
    load();
    loadMemory();
  }, [load, loadMemory]);

  useEffect(() => {
    const onMemUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ agentId?: string; scope?: string }>).detail;
      if (!detail || !detail.agentId || detail.agentId === agentId) {
        loadMemory();
      }
    };
    window.addEventListener('rokbot:memory-updated', onMemUpdated);
    return () => window.removeEventListener('rokbot:memory-updated', onMemUpdated);
  }, [agentId, loadMemory]);

  const handleSaveMemory = async () => {
    setMemorySaving(true);
    setMemoryError(null);
    try {
      const res = await api.updateAgentMemory(agentId, { content: memoryContent });
      const next = res.content ?? memoryContent;
      setMemoryContent(next);
      setSavedMemoryContent(next);
      pushToast(bi('Bot 记忆已保存', 'Bot memory saved', lang), 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : bi('保存记忆失败', 'Failed to save memory', lang);
      setMemoryError(msg);
      pushToast(msg, 'danger');
    } finally {
      setMemorySaving(false);
    }
  };

  const handleCompact = async () => {
    setCompacting(true);
    try {
      await api.compactContext(agentId, true);
      pushToast(bi('上下文已压缩', 'Context compacted', lang), 'success');
      load();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Compact failed', 'danger');
    } finally {
      setCompacting(false);
    }
  };

  const handleSlim = async () => {
    setSlimming(true);
    try {
      const res = await api.slimContext(agentId);
      pushToast(
        res?.slimmed
          ? bi('旧工具上下文已瘦身归档', 'Tool history slimmed & archived', lang)
          : bi('当前上下文已足够精简', 'Context is already slim', lang),
        'success',
      );
      load();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Slim failed', 'danger');
    } finally {
      setSlimming(false);
    }
  };

  const used = ctx?.usedTokens ?? 0;
  const total = Math.max(1, ctx?.contextWindowTokens ?? 128000);
  const pct = Math.min(100, Math.round((used / total) * 100));
  const memoryDirty = memoryContent !== savedMemoryContent;

  return (
    <div data-testid="detail-context-tab" className="space-y-4">
      {/* Bot Memory Viewer / Editor */}
      <div
        data-testid="bot-memory-panel"
        className="p-3.5 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] space-y-2.5"
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 text-[13.5px] font-semibold">
            <Brain className="w-4 h-4 text-[var(--rok-text-primary)]" />
            <span>{bi('Bot 持久记忆', 'Bot Memory', lang)}</span>
            {memoryDirty && (
              <span className="text-[10.5px] px-1.5 py-0.5 rounded-full bg-[var(--rok-warning)]/15 text-[var(--rok-warning)] font-medium">
                {bi('未保存', 'Unsaved', lang)}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {!memoryReadOnly && (
              <>
                <button
                  type="button"
                  data-testid="bot-memory-learn-toggle"
                  onClick={() => void handleToggleLearn()}
                  className={`h-7 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                    memoryLearnEnabled
                      ? 'bg-[var(--rok-accent)]/12 text-[var(--rok-text-primary)]'
                      : 'bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-muted)]'
                  }`}
                >
                  <Zap className="w-3 h-3" />
                  <span>{memoryLearnEnabled ? bi('自动学习: 开', 'Auto-learn: On', lang) : bi('自动学习: 关', 'Auto-learn: Off', lang)}</span>
                </button>
                <button
                  type="button"
                  data-testid="bot-memory-extract-btn"
                  disabled={memoryExtracting}
                  onClick={() => void handleExtractNow()}
                  className="h-7 px-2.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  {memoryExtracting ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                  <span>{bi('立即提炼', 'Extract', lang)}</span>
                </button>
                <button
                  type="button"
                  data-testid="bot-memory-dream-btn"
                  disabled={memoryDreaming}
                  onClick={() => void handleDreamNow()}
                  className="h-7 px-2.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  {memoryDreaming ? <Loader2 className="w-3 h-3 animate-spin" /> : <Brain className="w-3 h-3" />}
                  <span>{bi('整理', 'Dream', lang)}</span>
                </button>
              </>
            )}
            <button
              type="button"
              data-testid="bot-memory-reload-btn"
              disabled={memoryLoading}
              onClick={loadMemory}
              className="h-7 px-2.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${memoryLoading ? 'animate-spin' : ''}`} />
              <span>{bi('刷新', 'Reload', lang)}</span>
            </button>
          </div>
        </div>

        {memoryError && (
          <div className="px-2.5 py-1.5 rounded-lg bg-[var(--rok-danger)]/10 text-[11.5px] text-[var(--rok-danger)]">
            {memoryError}
          </div>
        )}

        {!memoryReadOnly && (
          <div className="flex items-center justify-between gap-2 flex-wrap px-2.5 py-2 rounded-[10px] bg-[var(--rok-bg-surface-2)]/60 text-[11px]">
            <div className="flex items-center gap-2 flex-wrap">
              <label className="inline-flex items-center gap-1.5 text-[var(--rok-text-secondary)]">
                <span>{bi('全局记忆权限', 'Shared memory', lang)}</span>
                <select
                  data-testid="bot-memory-shared-access"
                  value={memorySharedAccess}
                  onChange={(e) => void handleChangeSharedAccess(e.target.value as 'read_write' | 'read_only' | 'disabled')}
                  className="h-6 px-1.5 rounded-md bg-[var(--rok-bg-card)] border border-[var(--rok-border)] text-[11px] text-[var(--rok-text-primary)]"
                >
                  <option value="read_write">{bi('读写', 'Read & Write', lang)}</option>
                  <option value="read_only">{bi('只读', 'Read-only', lang)}</option>
                  <option value="disabled">{bi('不注入', 'Disabled', lang)}</option>
                </select>
              </label>
              {memoryExternalLabel && memoryExternalLabel !== 'none' && (
                <button
                  type="button"
                  data-testid="bot-memory-ext-toggle"
                  onClick={() => void handleToggleExternal()}
                  className={`h-6 px-2 rounded-full text-[10.5px] font-medium cursor-pointer ${
                    memoryExternalEnabled
                      ? 'bg-[var(--rok-accent)]/12 text-[var(--rok-text-primary)]'
                      : 'bg-[var(--rok-bg-card)] text-[var(--rok-text-muted)]'
                  }`}
                >
                  {memoryExternalLabel}: {memoryExternalEnabled ? bi('开', 'On', lang) : bi('关', 'Off', lang)}
                </button>
              )}
            </div>
            {memoryBudget && (
              <div data-testid="bot-memory-budget" className="flex items-center gap-1.5 font-mono text-[10.5px] text-[var(--rok-text-muted)]">
                <div className="w-16 h-1.5 rounded-full bg-[var(--rok-bg-card)] overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      memoryBudget.usagePct >= 85 ? 'bg-[var(--rok-warning)]' : 'bg-[var(--rok-accent)]'
                    }`}
                    style={{ width: `${Math.min(100, memoryBudget.usagePct)}%` }}
                  />
                </div>
                <span className={memoryBudget.usagePct >= 85 ? 'text-[var(--rok-warning)]' : ''}>
                  {memoryBudget.usedChars}/{memoryBudget.budgetChars}
                </span>
              </div>
            )}
          </div>
        )}

        <MarkdownDocumentEditor
          value={memoryContent}
          onChange={setMemoryContent}
          savedValue={savedMemoryContent}
          readOnly={memoryReadOnly}
          readOnlyNotice={
            memoryReadOnly
              ? bi(
                  '当前从旧版 Host 系统上下文提取记忆（只读）。升级 Host 后支持直接编辑保存。',
                  'Showing memory extracted from legacy Host context (read-only). Upgrade Host to edit.',
                  lang,
                )
              : undefined
          }
          loading={memoryLoading}
          saving={memorySaving}
          rows={7}
          textareaTestId="bot-memory-textarea"
          saveBtnTestId="bot-memory-save-btn"
          saveLabel={bi('保存记忆', 'Save Memory', lang)}
          onSave={() => void handleSaveMemory()}
          placeholder={
            memoryLoading
              ? bi('读取记忆中…', 'Loading memory…', lang)
              : memoryReadOnly
                ? bi(
                    '当前连接的旧版 Host 未开放独立记忆接口，且近期上下文中未检测到记忆段落；升级 Host 后可直接读写 Bot 持久记忆。',
                    'Connected legacy Host does not expose the memory API yet and no memory block was found in the active context snapshot. Upgrade Host to view and edit persistent memory.',
                    lang,
                  )
                : bi('暂无记忆内容，可使用 Markdown 编辑并保存…', 'No memory recorded yet. Edit in Markdown and save…', lang)
          }
        />

        {!memoryReadOnly && (
          <StructuredMemoryList
            scope="agent"
            agentId={agentId}
            entries={memoryEntries}
            onRefresh={loadMemory}
            testIdPrefix="bot-memory"
          />
        )}
      </div>

      <div className="p-3.5 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[13px] font-semibold text-[var(--rok-text-primary)]">
            {bi('上下文窗口明细', 'Context Window Inspector', lang)}
          </div>
          <div className="text-[11.5px] font-mono text-[var(--rok-text-muted)] mt-0.5 tabular-nums flex items-center gap-2 flex-wrap">
            <span>{used.toLocaleString()} / {total.toLocaleString()} ({pct}%)</span>
            {(ctx?.workers?.length ?? 0) > 0 && (
              <span
                data-testid="detail-worker-count-pill"
                className="px-1.5 py-0.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[10.5px] font-sans text-[var(--rok-text-secondary)]"
              >
                {bi(`活跃/历史子线程: ${ctx!.workers!.length}`, `Workers: ${ctx!.workers!.length}`, lang)}
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {ctx?.legacyToolBloat?.recommendSlim && (
            <button
              type="button"
              data-testid="detail-slim-btn"
              disabled={slimming}
              onClick={() => void handleSlim()}
              className="h-7 px-3 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-surface-2)] hover:bg-[var(--rok-ripple)] text-[11.5px] font-semibold cursor-pointer shrink-0 disabled:opacity-50"
            >
              {slimming ? bi('瘦身中…', 'Slimming…', lang) : bi('瘦身旧工具', 'Slim tools', lang)}
            </button>
          )}
          <button
            type="button"
            data-testid="detail-compact-btn"
            disabled={compacting}
            onClick={() => void handleCompact()}
            className="h-7 px-3 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-surface-2)] hover:bg-[var(--rok-ripple)] text-[11.5px] font-semibold cursor-pointer shrink-0 disabled:opacity-50"
          >
            {compacting ? bi('压缩中…', 'Compacting…', lang) : bi('压缩上下文', 'Compact', lang)}
          </button>
        </div>
      </div>
    </div>
  );
};
