import path from 'node:path';
import type { HostDatabase } from '../../storage/db.js';
import { assertSafeEndpointUrlSync, assertSafeFetchUrl, type DnsLookupFn } from '../../util/ssrf.js';
import { uuid } from '../../util/ids.js';
import { messageDigest, ToolSpillStore } from '../engine/index.js';
import { sliceEndUtf16Safe, truncateUtf16Safe } from '../../util/text-safe.js';
import type { PromptRole } from '../prompt-assembler.js';
import type { ChatMessage, FetchLike, ToolSpec } from '../providers/types.js';
import { signWebhookHmac } from '../scheduler.js';

export const LIVE_TOOL_RESULT_MAX_BYTES = 32_768;

export const CUA_MIDTURN_SWITCH_MAX_WARM_TOKENS = 64_000;

export const MAX_CONCURRENT_SUBAGENTS_PER_PARENT = Math.max(
  1,
  Math.min(32, Number.parseInt(process.env.ROKBOT_MAX_CONCURRENT_SUBAGENTS ?? '8', 10) || 8),
);

export type PrefixCacheStatus =
  | 'cold-start'
  | 'warm-append'
  | 'model-changed'
  | 'effort-changed'
  | 'tools-changed'
  | 'system-changed'
  | 'compacted'
  | 'window-stepped'
  | 'history-rewritten';

export interface WorkerContextSnapshot {
  subagentId: string;
  subagentType: string;
  status: string;
  isSticky: boolean;
  model: string;
  usedTokens: number;
  contextWindowTokens: number;
  remainingTokens: number;
  usagePercent: number;
  health: 'ok' | 'warn' | 'critical';
  source: 'live' | 'estimated';
  inFlight: boolean;
  stepsCompleted: number;
  messageCount: number;
  promptPreview: string;
  promptCache: {
    cacheReadTokens: number;
    cacheWriteTokens: number;
    hitRatio: number;
  };
  breakdown?: {
    system: number;
    tools: number;
    conversation: number;
    toolResults: number;
  };
  usageTotals?: {
    totalTokens: number;
    inputTokens: number;
    outputTokens: number;
    cachedTokens: number;
    costUsd: number;
    requests: number;
  };
  worktreeBranch?: string;
  startedAtMs: number;
  endedAtMs?: number;
  updatedAtMs: number;
}

export type PrefixBreakReason =
  | Exclude<PrefixCacheStatus, 'warm-append'>
  | 'provider-evicted-or-cold'
  | null;

export interface RequestFingerprint {
  providerId: string;
  model: string;
  effort: string;
  toolsDigest: string;
  systemDigest: string;
  firstHistoryDigest: string;
  compactionSeq: number;
  messageCount: number;
}

export function classifyPrefixCacheStatus(
  prev: RequestFingerprint | undefined,
  cur: RequestFingerprint,
): PrefixCacheStatus {
  if (!prev) return 'cold-start';
  if (cur.compactionSeq !== prev.compactionSeq) return 'compacted';
  if (cur.providerId !== prev.providerId || cur.model !== prev.model) return 'model-changed';
  if (cur.effort !== prev.effort) return 'effort-changed';
  if (cur.toolsDigest !== prev.toolsDigest) return 'tools-changed';
  if (cur.systemDigest !== prev.systemDigest) return 'system-changed';
  if (cur.firstHistoryDigest && prev.firstHistoryDigest && cur.firstHistoryDigest !== prev.firstHistoryDigest) {
    return 'window-stepped';
  }
  if (cur.messageCount < prev.messageCount) return 'history-rewritten';
  return 'warm-append';
}

export function capToolResultContent(
  raw: unknown,
  spillOpts?: { spillStore?: ToolSpillStore; agentId?: string; toolName?: string; onSpill?: () => void },
): string {
  const s = typeof raw === 'string' ? raw : JSON.stringify(raw ?? '');
  if (Buffer.byteLength(s, 'utf8') <= LIVE_TOOL_RESULT_MAX_BYTES) return s;
  if (spillOpts?.spillStore && spillOpts.agentId) {
    try {
      const rec = spillOpts.spillStore.save(spillOpts.agentId, spillOpts.toolName ?? 'tool', s);
      spillOpts.onSpill?.();
      return spillOpts.spillStore.formatPreview(s, rec, { headChars: 20_000, tailChars: 4_000 });
    } catch {
      // fall through to inline truncation
    }
  }
  return `${truncateUtf16Safe(s, 24_000)}\n...[truncated at 32 KB]...\n${sliceEndUtf16Safe(s, 4_000)}`;
}

export interface SentPrefixState {
  sourceHashes: string[];
  messages: ChatMessage[];
  rebuiltTokens: number;
  appends: number;
  tools?: ToolSpec[];
  model?: string;
  providerId?: string;
}

export function computeActiveTranscriptWindow(
  contextWindowTokens?: number,
  opts?: { voiceCallMode?: boolean },
): { limit: number; windowStride: number } {
  if (opts?.voiceCallMode) {
    return { limit: 200, windowStride: 64 };
  }
  const win =
    typeof contextWindowTokens === 'number' && Number.isFinite(contextWindowTokens) && contextWindowTokens > 0
      ? contextWindowTokens
      : 128_000;
  if (win >= 256_000) return { limit: 1200, windowStride: 320 };
  if (win >= 128_000) return { limit: 600, windowStride: 160 };
  return { limit: 300, windowStride: 80 };
}

export function stablePrefixMessageDigest(msg: ChatMessage): string {
  if (msg.role === 'assistant') {
    return messageDigest({
      role: msg.role,
      content: msg.content,
      ...(msg.toolCalls ? { toolCalls: msg.toolCalls } : {}),
    });
  }
  if (msg.role === 'tool') {
    return messageDigest({
      role: msg.role,
      toolCallId: msg.toolCallId,
      name: msg.name,
      content: msg.content,
      ...(msg.isError === true ? { isError: true } : {}),
    });
  }
  return messageDigest(msg);
}

export function stripEphemeralReasoningForPrefixCache(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((msg) => {
    if (
      msg.role === 'assistant' &&
      (msg.reasoning !== undefined || msg.reasoningOrigin !== undefined || msg.thinkingBlocks !== undefined)
    ) {
      return {
        role: 'assistant',
        content: msg.content,
        ...(msg.toolCalls ? { toolCalls: msg.toolCalls } : {}),
      };
    }
    return msg;
  });
}

export function isAgentGoneForeignKeyError(err: unknown): boolean {
  if (!err) return false;
  const rec = typeof err === 'object' ? (err as { code?: unknown; message?: unknown }) : null;
  const code = typeof rec?.code === 'string' ? rec.code : '';
  const message = err instanceof Error ? err.message : String(rec?.message ?? err);
  return code === 'SQLITE_CONSTRAINT_FOREIGNKEY' || message.includes('SQLITE_CONSTRAINT_FOREIGNKEY');
}

export const WEBHOOK_EVENT_NAMES = [
  'message.created',
  'reply.completed',
  'approval.requested',
  'task.completed',
] as const;

export type WebhookEventName = (typeof WEBHOOK_EVENT_NAMES)[number] | 'test';

export function validateWebhookTargetUrl(
  rawUrl: string,
  opts?: { allowLocalhost?: boolean; lookupFn?: DnsLookupFn },
): { ok: true; url: URL } | { ok: false; reason: string } {
  try {
    const parsed = assertSafeEndpointUrlSync(rawUrl, Boolean(opts?.allowLocalhost));
    return { ok: true, url: parsed };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : 'invalid webhook targetUrl' };
  }
}

export async function deliverOutboundWebhook(
  db: HostDatabase,
  hook: { id: string; automation_id?: unknown; target_url: string; secret: string },
  eventName: string,
  payload: unknown,
  fetchImpl: FetchLike = fetch as unknown as FetchLike,
  opts?: { allowLocalhost?: boolean; lookupFn?: DnsLookupFn },
): Promise<{
  id: string;
  webhookId: string;
  statusCode: number;
  ok: boolean;
  latencyMs: number;
  error: string | null;
}> {
  const started = Date.now();
  const deliveryId = uuid();
  const automationId = hook.automation_id ? String(hook.automation_id) : null;
  const payloadPreview = JSON.stringify({ event: eventName, payload }).slice(0, 4096);

  const allowLocalhost = Boolean(opts?.allowLocalhost);
  let check: { ok: true; url: URL } | { ok: false; reason: string };
  try {
    const safeUrl = await assertSafeFetchUrl(hook.target_url, allowLocalhost, opts?.lookupFn);
    check = { ok: true, url: safeUrl };
  } catch (err) {
    check = { ok: false, reason: err instanceof Error ? err.message : 'blocked webhook URL' };
  }
  if (!check.ok) {
    const now = Date.now();
    const latencyMs = Math.max(1, now - started);
    if (db.db.open) {
      db.db
        .prepare('UPDATE webhooks SET last_delivery_at_ms = ?, last_status = ? WHERE id = ?')
        .run(now, 0, hook.id);
      db.db
        .prepare(
          `INSERT INTO webhook_deliveries
           (id, webhook_id, automation_id, status_code, ok, signature_valid, latency_ms, error, payload_json, received_at_ms)
           VALUES (?, ?, ?, 0, 0, 0, ?, ?, ?, ?)`,
        )
        .run(deliveryId, hook.id, automationId, latencyMs, check.reason, payloadPreview, now);
    }
    return { id: deliveryId, webhookId: hook.id, statusCode: 0, ok: false, latencyMs, error: check.reason };
  }

  const bodyStr = JSON.stringify({
    id: deliveryId,
    event: eventName,
    timestampMs: started,
    payload,
  });
  const sig = signWebhookHmac(hook.secret, bodyStr);

  let statusCode = 0;
  let ok = false;
  let error: string | null = null;

  try {
    const res = await fetchImpl(check.url.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-RokBot-Event': eventName,
        'X-RokBot-Signature': `sha256=${sig}`,
        'X-RokBot-Signature-256': `sha256=${sig}`,
        'X-RokBot-Delivery': deliveryId,
      },
      body: bodyStr,
      signal: AbortSignal.timeout(5000),
    });
    statusCode = res.status;
    ok = res.ok;
    if (!ok) {
      error = `Outbound delivery returned status ${statusCode}`;
    }
  } catch (err) {
    statusCode = 0;
    ok = false;
    error = err instanceof Error ? err.message : String(err);
  }

  const finished = Date.now();
  const latencyMs = Math.max(1, finished - started);
  if (db.db.open) {
    try {
      db.db
        .prepare('UPDATE webhooks SET last_delivery_at_ms = ?, last_status = ? WHERE id = ?')
        .run(finished, statusCode, hook.id);
      db.db
        .prepare(
          `INSERT INTO webhook_deliveries
           (id, webhook_id, automation_id, status_code, ok, signature_valid, latency_ms, error, payload_json, received_at_ms)
           VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
        )
        .run(deliveryId, hook.id, automationId, statusCode, ok ? 1 : 0, latencyMs, error, payloadPreview, finished);
    } catch {
      // ignore if webhook row was concurrently deleted or DB closed
    }
  }

  return { id: deliveryId, webhookId: hook.id, statusCode, ok, latencyMs, error };
}

export interface GroupRelay {
  wave: Array<{ speakerId: string; hop: number; addressedBy: string[] }>;
  posts: number;
  /** Members that posted after this entry have seen the message that addressed them. */
  afterSeq: number;
}

export interface TurnOptions {
  hiddenPrompt?: string;
  role?: PromptRole;
  isOnboarding?: boolean;
  pendingWorkKey?: string;
  resumeAttempts?: number;
  /** In a group: the members this turn is for, instead of those its prompt mentions. */
  groupSpeakerIds?: string[];
  groupRelay?: GroupRelay;
}

export interface SendPromptInput {
  agentId: string;
  userId: string;
  clientNonce: string;
  prompt: string;
  attachmentPaths?: string[];
  attachmentNames?: string[];
  replyTo?: string;
  directAddressedAcceptance?: boolean;
  recordHabit?: boolean;
}

export const ASSISTANT_OFFER_RE = /^(would you like me to|do you want me to|shall i|let me know if you|要不要我|需要我帮你|我可以帮你)/i;

export function isUserVoiceHabitCandidate(text: string): boolean {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length < 2 || t.length > 200) return false;
  if (ASSISTANT_OFFER_RE.test(t)) return false;
  return true;
}

export interface AttachmentReader {
  readImageDataUrl(rawPath: string, enforceImageMime?: boolean): { dataUrl: string };
  readText(agentId: string, rawPath: string, maxBytes?: number): { text: string; truncated: boolean };
  resolveAttachmentFile(agentId: string, rawPath: string): {
    absPath: string;
    size: number;
    contentType: string;
    name: string;
  };
  uploadSingle?(agentId: string, userId: string, filenameRaw: string, bytesBase64: string): { path: string };
}

export interface RawAttachmentRef {
  path: string;
  name?: string;
  mimeType?: string;
  sizeBytes?: number;
}

export const MAX_PROMPT_IMAGE_BYTES = 20 * 1024 * 1024;

export const MAX_PROMPT_IMAGES_PER_TURN = 8;

export const MAX_PROMPT_TEXT_EXCERPT_BYTES = 32 * 1024;

export const ESTIMATED_IMAGE_TOKENS = 1000;

export const MULTIMODAL_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

export const TEXT_ATTACHMENT_EXTS = new Set([
  '.txt',
  '.md',
  '.markdown',
  '.csv',
  '.json',
  '.yaml',
  '.yml',
  '.xml',
  '.html',
  '.css',
  '.js',
  '.ts',
  '.tsx',
  '.jsx',
  '.py',
  '.go',
  '.rs',
  '.kt',
  '.swift',
  '.java',
  '.sh',
  '.sql',
  '.log',
]);

export function normalizeCardOptions(raw: unknown): Record<string, unknown>[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object' && !Array.isArray(o)))
    .map((o) => ({
      ...o,
      ...(o.id !== undefined ? { id: String(o.id) } : {}),
      label: String(o.label ?? o.value ?? ''),
      ...(o.value !== undefined ? { value: o.value } : {}),
      ...(o.description !== undefined ? { description: String(o.description) } : {}),
    }));
}

export function normalizeCardSteps(raw: unknown): Record<string, unknown>[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out = raw
    .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object' && !Array.isArray(s)))
    .map((s) => ({
      ...s,
      ...(s.id !== undefined ? { id: String(s.id) } : {}),
      prompt: String(s.prompt ?? ''),
      ...(typeof s.helpText === 'string' && s.helpText ? { helpText: s.helpText } : {}),
      ...(typeof s.multiSelect === 'boolean' ? { multiSelect: s.multiSelect } : {}),
      ...(typeof s.allowCustom === 'boolean' ? { allowCustom: s.allowCustom } : {}),
      options: normalizeCardOptions(s.options),
    }));
  return out.length > 0 ? out : undefined;
}

export const SILENT_SENTINEL_PHRASES = new Set([
  'no reply needed',
  'no response needed',
  'no reply',
  'no response',
  'no action needed',
  'nothing to report',
  'no change',
  'silent',
  'no_reply',
  'no_response',
  'heartbeat_ok',
  'none',
  '无需回复',
  '不用回复',
  '无变化',
]);

export const POST_SEND_ACK_PHRASES = new Set([
  'done',
  'sent',
  'ok',
  'okay',
  'completed',
  '完成',
  '已完成',
  '已发送',
  '发好了',
  '好的',
  '收到',
]);

export const LONG_TASK_TOOL_NAMES = new Set([
  'box_exec',
  'await_shell',
  'box_gui_action',
  'box_screenshot',
  'box_browser_navigate',
  'box_browser_snapshot',
  'box_browser_act',
  'box_browser_eval',
  'WebSearch',
  'WebFetch',
  'GenerateImage',
  'GenerateVideo',
  'canvas_create',
  'canvas_update',
  'CreateAgent',
  'CreateGroupChat',
]);

export const EXPLICIT_MESSAGE_DELIVERY_TOOLS = new Set([
  'SendToUser',
]);

export const FRONTDESK_ASYNC_DISPATCH_TOOLS = new Set([
  'DispatchWorkerTask',
  'MessageWorker',
  'CancelWorker',
]);

export const NON_SUBSTANTIVE_BOOKKEEPING_TOOLS = new Set([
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
  'UpdateTrackedTasks',
  'CreateTrackedTasks',
  'ListTrackedTasks',
  'update_state',
  'TodoWrite',
  'todo_write',
  'SetStatus',
  'proactive_schedule_hint',
]);

export const VOICE_ECHO_PREFIX_RE =
  /^\[(?:voice\s*note|voice\s*memo|voice|audio|语音|语音条|语音消息)\]\s*[:：]?\s*/i;

export const ENGLISH_PROSODY_WORDS =
  'whisper|whispering|soft|softly|gentle|gently|happy|cheerful|excited|laugh|laughing|chuckle|chuckling|giggle|sigh|sighing|sad|angry|calm|serious|nervous|surprised|sarcastic|playful|tired|warm|warmly|pause|break|gasp|sob|yawn|hum|singing';

export const VOICE_PROSODY_TAG_RE = new RegExp(
  `\\[[\\u4e00-\\u9fff]{1,8}\\]|\\[(?:${ENGLISH_PROSODY_WORDS})\\]|\\((?:${ENGLISH_PROSODY_WORDS})\\)`,
  'gi',
);

export function normalizeDeliveredTextForDedupe(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function stripVoiceEchoWrapper(text: string): string {
  let out = normalizeDeliveredTextForDedupe(text);
  let prev = '';
  while (out && out !== prev) {
    prev = out;
    out = out.replace(VOICE_ECHO_PREFIX_RE, '').trim();
  }
  const quotePairs: ReadonlyArray<[string, string]> = [
    ['"', '"'],
    ["'", "'"],
    ['\u201c', '\u201d'],
    ['\u300c', '\u300d'],
  ];
  for (const [open, close] of quotePairs) {
    if (out.length >= 2 && out.startsWith(open) && out.endsWith(close)) {
      out = out.slice(open.length, out.length - close.length).trim();
      break;
    }
  }
  return normalizeDeliveredTextForDedupe(out);
}

export function stripVoiceProsodyTagsForDedupe(text: string): string {
  return normalizeDeliveredTextForDedupe(text.replace(VOICE_PROSODY_TAG_RE, ' '));
}

export function isLongTaskToolName(toolName: string): boolean {
  return (
    LONG_TASK_TOOL_NAMES.has(toolName) ||
    toolName.startsWith('computer_') ||
    toolName.startsWith('plg_cua_driver_') ||
    toolName.startsWith('cua_')
  );
}

export function isSilentSentinelText(text: string, opts?: { afterSend?: boolean }): boolean {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return true;
  let normalized = trimmed
    .replace(/^[\s([（【*`_]+/, '')
    .replace(/[\s)\]）】*`_]+$/, '')
    .replace(/[.。!！]+$/, '')
    .trim()
    .toLowerCase();
  if (SILENT_SENTINEL_PHRASES.has(normalized)) return true;
  if (opts?.afterSend && trimmed.length <= 24) {
    normalized = normalized.replace(/^[.,;:!?，。；：！？\s]+|[.,;:!?，。；：！？\s]+$/g, '');
    if (POST_SEND_ACK_PHRASES.has(normalized)) return true;
  }
  return false;
}

export const LOCAL_ONBOARDING_KICKSTART_PROMPT = [
  '[首次启动] 这是你的第一轮对话。用户刚刚创建了你，还没有发送消息；这条提示只是让你主动开场，不要在回复中提及或复述它。',
  '请主动向用户打招呼并开启对话：先用简短自然的中文问候（你的名称和简介已在上方 Bot profile 中，不要照本宣科地背诵），也不要为了确认配置去读取 profile 文件。',
  '如果上方 Bot profile 没有具体任务说明（Description 为空），说明用户还没交代具体事项：像自然聊天一样逐步了解他们希望你帮什么、偏好怎样的工作方式和表达风格、常用资料或工作区在哪里；每次只问最关键的一个问题，不要做成问卷表单。一旦用户给出真实任务，就停止寒暄并直接开始执行。',
  '如果上方 Bot profile 的 Description 已经给出了明确的具体任务，就把它当作用户创建你来做的事：跳过引导提问，先简短说明你将立即着手处理，然后马上开始执行，并在拿到结果或需要确认时第一时间发给用户。',
  '不要罗列你的工具列表，也不要向用户复述这些内部说明。如果后续任务需要连接外部服务，先按当前已配置的能力处理，或引导用户在本地设置中配置，不要凭空编造外部连接链接。',
  '直接回复简短自然的问候；如果需要提供选项，可以调用 emit_widget（问题放在 prompt）。不要提及这条首次启动提示或你收到了引导指令。',
  '发送问候后请直接结束本轮，不要在工具返回后再额外输出纯文本回复。',
].join('\n');

export const KERNEL_ORGANIC_SHAPES = ['blob', 'cloud', 'hex', 'heart', 'star', 'tile'] as const;

export const KERNEL_ORGANIC_COLORS = ['#3B82F6', '#8B5CF6', '#EC4899', '#F59E0B', '#10B981', '#06B6D4', '#EF4444'] as const;

export function kernelNameHash(name: string): number {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export const MAX_SENT_PREFIX_CACHE_ENTRIES = 64;
export const MAX_REQUEST_FINGERPRINT_ENTRIES = 128;
export const STICKY_WORKER_TTL_MS = 15 * 60 * 1000;
