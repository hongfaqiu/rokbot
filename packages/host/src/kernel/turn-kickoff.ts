import type { EventBus } from '../events/bus.js';
import type { HostDatabase } from '../storage/db.js';
import { uuid } from '../util/ids.js';
import { formatSemanticToolStep, summarizeTaskIntent, summarizeToolDetail } from './engine/index.js';
import type { ToolCall } from './providers/types.js';
import {
  isExactConstrainedReplyPrompt,
  isLongTaskToolName,
  TurnDelivery,
} from './turn-delivery.js';
import type { TurnOptions } from './turn-options.js';

const DEFAULT_PRE_TOOL_KICKOFF_GRACE_MS = 250;

const KICKOFF_SKIP_TOOLS = new Set([
  'SendToUser',
  'SendVoiceNote',
  'send_voice_note',
  'CallUser',
  'call_user',
  'EndVoiceCall',
  'end_voice_call',
  'ReactToMessage',
  'react_to_message',
  'add_reaction',
  'ListTrackedTasks',
  'CreateTrackedTasks',
  'UpdateTrackedTasks',
  'ReadTrackedTask',
  'ToolSearch',
]);

export function resolveCatchUpReplyTarget(
  db: HostDatabase,
  agentId: string,
  targetUserEntryId?: string,
  targetUserSeq?: number,
  opts?: {
    currentRequestId?: string;
    originRequestId?: string;
    originSubagentIds?: readonly string[];
  },
): string | undefined {
  const id = typeof targetUserEntryId === 'string' ? targetUserEntryId.trim() : '';
  if (!id || typeof targetUserSeq !== 'number' || targetUserSeq <= 0 || !db.db?.open) {
    return undefined;
  }
  const targetEntry = db.getTranscriptEntry(agentId, id);
  if (!targetEntry || (targetEntry as { branched?: boolean }).branched) {
    return undefined;
  }
  const ownRequestIds = new Set<string>();
  if (opts?.originRequestId) ownRequestIds.add(opts.originRequestId);
  if (opts?.originSubagentIds) {
    for (const sid of opts.originSubagentIds) {
      if (sid) ownRequestIds.add(sid);
    }
  }
  const currentReq = opts?.currentRequestId || undefined;
  const tail = db.getTranscriptTail(agentId, undefined, 60).entries;
  let needsQuote = false;
  for (const e of tail) {
    if ((e as { branched?: boolean }).branched) continue;
    if (typeof e.seq !== 'number' || e.seq <= targetUserSeq) continue;
    if (e.id === id) continue;
    if (e.kind === 'message') {
      if ((e as { role?: string }).role === 'user') {
        needsQuote = true;
      }
      continue;
    }
    if (e.kind === 'user-attachment') {
      needsQuote = true;
      continue;
    }
    if (e.kind === 'send-message') {
      if (typeof e.id === 'string' && e.id.startsWith('kickoff-')) continue;
      const entryReplyTo =
        typeof (e as { replyTo?: unknown }).replyTo === 'string'
          ? (e as { replyTo?: string }).replyTo
          : undefined;
      const entryReqId =
        typeof (e as { requestId?: unknown }).requestId === 'string'
          ? (e as { requestId?: string }).requestId
          : undefined;
      if (entryReplyTo === id) {
        needsQuote = false;
      } else if (entryReplyTo && entryReplyTo !== id) {
        needsQuote = true;
      } else if (currentReq && entryReqId === currentReq) {
        needsQuote = false;
      } else if (entryReqId && ownRequestIds.has(entryReqId)) {
        continue;
      } else {
        needsQuote = true;
      }
    }
  }
  return needsQuote ? id : undefined;
}

export function buildKickoffStatusText(params: {
  toolCalls: readonly ToolCall[];
  userPrompt: string;
}): string {
  const { toolCalls, userPrompt } = params;
  const isZh = /[\u4e00-\u9fff]/.test(userPrompt);
  const firstTool = toolCalls[0];
  if (firstTool) {
    const args = firstTool.arguments ?? {};
    const rawDetail = summarizeToolDetail(firstTool.name, args);
    const label = formatSemanticToolStep(firstTool.name, rawDetail, isZh ? 'zh' : 'en', args).trim();
    if (label) {
      return isZh ? `我先帮你${label.replace(/^[我先帮]+/, '')}，稍等。` : `${label} — one moment.`;
    }
  }
  const intent = summarizeTaskIntent(userPrompt, 28);
  if (intent) {
    return isZh ? `收到，我先处理「${intent}」，稍等。` : `On it — working on "${intent}" now.`;
  }
  return isZh ? '收到，我先查一下并处理，稍后回复你。' : 'On it — checking now and will update you shortly.';
}

export function createInFlightKickoffGuard(deps: {
  db: HostDatabase;
  bus: EventBus;
}, params: {
  convId: string;
  ownerUserId: string;
  requestId: string;
  author?: { id: string; name: string; kind: 'agent' };
  delivery: TurnDelivery;
  isGroup: boolean;
  isHiddenTurn: boolean;
  turnOpts?: TurnOptions;
  signal?: AbortSignal;
  getStepSignal?: () => AbortSignal | undefined;
  isAgentAlive?: () => boolean;
  isDemoLlmMode: () => boolean;
  getTargetUserPrompt: () => string;
  getCatchUpReplyTo?: () => string | undefined;
}) {
  const {
    convId, ownerUserId, requestId, author, delivery, isGroup, isHiddenTurn, turnOpts,
    signal, getStepSignal, isAgentAlive,
    isDemoLlmMode, getTargetUserPrompt, getCatchUpReplyTo,
  } = params;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  let armedAtMs: number | null = null;
  let cumulativeToolWaitMs = 0;
  let silentBatchCount = 0;
  let observedTurnStartMs = delivery.startedAtMs;

  const syncTurnWindow = () => {
    if (delivery.startedAtMs !== observedTurnStartMs) {
      observedTurnStartMs = delivery.startedAtMs;
      cumulativeToolWaitMs = 0;
      silentBatchCount = 0;
      armedAtMs = null;
    }
  };

  const isEligible = (): boolean => {
    if (disposed || isGroup || isHiddenTurn || turnOpts?.isOnboarding || turnOpts?.role === 'automation') {
      return false;
    }
    if (signal?.aborted || getStepSignal?.()?.aborted) {
      return false;
    }
    if (isAgentAlive && !isAgentAlive()) {
      return false;
    }
    if (isDemoLlmMode() || delivery.hasAnyVisibleOrKickoff) return false;
    const userPrompt = getTargetUserPrompt();
    if (isExactConstrainedReplyPrompt(userPrompt)) return false;
    return true;
  };

  const clearTimer = () => {
    if (armedAtMs !== null) {
      cumulativeToolWaitMs += Math.max(0, Date.now() - armedAtMs);
      armedAtMs = null;
    }
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  const emitNow = (toolCalls: readonly ToolCall[], userPrompt?: string): boolean => {
    clearTimer();
    if (!isEligible()) return false;
    const prompt = userPrompt ?? getTargetUserPrompt();
    const content = buildKickoffStatusText({ toolCalls, userPrompt: prompt });
    if (!content) return false;
    if (!deps.db.db?.open) return false;
    try {
      const replyTo = getCatchUpReplyTo?.();
      const entry = deps.db.appendTranscriptEntry(convId, {
        kind: 'send-message',
        id: `kickoff-${uuid().slice(0, 12)}`,
        streaming: false,
        syntheticFallback: true,
        requestId,
        ...(author ? { author } : {}),
        ...(replyTo ? { replyTo } : {}),
        message: { type: 'text', content },
        timestampMs: Date.now(),
      });
      delivery.recordInFlightKickoff();
      deps.bus.publish('transcript', { type: 'appended', agentId: convId, entry }, { ownerUserId, agentId: convId });
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isExpectedRace =
        !deps.db.db?.open ||
        (isAgentAlive && !isAgentAlive()) ||
        msg.includes('SQLITE_CONSTRAINT_FOREIGNKEY') ||
        msg.toLowerCase().includes('database connection is not open');
      if (!isExpectedRace) {
        console.warn(`[rokbot-host] kickoff emit failed for ${convId}:`, msg);
      }
      return false;
    }
  };

  return {
    armForToolBatch(toolCalls: readonly ToolCall[], stepIndex: number) {
      clearTimer();
      syncTurnWindow();
      if (!isEligible()) return;
      const substantive = toolCalls.filter((tc) => !KICKOFF_SKIP_TOOLS.has(tc.name));
      if (substantive.length === 0) return;

      const rawGrace = Number(process.env.ROKBOT_PRE_TOOL_KICKOFF_GRACE_MS);
      const configuredGrace =
        Number.isFinite(rawGrace) && rawGrace >= 0 ? rawGrace : DEFAULT_PRE_TOOL_KICKOFF_GRACE_MS;
      const priorSilentBatches = silentBatchCount;
      silentBatchCount += 1;
      const elapsedTurnSilentMs = Math.max(0, Date.now() - observedTurnStartMs);
      // Accumulate silent wait across consecutive fast tool batches so repeated <250ms
      // batches after upstream streaming do not reset the kickoff grace window to zero.
      const effectiveElapsedMs =
        priorSilentBatches > 0 || (stepIndex > 0 && elapsedTurnSilentMs >= 3_000)
          ? Math.max(cumulativeToolWaitMs, elapsedTurnSilentMs)
          : cumulativeToolWaitMs;
      const delayMs = Math.max(0, configuredGrace - effectiveElapsedMs);
      void isLongTaskToolName;
      if (delayMs === 0) {
        emitNow(substantive);
        return;
      }
      armedAtMs = Date.now();
      timer = setTimeout(() => {
        timer = undefined;
        armedAtMs = null;
        emitNow(substantive);
      }, delayMs);
      timer.unref?.();
    },
    emitBeforeHandoff(userPrompt?: string) {
      return emitNow([], userPrompt);
    },
    cancel: clearTimer,
    dispose() {
      disposed = true;
      clearTimer();
    },
  };
}
