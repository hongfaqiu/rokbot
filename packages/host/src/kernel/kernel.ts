import type { AttachmentReader, PrefixBreakReason, PrefixCacheStatus, SendPromptInput, WebhookEventName } from './kernel/helpers.js';
import path from 'node:path';
import type { ExecutionMode, ScenarioKey, TolerantTranscriptEntry } from '@rokbot/protocol';
import type { EventBus } from '../events/bus.js';
import type { BoxManager } from '../box/client.js';
import { resolveLongestExistingRealPath } from '../box/host-local-box.js';
import type { ConnectorsManager } from '../connectors/manager.js';
import type { PushDispatcher } from '../notifications/push.js';
import { getPluginEngine } from '../plugins/engine.js';
import { getDecryptedEnvForAgent } from '../server/r24-routes.js';
import type { AgentRecord, HostDatabase } from '../storage/db.js';
import { ApprovalExpirySweeper } from './approval-expiry.js';
import type { AutoReviewAppliedRule, AutoReviewCacheEntry } from './auto-review.js';
import type { TeachSynthesisInput, TeachSynthesisOutput } from './teach.js';
import { AutoCompactionController } from './compaction.js';
import type { CuaRelay } from './cua-relay.js';
import { ContextCacheTracker, BackgroundJobManager, FileObservationGuard, FireAndForgetCheckpointWrites, HybridMemoryEngine, IdleCompactionScheduler, MemoryExtractionController, MemoryLifecycleScheduler, MemoryRuntimeManager, ModelObservationRecorder, PendingToolBatchStore, PersistentShellTracker, PlanModeManager, SpanCollector, type SessionProjection, type SceneDigestResult, type SceneLogEntry, type TimelineFrame, type WorkflowResult, type WorkflowSpec, VoiceScreenTimeline, SubagentRuntime, SummarizationOrchestrator, ToolExecutionJournal, ToolSpillStore, TurnSteerController, WorkingStateProjector, WorkerResourceLock, type ParkedToolBatch, type SubagentRecord, type WorktreeInfo } from './engine/index.js';
import type { ForkPrefixParityResult } from './engine/fork-prefix.js';
import { GroupOrchestrator } from './group-orchestrator.js';
import { ProactiveEngine } from './proactive.js';
import { PromptAssembler, type PromptRole } from './prompt-assembler.js';
import type { ChatMessage, FetchLike, ToolCall, ToolSpec, Usage } from './providers/types.js';
import type { ModelRouter } from './router.js';
import type { AutomationScheduler } from './scheduler.js';
import { ToolRunner, type ToolExecutionResult } from './tools.js';
import { BackgroundWorkWatchdog, PendingWorkLedger } from './turn-continuity.js';
import { type RequestFingerprint, type SentPrefixState, type GroupRelay, type TurnOptions, type RawAttachmentRef } from './kernel/helpers.js';
export { type PrefixCacheStatus, type WorkerContextSnapshot, type PrefixBreakReason, computeActiveTranscriptWindow, stablePrefixMessageDigest, isAgentGoneForeignKeyError, WEBHOOK_EVENT_NAMES, type WebhookEventName, validateWebhookTargetUrl, deliverOutboundWebhook, type SendPromptInput, isUserVoiceHabitCandidate, type AttachmentReader, stripVoiceEchoWrapper, stripVoiceProsodyTagsForDedupe, isLongTaskToolName, isSilentSentinelText, LOCAL_ONBOARDING_KICKSTART_PROMPT } from './kernel/helpers.js';
import { createKernelBackgroundJobs, createKernelBackgroundWatchdog, createKernelIdleCompaction, createKernelSubagentRuntime, createKernelToolRunner, wireKernelDbAndProactiveHooks } from './kernel/hooks-wiring.js';
import * as voiceScreenTimeline from './kernel/voice-screen-timeline.js';
import * as promptEntry from './kernel/prompt-entry.js';
import * as turnExecution from './kernel/turn-execution.js';
import * as chatHistory from './kernel/chat-history.js';
import * as botLoop from './kernel/bot-loop.js';
import * as botLoopSupport from './kernel/bot-loop-support.js';
import * as cardResolutions from './kernel/card-resolutions.js';
import * as subagentLoop from './kernel/subagent-loop.js';
import * as workersGoals from './kernel/workers-goals.js';
import * as voiceTurns from './kernel/voice-turns.js';
import * as contextCompaction from './kernel/context-compaction.js';

export class AgentKernel {
  readonly queues = new Map<string, Promise<void>>();
  readonly agentEpochs = new Map<string, number>();
  readonly activeAborts = new Map<string, AbortController>();
  readonly compactTimestamps = new Map<string, number[]>();
  readonly pendingWebhooks = new Set<Promise<void>>();
  readonly boxAttachmentMap = new Map<string, Map<string, string>>();
  readonly boxHostDataAccessible = new Map<string, boolean>();
  readonly backgroundWakeSkip = new Set<string>();
  readonly waitingTurns = new Map<string, number>();
  readonly voiceDispatchedAgents = new Map<string, { task: string; atMs: number }>();
  readonly lastStickyVoiceWorkerByConv = new Map<
    string,
    { subagentId: string; summary: string; settledAtMs: number; worktreePath?: string }
  >();
  readonly recentVoiceWorkerOutcomesByAgent = new Map<
    string,
    Array<{
      subagentId: string;
      task: string;
      status: 'done' | 'error' | 'aborted';
      summary: string;
      atMs: number;
    }>
  >();
  onVoiceMainThreadNotice?: (notice: {
    agentId: string;
    userId: string;
    kind: 'approval-needed' | 'task-completed' | 'task-failed';
    summary: string;
    subagentId?: string;
    origin?: 'voice' | 'main';
  }) => void;
  autoOnboardingEnabled = false;
  readonly onboardingInFlight = new Set<string>();
  readonly lastObservedContext = new Map<
    string,
    {
      inputTokens: number;
      cacheReadTokens: number;
      cacheWriteTokens: number;
      outputTokens: number;
      contextWindowTokens: number;
      model: string;
      providerId: string;
      providerName: string;
      apiFormat: string;
      observedAtMs: number;
      inFlight: boolean;
      cacheStatus?: PrefixCacheStatus;
      cacheBreakReason?: PrefixBreakReason;
    }
  >();
  readonly lastObservedWorkerContext = new Map<
    string,
    {
      inputTokens: number;
      cacheReadTokens: number;
      cacheWriteTokens: number;
      outputTokens: number;
      contextWindowTokens: number;
      model: string;
      providerId: string;
      observedAtMs: number;
      inFlight: boolean;
    }
  >();
  static readonly MAX_SENT_PREFIX_CACHE_ENTRIES = 64;
  static readonly MAX_REQUEST_FINGERPRINT_ENTRIES = 128;
  readonly sentPrefixStates = new Map<string, SentPrefixState>();
  readonly lastRequestFingerprints = new Map<string, RequestFingerprint>();
  readonly onboardingSuppressed = new Set<string>();
  readonly onboardingScheduledOnce = new Set<string>();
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
  readonly activatedDeferredTools = new Map<string, Set<string>>();
  readonly goalContinuationTimers = new Map<string, ReturnType<typeof setTimeout>>();
  readonly lastStickyWorkerByConv = new Map<
    string,
    { subagentId: string; summary: string; settledAtMs: number; worktreePath?: string }
  >();
  readonly lastForkParityByAgent = new Map<
    string,
    ForkPrefixParityResult & { atMs: number; subagentId: string }
  >();
  readonly lastMicroCompactionByAgent = new Map<
    string,
    { atMs: number; compactedEntries: number; savedChars: number; estimatedSavedTokens: number }
  >();
  readonly subagentLiveActivity = new Map<
    string,
    { activity: string; toolName: string; startedAtMs: number }
  >();
  readonly pendingSidecars = new Set<Promise<void>>();
  readonly pendingSubagentApprovals = new Map<
    string,
    {
      subagentId: string;
      approvalTargetId: string;
      entryId: string;
      resolve: (decision: 'allow' | 'allow-once' | 'always' | 'deny' | 'expire' | 'abort') => void;
    }
  >();
  readonly autoReviewCache = new Map<string, AutoReviewCacheEntry>();
  readonly workerChangedFiles = new Map<string, string[]>();
  readonly boxAttachmentSyncMeta = new Map<
    string,
    Map<string, { boxPath: string; size: number; mtimeMs: number }>
  >();
  readonly pendingWorkerWakeups = new Map<
    string,
    {
      ownerId: string;
      groupSpeakerIds?: string[];
      items: Array<{
        subagentId: string;
        subagentType: string;
        prompt: string;
        verb: string;
        detail: string;
        stepsCompleted: number;
        changedFiles?: string[];
      }>;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  static readonly STICKY_WORKER_TTL_MS = 15 * 60 * 1000;
  onMcpQuestionResolution:
    | ((askId: string, resolution: { status: 'answered' | 'dismissed'; values?: Record<string, unknown> }) => void)
    | null = null;

  resolveCallerWorkspaceScope(callerAgentId: string | undefined): { scoped: boolean; root: string | null } {
    if (!callerAgentId) return { scoped: false, root: null };
    try {
      const ws = this.boxManager.resolveHostWorkspaceForAgent(callerAgentId);
      if (!ws.scoped) return { scoped: false, root: null };
      // Resolve symlinks so containment compares real paths.
      return { scoped: true, root: resolveLongestExistingRealPath(path.resolve(ws.workspaceRoot)) };
    } catch {
      // Fail closed: an unexpected lookup error must never bypass confinement.
      return { scoped: true, root: null };
    }
  }

  constructor(
    readonly db: HostDatabase,
    readonly bus: EventBus,
    readonly router: ModelRouter,
    readonly boxManager: BoxManager,
    readonly connectors?: ConnectorsManager,
    readonly cuaRelay?: CuaRelay,
    readonly attachments?: AttachmentReader,
    readonly webhookFetchImpl?: FetchLike,
    readonly push?: PushDispatcher,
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
  streamMemoryLlmFn: (p) => this.streamMemoryText(p),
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
  this.idleCompaction = createKernelIdleCompaction(this);
  this.backgroundJobs = createKernelBackgroundJobs(this);
  this.backgroundWatchdog = createKernelBackgroundWatchdog(this);
  this.compactor = new AutoCompactionController(db, bus, this.summarizer);
  this.subagents = createKernelSubagentRuntime(this);
  this.groupOrchestrator = new GroupOrchestrator(db);
  this.proactive = new ProactiveEngine(db);
  this.tools = createKernelToolRunner(this);
  wireKernelDbAndProactiveHooks(this);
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
    this.onVoiceMainThreadNotice = handler;
  }

  setMcpQuestionResolutionHook(
    handler:
      | ((askId: string, resolution: { status: 'answered' | 'dismissed'; values?: Record<string, unknown> }) => void)
      | null,
  ): void {
    this.onMcpQuestionResolution = handler;
  }

  isDemoLlmMode(): boolean {
    return this.router.isDemoForced() || !this.router.hasRealConfiguredKey();
  }

  isDemoVoiceRoute(agentId: string): boolean {
    return this.router.isDemoForAgent(agentId, 'voiceCall');
  }

  getLatestVisibleNonVoiceReplyPreview(agentId: string, maxChars = 160): string | null {
    return voiceScreenTimeline.getLatestVisibleNonVoiceReplyPreview(this, agentId, maxChars);
  }

  getMainThreadVoiceStatus(agentId: string): {
    busy: boolean;
    queuedTurns: number;
    awaitingUserResponse: unknown;
    pendingApprovals: Array<{ id: string; approvalType: string; toolName: string; createdAtMs: number }>;
    openTasks: Array<{ title: string; status: string }>;
    runningWorkers: Array<{ id: string; subagentType: string; prompt: string; elapsedSec: number }>;
    latestReplyPreview: string | null;
  } {
    return voiceScreenTimeline.getMainThreadVoiceStatus(this, agentId);
  }

  inferVoiceSubagentType(task: string, includeLiveScreen: boolean): PromptRole {
    return voiceScreenTimeline.inferVoiceSubagentType(this, task, includeLiveScreen);
  }

  getVoiceWorkerStatus(agentId: string): {
    runningWorkers: Array<{ subagentId: string; subagentType: string; elapsedSec: number; stepsCompleted: number; prompt: string }>;
    recentOutcomes: Array<{ subagentId: string; task: string; status: 'done' | 'error' | 'aborted'; summary: string; atMs: number }>;
    pendingApprovals: Array<{ id: string; approvalType: string; toolName: string; createdAtMs: number }>;
    stickyVoiceWorkerId: string | null;
    mainThreadBusy: boolean;
  } {
    return voiceScreenTimeline.getVoiceWorkerStatus(this, agentId);
  }

  formatVoiceCallStatusBlock(status: ReturnType<AgentKernel['getVoiceWorkerStatus']>): string {
    return voiceScreenTimeline.formatVoiceCallStatusBlock(this, status);
  }

  cancelVoiceTasks(agentId: string, reason?: string): { cancelled: boolean; cancelledWorkers: number } {
    return voiceScreenTimeline.cancelVoiceTasks(this, agentId, reason);
  }

  async dispatchVoiceWorkerTask(params: {
    agentId: string;
    userId: string;
    task: string;
    includeLiveScreen: boolean;
    interruptCurrent: boolean;
    reuseCurrentTask: boolean;
    visionImages: Array<{ mimeType: string; base64: string }>;
    visionNote: string;
  }): Promise<Record<string, unknown>> {
    return voiceScreenTimeline.dispatchVoiceWorkerTask(this, params);
  }

  formatMainThreadVoiceStatusBlock(status: ReturnType<AgentKernel['getMainThreadVoiceStatus']>): string {
    return voiceScreenTimeline.formatMainThreadVoiceStatusBlock(this, status);
  }

  createVoiceScreenTimeline(agentId: string, userId: string, callId: string): VoiceScreenTimeline {
    return voiceScreenTimeline.createVoiceScreenTimeline(this, agentId, userId, callId);
  }

  async summarizeVoiceScreenBatch(agentId: string, userId: string, params: { frames: TimelineFrame[]; recentEntries: SceneLogEntry[]; signal?: AbortSignal }): Promise<SceneDigestResult | null> {
    return voiceScreenTimeline.summarizeVoiceScreenBatch(this, agentId, userId, params);
  }

  async compactVoiceScreenChapter(agentId: string, userId: string, params: { entries: SceneLogEntry[]; chapterIndex: number; signal?: AbortSignal }): Promise<string | null> {
    return voiceScreenTimeline.compactVoiceScreenChapter(this, agentId, userId, params);
  }

  async synthesizeTeachSkill(agentId: string, userId: string, input: TeachSynthesisInput): Promise<TeachSynthesisOutput | null> {
    return voiceScreenTimeline.synthesizeTeachSkill(this, agentId, userId, input);
  }

  async inspectLiveScreenViaVisionBranch(params: {
    agentId: string;
    userId: string;
    userText: string;
    image?: { mimeType: string; base64: string };
    images?: Array<{ mimeType: string; base64: string; label?: string }>;
    note?: string;
    timelineContext?: string;
    signal?: AbortSignal;
  }): Promise<string | null> {
    return voiceScreenTimeline.inspectLiveScreenViaVisionBranch(this, params);
  }

  async stopAll(): Promise<void> {
    return promptEntry.stopAll(this);
  }

  setAutoOnboardingEnabled(enabled: boolean): void {
    promptEntry.setAutoOnboardingEnabled(this, enabled);
  }

  suppressOnboarding(agentId: string): void {
    promptEntry.suppressOnboarding(this, agentId);
  }

  cancelOnboarding(agentId: string): boolean {
    return promptEntry.cancelOnboarding(this, agentId);
  }

  forgetOnboarding(agentId: string): void {
    promptEntry.forgetOnboarding(this, agentId);
  }

  scheduleOnboarding(agentId: string, userId: string, opts?: { force?: boolean; prompt?: string }): { isIntroductionInFlight: boolean } {
    return promptEntry.scheduleOnboarding(this, agentId, userId, opts);
  }

  steerActiveTurn(agentId: string, prompt: string): { steered: boolean; preemptedIdleSample: boolean } {
    return promptEntry.steerActiveTurn(this, agentId, prompt);
  }

  appendGroupPost(group: AgentRecord, author: { id: string; name: string }, content: string, replyTo?: string): TolerantTranscriptEntry {
    return promptEntry.appendGroupPost(this, group, author, content, replyTo);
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
    return promptEntry.sendAgentMessage(this, params);
  }

  emitWebhookEvent(agentId: string | null, eventName: WebhookEventName, payload: Record<string, unknown>): void {
    promptEntry.emitWebhookEvent(this, agentId, eventName, payload);
  }

  async drainWebhooks(): Promise<void> {
    return promptEntry.drainWebhooks(this);
  }

  sendPrompt(input: SendPromptInput): { accepted: true } {
    return promptEntry.sendPrompt(this, input);
  }

  runFollowUpTurn(agentId: string, userId: string, promptText: string, opts: { regeneratedFromEntryId?: string; preserveUnread?: boolean; groupSpeakerIds?: string[] } = {}): void {
    promptEntry.runFollowUpTurn(this, agentId, userId, promptText, opts);
  }

  runGroupRoutine(groupId: string, userId: string, promptText: string, name = 'Routine'): void {
    promptEntry.runGroupRoutine(this, groupId, userId, promptText, name);
  }

  async runHiddenTurn(agentId: string, userId: string, promptText: string, opts: { role?: PromptRole; isOnboarding?: boolean; resumeAttempts?: number; groupSpeakerIds?: string[] } = {}): Promise<void> {
    return promptEntry.runHiddenTurn(this, agentId, userId, promptText, opts);
  }

  getPromptAcceptanceStatus(clientNonce: string): { accepted: boolean } | null {
    return promptEntry.getPromptAcceptanceStatus(this, clientNonce);
  }

  syncActiveProgress(agentId: string, opts: { publish?: boolean } = {}): AgentRecord | null {
    return promptEntry.syncActiveProgress(this, agentId, opts);
  }

  interruptAgentRun(agentId: string): { accepted: true } {
    return promptEntry.interruptAgentRun(this, agentId);
  }

  enqueueTurn(agentId: string, fn: () => Promise<void>): void {
    promptEntry.enqueueTurn(this, agentId, fn);
  }

  isAgentAlive(agentId: string): boolean {
    return promptEntry.isAgentAlive(this, agentId);
  }

  isAgentBusy(agentId: string): boolean {
    return promptEntry.isAgentBusy(this, agentId);
  }

  async drainAgent(agentId: string): Promise<void> {
    return promptEntry.drainAgent(this, agentId);
  }

  async executeTurn(agentId: string, userId: string, promptText: string, regeneratedFromEntryId?: string, turnOpts?: TurnOptions): Promise<void> {
    return turnExecution.executeTurn(this, agentId, userId, promptText, regeneratedFromEntryId, turnOpts);
  }

  buildWarmCompactionPrefix(agentId: string): { messages: ChatMessage[]; tools?: ToolSpec[] } | undefined {
    return turnExecution.buildWarmCompactionPrefix(this, agentId);
  }

  async resolveFirstGroupWave(group: AgentRecord, promptText: string, signal: AbortSignal, turnOpts?: TurnOptions): Promise<{ wave: Array<{ speaker: AgentRecord; hop: number; addressedBy: string[] }>; silentSkip: boolean }> {
    return turnExecution.resolveFirstGroupWave(this, group, promptText, signal, turnOpts);
  }

  async runGroupSpeakers(group: AgentRecord, userId: string, promptText: string, requestId: string, signal: AbortSignal, regeneratedFromEntryId?: string, turnOpts?: TurnOptions): Promise<Usage> {
    return turnExecution.runGroupSpeakers(this, group, userId, promptText, requestId, signal, regeneratedFromEntryId, turnOpts);
  }

  continueGroupRelay(groupId: string, userId: string, promptText: string, role: PromptRole | undefined, groupRelay: GroupRelay): void {
    turnExecution.continueGroupRelay(this, groupId, userId, promptText, role, groupRelay);
  }

  extractInlineMessageAttachments(entry: Record<string, unknown>): RawAttachmentRef[] {
    return turnExecution.extractInlineMessageAttachments(this, entry);
  }

  resolvePromptCacheRetentionMs(apiFormat: string, _model: string): number {
    return turnExecution.resolvePromptCacheRetentionMs(this, apiFormat, _model);
  }

  formatCoalescedWorkerWakePrompt(items: Array<{
      subagentId: string;
      subagentType: string;
      prompt: string;
      verb: string;
      detail: string;
      stepsCompleted: number;
      changedFiles?: string[];
    }>): string {
    return turnExecution.formatCoalescedWorkerWakePrompt(this, items);
  }

  flushPendingWorkerWakeups(convId: string): void {
    turnExecution.flushPendingWorkerWakeups(this, convId);
  }

  resolveUserAttachments(conversationAgentId: string, refs: RawAttachmentRef[], opts?: { skipImageLoad?: boolean }): {
    notes: string[];
    images: { mimeType: string; base64: string }[];
  } {
    return turnExecution.resolveUserAttachments(this, conversationAgentId, refs, opts);
  }

  buildUserChatMessage(conversationAgentId: string, text: string, refs: RawAttachmentRef[], opts?: { skipImageLoad?: boolean }): ChatMessage {
    return turnExecution.buildUserChatMessage(this, conversationAgentId, text, refs, opts);
  }

  async syncTurnAttachmentsToBox(conversationAgentId: string, tail: TolerantTranscriptEntry[]): Promise<Array<{ name: string; hostPath: string; boxPath: string }>> {
    return turnExecution.syncTurnAttachmentsToBox(this, conversationAgentId, tail);
  }

  resolvePromptBoxEnv(agentId: string, userId?: string) {
    return turnExecution.resolvePromptBoxEnv(this, agentId, userId);
  }

  getSentPrefixState(key: string): SentPrefixState | null {
    return turnExecution.getSentPrefixState(this, key);
  }

  setSentPrefixState(key: string, state: SentPrefixState): void {
    turnExecution.setSentPrefixState(this, key, state);
  }

  activateDeferredTools(convId: string, names: string[]): void {
    turnExecution.activateDeferredTools(this, convId, names);
  }

  cancelScheduledGoalRound(agentId: string): void {
    turnExecution.cancelScheduledGoalRound(this, agentId);
  }

  isCompanionOrConciseBot(speaker: AgentRecord): boolean {
    return turnExecution.isCompanionOrConciseBot(this, speaker);
  }

  hasActiveEngineeringState(convId: string): boolean {
    return turnExecution.hasActiveEngineeringState(this, convId);
  }

  resolveDualBrainFrontdeskTools(allPermittedTools: ToolSpec[], activatedSet: ReadonlySet<string>, deferredCatalog: ReadonlyArray<{ name: string; summary: string }>): {
    offeredTools: ToolSpec[];
    offeredToolNames: Set<string>;
    onDemandCatalog: Array<{ name: string; summary: string }>;
  } {
    return turnExecution.resolveDualBrainFrontdeskTools(this, allPermittedTools, activatedSet, deferredCatalog);
  }

  collectRecentTurnImages(conversationAgentId: string): Array<{ mimeType: string; base64: string }> {
    return turnExecution.collectRecentTurnImages(this, conversationAgentId);
  }

  getEffectiveActivatedTools(convId: string): Set<string> {
    return turnExecution.getEffectiveActivatedTools(this, convId);
  }

  getDeferredPartitionOptions(convId: string, speaker: AgentRecord, voiceCallMode?: boolean): { enabled: boolean; hideHeavyTools: boolean } {
    return turnExecution.getDeferredPartitionOptions(this, convId, speaker, voiceCallMode);
  }

  buildExtraRuntimeSections(convId: string, deferredCatalog: ReadonlyArray<{ name: string; summary: string }> = [], opts?: { voiceCallMode?: boolean; speaker?: AgentRecord; externalMemorySection?: string | null }): Array<{ key: string; content: string }> {
    return turnExecution.buildExtraRuntimeSections(this, convId, deferredCatalog, opts);
  }

  invalidateSentPrefixState(agentId: string): void {
    turnExecution.invalidateSentPrefixState(this, agentId);
  }

  setLastRequestFingerprint(key: string, fp: RequestFingerprint): void {
    turnExecution.setLastRequestFingerprint(this, key, fp);
  }

  buildChatHistory(conversationAgentId: string, speaker: AgentRecord, opts?: {
      role?: PromptRole;
      userId?: string;
      voiceCallMode?: boolean;
      scenario?: ScenarioKey;
      syncedAttachments?: Array<{ name: string; hostPath: string; boxPath: string }>;
      injectedUserPrompt?: string;
      includeUserTimestamps?: boolean;
      pinSystemBaseline?: boolean;
      isOnboarding?: boolean;
      externalMemorySection?: string | null;
    }): ChatMessage[] {
    return chatHistory.buildChatHistory(this, conversationAgentId, speaker, opts);
  }

  async runBotLoop(conversation: AgentRecord, speaker: AgentRecord, userId: string, requestId: string, signal: AbortSignal, isGroup: boolean, regeneratedFromEntryId?: string, turnOpts?: TurnOptions): Promise<Usage> {
    return botLoop.runBotLoop(this, conversation, speaker, userId, requestId, signal, isGroup, regeneratedFromEntryId, turnOpts);
  }

  async runMaxStepsWrapUp(params: {
    speaker: AgentRecord;
    conversation: AgentRecord;
    userId: string;
    requestId: string;
    messages: ChatMessage[];
    signal: AbortSignal;
    streamingRepliesEnabled: boolean;
    scenario: Parameters<ModelRouter['streamWithFallback']>[2];
    routeSnapshot: ReturnType<ModelRouter['snapshotRoute']>;
    author?: { id: string; name: string; kind: 'agent' };
    regeneratedFromEntryId?: string;
    maxSteps: number;
  }): Promise<{ usage: Usage; text: string }> {
    return botLoopSupport.runMaxStepsWrapUp(this, params);
  }

  collectVisionFrames(execRes: ToolExecutionResult): Array<{ mimeType: string; base64: string; observationNote?: string }> {
    return botLoopSupport.collectVisionFrames(this, execRes);
  }

  buildVisionObservationMessage(frames: Array<{ mimeType: string; base64: string; observationNote?: string }>): ChatMessage {
    return botLoopSupport.buildVisionObservationMessage(this, frames);
  }

  readImageForVisionFeedback(imageAttachment: {
    path: string;
    mimeType: string;
    sizeBytes?: number;
  }): { mimeType: string; base64: string } | null {
    return botLoopSupport.readImageForVisionFeedback(this, imageAttachment);
  }

  async streamMemoryText(params: {
    agentId: string;
    systemPrompt: string;
    userPrompt: string;
    signal: AbortSignal;
    fallbackToChatModel: boolean;
  }): Promise<string | null> {
    return botLoopSupport.streamMemoryText(this, params);
  }

  async streamSummaryText(params: {
    agentId: string;
    systemPrompt: string;
    transcriptText: string;
    signal: AbortSignal;
    warmPrefix?: { messages: ChatMessage[]; tools?: ToolSpec[] };
  }): Promise<string> {
    return botLoopSupport.streamSummaryText(this, params);
  }

  async publishToolArtifacts(agentId: string, ownerUserId: string, requestId: string, execRes: ToolExecutionResult, author?: { id: string; name: string; kind: 'agent' }): Promise<void> {
    return botLoopSupport.publishToolArtifacts(this, agentId, ownerUserId, requestId, execRes, author);
  }

  latestPendingApprovalEntryId(agentId: string): string | null {
    return cardResolutions.latestPendingApprovalEntryId(this, agentId);
  }

  reconcileAwaitingApprovalFlag(agentId: string): AgentRecord | null {
    return cardResolutions.reconcileAwaitingApprovalFlag(this, agentId);
  }

  emitApprovalRequest(params: {
    conv: AgentRecord;
    speaker: AgentRecord;
    userId: string;
    requestId: string;
    journalTurnId: string;
    tc: ToolCall;
    review: {
      approvalType: string;
      actionSignature: string;
      reason?: string;
      blockedEffect?: string;
      actionDescription?: string;
      proposedAllowRule?: string;
      proposedAllowRuleReplaces?: string;
      appliedRules?: AutoReviewAppliedRule[];
    };
    cardId?: string;
    now?: number;
    expiresAtMs?: number;
    author?: { id: string; name: string; kind: 'agent' };
    regeneratedFromEntryId?: string;
    parkedBatch?: ParkedToolBatch | null;
    subagentApproval?: { subagentId: string; subagentType: PromptRole; background: boolean };
    suppressVoiceNotice?: boolean;
  }): { cardId: string; approvalTargetId: string; expiresAtMs: number } {
    return cardResolutions.emitApprovalRequest(this, params);
  }

  subagentApprovalWaiterKey(agentId: string, entryId: string): string {
    return cardResolutions.subagentApprovalWaiterKey(this, agentId, entryId);
  }

  cancelPendingSubagentApproval(approvalTargetId: string, entryId: string, reason: string): void {
    cardResolutions.cancelPendingSubagentApproval(this, approvalTargetId, entryId, reason);
  }

  async resolveApproval(params: {
    agentId: string;
    entryId: string;
    /**
     * `expire` is the Host's own sweeper settling a card whose lifetime ran out. The RPC keeps
     * accepting the four user decisions only.
     */
    decision: 'allow' | 'allow-once' | 'deny' | 'always' | 'expire';
  }): Promise<void> {
    return cardResolutions.resolveApproval(this, params);
  }

  resumeAfterCard(agent: AgentRecord, card: TolerantTranscriptEntry, promptText: string): void {
    cardResolutions.resumeAfterCard(this, agent, card, promptText);
  }

  submitUserForm(agentId: string, entryId: string, values: Record<string, unknown>): void {
    cardResolutions.submitUserForm(this, agentId, entryId, values);
  }

  dismissUserForm(agentId: string, entryId: string): void {
    cardResolutions.dismissUserForm(this, agentId, entryId);
  }

  respondToWidget(agentId: string, entryId: string, value: unknown): void {
    cardResolutions.respondToWidget(this, agentId, entryId, value);
  }

  dismissWidget(agentId: string, entryId: string): void {
    cardResolutions.dismissWidget(this, agentId, entryId);
  }

  executeSubagentLoop(params: {
    parentAgentId: string;
    conversationAgentId: string;
    userId: string;
    prompt: string;
    subagentType: PromptRole;
    maxSteps?: number;
    background: boolean;
    wakeParent?: boolean;
    fork?: boolean;
    worktree?: boolean;
    bubbleApprovals?: boolean;
    resumeSessionId?: string;
    resumeMessages?: ChatMessage[];
    existingWorktree?: WorktreeInfo;
    pinnedModelOverride?: string;
    maxTokenBudget?: number;
    timeoutMs?: number;
    origin?: 'chat' | 'voice';
    voiceCallId?: string;
    initialImages?: Array<{ mimeType: string; base64: string }>;
  }): {
    record: SubagentRecord;
    promise: Promise<{
      ok: boolean;
      result: string;
      error?: string;
      subagentId: string;
      tokensUsed?: number;
      worktreePath?: string;
      worktreeBranch?: string;
      changedFiles?: string[];
      diffStat?: string;
    }>;
  } {
    return subagentLoop.executeSubagentLoop(this, params);
  }

  async runSubagent(params: {
    parentAgentId: string;
    conversationAgentId: string;
    userId: string;
    prompt: string;
    subagentType: PromptRole;
    maxSteps?: number;
    fork?: boolean;
    worktree?: boolean;
    bubbleApprovals?: boolean;
  }) {
    return workersGoals.runSubagent(this, params);
  }

  spawnBackgroundSubagent(params: {
    parentAgentId: string;
    conversationAgentId: string;
    userId: string;
    prompt: string;
    subagentType: PromptRole;
    maxSteps?: number;
    wakeParent?: boolean;
    fork?: boolean;
    worktree?: boolean;
    bubbleApprovals?: boolean;
  }): { ok: boolean; subagentId?: string; status?: 'running'; error?: string } {
    return workersGoals.spawnBackgroundSubagent(this, params);
  }

  async messageSubagent(params: {
    subagentId: string;
    message: string;
    parentAgentId: string;
    conversationAgentId: string;
    userId: string;
    awaitResult?: boolean;
    background?: boolean;
    timeoutMs?: number;
    origin?: 'chat' | 'voice';
    voiceCallId?: string;
    bubbleApprovals?: boolean;
  }): Promise<Record<string, unknown>> {
    return workersGoals.messageSubagent(this, params);
  }

  scheduleGoalRound(convId: string, userId: string, expectedVersion: number): void {
    workersGoals.scheduleGoalRound(this, convId, userId, expectedVersion);
  }

  async runRalphLoop(params: {
    agentId: string;
    conversationAgentId: string;
    userId: string;
    objective: string;
    acceptanceCriteria?: string;
    maxRounds?: number;
    maxTokenBudget?: number;
  }): Promise<Record<string, unknown>> {
    return workersGoals.runRalphLoop(this, params);
  }

  async runWorkflow(params: {
    agentId: string;
    conversationAgentId: string;
    userId: string;
    spec: WorkflowSpec;
    signal?: AbortSignal;
  }): Promise<WorkflowResult> {
    return workersGoals.runWorkflow(this, params);
  }

  async rollbackFilesForRequests(agentId: string, userId: string, requestIds: readonly string[]): Promise<{ restored: string[]; removed: string[]; errors: Array<{ path: string; error: string }> }> {
    return workersGoals.rollbackFilesForRequests(this, agentId, userId, requestIds);
  }

  getSessionProjection(agentId: string): SessionProjection {
    return workersGoals.getSessionProjection(this, agentId);
  }

  listSubagents(parentAgentId: string): SubagentRecord[] {
    return workersGoals.listSubagents(this, parentAgentId);
  }

  resolveAgentExecutionMode(userId: string, agentId?: string): ExecutionMode {
    return workersGoals.resolveAgentExecutionMode(this, userId, agentId);
  }

  isDualBrainFrontdeskEnabled(_userId: string, _agentId?: string): boolean {
    return workersGoals.isDualBrainFrontdeskEnabled(this, _userId, _agentId);
  }

  getRecentStickyWorker(convId: string): { subagentId: string; summary: string; settledAtMs: number; worktreePath?: string } | null {
    return workersGoals.getRecentStickyWorker(this, convId);
  }

  async dispatchWorkerTask(params: {
    parentAgentId: string;
    conversationAgentId: string;
    userId: string;
    prompt: string;
    subagentType: PromptRole;
    fork?: boolean;
    worktree?: boolean;
    background?: boolean;
    reuseSticky?: boolean;
    maxSteps?: number;
    bubbleApprovals?: boolean;
  }): Promise<Record<string, unknown>> {
    return workersGoals.dispatchWorkerTask(this, params);
  }

  checkWorkerStatus(params: {
    parentAgentId: string;
    conversationAgentId: string;
    subagentId?: string;
  }): Record<string, unknown> {
    return workersGoals.checkWorkerStatus(this, params);
  }

  async messageWorker(params: {
    parentAgentId: string;
    conversationAgentId: string;
    userId: string;
    subagentId?: string;
    message: string;
    awaitResult?: boolean;
    timeoutMs?: number;
    bubbleApprovals?: boolean;
  }): Promise<Record<string, unknown>> {
    return workersGoals.messageWorker(this, params);
  }

  cancelWorker(params: {
    parentAgentId: string;
    conversationAgentId: string;
    subagentId?: string;
    reason?: string;
  }): Record<string, unknown> {
    return workersGoals.cancelWorker(this, params);
  }

  async runSidecarQuickReply(agent: AgentRecord, userId: string, promptText: string, signal?: AbortSignal, liveStatusContext?: string): Promise<boolean> {
    return workersGoals.runSidecarQuickReply(this, agent, userId, promptText, signal, liveStatusContext);
  }

  async awaitSubagent(subagentId: string, timeoutMs?: number, parentAgentId?: string, opts?: { suppressWakeup?: boolean }) {
    return workersGoals.awaitSubagent(this, subagentId, timeoutMs, parentAgentId, opts);
  }

  steerSubagent(subagentId: string, message: string, parentAgentId?: string) {
    return workersGoals.steerSubagent(this, subagentId, message, parentAgentId);
  }

  stopSubagent(subagentId: string, reason?: string, parentAgentId?: string): boolean {
    return workersGoals.stopSubagent(this, subagentId, reason, parentAgentId);
  }

  cancelActiveTool(agentId: string): { ok: boolean; cancelled: boolean } {
    return workersGoals.cancelActiveTool(this, agentId);
  }

  stopBackgroundJob(agentId: string, jobId: string) {
    return workersGoals.stopBackgroundJob(this, agentId, jobId);
  }

  async resolvePlanDecision(agentId: string, userId: string, decision: 'approve' | 'reject' | 'exit', feedback = '') {
    return workersGoals.resolvePlanDecision(this, agentId, userId, decision, feedback);
  }

  controlGoal(agentId: string, action: 'pause' | 'resume' | 'clear') {
    return workersGoals.controlGoal(this, agentId, action);
  }

  async runVoiceTurn(agentId: string, userId: string, userText: string, signal?: AbortSignal): Promise<{ text: string; ok: boolean }> {
    return voiceTurns.runVoiceTurn(this, agentId, userId, userText, signal);
  }

  async streamVoiceTurn(agentId: string, userId: string, userText: string, onTextDelta: (delta: string) => void, signal?: AbortSignal, priorCallTurns?: Array<{ speaker: 'user' | 'assistant'; text: string }>, visionContext?: {
      images?: Array<{ mimeType: string; base64: string }>;
      note?: string;
      capturedAtMs?: number;
      seq?: number;
      screenVisionActive?: boolean;
      timeline?: VoiceScreenTimeline;
      requestFreshFrame?: (reason: string) => Promise<
        | {
            images?: Array<{ mimeType: string; base64: string }>;
            note?: string;
            capturedAtMs?: number;
            seq?: number;
          }
        | undefined
      >;
    }): Promise<{
    text: string;
    ok: boolean;
    error?: string;
    errorCode?: string;
    dispatchedToMainThread?: boolean;
    dispatchedVoiceTask?: boolean;
    voiceWorkerId?: string;
    mainThreadPrompt?: string;
    endVoiceCall?: boolean;
    endVoiceCallReason?: string;
  }> {
    return voiceTurns.streamVoiceTurn(this, agentId, userId, userText, onTextDelta, signal, priorCallTurns, visionContext);
  }

  inspectContext(agentId: string, includeItems = false, category = 'all', opts?: { workerId?: string }) {
    return contextCompaction.inspectContext(this, agentId, includeItems, category, opts);
  }

  async slimLegacyContext(agentId: string, opts?: { keepRecentMessages?: number; archiveToSubagentHistory?: boolean }) {
    return contextCompaction.slimLegacyContext(this, agentId, opts);
  }

  async compactWorkerContext(agentId: string, subagentId: string, opts?: { useLlm?: boolean }) {
    return contextCompaction.compactWorkerContext(this, agentId, subagentId, opts);
  }

  async compactIdleWorkersForAgent(agentId: string, thresholdPercent = 65): Promise<number> {
    return contextCompaction.compactIdleWorkersForAgent(this, agentId, thresholdPercent);
  }

  async compactAllWorkers(agentId: string, opts?: { useLlm?: boolean }) {
    return contextCompaction.compactAllWorkers(this, agentId, opts);
  }

  async compactScopedContext(agentId: string, scope: 'main' | 'workers' | 'all' = 'main', opts?: { force?: boolean; resetIdleWorkers?: boolean }) {
    return contextCompaction.compactScopedContext(this, agentId, scope, opts);
  }

  resetWorkerContext(agentId: string, subagentId?: string) {
    return contextCompaction.resetWorkerContext(this, agentId, subagentId);
  }

  async compactContext(agentId: string, force = true) {
    return contextCompaction.compactContext(this, agentId, force);
  }
}
