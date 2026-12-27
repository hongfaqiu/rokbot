/**
 * Optional JEV-accelerated Frontdesk Triage, 4-Way Running-Turn Interjection,
 * Worker Tool-Domain Narrowing, Persona-Aware Status Formatting, and Exclusive
 * Worker Resource Locks.
 *
 * Design rules:
 * - Every `DecisionProvider` (e.g. JEV) call is 100% OPTIONAL.
 * - Deterministic 0ms heuristics run first.
 * - Optional decision calls enforce a tight fail-safe timeout (`<= 450ms`).
 * - Any missing provider, error, or timeout falls back safely with zero impact.
 */

import type { ProactiveArchetype } from '../proactive.js';
import type { DecisionProvider } from '../providers/decision.js';
import type { ToolSpec } from '../providers/types.js';
import {
  isCancelOrRedirectToolMessage,
  isStatusCheckMessage,
  type ActiveTurnSnapshot,
} from './turn-steer.js';

export type RunningInterjectionKind =
  | 'STATUS_CHECK'
  | 'ABORT_AND_PIVOT'
  | 'APPEND_CONTEXT'
  | 'UNRELATED_CHAT';

export type TurnDispatchLane =
  | 'DIRECT_CHAT'
  | 'FAST_READ'
  | 'WORKER_EXEC'
  | 'CONTINUE_WORKER';

export type WorkerToolDomain =
  | 'CODE_WORKSPACE'
  | 'DESKTOP_CUA'
  | 'WEB_RESEARCH'
  | 'ADMIN_MCP'
  | 'GENERAL';

export interface TriageClassification<T extends string> {
  source: 'heuristic' | 'decision' | 'fallback';
  latencyMs?: number;
  value: T;
}

const DEFAULT_TRIAGE_TIMEOUT_MS = 450;

const UNRELATED_CHAT_ZH_RE =
  /^(?:晚安|早安|午安|早上好|晚上好|下午好|在吗|在不在|睡了吗|吃饭了吗|吃了没|今晚吃啥|晚上吃啥|今天吃啥|明天吃啥|中午吃啥|今天天气|明天天气|周末天气|周末去哪|无聊|抱抱|亲亲|谢谢|辛苦了|哈哈+|呵呵+|嘿嘿+|好的谢谢|好呀谢谢|你觉得呢|聊聊天|陪我聊聊|讲个笑话)[？?！!。.~～\s]*$/i;

const UNRELATED_CHAT_EN_RE =
  /^(?:hi|hello|hey|good morning|good night|good afternoon|good evening|gn|gm|you there|are you there|thanks|thank you|haha+|lol|tell me a joke|what'?s the weather|weather tomorrow|what should i eat)[?!.~,\s]*$/i;

const TASK_REFERENCE_HINT_RE =
  /(?:任务|刚才|上面|那个|这个|报错|错误|日志|代码|文件|测试|语音|tts|接口|命令|部署|构建|编译|截图|窗口|浏览器|git|pr|bug|error|log|file|test|build|deploy|fix|change|instead|skip|cancel|stop|also|wait|actually|另外|顺便|顺带|改成|换成|别|不要|记得|加一个|加上|顺手)/i;

const CONTINUE_WORKER_ZH_RE =
  /(?:继续|接着|顺便|顺带|再改|再跑|再测|刚刚那个|刚才那个|上一个|前面那个|同一|顺手|改一下|补一个|加上|修一下|提交|推送|合并|看看结果)/i;

const CONTINUE_WORKER_EN_RE =
  /\b(?:continue|keep going|also fix|also add|follow up|that task|the previous|same branch|same file|commit it|push it|merge it|re-?run|retry)\b/i;

const WORKER_EXEC_HINT_RE =
  /(?:写代码|改代码|重构|修复|排查|调试|运行测试|跑测试|编译|构建|部署|打包|安装|卸载|执行命令|终端|脚本|创建文件|编辑文件|修改文件|打开应用|点击|截屏|操作桌面|操作电脑|控制电脑|浏览器自动化|登录网站|填写表单|拉取|提交|推送|开\s*pr|squash|merge|refactor|debug|implement|patch|edit file|write file|run tests?|build|deploy|compile|ssh|docker|curl|git\s+|click|screenshot|desktop|browser automation|multi-step|benchmark|延迟测试|测一下|测下)/i;

const FAST_READ_HINT_RE =
  /(?:查一下|搜一下|搜索|看看天气|最新新闻|查文档|读一下|总结一下网页|打开链接|回忆|记忆里|笔记里|待办|日程|任务列表|有哪些|是什么时候|多少|what is|search for|look up|check my notes|recall|list tasks|weather|latest news|read this url|summarize this link)/i;

const SIMPLE_DIRECT_CHAT_RE =
  /^(?:你好|嗨|嘿|哈喽|早|晚安|谢谢|辛苦了|好的|收到|嗯嗯|明白了|懂了|哈哈+|哇|赞|厉害|hi|hello|hey|thanks|thank you|ok|okay|got it|cool|nice|great)[！!？?。.~～\s]*$/i;

const DESKTOP_CUA_DOMAIN_RE =
  /(?:桌面|屏幕|截屏|截图|窗口|点击|鼠标|键盘|按键|打开应用|mac\s*应用|finder|wechat|微信|chrome\s*窗口|safari|gui|cua|screenshot|click|window|desktop|launch app|press key|hotkey)/i;

const WEB_RESEARCH_DOMAIN_RE =
  /(?:搜索|联网|网页|新闻|官网|文档链接|抓取|调研|对比|论文|百科|股价|天气|search|web|browse|url|http|research|fetch|docs|pricing|compare|news)/i;

const CODE_WORKSPACE_DOMAIN_RE =
  /(?:代码|文件|目录|仓库|分支|提交|重构|调试|报错|测试|编译|构建|脚本|函数|类|接口|数据库|sql|git|pr|typescript|python|swift|kotlin|rust|node|pnpm|npm|vitest|pytest|jest|code|repo|branch|commit|refactor|debug|error|stack|test|build|grep|glob|edit)/i;

const ADMIN_MCP_DOMAIN_RE =
  /(?:mcp|连接器|connector|oauth|插件|plugin|日历|calendar|邮件|email|gmail|notion|linear|slack|github\s*issue|jira|飞书|钉钉|企业微信|自动化|routine|webhook|权限|审批|secret|vault)/i;

export const FRONTDESK_SLIM_TOOLS: ReadonlySet<string> = new Set([
  'SendToUser',
  'ReactToMessage',
  'SendVoiceNote',
  'GenerateImage',
  'render_card',
  'emit_widget',
  'emit_user_form',
  'RecallMemory',
  'UpdateMemory',
  'ListTrackedTasks',
  'CreateTrackedTasks',
  'UpdateTrackedTasks',
  'ListNotes',
  'ReadNote',
  'WriteNote',
  'SearchNotes',
  'WebSearch',
  'WebFetch',
  'ListAttachments',
  'ReadSpilledOutput',
  'DispatchWorkerTask',
  'CheckWorkerStatus',
  'MessageWorker',
  'CancelWorker',
  'list_subagents',
  'await_subagent',
  'message_subagent',
  'stop_subagent',
]);

const WORKER_CORE_KEEP_TOOLS: ReadonlySet<string> = new Set([
  'SendToUser',
  'ReadSpilledOutput',
  'ToolSearch',
  'ListAttachments',
  'RecallMemory',
  'UpdateMemory',
  'ListTrackedTasks',
  'CreateTrackedTasks',
  'UpdateTrackedTasks',
  'ListNotes',
  'ReadNote',
  'SearchNotes',
]);

const DOMAIN_TOOL_PREDICATES: Record<Exclude<WorkerToolDomain, 'GENERAL'>, (name: string) => boolean> = {
  CODE_WORKSPACE: (n) =>
    /^(?:box_|shell_|await_shell|read_file|write_file|edit_file|search_|doc_extract|git_|lsp_|ast_)/i.test(n) ||
    /(?:exec|file|glob|grep|patch|test|build|terminal)/i.test(n),
  DESKTOP_CUA: (n) =>
    /^(?:computer_|box_gui_|box_screenshot|box_browser_|oasis_)/i.test(n) ||
    /(?:screenshot|gui|window|click|mouse|keyboard|cua)/i.test(n),
  WEB_RESEARCH: (n) =>
    /^(?:WebSearch|WebFetch|browser_|oasis_|box_browser_|doc_extract|search_transcripts)/i.test(n) ||
    /(?:search|fetch|browse|web|url|link)/i.test(n),
  ADMIN_MCP: (n) =>
    /^(?:mcp_|connector_|vault_|ListRoutines|InspectRoutine|CreateRoutine|UpdateRoutine|DeleteRoutine|ListPlugins|ListAgents|ListGroupBots|ReadGroupChat|HostSystemInfo)/i.test(
      n,
    ) || /(?:routine|webhook|plugin|mcp|connector|calendar|mail|notion|slack|linear)/i.test(n),
};

function isUsableDecisionProvider(provider: DecisionProvider | null | undefined): provider is DecisionProvider {
  return Boolean(provider && provider.kind !== 'openai-moderation');
}

function clampTimeoutMs(timeoutMs?: number): number {
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return DEFAULT_TRIAGE_TIMEOUT_MS;
  }
  return Math.max(50, Math.min(2000, Math.floor(timeoutMs)));
}

export function isUnrelatedChatMessage(text: string): boolean {
  const s = text.trim();
  if (!s || s.length > 48 || s.includes('\n')) return false;
  if (TASK_REFERENCE_HINT_RE.test(s)) return false;
  return UNRELATED_CHAT_ZH_RE.test(s) || UNRELATED_CHAT_EN_RE.test(s);
}

/**
 * Classify a message sent by the user while a turn or background worker is active.
 */
export async function classifyRunningTurnInterjection(params: {
  incomingText: string;
  activeTaskSummary?: string;
  activeToolName?: string;
  decisionProvider?: DecisionProvider | null;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{
  kind: RunningInterjectionKind;
  source: 'heuristic' | 'decision' | 'fallback';
  latencyMs?: number;
  usage?: { input: number; output: number; cacheRead?: number; cacheWrite?: number };
}> {
  const text = String(params.incomingText ?? '').trim();
  if (!text) return { kind: 'APPEND_CONTEXT', source: 'fallback' };

  if (isStatusCheckMessage(text)) {
    return { kind: 'STATUS_CHECK', source: 'heuristic' };
  }
  if (isCancelOrRedirectToolMessage(text)) {
    return { kind: 'ABORT_AND_PIVOT', source: 'heuristic' };
  }
  if (isUnrelatedChatMessage(text)) {
    return { kind: 'UNRELATED_CHAT', source: 'heuristic' };
  }

  if (!isUsableDecisionProvider(params.decisionProvider)) {
    return { kind: 'APPEND_CONTEXT', source: 'fallback' };
  }

  try {
    const res = await params.decisionProvider.decide({
      instruction: [
        'A bot is currently executing a task for the user. Classify the user\'s new message into exactly ONE label:',
        '- STATUS_CHECK: asking about progress, ETA, or current status.',
        '- ABORT_AND_PIVOT: asking to stop, cancel, skip the current slow step, or switch approach immediately.',
        '- APPEND_CONTEXT: adding requirements, clarifying, or modifying the active task.',
        '- UNRELATED_CHAT: casual small talk or a quick unrelated question that should get a fast side reply without interrupting the task.',
        'Reply with only the label.',
      ].join('\n'),
      input: [
        params.activeTaskSummary ? `Active task: ${params.activeTaskSummary.slice(0, 400)}` : '',
        params.activeToolName ? `Active tool: ${params.activeToolName}` : '',
        `New user message: ${text.slice(0, 600)}`,
      ]
        .filter(Boolean)
        .join('\n'),
      candidates: ['STATUS_CHECK', 'ABORT_AND_PIVOT', 'APPEND_CONTEXT', 'UNRELATED_CHAT'],
      timeoutMs: clampTimeoutMs(params.timeoutMs),
      signal: params.signal,
    });
    const label = res.label;
    if (
      label === 'STATUS_CHECK' ||
      label === 'ABORT_AND_PIVOT' ||
      label === 'APPEND_CONTEXT' ||
      label === 'UNRELATED_CHAT'
    ) {
      return {
        kind: label,
        source: 'decision',
        latencyMs: res.latencyMs,
        ...(res.usage ? { usage: res.usage } : {}),
      };
    }
  } catch {
    // Fail-safe fallback to APPEND_CONTEXT
  }
  return { kind: 'APPEND_CONTEXT', source: 'fallback' };
}

/**
 * Decide which execution lane should handle an incoming prompt in Dual-Brain Frontdesk mode.
 */
export async function classifyTurnDispatchLane(params: {
  promptText: string;
  hasRecentStickyWorker: boolean;
  recentWorkerSummary?: string;
  decisionProvider?: DecisionProvider | null;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{ lane: TurnDispatchLane; source: 'heuristic' | 'decision' | 'fallback'; latencyMs?: number }> {
  const text = String(params.promptText ?? '').trim();
  if (!text) return { lane: 'DIRECT_CHAT', source: 'fallback' };

  if (SIMPLE_DIRECT_CHAT_RE.test(text) || isUnrelatedChatMessage(text)) {
    return { lane: 'DIRECT_CHAT', source: 'heuristic' };
  }
  if (params.hasRecentStickyWorker && CONTINUE_WORKER_ZH_RE.test(text)) {
    return { lane: 'CONTINUE_WORKER', source: 'heuristic' };
  }
  if (params.hasRecentStickyWorker && CONTINUE_WORKER_EN_RE.test(text)) {
    return { lane: 'CONTINUE_WORKER', source: 'heuristic' };
  }
  if (WORKER_EXEC_HINT_RE.test(text)) {
    return { lane: 'WORKER_EXEC', source: 'heuristic' };
  }
  if (FAST_READ_HINT_RE.test(text) && text.length <= 160) {
    return { lane: 'FAST_READ', source: 'heuristic' };
  }

  if (!isUsableDecisionProvider(params.decisionProvider)) {
    return { lane: 'DIRECT_CHAT', source: 'fallback' };
  }

  const candidates: TurnDispatchLane[] = params.hasRecentStickyWorker
    ? ['DIRECT_CHAT', 'FAST_READ', 'WORKER_EXEC', 'CONTINUE_WORKER']
    : ['DIRECT_CHAT', 'FAST_READ', 'WORKER_EXEC'];

  try {
    const res = await params.decisionProvider.decide({
      instruction: [
        'Choose the best execution lane for this user request. Reply with exactly ONE label:',
        '- DIRECT_CHAT: casual conversation, explanation, writing, or opinion needing no external execution.',
        '- FAST_READ: quick single lookup (web search, notes, memory, task list).',
        '- WORKER_EXEC: shell/code/file edits, tests, builds, desktop/browser control, or multi-step investigation.',
        params.hasRecentStickyWorker
          ? '- CONTINUE_WORKER: follow-up continuing the recent worker task.'
          : '',
      ]
        .filter(Boolean)
        .join('\n'),
      input: [
        params.recentWorkerSummary ? `Recent worker: ${params.recentWorkerSummary.slice(0, 300)}` : '',
        `User request: ${text.slice(0, 800)}`,
      ]
        .filter(Boolean)
        .join('\n'),
      candidates,
      timeoutMs: clampTimeoutMs(params.timeoutMs),
      signal: params.signal,
    });
    const label = res.label;
    if (
      label === 'DIRECT_CHAT' ||
      label === 'FAST_READ' ||
      label === 'WORKER_EXEC' ||
      (label === 'CONTINUE_WORKER' && params.hasRecentStickyWorker)
    ) {
      return { lane: label, source: 'decision', latencyMs: res.latencyMs };
    }
  } catch {
    // Fail-safe fallback
  }
  return { lane: 'DIRECT_CHAT', source: 'fallback' };
}

/**
 * Narrow a non-forked worker's tool schema list to its primary domain.
 */
export async function classifyWorkerToolDomain(params: {
  promptText: string;
  subagentType?: string;
  decisionProvider?: DecisionProvider | null;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<WorkerToolDomain> {
  if (params.subagentType === 'computerUse') return 'DESKTOP_CUA';
  if (params.subagentType === 'browserUse') return 'WEB_RESEARCH';

  const text = String(params.promptText ?? '').trim();
  if (!text) return 'GENERAL';

  const scores: Record<Exclude<WorkerToolDomain, 'GENERAL'>, number> = {
    CODE_WORKSPACE: CODE_WORKSPACE_DOMAIN_RE.test(text) ? 1 : 0,
    DESKTOP_CUA: DESKTOP_CUA_DOMAIN_RE.test(text) ? 1 : 0,
    WEB_RESEARCH: WEB_RESEARCH_DOMAIN_RE.test(text) ? 1 : 0,
    ADMIN_MCP: ADMIN_MCP_DOMAIN_RE.test(text) ? 1 : 0,
  };
  const matched = (Object.entries(scores) as Array<[Exclude<WorkerToolDomain, 'GENERAL'>, number]>).filter(
    ([, v]) => v > 0,
  );
  if (matched.length === 1) {
    return matched[0]![0];
  }
  if (matched.length > 1) {
    return 'GENERAL';
  }

  if (!isUsableDecisionProvider(params.decisionProvider)) {
    return 'GENERAL';
  }

  try {
    const res = await params.decisionProvider.decide({
      instruction:
        'Classify the worker task tool domain into exactly ONE label: CODE_WORKSPACE, DESKTOP_CUA, WEB_RESEARCH, ADMIN_MCP, or GENERAL. Reply with only the label.',
      input: text.slice(0, 800),
      candidates: ['CODE_WORKSPACE', 'DESKTOP_CUA', 'WEB_RESEARCH', 'ADMIN_MCP', 'GENERAL'],
      timeoutMs: clampTimeoutMs(params.timeoutMs),
      signal: params.signal,
    });
    const label = res.label;
    if (
      label === 'CODE_WORKSPACE' ||
      label === 'DESKTOP_CUA' ||
      label === 'WEB_RESEARCH' ||
      label === 'ADMIN_MCP' ||
      label === 'GENERAL'
    ) {
      return label;
    }
  } catch {
    // Fail-safe
  }
  return 'GENERAL';
}

export function filterToolsForWorkerDomain(tools: ToolSpec[], domain: WorkerToolDomain): ToolSpec[] {
  if (domain === 'GENERAL') return tools;
  const matcher = DOMAIN_TOOL_PREDICATES[domain];
  const filtered = tools.filter((t) => WORKER_CORE_KEEP_TOOLS.has(t.name) || matcher(t.name));
  // Safety guard: if narrowing removed every domain tool (e.g. custom MCP naming), return original list.
  const hasDomainTool = filtered.some((t) => !WORKER_CORE_KEEP_TOOLS.has(t.name));
  return hasDomainTool ? filtered : tools;
}

export interface RunningWorkerStatusSummary {
  id: string;
  title: string;
  elapsedMs: number;
  lastActivity?: string;
}

/**
 * Format live status concisely in the Bot's persona voice, reporting both
 * main-thread active tool and any running background workers.
 */
export function formatPersonaStatusReply(params: {
  snapshot: ActiveTurnSnapshot | null;
  runningWorkers: RunningWorkerStatusSummary[];
  incomingText: string;
  archetype?: ProactiveArchetype;
}): string {
  const isZh = /[\u4e00-\u9fff]/.test(params.incomingText);
  const archetype = params.archetype ?? 'executive';
  const snap = params.snapshot;
  const workers = params.runningWorkers ?? [];

  if (!snap && workers.length === 0) {
    if (isZh) {
      if (archetype === 'companion') return '这边刚空下来啦，没有卡在后台的任务，随时跟我说～';
      if (archetype === 'coach') return '当前没有在跑的耗时任务，我们直接往下走吧。';
      return '当前没有正在执行的耗时步骤，马上为你处理。';
    }
    if (archetype === 'companion') return "All clear right now — nothing running in the background. What's next?";
    return 'No active long-running step right now — handling your message shortly.';
  }

  const lines: string[] = [];
  if (snap) {
    const step = Math.max(1, snap.stepIndex);
    const turnSec = Math.max(1, Math.round(snap.turnElapsedMs / 1000));
    if (snap.activeTool) {
      const toolSec = Math.max(1, Math.round(snap.activeTool.elapsedMs / 1000));
      const detail = snap.activeTool.detail ? `（\`${snap.activeTool.detail}\`）` : '';
      const detailEn = snap.activeTool.detail ? ` (\`${snap.activeTool.detail}\`)` : '';
      lines.push(
        isZh
          ? `主线第 ${step} 步：正在运行 \`${snap.activeTool.toolName}\`${detail}，已耗时 ${toolSec}s（本轮 ${turnSec}s）。`
          : `Main step ${step}: running \`${snap.activeTool.toolName}\`${detailEn} (${toolSec}s on step, ${turnSec}s total).`,
      );
    } else {
      lines.push(
        isZh
          ? `主线第 ${step} 步（已 ${turnSec}s）：正在等模型生成下一步。`
          : `Main step ${step} (${turnSec}s elapsed): waiting for the next model response.`,
      );
    }
  }

  if (workers.length > 0) {
    for (const w of workers.slice(0, 3)) {
      const sec = Math.max(1, Math.round(w.elapsedMs / 1000));
      const title = w.title.replace(/\s+/g, ' ').trim().slice(0, 48);
      const act = w.lastActivity ? ` · ${w.lastActivity}` : '';
      lines.push(
        isZh
          ? `后台任务 \`${w.id.slice(-6)}\`：${title}${act}（已 ${sec}s）`
          : `Worker \`${w.id.slice(-6)}\`: ${title}${act} (${sec}s)`,
      );
    }
  }

  const detail = lines.join(isZh ? '\n' : '\n');
  if (isZh) {
    switch (archetype) {
      case 'companion':
        return `在忙着呢，给你汇报一下～\n${detail}\n要是等急了，跟我说声「停」或「换方式」我马上调整。`;
      case 'coach':
        return `进度同步一下，正在推进中：\n${detail}\n想提速或换思路的话随时说「换方式」。`;
      case 'researcher':
        return `当前执行状态：\n${detail}\n完成后会整理结论反馈；如需中止当前步骤可说「停」。`;
      case 'concise':
        return `${detail}`;
      case 'executive':
      default:
        return `正在执行中：\n${detail}\n完成后会直接汇报，如需打断当前步骤可说「停」或「换方式」。`;
    }
  }
  switch (archetype) {
    case 'companion':
      return `Still on it! Here's where things stand:\n${detail}\nSay "stop" or "try another way" if you'd like me to switch gears.`;
    case 'coach':
      return `Quick progress check:\n${detail}\nSay "try another way" anytime if you want to speed it up.`;
    case 'researcher':
      return `Current execution state:\n${detail}\nI'll synthesize the results once finished; say "stop" to interrupt the active step.`;
    case 'concise':
      return `${detail}`;
    case 'executive':
    default:
      return `In progress:\n${detail}\nI'll report back when done — say "stop" or "try another way" to interrupt.`;
  }
}

/**
 * Exclusive in-memory resource lock for shared worker resources such as
 * `desktop-gui` or `workspace:<root>`. Read-only and git-worktree workers
 * bypass workspace write locks so they run concurrently safely.
 */
export class WorkerResourceLock {
  private readonly holders = new Map<string, string>();
  private readonly keysByOwner = new Map<string, Set<string>>();

  acquire(resourceKey: string, ownerId: string): { acquired: boolean; holderId?: string } {
    const existing = this.holders.get(resourceKey);
    if (existing && existing !== ownerId) {
      return { acquired: false, holderId: existing };
    }
    this.holders.set(resourceKey, ownerId);
    let owned = this.keysByOwner.get(ownerId);
    if (!owned) {
      owned = new Set();
      this.keysByOwner.set(ownerId, owned);
    }
    owned.add(resourceKey);
    return { acquired: true };
  }

  release(ownerId: string): void {
    const owned = this.keysByOwner.get(ownerId);
    if (!owned) return;
    for (const key of owned) {
      if (this.holders.get(key) === ownerId) {
        this.holders.delete(key);
      }
    }
    this.keysByOwner.delete(ownerId);
  }

  getHolder(resourceKey: string): string | undefined {
    return this.holders.get(resourceKey);
  }
}
