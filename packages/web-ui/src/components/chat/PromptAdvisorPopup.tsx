import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Copy,
  Loader2,
  RefreshCw,
  Send,
  Square,
  X,
} from 'lucide-react';
import {
  hashAdvisorDraft,
  type AdvisorResultView,
  type AdvisorResultViewKind,
} from '@rokbot/protocol';
import { AdvisorIcon } from './AdvisorIcon';
import { applyShortcutTextToDraft } from './PromptAdvisorToolbar';

export interface AdvisorRequestBinding {
  agentId: string;
  buttonId?: string;
  icon?: string;
  strategyId: string;
  strategyLabel: string;
  template: AdvisorResultViewKind;
  originalDraft: string;
  originalDraftHash: string;
}

export interface PromptAdvisorPopupProps {
  currentAgentId: string;
  currentDraft: string;
  binding: AdvisorRequestBinding;
  loading: boolean;
  error: string | null;
  result: AdvisorResultView | null;
  canDirectSend?: boolean;
  onStop: () => void;
  onRetry: () => void;
  onClose: () => void;
  onApplyDraft: (nextDraft: string, mode: 'replace' | 'fill' | 'append') => void;
  onDirectSend?: (text: string, opts: { clearMainDraft: boolean }) => void;
  onCopyText: (text: string) => void;
}

function buildExplainCopyText(result: AdvisorResultView): string {
  const parts: string[] = [];
  if (result.summary.trim()) parts.push(result.summary.trim());
  for (const sec of result.sections) {
    const lines = sec.items.map((item) => `- ${item}`).join('\n');
    parts.push(lines ? `${sec.title}\n${lines}` : sec.title);
  }
  if (result.suggestedFollowUp.trim()) {
    parts.push(`建议下一句追问：${result.suggestedFollowUp.trim()}`);
  }
  return parts.join('\n\n').trim();
}

export const PromptAdvisorPopup: React.FC<PromptAdvisorPopupProps> = ({
  currentAgentId,
  currentDraft,
  binding,
  loading,
  error,
  result,
  canDirectSend = true,
  onStop,
  onRetry,
  onClose,
  onApplyDraft,
  onDirectSend,
  onCopyText,
}) => {
  const [draftOverride, setDraftOverride] = useState<{
    result: AdvisorResultView | null;
    value: string;
  }>({ result: null, value: '' });
  const editableDraft = draftOverride.result === result ? draftOverride.value : (result?.draft ?? '');
  const [diffExpanded, setDiffExpanded] = useState(false);
  const [pendingConflict, setPendingConflict] = useState<{ text: string } | null>(null);
  const [refusalNotice, setRefusalNotice] = useState<string | null>(null);
  const rewriteTextareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setDiffExpanded(false);
    setPendingConflict(null);
    setRefusalNotice(null);
  }, [result, binding.agentId, binding.strategyId, binding.originalDraftHash]);

  // Auto-grow rewrite editable textarea to content, capped at 260px with internal scroll
  useLayoutEffect(() => {
    const el = rewriteTextareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(Math.max(el.scrollHeight, 56), 260);
    el.style.height = `${nextHeight}px`;
  }, [editableDraft, loading, error, result]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown, false);
    return () => document.removeEventListener('keydown', onKeyDown, false);
  }, [onClose]);

  const isAgentMismatch = currentAgentId !== binding.agentId;
  const isDraftEmpty = currentDraft.trim().length === 0;
  const template: AdvisorResultViewKind = result?.template ?? binding.template;
  const directSendAllowed = !isAgentMismatch && canDirectSend && Boolean(onDirectSend);

  const guardAgentMatch = (): boolean => {
    if (isAgentMismatch) {
      setRefusalNotice('已切换对话 Bot，为防止误填已阻止操作，请复制或在新对话重新生成。');
      return false;
    }
    return true;
  };

  const requestReplaceDraft = (targetText: string) => {
    if (!guardAgentMatch()) return;
    if (!targetText.trim()) return;
    const currentHash = hashAdvisorDraft(currentDraft);
    if (currentHash !== binding.originalDraftHash) {
      setPendingConflict({ text: targetText });
      return;
    }
    onApplyDraft(targetText, 'replace');
  };

  const requestFillOrAppend = (targetText: string, mode: 'fill' | 'append') => {
    if (!guardAgentMatch()) return;
    if (!targetText.trim()) return;
    const next =
      mode === 'append' ? applyShortcutTextToDraft(currentDraft, targetText) : targetText;
    onApplyDraft(next, mode);
  };

  const requestDirectSend = (targetText: string, clearMainDraft: boolean) => {
    if (!guardAgentMatch()) return;
    if (!canDirectSend || !onDirectSend) return;
    const trimmed = targetText.trim();
    if (!trimmed) return;
    onDirectSend(trimmed, { clearMainDraft });
  };

  const showContextMeta =
    !loading &&
    !error &&
    result &&
    !result.noHistory &&
    result.contextTruncated &&
    (result.contextMessageCount ?? 0) > 0;

  const showExplainHeaderCopy =
    !loading && !error && result && !result.noHistory && template === 'explain';

  return (
    <div
      data-testid="advisor-popup"
      data-template={template}
      role="dialog"
      aria-label={binding.strategyLabel}
      className="rok-composer-overlay pointer-events-auto rounded-[16px] border border-[var(--rok-border)] dark:border-white/18 ring-1 ring-black/6 dark:ring-white/10 bg-[var(--rok-bg-card)] shadow-[0_18px_48px_rgba(0,0,0,0.22),0_4px_12px_rgba(0,0,0,0.08)] dark:shadow-[0_20px_54px_rgba(0,0,0,0.62),0_4px_14px_rgba(0,0,0,0.38)] flex flex-col max-h-[45vh] overflow-hidden text-[var(--rok-text-primary)]"
    >
      {/* Header */}
      <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--rok-border)]/80 bg-[var(--rok-bg-surface-2)]">
        <div className="flex items-center gap-1.5 min-w-0">
          <AdvisorIcon
            icon={binding.icon}
            buttonId={binding.buttonId}
            kind="advisor"
            className="w-3.5 h-3.5 shrink-0 text-[var(--rok-text-secondary)]"
          />
          <span className="text-[12.5px] font-semibold truncate">{binding.strategyLabel}</span>
          {showContextMeta && (
            <span
              data-testid="advisor-context-meta"
              className="text-[11px] text-[var(--rok-text-muted)] shrink-0"
            >
              基于最近 {result.contextMessageCount} 条对话
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {showExplainHeaderCopy && (
            <button
              type="button"
              data-testid="advisor-copy-btn"
              onClick={() => onCopyText(buildExplainCopyText(result))}
              className="h-6 px-2 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-paper)] text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer transition"
            >
              <Copy className="w-3 h-3" />
              <span>复制</span>
            </button>
          )}
          <button
            type="button"
            data-testid="advisor-close-btn"
            aria-label="关闭参谋弹层"
            onClick={onClose}
            className="w-6 h-6 rounded-full flex items-center justify-center text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)] hover:bg-[var(--rok-bg-card)] cursor-pointer transition"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Pinned draftHash conflict guard (always visible regardless of scroll position) */}
      {pendingConflict && (
        <div className="shrink-0 px-3 pt-2 bg-[var(--rok-bg-card)]">
          <div
            data-testid="advisor-draft-conflict"
            className="rounded-[12px] border border-amber-500/45 bg-amber-500/10 px-3 py-2 space-y-1.5"
          >
            <div className="flex items-start gap-2 text-[12px] font-medium text-amber-800 dark:text-amber-200">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>等待期间草稿已变更，是否覆盖当前草稿？</span>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                data-testid="advisor-conflict-overwrite"
                onClick={() => {
                  const text = pendingConflict.text;
                  setPendingConflict(null);
                  if (guardAgentMatch()) {
                    onApplyDraft(text, 'replace');
                  }
                }}
                className="h-6.5 px-2.5 rounded-full bg-amber-600 text-white text-[11.5px] font-medium cursor-pointer hover:bg-amber-700 transition"
              >
                覆盖
              </button>
              <button
                type="button"
                data-testid="advisor-conflict-copy"
                onClick={() => {
                  onCopyText(pendingConflict.text);
                  setPendingConflict(null);
                }}
                className="h-6.5 px-2.5 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer hover:bg-[var(--rok-bg-surface-2)] transition"
              >
                <Copy className="w-3 h-3" />
                <span>复制</span>
              </button>
              <button
                type="button"
                data-testid="advisor-conflict-cancel"
                onClick={() => setPendingConflict(null)}
                className="h-6.5 px-2.5 rounded-full border border-[var(--rok-border)] text-[11.5px] font-medium cursor-pointer hover:bg-[var(--rok-bg-surface-2)] transition"
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Scrollable Body */}
      <div
        data-testid="advisor-popup-body"
        className="flex-1 min-h-0 overflow-y-auto px-3 py-2 space-y-2 text-[12.5px] bg-[var(--rok-bg-card)]"
      >
        {/* Agent switch warning */}
        {(isAgentMismatch || refusalNotice) && (
          <div
            data-testid="advisor-agent-mismatch"
            className="flex items-start gap-2 rounded-[10px] border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[12px] text-amber-700 dark:text-amber-300"
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>
              {refusalNotice ??
                '已切换对话 Bot，为防止误操作已阻止回填与发送；你仍可复制下方内容，或在新对话重新生成。'}
            </span>
          </div>
        )}

        {/* Loading state with progress hint and Stop (AbortController) */}
        {loading && (
          <div
            data-testid="advisor-loading"
            className="flex items-center justify-between gap-3 py-1.5"
          >
            <div className="flex items-center gap-2 min-w-0 text-[var(--rok-text-secondary)]">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span className="truncate">正在结合最近上文思考… 通常需 5–12 秒</span>
            </div>
            <button
              type="button"
              data-testid="advisor-stop-btn"
              onClick={onStop}
              className="h-7 px-2.5 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)] text-[12px] font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer transition"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>停止</span>
            </button>
          </div>
        )}

        {/* Error / Timeout state with Retry (never overwrites draft) */}
        {!loading && error && (
          <div
            data-testid="advisor-error"
            className="rounded-[10px] border border-red-500/30 bg-red-500/8 px-3 py-2 space-y-1.5"
          >
            <div className="text-[12.5px] text-red-700 dark:text-red-300">{error}</div>
            <div className="text-[11.5px] text-[var(--rok-text-muted)]">
              原草稿已完整保留，未做任何改动。
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="advisor-retry-btn"
                disabled={isAgentMismatch}
                onClick={() => {
                  if (!isAgentMismatch) onRetry();
                }}
                className="h-7 px-3 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer transition hover:opacity-90 disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <RefreshCw className="w-3 h-3" />
                <span>重试</span>
              </button>
              <button
                type="button"
                data-testid="advisor-error-close-btn"
                onClick={onClose}
                className="h-7 px-3 rounded-full border border-[var(--rok-border)] text-[12px] font-medium cursor-pointer hover:bg-[var(--rok-bg-surface-2)] transition"
              >
                关闭
              </button>
            </div>
          </div>
        )}

        {/* No history state */}
        {!loading && !error && result?.noHistory && (
          <div data-testid="advisor-no-history" className="py-1.5 space-y-1">
            <div className="font-medium text-[var(--rok-text-primary)]">
              {result.summary || '暂无上文'}
            </div>
            <div className="text-[12px] text-[var(--rok-text-muted)]">
              当前会话还没有足够对话记录，可先发消息或输入草稿后再使用。
            </div>
          </div>
        )}

        {/* Template 1: rewrite */}
        {!loading && !error && result && !result.noHistory && template === 'rewrite' && (
          <div data-testid="advisor-template-rewrite" className="space-y-2">
            {result.summary && (
              <div className="text-[12px] text-[var(--rok-text-secondary)]">{result.summary}</div>
            )}
            <textarea
              ref={rewriteTextareaRef}
              data-testid="advisor-rewrite-textarea"
              value={editableDraft}
              onChange={(e) => setDraftOverride({ result, value: e.target.value })}
              rows={1}
              className="w-full max-h-[260px] overflow-y-auto rounded-[10px] border border-[var(--rok-border)] bg-[var(--rok-bg-paper)] px-2.5 py-2 text-[12.5px] leading-relaxed text-[var(--rok-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--rok-border)] resize-none"
            />

            {/* Collapsible original draft & changes */}
            {(binding.originalDraft.trim() || result.changes.length > 0) && (
              <div className="rounded-[10px] bg-[var(--rok-bg-surface-2)]/55">
                <button
                  type="button"
                  data-testid="advisor-rewrite-diff-toggle"
                  aria-expanded={diffExpanded}
                  onClick={() => setDiffExpanded((v) => !v)}
                  className="w-full px-2.5 py-1.5 text-left text-[12px] font-medium text-[var(--rok-text-secondary)] flex items-center gap-1.5 cursor-pointer hover:text-[var(--rok-text-primary)]"
                >
                  {diffExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                  <span>查看原稿与改动说明</span>
                </button>
                {diffExpanded && (
                  <div
                    data-testid="advisor-rewrite-diff-body"
                    className="px-2.5 pb-2 pt-1 space-y-1.5 border-t border-[var(--rok-border-subtle)] text-[11.5px]"
                  >
                    {result.changes.length > 0 && (
                      <div>
                        <div className="font-semibold text-[var(--rok-text-secondary)] mb-0.5">
                          改动说明
                        </div>
                        <ul className="list-disc pl-4 space-y-0.5 text-[var(--rok-text-primary)]">
                          {result.changes.map((c, idx) => (
                            <li key={idx}>{c}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {binding.originalDraft.trim() && (
                      <div>
                        <div className="font-semibold text-[var(--rok-text-secondary)] mb-0.5">
                          原稿
                        </div>
                        <pre className="whitespace-pre-wrap break-words font-sans text-[11.5px] text-[var(--rok-text-muted)] bg-[var(--rok-bg-card)] rounded-[8px] px-2 py-1.5 border border-[var(--rok-border-subtle)]">
                          {binding.originalDraft}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Template 2: options (compact layout so both option cards fit at 1440x900) */}
        {!loading && !error && result && !result.noHistory && template === 'options' && (
          <div data-testid="advisor-template-options" className="space-y-1.5">
            {result.summary && (
              <div
                data-testid="advisor-options-diagnosis"
                className="text-[12.5px] font-medium leading-snug text-[var(--rok-text-primary)]"
              >
                {result.summary}
              </div>
            )}

            {result.terms.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {result.terms.map((t, idx) => (
                  <div
                    key={`${t.term}-${idx}`}
                    data-testid="advisor-term-chip"
                    className="rounded-[8px] bg-[var(--rok-bg-surface-2)]/75 px-2 py-0.5 text-[11.5px] leading-snug"
                  >
                    <span className="font-semibold text-[var(--rok-text-primary)]">{t.term}</span>
                    {t.explanation && (
                      <span className="text-[var(--rok-text-secondary)]">：{t.explanation}</span>
                    )}
                  </div>
                ))}
              </div>
            )}

            {result.options.length > 0 && (
              <div className="space-y-1.5">
                {result.options.map((opt, idx) => (
                  <div
                    key={opt.id || idx}
                    data-testid={`advisor-option-card-${opt.id}`}
                    className="rounded-[10px] border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-paper)] px-2.5 py-1.5 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-semibold text-[var(--rok-text-primary)]">
                        {opt.label}
                      </span>
                    </div>
                    <div className="text-[12px] leading-snug whitespace-pre-wrap text-[var(--rok-text-primary)]">
                      {opt.prompt}
                    </div>
                    {opt.rationale && (
                      <div className="text-[11px] leading-snug text-[var(--rok-text-muted)]">
                        {opt.rationale}
                      </div>
                    )}
                    <div className="flex items-center justify-end gap-1.5 pt-0.5 flex-wrap">
                      <button
                        type="button"
                        data-testid={`advisor-option-copy-${opt.id}`}
                        onClick={() => onCopyText(opt.prompt)}
                        className="h-6.5 px-2 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition"
                      >
                        <Copy className="w-3 h-3" />
                        <span>复制</span>
                      </button>
                      {isDraftEmpty ? (
                        <button
                          type="button"
                          data-testid={`advisor-option-fill-${opt.id}`}
                          disabled={isAgentMismatch}
                          onClick={() => requestFillOrAppend(opt.prompt, 'fill')}
                          className="h-6.5 px-2.5 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)] text-[11px] font-medium cursor-pointer transition disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          填入草稿
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            data-testid={`advisor-option-append-${opt.id}`}
                            disabled={isAgentMismatch}
                            onClick={() => requestFillOrAppend(opt.prompt, 'append')}
                            className="h-6.5 px-2.5 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)] text-[11px] font-medium cursor-pointer transition disabled:opacity-45 disabled:cursor-not-allowed"
                          >
                            追加填入
                          </button>
                          <button
                            type="button"
                            data-testid={`advisor-option-replace-${opt.id}`}
                            disabled={isAgentMismatch}
                            onClick={() => requestReplaceDraft(opt.prompt)}
                            className="h-6.5 px-2.5 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)] text-[11px] font-medium cursor-pointer transition disabled:opacity-45 disabled:cursor-not-allowed"
                          >
                            替换草稿
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        data-testid={`advisor-option-send-${opt.id}`}
                        disabled={!directSendAllowed || !opt.prompt.trim()}
                        onClick={() => requestDirectSend(opt.prompt, false)}
                        className="h-6.5 px-2.5 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition hover:opacity-90 disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        <Send className="w-2.5 h-2.5" />
                        <span>直接发送</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Template 3: explain (compact sections, header copy, follow-up fill + direct send only) */}
        {!loading && !error && result && !result.noHistory && template === 'explain' && (
          <div data-testid="advisor-template-explain" className="space-y-2">
            {result.summary && (
              <div
                data-testid="advisor-explain-summary"
                className="text-[12.5px] font-medium leading-snug whitespace-pre-wrap text-[var(--rok-text-primary)]"
              >
                {result.summary}
              </div>
            )}

            {result.sections.length > 0 && (
              <div className="divide-y divide-[var(--rok-border-subtle)] rounded-[10px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)]">
                {result.sections.map((sec, idx) => (
                  <div
                    key={`${sec.title}-${idx}`}
                    data-testid="advisor-explain-section"
                    className="px-2.5 py-1.5 space-y-0.5"
                  >
                    <div className="text-[11.5px] font-semibold text-[var(--rok-text-secondary)]">
                      {sec.title}
                    </div>
                    {sec.items.length > 0 && (
                      <ul className="list-disc pl-4 space-y-0.5 text-[12px] leading-snug text-[var(--rok-text-primary)]">
                        {sec.items.map((item, i) => (
                          <li key={i}>{item}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            )}

            {result.suggestedFollowUp.trim().length > 0 && (
              <div
                data-testid="advisor-explain-followup"
                className="rounded-[10px] border border-[var(--rok-border)] bg-[var(--rok-bg-surface-2)]/70 px-2.5 py-1.5 flex items-center justify-between gap-2 flex-wrap"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-semibold text-[var(--rok-text-secondary)]">
                    建议下一句追问
                  </div>
                  <div className="text-[12px] text-[var(--rok-text-primary)] mt-0.5">
                    {result.suggestedFollowUp.trim()}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    data-testid="advisor-followup-fill-btn"
                    disabled={isAgentMismatch}
                    onClick={() =>
                      requestFillOrAppend(
                        result.suggestedFollowUp.trim(),
                        isDraftEmpty ? 'fill' : 'append',
                      )
                    }
                    className="h-6.5 px-2.5 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-paper)] text-[11px] font-medium cursor-pointer transition disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    填入草稿
                  </button>
                  <button
                    type="button"
                    data-testid="advisor-followup-send-btn"
                    disabled={!directSendAllowed || !result.suggestedFollowUp.trim()}
                    onClick={() => requestDirectSend(result.suggestedFollowUp.trim(), false)}
                    className="h-6.5 px-2.5 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition hover:opacity-90 disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    <Send className="w-2.5 h-2.5" />
                    <span>直接发送</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Sticky footer for rewrite primary actions */}
      {!loading && !error && result && !result.noHistory && template === 'rewrite' && (
        <div className="shrink-0 flex items-center justify-end gap-1.5 px-3 py-1.5 border-t border-[var(--rok-border-subtle)] bg-[var(--rok-bg-surface-2)]/50">
          <button
            type="button"
            data-testid="advisor-copy-btn"
            onClick={() => onCopyText(editableDraft)}
            className="h-7 px-2.5 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)] text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer transition"
          >
            <Copy className="w-3 h-3" />
            <span>复制</span>
          </button>
          <button
            type="button"
            data-testid="advisor-replace-draft-btn"
            disabled={!editableDraft.trim() || isAgentMismatch}
            onClick={() => requestReplaceDraft(editableDraft)}
            className="h-7 px-3 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)] text-[12px] font-medium cursor-pointer transition disabled:opacity-45 disabled:cursor-not-allowed"
          >
            替换草稿
          </button>
          <button
            type="button"
            data-testid="advisor-direct-send-btn"
            disabled={!directSendAllowed || !editableDraft.trim()}
            onClick={() => requestDirectSend(editableDraft, true)}
            className="h-7 px-3 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer transition hover:opacity-90 disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Send className="w-3 h-3" />
            <span>直接发送</span>
          </button>
        </div>
      )}
    </div>
  );
};
