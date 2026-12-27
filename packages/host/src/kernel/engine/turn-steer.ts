/**
 * Mid-turn user steering, instant non-blocking status responses, and
 * idle model-sample / active-tool preemption controller.
 *
 * When a user sends a follow-up message while a bot turn is already running:
 * - Short status/progress queries ("进展如何", "status") get an instant
 *   non-blocking reply from the live turn snapshot without interrupting work.
 * - Explicit stop/cancel/redirect messages ("停", "换方式", "stop") enqueue
 *   the steer AND cancel the currently hanging tool via AbortSignal so the
 *   model immediately picks up the new directive on the next step.
 * - Other follow-up instructions enqueue onto the active turn and preempt
 *   any idle model sample before visible output begins.
 */

import type { DecisionProvider } from '../providers/decision.js';

export interface SteerMessage {
  text: string;
  entryId?: string;
  atMs: number;
}

export interface TurnSteerHandle {
  readonly id: symbol;
}

export interface ActiveToolInfo {
  toolCallId: string;
  toolName: string;
  detail?: string;
  startedAtMs: number;
  stepIndex: number;
  cancel: () => boolean;
}

export interface ActiveTurnSnapshot {
  stepIndex: number;
  turnElapsedMs: number;
  activeTool: {
    toolCallId: string;
    toolName: string;
    detail?: string;
    startedAtMs: number;
    elapsedMs: number;
    stepIndex: number;
  } | null;
}

interface ActiveTurnSlot {
  handle: TurnSteerHandle;
  queue: SteerMessage[];
  preemptIdleSample?: () => boolean;
  stepIndex: number;
  startedAtMs: number;
  activeTool?: ActiveToolInfo;
}

const SECRET_SCRUB_RE =
  /\b(?:sk-[a-zA-Z0-9_-]{8,}|gh[pousr]_[a-zA-Z0-9]{12,}|xox[baprs]-[a-zA-Z0-9-]{12,}|AIza[0-9A-Za-z_-]{12,})\b/g;

function scrubPreview(raw: string, maxLen = 64): string {
  const cleaned = raw
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer ***')
    .replace(SECRET_SCRUB_RE, '***')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

export function summarizeToolDetail(toolName: string, args: Record<string, unknown>): string {
  const candidate =
    typeof args.command === 'string'
      ? args.command
      : typeof args.path === 'string'
        ? args.path
        : typeof args.query === 'string'
          ? args.query
          : typeof args.url === 'string'
            ? args.url
            : typeof args.pattern === 'string'
              ? args.pattern
              : typeof args.text === 'string' && /voice/i.test(toolName)
                ? args.text
                : '';
  return candidate ? scrubPreview(candidate, 64) : '';
}

/**
 * Formats a concise, user-facing semantic label for an active tool call
 * across task capsules, desktop widgets, and Live Activities.
 */
export function formatSemanticToolStep(
  toolName: string,
  detail?: string,
  lang: 'zh' | 'en' = 'zh',
): string {
  const n = toolName.trim();
  const d = detail ? scrubPreview(detail, 32) : '';
  const suffix = d ? ` · ${d}` : '';
  const isZh = lang === 'zh';

  if (/^box_exec$|^run_command$|^shell$|^bash$|^await_shell$/i.test(n)) {
    return (isZh ? '执行命令' : 'Running command') + suffix;
  }
  if (/^box_read_file$|^read_file$/i.test(n)) {
    return (isZh ? '读取文件' : 'Reading file') + suffix;
  }
  if (/^box_write_file$|^write_file$/i.test(n)) {
    return (isZh ? '写入文件' : 'Writing file') + suffix;
  }
  if (/^box_edit_file$|^box_apply_patch$|^edit_file$/i.test(n)) {
    return (isZh ? '修改代码' : 'Editing file') + suffix;
  }
  if (/^box_grep$|^grep$|^search_files$/i.test(n)) {
    return (isZh ? '检索代码' : 'Searching code') + suffix;
  }
  if (/web_?search|search_web|fetch_?url|browse/i.test(n)) {
    return (isZh ? '检索网页' : 'Searching web') + suffix;
  }
  if (/SendVoiceNote|tts|voice/i.test(n)) {
    return (isZh ? '合成语音' : 'Synthesizing voice') + suffix;
  }
  if (/GenerateImage/i.test(n)) {
    return (isZh ? '生成图片' : 'Generating image') + suffix;
  }
  if (/GenerateVideo/i.test(n)) {
    return (isZh ? '生成视频' : 'Generating video') + suffix;
  }
  if (/spawn|subagent|RunWorkflow/i.test(n)) {
    return (isZh ? '调度子线程' : 'Running subagent') + suffix;
  }
  if (/computer_act|computer_driver|oasis_act/i.test(n)) {
    return (isZh ? '操作电脑' : 'Controlling screen') + suffix;
  }
  if (/PlanMode/i.test(n)) {
    return (isZh ? '更新计划' : 'Updating plan') + suffix;
  }
  if (/Goal/i.test(n)) {
    return (isZh ? '推进目标' : 'Advancing goal') + suffix;
  }
  return n + suffix;
}

const STATUS_CHECK_ZH_RE =
  /^(?:现在|目前|请问|喂|嘿)?\s*(?:进展|进度|情况|测试|任务)?\s*(?:如何|怎么样|咋样|咋样了|怎么样了|好了吗|好了没|弄好了吗|做完了吗|搞定了吗|完成了吗|卡住了吗|卡了吗|还在跑吗|还在做吗|还在弄吗|在干嘛|在做什么|什么情况|跑到哪了|哪一步了|还要多久|多久)[？?！!。.\s]*$/i;

const STATUS_CHECK_EN_RE =
  /^(?:status|progress|update|any updates?|how(?:'s| is) it going|how far along|are you done|done yet|still running|still working|stuck|what are you doing|eta)[?!.\s]*$/i;

/**
 * Deterministic zero-LLM detector for short progress/status inquiries during an active turn.
 */
export function isStatusCheckMessage(text: string): boolean {
  const s = String(text ?? '').trim();
  if (!s || s.length > 48) return false;
  if (s.includes('\n')) return false;
  return STATUS_CHECK_ZH_RE.test(s) || STATUS_CHECK_EN_RE.test(s);
}

const CANCEL_OR_REDIRECT_ZH_RE =
  /^(?:停|停止|停下|停下来|停一下|停一停|先停一下|暂停|先停|别扫了|别搜了|别找了|别查了|别跑了|不用查了|不用找了|不用扫了|取消|中止|终止|打断|换个方法|换方式|换个方式|换个思路|换个快办法|直接测|直接发|直接回复|跳过这步|跳过|别弄了)(?:[，,。.！!？?\s].*)?$/i;

const CANCEL_OR_REDIRECT_EN_RE =
  /^(?:stop|cancel|abort|halt|kill it|stop searching|stop scanning|stop that|skip that|skip this step|never ?mind|try another way|try a faster way|switch approach|just test it)(?:[,.\s!?].*)?$/i;

/**
 * Deterministic zero-LLM detector for explicit stop/cancel/redirect directives that should
 * abort a hanging tool immediately rather than waiting for its timeout.
 */
export function isCancelOrRedirectToolMessage(text: string): boolean {
  const s = String(text ?? '').trim();
  if (!s || s.length > 64) return false;
  return CANCEL_OR_REDIRECT_ZH_RE.test(s) || CANCEL_OR_REDIRECT_EN_RE.test(s);
}

export function formatLiveStatusReply(
  snapshot: ActiveTurnSnapshot | null,
  incomingText: string,
): string {
  const isZh = /[\u4e00-\u9fff]/.test(incomingText);
  if (!snapshot) {
    return isZh
      ? '当前没有正在执行的耗时步骤，马上为你处理。'
      : 'No active long-running step right now — handling your message shortly.';
  }
  const step = Math.max(1, snapshot.stepIndex);
  const turnSec = Math.max(1, Math.round(snapshot.turnElapsedMs / 1000));
  if (snapshot.activeTool) {
    const tool = snapshot.activeTool;
    const toolSec = Math.max(1, Math.round(tool.elapsedMs / 1000));
    const detailPart = tool.detail ? (isZh ? `（\`${tool.detail}\`）` : ` (\`${tool.detail}\`)`) : '';
    return isZh
      ? `还在执行中（第 ${step} 步）：正在运行 \`${tool.toolName}\`${detailPart}，该步骤已耗时 ${toolSec} 秒（本轮累计 ${turnSec} 秒）。完成后会继续汇报，如需中止当前步骤可以直接说「停」或「换方式」。`
      : `Still running (step ${step}): executing \`${tool.toolName}\`${detailPart} — ${toolSec}s elapsed on this step (${turnSec}s total). I will report back when it finishes, or say "stop" / "try another way" to interrupt it immediately.`;
  }
  return isZh
    ? `还在处理中（第 ${step} 步，本轮已耗时 ${turnSec} 秒），正在等待模型生成下一步。完成后会立刻回复你。`
    : `Still working (step ${step}, ${turnSec}s elapsed), waiting for the next model response. I will reply as soon as it completes.`;
}

export class TurnSteerController {
  private readonly slots = new Map<string, ActiveTurnSlot>();

  registerTurn(agentId: string): TurnSteerHandle {
    const handle: TurnSteerHandle = { id: Symbol(`steer:${agentId}`) };
    this.slots.set(agentId, {
      handle,
      queue: [],
      stepIndex: 0,
      startedAtMs: Date.now(),
    });
    return handle;
  }

  /** Unregister only if `handle` owns the current slot. Returns any undrained steered messages. */
  unregisterTurn(agentId: string, handle: TurnSteerHandle): SteerMessage[] {
    const slot = this.slots.get(agentId);
    if (!slot || slot.handle.id !== handle.id) return [];
    this.slots.delete(agentId);
    return slot.queue.splice(0);
  }

  isActive(agentId: string): boolean {
    return this.slots.has(agentId);
  }

  setStepIndex(agentId: string, handle: TurnSteerHandle, stepIndex: number): void {
    const slot = this.slots.get(agentId);
    if (!slot || slot.handle.id !== handle.id) return;
    slot.stepIndex = Math.max(1, Math.floor(stepIndex));
  }

  setActiveTool(agentId: string, handle: TurnSteerHandle, info: ActiveToolInfo): void {
    const slot = this.slots.get(agentId);
    if (!slot || slot.handle.id !== handle.id) return;
    slot.activeTool = info;
  }

  clearActiveTool(agentId: string, handle: TurnSteerHandle, toolCallId: string): void {
    const slot = this.slots.get(agentId);
    if (!slot || slot.handle.id !== handle.id) return;
    if (slot.activeTool?.toolCallId === toolCallId) {
      slot.activeTool = undefined;
    }
  }

  getTurnSnapshot(agentId: string, now = Date.now()): ActiveTurnSnapshot | null {
    const slot = this.slots.get(agentId);
    if (!slot) return null;
    const activeTool = slot.activeTool
      ? {
          toolCallId: slot.activeTool.toolCallId,
          toolName: slot.activeTool.toolName,
          ...(slot.activeTool.detail ? { detail: slot.activeTool.detail } : {}),
          startedAtMs: slot.activeTool.startedAtMs,
          elapsedMs: Math.max(0, now - slot.activeTool.startedAtMs),
          stepIndex: slot.activeTool.stepIndex,
        }
      : null;
    return {
      stepIndex: slot.stepIndex,
      turnElapsedMs: Math.max(0, now - slot.startedAtMs),
      activeTool,
    };
  }

  cancelActiveTool(agentId: string): boolean {
    const slot = this.slots.get(agentId);
    if (!slot?.activeTool) return false;
    try {
      return slot.activeTool.cancel();
    } catch {
      return false;
    }
  }

  setIdleSamplePreempter(
    agentId: string,
    handle: TurnSteerHandle,
    preempter: (() => boolean) | undefined,
  ): void {
    const slot = this.slots.get(agentId);
    if (!slot || slot.handle.id !== handle.id) return;
    slot.preemptIdleSample = preempter;
  }

  /** Enqueue a steer onto an active turn and preempt any idle model sample if possible. */
  trySteer(
    agentId: string,
    msg: { text: string; entryId?: string },
  ): { steered: boolean; preemptedIdleSample: boolean } {
    const slot = this.slots.get(agentId);
    if (!slot) return { steered: false, preemptedIdleSample: false };
    slot.queue.push({
      text: msg.text,
      ...(msg.entryId ? { entryId: msg.entryId } : {}),
      atMs: Date.now(),
    });
    let preemptedIdleSample = false;
    if (slot.preemptIdleSample) {
      try {
        preemptedIdleSample = slot.preemptIdleSample();
      } catch {
        preemptedIdleSample = false;
      }
    }
    return { steered: true, preemptedIdleSample };
  }

  drain(agentId: string, handle?: TurnSteerHandle): SteerMessage[] {
    const slot = this.slots.get(agentId);
    if (!slot) return [];
    if (handle && slot.handle.id !== handle.id) return [];
    return slot.queue.splice(0);
  }

  hasPending(agentId: string): boolean {
    const slot = this.slots.get(agentId);
    return Boolean(slot && slot.queue.length > 0);
  }
}

export type MidTurnSteerDecision = 'INTERRUPT_STEER' | 'QUEUE_NEXT_TURN';

/**
 * Fail-safe mid-turn intent classifier: determines whether an incoming user message
 * during an active turn should interrupt/steer the running step or queue as the next turn.
 * Content-safety-only moderation models are skipped and errors return `null`.
 */
export async function decideMidTurnSteerIntent(
  provider: DecisionProvider,
  params: {
    activeTurnSummary: string;
    incomingMessage: string;
    timeoutMs?: number;
    signal?: AbortSignal;
  },
): Promise<{ decision: MidTurnSteerDecision | null; latencyMs?: number }> {
  if (provider.kind === 'openai-moderation') {
    return { decision: null };
  }
  try {
    const res = await provider.decide({
      instruction:
        'A bot is currently executing an active turn. Decide whether the incoming user message should steer the active turn immediately (INTERRUPT_STEER: correction, stop, constraint, clarification for the current task) or wait as a separate follow-up turn (QUEUE_NEXT_TURN: unrelated new request). Reply with exactly one label.',
      input: `Active turn:\n${params.activeTurnSummary.slice(0, 1200)}\n\nIncoming user message:\n${params.incomingMessage.slice(0, 1200)}`,
      candidates: ['INTERRUPT_STEER', 'QUEUE_NEXT_TURN'],
      timeoutMs: params.timeoutMs ?? 1500,
      signal: params.signal,
    });
    const decision =
      res.label === 'INTERRUPT_STEER' || res.label === 'QUEUE_NEXT_TURN' ? res.label : null;
    return { decision, latencyMs: res.latencyMs };
  } catch {
    return { decision: null };
  }
}
