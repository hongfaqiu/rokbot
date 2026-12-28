import type { AdaptiveTier, ModelCatalogSyncResult, ModelModality, ModelPricingPerMillion, ModelProfile, ModelProvider, ModelTestResult, ScenarioKey, ScenarioRoute, SyncedModelEntry } from '@rokbot/protocol';
import { setModelsDevCacheDir, syncModelsDevCatalog } from './model-pricing.js';
import type { HostDatabase } from '../storage/db.js';
import type { MagpiePluginHost } from './magpie-plugin-host.js';
import type { ModelOAuthManager } from './oauth-providers.js';
import { DemoLlmProvider } from './providers/demo.js';
import type { DecisionProvider } from './providers/index.js';
import type { FetchLike, LlmProvider, ProviderAdaptationState, StreamEvent, StreamRequest } from './providers/types.js';
import type { ResolvedCandidate, TurnRouteSnapshot, RoutingLogEntry, ObservedCeilingEntry } from './router/helpers.js';
export { OBSERVED_CEILING_TTL_MS, OBSERVED_PERSIST_TTL_MS, MAX_OBSERVED_CEILINGS, MAX_ROUTE_COOLDOWN_MS, normalizeApiKeyInput, normalizeOpenRouterBaseUrl, maskApiKeyPreview, resolveActiveProviderCredentials, type ResolvedCandidate, type TurnRouteSnapshot, type RoutingLogEntry } from './router/helpers.js';
import * as routerConfig from './router/config.js';
import * as routingStream from './router/routing-stream.js';
import * as catalogAndTest from './router/catalog-and-test.js';

export class ModelRouter {
  readonly routingLog: RoutingLogEntry[] = [];
  readonly demoProvider = new DemoLlmProvider('prov-demo');
  readonly providerCooldownUntil = new Map<string, number>();
  readonly routeCooldownUntil = new Map<string, number>();
  readonly adaptationStates = new Map<string, ProviderAdaptationState>();
  readonly observedCeilings = new Map<string, ObservedCeilingEntry>();
  readonly pinnedCandidate = new Map<string, { profileId: string; primaryProfileId: string; expiresAtMs: number }>();
  readonly activeUserRequests = new Map<string, number>();
  readonly activeProviderRequests = new Map<string, number>();
  oauthManager?: ModelOAuthManager;
  magpiePlugins?: MagpiePluginHost;

  constructor(
    readonly db: HostDatabase,
    readonly opts: {
      forceDemo?: boolean;
      fetchImpl?: FetchLike;
      oauthManager?: ModelOAuthManager;
      magpiePlugins?: MagpiePluginHost;
      transientRetryDelaysMs?: number[];
    } = {},
  ) {
    this.oauthManager = opts.oauthManager;
    this.magpiePlugins = opts.magpiePlugins;
    if (this.db.dataDir) {
      setModelsDevCacheDir(this.db.dataDir);
      if (process.env.ROKBOT_DISABLE_MODELS_DEV_SYNC !== '1' && process.env.NODE_ENV !== 'test') {
        void syncModelsDevCatalog(this.db.dataDir, { fetchImpl: opts.fetchImpl as typeof fetch | undefined })
          .then((res) => {
            if (res.ok) {
              this.refreshExportedUsagePrices();
            }
          })
          .catch(() => {});
      }
      this.refreshExportedUsagePrices();
    }
  }

  refreshExportedUsagePrices(): void { routerConfig.refreshExportedUsagePrices(this); }
  getPricingForModel(modelId: string, opts: { providerId?: string; profileId?: string } = {}): ModelPricingPerMillion | undefined { return routerConfig.getPricingForModel(this, modelId, opts); }
  getPricingCatalogMeta() { return routerConfig.getPricingCatalogMeta(this); }
  setOAuthManager(oauthManager: ModelOAuthManager): void { routerConfig.setOAuthManager(this, oauthManager); }
  setMagpiePlugins(magpiePlugins: MagpiePluginHost): void { routerConfig.setMagpiePlugins(this, magpiePlugins); }
  isDemoForced(): boolean { return routerConfig.isDemoForced(this); }
  isOAuthProviderConnected(p: ModelProvider): boolean { return routerConfig.isOAuthProviderConnected(this, p); }
  isLocalProviderBaseUrl(baseUrl?: string): boolean { return routerConfig.isLocalProviderBaseUrl(this, baseUrl); }
  hasRealConfiguredKey(): boolean { return routerConfig.hasRealConfiguredKey(this); }
  resolveVoiceCallRoute(agentId: string): {
    mode: 'bot-voice' | 'global-voice' | 'bot-default';
    route: ScenarioRoute | null;
    hasDedicatedRoute: boolean;
  } { return routerConfig.resolveVoiceCallRoute(this, agentId); }
  resolveVisionFallbackCandidate(agentId: string): ResolvedCandidate | null { return routerConfig.resolveVisionFallbackCandidate(this, agentId); }
  resolveVisionObserverCandidate(agentId: string): ResolvedCandidate | null { return routerConfig.resolveVisionObserverCandidate(this, agentId); }
  resolveFastTextSummaryCandidate(agentId: string): ResolvedCandidate | null { return routerConfig.resolveFastTextSummaryCandidate(this, agentId); }
  isDemoForAgent(agentId: string, scenario?: ScenarioKey): boolean { return routerConfig.isDemoForAgent(this, agentId, scenario); }
  needsModel(): boolean { return routerConfig.needsModel(this); }
  getPublicResponse(canConfigureModel: boolean) { return routerConfig.getPublicResponse(this, canConfigureModel); }
  updateConfig(incoming: unknown, migrateLegacyRouting = false): ReturnType<ModelRouter['getPublicResponse']> { return routerConfig.updateConfig(this, incoming, migrateLegacyRouting); }
  updateProfileQuick(profileId: string, patch: {
      contextWindowTokens?: number | null;
      summaryThresholdTokens?: number | null;
      contextMode?: 'auto' | 'manual';
      pricing?: ModelPricingPerMillion | null;
      resetPricing?: boolean;
      name?: string;
    }): { profile: ModelProfile; response: ReturnType<ModelRouter['getPublicResponse']> } { return routerConfig.updateProfileQuick(this, profileId, patch); }
  reloadFromDb(opts?: { agentId?: string }): ReturnType<ModelRouter['getPublicResponse']> { return routerConfig.reloadFromDb(this, opts); }
  clearObservedContextCeilings(): void { routerConfig.clearObservedContextCeilings(this); }
  getAdaptationState(apiFormat: string, baseUrl: string, model: string): ProviderAdaptationState { return routerConfig.getAdaptationState(this, apiFormat, baseUrl, model); }
  getObservedContextCeiling(apiFormat: string, baseUrl: string, model: string, now = Date.now()): { contextWindowTokens: number; summaryThresholdTokens: number } | undefined { return routerConfig.getObservedContextCeiling(this, apiFormat, baseUrl, model, now); }
  recordObservedContextCeiling(cand: Pick<ResolvedCandidate, 'model' | 'contextWindowTokens' | 'providerConfig' | 'provider'>, errorMessage: string, maxTokens?: number, now = Date.now()): ObservedCeilingEntry | null { return routerConfig.recordObservedContextCeiling(this, cand, errorMessage, maxTokens, now); }
  snapshotRoute(agentId: string, scenario?: ScenarioKey): TurnRouteSnapshot { return routerConfig.snapshotRoute(this, agentId, scenario); }
  async resolveDecisionProvider(opts?: {
    scenario?: ScenarioKey;
    providerId?: string;
    modelId?: string;
  }): Promise<{ provider: DecisionProvider; providerId: string; model: string } | null> { return routingStream.resolveDecisionProvider(this, opts); }
  async resolveAdaptiveRouteSnapshot(agentId: string, promptText: string, opts?: { scenario?: ScenarioKey; signal?: AbortSignal; timeoutMs?: number }): Promise<TurnRouteSnapshot & { adaptiveTier?: AdaptiveTier }> { return routingStream.resolveAdaptiveRouteSnapshot(this, agentId, promptText, opts); }
  async resolveWorkerAdaptiveRouteSnapshot(agentId: string, promptText: string, opts?: { baseScenario?: ScenarioKey; signal?: AbortSignal; timeoutMs?: number }): Promise<TurnRouteSnapshot & { adaptiveTier?: AdaptiveTier }> { return routingStream.resolveWorkerAdaptiveRouteSnapshot(this, agentId, promptText, opts); }
  resolveCandidates(agentId: string, scenario?: ScenarioKey, snapshot?: TurnRouteSnapshot): ResolvedCandidate[] { return routingStream.resolveCandidates(this, agentId, scenario, snapshot); }
  buildOAuthHeaders(oauthProviderId?: string, accessToken?: string, chatgptAccountId?: string | null): Record<string, string> | undefined { return routingStream.buildOAuthHeaders(this, oauthProviderId, accessToken, chatgptAccountId); }
  async buildProviderForCandidate(cand: ResolvedCandidate, forceRefresh = false, reqCtx?: { agentId?: string; metadata?: Record<string, unknown> }): Promise<LlmProvider> { return routingStream.buildProviderForCandidate(this, cand, forceRefresh, reqCtx); }
  async *streamWithFallback(agentId: string, req: Omit<StreamRequest, 'model' | 'effort'> & { effort?: string }, scenario?: ScenarioKey, snapshot?: TurnRouteSnapshot): AsyncGenerator<{ event: StreamEvent; candidate: ResolvedCandidate }, void, void> { yield* routingStream.streamWithFallback(this, agentId, req, scenario, snapshot); }
  recordLog(entry: RoutingLogEntry): void { routingStream.recordLog(this, entry); }
  recordDecisionLog(entry: {
    agentId: string;
    userId?: string;
    scenario: string;
    providerId: string;
    model: string;
    ok: boolean;
    label?: string | null;
    latencyMs?: number;
    usage?: { input: number; output: number; cacheRead?: number; cacheWrite?: number };
    error?: string;
  }): void { routingStream.recordDecisionLog(this, entry); }
  getRoutingLog(): RoutingLogEntry[] { return routingStream.getRoutingLog(this); }
  async testProfile(input?:
      | string
      | {
          profileId?: string;
          providerId?: string;
          apiFormat?: 'openai' | 'openai-responses' | 'anthropic' | 'demo';
          baseUrl?: string;
          apiKey?: string;
          model?: string;
        }): Promise<
    ModelTestResult & {
      replyPreview: string;
      statusCode?: number;
      message: string;
    }
  > { return catalogAndTest.testProfile(this, input); }
  getSyncedCatalogV2(): Record<
    string,
    {
      models: SyncedModelEntry[];
      syncedAtMs: number;
      clientVersion?: string;
      source: 'live' | 'fallback';
      error?: string | null;
      counts: Record<ModelModality, number>;
    }
  > { return catalogAndTest.getSyncedCatalogV2(this); }
  addCustomCatalogModel(providerId: string, input: {
      model: string;
      modality?: ModelModality;
      displayName?: string;
      contextWindowTokens?: number;
      enableProfile?: boolean;
    }): { entry: SyncedModelEntry; profileCreated?: ModelProfile } { return catalogAndTest.addCustomCatalogModel(this, providerId, input); }
  async syncCatalog(input:
      | string
      | {
          providerId?: string;
          apiFormat?: 'openai' | 'openai-responses' | 'anthropic';
          baseUrl?: string;
          apiKey?: string;
          autoImportChatProfiles?: boolean;
        }): Promise<
    ModelCatalogSyncResult & {
      models?: SyncedModelEntry[];
      source?: 'live' | 'fallback';
      counts?: Record<ModelModality, number>;
      profilesUpdated?: boolean;
      clientVersion?: string;
    }
  > { return catalogAndTest.syncCatalog(this, input); }
  listCatalog() { return catalogAndTest.listCatalog(this); }
}
