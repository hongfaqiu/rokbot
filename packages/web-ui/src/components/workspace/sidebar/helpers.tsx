import React, { useEffect, useRef, useState } from 'react';
import { AudioLines, Film, Image as ImageIcon, Paperclip, Phone } from 'lucide-react';
import type { AgentSummary } from '@rokbot/protocol';
import { bi, parseRichPreviewDisplaySegments, parseSidebarRichPreview, type PreviewMediaBadge } from '@/lib/i18n';
import { humanizeProgressText } from '@/components/chat/BotActivityRow';
import { type RosterGroupKey } from '@/stores/roster-store';

export const MAX_SECTION_TITLE_LEN = 32;

export const SidebarCollapsible: React.FC<{ open: boolean; children: React.ReactNode }> = ({ open, children }) => {
  const [mounted, setMounted] = useState(open);
  const [animOpen, setAnimOpen] = useState(open);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (open) {
      setMounted(true);
      const rId = requestAnimationFrame(() => {
        requestAnimationFrame(() => setAnimOpen(true));
      });
      return () => cancelAnimationFrame(rId);
    }
    setAnimOpen(false);
    timerRef.current = setTimeout(() => {
      setMounted(false);
      timerRef.current = null;
    }, 340);
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [open]);

  if (!open && !mounted) return null;

  return (
    <div className="rok-accordion" data-open={open && animOpen ? 'true' : 'false'}>
      <div className="rok-accordion-inner">{children}</div>
    </div>
  );
};

export const GROUP_TITLES: Record<RosterGroupKey, { zh: string; en: string }> = {
  pending: { zh: '待处理', en: 'Needs attention' },
  running: { zh: '进行中', en: 'In progress' },
  unread: { zh: '未读', en: 'Unread' },
  read: { zh: '已读', en: 'Read' },
};

export const TypingDots: React.FC<{ testId?: string }> = ({ testId }) => (
  <span
    data-testid={testId}
    aria-hidden="true"
    className="inline-flex items-center gap-[2.5px] shrink-0 text-[var(--rok-text-muted)]"
  >
    <span className="w-1 h-1 rounded-full bg-current rok-typing-dot-1" />
    <span className="w-1 h-1 rounded-full bg-current rok-typing-dot-2" />
    <span className="w-1 h-1 rounded-full bg-current rok-typing-dot-3" />
  </span>
);

export const RichPreviewText: React.FC<{ text: string }> = ({ text }) => {
  const segments = React.useMemo(() => parseRichPreviewDisplaySegments(text), [text]);
  if (segments.length === 0) return <>{text}</>;
  return (
    <>
      {segments.map((seg, idx) => {
        if (seg.kind === 'bold') {
          return (
            <strong key={idx} className="font-semibold text-[var(--rok-text-primary)]">
              {seg.text}
            </strong>
          );
        }
        if (seg.kind === 'italic') {
          return (
            <em key={idx} className="italic">
              {seg.text}
            </em>
          );
        }
        if (seg.kind === 'code') {
          return (
            <code
              key={idx}
              className="px-1 py-[0.5px] rounded bg-[var(--rok-bg-surface-2)] font-mono text-[11px] text-[var(--rok-text-primary)]"
            >
              {seg.text}
            </code>
          );
        }
        if (seg.kind === 'strike') {
          return (
            <s key={idx} className="line-through opacity-75">
              {seg.text}
            </s>
          );
        }
        if (seg.kind === 'tag') {
          return (
            <span
              key={idx}
              data-testid="sidebar-preview-tone-tag"
              className="inline-block px-1 py-0 mx-0.5 rounded-[4px] bg-[#1c1c1c09] dark:bg-white/[0.08] text-[10.5px] italic text-[var(--rok-text-secondary)]"
            >
              {seg.text}
            </span>
          );
        }
        return <React.Fragment key={idx}>{seg.text}</React.Fragment>;
      })}
    </>
  );
};

export const PreviewMediaPill: React.FC<{
  badge: PreviewMediaBadge;
  lang: import('@/lib/i18n').Lang;
}> = ({ badge, lang }) => {
  const label =
    badge.kind === 'voice'
      ? bi('语音', 'Voice', lang)
      : badge.kind === 'voice-call'
        ? bi('通话', 'Call', lang)
        : badge.kind === 'image'
          ? bi('图片', 'Photo', lang)
          : badge.kind === 'video'
            ? bi('视频', 'Video', lang)
            : bi('文件', 'File', lang);
  const Icon =
    badge.kind === 'voice'
      ? AudioLines
      : badge.kind === 'voice-call'
        ? Phone
        : badge.kind === 'image'
          ? ImageIcon
          : badge.kind === 'video'
            ? Film
            : Paperclip;
  return (
    <span
      data-testid="sidebar-preview-media-badge"
      data-media-kind={badge.kind}
      className="inline-flex items-center gap-[3px] px-[5px] h-[16px] rounded-[5px] bg-[#1c1c1c0c] dark:bg-white/[0.10] text-[10.5px] font-medium text-[var(--rok-text-primary)] shrink-0"
    >
      <Icon className="w-[10.5px] h-[10.5px] shrink-0 opacity-80" />
      <span>{badge.count && badge.count > 1 ? `${label} ×${badge.count}` : label}</span>
    </span>
  );
};

export const TASK_COUNTER_SUMMARY_RE =
  /^\d+\s*\/\s*\d+\s+tasks?\s+done(?:\s*\(\d+\s+for\s+review\))?$/i;
const GENERIC_PROGRESS_SUMMARY_RE =
  /^(?:working|idle|waiting|running|blocked|\d+\s+background\s+workers?\s+running)$/i;

export function formatRunningSidebarProgress(
  agent: Pick<AgentSummary, 'activeProgress' | 'isComposingMessage' | 'lastMessagePreview'>,
  lang: import('@/lib/i18n').Lang,
): string {
  const progress = agent.activeProgress as
    | {
        currentStep?: string;
        summary?: string;
        title?: string;
        runningWorkers?: number;
        runningJobs?: number;
        workersPreview?: Array<{ title?: string; activity?: string }>;
      }
    | null
    | undefined;
  const bgWorkers =
    typeof progress?.runningWorkers === 'number' && Number.isFinite(progress.runningWorkers) && progress.runningWorkers > 0
      ? Math.floor(progress.runningWorkers)
      : 0;
  const bgJobs =
    typeof progress?.runningJobs === 'number' && Number.isFinite(progress.runningJobs) && progress.runningJobs > 0
      ? Math.floor(progress.runningJobs)
      : 0;
  const bgCount = bgWorkers + bgJobs;
  const rawCandidate = (progress?.currentStep || progress?.title || progress?.summary || '').trim();
  const meaningful =
    rawCandidate &&
    !TASK_COUNTER_SUMMARY_RE.test(rawCandidate) &&
    !GENERIC_PROGRESS_SUMMARY_RE.test(rawCandidate)
      ? humanizeProgressText(rawCandidate, lang, {
          preserveEllipsis: /^[A-Za-z][A-Za-z0-9_.:-]*$/.test(rawCandidate),
        }) || rawCandidate
      : '';
  if (bgCount > 0) {
    const firstPreview = progress?.workersPreview?.[0];
    const workerRaw = (firstPreview?.activity || firstPreview?.title || '').trim();
    const workerText = workerRaw ? humanizeProgressText(workerRaw, lang) || workerRaw : meaningful;
    return workerText
      ? bi(`${bgCount} 个子代理 · ${workerText}`, `${bgCount} worker(s) · ${workerText}`, lang)
      : bi(`${bgCount} 个子代理工作中`, `${bgCount} worker(s) active`, lang);
  }
  if (meaningful) {
    return meaningful;
  }
  if (agent.isComposingMessage) {
    return bi('正在输入回复…', 'Replying…', lang);
  }
  const preview = (agent.lastMessagePreview ?? '').trim();
  if (preview) {
    return /(?:…|\.\.\.)$/.test(preview) ? preview : `${preview}…`;
  }
  return bi('正在处理…', 'Working…', lang);
}

export function renderPreviewText(
  agent: AgentSummary,
  groupKey: RosterGroupKey,
  draftText: string | undefined,
  agentMap: Map<string, AgentSummary>,
  lang: import('@/lib/i18n').Lang,
): {
  draft?: boolean;
  authorPrefix?: string;
  mediaBadge?: PreviewMediaBadge;
  toneTags: string[];
  text: string;
} {
  if (draftText) {
    const parsedDraft = parseSidebarRichPreview({ text: draftText });
    return {
      draft: true,
      mediaBadge: parsedDraft.mediaBadge,
      toneTags: parsedDraft.toneTags,
      text: parsedDraft.text || draftText.trim(),
    };
  }

  let parsed: ReturnType<typeof parseSidebarRichPreview>;
  if (groupKey === 'pending') {
    const fallback =
      agent.pendingAction?.kind === 'approval'
        ? bi('需要你的审批授权', 'Approval requested', lang)
        : bi('等待你的回复', 'Waiting for your reply', lang);
    parsed = parseSidebarRichPreview({
      text: agent.lastMessagePreview || fallback,
    });
    if (!parsed.text && !parsed.mediaBadge) {
      parsed = { toneTags: [], text: fallback };
    }
  } else if (groupKey === 'running') {
    const runningText = formatRunningSidebarProgress(agent, lang);
    parsed = parseSidebarRichPreview({ text: runningText });
    if (!parsed.text && !parsed.mediaBadge) {
      parsed = { toneTags: [], text: runningText };
    }
  } else if (agent.lastEntry) {
    parsed = parseSidebarRichPreview({
      lastEntry: agent.lastEntry,
      lastMessagePreview: agent.lastMessagePreview,
    });
  } else {
    const fallback = agent.lastMessagePreview || agent.title || bi('开始新对话', 'Start a conversation', lang);
    parsed = parseSidebarRichPreview({ text: fallback });
    if (!parsed.text && !parsed.mediaBadge) {
      parsed = { toneTags: [], text: fallback };
    }
  }

  let authorPrefix: string | undefined;
  if (agent.isGroup && agent.lastMessageAuthorId) {
    const author = agentMap.get(agent.lastMessageAuthorId);
    if (author) {
      authorPrefix = `${author.name}:`;
    }
  }
  return {
    ...(authorPrefix ? { authorPrefix } : {}),
    ...(parsed.mediaBadge ? { mediaBadge: parsed.mediaBadge } : {}),
    toneTags: parsed.toneTags,
    text: parsed.text,
  };
}
