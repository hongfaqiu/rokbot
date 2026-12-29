import path from 'node:path';
import type { ExecutionMode, ScenarioKey, TolerantTranscriptEntry } from '@rokbot/protocol';
import type { EventBus } from '../events/bus.js';
import type { BoxManager } from '../box/client.js';
import type { ConnectorsManager } from '../connectors/manager.js';
import type { PushDispatcher } from '../notifications/push.js';
import { getPluginEngine } from '../plugins/engine.js';
import { getDecryptedEnvForAgent } from '../storage/vault.js';
import {
  resolveEffectiveExecutionMode,
  type AgentRecord,
  type HostDatabase,
} from '../storage/db.js';
import { uuid } from '../util/ids.js';
import { CompactionHistory } from './compaction-history.js';
import { TurnLifecycle, type TurnGeneration } from './turn-lifecycle.js';
import { admitPrompt, promptAcceptanceStatus, type SendPromptInput } from './prompt-admission.js';
import { formatReplyToContext } from './reply-context.js';
import { ApprovalExpirySweeper } from './approval-expiry.js';
import type { AutoReviewCacheEntry } from './auto-review.js';
import type { TeachSynthesisInput } from './teach.js';
import { computeUsageCostUsd } from './model-pricing.js';
import { AutoCompactionController, autoCompactionThreshold, compactMessagesInPlaceForOverflow } from './compaction.js';
import { contextReminder, planContext, type SentPrefixState } from './context-planner.js';
import type { CuaRelay } from './cua-relay.js';
import {
  checkForAgentMessageLooping,
  ContextCacheTracker,
  createFrontdeskEmptyResponseNudgePrompt,
  createLoopReminderMessage,
  createMaxStepsFallbackNotice,
  createUnbackedPromiseNudgePrompt,
  decideMidTurnSteerIntent,
  BackgroundJobManager,
  buildGoalContinuationPrompt,
  classifyRunningTurnInterjection,
  classifyTurnDispatchLane,
  decideSemanticLoopProgress,
  buildSessionProjection,
  drainPendingWrites,
  EMPTY_RESPONSE_NUDGE_PROMPT,
  estimateChatMessagesSize,
  ExplorationBudgetTracker,
  FileObservationGuard,
  FireAndForgetCheckpointWrites,
  formatPersonaStatusReply,
  formatSemanticToolStep,
  HybridMemoryEngine,
  IdleCompactionScheduler,
  MemoryExtractionController,
  MemoryLifecycleScheduler,
  MemoryRuntimeManager,
  isCancelOrRedirectToolMessage,
  isIndependentNewTaskHeuristic,
  isPureStopOnlyMessage,
  isStatusCheckMessage,
  isUnrelatedChatMessage,
  detectPhantomDispatchText,
  LENGTH_CONTINUATION_PROMPT,
  LENGTH_REASONING_TRUNCATION_PROMPT,
  messageDigest,
  ModelObservationRecorder,
  partitionDeferredTools,
  PendingToolBatchStore,
  PersistentShellTracker,
  PlanModeManager,
  promisesLaterReport,
  RepeatToolReminderTracker,
  resolveMaxSteps,
  rollbackSnapshotsForRequests,
  schedulesFutureWork,
  SingleMessageLoopDetector,
  SpanCollector,
  summarizeTaskIntent,
  SubagentRuntime,
  SummarizationOrchestrator,
  ToolExecutionJournal,
  ToolSpillStore,
  ToolTimeoutSuspension,
  TurnStateHandle,
  TurnSteerController,
  TurnVerificationTracker,
  WorkingStateProjector,
  WorkerResourceLock,
  type SessionProjection,
  type SubagentRecord,
  type SummarizableEntry,
  type TurnSteerHandle,
} from './engine/index.js';
import { hasMicroCompactableBloat, microCompactTranscript } from './engine/micro-compaction.js';
import { GroupOrchestrator } from './group-orchestrator.js';
import { AgentMessages } from './agent-messages.js';
import { GroupTurns } from './group-turns.js';
import type { TurnOptions } from './turn-options.js';
import { isOasisAvailable } from './oasis-browser.js';
import { evaluateProactiveDecisionGate, inferBotProactivePersona, ProactiveEngine } from './proactive.js';
import { PromptAssembler, type PromptRole } from './prompt-assembler.js';
import { sortToolsDeterministically } from './providers/canonical-json.js';
import { isInputTokenLimitError, ProviderError } from './providers/index.js';
import { stripThinkTagBlocks, ThinkTagSplitter } from './providers/think-tag-filter.js';
import type { ChatMessage, FetchLike, ReasoningOrigin, ThinkingBlock, ToolCall, Usage } from './providers/types.js';
import type { ModelRouter } from './router.js';
import type { AutomationScheduler } from './scheduler.js';
import { ToolRunner, type ToolExecutionResult } from './tools.js';
import {
  BackgroundWorkWatchdog,
  describeInterruptedWork,
  PendingWorkLedger,
  type PendingWorkEntry,
} from './turn-continuity.js';
import {
  containsOnlyInvisibleNonWhitespace,
  shouldBufferSilentPrefix,
  hasVisibleText,
  isExplicitSilentReply,
  isSilentSentinelText,
  stripLeadingBlankOrInvisible,
} from '../util/silent-reply.js';
import {
  ContextObservations,
  classifyPrefixCacheStatus,
  type PrefixBreakReason,
  type RequestFingerprint,
} from './context-observations.js';
import { WorkerActivity, VoiceActivity } from './worker-activity.js';
import { WebhookDispatcher, type WebhookEventName } from './webhooks.js';
import { ToolResultPublisher } from './tool-results.js';
import { TurnAttachments, type VisionFrame, type AttachmentReader } from './turn-attachments.js';
import { ChatHistory } from './chat-history.js';
import { SummaryStreams } from './summary-streams.js';
import { ApprovalCoordinator } from './approval-coordinator.js';
import { resolvePromptCacheRetentionMs } from './prompt-retention.js';
import { WorkerCompletion } from './worker-completion.js';
import { backgroundCompletionNotice, publishBackgroundActivity } from './background-completion.js';
import { WorkerLoop } from './worker-loop.js';
import { WorkerDelegation } from './worker-delegation.js';
import { ScreenIntelligence } from './screen-intelligence.js';
import { VoiceBridge } from './voice-bridge.js';
import { ContextMaintenance } from './context-maintenance.js';
import { createAgentToolHooks } from './agent-tool-hooks.js';
import { runSidecarQuickReply } from './sidecar-reply.js';
import { finishBotTurn } from './turn-completion.js';
import { TurnDelivery, isUserVoiceHabitCandidate } from './turn-delivery.js';
import { applyDispatchHint } from './turn-dispatch-hint.js';
import { appendToolFeedback, recentToolSteps } from './turn-tool-feedback.js';
import { createStepTools } from './turn-step-tools.js';
import { createTurnToolBatch, type TurnToolBatchDeps, type TurnToolResult } from './turn-tool-batch.js';
import { runMaxStepsWrapUp } from './turn-wrap-up.js';

export type { PrefixCacheStatus, PrefixBreakReason, WorkerContextSnapshot } from './context-observations.js';
export type { AttachmentReader } from './turn-attachments.js';
export { computeActiveTranscriptWindow } from './chat-history.js';
export { WEBHOOK_EVENT_NAMES, validateWebhookTargetUrl, deliverOutboundWebhook, type WebhookEventName } from './webhooks.js';
export { stablePrefixMessageDigest } from './context-planner.js';

export { isSilentSentinelText };

const ESTIMATED_IMAGE_TOKENS = 1000;
const CUA_MIDTURN_SWITCH_MAX_WARM_TOKENS = 64_000;

export function isAgentGoneForeignKeyError(err: unknown): boolean {
  if (!err) return false;
  const rec = typeof err === 'object' ? (err as { code?: unknown; message?: unknown }) : null;
  const code = typeof rec?.code === 'string' ? rec.code : '';
  const message = err instanceof Error ? err.message : String(rec?.message ?? err);
  return code === 'SQLITE_CONSTRAINT_FOREIGNKEY' || message.includes('SQLITE_CONSTRAINT_FOREIGNKEY');
}

export type { SendPromptInput } from './prompt-admission.js';

export { isUserVoiceHabitCandidate, stripVoiceEchoWrapper, stripVoiceProsodyTagsForDedupe, isLongTaskToolName } from './turn-delivery.js';

export const LOCAL_ONBOARDING_KICKSTART_PROMPT = [
  '[首次启动] 这是你的第一轮对话。用户刚刚创建了你，还没有发送消息；这条提示只是让你主动开场，不要在回复中提及或复述它。',
  '请主动向用户打招呼并开启对话：先用简短自然的中文问候（你的名称和简介已在上方 Bot profile 中，不要照本宣科地背诵），也不要为了确认配置去读取 profile 文件。',
  '如果上方 Bot profile 没有具体任务说明（Description 为空），说明用户还没交代具体事项：像自然聊天一样逐步了解他们希望你帮什么、偏好怎样的工作方式和表达风格、常用资料或工作区在哪里；每次只问最关键的一个问题，不要做成问卷表单。一旦用户给出真实任务，就停止寒暄并直接开始执行。',
  '如果上方 Bot profile 的 Description 已经给出了明确的具体任务，就把它当作用户创建你来做的事：跳过引导提问，先简短说明你将立即着手处理，然后马上开始执行，并在拿到结果或需要确认时第一时间发给用户。',
  '不要罗列你的工具列表，也不要向用户复述这些内部说明。如果后续任务需要连接外部服务，先按当前已配置的能力处理，或引导用户在本地设置中配置，不要凭空编造外部连接链接。',
  '直接回复简短自然的问候；如果需要提供选项，可以调用 emit_widget（问题放在 prompt）。不要提及这条首次启动提示或你收到了引导指令。',
  '发送问候后请直接结束本轮，不要在工具返回后再额外输出纯文本回复。',
].join('\n');

export class AgentKernel {
  private readonly observations = new ContextObservations();
  private readonly voiceActivity = new VoiceActivity();
  private readonly workerActivity = new WorkerActivity();
  private readonly webhooks: WebhookDispatcher;
  private readonly results: ToolResultPublisher;
  private readonly turnAttachments: TurnAttachments;
  private readonly history: ChatHistory;
  private readonly summaries: SummaryStreams;
  private readonly approvals: ApprovalCoordinator;
  private readonly workerCompletion: WorkerCompletion;
  private readonly workerLoop: WorkerLoop;
  private readonly delegation: WorkerDelegation;
  private readonly screens: ScreenIntelligence;
  private readonly voice: VoiceBridge;
  private readonly maintenance: ContextMaintenance;
  private readonly agentMessages: AgentMessages;
  private readonly groupTurns: GroupTurns;
  private readonly toolBatchDeps: TurnToolBatchDeps;

  // Preserve the existing diagnostics and test hooks without shadow copies.
  private get lastObservedContext() { return this.observations.lastObservedContext; }
  private get lastStickyWorkerByConv() { return this.workerActivity.lastStickyWorkerByConv; }
  private get subagentLiveActivity() { return this.workerActivity.subagentLiveActivity; }
  private get pendingSubagentApprovals() { return this.approvals.pendingSubagentApprovals; }

  private readonly turns = new TurnLifecycle(() => {
    this.trimPrefixCaches();
    this.compactTimestamps.trim();
  });
  private readonly compactTimestamps = new CompactionHistory((id) => this.turns.busy(id));
  private autoOnboardingEnabled = false;
  private readonly onboardingInFlight = new Set<string>();
  private static readonly MAX_SENT_PREFIX_CACHE_ENTRIES = 64;
  private static readonly MAX_REQUEST_FINGERPRINT_ENTRIES = 128;
  private readonly sentPrefixStates = new Map<string, SentPrefixState>();
  private readonly lastRequestFingerprints = new Map<string, RequestFingerprint>();
  private readonly onboardingSuppressed = new Set<string>();
  private readonly onboardingScheduledOnce = new Set<string>();
  readonly tools: ToolRunner;
  readonly prompts: PromptAssembler;
  readonly compactor: AutoCompactionController;
  readonly groupOrchestrator: GroupOrchestrator;
  readonly proactive: ProactiveEngine;
  readonly subagents: SubagentRuntime;
  readonly summarizer: SummarizationOrchestrator;
  readonly approvalExpiry: ApprovalExpirySweeper;
  readonly pendingBatches: PendingToolBatchStore;
  readonly checkpointWrites: FireAndForgetCheckpointWrites;
  readonly contextCacheTracker: ContextCacheTracker;
  readonly pendingWorkLedger: PendingWorkLedger;
  readonly toolJournal: ToolExecutionJournal;
  readonly turnSteer: TurnSteerController;
  readonly backgroundWatchdog: BackgroundWorkWatchdog;
  readonly toolSpills: ToolSpillStore;
  readonly backgroundJobs: BackgroundJobManager;
  readonly shellSessions: PersistentShellTracker;
  readonly planMode: PlanModeManager;
  readonly workingState: WorkingStateProjector;
  readonly memoryEngine: HybridMemoryEngine;
  readonly memoryManager: MemoryRuntimeManager;
  readonly memoryExtractor: MemoryExtractionController;
  readonly memoryScheduler: MemoryLifecycleScheduler;
  readonly fsGuard: FileObservationGuard;
  readonly idleCompaction: IdleCompactionScheduler;
  readonly modelObserver: ModelObservationRecorder;
  readonly tracer: SpanCollector;
  readonly workerResourceLock = new WorkerResourceLock();
  private readonly goalContinuationTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly pendingSidecars = new Set<Promise<void>>();
  private readonly autoReviewCache = new Map<string, AutoReviewCacheEntry>();

  constructor(
    private readonly db: HostDatabase,
    private readonly bus: EventBus,
    private readonly router: ModelRouter,
    private readonly boxManager: BoxManager,
    private readonly connectors?: ConnectorsManager,
    private readonly cuaRelay?: CuaRelay,
    private readonly attachments?: AttachmentReader,
    private readonly webhookFetchImpl?: FetchLike,
    private readonly push?: PushDispatcher,
  ) {
    this.prompts = new PromptAssembler(db);
    this.summarizer = new SummarizationOrchestrator();
    this.pendingBatches = new PendingToolBatchStore();
    this.approvalExpiry = new ApprovalExpirySweeper({
      listPending: () => {
        if (!db.db.open) return [];
        try {
          db.reconcileStaleApprovalActivities();
        } catch {
          // best-effort stale inbox reconciliation
        }
        return db.db
          .prepare(
            'SELECT agent_id AS agentId, entry_id AS entryId, expires_at_ms AS expiresAtMs FROM approvals WHERE status = ? ORDER BY created_at_ms ASC',
          )
          .all('pending') as Array<{ agentId: string; entryId: string; expiresAtMs: number | null }>;
      },
      expire: (agentId, entryId) => this.resolveApproval({ agentId, entryId, decision: 'expire' }),
    });
    this.checkpointWrites = new FireAndForgetCheckpointWrites();
    this.contextCacheTracker = new ContextCacheTracker();
    this.pendingWorkLedger = new PendingWorkLedger(db);
    this.toolJournal = new ToolExecutionJournal(db);
    this.turnSteer = new TurnSteerController();
    this.toolSpills = new ToolSpillStore(path.join(db.dataDir, 'tool-spills'));
    this.shellSessions = new PersistentShellTracker();
    this.planMode = new PlanModeManager(db);
    this.workingState = new WorkingStateProjector(db);
    this.memoryEngine = new HybridMemoryEngine(db);
    this.memoryManager = new MemoryRuntimeManager({
      db,
      bus,
      pluginEngine: getPluginEngine(db),
      connectorsManager: connectors,
      getVaultPlaintexts: (uid, aid) => {
        try {
          return getDecryptedEnvForAgent(this.db, uid, aid).plaintexts;
        } catch {
          return [];
        }
      },
      fetchImpl: webhookFetchImpl ? (input, init) => webhookFetchImpl(String(input), init ?? {}) : undefined,
    });
    this.memoryExtractor = new MemoryExtractionController({
      db,
      bus,
      memoryEngine: this.memoryEngine,
      memoryManager: this.memoryManager,
      streamMemoryLlmFn: (p) => this.summaries.streamMemoryText(p),
      isDemoLlmMode: () => this.isDemoLlmMode(),
      getVaultPlaintexts: (uid, aid) => {
        try {
          return getDecryptedEnvForAgent(this.db, uid, aid).plaintexts;
        } catch {
          return [];
        }
      },
      fetchImpl: webhookFetchImpl ? (input, init) => webhookFetchImpl(String(input), init ?? {}) : undefined,
    });
    this.memoryScheduler = new MemoryLifecycleScheduler(this.memoryExtractor);
    this.fsGuard = new FileObservationGuard();
    this.modelObserver = new ModelObservationRecorder(db.dataDir);
    this.tracer = new SpanCollector();
    const idleTtlEnvRaw = Number(process.env.ROKBOT_IDLE_COMPACTION_TTL_MS ?? '');
    const idleTtlOverrideMs =
      Number.isFinite(idleTtlEnvRaw) && idleTtlEnvRaw > 0 ? Math.max(1_000, Math.floor(idleTtlEnvRaw)) : null;
    const idlePollEnvRaw = Number(process.env.ROKBOT_IDLE_COMPACTION_POLL_MS ?? '');
    const idlePollOverrideMs =
      Number.isFinite(idlePollEnvRaw) && idlePollEnvRaw > 0 ? Math.max(250, Math.floor(idlePollEnvRaw)) : null;
    this.idleCompaction = new IdleCompactionScheduler(
      {
        isRunning: (agentId) => this.turns.busy(agentId),
        getContextWindowTokens: (agentId) => {
          const candidate = this.router.resolveCandidates(agentId)[0];
          return autoCompactionThreshold(candidate) === 0 ? null : candidate?.contextWindowTokens ?? 128_000;
        },
        getMinIdleMs: (agentId) => {
          if (idleTtlOverrideMs !== null) return idleTtlOverrideMs;
          const cand = this.router.resolveCandidates(agentId)[0];
          const apiFormat = cand?.provider?.apiFormat ?? cand?.providerConfig?.apiFormat ?? '';
          const retentionMs = resolvePromptCacheRetentionMs(apiFormat, cand?.model ?? '');
          if (retentionMs >= 60 * 60_000) return retentionMs + 5 * 60_000;
          if (retentionMs >= 50 * 60_000) return 65 * 60_000;
          return 5 * 60_000;
        },
        hasMicroCompactableBloat: (agentId) => hasMicroCompactableBloat(this.db, agentId),
        compactAgent: async (agentId, estimatedTokens) => {
          const rec = this.db.getAgentRecord(agentId);
          if (!rec || !this.db.db.open || autoCompactionThreshold(this.router.resolveCandidates(agentId)[0]) === 0) return false;
          const micro = microCompactTranscript({
            db: this.db,
            spillStore: this.toolSpills,
            agentId,
          });
          if (micro.compacted) {
            this.invalidateSentPrefixState(agentId);
            this.observations.lastMicroCompactionByAgent.set(agentId, {
              atMs: Date.now(),
              compactedEntries: micro.compactedEntries,
              savedChars: micro.savedChars,
              estimatedSavedTokens: micro.estimatedSavedTokens,
            });
          }
          const remainingEstimated = Math.max(0, estimatedTokens - micro.estimatedSavedTokens);
          await this.memoryExtractor.flushBeforeCompaction(agentId);
          const candidate = this.router.resolveCandidates(agentId)[0];
          if (autoCompactionThreshold(candidate) === 0) return micro.compacted;
          const win = candidate?.contextWindowTokens ?? 128_000;
          const res =
            remainingEstimated >= Math.floor(win * 0.5)
              ? this.compactor.compactIfNeeded({
                  agentId,
                  ownerUserId: rec.ownerUserId,
                  estimatedTokens: remainingEstimated,
                  summaryThresholdTokens: Math.floor(win * 0.5),
                })
              : { compacted: false };
          if (res.compacted) this.invalidateSentPrefixState(agentId);
          const compactedWorkers = await this.compactIdleWorkersForAgent(agentId, 65).catch(() => 0);
          return micro.compacted || res.compacted || compactedWorkers > 0;
        },
      },
      {
        ...(idleTtlOverrideMs !== null ? { idleMs: Math.min(5 * 60_000, idleTtlOverrideMs) } : {}),
        ...(idlePollOverrideMs !== null ? { pollIntervalMs: idlePollOverrideMs } : {}),
      },
    );
    this.backgroundJobs = new BackgroundJobManager({
      spillStore: this.toolSpills,
      onJobExited: (job) => {
        if (!this.db.db.open || this.pendingWorkLedger.shuttingDown) return;
        const conv = this.db.getAgentRecord(job.agentId);
        if (!conv) return;
        publishBackgroundActivity(this.db, this.bus, conv.ownerUserId, job);
        this.syncActiveProgress(job.agentId, { publish: true });
        if (job.status === 'completed' || job.status === 'failed' || job.status === 'timed_out') {
          const wakeupNotice = backgroundCompletionNotice(this.backgroundJobs, job);
          void this.runHiddenTurn(job.agentId, conv.ownerUserId, wakeupNotice, {
            role: 'parent', contextNotice: true, backgroundJobId: job.jobId,
          }).catch(() => undefined);
        }
      },
    });
    this.backgroundWatchdog = new BackgroundWorkWatchdog(
      this.pendingWorkLedger,
      (entry, idleMs, elapsedMs) => {
        if (!this.db.db.open || this.pendingWorkLedger.shuttingDown) return;
        const conv = this.db.getAgentRecord(entry.agentId);
        if (!conv) return;
        const notice = describeInterruptedWork(entry, { type: 'stall', idleMs, elapsedMs });
        const stallAct = this.db.createActivityItem({
          userId: conv.ownerUserId,
          agentId: entry.agentId,
          kind: 'subagent-stalled',
          title: `Background task stalled (${entry.subagentType ?? entry.kind})`,
          body: notice.slice(0, 300),
          payload: { workId: entry.workId, kind: entry.kind, idleMs, elapsedMs },
        });
        this.bus.publish(
          'activity-inbox',
          { action: 'created', itemId: stallAct.id, agentId: entry.agentId },
          { ownerUserId: conv.ownerUserId, agentId: entry.agentId },
        );
        void this.runHiddenTurn(entry.agentId, conv.ownerUserId, notice, {
          role: 'parent',
          ...(entry.speakerIds ? { groupSpeakerIds: entry.speakerIds } : {}),
        });
      },
    );
    this.compactor = new AutoCompactionController(db, bus, this.summarizer);
    this.subagents = new SubagentRuntime({
      onSettled: (record, outcome) => this.workerCompletion.settle(record, outcome),
    });
    this.workerCompletion = new WorkerCompletion({
      db, bus, subagents: this.subagents, pendingWorkLedger: this.pendingWorkLedger,
      idleCompaction: this.idleCompaction, workerResourceLock: this.workerResourceLock,
      toolSpills: this.toolSpills, observations: this.observations,
      workerActivity: this.workerActivity, voiceActivity: this.voiceActivity,
      syncActiveProgress: (...args) => this.syncActiveProgress(...args),
      runHiddenTurn: (...args) => this.runHiddenTurn(...args),
    });
    this.db.getLiveWorkersForAgent = (agentId: string) => {
      const now = Date.now();
      const runningSubs = this.subagents.listRunningForConversation(agentId, { excludeOrigin: 'voice' });
      const ledgerByWorkId = new Map(
        this.pendingWorkLedger
          .listLiveWork(agentId)
          .filter((w) => w.kind !== 'turn')
          .map((w) => [w.workId, w]),
      );
      const formatRoleLabel = (role: string): string => {
        const r = role.trim().toLowerCase();
        if (r === 'explore' || r === 'explorer') return '探索分析';
        if (r === 'coder' || r === 'coding' || r === 'engineer' || r === 'worker') return '编写与修改代码';
        if (r === 'research' || r === 'researcher') return '调研检索';
        if (r === 'reviewer' || r === 'review') return '评审检查';
        if (r === 'general' || r === 'assistant' || !r) return '处理中';
        return '处理中';
      };
      return runningSubs.map((r) => {
        const entry = ledgerByWorkId.get(r.id);
        const live = this.subagentLiveActivity.get(r.id);
        return {
          kind: 'subagent',
          workId: r.id,
          title: summarizeTaskIntent(r.prompt, 44) || r.prompt.slice(0, 120) || formatRoleLabel(r.subagentType),
          status: 'running',
          elapsedMs: Math.max(0, now - r.startedAtMs),
          toolCallCount: entry?.toolCallCount ?? r.stepsCompleted,
          lastActivity: live?.activity ?? entry?.lastActivity ?? formatRoleLabel(r.subagentType),
          stalled: false,
          ...(r.model ? { model: r.model } : {}),
          startedAtMs: r.startedAtMs,
          background: r.background,
        };
      });
    };
    this.db.getLiveBackgroundJobsForAgent = (agentId: string) =>
      this.backgroundJobs.listJobs(agentId);
    this.db.getLiveStepForAgent = (agentId: string) => {
      const snap = this.turnSteer.getTurnSnapshot(agentId);
      if (!snap?.activeTool) return null;
      return {
        stepIndex: Math.max(1, snap.activeTool.stepIndex),
        toolName: snap.activeTool.toolName,
        ...(snap.activeTool.detail ? { detail: snap.activeTool.detail } : {}),
        label:
          snap.activeTool.label ||
          formatSemanticToolStep(snap.activeTool.toolName, undefined, 'zh'),
        ...(snap.taskSummary ? { taskSummary: snap.taskSummary } : {}),
        startedAtMs: snap.activeTool.startedAtMs,
      };
    };
    this.groupOrchestrator = new GroupOrchestrator(db);
    this.agentMessages = new AgentMessages({
      db, bus, turns: this.turns,
      runHiddenTurn: (...args) => this.runHiddenTurn(...args),
      runFollowUpTurn: (...args) => this.runFollowUpTurn(...args),
    });
    this.groupTurns = new GroupTurns({
      db, router, groupOrchestrator: this.groupOrchestrator, turns: this.turns,
      pendingWorkLedger: this.pendingWorkLedger,
      isDemoLlmMode: () => this.isDemoLlmMode(),
      runBotLoop: (...args) => this.runBotLoop(...args),
      executeTurn: (...args) => this.executeTurn(...args),
    });
    this.proactive = new ProactiveEngine(db);
    this.proactive.setTriggerHandler(async (agentId, userId, promptHint) => {
      await this.runHiddenTurn(agentId, userId, promptHint, { role: 'parent' });
      await this.drainAgent(agentId);
    });
    this.proactive.setDecisionGate(async (ctx) => {
      if (this.isDemoLlmMode()) return null;
      const gate = await this.router.resolveDecisionProvider({ scenario: 'decisionGate' }).catch(() => null);
      if (!gate || gate.provider.kind === 'openai-moderation') return null;
      const res = await evaluateProactiveDecisionGate(gate.provider, ctx);
      this.router.recordDecisionLog({
        agentId: ctx.agentId,
        scenario: 'proactiveGate',
        providerId: gate.providerId,
        model: gate.model,
        ok: res.decision !== null,
        label: res.decision,
        ...(res.latencyMs !== undefined ? { latencyMs: res.latencyMs } : {}),
      });
      return res.decision;
    });
    this.tools = new ToolRunner(
      db,
      boxManager,
      connectors,
      cuaRelay,
      (params) => this.sendAgentMessage(params),
      {
        fetchImpl: webhookFetchImpl ? (input, init) => webhookFetchImpl(String(input), init ?? {}) : undefined,
        sendToUserFn: ({ agentId, userId, content, requestId, author, replyTo }) => {
          const rawCleaned = stripThinkTagBlocks(content);
          if (!hasVisibleText(rawCleaned)) {
            if (containsOnlyInvisibleNonWhitespace(rawCleaned)) {
              return { ok: true, suppressedSilent: true, endTurn: true };
            }
            return { ok: false, error: 'content is empty after removing thinking blocks' };
          }
          if (isSilentSentinelText(rawCleaned)) {
            return { ok: true, suppressedSilent: true, endTurn: true };
          }
          const cleaned = stripLeadingBlankOrInvisible(rawCleaned).trim();
          const ag = this.db.getAgentRecord(agentId);
          const ownerId = ag?.ownerUserId ?? userId;
          const entry = this.db.appendTranscriptEntry(agentId, {
            kind: 'send-message',
            id: `send-${uuid().slice(0, 12)}`,
            streaming: false,
            ...(requestId ? { requestId } : {}),
            ...(author ? { author } : {}),
            ...(replyTo ? { replyTo } : {}),
            message: { type: 'text', content: cleaned },
            timestampMs: Date.now(),
          });
          this.bus.publish('transcript', { type: 'appended', agentId, entry }, { ownerUserId: ownerId, agentId });
          return { ok: true, entryId: entry.id };
        },
        onTasksChanged: (agentId) => {
          this.db.recomputeActiveProgress(agentId);
          const ag = this.db.getAgentRecord(agentId);
          if (ag) {
            this.bus.publish(
              'agent-upserted',
              { activeAgentId: agentId, agent: this.db.toAgentSummary(ag, false) },
              { ownerUserId: ag.ownerUserId, agentId },
            );
          }
        },
        runSubagentFn: (params) => this.runSubagent(params),
        spawnBackgroundSubagentFn: (params) => this.spawnBackgroundSubagent(params),
        awaitSubagentFn: (subagentId, timeoutMs, parentAgentId) =>
          this.awaitSubagent(subagentId, timeoutMs, parentAgentId, { suppressWakeup: true }),
        steerSubagentFn: (subagentId, message, parentAgentId) => this.steerSubagent(subagentId, message, parentAgentId),
        stopSubagentFn: (subagentId, reason, parentAgentId) => this.stopSubagent(subagentId, reason, parentAgentId),
        listSubagentsFn: (parentAgentId) => this.listSubagents(parentAgentId),
        messageSubagentFn: (params) => this.messageSubagent(params),
        dispatchWorkerTaskFn: (params) => this.dispatchWorkerTask(params),
        checkWorkerStatusFn: (params) => this.checkWorkerStatus(params),
        messageWorkerFn: (params) => this.messageWorker(params),
        cancelWorkerFn: (params) => this.cancelWorker(params),
        runRalphLoopFn: (params) => this.runRalphLoop(params),
        toolSpills: this.toolSpills,
        backgroundJobs: this.backgroundJobs,
        getExecutionMode: (agentId, userId) => this.resolveAgentExecutionMode(userId, agentId),
        shellSessions: this.shellSessions,
        planMode: this.planMode,
        workingState: this.workingState,
        memoryExtractor: this.memoryExtractor,
        memoryManager: this.memoryManager,
        fsGuard: this.fsGuard,
        onMemoryUpdated: (evt) => {
          this.bus.publish(
            'memory-updated',
            { agentId: evt.agentId, userId: evt.userId, scope: evt.scope, action: evt.action },
            { ownerUserId: evt.userId, agentId: evt.agentId },
          );
        },
        runWorkflowFn: (params) => this.runWorkflow(params),
        activateDeferredToolsFn: (convId, names) => this.history.activateDeferredTools(convId, names),
        getActivatedDeferredToolsFn: (convId) => this.history.getEffectiveActivatedTools(convId),
        onGoalUpdated: (agentId) => {
          const goal = this.db.getAgentGoal(agentId);
          if (!goal || goal.status !== 'active') {
            this.cancelScheduledGoalRound(agentId);
          }
          this.syncActiveProgress(agentId, { publish: true });
        },
        onProgressStateChanged: (agentId) => {
          this.syncActiveProgress(agentId, { publish: true });
        },
        onSkillReview: (agentId, reviewId) => {
          const ag = this.db.getAgentRecord(agentId);
          const sr = this.db.db
            .prepare('SELECT skill_name, reason, description, skill_id FROM skill_reviews WHERE id = ?')
            .get(reviewId) as
            | { skill_name?: string; reason?: string; description?: string; skill_id?: string | null }
            | undefined;
          let isGlobal = false;
          if (sr?.skill_id) {
            const skRow = this.db.db
              .prepare('SELECT agent_id FROM skills WHERE id = ?')
              .get(String(sr.skill_id)) as { agent_id?: string | null } | undefined;
            isGlobal = Boolean(skRow && skRow.agent_id == null);
          }
          const scope = isGlobal ? 'global' : 'agent';
          this.bus.publish(
            'skills-review',
            { agentId, reviewId, status: 'pending', isGlobal, scope },
            { ownerUserId: ag?.ownerUserId, agentId },
          );
          if (ag?.ownerUserId) {
            const skillName = sr?.skill_name ? String(sr.skill_name) : 'Skill';
            const actItem = this.db.createActivityItem({
              userId: ag.ownerUserId,
              agentId,
              kind: 'skills-review',
              title: isGlobal ? `[Global] Skill review pending: ${skillName}` : `Skill review pending: ${skillName}`,
              body: String(sr?.reason || sr?.description || 'Skill proposal awaiting review'),
              payload: { reviewId, skillId: sr?.skill_id ?? null, isGlobal, scope },
            });
            this.bus.publish(
              'activity-inbox',
              { action: 'created', itemId: actItem.id, agentId },
              { ownerUserId: ag.ownerUserId, agentId },
            );
          }
        },
        onCanvasUpdated: ({ agentId, userId, canvasId, title, version, visibility, updatedAtMs }) => {
          const ag = this.db.getAgentRecord(agentId);
          const ownerUserId = ag?.ownerUserId ?? userId;
          this.bus.publish(
            'task-progress',
            {
              agentId,
              snapshot: this.db.getAgentProgressSnapshot(agentId),
              canvasUpdated: { id: canvasId, title, version, visibility, updatedAtMs },
            },
            { ownerUserId, agentId },
          );
        },
        ...createAgentToolHooks({
          db, bus, boxManager,
          resetAgentRuntime: (...args) => this.resetAgentRuntime(...args),
          interruptAgentRun: (...args) => this.interruptAgentRun(...args),
          scheduleOnboarding: (...args) => this.scheduleOnboarding(...args),
        }),
        postToGroupFn: ({ fromAgentId, userId, groupId, message, triggerReplies, replyTo, conversationAgentId }) => {
          const groupRec = this.db.canUserAccessAgent(userId, 'member', groupId);
          if (!groupRec || !groupRec.isGroup) {
            return { ok: false, error: `Group not found or inaccessible: ${groupId}` };
          }
          const sender = this.db.getAgentRecord(fromAgentId);
          const entry = this.agentMessages.appendGroupPost(groupRec, { id: fromAgentId, name: sender?.name ?? fromAgentId }, message, replyTo);
          // During its own turn in this group, the members a post mentions are woken by that turn.
          const inOwnTurn = conversationAgentId === groupId && !!this.turns.current(groupId);
          if (triggerReplies && !inOwnTurn) {
            void this.runHiddenTurn(groupId, userId, `[Message from ${sender?.name ?? fromAgentId}]: ${message}`, {
              groupSpeakerIds: this.groupOrchestrator.selectRepliers(groupRec, fromAgentId, message).map((m) => m.id),
            });
          }
          return { ok: true, entryId: entry.id };
        },
        onSkillsChanged: (agentId, ownerUserId) => {
          const ag = this.db.getAgentRecord(agentId);
          if (ag) {
            this.bus.publish(
              'agent-upserted',
              { activeAgentId: agentId, agent: this.db.toAgentSummary(ag, false) },
              { ownerUserId, agentId },
            );
          }
        },
        getModelSummaryLabel: (agentId) => {
          const c = this.router.resolveCandidates(agentId)[0];
          return c ? `${c.providerId}/${c.model}` : 'default';
        },
        getPromptLocale: () => this.prompts.settingsStore.getLocale(),
        isDemoLlmMode: () => this.isDemoLlmMode(),
        onTranscriptAppended: (agentId, ownerUserId, entry) => {
          this.bus.publish(
            'transcript',
            { type: 'appended', agentId, activeAgentId: agentId, entry },
            { ownerUserId, agentId },
          );
        },
        onTranscriptUpdated: (agentId, ownerUserId, entry) => {
          this.bus.publish(
            'transcript',
            { type: 'updated', agentId, activeAgentId: agentId, entry },
            { ownerUserId, agentId },
          );
        },
      },
    );
    this.webhooks = new WebhookDispatcher({
      db, webhookFetchImpl,
    });
    this.results = new ToolResultPublisher({
      db, bus, boxManager,
    });
    this.turnAttachments = new TurnAttachments({
      db, boxManager, attachments,
    });
    this.history = new ChatHistory({
      db, router, boxManager, prompts: this.prompts, tools: this.tools, planMode: this.planMode,
      workingState: this.workingState,
      isDualBrainFrontdeskEnabled: (...args) => this.isDualBrainFrontdeskEnabled(...args),
      getSentPrefixState: (...args) => this.getSentPrefixState(...args),
      resolvePromptBoxEnv: (...args) => this.resolvePromptBoxEnv(...args),
      turnAttachments: this.turnAttachments,
    });
    this.summaries = new SummaryStreams({
      db, router,
    });
    this.approvals = new ApprovalCoordinator({
      db, bus, push, voiceActivity: this.voiceActivity, turns: this.turns, tools: this.tools,
      pendingBatches: this.pendingBatches, pendingWorkLedger: this.pendingWorkLedger,
      toolJournal: this.toolJournal, approvalExpiry: this.approvalExpiry,
      syncActiveProgress: (...args) => this.syncActiveProgress(...args),
      runHiddenTurn: (...args) => this.runHiddenTurn(...args),
      runFollowUpTurn: (...args) => this.runFollowUpTurn(...args),
      resumeAfterCard: (...args) => this.resumeAfterCard(...args),
      webhooks: this.webhooks, results: this.results,
    });
    this.toolBatchDeps = {
      db, bus, connectors, router,
      autoReviewCache: this.autoReviewCache, toolJournal: this.toolJournal, turnSteer: this.turnSteer,
      history: this.history, pendingWorkLedger: this.pendingWorkLedger, results: this.results,
      toolSpills: this.toolSpills, workingState: this.workingState,
      approvals: this.approvals, pendingBatches: this.pendingBatches,
      publishToolArtifacts: (...args) => this.publishToolArtifacts(...args),
      collectVisionFrames: (result) => this.collectVisionFrames(result),
    };
    this.workerLoop = new WorkerLoop({
      db, router, connectors, observations: this.observations, workerActivity: this.workerActivity,
      voiceActivity: this.voiceActivity, prompts: this.prompts, tools: this.tools,
      pendingWorkLedger: this.pendingWorkLedger, toolJournal: this.toolJournal, subagents: this.subagents,
      summarizer: this.summarizer, contextCacheTracker: this.contextCacheTracker, toolSpills: this.toolSpills,
      workingState: this.workingState, autoReviewCache: this.autoReviewCache,
      isDemoLlmMode: () => this.isDemoLlmMode(),
      isDualBrainFrontdeskEnabled: (...args) => this.isDualBrainFrontdeskEnabled(...args),
      getSentPrefixState: (...args) => this.getSentPrefixState(...args),
      resolvePromptBoxEnv: (...args) => this.resolvePromptBoxEnv(...args),
      syncActiveProgress: (...args) => this.syncActiveProgress(...args),
      planRequestContext: (...args) => this.planRequestContext(...args),
      results: this.results, turnAttachments: this.turnAttachments, history: this.history,
      summaries: this.summaries, approvals: this.approvals,
    });
    this.delegation = new WorkerDelegation({
      db, workerActivity: this.workerActivity, pendingWorkLedger: this.pendingWorkLedger,
      subagents: this.subagents, workerResourceLock: this.workerResourceLock, workingState: this.workingState,
      isDualBrainFrontdeskEnabled: (...args) => this.isDualBrainFrontdeskEnabled(...args),
      resolveAgentExecutionMode: (...args) => this.resolveAgentExecutionMode(...args),
      syncActiveProgress: (...args) => this.syncActiveProgress(...args),
      executeSubagentLoop: (...args) => this.executeSubagentLoop(...args),
      turnAttachments: this.turnAttachments,
    });
    this.screens = new ScreenIntelligence({
      db, router,
      isDemoLlmMode: () => this.isDemoLlmMode(),
    });
    this.voice = new VoiceBridge({
      db, router, voiceActivity: this.voiceActivity, turns: this.turns, tools: this.tools,
      subagents: this.subagents, workerResourceLock: this.workerResourceLock,
      isDemoLlmMode: () => this.isDemoLlmMode(),
      isAgentBusy: (...args) => this.isAgentBusy(...args),
      interruptAgentRun: (...args) => this.interruptAgentRun(...args),
      executeSubagentLoop: (...args) => this.executeSubagentLoop(...args),
      history: this.history, delegation: this.delegation, screens: this.screens,
    });
    this.maintenance = new ContextMaintenance({
      db, bus, router, observations: this.observations, workerActivity: this.workerActivity,
      prompts: this.prompts, tools: this.tools, subagents: this.subagents,
      workerResourceLock: this.workerResourceLock, memoryExtractor: this.memoryExtractor,
      summarizer: this.summarizer, compactTimestamps: this.compactTimestamps,
      isDemoLlmMode: () => this.isDemoLlmMode(),
      resolvePromptBoxEnv: (...args) => this.resolvePromptBoxEnv(...args),
      invalidateSentPrefixState: (...args) => this.invalidateSentPrefixState(...args),
      interruptAgentRun: (...args) => this.interruptAgentRun(...args),
      resolveAgentExecutionMode: (...args) => this.resolveAgentExecutionMode(...args),
      history: this.history, summaries: this.summaries, delegation: this.delegation,
    });
    this.db.onTaskCompleted = (agentId, task) => {
      this.emitWebhookEvent(agentId, 'task.completed', { agentId, task });
    };
  }

  setScheduler(scheduler: AutomationScheduler): void {
    this.tools.setHooks({ scheduler });
  }

  setVoiceMainThreadNoticeHandler(
    handler: (notice: {
      agentId: string;
      userId: string;
      kind: 'approval-needed' | 'task-completed' | 'task-failed';
      summary: string;
      subagentId?: string;
      origin?: 'voice' | 'main';
    }) => void,
  ): void {
    this.voiceActivity.onVoiceMainThreadNotice = handler;
  }

  isDemoLlmMode(): boolean {
    return this.router.isDemoForced() || !this.router.hasRealConfiguredKey();
  }

  isDemoVoiceRoute(agentId: string): boolean {
    return this.router.isDemoForAgent(agentId, 'voiceCall');
  }

  async stopAll(): Promise<void> {
    this.tools.abortAllVoiceSyntheses();
    this.approvalExpiry.stop();
    this.backgroundWatchdog.stop();
    this.idleCompaction.stop();
    this.memoryScheduler.stop();
    this.memoryExtractor.stop();
    this.pendingWorkLedger.shuttingDown = true;
    for (const timer of this.goalContinuationTimers.values()) {
      clearTimeout(timer);
    }
    this.goalContinuationTimers.clear();
    this.workerCompletion.stop();
    this.backgroundJobs.shutdownAll();
    this.subagents.abortAll('Host shutting down');
    const stopping = this.turns.shutdown();
    if (this.pendingSidecars.size > 0) {
      await Promise.race([
        Promise.allSettled([...this.pendingSidecars]),
        new Promise<void>((resolve) => {
          const t = setTimeout(resolve, 2000);
          t.unref?.();
        }),
      ]);
    }
    await Promise.race([
      stopping,
      new Promise<void>((resolve) => setTimeout(resolve, 5000).unref?.()),
    ]);
    await Promise.all([this.drainWebhooks(), this.pendingWorkLedger.drainMirror()]);
  }

  setAutoOnboardingEnabled(enabled: boolean): void {
    this.autoOnboardingEnabled = enabled;
  }

  suppressOnboarding(agentId: string): void {
    this.onboardingSuppressed.add(agentId);
    this.cancelOnboarding(agentId);
  }

  cancelOnboarding(agentId: string): boolean {
    if (!this.onboardingInFlight.has(agentId)) return false;
    this.onboardingInFlight.delete(agentId);
    this.turns.current(agentId)?.cancel();
    return true;
  }

  forgetOnboarding(agentId: string): void {
    this.cancelOnboarding(agentId);
    this.onboardingSuppressed.delete(agentId);
    this.onboardingScheduledOnce.delete(agentId);
  }

  scheduleOnboarding(
    agentId: string,
    userId: string,
    opts?: { force?: boolean; prompt?: string },
  ): { isIntroductionInFlight: boolean } {
    if (!opts?.force && !this.autoOnboardingEnabled) return { isIntroductionInFlight: false };
    if (this.onboardingInFlight.has(agentId)) return { isIntroductionInFlight: true };
    if (this.onboardingSuppressed.has(agentId)) return { isIntroductionInFlight: false };
    if (!opts?.force && this.onboardingScheduledOnce.has(agentId)) return { isIntroductionInFlight: false };
    const agent = this.db.getAgentRecord(agentId);
    if (!agent || agent.isGroup) return { isIntroductionInFlight: false };
    if (this.db.getTranscriptTail(agentId, undefined, 1).entries.length > 0) {
      return { isIntroductionInFlight: false };
    }
    this.onboardingScheduledOnce.add(agentId);
    this.onboardingInFlight.add(agentId);
    void this.runHiddenTurn(agentId, userId, opts?.prompt ?? LOCAL_ONBOARDING_KICKSTART_PROMPT, {
      isOnboarding: true,
    });
    return { isIntroductionInFlight: true };
  }

  /** Attempt to steer an in-flight turn for `agentId` (preempting any idle model sample). */
  steerActiveTurn(agentId: string, prompt: string): { steered: boolean; preemptedIdleSample: boolean } {
    return this.turnSteer.trySteer(agentId, { text: prompt });
  }

  sendAgentMessage(params: {
    fromAgentId: string;
    userId: string;
    toAgentId?: string;
    toAgentName?: string;
    message: string;
    fallbackContent?: string;
    dispatchTurn?: boolean;
    /** Where the sender is working; a group when it takes its turn there. */
    conversationAgentId?: string;
  }): {
    ok: boolean;
    error?: string;
    fromAgentId?: string;
    toAgentId?: string;
    senderEntryId?: string;
    recipientEntryId?: string;
    dispatched?: boolean;
  } {
    return this.agentMessages.sendAgentMessage(params);
  }

  sendPrompt(input: SendPromptInput): { accepted: true } {
    const { response: responsePayload, dispatch } = admitPrompt(this.db, this.pendingWorkLedger, input);
    if (!dispatch) return responsePayload;
    const { agent, promptText, appended, createdUserEntry, updated, now, pending: { key: pendingWorkKey } } = dispatch;
    const finishAdmitted = () => this.pendingWorkLedger.endTurn(pendingWorkKey);
    const generation = this.turns.current(input.agentId);
    const admittedWhileActive = generation && !generation.signal.aborted;
    const enqueueAdmitted = (regeneratedFromEntryId?: string) => {
      if (!this.db.db.open || this.pendingWorkLedger.shuttingDown) return;
      // A sidecar may finish classifying after a stop, fresh start or rollback.
      // Prompts admitted *after* the seal always belong to the next generation.
      if (admittedWhileActive && generation.steeringDiscarded) return finishAdmitted();
      void this.executeTurn(input.agentId, input.userId, promptText, regeneratedFromEntryId, {
        pendingWorkKey,
        ...(input.role ? { role: input.role } : {}),
      });
    };
    const steerAdmitted = () => this.turnSteer.trySteer(input.agentId, {
      text: promptText,
      ...(input.replyTo ? { replyTo: input.replyTo } : {}),
      entryId: createdUserEntry?.id,
      pendingWorkKey,
    });

    // A failed subscriber or optional habit write cannot strand a committed
    // acknowledgement. Its retry would correctly deduplicate without dispatch.
    try {
      if (updated) {
        this.bus.publish(
          'agent-upserted',
          { activeAgentId: input.agentId, agent: this.db.toAgentSummary(updated, false) },
          { ownerUserId: updated.ownerUserId, agentId: updated.id },
        );
      }

      for (const entry of appended) {
        this.bus.publish(
          'transcript',
          { type: 'appended', agentId: input.agentId, entry },
          { ownerUserId: agent.ownerUserId, agentId: agent.id },
        );
      }

      if (createdUserEntry) {
        this.emitWebhookEvent(input.agentId, 'message.created', {
          agentId: input.agentId,
          userId: input.userId,
          entryId: createdUserEntry.id,
          role: 'user',
          content: promptText.slice(0, 2000),
          timestampMs: createdUserEntry.timestampMs ?? now,
        });
      }

      if (input.recordHabit !== false && isUserVoiceHabitCandidate(promptText)) {
        const sugCfg = this.db.getJsonScope<{ learningEnabled?: boolean }>(`suggestions:${input.userId}`, {
          learningEnabled: true,
        });
        if (sugCfg.learningEnabled !== false) {
          this.db.recordSuggestionHabit(input.userId, input.agentId, promptText, 'send');
        }
      }
    } catch (err) {
      console.warn('[rokbot-host] post-admission notification failed', err instanceof Error ? err.name : 'unknown');
    }

    if (this.onboardingInFlight.has(input.agentId)) {
      this.cancelOnboarding(input.agentId);
    } else if (
      !agent.isGroup &&
      !input.attachmentPaths?.length &&
      promptText.trim().length > 0 &&
      this.turns.current(input.agentId)?.state !== 'CANCELLING' &&
      (this.turnSteer.isActive(input.agentId) || this.subagents.hasRunningSubagents(input.agentId))
    ) {
      const mainActive = this.turnSteer.isActive(input.agentId);
      const stillOwnsSlot = () => this.turns.current(input.agentId) === generation &&
        !generation?.signal.aborted && this.turnSteer.isActive(input.agentId);
      const runningWorkers = this.subagents.listRunningSubagents(input.agentId);
      const isZhPrompt = /[\u4e00-\u9fff]/.test(promptText);

      const emitStatusReply = () => {
        if (!this.db.db.open) return;
        const snap = this.turnSteer.getTurnSnapshot(input.agentId, Date.now());
        const persona = inferBotProactivePersona({
          name: agent.name,
          title: agent.title,
          description: agent.description,
          instructions: agent.instructions,
          memoryProfile: this.db.getAgentMemory(agent.id).content,
        });
        const statusText = formatPersonaStatusReply({
          snapshot: snap,
          runningWorkers: this.subagents.listRunningSubagents(input.agentId).map((w) => ({
            elapsedMs: Math.max(0, Date.now() - w.startedAtMs),
          })),
          incomingText: promptText,
          archetype: persona.archetype,
        });
        const statusEntry = this.db.appendTranscriptEntry(input.agentId, {
          kind: 'send-message',
          id: `status-${uuid().slice(0, 12)}`,
          replyTo: createdUserEntry?.id,
          streaming: false,
          message: { type: 'text', content: statusText },
          timestampMs: Date.now(),
        });
        finishAdmitted();
        this.bus.publish(
          'transcript',
          { type: 'appended', agentId: input.agentId, entry: statusEntry },
          { ownerUserId: agent.ownerUserId, agentId: input.agentId },
        );
      };

      const emitSteerAck = (kind: 'append' | 'abort-pivot', text: string) => {
        this.bus.publish(
          'steer-ack',
          {
            agentId: input.agentId,
            ...(createdUserEntry?.id ? { entryId: createdUserEntry.id } : {}),
            kind,
            text,
            timestampMs: Date.now(),
          },
          { ownerUserId: agent.ownerUserId, agentId: input.agentId },
        );
      };

      const applyAbortAndPivot = () => {
        if (stillOwnsSlot()) {
          if (isPureStopOnlyMessage(promptText)) {
            finishAdmitted();
            this.interruptAgentRun(input.agentId, { discardSteers: true });
            emitSteerAck('abort-pivot', isZhPrompt ? '已停止。' : 'Stopped.');
            return true;
          }
          steerAdmitted();
          this.turnSteer.pivot(input.agentId);
          emitSteerAck(
            'abort-pivot',
            isZhPrompt ? '好的，正在中止当前步骤并切换…' : 'Got it — stopping the current step and pivoting…',
          );
          return true;
        }
        const liveNonVoiceWorkers = this.subagents.listRunningForConversation(input.agentId, { excludeOrigin: 'voice' });
        if (liveNonVoiceWorkers.length > 0) {
          for (const w of liveNonVoiceWorkers) {
            this.subagents.abortSubagent(w.id, 'user abort-and-pivot');
          }
          emitSteerAck(
            'abort-pivot',
            isZhPrompt ? '好的，我先停掉手头这步…' : 'Got it — stopping this step now…',
          );
          if (isPureStopOnlyMessage(promptText)) {
            finishAdmitted();
            this.syncActiveProgress(input.agentId, { publish: true });
            if (!this.subagents.hasRunningForConversation(input.agentId, { excludeOrigin: 'voice' })) {
              const settledRec = this.db.updateAgentFields(input.agentId, { isRunning: false });
              if (settledRec) {
                this.bus.publish(
                  'agent-upserted',
                  { activeAgentId: input.agentId, agent: this.db.toAgentSummary(settledRec, false) },
                  { ownerUserId: settledRec.ownerUserId, agentId: input.agentId },
                );
              }
            }
            return true;
          }
          // User included a pivot/new instruction (e.g. "停一下，改成查 B") — fall through to enqueue a new turn.
          return false;
        }
        return false;
      };

      // 0ms deterministic fast paths
      if (isStatusCheckMessage(promptText)) {
        emitStatusReply();
        return responsePayload;
      }
      if (isCancelOrRedirectToolMessage(promptText)) {
        if (applyAbortAndPivot()) return responsePayload;
      }

      if (mainActive) {
        const activeMode = this.resolveAgentExecutionMode(input.userId, input.agentId);
        const spawnParallelNewTask = () => {
          if (!this.db.db.open) return;
          if (activeMode === 'single') {
            enqueueAdmitted();
            emitSteerAck(
              'append',
              isZhPrompt ? '收到，我这就顺手帮你处理' : 'Got it — taking care of this right away',
            );
            return;
          }
          void this.dispatchWorkerTask({
            parentAgentId: input.agentId,
            conversationAgentId: input.agentId,
            userId: input.userId,
            prompt: this.appendReplyToPrompt(input.agentId, promptText, input.replyTo),
            subagentType: 'generalPurpose',
            fork: activeMode === 'adaptive',
            background: true,
          }).then((result) => {
            // The worker now owns its own pending record. Explicit refusal can
            // safely fall back to a queued turn. An uncertain launch cannot.
            if (result.ok) finishAdmitted();
            else if (this.db.db.open && !this.pendingWorkLedger.shuttingDown) enqueueAdmitted();
          }).catch(() => undefined);
          emitSteerAck(
            'append',
            isZhPrompt ? '已并行开始处理，完成后自动汇报' : 'Started in parallel — I will report back once finished',
          );
        };

        const hasDecisionGate =
          !this.isDemoLlmMode() &&
          Boolean(this.db.getModelConfigRow().config.scenarioRoutes?.decisionGate?.profileId);

        if (!hasDecisionGate) {
          if (activeMode !== 'single' && isIndependentNewTaskHeuristic(promptText)) {
            spawnParallelNewTask();
            return responsePayload;
          }
          if (!this.isDemoLlmMode() && isUnrelatedChatMessage(promptText)) {
            const sidePromise = (async () => {
              let ok = false;
              try {
                ok = await this.runSidecarQuickReply(agent, input.userId, promptText, generation?.signal, undefined, input.replyTo);
              } catch {
                ok = false;
              }
              if (ok) return finishAdmitted();
              if (stillOwnsSlot()) {
                steerAdmitted();
                emitSteerAck('append', isZhPrompt ? '已收到，将在下一步处理' : 'Received — applying next step');
              } else {
                enqueueAdmitted(createdUserEntry?.id);
              }
            })();
            this.pendingSidecars.add(sidePromise);
            void sidePromise.finally(() => this.pendingSidecars.delete(sidePromise));
            return responsePayload;
          }
          const steerRes = steerAdmitted();
          if (steerRes.steered) {
            emitSteerAck('append', isZhPrompt ? '已收到，将在下一步处理' : 'Received — applying next step');
            return responsePayload;
          }
        } else {
          const snap = this.turnSteer.getTurnSnapshot(input.agentId, Date.now());
          const activeTaskSummary = (() => {
            if (runningWorkers.length > 0 && runningWorkers[0]?.prompt) {
              return runningWorkers[0].prompt.slice(0, 300);
            }
            const recent = this.db.getTranscriptTail(input.agentId, undefined, 16).entries;
            for (let ri = recent.length - 1; ri >= 0; ri--) {
              const e = recent[ri]!;
              if (
                e.kind === 'message' &&
                (e as { role?: string }).role === 'user' &&
                e.id !== createdUserEntry?.id
              ) {
                const c = String((e as { content?: string }).content ?? '').trim();
                if (c) return c.slice(0, 300);
              }
            }
            return undefined;
          })();
          const sidePromise = (async () => {
            try {
              const gate = await this.router.resolveDecisionProvider({ scenario: 'decisionGate' }).catch(() => null);
              const cls = await classifyRunningTurnInterjection({
                incomingText: promptText,
                ...(activeTaskSummary ? { activeTaskSummary } : {}),
                activeToolName: snap?.activeTool?.toolName,
                decisionProvider: gate?.provider ?? null,
                timeoutMs: 1200,
                signal: generation?.signal,
              });
              if (!this.db.db.open || this.pendingWorkLedger.shuttingDown) return;
              if (!stillOwnsSlot()) {
                enqueueAdmitted();
                return;
              }
              if (gate && cls.source === 'decision') {
                this.router.recordDecisionLog({
                  agentId: input.agentId,
                  userId: input.userId,
                  scenario: 'runningInterjection',
                  providerId: gate.providerId,
                  model: gate.model,
                  ok: true,
                  label: cls.kind,
                  ...(cls.latencyMs !== undefined ? { latencyMs: cls.latencyMs } : {}),
                  ...(cls.usage ? { usage: cls.usage } : {}),
                });
              }
              if (cls.kind === 'NEW_TASK') {
                spawnParallelNewTask();
                return;
              }
              if (cls.kind === 'STATUS_CHECK') {
                emitStatusReply();
                return;
              }
              if (cls.kind === 'ABORT_AND_PIVOT') {
                if (applyAbortAndPivot()) return;
              }
              if (cls.kind === 'UNRELATED_CHAT') {
                const ok = await this.runSidecarQuickReply(
                  agent,
                  input.userId,
                  promptText,
                  generation?.signal,
                  undefined,
                  input.replyTo,
                );
                if (ok) return finishAdmitted();
              }
              if (stillOwnsSlot()) {
                steerAdmitted();
                emitSteerAck('append', isZhPrompt ? '已收到，将在下一步处理' : 'Received — applying next step');
                return;
              }
              if (!this.db.db.open) return;
              enqueueAdmitted();
            } catch {
              if (!this.db.db.open || this.pendingWorkLedger.shuttingDown) return;
              if (stillOwnsSlot() && steerAdmitted().steered) {
                emitSteerAck('append', isZhPrompt ? '已收到，将在下一步处理' : 'Received — applying next step');
              } else enqueueAdmitted();
            }
          })();
          this.pendingSidecars.add(sidePromise);
          void sidePromise.finally(() => this.pendingSidecars.delete(sidePromise));
          return responsePayload;
        }
      }
    }

    enqueueAdmitted();
    return responsePayload;
  }

  /** Enqueues a turn without appending a new user message (used by editMessage rerun and regenerateMessage). */
  runFollowUpTurn(
    agentId: string,
    userId: string,
    promptText: string,
    opts: { regeneratedFromEntryId?: string; preserveUnread?: boolean; groupSpeakerIds?: string[] } = {},
  ): void {
    const pendingApprovalEntryId = this.approvals.latestPendingApprovalEntryId(agentId);
    const updated = this.db.updateAgentFields(agentId, {
      isRunning: true,
      ...(opts.preserveUnread ? {} : { hasUnread: false, unreadCount: 0 }),
      awaitingUserResponse: pendingApprovalEntryId
        ? { kind: 'approval', entryId: pendingApprovalEntryId }
        : null,
    });
    if (updated) {
      this.bus.publish(
        'agent-upserted',
        { activeAgentId: agentId, agent: this.db.toAgentSummary(updated, false) },
        { ownerUserId: updated.ownerUserId, agentId },
      );
    }
    const queuedWorkKey = this.pendingWorkLedger.beginTurn(
      agentId,
      `queued-${uuid().slice(0, 12)}`,
      promptText,
      Date.now(),
      { userId, role: 'parent', resumeAttempts: 0 },
    );
    void this.executeTurn(agentId, userId, promptText, opts.regeneratedFromEntryId, {
      pendingWorkKey: queuedWorkKey,
      groupSpeakerIds: opts.groupSpeakerIds,
    });
  }

  /**
   * One run of a routine that belongs to a group. The routine speaks in the group like a user message,
   * so every member a relay reaches later can read the task, and the user can follow the run there.
   */
  runGroupRoutine(groupId: string, userId: string, promptText: string, name = 'Routine'): void {
    const group = this.db.getAgentRecord(groupId);
    if (!group) return;
    const entry = this.db.appendTranscriptEntry(groupId, {
      kind: 'message',
      id: `routine-${uuid().slice(0, 12)}`,
      role: 'user',
      content: `Routine · ${name}\n\n${promptText}`,
      isStreaming: false,
      timestampMs: Date.now(),
    });
    this.bus.publish(
      'transcript',
      { type: 'appended', agentId: groupId, entry },
      { ownerUserId: group.ownerUserId, agentId: groupId },
    );
    const pendingWorkKey = this.pendingWorkLedger.beginTurn(
      groupId,
      `queued-${uuid().slice(0, 12)}`,
      promptText,
      Date.now(),
      { userId, role: 'automation' },
    );
    void this.executeTurn(groupId, userId, promptText, undefined, { role: 'automation', pendingWorkKey });
  }

  /** Enqueues a hidden system-initiated turn (automation/proactive/onboarding) without adding a visible user message. */
  async runHiddenTurn(
    agentId: string,
    userId: string,
    promptText: string,
    opts: {
      role?: PromptRole; isOnboarding?: boolean; resumeAttempts?: number; groupSpeakerIds?: string[];
      recoveredEntries?: PendingWorkEntry[]; contextNotice?: boolean; backgroundJobId?: string;
    } = {},
  ): Promise<void> {
    if (!this.db.db.open || this.pendingWorkLedger.shuttingDown) {
      if (opts.isOnboarding) this.onboardingInFlight.delete(agentId);
      return;
    }
    const beforeRun = this.db.getAgentRecord(agentId);
    const updated = this.db.updateAgentFields(agentId, {
      isRunning: true,
      ...(beforeRun ? { updatedAtMs: beforeRun.updatedAtMs } : {}),
    });
    if (updated) {
      this.bus.publish(
        'agent-upserted',
        { activeAgentId: agentId, agent: this.db.toAgentSummary(updated, false) },
        { ownerUserId: updated.ownerUserId, agentId },
      );
    }
    const queuedWorkKey = opts.isOnboarding
      ? undefined
      : this.pendingWorkLedger.beginTurn(
          agentId,
          `queued-${uuid().slice(0, 12)}`,
          promptText,
          Date.now(),
          {
            userId,
            role: opts.role === 'automation' ? 'automation' : 'parent',
            resumeAttempts: opts.resumeAttempts ?? 0,
            speakerIds: opts.groupSpeakerIds,
            recoveredEntries: opts.recoveredEntries,
          },
        );
    void this.executeTurn(agentId, userId, promptText, undefined, {
      hiddenPrompt: promptText,
      contextNotice: opts.contextNotice || Boolean(opts.recoveredEntries?.length),
      backgroundJobId: opts.backgroundJobId,
      role: opts.role,
      isOnboarding: opts.isOnboarding,
      pendingWorkKey: queuedWorkKey,
      resumeAttempts: opts.resumeAttempts,
      groupSpeakerIds: opts.groupSpeakerIds,
    });
  }

  getPromptAcceptanceStatus(clientNonce: string, userId: string, agentId?: string): { accepted: boolean } | null {
    return promptAcceptanceStatus(this.db, clientNonce, userId, agentId);
  }

  private syncActiveProgress(agentId: string, opts: { publish?: boolean } = {}): AgentRecord | null {
    if (!this.db.db.open) return null;
    const current = this.db.getAgentRecord(agentId);
    if (!current) return null;
    const hasLiveWorkers = (this.db.getLiveWorkersForAgent?.(agentId).length ?? 0) > 0;
    const hasLiveJobs = (this.db.getLiveBackgroundJobsForAgent?.(agentId).filter((j) => j.status === 'running').length ?? 0) > 0;
    const plan = this.planMode.get(agentId);
    const hasPlan = plan.status === 'awaiting_approval' || plan.status === 'planning';
    const goal = this.db.getAgentGoal(agentId);
    const hasGoal = Boolean(goal && (goal.status === 'active' || goal.status === 'blocked'));
    if (
      current.activeProgress !== null ||
      hasLiveWorkers ||
      hasLiveJobs ||
      hasPlan ||
      hasGoal ||
      this.db.listAgentTasks(agentId).length > 0
    ) {
      this.db.recomputeActiveProgress(agentId);
    }
    const latest = this.db.getAgentRecord(agentId);
    if (opts.publish && latest) {
      this.bus.publish(
        'agent-upserted',
        { activeAgentId: agentId, agent: this.db.toAgentSummary(latest, false) },
        { ownerUserId: latest.ownerUserId, agentId },
      );
    }
    return latest;
  }

  interruptAgentRun(agentId: string, opts: { discardSteers?: boolean } = {}): { accepted: true } {
    this.turns.interrupt(agentId, opts.discardSteers);
    this.onboardingInFlight.delete(agentId);
    this.cancelScheduledGoalRound(agentId);
    this.subagents.abortAllForConversation(agentId, 'Parent run interrupted');
    this.summarizer.abortForAgent(agentId);
    void drainPendingWrites(this.checkpointWrites);
    // Expire the interrupted conversation's cards without running the denial follow-up.
    const pending = this.db.db.prepare(
      "SELECT entry_id FROM approvals WHERE agent_id = ? AND status = 'pending'",
    ).all(agentId) as Array<{ entry_id: string }>;
    for (const card of pending) this.cancelPendingSubagentApproval(agentId, card.entry_id, 'Run interrupted');
    const updated = this.db.updateAgentFields(agentId, {
      isRunning: this.turns.queued(agentId) > 0,
      isComposingMessage: false,
    });
    const synced = this.syncActiveProgress(agentId) ?? updated;
    if (synced) {
      this.bus.publish(
        'agent-upserted',
        { activeAgentId: agentId, agent: this.db.toAgentSummary(synced, false) },
        { ownerUserId: synced.ownerUserId, agentId },
      );
    }
    return { accepted: true };
  }

  private isAgentAlive(agentId: string): boolean {
    return this.db.db.open && Boolean(this.db.getAgentRecord(agentId));
  }

  /** Preserve visibility of per-conversation maps after moving the FIFO into TurnLifecycle. */
  getTurnLifecycleSizes() { return this.turns.sizes(); }

  /** Returns true if this specific agent currently has an active/queued turn. */
  isAgentBusy(agentId: string): boolean {
    const agent = this.db.getAgentRecord(agentId);
    return this.turns.busy(agentId) || Boolean(agent?.isRunning);
  }

  /** Wait until all queued turns and detached sidecars for an agent finish (useful in tests). */
  async drainAgent(agentId: string): Promise<void> {
    await this.turns.drain(agentId);
    if (this.pendingSidecars.size > 0) {
      await Promise.allSettled([...this.pendingSidecars]);
      await this.turns.drain(agentId);
    }
  }

  private executeTurn(
    agentId: string,
    userId: string,
    promptText: string,
    regeneratedFromEntryId?: string,
    turnOpts?: TurnOptions,
  ): Promise<void> {
    return this.turns.enqueue(agentId, (turn) =>
      this.runTurn(turn, agentId, userId, promptText, regeneratedFromEntryId, turnOpts), () => {
        if (turnOpts?.pendingWorkKey) this.pendingWorkLedger.endTurn(turnOpts.pendingWorkKey);
      }, turnOpts?.backgroundJobId);
  }

  private async runTurn(
    turn: TurnGeneration,
    agentId: string,
    userId: string,
    promptText: string,
    regeneratedFromEntryId?: string,
    turnOpts?: TurnOptions,
  ): Promise<void> {
    if (!this.db.db.open || this.pendingWorkLedger.shuttingDown) {
      if (turnOpts?.isOnboarding) this.onboardingInFlight.delete(agentId);
      if (turnOpts?.pendingWorkKey) {
        this.pendingWorkLedger.endTurn(turnOpts.pendingWorkKey, {
          interrupted: true,
          reason: 'host-stop-queued',
        });
      }
      return;
    }
    if (turnOpts?.isOnboarding) {
      if (!this.onboardingInFlight.has(agentId)) return;
      if (this.db.getTranscriptTail(agentId, undefined, 1).entries.length > 0) {
        this.onboardingInFlight.delete(agentId);
        return;
      }
    }
    const agent = this.db.getAgentRecord(agentId);
    if (!agent) {
      if (turnOpts?.isOnboarding) this.onboardingInFlight.delete(agentId);
      if (turnOpts?.pendingWorkKey) {
        this.pendingWorkLedger.endTurn(turnOpts.pendingWorkKey, { interrupted: false });
      }
      return;
    }

    const turnId = turn.id;
    const requestId = (turnOpts?.pendingWorkKey && this.pendingWorkLedger.requestIdFor(turnOpts.pendingWorkKey))
      || `req-${uuid().slice(0, 12)}`;
    const turnStart = Date.now();
    const pendingWorkKey = turnOpts?.isOnboarding
      ? undefined
      : turnOpts?.pendingWorkKey ??
        this.pendingWorkLedger.beginTurn(agentId, turnId, promptText, turnStart, {
          requestId, userId,
          role: turnOpts?.role === 'automation' ? 'automation' : 'parent',
          resumeAttempts: turnOpts?.resumeAttempts ?? 0,
        });
    const effectiveTurnOpts = pendingWorkKey ? { ...turnOpts, pendingWorkKey } : turnOpts;

    const viewedAtTurnStart = agent.lastViewedAtMs ?? 0;
    const startedEntry = this.db.appendTranscriptEntry(agentId, {
      kind: 'turn-started',
      id: `ts-${turnId}`,
      turnId,
      requestId,
      timestampMs: turnStart,
    });
    const turnStartSeq = typeof startedEntry.seq === 'number' ? startedEntry.seq : 0;
    this.bus.publish(
      'transcript',
      { type: 'appended', agentId, entry: startedEntry },
      { ownerUserId: agent.ownerUserId, agentId },
    );

    const runningRec = this.db.updateAgentFields(agentId, {
      isRunning: true,
      ...(turnOpts?.hiddenPrompt ? { updatedAtMs: agent.updatedAtMs } : {}),
    });
    const syncedRunning = this.syncActiveProgress(agentId) ?? runningRec;
    if (syncedRunning) {
      this.bus.publish(
        'agent-upserted',
        { activeAgentId: agentId, agent: this.db.toAgentSummary(syncedRunning, false) },
        { ownerUserId: agent.ownerUserId, agentId },
      );
    }

    let status: 'completed' | 'interrupted' | 'error' = 'completed';
    let errorMsg: string | undefined;
    let totalUsage: Usage = { input: 0, output: 0 };

    try {
      if (agent.isGroup) {
        totalUsage = await this.groupTurns.runGroupSpeakers(agent, userId, promptText, requestId, turn, regeneratedFromEntryId, effectiveTurnOpts);
      } else {
        totalUsage = await this.runBotLoop(agent, agent, userId, requestId, turn, false, regeneratedFromEntryId, effectiveTurnOpts);
      }
      if (turn.signal.aborted) status = 'interrupted';
    } catch (err) {
      if (turn.signal.aborted) {
        status = 'interrupted';
      } else {
        status = 'error';
        const rawErr = err instanceof Error ? err.message : String(err);
        errorMsg = rawErr.replace(/^Error:\s*/i, '').trim() || 'Request failed';
        if (turnOpts?.isOnboarding) {
          console.warn(`[rokbot-host] onboarding kickstart failed for ${agentId}: ${errorMsg}`);
        } else {
          // Turn error is rendered from the turn-ended(status: 'error') entry across all clients;
          // avoid appending a duplicate err-* send-message bubble.
          if (this.isAgentAlive(agentId)) {
            try {
              const errAct = this.db.createActivityItem({
                userId: agent.ownerUserId,
                agentId,
                kind: 'run-error',
                title: `${agent.name} encountered an error`,
                body: errorMsg.slice(0, 500),
                payload: { turnId, requestId },
              });
              this.bus.publish(
                'activity-inbox',
                { action: 'created', itemId: errAct.id, agentId },
                { ownerUserId: agent.ownerUserId, agentId },
              );
            } catch (activityErr) {
              if (!isAgentGoneForeignKeyError(activityErr) || this.isAgentAlive(agentId)) {
                console.error(
                  `[rokbot-host] failed to record activity item for ${agentId}:`,
                  activityErr instanceof Error ? activityErr.message : activityErr,
                );
              }
            }
          }
        }
      }
    } finally {
      if (turnOpts?.isOnboarding) {
        this.onboardingInFlight.delete(agentId);
      }
      if (pendingWorkKey) {
        this.pendingWorkLedger.endTurn(pendingWorkKey, {
          interrupted: this.pendingWorkLedger.shuttingDown,
        });
      }
      turn.finish();
    }

    if (!this.isAgentAlive(agentId)) return;
    // A fresh conversation or rollback can have removed the entire interrupted turn.
    if (turn.signal.aborted && !this.results.hasActiveEntry(agentId, `ts-${turnId}`)) return;

    const endMs = Date.now();
    let endedEntry: TolerantTranscriptEntry;
    try {
      endedEntry = this.db.appendTranscriptEntry(agentId, {
        kind: 'turn-ended',
        id: `te-${turnId}`,
        turnId,
        requestId,
        status,
        ...(errorMsg ? { error: errorMsg } : {}),
        durationMs: endMs - turnStart,
        usage: {
          input: totalUsage.input,
          output: totalUsage.output,
          ...(totalUsage.cacheRead ? { cached: totalUsage.cacheRead } : {}),
          ...(totalUsage.reasoning ? { reasoning: totalUsage.reasoning } : {}),
          total: totalUsage.input + totalUsage.output,
        },
        timestampMs: endMs,
      });
    } catch (endErr) {
      if (isAgentGoneForeignKeyError(endErr) && !this.db.getAgentRecord(agentId)) {
        return;
      }
      throw endErr;
    }
    this.bus.publish(
      'transcript',
      { type: 'appended', agentId, entry: endedEntry },
      { ownerUserId: agent.ownerUserId, agentId },
    );

    const latest = this.db.getAgentRecord(agentId);
    const activeForegroundView = Boolean(
      latest && latest.isActive && this.bus.hasForegroundClient(latest.ownerUserId),
    );
    const latestVisibleBotTs = this.db.getLatestVisibleBotEntryTimestampMsAfterSeq(agentId, turnStartSeq);
    const latestTurnReply = this.db.getLatestVisibleBotReplyAfterSeq(agentId, turnStartSeq);
    const hasVisibleError = status === 'error' && !turnOpts?.isOnboarding;
    const effectiveOutputTs = hasVisibleError
      ? Math.max(latestVisibleBotTs ?? 0, endMs)
      : (latestVisibleBotTs ?? 0);
    const userViewedAfterOutput = latest
      ? latest.lastViewedAtMs > effectiveOutputTs ||
        (latest.lastViewedAtMs === effectiveOutputTs && latest.lastViewedAtMs > viewedAtTurnStart)
      : true;
    const shouldUnread = Boolean(
      latest && effectiveOutputTs > 0 && !userViewedAfterOutput && !activeForegroundView,
    );
    const shouldAdvanceViewedForSilentRead = Boolean(
      latest && !shouldUnread && !latest.hasUnread && latest.unreadCount === 0,
    );
    const finalRec = this.db.updateAgentFields(agentId, {
      isRunning: this.turns.queued(agentId) > 0,
      isComposingMessage: false,
      ...(effectiveOutputTs > 0
        ? { lastActivityAtMs: endMs }
        : latest
          ? { updatedAtMs: latest.updatedAtMs }
          : {}),
      ...(shouldUnread ? { hasUnread: true, unreadCount: (latest?.unreadCount ?? 0) + 1 } : {}),
      ...(shouldAdvanceViewedForSilentRead ? { lastViewedAtMs: Math.max(latest!.lastViewedAtMs ?? 0, endMs) } : {}),
    });
    const syncedFinal = this.syncActiveProgress(agentId) ?? finalRec;

    if (syncedFinal) {
      const summary = this.db.toAgentSummary(syncedFinal, false);
      this.bus.publish(
        'agent-upserted',
        { activeAgentId: agentId, agent: summary },
        { ownerUserId: syncedFinal.ownerUserId, agentId },
      );

      if (status === 'completed' && (latestVisibleBotTs !== null || !turnOpts?.hiddenPrompt)) {
        this.emitWebhookEvent(agentId, 'reply.completed', {
          agentId,
          turnId,
          requestId,
          status,
          preview: latestTurnReply?.preview ?? '',
          durationMs: endMs - turnStart,
          usage: totalUsage,
          timestampMs: endMs,
        });
      }

      const hostNotifSettings = this.db.getHostSettings(syncedFinal.ownerUserId) as {
        notifications?: { isEnabled?: boolean; frequency?: string };
      };
      const globalNotifsEnabled = hostNotifSettings?.notifications?.isEnabled !== false;
      const userNotifPrefs = this.db.getJsonScope<{ frequency?: string }>(
        `notif_settings:${syncedFinal.ownerUserId}`,
        {},
      );
      const replyFreq = userNotifPrefs.frequency ?? hostNotifSettings?.notifications?.frequency ?? 'every-reply';
      const replyPreview = latestTurnReply?.preview ?? '';
      const isAutomationTurn = turnOpts?.role === 'automation';
      const allowReplyNotif =
        globalNotifsEnabled &&
        syncedFinal.notifyOnUpdatesEnabled &&
        replyFreq !== 'action-needed' &&
        (isAutomationTurn || (!activeForegroundView && !userViewedAfterOutput)) &&
        status === 'completed' &&
        latestTurnReply !== null &&
        replyPreview.length > 0;

      if (allowReplyNotif) {
        const notifId = uuid();
        const createdAt = new Date(endMs).toISOString();
        const deepLink = `rokbot-local://agent/${agentId}`;
        this.db.db
          .prepare(
            `INSERT INTO notifications (id, user_id, agent_id, type, title, body, deep_link, created_at_iso, created_at_ms)
             VALUES (?, ?, ?, 'reply', ?, ?, ?, ?, ?)`,
          )
          .run(notifId, syncedFinal.ownerUserId, agentId, syncedFinal.name, replyPreview, deepLink, createdAt, endMs);

        this.bus.publishNotification(syncedFinal.ownerUserId, {
          id: notifId,
          type: 'reply',
          kind: 'agent-done',
          messageId: `done:${agentId}:${summary.lastActivityAt ?? endMs}`,
          agentId,
          title: syncedFinal.name,
          body: replyPreview,
          createdAt,
          deepLink,
        });

        void this.push
          ?.dispatchToUserDevices(syncedFinal.ownerUserId, {
            title: syncedFinal.name,
            body: replyPreview,
            agentId,
            deepLink,
            notificationId: notifId,
            type: 'reply',
            priority: 'normal',
          })
          .catch(() => {});
      }
    }

    if (status === 'completed' && totalUsage.input > 0) {
      const summaryThreshold = autoCompactionThreshold(this.router.resolveCandidates(agentId)[0]);
      const observed = this.lastObservedContext.get(agentId);
      // A scenario route or actual fallback can have stricter policy than the default chat route.
      if (summaryThreshold <= 0 || observed?.summaryThresholdTokens === 0) return;
      const latestInputTokens = observed?.inputTokens || this.inspectContext(agentId).usedTokens;
      if (!this.compactor.shouldCompact(agentId, latestInputTokens, summaryThreshold)) return;
      await this.memoryExtractor.flushBeforeCompaction(agentId);
      const cmpRes = await this.compactor.compactIfNeededAsync({
        agentId,
        ownerUserId: agent.ownerUserId,
        estimatedTokens: latestInputTokens,
        summaryThresholdTokens: summaryThreshold,
        useLlm: !this.isDemoLlmMode(),
        warmPrefix: this.isDemoLlmMode() ? undefined : this.buildWarmCompactionPrefix(agentId),
        streamSummaryFn: (p) => this.summaries.streamSummaryText(p),
      });
      if (cmpRes.compacted) {
        this.lastObservedContext.delete(agentId);
        this.invalidateSentPrefixState(agentId);
      }
    }
  }

  private resolvePromptBoxEnv(agentId: string, userId?: string) {
    const caps = this.boxManager.resolveExecutionCapabilitiesForAgent(agentId, userId);
    const callerRole: 'admin' | 'member' | undefined = userId
      ? this.db.getUserById(userId)?.role === 'admin'
        ? 'admin'
        : 'member'
      : undefined;
    return {
      boxMode: caps.boxMode,
      boxAvailable: caps.boxAvailable,
      boxWorkspaceRoot: caps.workspaceRoot,
      boxGuiAvailable: caps.hasGui,
      boxVncAvailable: caps.hasVnc,
      boxHostname: caps.hostname,
      boxPlatform: caps.platform,
      boxArch: caps.arch,
      hostFullFs: caps.hostFullFs,
      hostAllowedRoots: caps.hostAllowedRoots,
      oasisAvailable: isOasisAvailable(),
      cuaAvailable: this.cuaRelay?.isComputerControlEnabled() ?? false,
      tryCuaDriverAvailable: this.cuaRelay?.hasCapability('trycua-driver', userId, callerRole) ?? false,
    };
  }

  private getSentPrefixState(key: string): SentPrefixState | null {
    const existing = this.sentPrefixStates.get(key);
    if (!existing) return null;
    this.sentPrefixStates.delete(key);
    this.sentPrefixStates.set(key, existing);
    return existing;
  }

  private setSentPrefixState(key: string, state: SentPrefixState): void {
    // Keep the exact normalized request, including post-pruning previews. The
    // transcript and warm-summary projection remain separate from this snapshot.
    this.sentPrefixStates.delete(key);
    this.sentPrefixStates.set(key, state);
    this.trimPrefixCaches();
  }

  /** Never discard a running conversation's exact prefix or its diagnostic fingerprint.
   * If every entry is pinned, the last queued generation trims again on settlement. */
  private trimPrefixCaches(): void {
    const trim = (entries: Map<string, unknown>, limit: number) => {
      if (entries.size <= limit) return;
      const active = Array.from(this.turns.busyIds(), id => `${id}:`);
      for (const key of entries.keys()) {
        if (!active.some(prefix => key.startsWith(prefix))) entries.delete(key);
        if (entries.size <= limit) break;
      }
    };
    trim(this.sentPrefixStates, AgentKernel.MAX_SENT_PREFIX_CACHE_ENTRIES);
    trim(this.lastRequestFingerprints, AgentKernel.MAX_REQUEST_FINGERPRINT_ENTRIES);
  }

  private planRequestContext(
    agentId: string, messages: ChatMessage[], previous: SentPrefixState | null,
    maxContextTokens: number, signal: AbortSignal, scope: string, retentionMs: number,
    compactionSeq = 0,
  ) {
    return planContext(messages, {
      previous, maxContextTokens, signal, compactionSeq,
      isCold: (prefixMessages) => retentionMs <= 0 ||
        this.contextCacheTracker.predict({ scope, prefixMessages, retentionMs }) === 'likely-cold',
      onEvictOversized: (message) => {
        const record = this.toolSpills.save(agentId, message.name || 'tool', message.content);
        return this.toolSpills.formatPreview(message.content, record, { headChars: 400, tailChars: 200 });
      },
    });
  }

  private cancelScheduledGoalRound(agentId: string): void {
    const existing = this.goalContinuationTimers.get(agentId);
    if (existing) {
      clearTimeout(existing);
      this.goalContinuationTimers.delete(agentId);
    }
  }

  /** A new transcript or deletion ends the compaction window. Routine prefix
   * invalidation (including compaction itself) must preserve the rate limit. */
  resetAgentRuntime(agentId: string, opts: { deleted?: boolean } = {}): void {
    this.invalidateSentPrefixState(agentId);
    this.compactTimestamps.delete(agentId);
    this.workerCompletion.cancelWakeup(agentId);
    this.idleCompaction.forgetAgent(agentId);
    this.lastObservedContext.delete(agentId);
    this.observations.lastMicroCompactionByAgent.delete(agentId);
    this.observations.lastForkParityByAgent.delete(agentId);
    this.lastStickyWorkerByConv.delete(agentId);
    this.voiceActivity.lastStickyVoiceWorkerByConv.delete(agentId);
    this.voiceActivity.voiceDispatchedAgents.delete(agentId);
    this.voiceActivity.recentVoiceWorkerOutcomesByAgent.delete(agentId);
    this.turnAttachments.clear(agentId);
    this.router.clearAgentPins(agentId);
    this.tools.invalidateToolLookup(agentId);
    if (opts.deleted) {
      this.forgetOnboarding(agentId);
      this.boxManager.releaseHostClient(agentId);
    }
  }

  invalidateSentPrefixState(agentId: string): void {
    const prefix = `${agentId}:`;
    for (const key of Array.from(this.sentPrefixStates.keys())) {
      if (key.startsWith(prefix)) {
        this.sentPrefixStates.delete(key);
      }
    }
    for (const key of Array.from(this.lastRequestFingerprints.keys())) {
      if (key.startsWith(prefix)) {
        this.lastRequestFingerprints.delete(key);
      }
    }
    this.history.clearActivatedTools(agentId);
    try {
      this.db.clearPromptBaselines(agentId);
    } catch {
      // non-fatal during shutdown/tests with closed DB
    }
  }

  private setLastRequestFingerprint(key: string, fp: RequestFingerprint): void {
    this.lastRequestFingerprints.delete(key);
    this.lastRequestFingerprints.set(key, fp);
    this.trimPrefixCaches();
  }

  private async runBotLoop(
    conversation: AgentRecord,
    speaker: AgentRecord,
    userId: string,
    requestId: string,
    turn: TurnGeneration,
    isGroup: boolean,
    regeneratedFromEntryId?: string,
    turnOpts?: TurnOptions,
  ): Promise<Usage> {
    const { signal } = turn;
    turn.assertLive();
    const convId = conversation.id;
    const rawTail = this.db.getTranscriptTail(convId, undefined, 20).entries;
    const syncedAttachments = await this.syncTurnAttachmentsToBox(convId, rawTail);
    turn.assertLive();
    const scenario = turnOpts?.role === 'automation' ? ('automation' as const) : undefined;
    let externalMemorySection: string | null = null;
    if (!turnOpts?.hiddenPrompt && turnOpts?.role !== 'automation') {
      const latestUser = [...rawTail].reverse().find((e) => e.kind === 'message' && (e as { role?: string }).role === 'user') as
        | { content?: unknown; replyTo?: unknown }
        | undefined;
      const baseQuery = typeof latestUser?.content === 'string' ? latestUser.content.trim() : '';
      const replyNote =
        typeof latestUser?.replyTo === 'string' && latestUser.replyTo.trim()
          ? formatReplyToContext(this.db, convId, latestUser.replyTo.trim())
          : '';
      const prefetchQuery = [baseQuery, replyNote].filter(Boolean).join('\n');
      if (prefetchQuery) {
        const userRole = this.db.getUserById(userId)?.role ?? 'member';
        externalMemorySection = await this.memoryManager
          .prefetchForTurn({
            agentId: speaker.id,
            userId,
            query: prefetchQuery,
            caller: { userId, role: userRole },
          })
          .catch(() => null);
      }
    }
    turn.assertLive();
    const messages = this.buildChatHistory(convId, speaker, {
      userId,
      role: turnOpts?.role,
      scenario,
      syncedAttachments,
      injectedUserPrompt: turnOpts?.hiddenPrompt,
      deferImageReads: true,
      includeUserTimestamps: true,
      pinSystemBaseline: true,
      isOnboarding: turnOpts?.isOnboarding,
      externalMemorySection,
    });
    const lastMsg = messages[messages.length - 1];
    if (turnOpts?.contextNotice && turnOpts.hiddenPrompt?.trim() && lastMsg?.role === 'user') {
      contextReminder(lastMsg);
    }
    const hasNonSystem = messages.some((m) => m.role !== 'system');
    if (lastMsg && (lastMsg.role === 'assistant' || lastMsg.role === 'tool' || !hasNonSystem)) {
      messages.push(contextReminder({
        role: 'user',
        content: '[System: Continue the conversation based on the latest completed action and respond to the user if needed.]',
      }));
    }
    const isHiddenTurn = Boolean(turnOpts?.hiddenPrompt);
    const isSilenceAllowedTurn =
      isHiddenTurn || isGroup || Boolean(turnOpts?.isOnboarding) || turnOpts?.role === 'automation';
    const author = isGroup ? { id: speaker.id, name: speaker.name, kind: 'agent' as const } : undefined;
    const agg: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 };
    // Pin the main conversation thread's effective route at turn start (KV cache + persona stability).
    // Adaptive difficulty routing runs strictly when launching delegated/background worker sub-threads.
    let lastUserPromptText = turnOpts?.hiddenPrompt ?? '';
    for (let mi = messages.length - 1; mi >= 0; mi--) {
      const msg = messages[mi];
      if (msg && msg.role === 'user' && typeof msg.content === 'string' && msg.content.trim()) {
        lastUserPromptText = msg.content;
        break;
      }
    }
    const routeSnapshot = this.router.snapshotRoute(speaker.id, scenario);
    const dualBrainEnabled =
      this.isDualBrainFrontdeskEnabled(userId, convId) &&
      !isGroup &&
      !turnOpts?.isOnboarding &&
      turnOpts?.role !== 'automation';
    if (dualBrainEnabled && !isHiddenTurn) {
      const sticky = this.getRecentStickyWorker(convId);
      const laneGate =
        !this.isDemoLlmMode() && this.db.getModelConfigRow().config.scenarioRoutes?.decisionGate?.profileId
          ? await this.router.resolveDecisionProvider({ scenario: 'decisionGate' }).catch(() => null)
          : null;
      const laneCls = await classifyTurnDispatchLane({
        promptText: lastUserPromptText,
        hasRecentStickyWorker: Boolean(sticky),
        recentWorkerSummary: sticky?.summary,
        decisionProvider: laneGate?.provider ?? null,
        timeoutMs: 450,
        signal,
      });
      turn.assertLive();
      applyDispatchHint(this.db, convId, messages, laneCls.lane, sticky);
    }

    const delivery = new TurnDelivery(this.turns, convId, isSilenceAllowedTurn);
    const streamingRepliesEnabled = this.db.getHostSettings(conversation.ownerUserId).streamingReplies === true;
    const turnState = new TurnStateHandle({ maxSteps: resolveMaxSteps() });
    const verificationTracker = new TurnVerificationTracker();
    const explorationTracker = new ExplorationBudgetTracker();
    const repeatTracker = new RepeatToolReminderTracker();
    const timeoutSuspension = new ToolTimeoutSuspension();
    const turnToolNamesUsed: string[] = [];
    let unbackedPromiseNudged = false;
    let phantomDispatchRetries = 0;
    let inlineCompactionRetries = 0;
    const MAX_INLINE_COMPACTION_RETRIES = 2;
    let skipPerStepCounterReset = false;
    const prefixCacheKey = `${convId}:${speaker.id}:${scenario ?? 'chat'}`;
    let sentState: SentPrefixState | null = this.getSentPrefixState(prefixCacheKey);
    const addReminder = (message: ChatMessage) => messages.push(contextReminder(message));
    turn.assertLive();
    const turnTaskIntent = !isHiddenTurn ? summarizeTaskIntent(lastUserPromptText, 44) : '';
    const steerHandle: TurnSteerHandle | null = !isGroup
      ? this.turnSteer.registerTurn(convId, turnTaskIntent || undefined)
      : null;
    const sealSteering = (discard = false) => {
      if (!steerHandle) return;
      const leftover = this.turnSteer.unregisterTurn(convId, steerHandle);
      if (!leftover.length || this.pendingWorkLedger.shuttingDown || !this.db.db.open) return;
      if (discard) {
        for (const s of leftover) if (s.pendingWorkKey) this.pendingWorkLedger.endTurn(s.pendingWorkKey);
        return;
      }
      // The user entries already exist. Hand the batch to one successor without
      // admitting them again, injecting only messages absent from the transcript.
      const hidden = leftover
        .filter((s) => !s.entryId)
        .map((s) => this.appendReplyToPrompt(convId, s.text, s.replyTo))
        .join('\n\n');
      const [pendingWorkKey, ...merged] = leftover.flatMap((s) => s.pendingWorkKey ? [s.pendingWorkKey] : []);
      for (const key of merged) this.pendingWorkLedger.endTurn(key);
      void this.executeTurn(convId, userId, leftover.map((s) => s.text).join('\n\n'), undefined, {
        pendingWorkKey, hiddenPrompt: hidden || undefined,
      });
    };
    if (steerHandle) turn.setSteeringSeal(sealSteering);
    let verificationReply: string | undefined;
    let loopBrokeEarly = false;
    let lastStepExecutedToolCalls = false;
    let lastStepWasCuaVisual = false;
    let pendingLengthText = '';
    let pendingLengthEntryId: string | null = null;
    let pendingLengthSeq: number | null = null;
    let pendingLengthTs: number | null = null;

    try {
      for (turnState.stepIndex = 0; turnState.stepIndex < turnState.maxSteps; turnState.stepIndex++) {
        lastStepExecutedToolCalls = false;
        if (signal.aborted) {
          loopBrokeEarly = true;
          break;
        }
        if (skipPerStepCounterReset) {
          skipPerStepCounterReset = false;
        } else {
          turnState.resetPerStepCounters();
        }
        if (steerHandle) {
          this.turnSteer.setStepIndex(convId, steerHandle, turnState.stepIndex + 1);
        }

        if (steerHandle) {
          const steers = this.turnSteer.pending(convId, steerHandle);
          if (steers.length > 0) {
            const steerGate = !this.isDemoLlmMode()
              ? await this.router.resolveDecisionProvider({ scenario: 'decisionGate' }).catch(() => null)
              : null;
            turn.assertLive();
            const activeTurnSummary =
              steerGate && steerGate.provider.kind !== 'openai-moderation'
                ? ([...messages].reverse().find((m) => m.role === 'user')?.content ?? '')
                : '';
            let steeredAny = false;
            for (const s of steers) {
              const steerPrompt = this.appendReplyToPrompt(convId, s.text, s.replyTo);
              const urgentSteer = isCancelOrRedirectToolMessage(s.text) || isStatusCheckMessage(s.text);
              if (!urgentSteer && steerGate && steerGate.provider.kind !== 'openai-moderation' && activeTurnSummary) {
                const intent = await decideMidTurnSteerIntent(steerGate.provider, {
                  activeTurnSummary,
                  incomingMessage: steerPrompt,
                  signal,
                });
                this.router.recordDecisionLog({
                  agentId: convId,
                  scenario: 'steerIntent',
                  providerId: steerGate.providerId,
                  model: steerGate.model,
                  ok: intent.decision !== null,
                  label: intent.decision,
                  ...(intent.latencyMs !== undefined ? { latencyMs: intent.latencyMs } : {}),
                });
                turn.assertLive();
                if (intent.decision === 'QUEUE_NEXT_TURN') {
                  if (!this.turnSteer.consume(convId, steerHandle, s)) continue;
                  const queuedWorkKey = s.pendingWorkKey ?? this.pendingWorkLedger.beginTurn(
                    convId,
                    `queued-${uuid().slice(0, 12)}`,
                    s.text,
                    Date.now(),
                    { userId, role: 'parent', resumeAttempts: 0 },
                  );
                  void this.executeTurn(convId, userId, s.text, undefined, { pendingWorkKey: queuedWorkKey });
                  continue;
                }
              }
              if (!this.turnSteer.consume(convId, steerHandle, s)) continue;
              verificationReply = undefined;
              messages.push({ role: 'user', content: steerPrompt });
              // The active turn now owns this input and its transcript context.
              if (s.pendingWorkKey) this.pendingWorkLedger.endTurn(s.pendingWorkKey);
              steeredAny = true;
            }
            if (steeredAny) {
              delivery.resetJobReports();
              unbackedPromiseNudged = false;
              explorationTracker.reset();
              repeatTracker.reset();
            }
          }
        }

      const stepStartMs = Date.now();
      let stepFirstTokenMs: number | null = null;
      let textAccum = pendingLengthText;
      let textEntryId: string | null = pendingLengthEntryId;
      let textSeq: number | null = pendingLengthSeq;
      let textTs: number | null = pendingLengthTs;
      pendingLengthText = '';
      pendingLengthEntryId = null;
      pendingLengthSeq = null;
      pendingLengthTs = null;
      let markedComposing = false;

      let reasoningAccum = '';
      let stepStopReason: string | undefined;
      let stepLoopDetected = false;

      const textLoopDetector = new SingleMessageLoopDetector({ channel: 'response' });
      const reasoningLoopDetector = new SingleMessageLoopDetector({ channel: 'reasoning' });
      const stepAbort = new AbortController();
      // Composition outlives model streaming and remains attached through every
      // prefetched read, tool, approval decision and result in this step.
      const stepSignal = AbortSignal.any([signal, stepAbort.signal]);
      turn.assertLive();
      let pivoted = false;
      if (steerHandle) this.turnSteer.setStepPivot(convId, steerHandle, () => {
        pivoted = true;
        stepAbort.abort(new DOMException('User redirected this step', 'AbortError'));
      });

      const thinkingBlocks: ThinkingBlock[] = [];
      const toolCalls: ToolCall[] = [];
      const cuaFastEffortEnabled = process.env.ROKBOT_CUA_FAST_EFFORT !== '0';
      const forceMidTurnCuaFast = process.env.ROKBOT_CUA_FAST_EFFORT === 'force';
      const estimatedWarmTokens = sentState?.rebuiltTokens ?? estimateChatMessagesSize(messages).tokens;
      const freezeWarmEnvelope =
        !forceMidTurnCuaFast && estimatedWarmTokens >= CUA_MIDTURN_SWITCH_MAX_WARM_TOKENS;
      const configuredCuaRoute = this.db.getModelConfigRow().config.scenarioRoutes?.computerUse;
      const stepScenario: ScenarioKey | undefined =
        lastStepWasCuaVisual && configuredCuaRoute?.profileId
          ? 'computerUse'
          : scenario;
      const stepRouteSnapshot =
        stepScenario === 'computerUse'
          ? this.router.snapshotRoute(speaker.id, 'computerUse')
          : routeSnapshot;
      const activeCandidate = this.router.resolveCandidates(speaker.id, stepScenario, stepRouteSnapshot)[0];
      const stepEffortOverride: string | undefined = (() => {
        if (!lastStepWasCuaVisual || !cuaFastEffortEnabled || freezeWarmEnvelope) return undefined;
        if (stepScenario === 'computerUse' && configuredCuaRoute?.effort && configuredCuaRoute.effort !== 'default') {
          return undefined;
        }
        const curEffort = String(activeCandidate?.effort ?? '').toLowerCase();
        // Respect explicit user-selected effort (e.g. medium/high/xhigh/max/ultra/persistent) unless force-overridden.
        if (!forceMidTurnCuaFast && curEffort !== '' && curEffort !== 'default' && curEffort !== 'auto') {
          return undefined;
        }
        if (curEffort === 'none' || curEffort === 'minimal' || curEffort === 'low') return undefined;
        if (activeCandidate?.efforts?.includes('low')) return 'low';
        return undefined;
      })();
      const prevObs = this.lastObservedContext.get(convId);
      if (prevObs) {
        this.lastObservedContext.set(convId, { ...prevObs, inFlight: true });
      } else if (activeCandidate) {
        this.lastObservedContext.set(convId, {
          inputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          outputTokens: 0,
          contextWindowTokens: activeCandidate.contextWindowTokens ?? 128_000,
          model: activeCandidate.model,
          providerId: activeCandidate.providerId,
          providerName: activeCandidate.providerConfig?.name ?? activeCandidate.providerId,
          apiFormat: activeCandidate.providerConfig?.apiFormat ?? activeCandidate.provider?.apiFormat ?? 'unknown',
          observedAtMs: Date.now(),
          inFlight: true,
        });
      }
      let lastCandidateInfo = {
        providerId: 'prov-demo',
        profileId: 'prof-demo',
        model: 'rokbot-demo-1',
        effort: activeCandidate?.effort ?? 'default',
        contextWindowTokens: 128_000,
        summaryThresholdTokens: autoCompactionThreshold(activeCandidate),
      };
      let lastCandidateOrigin: ReasoningOrigin | undefined;

      // Two-phase KV-cache-preserving batch pruning + historical image eviction/optional compression.
      const windowLimit = activeCandidate?.contextWindowTokens ?? 128_000;
      const visionKey = activeCandidate?.supportsVision === true;
      const allPermittedTools = this.tools.getToolsForAgent(speaker.id, {
        conversationAgentId: convId,
        userId,
        modelSupportsVision: visionKey,
      });
      const activatedSet = this.history.getEffectiveActivatedTools(convId);
      const partitionedTools = partitionDeferredTools(
        allPermittedTools,
        activatedSet,
        this.history.getDeferredPartitionOptions(convId, speaker, false),
      );
      const frontdeskResolved = dualBrainEnabled
        ? this.history.resolveDualBrainFrontdeskTools(
            allPermittedTools,
            activatedSet,
            partitionedTools.deferredCatalog,
          )
        : null;
      const offeredTools = frontdeskResolved ? frontdeskResolved.offeredTools : partitionedTools.activeTools;
      // Permitted direct calls do not change the schema. Only ToolSearch
      // explicitly activates additional schemas after permission filtering.
      const offeredToolNames = frontdeskResolved
        ? frontdeskResolved.offeredToolNames
        : new Set(allPermittedTools.map((t) => t.name));
      const stepTools = createStepTools(this.tools, {
        speaker, userId, convId, requestId, author, dualBrainEnabled, offeredTools, offeredToolNames, stepSignal,
      });
      const activeApiFormat = activeCandidate?.provider?.apiFormat ?? activeCandidate?.providerConfig?.apiFormat ?? '';
      const activeScope = `${activeCandidate?.providerId ?? lastCandidateInfo.providerId}\n${activeCandidate?.model ?? lastCandidateInfo.model}`;
      const cacheRetentionMs = resolvePromptCacheRetentionMs(
        activeApiFormat,
        activeCandidate?.model ?? lastCandidateInfo.model,
      );
      const stepCompactionSeq = this.db.getLatestActiveCompaction(convId)?.seq ?? 0;
      const plan = await this.planRequestContext(
        convId, messages, sentState, windowLimit, stepSignal, activeScope, cacheRetentionMs, stepCompactionSeq,
      ).catch((error) => {
        // A pivot can arrive while an image is being compressed, before the
        // provider stream's error handler has been installed.
        if (pivoted && !signal.aborted) return null;
        throw error;
      });
      turn.assertLive();
      if (!plan || pivoted) {
        turnState.stepIndex--;
        continue;
      }
      const toolsDigest = messageDigest(sortToolsDeterministically(offeredTools, 'session'));
      // A fallback can select a different image budget. Hash the final snapshot
      // lazily, once for both usage telemetry and the provider cache tracker.
      let digested: { messages: ChatMessage[]; digests: string[] } | undefined;
      const requestFingerprint = (): RequestFingerprint => {
        if (digested?.messages !== plan.messages) {
          digested = { messages: plan.messages, digests: plan.messages.map(messageDigest) };
        }
        return {
          providerId: lastCandidateInfo.providerId,
          model: lastCandidateInfo.model,
          effort: stepEffortOverride ?? lastCandidateInfo.effort,
          toolsDigest,
          messageDigests: digested.digests,
          compactionSeq: stepCompactionSeq,
        };
      };

      let stepCacheReadTokens: number | undefined;
      let sawUsage = false;
      let emittedVisibleInStep = false;
      let stepPreemptedForSteer = false;
      if (steerHandle) {
        this.turnSteer.setIdleSamplePreempter(convId, steerHandle, () => {
          if (!emittedVisibleInStep && !stepSignal.aborted) {
            stepPreemptedForSteer = true;
            stepAbort.abort(new DOMException('Steer preempted idle sample', 'AbortError'));
            return true;
          }
          return false;
        });
      }
      const thinkSplitter = new ThinkTagSplitter();
      // A verification nudge may elicit an exact replay of the completion just
      // delivered. Buffer this retry so the duplicate never flashes over SSE.
      const suppressLiveStreamingForPostDelivery = verificationReply !== undefined ||
        (delivery.explicitDeliveries > 0 && !delivery.workAfterDelivery);
      const STREAM_SSE_THROTTLE_MS = 50;
      const STREAM_DB_PERSIST_INTERVAL_MS = 500;
      let lastStreamSseAtMs = 0;
      let lastStreamDbAtMs = 0;
      let streamFlushTimer: ReturnType<typeof setTimeout> | null = null;
      let streamSseDirty = false;
      const cancelStreamingTimer = () => {
        if (streamFlushTimer) {
          clearTimeout(streamFlushTimer);
          streamFlushTimer = null;
        }
        streamSseDirty = false;
      };
      const emitStreamingUpdate = (forceDb = false) => {
        if (stepSignal.aborted || !textEntryId || textAccum.length === 0) return;
        const nowMs = Date.now();
        const entry = {
          kind: 'send-message' as const,
          id: textEntryId,
          seq: textSeq ?? undefined,
          streaming: true,
          requestId,
          ...(regeneratedFromEntryId ? { regeneratedFromEntryId } : {}),
          ...(author ? { author } : {}),
          message: { type: 'text' as const, content: textAccum },
          timestampMs: textTs ?? nowMs,
        };
        const shouldPersistDb = forceDb || nowMs - lastStreamDbAtMs >= STREAM_DB_PERSIST_INTERVAL_MS;
        const outEntry = shouldPersistDb
          ? this.db.updateTranscriptEntry(convId, entry, {
              skipSearchIndex: true,
              knownSeq: textSeq ?? undefined,
              knownTimestampMs: textTs ?? nowMs,
            })
          : entry;
        if (shouldPersistDb) lastStreamDbAtMs = nowMs;
        lastStreamSseAtMs = nowMs;
        streamSseDirty = false;
        this.bus.publish(
          'transcript',
          { type: 'updated', agentId: convId, entry: outEntry },
          { ownerUserId: conversation.ownerUserId, agentId: convId },
        );
      };
      const scheduleStreamingUpdate = () => {
        if (!textEntryId) return;
        const nowMs = Date.now();
        const elapsed = nowMs - lastStreamSseAtMs;
        if (elapsed >= STREAM_SSE_THROTTLE_MS) {
          if (streamFlushTimer) {
            clearTimeout(streamFlushTimer);
            streamFlushTimer = null;
          }
          emitStreamingUpdate(false);
          return;
        }
        streamSseDirty = true;
        if (!streamFlushTimer) {
          streamFlushTimer = setTimeout(() => {
            streamFlushTimer = null;
            if (streamSseDirty && textEntryId && !stepSignal.aborted) {
              emitStreamingUpdate(false);
            }
          }, Math.max(10, STREAM_SSE_THROTTLE_MS - elapsed));
          streamFlushTimer.unref?.();
        }
      };

      const handleStreamTextOrReasoning = (
        part: { type: 'reasoning' | 'text'; delta: string } | { type: 'discard-prefix-as-reasoning' },
      ) => {
        if (part.type === 'discard-prefix-as-reasoning') {
          cancelStreamingTimer();
          if (textAccum.length > 0) {
            reasoningAccum += textAccum;
            if (reasoningLoopDetector.push(textAccum)) {
              stepLoopDetected = true;
              stepAbort.abort(new DOMException('Single-message reasoning loop detected', 'AbortError'));
            }
            textAccum = '';
          }
          if (textEntryId) {
            const removedId = textEntryId;
            textEntryId = null;
            textSeq = null;
            textTs = null;
            this.db.deleteTranscriptEntries(convId, [removedId]);
            this.bus.publish(
              'transcript',
              { type: 'removed', agentId: convId, entryIds: [removedId] },
              { ownerUserId: conversation.ownerUserId, agentId: convId },
            );
          }
          return;
        }
        if (part.type === 'reasoning') {
          if (stepFirstTokenMs === null) stepFirstTokenMs = Date.now();
          if (reasoningLoopDetector.push(part.delta)) {
            stepLoopDetected = true;
            stepAbort.abort(new DOMException('Single-message reasoning loop detected', 'AbortError'));
            return;
          }
          // Keep reasoning internal for replay (thinkingBlocks/reasoningAccum) and loop detection only;
          // do not persist or broadcast standalone reasoning cards to clients.
          reasoningAccum += part.delta;
          return;
        }

        if (textLoopDetector.push(part.delta)) {
          stepLoopDetected = true;
          if (textAccum.length === 0 && part.delta.trim().length > 0) {
            if (stepFirstTokenMs === null) stepFirstTokenMs = Date.now();
            if (textTs === null) textTs = Date.now();
            textAccum = part.delta.slice(0, 512);
          }
          stepAbort.abort(new DOMException('Single-message response loop detected', 'AbortError'));
          return;
        }

        const currentSilentOpts = {
          afterSend: delivery.toolDeliveries > 0,
          silenceAllowed: isSilenceAllowedTurn,
        };
        if (
          !streamingRepliesEnabled ||
          (turnOpts?.isOnboarding && delivery.toolDeliveries > 0) ||
          suppressLiveStreamingForPostDelivery
        ) {
          textAccum += part.delta;
          if (hasVisibleText(textAccum) && !shouldBufferSilentPrefix(textAccum, currentSilentOpts)) {
            if (!suppressLiveStreamingForPostDelivery) {
              if (!emittedVisibleInStep) {
                emittedVisibleInStep = true;
                if (steerHandle) this.turnSteer.setIdleSamplePreempter(convId, steerHandle, undefined);
              }
              if (stepFirstTokenMs === null) stepFirstTokenMs = Date.now();
              if (textTs === null) textTs = Date.now();
              if (!markedComposing && !(turnOpts?.isOnboarding && delivery.toolDeliveries > 0)) {
                markedComposing = true;
                this.db.updateAgentFields(convId, { isComposingMessage: true });
                const rec = this.db.getAgentRecord(convId);
                if (rec) {
                  this.bus.publish(
                    'agent-upserted',
                    { agent: this.db.toAgentSummary(rec) },
                    { ownerUserId: conversation.ownerUserId, agentId: convId },
                  );
                }
              }
            }
          }
        } else if (!textEntryId) {
          textAccum += part.delta;
          if (!hasVisibleText(textAccum)) {
            // Buffer whitespace-only and invisible-only chunks so models never create blank bubbles.
          } else if (shouldBufferSilentPrefix(textAccum, currentSilentOpts)) {
            // Buffer potential silent sentinels or short post-send/quiet-turn prose so they never flash in chat.
          } else {
            if (!emittedVisibleInStep) {
              emittedVisibleInStep = true;
              if (steerHandle) this.turnSteer.setIdleSamplePreempter(convId, steerHandle, undefined);
            }
            if (stepFirstTokenMs === null) stepFirstTokenMs = Date.now();
            if (textTs === null) textTs = Date.now();
            textAccum = stripLeadingBlankOrInvisible(textAccum);
            textEntryId = `reply-${uuid().slice(0, 12)}`;
            const created = this.db.appendTranscriptEntry(convId, {
              kind: 'send-message',
              id: textEntryId,
              streaming: true,
              requestId,
              ...(regeneratedFromEntryId ? { regeneratedFromEntryId } : {}),
              ...(author ? { author } : {}),
              message: { type: 'text', content: textAccum },
              timestampMs: textTs,
            });
            textSeq = created.seq ?? null;
            lastStreamSseAtMs = Date.now();
            lastStreamDbAtMs = lastStreamSseAtMs;
            this.db.updateAgentFields(convId, { isComposingMessage: true });
            this.bus.publish(
              'transcript',
              { type: 'appended', agentId: convId, entry: created },
              { ownerUserId: conversation.ownerUserId, agentId: convId },
            );
          }
        } else {
          if (stepFirstTokenMs === null) stepFirstTokenMs = Date.now();
          textAccum += part.delta;
          scheduleStreamingUpdate();
        }
      };
      const stepSpan = this.tracer.startSpan('llm.step', {
        agentId: convId,
        botId: speaker.id,
        scenario: stepScenario,
        stepIndex: turnState.stepIndex,
      });
      const stepSpanStartMs = Date.now();
      try {
        for await (const { event, candidate } of this.router.streamWithFallback(
          speaker.id,
          {
            messages: plan.messages,
            tools: offeredTools,
            toolOrder: 'session',
            ...(stepEffortOverride ? { effort: stepEffortOverride } : {}),
            signal: stepSignal,
            retryBudget: isHiddenTurn ? 'background' : 'interactive',
            metadata: { agentId: convId, botId: speaker.id, botName: speaker.name, isGroup },
          },
          stepScenario,
          stepRouteSnapshot,
          plan.selectMessagesForProvider,
        )) {
          stepSignal.throwIfAborted();
          lastCandidateInfo = candidate;
          lastCandidateOrigin = candidate.provider
            ? {
                apiFormat: candidate.provider.apiFormat,
                providerId: candidate.providerId,
                model: candidate.model,
              }
            : undefined;

          if (event.type === 'done') {
            for (const part of thinkSplitter.finish()) {
              handleStreamTextOrReasoning(part);
              if (stepLoopDetected) break;
            }
            if (stepLoopDetected) break;
            stepStopReason = event.stopReason;
            continue;
          }

          if (event.type === 'reasoning-signature') {
            thinkingBlocks.push({
              thinking: event.thinking ?? reasoningAccum,
              signature: event.signature,
              ...(event.redactedData ? { redactedData: event.redactedData } : {}),
              origin: event.origin ?? lastCandidateOrigin,
            });
            continue;
          }

          if (event.type === 'discard-prefix-as-reasoning') {
            handleStreamTextOrReasoning(event);
            if (stepLoopDetected) break;
          } else if (event.type === 'reasoning') {
            handleStreamTextOrReasoning({ type: 'reasoning', delta: event.delta });
            if (stepLoopDetected) break;
          } else if (event.type === 'text') {
            for (const part of thinkSplitter.push(event.delta)) {
              handleStreamTextOrReasoning(part);
              if (stepLoopDetected) break;
            }
            if (stepLoopDetected) break;
          } else if (event.type === 'tool-call') {
            for (const part of thinkSplitter.finish()) {
              handleStreamTextOrReasoning(part);
              if (stepLoopDetected) break;
            }
            if (stepLoopDetected) break;
            if (!emittedVisibleInStep) {
              emittedVisibleInStep = true;
              if (steerHandle) this.turnSteer.setIdleSamplePreempter(convId, steerHandle, undefined);
            }
            if (markedComposing || Boolean(textEntryId)) {
              markedComposing = false;
              this.db.updateAgentFields(convId, { isComposingMessage: false });
              const recBeforeTool = this.db.getAgentRecord(convId);
              if (recBeforeTool) {
                this.bus.publish(
                  'agent-upserted',
                  { agent: this.db.toAgentSummary(recBeforeTool) },
                  { ownerUserId: conversation.ownerUserId, agentId: convId },
                );
              }
            }
            toolCalls.push(event.call);
            stepTools.prefetch(event.call);
          } else if (event.type === 'usage') {
            sawUsage = true;
            stepCacheReadTokens = event.usage.cacheRead;
            agg.input += event.usage.input;
            agg.output += event.usage.output;
            agg.cacheRead = (agg.cacheRead ?? 0) + (event.usage.cacheRead ?? 0);
            agg.cacheWrite = (agg.cacheWrite ?? 0) + (event.usage.cacheWrite ?? 0);
            agg.reasoning = (agg.reasoning ?? 0) + (event.usage.reasoning ?? 0);
            const hitRatio =
              event.usage.input > 0 ? (event.usage.cacheRead ?? 0) / event.usage.input : 1;
            const envelopeStatus = classifyPrefixCacheStatus(
              this.lastRequestFingerprints.get(prefixCacheKey), requestFingerprint(),
            );
            const expectedCacheStatus = plan.rebuildReason === 'compacted' ? 'compacted'
              : envelopeStatus === 'warm-append' && plan.rebuildReason !== 'none' ? 'history-rewritten'
              : envelopeStatus;
            const cacheBreakReason: PrefixBreakReason =
              expectedCacheStatus !== 'warm-append'
                ? expectedCacheStatus
                : event.usage.input >= 8_192 && hitRatio < 0.5
                  ? 'provider-evicted-or-cold'
                  : null;
            if (cacheBreakReason === 'provider-evicted-or-cold') {
              console.warn(
                `[rokbot-cache] unexpected miss agent=${convId} model=${candidate.model} in=${event.usage.input} cacheRead=${event.usage.cacheRead ?? 0} ratio=${(hitRatio * 100).toFixed(1)}%`,
              );
            }
            this.lastObservedContext.set(convId, {
              inputTokens: event.usage.input,
              cacheReadTokens: event.usage.cacheRead ?? 0,
              cacheWriteTokens: event.usage.cacheWrite ?? 0,
              outputTokens: event.usage.output,
              contextWindowTokens: candidate.contextWindowTokens ?? lastCandidateInfo.contextWindowTokens,
              summaryThresholdTokens: autoCompactionThreshold(candidate),
              model: candidate.model,
              providerId: candidate.providerId,
              providerName: candidate.providerConfig?.name ?? candidate.providerId,
              apiFormat: candidate.providerConfig?.apiFormat ?? candidate.provider?.apiFormat ?? 'unknown',
              observedAtMs: Date.now(),
              inFlight: true,
              cacheStatus: expectedCacheStatus,
              rebuildReason: plan.rebuildReason,
              cacheBreakReason,
            });

            const stepCostUsd = computeUsageCostUsd(
              {
                inputTokens: event.usage.input,
                outputTokens: event.usage.output,
                cachedTokens: event.usage.cacheRead,
                cacheWriteTokens: event.usage.cacheWrite,
              },
              this.router.getPricingForModel(candidate.model, {
                providerId: candidate.providerId,
                profileId: candidate.profileId,
              }),
            );
            this.db.recordUsage({
              userId,
              agentId: convId,
              providerId: candidate.providerId,
              profileId: candidate.profileId,
              model: candidate.model,
              input: event.usage.input,
              output: event.usage.output,
              cacheRead: event.usage.cacheRead,
              cacheWrite: event.usage.cacheWrite,
              reasoning: event.usage.reasoning,
              latencyMs: Math.max(1, Date.now() - stepStartMs),
              ttftMs: stepFirstTokenMs !== null ? Math.max(0, stepFirstTokenMs - stepStartMs) : undefined,
              generationMs: stepFirstTokenMs !== null ? Math.max(1, Date.now() - stepFirstTokenMs) : undefined,
              ...(stepCostUsd !== null ? { costUsd: stepCostUsd } : {}),
            });
          }
        }
        if (!stepLoopDetected) {
          stepSignal.throwIfAborted();
          for (const part of thinkSplitter.finish()) {
            handleStreamTextOrReasoning(part);
            if (stepLoopDetected) break;
          }
        }
        this.tracer.endSpan(stepSpan, 'ok', {
          model: lastCandidateInfo?.model,
          providerId: lastCandidateInfo?.providerId,
          toolCalls: toolCalls.length,
        });
        if (this.modelObserver.isEnabled()) {
          this.modelObserver.record({
            agentId: convId,
            requestId,
            providerId: lastCandidateInfo?.providerId,
            model: lastCandidateInfo?.model,
            scenario: stepScenario,
            request: { messages: plan.messages, tools: offeredTools.map((t) => t.name) },
            response: {
              textLength: textAccum.length,
              toolCalls: toolCalls.map((t) => t.name),
              stopReason: stepStopReason,
            },
            durationMs: Math.max(1, Date.now() - stepSpanStartMs),
          });
        }
      } catch (err) {
        stepTools.discardAll();
        if ((pivoted || stepPreemptedForSteer) && !signal.aborted) {
          this.tracer.endSpan(stepSpan, 'ok', { preemptedForSteer: true });
          turnState.stepIndex = Math.max(-1, turnState.stepIndex - 1);
          continue;
        }
        const errStatus = err instanceof ProviderError ? err.status : null;
        const errCode = err instanceof ProviderError ? err.code : undefined;
        const errMsg = err instanceof Error ? err.message : String(err);
        this.tracer.endSpan(stepSpan, 'error', { error: errMsg });
        if (this.modelObserver.isEnabled()) {
          this.modelObserver.record({
            agentId: convId,
            requestId,
            providerId: lastCandidateInfo?.providerId,
            model: lastCandidateInfo?.model,
            scenario: stepScenario,
            request: { messages: plan.messages, tools: offeredTools.map((t) => t.name) },
            error: errMsg,
            durationMs: Math.max(1, Date.now() - stepSpanStartMs),
          });
        }
        if (
          !stepLoopDetected &&
          !signal.aborted &&
          !hasVisibleText(textAccum) &&
          toolCalls.length === 0 &&
          autoCompactionThreshold(lastCandidateInfo) > 0 &&
          inlineCompactionRetries < MAX_INLINE_COMPACTION_RETRIES &&
          isInputTokenLimitError({ status: errStatus, code: errCode, message: errMsg })
        ) {
          inlineCompactionRetries += 1;
          const compacted = await compactMessagesInPlaceForOverflow({
            agentId: convId,
            messages,
            attempt: inlineCompactionRetries,
            summarizer: this.summarizer,
            useLlm: !this.isDemoLlmMode(),
            streamSummaryFn: (p) => this.summaries.streamSummaryText(p),
          });
          turn.assertLive();
          if (pivoted) continue;
          if (compacted) {
            const retainedCount = Math.max(0, compacted.messages.filter((m) => m.role !== 'system').length - 1);
            messages.splice(0, messages.length, ...compacted.messages);
            sentState = null;
            this.invalidateSentPrefixState(convId);
            // Map the retained message count back onto transcript entries, counting from where
            // the in-flight history itself started (the previous compaction's boundary, as in
            // buildChatHistory). Archived entries are not flagged `branched`, so counting from
            // the beginning would push the new boundary past turns that are still retained.
            const previousCmp = this.db.getLatestActiveCompaction(convId);
            const activeBeforeCmp = this.db.getActiveTranscriptAfterSeq(
              convId,
              previousCmp ? (previousCmp.compactedThroughSeq ?? previousCmp.seq) : 0,
              500,
            );
            const archiveEndIdx = Math.max(0, activeBeforeCmp.length - retainedCount);
            const compactedThroughSeq = activeBeforeCmp
              .slice(0, archiveEndIdx)
              .reduce((maxSeq, item) => (typeof item.seq === 'number' && item.seq > maxSeq ? item.seq : maxSeq), 0);
            const cmpEntry = this.db.appendTranscriptEntry(convId, {
              kind: 'context-compaction',
              id: `cmp-${uuid().slice(0, 12)}`,
              summary: compacted.summary,
              isSummary: true,
              compactedEntriesCount: compacted.compactedCount,
              ...(compactedThroughSeq > 0 ? { compactedThroughSeq } : {}),
              forced: false,
              timestampMs: Date.now(),
            });
            this.bus.publish(
              'transcript',
              { type: 'appended', agentId: convId, entry: cmpEntry },
              { ownerUserId: conversation.ownerUserId, agentId: convId },
            );
            turnState.stepIndex = Math.max(-1, turnState.stepIndex - 1);
            continue;
          }
        }
        if (
          !stepLoopDetected &&
          !signal.aborted &&
          !hasVisibleText(textAccum) &&
          toolCalls.length === 0 &&
          turnState.canRetryProviderDecode(err)
        ) {
          turnState.recordProviderDecodeRetry();
          skipPerStepCounterReset = true;
          turnState.stepIndex = Math.max(-1, turnState.stepIndex - 1);
          continue;
        }
        if (stepLoopDetected) {
          // Handled cleanly below without aborting parent turn.
        } else if (!signal.aborted && !hasVisibleText(textAccum) && toolCalls.length === 0) {
          turnState.recordAbandonedStep(errMsg);
          throw err;
        } else {
          throw err;
        }
      } finally {
        cancelStreamingTimer();
        if (stepLoopDetected || stepSignal.aborted || stepPreemptedForSteer) {
          stepTools.discardAll();
        }
        if (steerHandle) this.turnSteer.setIdleSamplePreempter(convId, steerHandle, undefined);
        if ((signal.aborted || pivoted) && textEntryId && this.results.hasActiveEntry(convId, textEntryId)) {
          this.db.deleteTranscriptEntries(convId, [textEntryId]);
          this.bus.publish('transcript', { type: 'removed', agentId: convId, entryIds: [textEntryId] },
            { ownerUserId: conversation.ownerUserId, agentId: convId });
        }
      }

      turn.assertLive();
      if (pivoted || stepPreemptedForSteer) {
        turnState.stepIndex = Math.max(-1, turnState.stepIndex - 1);
        continue;
      }

      sentState = {
        ...plan.nextSentState,
        tools: offeredTools,
        model: lastCandidateInfo.model,
        providerId: lastCandidateInfo.providerId,
      };
      this.setSentPrefixState(prefixCacheKey, sentState);
      const sentFingerprint = requestFingerprint();
      this.setLastRequestFingerprint(prefixCacheKey, sentFingerprint);
      this.contextCacheTracker.record(
        { scope: `${lastCandidateInfo.providerId}\n${lastCandidateInfo.model}`, prefixDigests: sentFingerprint.messageDigests },
        stepCacheReadTokens,
      );

      if (!sawUsage && (textAccum.length > 0 || reasoningAccum.length > 0 || toolCalls.length > 0)) {
        const estInput = Math.max(
          16,
          Math.ceil(
            plan.messages.reduce((s, m) => {
              const imgTokens = m.role === 'user' && m.images ? m.images.length * ESTIMATED_IMAGE_TOKENS : 0;
              return s + m.content.length / 4 + imgTokens;
            }, 0),
          ),
        );
        const estOutput = Math.max(8, Math.ceil((textAccum.length + reasoningAccum.length) / 4));
        agg.input += estInput;
        agg.output += estOutput;
        const estCostUsd = computeUsageCostUsd(
          { inputTokens: estInput, outputTokens: estOutput },
          this.router.getPricingForModel(lastCandidateInfo.model, {
            providerId: lastCandidateInfo.providerId,
            profileId: lastCandidateInfo.profileId,
          }),
        );
        this.db.recordUsage({
          userId,
          agentId: convId,
          providerId: lastCandidateInfo.providerId,
          profileId: lastCandidateInfo.profileId,
          model: lastCandidateInfo.model,
          input: estInput,
          output: estOutput,
          latencyMs: Math.max(1, Date.now() - stepStartMs),
          ttftMs: stepFirstTokenMs !== null ? Math.max(0, stepFirstTokenMs - stepStartMs) : undefined,
          generationMs: stepFirstTokenMs !== null ? Math.max(1, Date.now() - stepFirstTokenMs) : undefined,
          ...(estCostUsd !== null ? { costUsd: estCostUsd } : {}),
        });
      }

      const stepCallsSendToUser = toolCalls.some((tc) => tc.name === 'SendToUser');
      const postExplicitDeliveryWithoutNewWork =
        delivery.explicitDeliveries > 0 &&
        !delivery.workAfterDelivery &&
        toolCalls.length === 0;
      const alreadyDelivered = delivery.alreadyDelivered(textAccum);

      const willRetryLength =
        !stepLoopDetected &&
        toolCalls.length === 0 &&
        !signal.aborted &&
        !postExplicitDeliveryWithoutNewWork &&
        !(isSilenceAllowedTurn && delivery.visible && !delivery.workAfterDelivery) &&
        turnState.canRetryLengthTruncation(stepStopReason, false);

      // Finalize open text entry (or hold truncated draft while retrying length continuation in the same turn)
      const rawStepTextBeforeSuppress = textAccum;
      const verificationEcho = verificationReply !== undefined && verificationReply === textAccum.trim();
      if (!willRetryLength) verificationReply = undefined;
      const silentSentinelOpts = {
        afterSend: delivery.toolDeliveries > 0,
        silenceAllowed: isSilenceAllowedTurn,
      };
      const suppressTrailingText =
        verificationEcho ||
        !hasVisibleText(textAccum) ||
        stepCallsSendToUser ||
        postExplicitDeliveryWithoutNewWork ||
        alreadyDelivered ||
        (Boolean(turnOpts?.isOnboarding) && delivery.toolDeliveries > 0) ||
        isSilentSentinelText(textAccum, silentSentinelOpts);
      if (willRetryLength) {
        if (!suppressTrailingText) {
          pendingLengthText = textAccum;
          pendingLengthEntryId = textEntryId;
          pendingLengthSeq = textSeq;
          pendingLengthTs = textTs;
        } else if (textEntryId) {
          this.db.deleteTranscriptEntries(convId, [textEntryId]);
          this.bus.publish(
            'transcript',
            { type: 'removed', agentId: convId, entryIds: [textEntryId] },
            { ownerUserId: conversation.ownerUserId, agentId: convId },
          );
          textAccum = '';
          textEntryId = null;
        }
      } else if (suppressTrailingText) {
        if (textEntryId) {
          this.db.deleteTranscriptEntries(convId, [textEntryId]);
          this.bus.publish(
            'transcript',
            { type: 'removed', agentId: convId, entryIds: [textEntryId] },
            { ownerUserId: conversation.ownerUserId, agentId: convId },
          );
        }
        textAccum = '';
        textEntryId = null;
      } else if (textEntryId) {
        textAccum = stripLeadingBlankOrInvisible(textAccum);
        const doneMsg = this.db.updateTranscriptEntry(convId, {
          kind: 'send-message',
          id: textEntryId,
          seq: textSeq ?? undefined,
          streaming: false,
          requestId,
          ...(regeneratedFromEntryId ? { regeneratedFromEntryId } : {}),
          ...(author ? { author } : {}),
          message: { type: 'text', content: textAccum },
          timestampMs: textTs ?? Date.now(),
        });
        this.bus.publish(
          'transcript',
          { type: 'updated', agentId: convId, entry: doneMsg },
          { ownerUserId: conversation.ownerUserId, agentId: convId },
        );
        if (hasVisibleText(textAccum)) {
          delivery.recordVisibleReply();
        }
      } else if (hasVisibleText(textAccum)) {
        textAccum = stripLeadingBlankOrInvisible(textAccum);
        textEntryId = `reply-${uuid().slice(0, 12)}`;
        const doneMsg = this.db.appendTranscriptEntry(convId, {
          kind: 'send-message',
          id: textEntryId,
          streaming: false,
          requestId,
          ...(regeneratedFromEntryId ? { regeneratedFromEntryId } : {}),
          ...(author ? { author } : {}),
          message: { type: 'text', content: textAccum },
          timestampMs: textTs ?? Date.now(),
        });
        this.bus.publish(
          'transcript',
          { type: 'appended', agentId: convId, entry: doneMsg },
          { ownerUserId: conversation.ownerUserId, agentId: convId },
        );
        delivery.recordVisibleReply();
      }

      if (stepLoopDetected) {
        const info = textLoopDetector.check() ?? reasoningLoopDetector.check();
        const decision = turnState.onMultiMessageLoopDetected();
        if (decision === 'nudge' && !signal.aborted && toolCalls.length === 0 && textAccum.trim().length === 0) {
          addReminder(
            createLoopReminderMessage({
              kind: info?.loopKind ?? 'single_message_multi_line',
              evidenceFingerprint: info?.evidenceFingerprint,
            }),
          );
          continue;
        }
        loopBrokeEarly = true;
        break;
      }

      if (toolCalls.length === 0) {
        if (signal.aborted) {
          loopBrokeEarly = true;
          break;
        }
        if (willRetryLength) {
          if (hasVisibleText(textAccum)) {
            messages.push({ role: 'assistant', content: textAccum });
            addReminder({ role: 'user', content: LENGTH_CONTINUATION_PROMPT });
          } else {
            addReminder({ role: 'user', content: LENGTH_REASONING_TRUNCATION_PROMPT });
          }
          turnState.recordLengthContinuation();
          skipPerStepCounterReset = true;
          continue;
        }
        const canRetryAfterEmpty =
          !delivery.visible ||
          (delivery.workAfterDelivery && !delivery.hasVoiceReply);
        const intentionalSilentReply = isExplicitSilentReply(rawStepTextBeforeSuppress, silentSentinelOpts);
        if (
          !isSilenceAllowedTurn &&
          !verificationEcho &&
          !intentionalSilentReply &&
          canRetryAfterEmpty &&
          !(delivery.explicitDeliveries > 0 && !delivery.workAfterDelivery) &&
          !(delivery.hasVoiceReply && !delivery.workAfterDelivery) &&
          turnState.canRetryEmptyResponse(textAccum, false, stepStopReason, signal.aborted)
        ) {
          addReminder({
            role: 'user',
            content: dualBrainEnabled
              ? createFrontdeskEmptyResponseNudgePrompt([...offeredToolNames])
              : EMPTY_RESPONSE_NUDGE_PROMPT,
          });
          turnState.recordEmptyResponseRetry();
          continue;
        }
        // No Phantom Dispatch guardrail: never let the model promise deferred work when zero tools/workers were started.
        if (
          !isSilenceAllowedTurn &&
          !this.isDemoLlmMode() &&
          phantomDispatchRetries === 0 &&
          turnToolNamesUsed.length === 0 &&
          delivery.explicitDeliveries === 0 &&
          hasVisibleText(textAccum) &&
          detectPhantomDispatchText(textAccum) &&
          !this.listSubagents(convId).some((s) => s.status === 'running') &&
          !this.backgroundJobs.listJobs(convId).some((j) => j.status === 'running')
        ) {
          phantomDispatchRetries += 1;
          if (textEntryId) {
            this.db.deleteTranscriptEntries(convId, [textEntryId]);
            this.bus.publish(
              'transcript',
              { type: 'removed', agentId: convId, entryIds: [textEntryId] },
              { ownerUserId: conversation.ownerUserId, agentId: convId },
            );
            textEntryId = null;
            delivery.visible = false;
          }
          addReminder({
            role: 'user',
            content:
              'Reminder: No tool call or background worker has been started yet. Do NOT reply with a promise to check later — actually invoke the needed tool(s) right now (or answer directly if no tool is needed).',
          });
          continue;
        }
        // Catch unbacked "I'll get back to you / 稍后告诉你" promises when no background work is running.
        if (
          !isSilenceAllowedTurn &&
          !this.isDemoLlmMode() &&
          !unbackedPromiseNudged &&
          hasVisibleText(textAccum) &&
          promisesLaterReport(textAccum) &&
          !schedulesFutureWork(turnToolNamesUsed) &&
          !this.listSubagents(convId).some((s) => s.status === 'running') &&
          !this.backgroundJobs.listJobs(convId).some((j) => j.status === 'running')
        ) {
          unbackedPromiseNudged = true;
          messages.push({ role: 'assistant', content: textAccum });
          addReminder({
            role: 'user',
            content: createUnbackedPromiseNudgePrompt({
              dualBrainFrontdesk: dualBrainEnabled,
              offeredToolNames: [...offeredToolNames],
            }),
          });
          continue;
        }
        // Before exiting cleanly, gently nudge verification if code/config edits were not verified.
        if (!isSilenceAllowedTurn) {
          const verifyNudge = verificationTracker.shouldNudgeVerification({
            offeredToolNames,
            remainingSteps: turnState.maxSteps - turnState.stepIndex - 1,
            isDemoLlmMode: this.isDemoLlmMode(),
            skipForVoiceOrCompanion: this.history.isCompanionOrConciseBot(speaker),
          });
          if (verifyNudge) {
            if (hasVisibleText(textAccum)) {
              verificationReply = textAccum.trim();
              messages.push({ role: 'assistant', content: textAccum });
            }
            addReminder({ role: 'user', content: verifyNudge });
            continue;
          }
        }
        // If the user steered a follow-up message while this step was running, keep going in the same turn.
        if (steerHandle && this.turnSteer.hasPending(convId)) {
          if (hasVisibleText(textAccum)) {
            messages.push({ role: 'assistant', content: textAccum });
          }
          continue;
        }
        if (textEntryId && hasVisibleText(textAccum)) delivery.reportDelivered(turnState.stepIndex);
        loopBrokeEarly = true;
        break;
      }
      if (signal.aborted) {
        loopBrokeEarly = true;
        break;
      }

      if (markedComposing || Boolean(textEntryId)) {
        markedComposing = false;
        this.db.updateAgentFields(convId, { isComposingMessage: false });
        const recAfterText = this.db.getAgentRecord(convId);
        if (recAfterText) {
          this.bus.publish(
            'agent-upserted',
            { agent: this.db.toAgentSummary(recAfterText) },
            { ownerUserId: conversation.ownerUserId, agentId: convId },
          );
        }
      }

      turnState.hadToolWork = true;
      for (const tc of toolCalls) {
        turnToolNamesUsed.push(tc.name);
      }
      messages.push({
        role: 'assistant',
        content: textAccum.trim().length > 0 ? textAccum : '',
        toolCalls,
        ...(reasoningAccum ? { reasoning: reasoningAccum } : {}),
        ...(reasoningAccum && lastCandidateOrigin ? { reasoningOrigin: lastCandidateOrigin } : {}),
        ...(thinkingBlocks.length > 0 ? { thinkingBlocks } : {}),
      });

      const batch = createTurnToolBatch(this.toolBatchDeps, {
        conversation, speaker, userId, requestId, isGroup, author, regeneratedFromEntryId,
        turn, stepSignal, turnState, steerHandle, turnTaskIntent, pendingWorkKey: turnOpts?.pendingWorkKey,
        toolCallCount: turnToolNamesUsed.length, messages, toolCalls, stepTools, timeoutSuspension,
        delivery, verificationTracker,
      });
      let batchResult: TurnToolResult;
      try {
        batchResult = await batch.run();
        batch.assertStepLive();
      } catch (err) {
        if (!stepSignal.aborted) throw err;
        batch.interrupt(pivoted);
        if (signal.aborted || !pivoted) throw err;
        continue;
      } finally {
        batch.dispose();
      }

      if (batchResult.paused) {
        batch.pause(batchResult);
        loopBrokeEarly = true;
        break;
      }

      delivery.recordBatch(toolCalls, batch, turnState.stepIndex);

      if (!this.isDemoLlmMode()) {
        explorationTracker.recordToolStep(toolCalls.map((tc) => tc.name));
        const convergenceReminder = explorationTracker.maybeGetConvergenceReminder();
        if (convergenceReminder) {
          addReminder({ role: 'user', content: convergenceReminder });
        }
      }

      if (
        (delivery.shouldEndTurn || dualBrainEnabled) &&
        !signal.aborted &&
        !(steerHandle && this.turnSteer.hasPending(convId)) &&
        (delivery.shouldEndTurn || delivery.canFinishFrontdesk(toolCalls, batch, textAccum))
      ) {
        loopBrokeEarly = true;
        break;
      }

      const { cuaVisual, repeatHardBreak } = appendToolFeedback({
        batch, batchResult, toolCalls, offeredToolNames, turnState, repeatTracker, messages,
        sentMessages: plan.messages, addReminder,
        buildVisionObservationMessage: (...args) => this.buildVisionObservationMessage(...args),
      });
      lastStepWasCuaVisual = cuaVisual;
      if (repeatHardBreak) {
        const stopEntry = this.db.appendTranscriptEntry(convId, {
          kind: 'send-message',
          id: `reply-${uuid().slice(0, 12)}`,
          streaming: false,
          requestId,
          ...(author ? { author } : {}),
          message: {
            type: 'text',
            content:
              /[\u4e00-\u9fff]/.test(lastUserPromptText)
                ? `同一步尝试了 ${repeatHardBreak} 次都没有新进展，我已停止重试。`
                : `Stopped after ${repeatHardBreak} attempts at the same action without progress.`,
          },
          timestampMs: Date.now(),
        });
        this.bus.publish(
          'transcript',
          { type: 'appended', agentId: convId, entry: stopEntry },
          { ownerUserId: conversation.ownerUserId, agentId: convId },
        );
        loopBrokeEarly = true;
        break;
      }

      // Multi-message tool-call loop detection (with f998b54 noProgress semantics).
      const loopCheck = checkForAgentMessageLooping({
        currentMessages: messages,
        isToolCall: true,
        minRepetitions: 3,
        shouldOnlyCheckToolArgs: true,
      });
      let semanticLoopTriggered = false;
      if (
        !loopCheck.loopDetected &&
        turnState.stepIndex >= 6 &&
        turnState.stepIndex % 3 === 0 &&
        !this.isDemoLlmMode()
      ) {
        const loopGate = await this.router.resolveDecisionProvider({ scenario: 'decisionGate' }).catch(() => null);
        if (loopGate && loopGate.provider.kind !== 'openai-moderation') {
          const recentSteps = recentToolSteps(messages);
          const sem = await decideSemanticLoopProgress(loopGate.provider, { recentSteps, signal });
          this.router.recordDecisionLog({
            agentId: convId,
            scenario: 'semanticLoop',
            providerId: loopGate.providerId,
            model: loopGate.model,
            ok: sem.decision !== null,
            label: sem.decision,
            ...(sem.latencyMs !== undefined ? { latencyMs: sem.latencyMs } : {}),
          });
          semanticLoopTriggered = sem.decision === 'STUCK_LOOP';
        }
      }
      turn.assertLive();
      if (pivoted) continue;
      if (loopCheck.loopDetected || semanticLoopTriggered) {
        const action = turnState.onMultiMessageLoopDetected();
        if (action === 'nudge') {
          addReminder(
            createLoopReminderMessage({
              kind: loopCheck.loopDetected ? loopCheck.loopKind : 'multi_message',
              evidenceFingerprint: loopCheck.loopDetected ? loopCheck.evidenceFingerprint : undefined,
            }),
          );
        } else {
          const stopIsZh = /[\u4e00-\u9fff]/.test(lastUserPromptText);
          const stopEntry = this.db.appendTranscriptEntry(convId, {
            kind: 'send-message',
            id: `reply-${uuid().slice(0, 12)}`,
            streaming: false,
            requestId,
            ...(author ? { author } : {}),
            message: {
              type: 'text',
              content: stopIsZh
                ? '刚才这步反复重试都没有新进展，我先停下来了。你可以告诉我换个方式处理，或者直接说接下来怎么做。'
                : 'Stopped repeating the same tool calls without making progress. Please let me know how you would like to proceed.',
            },
            timestampMs: Date.now(),
          });
          this.bus.publish(
            'transcript',
            { type: 'appended', agentId: convId, entry: stopEntry },
            { ownerUserId: conversation.ownerUserId, agentId: convId },
          );
          loopBrokeEarly = true;
          break;
        }
      }

      delivery.remindProgress(toolCalls, turnState, turnOpts, () => this.isDemoLlmMode(), addReminder);

      // Best-effort speculative background summarization once context crosses 85% threshold.
      const thresholdTokens = autoCompactionThreshold(lastCandidateInfo);
      if (!this.isDemoLlmMode() && thresholdTokens > 0) {
        if (plan.estimatedTokens >= Math.floor(thresholdTokens * 0.85)) {
          const activeAll = this.db.getTranscriptTail(convId, undefined, 2000).entries.filter(
            (e) => !(e as { branched?: boolean }).branched,
          );
          const bgArchive = activeAll.length > 16 ? activeAll.slice(0, activeAll.length - 16) : activeAll;
          const bgEntries = bgArchive as unknown as SummarizableEntry[];
          this.summarizer.maybeStartBackgroundSummarization({
            agentId: convId,
            entries: bgEntries,
            estimatedTokens: plan.estimatedTokens,
            summaryThresholdTokens: thresholdTokens,
            warmPrefix: this.buildWarmCompactionPrefix(convId),
            streamSummaryFn: (p) => this.summaries.streamSummaryText(p),
          });
        }
      }
      lastStepExecutedToolCalls = toolCalls.length > 0;
      void lastCandidateInfo;
    }

    const hitMaxSteps = !loopBrokeEarly && !signal.aborted && lastStepExecutedToolCalls;
    if (
      hitMaxSteps &&
      !turnOpts?.isOnboarding &&
      !signal.aborted &&
      !this.pendingWorkLedger.shuttingDown &&
      this.isAgentAlive(convId)
    ) {
      let wrapUpText = '';
      let wrapUpSuppressedSilent = false;
      try {
        const wrapUp = await runMaxStepsWrapUp({
          db: this.db, bus: this.bus, router: this.router, contextCacheTracker: this.contextCacheTracker,
          isAgentAlive: (id) => this.isAgentAlive(id),
          getSentPrefixState: (key) => this.getSentPrefixState(key),
          setSentPrefixState: (key, state) => this.setSentPrefixState(key, state),
          planRequestContext: (...args) => this.planRequestContext(...args),
        }, {
          speaker,
          conversation,
          userId,
          requestId,
          messages,
          signal,
          streamingRepliesEnabled,
          scenario,
          routeSnapshot,
          author,
          regeneratedFromEntryId,
          maxSteps: turnState.maxSteps,
          prefixCacheKey,
          isSilenceAllowedTurn,
        });
        agg.input += wrapUp.usage.input;
        agg.output += wrapUp.usage.output;
        agg.cacheRead = (agg.cacheRead ?? 0) + (wrapUp.usage.cacheRead ?? 0);
        agg.cacheWrite = (agg.cacheWrite ?? 0) + (wrapUp.usage.cacheWrite ?? 0);
        agg.reasoning = (agg.reasoning ?? 0) + (wrapUp.usage.reasoning ?? 0);
        wrapUpText = wrapUp.text;
        wrapUpSuppressedSilent = wrapUp.suppressedSilent === true;
      } catch (wrapErr) {
        const aborted = wrapErr instanceof Error && wrapErr.name === 'AbortError';
        if (!aborted && !signal.aborted) {
          console.error(
            `[rokbot-host] max-steps wrap-up failed for ${convId}:`,
            wrapErr instanceof Error ? wrapErr.message : wrapErr,
          );
        }
      }
      if (!wrapUpText && !(isSilenceAllowedTurn && wrapUpSuppressedSilent) && !signal.aborted && this.isAgentAlive(convId)) {
        try {
          const fallbackEntry = this.db.appendTranscriptEntry(convId, {
            kind: 'send-message',
            id: `reply-${uuid().slice(0, 12)}`,
            streaming: false,
            requestId,
            ...(author ? { author } : {}),
            message: { type: 'text', content: createMaxStepsFallbackNotice(turnState.maxSteps) },
            timestampMs: Date.now(),
          });
          this.bus.publish(
            'transcript',
            { type: 'appended', agentId: convId, entry: fallbackEntry },
            { ownerUserId: conversation.ownerUserId, agentId: convId },
          );
        } catch (fallbackErr) {
          if (!isAgentGoneForeignKeyError(fallbackErr) || this.isAgentAlive(convId)) {
            console.error(
              `[rokbot-host] failed to append max-steps fallback notice for ${convId}:`,
              fallbackErr instanceof Error ? fallbackErr.message : fallbackErr,
            );
          }
        }
      }
    }
    } finally {
      const obs = this.lastObservedContext.get(convId);
      if (obs && obs.inFlight) {
        this.lastObservedContext.set(convId, { ...obs, inFlight: false });
      }
      if (this.db.db.open && this.isAgentAlive(convId)) {
        try {
          this.db.recomputeActiveProgress(convId);
        } catch {
          // non-fatal during shutdown
        }
      }
      sealSteering();
    }

    finishBotTurn({
      db: this.db, bus: this.bus, pendingWorkLedger: this.pendingWorkLedger, idleCompaction: this.idleCompaction,
      memoryExtractor: this.memoryExtractor, memoryManager: this.memoryManager, workingState: this.workingState,
      voice: this.voice, voiceActivity: this.voiceActivity,
      isAgentAlive: (id) => this.isAgentAlive(id),
      scheduleGoalRound: (...args) => this.scheduleGoalRound(...args),
      cancelScheduledGoalRound: (id) => this.cancelScheduledGoalRound(id),
    }, {
      conversation, userId, signal, loopBrokeEarly, isHiddenTurn, isCron: turnOpts?.role === 'automation',
      lastUserPromptText, messages: sentState?.messages ?? messages, agg,
    });

    return agg;
  }

  /**
   * Continue after the user answered a form or widget. In a group only the member that asked goes on,
   * behind whatever runs there now; a 1:1 chat that is already busy reads the answer in that turn.
   */
  private resumeAfterCard(agent: AgentRecord, card: TolerantTranscriptEntry, promptText: string): void {
    const authorId = (card as { author?: { id?: string } }).author?.id;
    const sm = card as { message?: { widget?: { groupRoomId?: string }; form?: { groupRoomId?: string } } };
    const originGroupId = sm.message?.widget?.groupRoomId ?? sm.message?.form?.groupRoomId;
    if (originGroupId && !agent.isGroup) {
      this.runFollowUpTurn(originGroupId, agent.ownerUserId, promptText, { groupSpeakerIds: [agent.id] });
      return;
    }
    if (agent.isGroup && authorId) {
      this.runFollowUpTurn(agent.id, agent.ownerUserId, promptText, { groupSpeakerIds: [authorId] });
    } else if (!this.turns.busy(agent.id)) {
      this.runFollowUpTurn(agent.id, agent.ownerUserId, promptText);
    }
  }

  private scheduleGoalRound(convId: string, userId: string, expectedVersion: number): void {
    this.cancelScheduledGoalRound(convId);
    const timer = setTimeout(() => {
      this.goalContinuationTimers.delete(convId);
      if (this.pendingWorkLedger.shuttingDown || !this.db.db.open) return;
      const goal = this.db.getAgentGoal(convId);
      if (!goal || goal.status !== 'active' || goal.mode !== 'same_session' || goal.version !== expectedVersion) {
        return;
      }
      const wsSummary = this.workingState.formatForPrompt(convId);
      const nextPrompt = buildGoalContinuationPrompt(goal, wsSummary);
      void this.runHiddenTurn(convId, userId, nextPrompt, { role: 'parent' });
    }, 100);
    timer.unref?.();
    this.goalContinuationTimers.set(convId, timer);
  }

  async rollbackFilesForRequests(
    agentId: string,
    userId: string,
    requestIds: readonly string[],
  ): Promise<{ restored: string[]; removed: string[]; errors: Array<{ path: string; error: string }> }> {
    if (requestIds.length === 0) return { restored: [], removed: [], errors: [] };
    try {
      const box = this.boxManager.resolveBoxForAgent(agentId, userId);
      if (box.kind === 'none' || box.kind === 'unavailable') {
        return { restored: [], removed: [], errors: [] };
      }
      const client = this.boxManager.getClientForAgent(agentId, userId);
      if (!client) return { restored: [], removed: [], errors: [] };
      return await rollbackSnapshotsForRequests(this.db, client, agentId, requestIds);
    } catch (err) {
      return {
        restored: [],
        removed: [],
        errors: [{ path: '*', error: err instanceof Error ? err.message : String(err) }],
      };
    }
  }

  getSessionProjection(agentId: string): SessionProjection {
    const ag = this.db.getAgentRecord(agentId);
    const pendingRow = this.db.db
      .prepare("SELECT COUNT(*) AS cnt FROM approvals WHERE agent_id = ? AND status = 'pending'")
      .get(agentId) as { cnt?: number } | undefined;
    const snapRow = this.db.db
      .prepare('SELECT COUNT(*) AS cnt FROM turn_file_snapshots WHERE agent_id = ?')
      .get(agentId) as { cnt?: number } | undefined;
    return buildSessionProjection({
      agentId,
      isRunning: Boolean(ag?.isRunning) || this.turns.current(agentId)?.state === 'WAITING_TOOL',
      awaitingUserResponse: ag?.awaitingUserResponse ?? null,
      plan: this.planMode.get(agentId),
      goal: this.db.getAgentGoal(agentId),
      workingState: this.workingState.get(agentId),
      activeSubagents: this.listSubagents(agentId).map((sub) => {
        const live = this.subagentLiveActivity.get(sub.id);
        return live ? { ...sub, currentActivity: live.activity } : sub;
      }),
      backgroundJobs: this.backgroundJobs.listJobs(agentId),
      pendingApprovalsCount: Number(pendingRow?.cnt ?? 0),
      fileSnapshotsCount: Number(snapRow?.cnt ?? 0),
      recentSpans: this.tracer.getRecentSpans(30, agentId),
    });
  }

  listSubagents(parentAgentId: string): SubagentRecord[] {
    return this.subagents.listSubagents(parentAgentId);
  }

  resolveAgentExecutionMode(userId: string, agentId?: string): ExecutionMode {
    const settings = this.db.getHostSettings(userId);
    const agentRec = agentId ? this.db.getAgentRecord(agentId) : undefined;
    return resolveEffectiveExecutionMode(settings, agentRec);
  }

  isDualBrainFrontdeskEnabled(_userId: string, _agentId?: string): boolean {
    return false;
  }

  private appendReplyToPrompt(agentId: string, text: string, replyTo?: string): string {
    const rid = typeof replyTo === 'string' ? replyTo.trim() : '';
    if (!rid) return text;
    const note = formatReplyToContext(this.db, agentId, rid);
    return text ? `${text}\n\n${note}` : note;
  }

  runSidecarQuickReply(
    agent: AgentRecord,
    userId: string,
    promptText: string,
    signal?: AbortSignal,
    liveStatusContext?: string,
    replyTo?: string,
  ): Promise<boolean> {
    return runSidecarQuickReply({
      db: this.db, bus: this.bus, router: this.router,
      isDemoLlmMode: () => this.isDemoLlmMode(),
      appendReplyToPrompt: (...args) => this.appendReplyToPrompt(...args),
    }, agent, userId, promptText, signal, liveStatusContext, replyTo);
  }

  cancelActiveTool(agentId: string): { ok: boolean; cancelled: boolean } {
    const cancelled = this.turnSteer.cancelActiveTool(agentId);
    if (cancelled) {
      this.syncActiveProgress(agentId, { publish: true });
    }
    return { ok: true, cancelled };
  }

  stopBackgroundJob(agentId: string, jobId: string) {
    const res = this.backgroundJobs.stopJob(agentId, jobId);
    this.syncActiveProgress(agentId, { publish: true });
    return res;
  }

  async resolvePlanDecision(
    agentId: string,
    userId: string,
    decision: 'approve' | 'reject' | 'exit',
    feedback = '',
  ) {
    const plan =
      decision === 'approve'
        ? this.planMode.approve(agentId, feedback)
        : decision === 'reject'
          ? this.planMode.reject(agentId, feedback)
          : this.planMode.exit(agentId);
    this.syncActiveProgress(agentId, { publish: true });
    if (decision === 'approve') {
      const prompt = feedback.trim()
        ? `计划已确认，请按计划开始执行。补充说明：${feedback.trim()}`
        : '计划已确认，请按计划开始执行。';
      await this.sendPrompt({ agentId, userId, prompt, clientNonce: `plan-approve-${uuid().slice(0, 12)}` });
    }
    return { ok: true, plan };
  }

  controlGoal(agentId: string, action: 'pause' | 'resume' | 'clear') {
    if (action === 'clear') {
      this.cancelScheduledGoalRound(agentId);
      this.db.clearAgentGoal(agentId);
      this.syncActiveProgress(agentId, { publish: true });
      return { ok: true, goal: null };
    }
    const existing = this.db.getAgentGoal(agentId);
    if (!existing) {
      return { ok: false, error: 'No active goal found', goal: null };
    }
    const nextStatus = action === 'pause' ? 'paused' : 'active';
    if (nextStatus === 'paused') {
      this.cancelScheduledGoalRound(agentId);
    }
    const goal = this.db.upsertAgentGoal({
      ...existing,
      status: nextStatus,
      ...(nextStatus === 'active'
        ? { blockCode: null, blockReason: null, consecutiveNoProgress: 0, consecutiveErrors: 0 }
        : {}),
      version: existing.version + 1,
      updatedAtMs: Date.now(),
    });
    this.syncActiveProgress(agentId, { publish: true });
    if (nextStatus === 'active') {
      const ownerId = this.db.getAgentRecord(agentId)?.ownerUserId ?? '';
      if (ownerId) {
        this.scheduleGoalRound(agentId, ownerId, goal.version);
      }
    }
    return { ok: true, goal };
  }

  async runVoiceTurn(
    agentId: string,
    userId: string,
    userText: string,
    signal?: AbortSignal,
  ): Promise<{ text: string; ok: boolean }> {
    return this.streamVoiceTurn(agentId, userId, userText, () => {}, signal);
  }

  emitWebhookEvent(agentId: string | null, eventName: WebhookEventName, payload: Record<string, unknown>) {
    return this.webhooks.emitWebhookEvent(agentId, eventName, payload);
  }

  drainWebhooks() {
    return this.webhooks.drainWebhooks();
  }

  private publishToolArtifacts(...args: Parameters<ToolResultPublisher['publishToolArtifacts']>) {
    return this.results.publishToolArtifacts(...args);
  }

  private syncTurnAttachmentsToBox(conversationAgentId: string, tail: TolerantTranscriptEntry[]) {
    return this.turnAttachments.syncTurnAttachmentsToBox(conversationAgentId, tail);
  }

  private collectVisionFrames(execRes: ToolExecutionResult) {
    return this.turnAttachments.collectVisionFrames(execRes);
  }

  private buildVisionObservationMessage(frames: VisionFrame[], sent: ChatMessage[]) {
    return this.turnAttachments.buildVisionObservationMessage(frames, sent);
  }

  private buildWarmCompactionPrefix(agentId: string) {
    return this.history.buildWarmCompactionPrefix(agentId);
  }

  private buildChatHistory(...args: Parameters<ChatHistory['buildChatHistory']>) {
    return this.history.buildChatHistory(...args);
  }

  setMcpQuestionResolutionHook(handler: Parameters<ApprovalCoordinator['setMcpQuestionResolutionHook']>[0]) {
    return this.approvals.setMcpQuestionResolutionHook(handler);
  }

  private subagentApprovalWaiterKey(agentId: string, entryId: string) {
    return this.approvals.subagentApprovalWaiterKey(agentId, entryId);
  }

  private cancelPendingSubagentApproval(approvalTargetId: string, entryId: string, reason: string) {
    return this.approvals.cancelPendingSubagentApproval(approvalTargetId, entryId, reason);
  }

  resolveApproval(params: Parameters<ApprovalCoordinator['resolveApproval']>[0]) {
    return this.approvals.resolveApproval(params);
  }

  submitUserForm(agentId: string, entryId: string, values: Record<string, unknown>) {
    return this.approvals.submitUserForm(agentId, entryId, values);
  }

  dismissUserForm(agentId: string, entryId: string) {
    return this.approvals.dismissUserForm(agentId, entryId);
  }

  respondToWidget(agentId: string, entryId: string, value: unknown) {
    return this.approvals.respondToWidget(agentId, entryId, value);
  }

  dismissWidget(agentId: string, entryId: string) {
    return this.approvals.dismissWidget(agentId, entryId);
  }

  private executeSubagentLoop(params: Parameters<WorkerLoop['executeSubagentLoop']>[0]) {
    return this.workerLoop.executeSubagentLoop(params);
  }

  runSubagent(params: Parameters<WorkerDelegation['runSubagent']>[0]) {
    return this.delegation.runSubagent(params);
  }

  spawnBackgroundSubagent(params: Parameters<WorkerDelegation['spawnBackgroundSubagent']>[0]) {
    return this.delegation.spawnBackgroundSubagent(params);
  }

  messageSubagent(params: Parameters<WorkerDelegation['messageSubagent']>[0]) {
    return this.delegation.messageSubagent(params);
  }

  runRalphLoop(params: Parameters<WorkerDelegation['runRalphLoop']>[0]) {
    return this.delegation.runRalphLoop(params);
  }

  runWorkflow(params: Parameters<WorkerDelegation['runWorkflow']>[0]) {
    return this.delegation.runWorkflow(params);
  }

  getRecentStickyWorker(convId: string) {
    return this.delegation.getRecentStickyWorker(convId);
  }

  dispatchWorkerTask(params: Parameters<WorkerDelegation['dispatchWorkerTask']>[0]) {
    return this.delegation.dispatchWorkerTask(params);
  }

  checkWorkerStatus(params: Parameters<WorkerDelegation['checkWorkerStatus']>[0]) {
    return this.delegation.checkWorkerStatus(params);
  }

  messageWorker(params: Parameters<WorkerDelegation['messageWorker']>[0]) {
    return this.delegation.messageWorker(params);
  }

  cancelWorker(params: Parameters<WorkerDelegation['cancelWorker']>[0]) {
    return this.delegation.cancelWorker(params);
  }

  awaitSubagent(...args: Parameters<WorkerDelegation['awaitSubagent']>) {
    return this.delegation.awaitSubagent(...args);
  }

  steerSubagent(subagentId: string, message: string, parentAgentId?: string) {
    return this.delegation.steerSubagent(subagentId, message, parentAgentId);
  }

  stopSubagent(subagentId: string, reason?: string, parentAgentId?: string) {
    return this.delegation.stopSubagent(subagentId, reason, parentAgentId);
  }

  createVoiceScreenTimeline(agentId: string, userId: string, callId: string) {
    return this.screens.createVoiceScreenTimeline(agentId, userId, callId);
  }

  synthesizeTeachSkill(agentId: string, userId: string, input: TeachSynthesisInput) {
    return this.screens.synthesizeTeachSkill(agentId, userId, input);
  }

  getMainThreadVoiceStatus(agentId: string) {
    return this.voice.getMainThreadVoiceStatus(agentId);
  }

  getVoiceWorkerStatus(agentId: string) {
    return this.voice.getVoiceWorkerStatus(agentId);
  }

  cancelVoiceTasks(agentId: string, reason?: string) {
    return this.voice.cancelVoiceTasks(agentId, reason);
  }

  private dispatchVoiceWorkerTask(params: Parameters<VoiceBridge['dispatchVoiceWorkerTask']>[0]) {
    return this.voice.dispatchVoiceWorkerTask(params);
  }

  streamVoiceTurn(...args: Parameters<VoiceBridge['streamVoiceTurn']>) {
    return this.voice.streamVoiceTurn(...args);
  }

  inspectContext(...args: Parameters<ContextMaintenance['inspectContext']>) {
    return this.maintenance.inspectContext(...args);
  }

  /**
   * Non-destructively split & slim heavy historical tool-call / tool-result bursts
   * out of a Bot's live main-thread context while preserving all visual chat history.
   */
  slimLegacyContext(...args: Parameters<ContextMaintenance['slimLegacyContext']>) {
    return this.maintenance.slimLegacyContext(...args);
  }

  /**
   * Compact a persisted worker/sticky-subagent session independently of the main thread.
   */
  compactWorkerContext(agentId: string, subagentId: string, opts?: { useLlm?: boolean }) {
    return this.maintenance.compactWorkerContext(agentId, subagentId, opts);
  }

  compactIdleWorkersForAgent(...args: Parameters<ContextMaintenance['compactIdleWorkersForAgent']>) {
    return this.maintenance.compactIdleWorkersForAgent(...args);
  }

  compactAllWorkers(agentId: string, opts?: { useLlm?: boolean }) {
    return this.maintenance.compactAllWorkers(agentId, opts);
  }

  compactScopedContext(...args: Parameters<ContextMaintenance['compactScopedContext']>) {
    return this.maintenance.compactScopedContext(...args);
  }

  /** Retire a worker session or clear the conversation's sticky worker binding. */
  resetWorkerContext(agentId: string, subagentId?: string) {
    return this.maintenance.resetWorkerContext(agentId, subagentId);
  }

  compactContext(...args: Parameters<ContextMaintenance['compactContext']>) {
    return this.maintenance.compactContext(...args);
  }
}
