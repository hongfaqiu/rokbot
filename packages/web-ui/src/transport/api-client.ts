import type { BotAvatarStyleId } from '@rokbot/design-tokens';
import type { AgentProgressSnapshotResponse, AgentSummary, ApprovalType, AutomationRunsPage, AutomationSummary, BotTemplate, BotToolPermissions, CanvasDetailResponse, CanvasListResponse, CanvasVisibility, ConnectorAccount, ConnectorCatalogItem, ConnectorHealthResult, ConnectStatusResponse, CreateLibraryDocRequest, CreateLibraryLinkRequest, CreateSecretRequest, EditMessageResponse, ExportBotTemplateRequest, ForeverBoxStatusResponse, HealthResponse, HostSettings, ImportBotTemplateRequest, InlineCompletionResponse, InstalledConnector, LibraryDocsListResponse, LibraryLinksResponse, LibraryListResponse, LibraryPagesResponse, LibraryUnifiedResponse, LinkPreviewResponse, ListSecretsResponse, LocalModelResponse, LocalStatusResponse, MainAgentResponse, ModelCatalogResponse, ModelRoutingConfig, ModelSummaryResponse, ModelTestResponse, NotificationItem, PluginListResponse, QuickPhrase, RegenerateMessageResponse, RevealSecretResponse, RokBotAppPackage, SearchAgentsResponse, SecretMutationResponse, SendPromptRequest, SendPromptResponse, SetBotModelRoute, SetBotModelRouteResponse, SetBotVoiceModelRoute, SetBotVoiceModelRouteResponse, SetDefaultModelRoute, SetDefaultModelRouteResponse, SetVoiceCallModelRoute, SetVoiceCallModelRouteResponse, SkillDiffResponse, SkillReviewsResponse, SkillsListResponse, SuggestionsResponse, SuggestionsSettings, TaskMutateRequest, TaskProgressOverviewResponse, TemplateDetailResponse, TemplateListResponse, ThreadsListResponse, ToolPermissionLevel, TranscriptWindowRequest, TranscriptWindowResponse, TraysListResponse, UpdateLibraryDocRequest, UpdateSecretRequest, UsageReportResponse, VoicePreference, VoiceReplayResponse, VoiceSessionResponse, VoiceStatusResponse, VoiceTranscriptionResponse, VoiceTransferRequest, VoiceTransferResponse, WorkflowSummary } from '@rokbot/protocol';
import { getDesktopBridge } from './desktop-bridge';
import { BrowserTransport } from './browser-transport';
import { DesktopTransport } from './desktop-transport';
import type { RokBotTransport } from './transport';
export * from './api/types';
import type { HostUpdatesConfig, HostUpdatesConfigPatch, HostUpdatesStatus, HostUpdatesConfigResponse, ActivityInboxStatus, ActivityInboxItem, ContextOverviewItem, SearchMediaItem, ComputerNodeInfo, VoiceOptionsResponse, VoiceCallRecordPayload, SearchConversationResponse, SearchMessagesResponse, UserProfilePayload, AgyMachineInfo, AgyLanPortItem, InstalledPluginRecord, PluginRuntimePayload, MarketplacePluginItem, PluginActionResult, WebhookRecord, WebhookDeliveryLog, WebhookTestDelivery, AutomationWebhookCredentialResponse, AgentExchangeResponse, BotMemoryEntry, AgentMemoryPolicy, MemoryProviderDescriptor, BotMemoryResponse, RoutineRunRecord, ConnectorOAuthAppMeta, BeginOAuthResponse, ComposioGatewayStatus, ComposioToolkitItem, LoadedConnectorPackInfo, FreeModelPreset, QuickConnectResult } from './api/types';
import * as agentsChat from './api/agents-chat';
import * as boxesAutomationsModel from './api/boxes-automations-model';
import * as canvasesPluginsMcp from './api/canvases-plugins-mcp';
import * as webhooksConnectorsUsage from './api/webhooks-connectors-usage';
import * as voiceMigrateUpdates from './api/voice-migrate-updates';
import * as memoryLibraryThreads from './api/memory-library-threads';

export class RokBotApi {
  constructor(public transport: RokBotTransport) {}

  health(): Promise<HealthResponse> { return agentsChat.health(this); }
  connectStatus(): Promise<ConnectStatusResponse> { return agentsChat.connectStatus(this); }
  localStatus(): Promise<LocalStatusResponse> { return agentsChat.localStatus(this); }
  webLogout(): Promise<void> { return agentsChat.webLogout(this); }
  listAgents(): Promise<AgentSummary[]> { return agentsChat.listAgents(this); }
  getAgent(id: string): Promise<AgentSummary> { return agentsChat.getAgent(this, id); }
  createAgent(body: {
    name: string;
    title?: string;
    description?: string;
    avatarShape?: string;
    avatarColor?: string;
    avatarStyle?: string;
  }): Promise<{ agent: AgentSummary; transcript: unknown[] }> { return agentsChat.createAgent(this, body); }
  createGroup(body: {
    name?: string;
    description?: string;
    memberAgentIds: string[];
  }): Promise<{ agent: AgentSummary; transcript: unknown[] }> { return agentsChat.createGroup(this, body); }
  setGroupMembers(id: string, memberAgentIds: string[]): Promise<{ agent: AgentSummary }> { return agentsChat.setGroupMembers(this, id, memberAgentIds); }
  updateAgent(id: string, profile: {
      name?: string;
      title?: string;
      description?: string;
      avatarShape?: string;
      avatarColor?: string;
      avatarStyle?: BotAvatarStyleId;
      voiceId?: string;
      voiceSpeed?: number;
      executionMode?: 'inherit' | 'adaptive' | 'single';
    }): Promise<AgentSummary> { return agentsChat.updateAgent(this, id, profile); }
  setAgentVoice(id: string, voice: { voiceId?: string; id?: string; speed?: number }): Promise<unknown> { return agentsChat.setAgentVoice(this, id, voice); }
  setAgentAvatarStyle(id: string, avatarStyle: BotAvatarStyleId): Promise<AgentSummary> { return agentsChat.setAgentAvatarStyle(this, id, avatarStyle); }
  duplicateAgent(id: string): Promise<{ agent: AgentSummary }> { return agentsChat.duplicateAgent(this, id); }
  setAgentAvatarBytes(id: string, pngBase64: string): Promise<AgentSummary> { return agentsChat.setAgentAvatarBytes(this, id, pngBase64); }
  deleteAgents(ids: string[]): Promise<{
    ok?: boolean;
    deletedIds?: string[];
    failedAgentIds?: string[];
    refusedAgentIds?: string[];
  }> { return agentsChat.deleteAgents(this, ids); }
  setAgentUnread(id: string, unread: boolean): Promise<null> { return agentsChat.setAgentUnread(this, id, unread); }
  setAgentHiddenFromSidebar(id: string, hidden: boolean): Promise<null> { return agentsChat.setAgentHiddenFromSidebar(this, id, hidden); }
  setAgentNotifyOnUpdates(id: string, enabled: boolean): Promise<null> { return agentsChat.setAgentNotifyOnUpdates(this, id, enabled); }
  markAgentRead(id: string): Promise<null> { return agentsChat.markAgentRead(this, id); }
  markAllAgentsRead(): Promise<{ ok?: boolean; cleared?: number }> { return agentsChat.markAllAgentsRead(this); }
  createAgentFromTemplate(body: {
    templateId: string;
    name?: string;
  }): Promise<{ agent: AgentSummary }> { return agentsChat.createAgentFromTemplate(this, body); }
  getAgentDraft(agentId: string): Promise<{ text: string; replyTo?: string | null; updatedAtMs?: number }> { return agentsChat.getAgentDraft(this, agentId); }
  saveAgentDraft(agentId: string, text: string, replyTo?: string | null): Promise<void> { return agentsChat.saveAgentDraft(this, agentId, text, replyTo); }
  clearAgentDraft(agentId: string): Promise<void> { return agentsChat.clearAgentDraft(this, agentId); }
  markAgentViewed(id: string): Promise<null> { return agentsChat.markAgentViewed(this, id); }
  searchAgents(query: string, limit = 30): Promise<SearchAgentsResponse> { return agentsChat.searchAgents(this, query, limit); }
  searchMessages(params:
      | string
      | {
          query: string;
          agentId?: string;
          limit?: number;
          cursor?: string;
          includeBots?: boolean;
        }, limit = 50): Promise<SearchMessagesResponse> { return agentsChat.searchMessages(this, params, limit); }
  searchMedia(params: {
    query?: string;
    agentId?: string;
    kinds?: string[];
    limit?: number;
    cursor?: string;
  }): Promise<{ items: SearchMediaItem[]; nextCursor?: string }> { return agentsChat.searchMedia(this, params); }
  searchConversation(agentId: string, query: string, beforeSeq?: number): Promise<SearchConversationResponse> { return agentsChat.searchConversation(this, agentId, query, beforeSeq); }
  normalizeTranscriptWindowResponse(raw: unknown): TranscriptWindowResponse { return agentsChat.normalizeTranscriptWindowResponse(this, raw); }
  openAgentWindowed(body: TranscriptWindowRequest): Promise<TranscriptWindowResponse> { return agentsChat.openAgentWindowed(this, body); }
  getAgentTranscriptWindow(body: TranscriptWindowRequest): Promise<TranscriptWindowResponse> { return agentsChat.getAgentTranscriptWindow(this, body); }
  getAgentTranscriptTail(body: TranscriptWindowRequest): Promise<TranscriptWindowResponse> { return agentsChat.getAgentTranscriptTail(this, body); }
  sendPrompt(body: SendPromptRequest): Promise<SendPromptResponse> { return agentsChat.sendPrompt(this, body); }
  promptAcceptanceStatus(clientNonce: string, agentId?: string): Promise<SendPromptResponse> { return agentsChat.promptAcceptanceStatus(this, clientNonce, agentId); }
  interruptAgentRun(id: string): Promise<{ accepted: boolean }> { return agentsChat.interruptAgentRun(this, id); }
  getSessionProjection(agentId: string): Promise<{
    ok: boolean;
    projection: {
      version: number;
      agentId: string;
      generatedAtMs: number;
      status: { isRunning: boolean; awaitingUserResponse: unknown | null };
      plan: {
        status: string;
        title?: string;
        content?: string;
        feedback?: string;
        version?: number;
      } | null;
      goal: {
        objective?: string;
        status: string;
        roundsCompleted?: number;
        maxRounds?: number;
        blockReason?: string | null;
      } | null;
      workingState: {
        touchedFiles?: string[];
        verifications?: Array<{ command: string; passed: boolean; summary?: string; atMs?: number }>;
      };
      activeSubagents?: Array<{
        id: string;
        prompt?: string;
        subagentType?: string;
        status?: string;
        model?: string;
        currentActivity?: string;
        background?: boolean;
        startedAtMs?: number;
        endedAtMs?: number;
        stepsCompleted?: number;
        result?: string;
        error?: string;
      }>;
      backgroundJobs?: Array<{
        jobId: string;
        command: string;
        status: string;
        startedAtMs?: number;
        exitCode?: number | null;
      }>;
      pendingApprovalsCount?: number;
      fileSnapshotsCount?: number;
    };
  }> { return agentsChat.getSessionProjection(this, agentId); }
  cancelActiveTool(agentId: string): Promise<{ ok: boolean; cancelled: boolean }> { return agentsChat.cancelActiveTool(this, agentId); }
  stopBackgroundJob(agentId: string, jobId: string): Promise<{ ok: boolean; job?: { jobId: string; status: string }; error?: string }> { return agentsChat.stopBackgroundJob(this, agentId, jobId); }
  stopSubagent(agentId: string, subagentId: string, reason?: string): Promise<{ ok: boolean; stopped: boolean }> { return agentsChat.stopSubagent(this, agentId, subagentId, reason); }
  resolvePlanMode(agentId: string, decision: 'approve' | 'reject' | 'exit', feedback = ''): Promise<{ ok: boolean; plan?: { status: string; title?: string } }> { return agentsChat.resolvePlanMode(this, agentId, decision, feedback); }
  controlAgentGoal(agentId: string, action: 'pause' | 'resume' | 'clear'): Promise<{ ok: boolean; goal?: { status: string; objective?: string } | null }> { return agentsChat.controlAgentGoal(this, agentId, action); }
  startFreshConversation(id: string): Promise<null> { return agentsChat.startFreshConversation(this, id); }
  rollBackConversation(id: string, toEntryId: string): Promise<null> { return agentsChat.rollBackConversation(this, id, toEntryId); }
  editMessage(agentId: string, entryId: string, content: string, rerun = true): Promise<EditMessageResponse> { return agentsChat.editMessage(this, agentId, entryId, content, rerun); }
  regenerateMessage(agentId: string, entryId?: string): Promise<RegenerateMessageResponse> { return agentsChat.regenerateMessage(this, agentId, entryId); }
  branchConversation(id: string, toEntryId: string, name?: string): Promise<{
    ok: boolean;
    agent: AgentSummary;
    transcript: unknown[];
    branchedFrom: { agentId: string; entryId: string };
  }> { return agentsChat.branchConversation(this, id, toEntryId, name); }
  getLinkPreview(url: string, opts?: { cacheOnly?: boolean }): Promise<LinkPreviewResponse> { return agentsChat.getLinkPreview(this, url, opts); }
  voteFeedback(agentId: string, entryId: string, vote: 'up' | 'down'): Promise<null> { return agentsChat.voteFeedback(this, agentId, entryId, vote); }
  reactToMessage(agentId: string, entryId: string, emoji: string): Promise<{ ok?: boolean; reactions?: Record<string, string[]> } | null> { return agentsChat.reactToMessage(this, agentId, entryId, emoji); }
  deleteMessages(agentId: string, ids: string[]): Promise<{ ok: boolean; agentId: string; deletedIds: string[]; remainingCount: number }> { return agentsChat.deleteMessages(this, agentId, ids); }
  resolveApproval(params: {
    agentId: string;
    entryId: string;
    approvalType: ApprovalType;
    decision: 'allow' | 'allow-once' | 'deny' | 'always';
    requestId?: string;
  }): Promise<unknown> { return agentsChat.resolveApproval(this, params); }
  respondToWidget(agentId: string, entryId: string, value: unknown): Promise<{ accepted?: boolean } | null> { return agentsChat.respondToWidget(this, agentId, entryId, value); }
  dismissWidget(agentId: string, entryId: string): Promise<{ accepted?: boolean } | null> { return agentsChat.dismissWidget(this, agentId, entryId); }
  submitUserForm(agentId: string, entryId: string, values: Record<string, unknown>): Promise<null> { return agentsChat.submitUserForm(this, agentId, entryId, values); }
  dismissUserForm(agentId: string, entryId: string): Promise<null> { return agentsChat.dismissUserForm(this, agentId, entryId); }
  submitSecret(agentId: string, entryId: string, value: string): Promise<null> { return agentsChat.submitSecret(this, agentId, entryId, value); }
  uploadAttachmentChunk(body: {
    agentId: string;
    uploadId: string;
    filename: string;
    offset: number;
    totalSize: number;
    bytesBase64: string;
  }): Promise<{ committedPath?: string }> { return agentsChat.uploadAttachmentChunk(this, body); }
  uploadAttachment(body: {
    agentId: string;
    filename: string;
    bytesBase64: string;
  }): Promise<{ path: string }> { return agentsChat.uploadAttachment(this, body); }
  readAttachmentImage(path: string, agentId?: string): Promise<{ dataUrl: string }> { return agentsChat.readAttachmentImage(this, path, agentId); }
  readAttachmentChunk(agentId: string, path: string, offset = 0, length = 65536): Promise<{ bytesBase64: string; totalSize: number; mime: string }> { return agentsChat.readAttachmentChunk(this, agentId, path, offset, length); }
  getHostSettings(): Promise<HostSettings> { return agentsChat.getHostSettings(this); }
  setHostSettings(patch: Partial<HostSettings> & { localToolPermissionMachineId?: string }): Promise<HostSettings> { return agentsChat.setHostSettings(this, patch); }
  getHostStatus(): Promise<{
    hostVersion?: string;
    latestHostVersion?: string;
    hostUpdateAvailable?: boolean;
    isBusy?: boolean;
    capabilities?: string[];
  }> { return agentsChat.getHostStatus(this); }
  setWindowFocused(focused: boolean): Promise<null> { return agentsChat.setWindowFocused(this, focused); }
  getTrays(): Promise<Array<{ id: string; title?: string; message?: string; level?: string }>> { return boxesAutomationsModel.getTrays(this); }
  dismissTray(id: string): Promise<null> { return boxesAutomationsModel.dismissTray(this, id); }
  getForeverBoxStatus(id: string): Promise<ForeverBoxStatusResponse> { return boxesAutomationsModel.getForeverBoxStatus(this, id); }
  ensureForeverBox(id: string): Promise<ForeverBoxStatusResponse> { return boxesAutomationsModel.ensureForeverBox(this, id); }
  handBackForeverBox(id: string): Promise<null> { return boxesAutomationsModel.handBackForeverBox(this, id); }
  exportSharedBrowserState(agentId: string, allowedHosts: string[]): Promise<{
    ok: boolean;
    allowedHosts: string[];
    cookies: Array<Record<string, unknown>>;
    storage?: Array<Record<string, unknown>>;
  }> { return boxesAutomationsModel.exportSharedBrowserState(this, agentId, allowedHosts); }
  importSharedBrowserState(agentId: string, payload: {
      allowedHosts: string[];
      cookies: Array<Record<string, unknown>>;
      storage?: Array<Record<string, unknown>>;
    }): Promise<{
    ok: boolean;
    importedCookies?: number;
    importedOrigins?: number;
    allowedHosts?: string[];
  }> { return boxesAutomationsModel.importSharedBrowserState(this, agentId, payload); }
  getAgentAutomations(id: string): Promise<Array<AutomationSummary & { triggerType?: 'cron' | 'webhook' | 'event' | 'manual' | string; timeZone?: string; eventTrigger?: Record<string, unknown>; webhook?: { id: string } | null }>> { return boxesAutomationsModel.getAgentAutomations(this, id); }
  createAgentAutomation(id: string, automation: {
      name: string;
      triggerType?: 'cron' | 'webhook' | 'event' | 'manual';
      cron?: string;
      timeZone?: string;
      eventTrigger?: Record<string, unknown>;
      prompt: string;
      enabled?: boolean;
      schedule?: { kind: 'cron' | 'webhook' | 'event' | 'manual'; cron?: string; timeZone?: string };
    }): Promise<AutomationSummary & { triggerType?: 'cron' | 'webhook' | 'event' | 'manual' | string; timeZone?: string; eventTrigger?: Record<string, unknown>; webhook?: { id: string } | null }> { return boxesAutomationsModel.createAgentAutomation(this, id, automation); }
  updateAgentAutomation(id: string, automationId: string, automation: {
      name?: string;
      triggerType?: 'cron' | 'webhook' | 'event' | 'manual';
      cron?: string;
      timeZone?: string;
      eventTrigger?: Record<string, unknown>;
      prompt?: string;
      enabled?: boolean;
      schedule?: { kind: 'cron' | 'webhook' | 'event' | 'manual'; cron?: string; timeZone?: string };
    }): Promise<AutomationSummary & { triggerType?: 'cron' | 'webhook' | 'event' | 'manual' | string; timeZone?: string; eventTrigger?: Record<string, unknown>; webhook?: { id: string } | null }> { return boxesAutomationsModel.updateAgentAutomation(this, id, automationId, automation); }
  getAutomationWebhookCredential(id: string, automationId: string): Promise<AutomationWebhookCredentialResponse & { targetUrl?: string; headers?: Record<string, string> }> { return boxesAutomationsModel.getAutomationWebhookCredential(this, id, automationId); }
  updateAutomationWebhook(automationId: string, patch: { targetUrl?: string; headers?: Record<string, string>; rotateSecret?: boolean }): Promise<AutomationWebhookCredentialResponse & { ok?: boolean; targetUrl?: string; headers?: Record<string, string> }> { return boxesAutomationsModel.updateAutomationWebhook(this, automationId, patch); }
  deleteAgentAutomation(id: string, automationId: string): Promise<null> { return boxesAutomationsModel.deleteAgentAutomation(this, id, automationId); }
  runAgentAutomationNow(id: string, automationId: string): Promise<null> { return boxesAutomationsModel.runAgentAutomationNow(this, id, automationId); }
  setAgentAutomationEnabled(id: string, automationId: string, enabled: boolean): Promise<null> { return boxesAutomationsModel.setAgentAutomationEnabled(this, id, automationId, enabled); }
  getAutomationRuns(id: string, automationId: string, limit = 10): Promise<RoutineRunRecord[]> { return boxesAutomationsModel.getAutomationRuns(this, id, automationId, limit); }
  getAgentExchange(id: string, peerAgentId: string, limit?: number): Promise<AgentExchangeResponse> { return boxesAutomationsModel.getAgentExchange(this, id, peerAgentId, limit); }
  getAgentWorkflows(id: string): Promise<WorkflowSummary[]> { return boxesAutomationsModel.getAgentWorkflows(this, id); }
  getSubagents(id: string): Promise<{ items: Array<{ id: string; name: string; status: string }> }> { return boxesAutomationsModel.getSubagents(this, id); }
  getModelSummary(): Promise<ModelSummaryResponse> { return boxesAutomationsModel.getModelSummary(this); }
  coerceRouteEffort(profileId: string, effort: string | undefined, profiles: Array<{ id: string; efforts?: string[] }>): string { return boxesAutomationsModel.coerceRouteEffort(this, profileId, effort, profiles); }
  setBotModelRoute(agentId: string, body: SetBotModelRoute): Promise<SetBotModelRouteResponse> { return boxesAutomationsModel.setBotModelRoute(this, agentId, body); }
  setBotVoiceModelRoute(agentId: string, body: SetBotVoiceModelRoute): Promise<SetBotVoiceModelRouteResponse> { return boxesAutomationsModel.setBotVoiceModelRoute(this, agentId, body); }
  setVoiceCallModelRoute(body: SetVoiceCallModelRoute): Promise<SetVoiceCallModelRouteResponse> { return boxesAutomationsModel.setVoiceCallModelRoute(this, body); }
  setDefaultModelRoute(body: SetDefaultModelRoute): Promise<SetDefaultModelRouteResponse> { return boxesAutomationsModel.setDefaultModelRoute(this, body); }
  getModelConfig(): Promise<LocalModelResponse> { return boxesAutomationsModel.getModelConfig(this); }
  updateModelConfig(config: ModelRoutingConfig & { migrateLegacyRouting?: boolean }): Promise<LocalModelResponse> { return boxesAutomationsModel.updateModelConfig(this, config); }
  fetchModelCatalog(body: { providerId?: string; provider?: unknown }): Promise<ModelCatalogResponse> { return boxesAutomationsModel.fetchModelCatalog(this, body); }
  testModelConfig(body: Record<string, unknown>): Promise<ModelTestResponse> { return boxesAutomationsModel.testModelConfig(this, body); }
  forceModelReload(): Promise<unknown> { return boxesAutomationsModel.forceModelReload(this); }
  refreshModelOAuth(params: {
    profileId?: string;
    providerId?: string;
    oauthAccountId?: string;
  }): Promise<{ ok: boolean; account?: Record<string, unknown> }> { return boxesAutomationsModel.refreshModelOAuth(this, params); }
  getContextDetail(agentId: string, includeItems = true, workerId?: string): Promise<ContextOverviewItem> { return boxesAutomationsModel.getContextDetail(this, agentId, includeItems, workerId); }
  compactContext(agentId: string, force = true, scope?: 'main' | 'workers' | 'all', resetIdleWorkers?: boolean): Promise<Record<string, unknown>> { return boxesAutomationsModel.compactContext(this, agentId, force, scope, resetIdleWorkers); }
  slimContext(agentId: string, opts?: { keepRecentMessages?: number; archiveToSubagentHistory?: boolean }): Promise<Record<string, unknown>> { return boxesAutomationsModel.slimContext(this, agentId, opts); }
  compactWorkerContext(agentId: string, subagentId?: string): Promise<Record<string, unknown>> { return boxesAutomationsModel.compactWorkerContext(this, agentId, subagentId); }
  resetWorkerContext(agentId: string, subagentId?: string): Promise<Record<string, unknown>> { return boxesAutomationsModel.resetWorkerContext(this, agentId, subagentId); }
  getAgentMemory(agentId: string): Promise<BotMemoryResponse & { readOnly?: boolean; source?: string }> { return boxesAutomationsModel.getAgentMemory(this, agentId); }
  updateAgentMemory(agentId: string, body: { content: string }): Promise<BotMemoryResponse & { ok?: boolean }> { return boxesAutomationsModel.updateAgentMemory(this, agentId, body); }
  getSuggestions(body: {
    agentId: string;
    lastEntryId?: string;
    locale?: string;
    requestId?: string;
    prefetch?: boolean;
    recentMessages?: Array<{ role: string; text: string }>;
  }): Promise<SuggestionsResponse & { updatedAt?: string | null }> { return boxesAutomationsModel.getSuggestions(this, body); }
  getInlineCompletion(body: { agentId: string; text: string; locale?: string }, signal?: AbortSignal): Promise<InlineCompletionResponse> { return boxesAutomationsModel.getInlineCompletion(this, body, signal); }
  sendSuggestionFeedback(body: {
    agentId: string;
    action: 'tap' | 'dismiss';
    text: string;
    shown: string[];
  }): Promise<void> { return boxesAutomationsModel.sendSuggestionFeedback(this, body); }
  getSuggestionsSettings(): Promise<SuggestionsSettings> { return boxesAutomationsModel.getSuggestionsSettings(this); }
  updateSuggestionsSettings(patch: Partial<SuggestionsSettings>): Promise<SuggestionsSettings> { return boxesAutomationsModel.updateSuggestionsSettings(this, patch); }
  addQuickPhrase(text: string): Promise<{ quickPhrases: QuickPhrase[]; updatedAt?: string | null }> { return boxesAutomationsModel.addQuickPhrase(this, text); }
  updateQuickPhrase(id: string, text: string): Promise<{ quickPhrases: QuickPhrase[]; updatedAt?: string | null }> { return boxesAutomationsModel.updateQuickPhrase(this, id, text); }
  deleteQuickPhrase(id: string): Promise<{ quickPhrases: QuickPhrase[]; updatedAt?: string | null }> { return boxesAutomationsModel.deleteQuickPhrase(this, id); }
  reorderQuickPhrases(ids: string[]): Promise<{ quickPhrases: QuickPhrase[]; updatedAt?: string | null }> { return boxesAutomationsModel.reorderQuickPhrases(this, ids); }
  clearSuggestionHabits(): Promise<void> { return boxesAutomationsModel.clearSuggestionHabits(this); }
  listLibraryFiles(agentId: string): Promise<LibraryListResponse> { return boxesAutomationsModel.listLibraryFiles(this, agentId); }
  uploadLibraryFile(body: {
    agentId: string;
    fileName: string;
    contentType?: string;
    base64: string;
  }): Promise<unknown> { return boxesAutomationsModel.uploadLibraryFile(this, body); }
  deleteLibraryFile(agentId: string, name: string): Promise<void> { return canvasesPluginsMcp.deleteLibraryFile(this, agentId, name); }
  downloadLibraryFileBase64(agentId: string, name: string): Promise<string> { return canvasesPluginsMcp.downloadLibraryFileBase64(this, agentId, name); }
  listCanvases(agentId: string): Promise<CanvasListResponse> { return canvasesPluginsMcp.listCanvases(this, agentId); }
  getCanvas(id: string): Promise<CanvasDetailResponse> { return canvasesPluginsMcp.getCanvas(this, id); }
  getCanvasFrameHtml(id: string): Promise<string> { return canvasesPluginsMcp.getCanvasFrameHtml(this, id); }
  deleteCanvas(id: string): Promise<void> { return canvasesPluginsMcp.deleteCanvas(this, id); }
  setCanvasVisibility(id: string, visibility: CanvasVisibility): Promise<CanvasDetailResponse> { return canvasesPluginsMcp.setCanvasVisibility(this, id, visibility); }
  listCanvasAnnotations(canvasId: string): Promise<Array<{
    id: string;
    canvasId: string;
    userId: string;
    xPct: number;
    yPct: number;
    selector: string;
    comment: string;
    status: 'open' | 'resolved';
    createdAtMs: number;
  }>> { return canvasesPluginsMcp.listCanvasAnnotations(this, canvasId); }
  createCanvasAnnotation(canvasId: string, payload: { xPct: number; yPct: number; selector?: string; comment: string; sendToBot?: boolean }) { return canvasesPluginsMcp.createCanvasAnnotation(this, canvasId, payload); }
  updateCanvasAnnotationStatus(canvasId: string, annotationId: string, status: 'open' | 'resolved') { return canvasesPluginsMcp.updateCanvasAnnotationStatus(this, canvasId, annotationId, status); }
  deleteCanvasAnnotation(canvasId: string, annotationId: string): Promise<void> { return canvasesPluginsMcp.deleteCanvasAnnotation(this, canvasId, annotationId); }
  listPlugins(): Promise<PluginListResponse> { return canvasesPluginsMcp.listPlugins(this); }
  searchMarketplace(q = ''): Promise<{ ok: boolean; items: Array<Record<string, unknown>> }> { return canvasesPluginsMcp.searchMarketplace(this, q); }
  installPlugin(pluginId: string, machineId?: string): Promise<void> { return canvasesPluginsMcp.installPlugin(this, pluginId, machineId); }
  uninstallPlugin(pluginId: string, machineId?: string): Promise<void> { return canvasesPluginsMcp.uninstallPlugin(this, pluginId, machineId); }
  togglePlugin(pluginId: string, enabled: boolean, machineId?: string): Promise<void> { return canvasesPluginsMcp.togglePlugin(this, pluginId, enabled, machineId); }
  getPluginRuntime(agentId?: string): Promise<PluginRuntimePayload> { return canvasesPluginsMcp.getPluginRuntime(this, agentId); }
  getPluginMarketplace(q = '', category = 'all'): Promise<{ ok: boolean; items: MarketplacePluginItem[]; categories?: string[] }> { return canvasesPluginsMcp.getPluginMarketplace(this, q, category); }
  createCustomPlugin(body: {
    manifest?: Record<string, unknown>;
    config?: Record<string, unknown>;
    enabled?: boolean;
  } | Record<string, unknown>): Promise<{ ok: boolean; id: string; plugin: InstalledPluginRecord }> { return canvasesPluginsMcp.createCustomPlugin(this, body); }
  updatePluginConfig(pluginId: string, config: Record<string, unknown>): Promise<{ ok: boolean; id: string; config: Record<string, unknown>; plugin: InstalledPluginRecord }> { return canvasesPluginsMcp.updatePluginConfig(this, pluginId, config); }
  executePluginAction(pluginId: string, body: {
      actionId?: string;
      slotId?: string;
      agentId?: string;
      payload?: Record<string, unknown>;
    }): Promise<PluginActionResult> { return canvasesPluginsMcp.executePluginAction(this, pluginId, body); }
  reloadPlugin(pluginId?: string): Promise<{ ok: boolean; pluginId: string | null; plugins: InstalledPluginRecord[] }> { return canvasesPluginsMcp.reloadPlugin(this, pluginId); }
  upgradePlugin(body: {
    pluginId: string;
    registryUrl?: string;
    bundle?: Record<string, unknown>;
  }): Promise<{ ok: boolean; id: string; plugin: InstalledPluginRecord }> { return canvasesPluginsMcp.upgradePlugin(this, body); }
  listPluginTriggers(pluginId?: string): Promise<{
    ok: boolean;
    triggers: Array<Record<string, unknown>>;
    history: Array<Record<string, unknown>>;
    bots: Array<{ id: string; name: string; title: string; isGroup: boolean }>;
  }> { return canvasesPluginsMcp.listPluginTriggers(this, pluginId); }
  createPluginTrigger(body: Record<string, unknown>): Promise<{ ok: boolean; trigger: Record<string, unknown> }> { return canvasesPluginsMcp.createPluginTrigger(this, body); }
  updatePluginTrigger(id: string, patch: Record<string, unknown>): Promise<{ ok: boolean; trigger: Record<string, unknown> }> { return canvasesPluginsMcp.updatePluginTrigger(this, id, patch); }
  deletePluginTrigger(id: string): Promise<{ ok: boolean; deleted: boolean; id: string }> { return canvasesPluginsMcp.deletePluginTrigger(this, id); }
  testPluginTrigger(id: string): Promise<{ ok: boolean; triggerId: string; results: Record<string, unknown> }> { return canvasesPluginsMcp.testPluginTrigger(this, id); }
  listAgyMachines(): Promise<AgyMachineInfo[]> { return canvasesPluginsMcp.listAgyMachines(this); }
  getAgyLanPorts(machineId?: string): Promise<AgyLanPortItem[]> { return canvasesPluginsMcp.getAgyLanPorts(this, machineId); }
  listWorkbenchProxyMachines(): Promise<
    Array<{
      machineId: string;
      label: string;
      platform: string;
      hubOnline: boolean;
      runningCount: number;
      waitingCount: number;
      engines?: { codex?: boolean; claude?: boolean; agy?: boolean; acp?: boolean };
      transport: 'tunnel' | 'direct' | 'local-hub';
      isHostLocal?: boolean;
    }>
  > { return canvasesPluginsMcp.listWorkbenchProxyMachines(this); }
  getMcpStatus(): Promise<{
    ok: boolean;
    endpointUrl: string;
    capabilities: {
      protocolVersions: string[];
      modules: Array<{ id: string; version: string; toolCount: number }>;
      toolCount: number;
      resourceCount: number;
      resourceTemplateCount: number;
      promptCount: number;
      availableScopes: string[];
      defaultScopes: string[];
    };
    activeTokenCount: number;
    recentHandoffCount: number;
    tools: Array<{ name: string; title?: string; description: string; requiredScope: string }>;
    toolDefinitions: Array<{
      id: string;
      name: string;
      description: { zh: string; en: string };
      format: 'antigravity-plugin' | 'json' | 'toml';
      configRelative: string;
    }>;
    snippets: Record<string, { config: string; cliCommand?: string; format: 'json' | 'toml' }>;
  }> { return canvasesPluginsMcp.getMcpStatus(this); }
  listMcpTokens(): Promise<Array<{
    id: string;
    userId: string;
    name: string;
    clientKind: string;
    tokenPrefix: string;
    scopes: string[];
    allowedAgentIds: string[] | null;
    lastUsedAtMs: number | null;
    expiresAtMs: number | null;
    revokedAtMs: number | null;
    createdAtMs: number;
  }>> { return canvasesPluginsMcp.listMcpTokens(this); }
  createMcpToken(input: {
    name?: string;
    clientKind?: string;
    scopes?: string[];
    allowedAgentIds?: string[] | null;
    expiresInDays?: number | null;
  }): Promise<{
    ok: boolean;
    token: string;
    endpointUrl: string;
    record: {
      id: string;
      name: string;
      clientKind: string;
      tokenPrefix: string;
      scopes: string[];
      createdAtMs: number;
    };
  }> { return canvasesPluginsMcp.createMcpToken(this, input); }
  revokeMcpToken(id: string): Promise<{ ok: boolean; id: string }> { return canvasesPluginsMcp.revokeMcpToken(this, id); }
  listMcpHandoffs(params?: {
    status?: string;
    agentId?: string;
    targetTool?: string;
    limit?: number;
  }): Promise<Array<{
    id: string;
    agentId: string;
    agentName: string;
    targetTool: string;
    title: string;
    summary: string;
    prompt: string;
    status: 'pending' | 'claimed' | 'completed' | 'cancelled';
    claimedBy: string | null;
    resultSummary: string | null;
    createdAtMs: number;
    updatedAtMs: number;
  }>> { return canvasesPluginsMcp.listMcpHandoffs(this, params); }
  createMcpHandoff(input: {
    agentId: string;
    entryId?: string;
    text?: string;
    targetTool?: string;
    title?: string;
    recentLimit?: number;
  }): Promise<{
    ok: boolean;
    handoff: {
      id: string;
      agentId: string;
      agentName: string;
      title: string;
      summary: string;
      prompt: string;
      mcpPrompt: string;
      plainPrompt: string;
      status: string;
      createdAtMs: number;
    };
  }> { return canvasesPluginsMcp.createMcpHandoff(this, input); }
  deleteMcpHandoff(id: string): Promise<{ ok: boolean; id: string }> { return canvasesPluginsMcp.deleteMcpHandoff(this, id); }
  detectHostMcpClients(): Promise<{
    ok: boolean;
    endpointUrl: string;
    clients: Array<{
      id: string;
      name: string;
      description: { zh: string; en: string };
      detected: boolean;
      installed: boolean;
      configPath: string;
      mode: 'http' | 'stdio' | null;
      endpointUrl: string | null;
      cliCommand?: string;
    }>;
  }> { return canvasesPluginsMcp.detectHostMcpClients(this); }
  installHostMcpClient(input: {
    toolId: string;
    mcpUrl?: string;
    token?: string;
    mode?: 'http' | 'stdio';
  }): Promise<{
    ok: boolean;
    toolId: string;
    configPath: string;
    mode: 'http' | 'stdio';
    endpointUrl: string;
    tokenId?: string;
    clients: Array<{
      id: string;
      name: string;
      description: { zh: string; en: string };
      detected: boolean;
      installed: boolean;
      configPath: string;
      mode: 'http' | 'stdio' | null;
      endpointUrl: string | null;
      cliCommand?: string;
    }>;
  }> { return canvasesPluginsMcp.installHostMcpClient(this, input); }
  uninstallHostMcpClient(toolId: string): Promise<{
    ok: boolean;
    toolId: string;
    removed: boolean;
    configPath: string;
    clients: Array<{
      id: string;
      name: string;
      description: { zh: string; en: string };
      detected: boolean;
      installed: boolean;
      configPath: string;
      mode: 'http' | 'stdio' | null;
      endpointUrl: string | null;
      cliCommand?: string;
    }>;
  }> { return canvasesPluginsMcp.uninstallHostMcpClient(this, toolId); }
  issuePluginUiTicket(pluginId: string): Promise<{ ok: boolean; ticket: string; expiresAtMs?: number; uiUrl?: string }> { return canvasesPluginsMcp.issuePluginUiTicket(this, pluginId); }
  getModelPresets(): Promise<FreeModelPreset[]> { return canvasesPluginsMcp.getModelPresets(this); }
  quickConnectModelPreset(body: {
    presetId: string;
    apiKey?: string;
    baseUrl?: string;
    model?: string;
    models?: string[];
    name?: string;
    setAsDefault?: boolean;
  }): Promise<QuickConnectResult> { return canvasesPluginsMcp.quickConnectModelPreset(this, body); }
  listWebhooks(agentId?: string): Promise<WebhookRecord[]> { return canvasesPluginsMcp.listWebhooks(this, agentId); }
  createWebhook(body: {
    name: string;
    agentId?: string | null;
    direction?: 'inbound' | 'outbound' | 'both';
    targetUrl?: string;
    events?: string[];
    enabled?: boolean;
  }): Promise<{ ok: boolean; id: string; secret: string; webhook: WebhookRecord }> { return webhooksConnectorsUsage.createWebhook(this, body); }
  updateWebhook(id: string, patch: {
      name?: string;
      direction?: 'inbound' | 'outbound' | 'both';
      targetUrl?: string;
      events?: string[];
      enabled?: boolean;
    }): Promise<{ ok: boolean; id: string; webhook: WebhookRecord }> { return webhooksConnectorsUsage.updateWebhook(this, id, patch); }
  deleteWebhook(id: string): Promise<void> { return webhooksConnectorsUsage.deleteWebhook(this, id); }
  testWebhook(id: string): Promise<{ ok: boolean; delivery: WebhookTestDelivery }> { return webhooksConnectorsUsage.testWebhook(this, id); }
  getWebhookLogs(id: string): Promise<WebhookDeliveryLog[]> { return webhooksConnectorsUsage.getWebhookLogs(this, id); }
  sendPluginCommand(machineId: string, pluginId: string, command: string, args?: unknown): Promise<unknown> { return webhooksConnectorsUsage.sendPluginCommand(this, machineId, pluginId, command, args); }
  listConnectors(): Promise<InstalledConnector[]> { return webhooksConnectorsUsage.listConnectors(this); }
  getConnectorsCatalog(category?: string): Promise<ConnectorCatalogItem[]> { return webhooksConnectorsUsage.getConnectorsCatalog(this, category); }
  installConnector(body: {
    catalogId?: string;
    name: string;
    kind: string;
    category?: string;
    url?: string;
    command?: string;
    args?: string[];
    env?: Record<string, string>;
    config?: Record<string, unknown>;
    enabled?: boolean;
  }): Promise<InstalledConnector> { return webhooksConnectorsUsage.installConnector(this, body); }
  updateConnector(id: string, patch: Record<string, unknown>): Promise<InstalledConnector> { return webhooksConnectorsUsage.updateConnector(this, id, patch); }
  deleteConnector(id: string): Promise<void> { return webhooksConnectorsUsage.deleteConnector(this, id); }
  testConnector(id: string): Promise<ConnectorHealthResult> { return webhooksConnectorsUsage.testConnector(this, id); }
  importRokBotApp(pkg: RokBotAppPackage | Record<string, unknown>): Promise<unknown> { return webhooksConnectorsUsage.importRokBotApp(this, pkg); }
  listConnectorAccounts(connectorId?: string): Promise<ConnectorAccount[]> { return webhooksConnectorsUsage.listConnectorAccounts(this, connectorId); }
  beginConnectorOAuth(connectorId: string, body?: {
      label?: string;
      returnTo?: string;
      redirectUri?: string;
      strategy?: 'auto' | 'mcp-dcr' | 'composio' | 'oauth-app';
      authorizeUrl?: string;
      tokenUrl?: string;
      clientId?: string;
      clientSecret?: string;
      scopes?: string[];
    }): Promise<BeginOAuthResponse> { return webhooksConnectorsUsage.beginConnectorOAuth(this, connectorId, body); }
  getConnectorOAuthStatus(state: string): Promise<{
    ok: boolean;
    state: string;
    connectorId: string;
    status: 'pending' | 'completed' | 'error';
    accountId?: string;
    error?: string;
  }> { return webhooksConnectorsUsage.getConnectorOAuthStatus(this, state); }
  getConnectorOAuthApp(connectorId: string): Promise<{
    ok: boolean;
    connectorId: string;
    redirectUri: string;
    oauthApp: ConnectorOAuthAppMeta;
    defaults: BeginOAuthResponse['defaults'] | null;
  }> { return webhooksConnectorsUsage.getConnectorOAuthApp(this, connectorId); }
  saveConnectorOAuthApp(connectorId: string, body: {
      clientId: string;
      clientSecret?: string | null;
      authorizeUrl?: string;
      tokenUrl?: string;
      scopes?: string[];
      tokenEndpointAuthMethod?: 'client_secret_post' | 'client_secret_basic' | 'none';
    }): Promise<{ ok: boolean; redirectUri: string; oauthApp: ConnectorOAuthAppMeta }> { return webhooksConnectorsUsage.saveConnectorOAuthApp(this, connectorId, body); }
  deleteConnectorOAuthApp(connectorId: string): Promise<void> { return webhooksConnectorsUsage.deleteConnectorOAuthApp(this, connectorId); }
  getConnectorGateways(): Promise<{ ok: boolean; composio: ComposioGatewayStatus }> { return webhooksConnectorsUsage.getConnectorGateways(this); }
  saveComposioGateway(body: {
    apiKey?: string | null;
    enabled?: boolean;
    baseUrl?: string;
  }): Promise<{ ok: boolean; composio: ComposioGatewayStatus }> { return webhooksConnectorsUsage.saveComposioGateway(this, body); }
  testComposioGateway(): Promise<{
    ok: boolean;
    latencyMs: number;
    authConfigCount?: number;
    error?: string;
  }> { return webhooksConnectorsUsage.testComposioGateway(this); }
  listComposioToolkits(query?: string): Promise<{
    ok: boolean;
    configured: boolean;
    toolkits: ComposioToolkitItem[];
  }> { return webhooksConnectorsUsage.listComposioToolkits(this, query); }
  listConnectorPlugins(): Promise<{
    ok: boolean;
    revision: number;
    packs: LoadedConnectorPackInfo[];
    connectors: ConnectorCatalogItem[];
  }> { return webhooksConnectorsUsage.listConnectorPlugins(this); }
  installConnectorPlugin(body: {
    manifest?: Record<string, unknown>;
    bundleUrl?: string;
    sha256?: string;
  }): Promise<{ ok: boolean; pack: LoadedConnectorPackInfo; revision: number; catalogCount: number }> { return webhooksConnectorsUsage.installConnectorPlugin(this, body); }
  reloadConnectorPlugins(): Promise<{
    ok: boolean;
    revision: number;
    packs: LoadedConnectorPackInfo[];
    dynamicConnectorCount: number;
    catalogCount: number;
  }> { return webhooksConnectorsUsage.reloadConnectorPlugins(this); }
  deleteConnectorPlugin(packId: string): Promise<{ ok: boolean; id: string; revision: number }> { return webhooksConnectorsUsage.deleteConnectorPlugin(this, packId); }
  connectConnectorAccount(connectorId: string, body: {
      label?: string;
      email?: string;
      token?: string;
      accessToken?: string;
      apiKey?: string;
      appId?: string;
      appSecret?: string;
      appKey?: string;
      corpId?: string;
      agentId?: string;
      corpSecret?: string;
      webhookUrl?: string;
      region?: string;
      connectionString?: string;
      mode?: string;
      demo?: boolean;
      verify?: boolean;
      code?: string;
      state?: string;
      callbackUrl?: string;
      redirectUri?: string;
    }): Promise<ConnectorAccount & { health?: ConnectorHealthResult }> { return webhooksConnectorsUsage.connectConnectorAccount(this, connectorId, body); }
  deleteConnectorAccount(connectorId: string, accountId: string): Promise<void> { return webhooksConnectorsUsage.deleteConnectorAccount(this, connectorId, accountId); }
  getBotToolPermissions(agentId: string): Promise<BotToolPermissions> { return webhooksConnectorsUsage.getBotToolPermissions(this, agentId); }
  updateBotToolPermissions(agentId: string, body: {
      defaultLevel?: ToolPermissionLevel;
      tools?: Record<string, ToolPermissionLevel | 'inherit' | '' | null>;
      connectors?: Record<string, ToolPermissionLevel | 'inherit' | '' | null>;
    }): Promise<BotToolPermissions> { return webhooksConnectorsUsage.updateBotToolPermissions(this, agentId, body); }
  sendComputerCuaCommand(computerId: string, action: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> { return webhooksConnectorsUsage.sendComputerCuaCommand(this, computerId, action, args); }
  getBotProactive(agentId: string): Promise<Record<string, unknown>> { return webhooksConnectorsUsage.getBotProactive(this, agentId); }
  updateBotProactive(agentId: string, body: Record<string, unknown>): Promise<Record<string, unknown>> { return webhooksConnectorsUsage.updateBotProactive(this, agentId, body); }
  testBotProactive(agentId: string): Promise<Record<string, unknown>> { return webhooksConnectorsUsage.testBotProactive(this, agentId); }
  getProfile(): Promise<UserProfilePayload> { return webhooksConnectorsUsage.getProfile(this); }
  updateProfile(body: {
    displayName?: string;
    avatarDataUrl?: string | null;
  }): Promise<UserProfilePayload> { return webhooksConnectorsUsage.updateProfile(this, body); }
  deleteProfileAvatar(): Promise<{ ok?: boolean; profile?: UserProfilePayload }> { return webhooksConnectorsUsage.deleteProfileAvatar(this); }
  changePassword(currentPassword: string, newPassword: string, revokeOtherDevices?: boolean): Promise<{ ok?: boolean; revokedDevicesCount?: number } | void> { return webhooksConnectorsUsage.changePassword(this, currentPassword, newPassword, revokeOtherDevices); }
  getUsageReport(params: {
    range?: 'today' | '7d' | '30d' | 'all' | 'custom';
    from?: string;
    to?: string;
    scope?: 'self' | 'all';
    timeZone?: string;
    agent?: string;
    model?: string;
    provider?: string;
    profile?: string;
    kind?: string;
    role?: string;
    subagentId?: string;
    user?: string;
    status?: string;
    offset?: number;
    limit?: number;
  }): Promise<UsageReportResponse> { return webhooksConnectorsUsage.getUsageReport(this, params); }
  exportUsageCsv(params: {
    range?: 'today' | '7d' | '30d' | 'all' | 'custom';
    from?: string;
    to?: string;
    scope?: 'self' | 'all';
    timeZone?: string;
    agent?: string;
    model?: string;
    provider?: string;
    profile?: string;
    kind?: string;
    role?: string;
    subagentId?: string;
    user?: string;
    status?: string;
  }): Promise<{ filename: string; csv: string; count?: number }> { return webhooksConnectorsUsage.exportUsageCsv(this, params); }
  getUsageSummary(period: 'today' | '7d' | '30d', timeZone?: string): Promise<Record<string, unknown>> { return webhooksConnectorsUsage.getUsageSummary(this, period, timeZone); }
  getComputers(): Promise<{
    available: boolean;
    computerControlEnabled?: boolean;
    cuaPluginEnabled?: boolean;
    hostLocalAvailable?: boolean;
    computers: ComputerNodeInfo[];
  }> { return webhooksConnectorsUsage.getComputers(this); }
  setComputerControlEnabled(enabled: boolean): Promise<{ ok: boolean; enabled: boolean }> { return webhooksConnectorsUsage.setComputerControlEnabled(this, enabled); }
  updateComputer(computerId: string, patch: { label?: string; cuaEnabled?: boolean }): Promise<{ ok: boolean; computer?: ComputerNodeInfo }> { return webhooksConnectorsUsage.updateComputer(this, computerId, patch); }
  emergencyStopComputer(computerId: string, reason?: string): Promise<{ ok: boolean; computerId: string; stopped: boolean }> { return webhooksConnectorsUsage.emergencyStopComputer(this, computerId, reason); }
  resetComputerEmergencyStop(computerId: string): Promise<{ ok: boolean; computerId: string; stopped: boolean }> { return webhooksConnectorsUsage.resetComputerEmergencyStop(this, computerId); }
  getDeviceInfo(): Promise<{
    deviceId: string;
    name: string;
    kind: string;
    pushCapable?: boolean;
    push?: Record<string, unknown>;
  }> { return webhooksConnectorsUsage.getDeviceInfo(this); }
  updateDeviceInfo(body: Record<string, unknown>): Promise<unknown> { return webhooksConnectorsUsage.updateDeviceInfo(this, body); }
  testPush(agentId?: string): Promise<Record<string, unknown>> { return webhooksConnectorsUsage.testPush(this, agentId); }
  revokeDevice(): Promise<void> { return webhooksConnectorsUsage.revokeDevice(this); }
  getNotificationSettings(): Promise<{ frequency: 'every-reply' | 'task-complete' }> { return webhooksConnectorsUsage.getNotificationSettings(this); }
  updateNotificationSettings(frequency: 'every-reply' | 'task-complete'): Promise<{ frequency: string }> { return webhooksConnectorsUsage.updateNotificationSettings(this, frequency); }
  getNotifications(): Promise<NotificationItem[]> { return webhooksConnectorsUsage.getNotifications(this); }
  clearNotifications(): Promise<void> { return webhooksConnectorsUsage.clearNotifications(this); }
  markNotificationsReadAll(): Promise<void> { return webhooksConnectorsUsage.markNotificationsReadAll(this); }
  sendTestNotification(agentId?: string): Promise<void> { return webhooksConnectorsUsage.sendTestNotification(this, agentId); }
  getActivityInbox(query: { status?: ActivityInboxStatus | 'unresolved'; agentId?: string; limit?: number } = {}): Promise<ActivityInboxItem[]> { return webhooksConnectorsUsage.getActivityInbox(this, query); }
  markAllActivityInboxRead(): Promise<void> { return webhooksConnectorsUsage.markAllActivityInboxRead(this); }
  setActivityInboxState(itemId: string, state: ActivityInboxStatus, resolution?: string): Promise<Record<string, unknown>> { return webhooksConnectorsUsage.setActivityInboxState(this, itemId, state, resolution); }
  rerunAutomationFromCard(automationId: string): Promise<Record<string, unknown>> { return voiceMigrateUpdates.rerunAutomationFromCard(this, automationId); }
  startTeachRecording(agentId: string, title?: string): Promise<Record<string, unknown>> { return voiceMigrateUpdates.startTeachRecording(this, agentId, title); }
  recordTeachFrame(agentId: string, payload: {
      imageBase64: string;
      mimeType?: string;
      trigger?: 'start' | 'periodic' | 'window' | 'click' | 'annotation' | 'pick' | 'manual';
      note?: string;
      cursor?: {
        x: number;
        y: number;
        nx?: number;
        ny?: number;
        displayWidth?: number;
        displayHeight?: number;
        appName?: string;
        windowTitle?: string;
        element?: { role?: string; roleDescription?: string; label?: string; value?: string; url?: string };
      };
      annotations?: Array<{
        tool: 'pen' | 'arrow' | 'rect';
        color?: string;
        label?: string;
        points: Array<{ x: number; y: number }>;
      }>;
      caption?: string;
      capturedAtMs?: number;
    }): Promise<{
    ok: boolean;
    framesCount: number;
    annotationsCount: number;
  }> { return voiceMigrateUpdates.recordTeachFrame(this, agentId, payload); }
  recordTeachNarration(agentId: string, payload: { text?: string; audioBase64?: string; mimeType?: string; language?: string; timestampMs?: number }): Promise<{ ok: boolean; text: string; segment: { seq: number; elapsedLabel: string; text: string } | null }> { return voiceMigrateUpdates.recordTeachNarration(this, agentId, payload); }
  stopTeachRecording(agentId: string, opts: { saveSkill?: boolean; synthesize?: boolean } = {}): Promise<{
    ok?: boolean;
    synthesized?: boolean;
    status?: string;
    draft?: { title: string; description: string; content: string };
    generatedSkillId?: string;
    generatedSkillContent?: string;
    framesUsed?: number;
  }> { return voiceMigrateUpdates.stopTeachRecording(this, agentId, opts); }
  cancelTeachRecording(agentId: string): Promise<{ ok: boolean; status: string }> { return voiceMigrateUpdates.cancelTeachRecording(this, agentId); }
  confirmTeachSkillDraft(agentId: string, overrides: { title?: string; description?: string; content?: string }): Promise<{ ok: boolean; skillId?: string; title: string; description: string; content: string }> { return voiceMigrateUpdates.confirmTeachSkillDraft(this, agentId, overrides); }
  discardTeachSkillDraft(agentId: string): Promise<{ ok: boolean; status: string }> { return voiceMigrateUpdates.discardTeachSkillDraft(this, agentId); }
  transcribeAudio(audioBase64: string, mimeType = 'audio/webm', language?: string): Promise<VoiceTranscriptionResponse> { return voiceMigrateUpdates.transcribeAudio(this, audioBase64, mimeType, language); }
  synthesizeSpeech(text: string, agentId?: string, voiceId?: string): Promise<{ audio: string; mimeType: string }> { return voiceMigrateUpdates.synthesizeSpeech(this, text, agentId, voiceId); }
  createVoiceSession(agentId: string, audioProcessing: 'legacy' | 'native-aec-v1' = 'legacy', voice?: VoicePreference, incomingCallId?: string): Promise<VoiceSessionResponse> { return voiceMigrateUpdates.createVoiceSession(this, agentId, audioProcessing, voice, incomingCallId); }
  getActiveIncomingCall(): Promise<{ ok?: boolean; call: Record<string, unknown> | null }> { return voiceMigrateUpdates.getActiveIncomingCall(this); }
  respondIncomingCall(callId: string, action: 'accept' | 'decline'): Promise<{ ok?: boolean; callId?: string; status?: string }> { return voiceMigrateUpdates.respondIncomingCall(this, callId, action); }
  triggerProactiveCall(agentId: string, body: { reason?: string; openingLine?: string; urgent?: boolean; test?: boolean } = {}): Promise<{ ok?: boolean; call?: Record<string, unknown> }> { return voiceMigrateUpdates.triggerProactiveCall(this, agentId, body); }
  getVoiceStatus(): Promise<VoiceStatusResponse> { return voiceMigrateUpdates.getVoiceStatus(this); }
  getVoiceOptions(): Promise<VoiceOptionsResponse> { return voiceMigrateUpdates.getVoiceOptions(this); }
  updateVoicePreference(agentId: string, voice: { id?: string; voiceId?: string; speed?: number }): Promise<{ ok?: boolean; applied?: boolean; voice?: VoicePreference } | void> { return voiceMigrateUpdates.updateVoicePreference(this, agentId, voice); }
  replayVoiceTurn(body: {
    agentId: string;
    speaker: 'user' | 'assistant';
    text: string;
    voice?: VoicePreference;
    callId?: string;
  }): Promise<VoiceReplayResponse> { return voiceMigrateUpdates.replayVoiceTurn(this, body); }
  retryVoiceMemo(agentId: string, entryId: string): Promise<{ ok: boolean; status?: 'ready' | 'synthesizing'; entry?: unknown }> { return voiceMigrateUpdates.retryVoiceMemo(this, agentId, entryId); }
  submitVoiceFeedback(body: {
    agentId: string;
    callId: string;
    rating: 'good' | 'bad';
    comment?: string;
  }): Promise<{ ok?: boolean } | void> { return voiceMigrateUpdates.submitVoiceFeedback(this, body); }
  getVoiceCall(agentId: string, callId?: string): Promise<VoiceCallRecordPayload | null> { return voiceMigrateUpdates.getVoiceCall(this, agentId, callId); }
  generateAvatar(prompt: string, style?: string, agentId?: string): Promise<{ imageBase64?: string; dataUrl?: string; mimeType?: string }> { return voiceMigrateUpdates.generateAvatar(this, prompt, style, agentId); }
  getProactiveSettings(): Promise<Record<string, unknown>> { return voiceMigrateUpdates.getProactiveSettings(this); }
  updateProactiveSettings(patch: Record<string, unknown>): Promise<Record<string, unknown>> { return voiceMigrateUpdates.updateProactiveSettings(this, patch); }
  getProactiveHistory(limit = 30): Promise<{ items: Array<Record<string, unknown>> }> { return voiceMigrateUpdates.getProactiveHistory(this, limit); }
  triggerProactive(agentId: string): Promise<unknown> { return voiceMigrateUpdates.triggerProactive(this, agentId); }
  speedtestPing(): Promise<{ ok: boolean; at: number; rttMs: number }> { return voiceMigrateUpdates.speedtestPing(this); }
  speedtestBandwidth(opts?: {
    downloadBytes?: number;
    uploadBytes?: number;
  }): Promise<{
    ok: boolean;
    rttMs: number;
    downloadMbps: number | null;
    uploadMbps: number | null;
    downloadBytes: number;
    uploadBytes: number;
  }> { return voiceMigrateUpdates.speedtestBandwidth(this, opts); }
  getMigrateInfo(): Promise<Record<string, unknown>> { return voiceMigrateUpdates.getMigrateInfo(this); }
  previewMigratePackage(id: string): Promise<Record<string, unknown>> { return voiceMigrateUpdates.previewMigratePackage(this, id); }
  importMigratePackage(id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> { return voiceMigrateUpdates.importMigratePackage(this, id, body); }
  discardMigratePackage(id: string): Promise<unknown> { return voiceMigrateUpdates.discardMigratePackage(this, id); }
  uploadMigratePackage(file: File): Promise<Record<string, unknown>> { return voiceMigrateUpdates.uploadMigratePackage(this, file); }
  createMigrateToken(body?: Record<string, unknown>): Promise<Record<string, unknown>> { return voiceMigrateUpdates.createMigrateToken(this, body); }
  deleteMigrateToken(id: string): Promise<void> { return voiceMigrateUpdates.deleteMigrateToken(this, id); }
  getUpdatesManifest(platform = 'web', opts: { refresh?: boolean } = {}): Promise<Record<string, unknown> | null> { return voiceMigrateUpdates.getUpdatesManifest(this, platform, opts); }
  applyWebUpdate(): Promise<{
    ok: boolean;
    version: string;
    previousVersion?: string | null;
    appliedAt?: string;
    downloadUrl?: string;
    sha256?: string;
  }> { return voiceMigrateUpdates.applyWebUpdate(this); }
  getUpdatesConfig(): Promise<HostUpdatesConfigResponse> { return voiceMigrateUpdates.getUpdatesConfig(this); }
  updateUpdatesConfig(patch: HostUpdatesConfigPatch): Promise<HostUpdatesConfigResponse> { return voiceMigrateUpdates.updateUpdatesConfig(this, patch); }
  syncUpdates(opts: { notify?: boolean; platforms?: string[] } = {}): Promise<{
    ok: boolean;
    notified: boolean;
    results: Array<{
      platform: string;
      ok: boolean;
      upstreamUrl: string;
      versionName: string | null;
      versionCode: number | null;
      isNewVersion: boolean;
      notified: boolean;
      stale?: boolean;
      error?: string;
    }>;
    status: HostUpdatesStatus;
  }> { return voiceMigrateUpdates.syncUpdates(this, opts); }
  notifyUpdates(opts: { platform?: string; force?: boolean; locale?: string } = {}): Promise<{
    ok: boolean;
    deliveredUsers: number;
    platforms: string[];
    status: HostUpdatesStatus;
  }> { return voiceMigrateUpdates.notifyUpdates(this, opts); }
  getUpdatesOverview(opts: { refresh?: boolean } = {}): Promise<{
    ok: boolean;
    canEdit: boolean;
    host: {
      currentVersion: string;
      fullVersion: string;
      latestVersion: string | null;
      updateAvailable: boolean;
      releaseNotes: string | null;
      releaseNotesZh?: string | null;
      releaseNotesEn?: string | null;
      releaseNotesByLocale?: Record<string, string> | null;
      downloadUrl: string | null;
      publishedAt: string | null;
    };
    web: {
      currentVersion: string;
      latestVersion: string | null;
      updateAvailable: boolean;
      releaseNotes: string | null;
      releaseNotesZh?: string | null;
      releaseNotesEn?: string | null;
      releaseNotesByLocale?: Record<string, string> | null;
      downloadUrl: string | null;
      publishedAt: string | null;
    };
    computers: Array<{
      id: string;
      label: string;
      hostname?: string;
      platform: string;
      normalizedPlatform: string;
      arch?: string;
      online: boolean;
      connected: boolean;
      appVersion: string | null;
      updateChannel: string | null;
      updateState: string;
      updateProgress: number;
      latestVersion: string | null;
      updateAvailable: boolean;
      updateError: string | null;
      updateUpdatedAtMs: number | null;
      lastSeenAtMs?: number;
    }>;
    config: HostUpdatesConfig;
    status: HostUpdatesStatus;
  }> { return voiceMigrateUpdates.getUpdatesOverview(this, opts); }
  applyHostUpdate(opts: { track?: string } = {}): Promise<{
    ok: boolean;
    version: string;
    previousVersion: string | null;
    appliedAt: string;
    webUpdated: boolean;
    restarting: boolean;
    seamless: boolean;
  }> { return voiceMigrateUpdates.applyHostUpdate(this, opts); }
  applyComputerUpdate(computerId: string, opts: { targetVersion?: string; autoRestart?: boolean } = {}): Promise<{
    ok: boolean;
    command: { commandId: string; computerId: string; targetVersion: string | null; autoRestart: boolean; status: string };
    computer: Record<string, unknown>;
  }> { return voiceMigrateUpdates.applyComputerUpdate(this, computerId, opts); }
  listSecrets(query: { scope?: string; agentId?: string } = {}): Promise<ListSecretsResponse> { return voiceMigrateUpdates.listSecrets(this, query); }
  createSecret(body: CreateSecretRequest): Promise<SecretMutationResponse> { return voiceMigrateUpdates.createSecret(this, body); }
  updateSecret(id: string, body: UpdateSecretRequest): Promise<SecretMutationResponse> { return voiceMigrateUpdates.updateSecret(this, id, body); }
  revealSecret(id: string): Promise<RevealSecretResponse> { return voiceMigrateUpdates.revealSecret(this, id); }
  deleteSecret(id: string): Promise<{ ok: boolean; id: string }> { return voiceMigrateUpdates.deleteSecret(this, id); }
  getUserMemory(): Promise<BotMemoryResponse> { return voiceMigrateUpdates.getUserMemory(this); }
  updateUserMemory(content: string): Promise<BotMemoryResponse> { return memoryLibraryThreads.updateUserMemory(this, content); }
  createMemoryItem(body: {
    scope: 'agent' | 'user';
    agentId?: string;
    category?: BotMemoryEntry['category'];
    title?: string;
    content: string;
    pinned?: boolean;
  }): Promise<{ ok: boolean; item: BotMemoryEntry }> { return memoryLibraryThreads.createMemoryItem(this, body); }
  updateMemoryItem(id: string, body: {
      category?: BotMemoryEntry['category'];
      status?: BotMemoryEntry['status'];
      title?: string;
      content?: string;
      pinned?: boolean;
    }): Promise<{ ok: boolean; item: BotMemoryEntry }> { return memoryLibraryThreads.updateMemoryItem(this, id, body); }
  deleteMemoryItem(id: string): Promise<{ ok: boolean; id: string }> { return memoryLibraryThreads.deleteMemoryItem(this, id); }
  extractAgentMemoryNow(agentId: string): Promise<{
    ok: boolean;
    added: number;
    superseded: number;
    reinforced: number;
    archived: number;
    skippedReason?: string;
  }> { return memoryLibraryThreads.extractAgentMemoryNow(this, agentId); }
  setAgentMemoryLearnEnabled(agentId: string, learnEnabled: boolean): Promise<{ ok: boolean; agentId: string; learnEnabled: boolean; policy?: AgentMemoryPolicy }> { return memoryLibraryThreads.setAgentMemoryLearnEnabled(this, agentId, learnEnabled); }
  updateAgentMemoryPolicy(agentId: string, patch: Partial<AgentMemoryPolicy>): Promise<{ ok: boolean; agentId: string; learnEnabled: boolean; policy?: AgentMemoryPolicy }> { return memoryLibraryThreads.updateAgentMemoryPolicy(this, agentId, patch); }
  getMemoryProviders(): Promise<{
    ok: boolean;
    providers: MemoryProviderDescriptor[];
    activeKind: string;
    activeLabel: string;
  }> { return memoryLibraryThreads.getMemoryProviders(this); }
  runMemoryDream(agentId?: string): Promise<{
    ok: boolean;
    scannedAgents: number;
    merged: number;
    superseded: number;
    archived: number;
    skippedReason?: string;
  }> { return memoryLibraryThreads.runMemoryDream(this, agentId); }
  getMainAgent(): Promise<MainAgentResponse> { return memoryLibraryThreads.getMainAgent(this); }
  setMainAgent(agentId: string | null): Promise<MainAgentResponse> { return memoryLibraryThreads.setMainAgent(this, agentId); }
  listTrays(): Promise<TraysListResponse> { return memoryLibraryThreads.listTrays(this); }
  clearTrays(): Promise<void> { return memoryLibraryThreads.clearTrays(this); }
  listAgentSkills(agentId: string): Promise<SkillsListResponse> { return memoryLibraryThreads.listAgentSkills(this, agentId); }
  getSkillDiff(skillId: string, query: { fromVersion?: number; toVersion?: number } = {}): Promise<SkillDiffResponse> { return memoryLibraryThreads.getSkillDiff(this, skillId, query); }
  listSkillReviews(query: { agentId?: string; status?: string } = {}): Promise<SkillReviewsResponse> { return memoryLibraryThreads.listSkillReviews(this, query); }
  approveSkillReview(reviewId: string): Promise<Record<string, unknown>> { return memoryLibraryThreads.approveSkillReview(this, reviewId); }
  rejectSkillReview(reviewId: string): Promise<Record<string, unknown>> { return memoryLibraryThreads.rejectSkillReview(this, reviewId); }
  listAutomationRuns(automationId: string, query: { cursor?: string; limit?: number } = {}): Promise<AutomationRunsPage> { return memoryLibraryThreads.listAutomationRuns(this, automationId, query); }
  rerunAutomation(automationId: string): Promise<Record<string, unknown>> { return memoryLibraryThreads.rerunAutomation(this, automationId); }
  listUnifiedLibrary(query: { agentId?: string; kind?: string; q?: string; sort?: string; cursor?: string; limit?: number } = {}): Promise<LibraryUnifiedResponse> { return memoryLibraryThreads.listUnifiedLibrary(this, query); }
  listLibraryDocs(agentId: string): Promise<LibraryDocsListResponse> { return memoryLibraryThreads.listLibraryDocs(this, agentId); }
  createLibraryDoc(body: CreateLibraryDocRequest): Promise<unknown> { return memoryLibraryThreads.createLibraryDoc(this, body); }
  updateLibraryDoc(docId: string, body: UpdateLibraryDocRequest): Promise<unknown> { return memoryLibraryThreads.updateLibraryDoc(this, docId, body); }
  deleteLibraryDoc(docId: string): Promise<void> { return memoryLibraryThreads.deleteLibraryDoc(this, docId); }
  listLibraryLinks(query: { agentId?: string; cursor?: string; limit?: number } = {}): Promise<LibraryLinksResponse> { return memoryLibraryThreads.listLibraryLinks(this, query); }
  createLibraryLink(body: CreateLibraryLinkRequest): Promise<unknown> { return memoryLibraryThreads.createLibraryLink(this, body); }
  deleteLibraryLink(id: string): Promise<void> { return memoryLibraryThreads.deleteLibraryLink(this, id); }
  listLibraryPages(query: { agentId?: string; cursor?: string; limit?: number } = {}): Promise<LibraryPagesResponse> { return memoryLibraryThreads.listLibraryPages(this, query); }
  createLibraryPage(body: {
    agentId: string;
    title: string;
    content?: string;
    slug?: string;
    public?: boolean;
  }): Promise<unknown> { return memoryLibraryThreads.createLibraryPage(this, body); }
  deleteLibraryPage(id: string): Promise<void> { return memoryLibraryThreads.deleteLibraryPage(this, id); }
  listTemplates(): Promise<TemplateListResponse> { return memoryLibraryThreads.listTemplates(this); }
  exportTemplate(body: ExportBotTemplateRequest): Promise<TemplateDetailResponse> { return memoryLibraryThreads.exportTemplate(this, body); }
  importTemplate(body: ImportBotTemplateRequest | { template: BotTemplate }): Promise<Record<string, unknown>> { return memoryLibraryThreads.importTemplate(this, body); }
  transferVoiceCall(body: VoiceTransferRequest): Promise<VoiceTransferResponse> { return memoryLibraryThreads.transferVoiceCall(this, body); }
  getTasksOverview(): Promise<TaskProgressOverviewResponse> { return memoryLibraryThreads.getTasksOverview(this); }
  getAgentTasksProgress(agentId: string): Promise<AgentProgressSnapshotResponse> { return memoryLibraryThreads.getAgentTasksProgress(this, agentId); }
  mutateAgentTasks(agentId: string, body: TaskMutateRequest): Promise<AgentProgressSnapshotResponse> { return memoryLibraryThreads.mutateAgentTasks(this, agentId, body); }
  nudgeAgentTasks(agentId: string, body: { note?: string; prompt?: string } = {}): Promise<unknown> { return memoryLibraryThreads.nudgeAgentTasks(this, agentId, body); }
  markTasksSeen(body: { agentId?: string; seenAtMs?: number } = {}): Promise<unknown> { return memoryLibraryThreads.markTasksSeen(this, body); }
  listThreads(agentId: string): Promise<ThreadsListResponse> { return memoryLibraryThreads.listThreads(this, agentId); }
}

export function createDefaultTransport(): RokBotTransport {
  const bridge = getDesktopBridge();
  return bridge ? new DesktopTransport(bridge) : new BrowserTransport();
}

export const api = new RokBotApi(createDefaultTransport());

export function resetTransportForTesting(transport: RokBotTransport): void {
  api.transport = transport;
}
