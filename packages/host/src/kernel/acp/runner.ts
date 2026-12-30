import fs from 'node:fs';
import path from 'node:path';
import type { HostDatabase } from '../../storage/db.js';
import type { LiveWorkerSummary } from '../../storage/repos/context.js';
import { uuid } from '../../util/ids.js';
import { assertNotProtectedHostPath, resolveLongestExistingRealPath } from '../../box/local/paths.js';
import type { AutomationRunContext } from '../scheduler/types.js';
import { AcpAgentConnection } from './client.js';
import { AcpAgentRegistry } from './registry.js';
import { isPathInsideRoots, resolveAcpBlockedPaths } from './sandbox.js';
import type {
  AcpAgentProfile,
  AcpMcpInjectionConfig,
  AcpPermissionDecision,
  AcpPermissionOption,
  AcpPermissionRequest,
  AcpPlanEntry,
  AcpRunRecord,
  AcpRunStatus,
  AcpSessionUpdate,
  AcpToolCallState,
  AcpUsageInfo,
} from './types.js';

const READ_ONLY_PERMISSION_KINDS = new Set(['read', 'search', 'think']);

export type AcpMcpConfigProvider = (
  userId: string,
  agentId: string,
) => Promise<AcpMcpInjectionConfig | null>;

export interface AcpApprovalBridge {
  requestApproval(params: {
    agentId: string;
    conversationAgentId: string;
    userId: string;
    requestId: string;
    toolName: string;
    title: string;
    subtitle: string;
    command: string;
    reason: string;
    automationRun?: AutomationRunContext;
    signal: AbortSignal;
    subagentId: string;
  }): Promise<'allow' | 'always' | 'deny' | 'expire' | 'abort'>;
  recordAudit?(params: {
    agentId: string;
    requestId?: string;
    toolName: string;
    command: string;
    decision: 'allow' | 'deny';
    reason: string;
  }): void;
}

export interface AcpRunnerRunInput {
  agentId: string;
  conversationAgentId: string;
  userId: string;
  profileId: string;
  prompt: string;
  cwd?: string;
  mode?: string;
  model?: string;
  timeoutMs?: number;
  background?: boolean;
  sessionId?: string;
  automationRun?: AutomationRunContext;
  approvalExpiredFallback?: boolean;
  requestId?: string;
  signal?: AbortSignal;
}

export interface AcpRunnerSendInput {
  runId: string;
  agentId: string;
  userId: string;
  prompt: string;
  mode?: string;
  model?: string;
  timeoutMs?: number;
  automationRun?: AutomationRunContext;
  approvalExpiredFallback?: boolean;
  requestId?: string;
  signal?: AbortSignal;
}

interface ActiveRunEntry {
  runId: string;
  agentId: string;
  conversationAgentId: string;
  ownerUserId: string;
  profileId: string;
  conn: AcpAgentConnection;
  abort: AbortController;
  startedAtMs: number;
  lastActivity: string;
  toolCallCount: number;
  model?: string;
  background: boolean;
  promise?: Promise<AcpRunRecord>;
  currentTurnContext: {
    automationRun?: AutomationRunContext;
    approvalExpiredFallback?: boolean;
    requestId?: string;
    userId: string;
  };
}

function pickOption(options: readonly AcpPermissionOption[], preferredKinds: string[]): AcpPermissionOption | undefined {
  for (const kind of preferredKinds) {
    const found = options.find((o) => o.kind === kind);
    if (found) return found;
  }
  return undefined;
}

function rowToRunRecord(r: Record<string, unknown>): AcpRunRecord {
  const safeParse = <T>(raw: unknown, fallback: T): T => {
    if (typeof raw !== 'string' || !raw.trim()) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  };
  return {
    id: String(r.id),
    agentId: String(r.agent_id),
    conversationAgentId: String(r.conversation_agent_id),
    ownerUserId: String(r.owner_user_id),
    profileId: String(r.profile_id),
    sessionId: r.session_id ? String(r.session_id) : null,
    cwd: String(r.cwd),
    prompt: String(r.prompt),
    status: String(r.status) as AcpRunStatus,
    mode: r.mode ? String(r.mode) : null,
    model: r.model ? String(r.model) : null,
    stopReason: r.stop_reason ? String(r.stop_reason) : null,
    resultText: String(r.result_text ?? ''),
    thoughtText: String(r.thought_text ?? ''),
    plan: safeParse<AcpPlanEntry[] | null>(r.plan_json, null),
    toolCalls: safeParse<AcpToolCallState[]>(r.tool_calls_json, []),
    usage: safeParse<AcpUsageInfo | null>(r.usage_json, null),
    error: r.error ? String(r.error) : null,
    startedAtMs: Number(r.started_at_ms ?? 0),
    endedAtMs: r.ended_at_ms == null ? null : Number(r.ended_at_ms),
    updatedAtMs: Number(r.updated_at_ms ?? 0),
  };
}

export class AcpKernelRunner {
  private readonly active = new Map<string, ActiveRunEntry>();
  private mcpConfigProvider?: AcpMcpConfigProvider;
  private approvalBridge?: AcpApprovalBridge;

  constructor(
    private readonly db: HostDatabase,
    readonly registry: AcpAgentRegistry,
    private readonly opts?: {
      onProgressChanged?: (agentId: string) => void;
    },
  ) {}

  setMcpConfigProvider(provider: AcpMcpConfigProvider): void {
    this.mcpConfigProvider = provider;
  }

  setApprovalBridge(bridge: AcpApprovalBridge): void {
    this.approvalBridge = bridge;
  }

  listAgents() {
    return {
      agents: this.registry.listEnabledProfiles().map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description ?? '',
        sandbox: p.sandbox,
        defaultMode: p.defaultMode ?? null,
        defaultModel: p.defaultModel ?? null,
        allowedCwds: p.allowedCwds ?? null,
        presetId: p.presetId ?? null,
      })),
      presets: this.registry.listPresets(),
    };
  }

  private resolveRunCwd(profile: AcpAgentProfile, agentId: string, requestedCwd?: string): string {
    const defaultAgentWorkspace = path.join(this.db.agentsDir, agentId, 'workspace');
    const candidate = requestedCwd?.trim() || profile.allowedCwds?.[0] || defaultAgentWorkspace;
    const resolved = path.resolve(candidate);
    const blocked = resolveAcpBlockedPaths(this.db.dataDir);
    assertNotProtectedHostPath(resolveLongestExistingRealPath(resolved), blocked);
    if (profile.allowedCwds && profile.allowedCwds.length > 0) {
      if (!isPathInsideRoots(resolved, profile.allowedCwds)) {
        throw new Error(`Requested cwd "${requestedCwd ?? candidate}" is outside profile allowedCwds`);
      }
    }
    fs.mkdirSync(resolved, { recursive: true });
    return resolved;
  }

  private insertRun(rec: AcpRunRecord): void {
    this.db.db
      .prepare(
        `INSERT INTO acp_runs (
          id, agent_id, conversation_agent_id, owner_user_id, profile_id, session_id, cwd, prompt,
          status, mode, model, stop_reason, result_text, thought_text, plan_json, tool_calls_json,
          usage_json, error, started_at_ms, ended_at_ms, updated_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        rec.id,
        rec.agentId,
        rec.conversationAgentId,
        rec.ownerUserId,
        rec.profileId,
        rec.sessionId,
        rec.cwd,
        rec.prompt,
        rec.status,
        rec.mode,
        rec.model,
        rec.stopReason,
        rec.resultText,
        rec.thoughtText,
        rec.plan ? JSON.stringify(rec.plan) : null,
        JSON.stringify(rec.toolCalls),
        rec.usage ? JSON.stringify(rec.usage) : null,
        rec.error,
        rec.startedAtMs,
        rec.endedAtMs,
        rec.updatedAtMs,
      );
  }

  private updateRun(rec: AcpRunRecord): void {
    rec.updatedAtMs = Date.now();
    this.db.db
      .prepare(
        `UPDATE acp_runs SET
          session_id = ?, status = ?, mode = ?, model = ?, stop_reason = ?,
          result_text = ?, thought_text = ?, plan_json = ?, tool_calls_json = ?,
          usage_json = ?, error = ?, ended_at_ms = ?, updated_at_ms = ?
         WHERE id = ?`,
      )
      .run(
        rec.sessionId,
        rec.status,
        rec.mode,
        rec.model,
        rec.stopReason,
        rec.resultText,
        rec.thoughtText,
        rec.plan ? JSON.stringify(rec.plan) : null,
        JSON.stringify(rec.toolCalls),
        rec.usage ? JSON.stringify(rec.usage) : null,
        rec.error,
        rec.endedAtMs,
        rec.updatedAtMs,
        rec.id,
      );
  }

  private getRunRow(runId: string): AcpRunRecord | null {
    const row = this.db.db.prepare('SELECT * FROM acp_runs WHERE id = ?').get(runId) as Record<string, unknown> | undefined;
    return row ? rowToRunRecord(row) : null;
  }

  private assertRunOwnership(rec: AcpRunRecord, agentId: string, userId: string): void {
    if (rec.agentId === agentId || rec.ownerUserId === userId) return;
    const user = this.db.getUserById(userId);
    if (user?.role === 'admin') return;
    throw new Error(`ACP run not found: ${rec.id}`);
  }

  private async handlePermission(
    entry: ActiveRunEntry,
    profile: AcpAgentProfile,
    req: AcpPermissionRequest,
  ): Promise<AcpPermissionDecision> {
    const kind = String(req.kind ?? 'other').toLowerCase();
    const isReadOnly = READ_ONLY_PERMISSION_KINDS.has(kind);
    const { automationRun, approvalExpiredFallback, requestId, userId } = entry.currentTurnContext;
    const allowOnce = pickOption(req.options, ['allow_once', 'allow_always']) ?? { optionId: 'allow_once' };
    const allowAlways = pickOption(req.options, ['allow_always', 'allow_once']) ?? allowOnce;
    const rejectOnce = pickOption(req.options, ['reject_once', 'reject_always']);

    if (automationRun) {
      const policy = automationRun.unattendedPolicy ?? 'ask';
      if (policy === 'allow-read-only' && isReadOnly) {
        this.approvalBridge?.recordAudit?.({
          agentId: entry.agentId,
          requestId,
          toolName: `acp:${profile.id}`,
          command: req.detail || req.title,
          decision: 'allow',
          reason: `Allowed by routine unattendedPolicy (allow-read-only: ${automationRun.automationName})`,
        });
        return { outcome: 'selected', optionId: allowOnce.optionId };
      }
      if (policy === 'allow-all') {
        const caller = this.db.getUserById(userId);
        if (caller?.role === 'admin') {
          this.approvalBridge?.recordAudit?.({
            agentId: entry.agentId,
            requestId,
            toolName: `acp:${profile.id}`,
            command: req.detail || req.title,
            decision: 'allow',
            reason: `Allowed by admin routine unattendedPolicy (allow-all: ${automationRun.automationName})`,
          });
          return { outcome: 'selected', optionId: allowOnce.optionId };
        }
        // Non-admin member cannot elevate unattendedPolicy="allow-all"; fall through to ask/skip.
      }
      if (policy === 'skip' || approvalExpiredFallback) {
        this.approvalBridge?.recordAudit?.({
          agentId: entry.agentId,
          requestId,
          toolName: `acp:${profile.id}`,
          command: req.detail || req.title,
          decision: 'deny',
          reason: approvalExpiredFallback
            ? `Skipped after expired approval in routine ${automationRun.automationName}`
            : `Skipped by routine unattendedPolicy (skip: ${automationRun.automationName})`,
        });
        return rejectOnce ? { outcome: 'selected', optionId: rejectOnce.optionId } : { outcome: 'cancelled' };
      }
    } else if (isReadOnly && entry.conn.sandboxApplied) {
      return { outcome: 'selected', optionId: allowOnce.optionId };
    }

    if (!this.approvalBridge) {
      return rejectOnce ? { outcome: 'selected', optionId: rejectOnce.optionId } : { outcome: 'cancelled' };
    }

    const decision = await this.approvalBridge.requestApproval({
      agentId: entry.agentId,
      conversationAgentId: entry.conversationAgentId,
      userId,
      requestId: requestId ?? entry.runId,
      toolName: `acp:${profile.id}`,
      title: `ACP (${profile.name}): ${req.title}`,
      subtitle: req.detail || req.title,
      command: req.command || req.filePath || req.detail || req.title,
      reason: `External ACP agent "${profile.name}" requested ${req.method} (${kind})`,
      automationRun,
      signal: entry.abort.signal,
      subagentId: entry.runId,
    });

    if (decision === 'allow') return { outcome: 'selected', optionId: allowOnce.optionId };
    if (decision === 'always') return { outcome: 'selected', optionId: allowAlways.optionId };
    if (decision === 'deny') {
      return rejectOnce ? { outcome: 'selected', optionId: rejectOnce.optionId } : { outcome: 'cancelled' };
    }
    return { outcome: 'cancelled' };
  }

  private applyUpdate(rec: AcpRunRecord, entry: ActiveRunEntry, update: AcpSessionUpdate): void {
    if (update.type === 'agent_message_chunk') {
      rec.resultText += update.text;
      entry.lastActivity = 'Streaming response';
      return;
    }
    if (update.type === 'agent_thought_chunk') {
      rec.thoughtText += update.text;
      entry.lastActivity = 'Thinking';
      return;
    }
    if (update.type === 'tool_call' || update.type === 'tool_call_update') {
      const idx = rec.toolCalls.findIndex((t) => t.toolCallId === update.toolCall.toolCallId);
      if (idx >= 0) {
        const prev = rec.toolCalls[idx]!;
        rec.toolCalls[idx] = { ...prev, ...update.toolCall };
      } else {
        rec.toolCalls.push(update.toolCall);
        entry.toolCallCount += 1;
      }
      entry.lastActivity = update.toolCall.title || update.toolCall.name || update.toolCall.kind || 'Tool call';
      return;
    }
    if (update.type === 'plan') {
      rec.plan = update.entries;
      entry.lastActivity = `Plan updated (${update.entries.length} items)`;
      return;
    }
    if (update.type === 'current_mode_update') {
      rec.mode = update.modeId;
      return;
    }
    if (update.type === 'usage_update') {
      rec.usage = { ...(rec.usage ?? {}), ...update.usage };
      return;
    }
    if (update.type === 'notice') {
      entry.lastActivity = update.message.slice(0, 120);
    }
  }

  private scrubRecord(rec: AcpRunRecord, conn: AcpAgentConnection): void {
    rec.resultText = conn.scrub(rec.resultText);
    rec.thoughtText = conn.scrub(rec.thoughtText);
    if (rec.error) rec.error = conn.scrub(rec.error);
    if (rec.plan) {
      rec.plan = rec.plan.map((p) => ({ ...p, content: conn.scrub(p.content) }));
    }
    rec.toolCalls = rec.toolCalls.map((tc) => ({
      ...tc,
      ...(tc.title ? { title: conn.scrub(tc.title) } : {}),
      ...(tc.command ? { command: conn.scrub(tc.command) } : {}),
      ...(tc.text ? { text: conn.scrub(tc.text) } : {}),
    }));
  }

  private recordUsage(rec: AcpRunRecord, profile: AcpAgentProfile): void {
    if (!rec.usage) return;
    const input = rec.usage.inputTokens ?? 0;
    const output = rec.usage.outputTokens ?? 0;
    const cached = rec.usage.cachedTokens ?? 0;
    if (input === 0 && output === 0 && cached === 0 && !rec.usage.costUsd) return;
    try {
      this.db.recordUsage({
        userId: rec.ownerUserId,
        agentId: rec.agentId,
        subagentId: rec.id,
        providerId: 'acp',
        profileId: profile.id,
        model: rec.model ?? profile.defaultModel ?? profile.id,
        kind: 'acp',
        status: rec.status === 'completed' ? 'ok' : rec.status,
        input,
        output,
        cacheRead: cached,
        latencyMs: rec.endedAtMs ? Math.max(0, rec.endedAtMs - rec.startedAtMs) : undefined,
        costUsd: rec.usage.costUsd,
      });
    } catch {
      // non-fatal usage ledger error
    }
  }

  private async createConnection(
    entry: ActiveRunEntry,
    profile: AcpAgentProfile,
    cwd: string,
    rec: AcpRunRecord,
  ): Promise<AcpAgentConnection> {
    let mcpConfig: AcpMcpInjectionConfig | null = null;
    if (profile.injectRokbotMcp !== false && this.mcpConfigProvider) {
      try {
        mcpConfig = await this.mcpConfigProvider(entry.ownerUserId, entry.agentId);
      } catch {
        mcpConfig = null;
      }
    }
    return new AcpAgentConnection({
      executable: profile.command,
      args: profile.args,
      cwd,
      allowedCwds: profile.allowedCwds,
      sandbox: profile.sandbox,
      profileEnv: profile.env,
      db: this.db,
      userId: entry.ownerUserId,
      agentId: entry.agentId,
      hostDataDir: this.db.dataDir,
      mcpConfig,
      callbacks: {
        onUpdate: (u) => this.applyUpdate(rec, entry, u),
        onPermissionRequest: (req) => this.handlePermission(entry, profile, req),
        onExit: (err, stderrTail) => {
          if (rec.status === 'running' && err) {
            rec.error = stderrTail ? `${err.message}` : err.message;
          }
        },
      },
    });
  }

  private async executePromptOnEntry(params: {
    entry: ActiveRunEntry;
    rec: AcpRunRecord;
    profile: AcpAgentProfile;
    prompt: string;
    mode?: string;
    model?: string;
    timeoutMs?: number;
    sessionId?: string;
    signal?: AbortSignal;
  }): Promise<AcpRunRecord> {
    const { entry, rec, profile } = params;
    const onCallerAbort = () => {
      if (!entry.abort.signal.aborted) entry.abort.abort(params.signal?.reason);
    };
    if (params.signal) {
      if (params.signal.aborted) onCallerAbort();
      else params.signal.addEventListener('abort', onCallerAbort, { once: true });
    }
    try {
      await entry.conn.start();
      const sid = await entry.conn.ensureSession(rec.cwd, params.sessionId ?? rec.sessionId ?? undefined);
      rec.sessionId = sid;
      const targetMode = params.mode ?? profile.defaultMode;
      if (targetMode) {
        await entry.conn.setMode(targetMode).catch(() => {});
      }
      const targetModel = params.model ?? profile.defaultModel;
      if (targetModel) {
        await entry.conn.setModel(targetModel).catch(() => {});
      }
      rec.mode = entry.conn.currentModeId ?? targetMode ?? rec.mode;
      rec.model = entry.conn.currentModelId ?? targetModel ?? rec.model;
      entry.model = rec.model ?? undefined;
      this.updateRun(rec);

      const promptRes = await entry.conn.promptTurn(params.prompt, {
        signal: entry.abort.signal,
        timeoutMs: params.timeoutMs ?? profile.timeoutMs ?? 600_000,
      });
      rec.stopReason = promptRes.stopReason ?? null;
      if (promptRes.usage) {
        rec.usage = { ...(rec.usage ?? {}), ...promptRes.usage };
      }
      if (entry.abort.signal.aborted || promptRes.stopReason === 'cancelled') {
        rec.status = 'cancelled';
      } else {
        rec.status = 'completed';
      }
      rec.endedAtMs = Date.now();
      this.scrubRecord(rec, entry.conn);
      this.updateRun(rec);
      this.recordUsage(rec, profile);
      return rec;
    } catch (err) {
      rec.status = entry.abort.signal.aborted ? 'cancelled' : 'failed';
      rec.error = entry.conn.scrub(err instanceof Error ? err.message : String(err));
      rec.endedAtMs = Date.now();
      this.scrubRecord(rec, entry.conn);
      this.updateRun(rec);
      this.recordUsage(rec, profile);
      return rec;
    } finally {
      params.signal?.removeEventListener('abort', onCallerAbort);
      entry.conn.close();
      this.active.delete(entry.runId);
      this.opts?.onProgressChanged?.(entry.agentId);
    }
  }

  async run(input: AcpRunnerRunInput): Promise<AcpRunRecord> {
    const profile = this.registry.getProfile(input.profileId);
    if (!profile || !profile.enabled) {
      throw new Error(`ACP agent profile not found or disabled: ${input.profileId}`);
    }
    const cwd = this.resolveRunCwd(profile, input.agentId, input.cwd);
    const now = Date.now();
    const runId = `acp-${uuid().slice(0, 12)}`;
    const rec: AcpRunRecord = {
      id: runId,
      agentId: input.agentId,
      conversationAgentId: input.conversationAgentId,
      ownerUserId: input.userId,
      profileId: profile.id,
      sessionId: input.sessionId ?? null,
      cwd,
      prompt: input.prompt,
      status: 'running',
      mode: input.mode ?? profile.defaultMode ?? null,
      model: input.model ?? profile.defaultModel ?? null,
      stopReason: null,
      resultText: '',
      thoughtText: '',
      plan: null,
      toolCalls: [],
      usage: null,
      error: null,
      startedAtMs: now,
      endedAtMs: null,
      updatedAtMs: now,
    };
    this.insertRun(rec);

    const entry: ActiveRunEntry = {
      runId,
      agentId: input.agentId,
      conversationAgentId: input.conversationAgentId,
      ownerUserId: input.userId,
      profileId: profile.id,
      conn: null as unknown as AcpAgentConnection,
      abort: new AbortController(),
      startedAtMs: now,
      lastActivity: `Starting ${profile.name}`,
      toolCallCount: 0,
      model: rec.model ?? undefined,
      background: Boolean(input.background),
      currentTurnContext: {
        automationRun: input.automationRun,
        approvalExpiredFallback: input.approvalExpiredFallback,
        requestId: input.requestId,
        userId: input.userId,
      },
    };
    entry.conn = await this.createConnection(entry, profile, cwd, rec);
    this.active.set(runId, entry);
    this.opts?.onProgressChanged?.(entry.agentId);

    const work = this.executePromptOnEntry({
      entry,
      rec,
      profile,
      prompt: input.prompt,
      mode: input.mode,
      model: input.model,
      timeoutMs: input.timeoutMs,
      sessionId: input.sessionId,
      signal: input.signal,
    });
    entry.promise = work;

    if (input.background) {
      return rec;
    }
    return work;
  }

  async send(input: AcpRunnerSendInput): Promise<AcpRunRecord> {
    const existing = this.getRunRow(input.runId);
    if (!existing) throw new Error(`ACP run not found: ${input.runId}`);
    this.assertRunOwnership(existing, input.agentId, input.userId);
    if (this.active.has(existing.id)) {
      throw new Error(`ACP run "${existing.id}" is still running; wait for completion or cancel first`);
    }
    const profile = this.registry.getProfile(existing.profileId);
    if (!profile || !profile.enabled) {
      throw new Error(`ACP agent profile not found or disabled: ${existing.profileId}`);
    }
    const cwd = this.resolveRunCwd(profile, existing.agentId, existing.cwd);
    const prevResult = existing.resultText;
    existing.status = 'running';
    existing.error = null;
    existing.endedAtMs = null;
    existing.resultText = '';
    existing.thoughtText = '';
    existing.prompt = input.prompt;
    this.updateRun(existing);

    const entry: ActiveRunEntry = {
      runId: existing.id,
      agentId: existing.agentId,
      conversationAgentId: existing.conversationAgentId,
      ownerUserId: existing.ownerUserId,
      profileId: profile.id,
      conn: null as unknown as AcpAgentConnection,
      abort: new AbortController(),
      startedAtMs: Date.now(),
      lastActivity: `Resuming ${profile.name}`,
      toolCallCount: existing.toolCalls.length,
      model: input.model ?? existing.model ?? undefined,
      background: false,
      currentTurnContext: {
        automationRun: input.automationRun,
        approvalExpiredFallback: input.approvalExpiredFallback,
        requestId: input.requestId,
        userId: input.userId,
      },
    };
    entry.conn = await this.createConnection(entry, profile, cwd, existing);
    this.active.set(existing.id, entry);
    this.opts?.onProgressChanged?.(entry.agentId);

    const updated = await this.executePromptOnEntry({
      entry,
      rec: existing,
      profile,
      prompt: input.prompt,
      mode: input.mode,
      model: input.model,
      timeoutMs: input.timeoutMs,
      sessionId: existing.sessionId ?? undefined,
      signal: input.signal,
    });
    if (!updated.resultText && prevResult && updated.status === 'failed') {
      updated.resultText = prevResult;
    }
    return updated;
  }

  status(params: { runId?: string; agentId: string; userId: string; limit?: number }): {
    run?: AcpRunRecord;
    runs?: AcpRunRecord[];
  } {
    if (params.runId) {
      const rec = this.getRunRow(params.runId);
      if (!rec) throw new Error(`ACP run not found: ${params.runId}`);
      this.assertRunOwnership(rec, params.agentId, params.userId);
      return { run: rec };
    }
    const lim = Math.max(1, Math.min(50, Math.floor(params.limit ?? 15)));
    const rows = this.db.db
      .prepare('SELECT * FROM acp_runs WHERE agent_id = ? ORDER BY started_at_ms DESC LIMIT ?')
      .all(params.agentId, lim) as Record<string, unknown>[];
    return { runs: rows.map(rowToRunRecord) };
  }

  cancel(params: { runId: string; agentId: string; userId: string; reason?: string }): {
    ok: boolean;
    runId: string;
    status: AcpRunStatus;
  } {
    const rec = this.getRunRow(params.runId);
    if (!rec) throw new Error(`ACP run not found: ${params.runId}`);
    this.assertRunOwnership(rec, params.agentId, params.userId);
    const active = this.active.get(params.runId);
    if (active) {
      active.abort.abort(new Error(params.reason ?? 'Cancelled by caller'));
      active.conn.cancel();
      active.conn.close();
      this.active.delete(params.runId);
    }
    if (rec.status === 'running') {
      rec.status = 'cancelled';
      rec.error = params.reason ?? 'Cancelled';
      rec.endedAtMs = Date.now();
      this.updateRun(rec);
    }
    this.opts?.onProgressChanged?.(rec.agentId);
    return { ok: true, runId: rec.id, status: rec.status };
  }

  getLiveWorkers(agentId: string): LiveWorkerSummary[] {
    const now = Date.now();
    const out: LiveWorkerSummary[] = [];
    for (const e of this.active.values()) {
      if (e.agentId !== agentId) continue;
      out.push({
        kind: 'acp',
        workId: e.runId,
        title: `ACP: ${e.profileId}`,
        status: 'running',
        elapsedMs: Math.max(0, now - e.startedAtMs),
        toolCallCount: e.toolCallCount,
        lastActivity: e.lastActivity,
        stalled: false,
        model: e.model,
        startedAtMs: e.startedAtMs,
        background: e.background,
      });
    }
    return out;
  }

  async shutdown(): Promise<void> {
    const pending: Promise<unknown>[] = [];
    for (const [id, entry] of [...this.active.entries()]) {
      entry.abort.abort(new Error('Host shutting down'));
      entry.conn.cancel();
      entry.conn.close();
      this.active.delete(id);
      if (entry.promise) pending.push(entry.promise.catch(() => {}));
    }
    if (pending.length > 0) {
      await Promise.race([
        Promise.allSettled(pending),
        new Promise<void>((r) => {
          const t = setTimeout(r, 2000);
          t.unref?.();
        }),
      ]);
    }
  }
}
