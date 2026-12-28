import type { AdaptiveTier, ModelProvider, ScenarioKey } from '@rokbot/protocol';
import { resolveModelReference } from '../model-pricing.js';
import { buildCodexOAuthHeaders, modelSupportsNativeVision } from '../model-catalog.js';
import { OAuthTransientError } from '../oauth-providers.js';
import { isTransientNetworkError } from '../../util/fetch-retry.js';
import { computeSessionPromptCacheKey } from '../providers/canonical-json.js';
import { createCursorChatFetch } from '../providers/cursor-adapter.js';
import { DemoLlmProvider } from '../providers/demo.js';
import { createChatClassifierDecisionProvider, createDedicatedDecisionProvider, createProvider, detectDecisionProviderKind, type DecisionProvider } from '../providers/index.js';
import { isInputTokenLimitError, isQuotaExhaustedError } from '../providers/model-errors.js';
import { clampSupportedEffort } from '../providers/model-policy.js';
import { computeRetryBackoffMs, isRetryableRateLimitOrOverload, resolveMaxRetryAfterMs, resolveMaxTransientRetries, resolveRetryBudget } from '../engine/retry-policy.js';
import { ProviderError, type LlmProvider, type StreamEvent, type StreamRequest } from '../providers/types.js';
import type { ModelRouter } from '../router.js';
import { MAX_ROUTE_COOLDOWN_MS, resolveActiveProviderCredentials, type ResolvedCandidate, type TurnRouteSnapshot, type RoutingLogEntry, resolveEffectiveProfileEfforts, sleepAbortable, configuredContextLimits } from './helpers.js';

export async function resolveDecisionProvider(rt: ModelRouter, opts?: {
    scenario?: ScenarioKey;
    providerId?: string;
    modelId?: string;
  }): Promise<{ provider: DecisionProvider; providerId: string; model: string } | null> {
  if (rt.isDemoForced()) return null;
  const { config } = rt.db.getModelConfigRow();

  let provCfg: ModelProvider | undefined;
  let modelId = '';
  let supportedGenerationMethods: string[] | undefined;

  if (opts?.scenario) {
    const scRoute = config.scenarioRoutes?.[opts.scenario];
    if (!scRoute?.profileId) return null;
    const profile = config.profiles.find((p) => p.id === scRoute.profileId);
    if (!profile) return null;
    provCfg = config.providers.find((p) => p.id === profile.providerId);
    modelId = profile.model;
  } else if (opts?.modelId) {
    const rawModel = opts.modelId.trim();
    if (!rawModel) return null;

    // 1) Profile ID match
    const matchedProfile = config.profiles.find((p) => p.id === rawModel);
    if (matchedProfile) {
      provCfg = config.providers.find((p) => p.id === matchedProfile.providerId);
      modelId = matchedProfile.model;
    }

    // 2) Explicit providerId hint
    if (!provCfg && opts.providerId) {
      const hintProv = config.providers.find((p) => p.id === opts.providerId);
      if (hintProv) {
        provCfg = hintProv;
        modelId = rawModel;
      }
    }

    // 3) providerId/modelId syntax
    if (!provCfg) {
      const slashIdx = rawModel.indexOf('/');
      if (slashIdx > 0) {
        const maybeProvId = rawModel.slice(0, slashIdx);
        const maybeProv = config.providers.find((p) => p.id === maybeProvId);
        if (maybeProv) {
          provCfg = maybeProv;
          modelId = rawModel.slice(slashIdx + 1).trim();
        }
      }
    }

    // 4) Search synced catalog across enabled non-demo providers
    if (!provCfg) {
      const catalog = rt.getSyncedCatalogV2();
      const lowerRaw = rawModel.toLowerCase();
      for (const p of config.providers) {
        if (p.enabled === false || p.baseUrl === 'demo://local') continue;
        const entries = catalog[p.id]?.models ?? [];
        const hit = entries.find((e) => e.id.toLowerCase() === lowerRaw);
        if (hit) {
          provCfg = p;
          modelId = hit.id;
          break;
        }
      }
    }

    // 5) Vendor heuristic fallback
    if (!provCfg) {
      const enabledReal = config.providers.filter((p) => p.enabled !== false && p.baseUrl !== 'demo://local');
      if (/(?:^|\/)gemini-decision/i.test(rawModel)) {
        provCfg = enabledReal.find(
          (p) =>
            p.oauthProviderId === 'google-gemini' ||
            p.baseUrl.toLowerCase().includes('generativelanguage.googleapis.com'),
        );
      } else if (/(?:^|\/)(?:omni-moderation|text-moderation)/i.test(rawModel)) {
        provCfg = enabledReal.find(
          (p) => p.id.includes('openai') || p.baseUrl.toLowerCase().includes('api.openai.com'),
        );
      } else if (/(?:^|\/|-)rerank/i.test(rawModel)) {
        provCfg = enabledReal.find(
          (p) =>
            /cohere|jina|siliconflow/i.test(p.id) ||
            /api\.cohere\.com|api\.jina\.ai|api\.siliconflow\.cn/i.test(p.baseUrl) ||
            Boolean(p.extraEndpoints?.decision),
        );
      }
      if (!provCfg) {
        const defProf = config.defaultRoute
          ? config.profiles.find((p) => p.id === config.defaultRoute!.profileId)
          : undefined;
        provCfg =
          (defProf ? enabledReal.find((p) => p.id === defProf.providerId) : undefined) ?? enabledReal[0];
      }
      modelId = rawModel;
    }
  } else {
    return null;
  }

  if (!provCfg || !modelId || provCfg.enabled === false || provCfg.baseUrl === 'demo://local') {
    return null;
  }

  const activeCred = resolveActiveProviderCredentials(provCfg);
  let baseUrl = activeCred.baseUrl;
  let apiKey = activeCred.apiKey;
  let authMode: 'api-key' | 'oauth' = 'api-key';
  let headers: Record<string, string> | undefined = activeCred.headers ? { ...activeCred.headers } : undefined;

  if (provCfg.authType === 'oauth' && provCfg.oauthAccountId && rt.oauthManager) {
    const meta = await rt.oauthManager
      .resolveAccessTokenWithMeta(provCfg.oauthAccountId)
      .catch(() => null);
    if (!meta?.token) return null;
    apiKey = meta.token;
    authMode = 'oauth';
    const oauthHeaders = rt.buildOAuthHeaders(provCfg.oauthProviderId, meta.token, meta.chatgptAccountId);
    if (oauthHeaders || provCfg.headers) {
      headers = { ...(oauthHeaders ?? {}), ...(provCfg.headers ?? {}) };
    }
  } else if (!apiKey) {
    let isLocalUrl = false;
    try {
      const host = new URL(baseUrl).hostname.toLowerCase();
      isLocalUrl = host === '127.0.0.1' || host === 'localhost' || host === '::1';
    } catch {
      isLocalUrl = false;
    }
    if (!isLocalUrl) return null;
  }

  const endpointUrl = provCfg.extraEndpoints?.decision?.trim() || undefined;
  const kind = detectDecisionProviderKind(
    {
      apiFormat: activeCred.apiFormat,
      baseUrl,
      oauthProviderId: provCfg.oauthProviderId,
      extraEndpoints: provCfg.extraEndpoints,
    },
    modelId,
    { supportedGenerationMethods },
  );
  if (kind !== 'chat-classifier') {
    return {
      providerId: provCfg.id,
      model: modelId,
      provider: createDedicatedDecisionProvider(
        kind,
        {
          id: provCfg.id,
          model: modelId,
          baseUrl,
          apiKey,
          authMode,
          ...(headers ? { headers } : {}),
          ...(endpointUrl ? { endpointUrl } : {}),
        },
        rt.opts.fetchImpl,
      ),
    };
  }
  const llmProvider = createProvider(
    {
      id: provCfg.id,
      name: provCfg.name,
      apiFormat: activeCred.apiFormat,
      baseUrl,
      apiKey,
      authMode,
      ...(provCfg.oauthProviderId ? { oauthProviderId: provCfg.oauthProviderId } : {}),
      ...(headers ? { headers } : {}),
    },
    rt.opts.fetchImpl,
  );
  return {
    providerId: provCfg.id,
    model: modelId,
    provider: createChatClassifierDecisionProvider({ id: provCfg.id, model: modelId, provider: llmProvider }),
  };
}

export async function resolveAdaptiveRouteSnapshot(rt: ModelRouter, agentId: string, promptText: string, opts?: { scenario?: ScenarioKey; signal?: AbortSignal; timeoutMs?: number }): Promise<TurnRouteSnapshot & { adaptiveTier?: AdaptiveTier }> {
  const base = rt.snapshotRoute(agentId, opts?.scenario);
  if (opts?.scenario || rt.isDemoForced() || !promptText.trim()) {
    return base;
  }
  const { config } = rt.db.getModelConfigRow();
  const ar = config.adaptiveRouting;
  if (!ar?.enabled || !ar.classifierModel?.trim() || !ar.tiers) {
    return base;
  }
  const hasValidTier = (['simple', 'medium', 'complex'] as const).some((tier) => {
    const pid = ar.tiers?.[tier]?.profileId;
    return Boolean(pid && config.profiles.some((p) => p.id === pid));
  });
  if (!hasValidTier) return base;

  let gate: { provider: DecisionProvider; providerId: string; model: string } | null = null;
  try {
    gate = await rt.resolveDecisionProvider({
      providerId: ar.classifierProviderId,
      modelId: ar.classifierModel,
    });
    if (!gate) return base;
    const res = await gate.provider.decide({
      instruction:
        'Classify the user task difficulty into exactly one label: simple (quick Q&A, greetings, trivial edits), medium (standard coding/writing/analysis), or complex (multi-step debugging, architecture, deep reasoning). Reply with only the label.',
      input: promptText.slice(0, 4000),
      candidates: ['simple', 'medium', 'complex'],
      timeoutMs: opts?.timeoutMs ?? 2500,
      signal: opts?.signal,
    });
    const label = res.label;
    rt.recordDecisionLog({
      agentId,
      scenario: 'adaptiveRouting',
      providerId: gate.providerId,
      model: gate.model,
      ok: Boolean(label),
      label,
      latencyMs: res.latencyMs,
      ...(res.usage ? { usage: res.usage } : {}),
    });
    if (label === 'simple' || label === 'medium' || label === 'complex') {
      const tierCfg = ar.tiers[label];
      if (tierCfg?.profileId && config.profiles.some((p) => p.id === tierCfg.profileId)) {
        const orderedItems = [
          { profileId: tierCfg.profileId, effort: tierCfg.effort || 'default' },
          ...base.orderedItems.filter((item) => item.profileId !== tierCfg.profileId),
        ];
        return { ...base, orderedItems, adaptiveTier: label };
      }
    }
  } catch (err) {
    if (gate) {
      rt.recordDecisionLog({
        agentId,
        scenario: 'adaptiveRouting',
        providerId: gate.providerId,
        model: gate.model,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    // Fail-safe: adaptive classification errors/timeouts always fall back to base route.
  }
  return base;
}

export async function resolveWorkerAdaptiveRouteSnapshot(rt: ModelRouter, agentId: string, promptText: string, opts?: { baseScenario?: ScenarioKey; signal?: AbortSignal; timeoutMs?: number }): Promise<TurnRouteSnapshot & { adaptiveTier?: AdaptiveTier }> {
  const base = rt.snapshotRoute(agentId, opts?.baseScenario);
  if (rt.isDemoForced() || !promptText.trim()) {
    return base;
  }
  const { config } = rt.db.getModelConfigRow();
  if (opts?.baseScenario === 'computerUse' && config.scenarioRoutes?.computerUse?.profileId) {
    return base;
  }
  const ar = config.adaptiveRouting;
  if (!ar?.enabled || !ar.classifierModel?.trim() || !ar.tiers) {
    return base;
  }
  const hasValidTier = (['simple', 'medium', 'complex'] as const).some((tier) => {
    const pid = ar.tiers?.[tier]?.profileId;
    return Boolean(pid && config.profiles.some((p) => p.id === pid));
  });
  if (!hasValidTier) return base;

  let gate: { provider: DecisionProvider; providerId: string; model: string } | null = null;
  try {
    gate = await rt.resolveDecisionProvider({
      providerId: ar.classifierProviderId,
      modelId: ar.classifierModel,
    });
    if (!gate) return base;
    const res = await gate.provider.decide({
      instruction:
        'Classify the delegated worker task difficulty into exactly one label: simple (quick lookup, single read, trivial edit), medium (standard coding/research/writing/analysis), or complex (multi-step debugging, architecture, deep reasoning). Reply with only the label.',
      input: promptText.slice(0, 4000),
      candidates: ['simple', 'medium', 'complex'],
      timeoutMs: opts?.timeoutMs ?? 600,
      signal: opts?.signal,
    });
    const label = res.label;
    rt.recordDecisionLog({
      agentId,
      scenario: 'workerAdaptiveRouting',
      providerId: gate.providerId,
      model: gate.model,
      ok: Boolean(label),
      label,
      latencyMs: res.latencyMs,
      ...(res.usage ? { usage: res.usage } : {}),
    });
    if (label === 'simple' || label === 'medium' || label === 'complex') {
      const tierCfg = ar.tiers[label];
      if (tierCfg?.profileId && config.profiles.some((p) => p.id === tierCfg.profileId)) {
        const orderedItems = [
          { profileId: tierCfg.profileId, effort: tierCfg.effort || 'default' },
          ...base.orderedItems.filter((item) => item.profileId !== tierCfg.profileId),
        ];
        return { ...base, orderedItems, adaptiveTier: label };
      }
    }
  } catch (err) {
    if (gate) {
      rt.recordDecisionLog({
        agentId,
        scenario: 'workerAdaptiveRouting',
        providerId: gate.providerId,
        model: gate.model,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    // Fail-safe: worker adaptive classification errors/timeouts always fall back to base route.
  }
  return base;
}

export function resolveCandidates(rt: ModelRouter, agentId: string, scenario?: ScenarioKey, snapshot?: TurnRouteSnapshot): ResolvedCandidate[] {
  const { config } = rt.db.getModelConfigRow();
  const ordered = snapshot ? snapshot.orderedItems : rt.snapshotRoute(agentId, scenario).orderedItems;

  if (ordered.length === 0) {
    return [
      {
        providerId: 'prov-demo',
        profileId: 'prof-demo',
        model: 'rokbot-demo-1',
        effort: 'default',
        contextWindowTokens: 128_000,
        summaryThresholdTokens: 96_000,
        supportsVision: false,
        provider: rt.demoProvider,
      },
    ];
  }

  const now = Date.now();
  const syncedCatalogs = rt.getSyncedCatalogV2();
  const healthy: ResolvedCandidate[] = [];
  const cooled: ResolvedCandidate[] = [];
  const disabledCands: ResolvedCandidate[] = [];
  const seenProfileIds = new Set<string>();
  const queue = [...ordered];
  for (let qi = 0; qi < queue.length; qi++) {
    const item = queue[qi]!;
    if (seenProfileIds.has(item.profileId)) continue;
    seenProfileIds.add(item.profileId);
    const profile = config.profiles.find((p) => p.id === item.profileId);
    if (!profile) continue;
    const provCfg = config.providers.find((p) => p.id === profile.providerId);
    if (!provCfg) continue;

    if (provCfg.fallbackProfileId && !seenProfileIds.has(provCfg.fallbackProfileId)) {
      queue.push({ profileId: provCfg.fallbackProfileId, effort: 'default' });
    }

    const activeCred = resolveActiveProviderCredentials(provCfg);
    const useDemo =
      rt.isDemoForced() ||
      provCfg.baseUrl === 'demo://local' ||
      (!activeCred.apiKey && provCfg.authType !== 'oauth' && provCfg.id === 'prov-demo');

    const provider = useDemo
      ? new DemoLlmProvider(provCfg.id)
      : createProvider(
          {
            id: provCfg.id,
            name: provCfg.name,
            apiFormat: activeCred.apiFormat,
            baseUrl: activeCred.baseUrl,
            apiKey: activeCred.apiKey,
            authMode: provCfg.authType === 'oauth' ? 'oauth' : 'api-key',
            ...(provCfg.oauthProviderId ? { oauthProviderId: provCfg.oauthProviderId } : {}),
            ...(activeCred.headers ? { headers: activeCred.headers } : {}),
          },
          rt.opts.fetchImpl,
        );

    const configuredLimits = configuredContextLimits(profile);
    const baseCtx =
      provCfg.modelContextWindows?.[profile.model] ??
      configuredLimits.contextWindowTokens ??
      provCfg.defaultContextWindowTokens ??
      128_000;
    const baseSummary =
      provCfg.modelSummaryThresholds?.[profile.model] ??
      configuredLimits.summaryThresholdTokens ??
      provCfg.defaultSummaryThresholdTokens ??
      Math.round(baseCtx * 0.75);
    const observed = rt.getObservedContextCeiling(activeCred.apiFormat, activeCred.baseUrl, profile.model, now);
    const effectiveCtx = observed ? Math.min(baseCtx, observed.contextWindowTokens) : baseCtx;
    const effectiveSummary = observed
      ? Math.min(baseSummary, observed.summaryThresholdTokens, Math.max(1, effectiveCtx - 1))
      : baseSummary;
    const syncedList = syncedCatalogs[provCfg.id]?.models;
    const effectiveEfforts = resolveEffectiveProfileEfforts(profile, syncedList);
    const clampedEffort = clampSupportedEffort(item.effort, effectiveEfforts) ?? item.effort;
    const modelLower = profile.model.toLowerCase();
    const syncedHit = Array.isArray(syncedList)
      ? syncedList.find((m) => m && typeof m.id === 'string' && m.id.toLowerCase() === modelLower)
      : undefined;
    const refInputModalities =
      syncedHit && Array.isArray(syncedHit.inputModalities) && syncedHit.inputModalities.length > 0
        ? syncedHit.inputModalities
        : resolveModelReference(profile.model, {
            dataDir: rt.db.dataDir,
            providerId: provCfg.id,
            provider: provCfg,
            syncedCatalogs,
          }).inputModalities;
    const supportsVision =
      useDemo || provCfg.baseUrl === 'demo://local'
        ? false
        : modelSupportsNativeVision(profile.model, { inputModalities: refInputModalities });

    const cand: ResolvedCandidate = {
      providerId: provCfg.id,
      profileId: profile.id,
      model: profile.model,
      effort: clampedEffort,
      ...(effectiveEfforts.length > 0 ? { efforts: effectiveEfforts } : {}),
      contextWindowTokens: effectiveCtx,
      summaryThresholdTokens: effectiveSummary,
      supportsVision,
      ...(refInputModalities && refInputModalities.length > 0 ? { inputModalities: refInputModalities } : {}),
      provider,
      providerConfig: provCfg,
    };
    if (provCfg.enabled === false) {
      disabledCands.push(cand);
      continue;
    }
    const provCoolUntil = rt.providerCooldownUntil.get(provCfg.id) ?? 0;
    const routeCoolUntil = rt.routeCooldownUntil.get(profile.id) ?? 0;
    if (Math.max(provCoolUntil, routeCoolUntil) > now) {
      cooled.push(cand);
    } else {
      healthy.push(cand);
    }
  }

  const out = healthy.length > 0 ? [...healthy, ...cooled] : cooled.length > 0 ? cooled : disabledCands;
  const pinKey = `${agentId}:${scenario ?? 'chat'}`;
  const pinned = rt.pinnedCandidate.get(pinKey);
  const primaryProfileId = ordered[0]?.profileId ?? '';
  if (pinned && pinned.expiresAtMs > now && pinned.primaryProfileId === primaryProfileId) {
    const idx = out.findIndex((c) => c.profileId === pinned.profileId);
    if (
      idx > 0 &&
      Math.max(
        rt.providerCooldownUntil.get(out[idx]!.providerId) ?? 0,
        rt.routeCooldownUntil.get(out[idx]!.profileId) ?? 0,
      ) <= now
    ) {
      const [chosen] = out.splice(idx, 1);
      if (chosen) out.unshift(chosen);
    }
  }

  if (out.length === 0) {
    out.push({
      providerId: 'prov-demo',
      profileId: 'prof-demo',
      model: 'rokbot-demo-1',
      effort: 'default',
      contextWindowTokens: 128_000,
      summaryThresholdTokens: 96_000,
      supportsVision: false,
      provider: rt.demoProvider,
    });
  }
  return out;
}

export function buildOAuthHeaders(rt: ModelRouter, oauthProviderId?: string, accessToken?: string, chatgptAccountId?: string | null): Record<string, string> | undefined {
  if (oauthProviderId === 'github-copilot') {
    return {
      'Editor-Version': 'vscode/1.99.3',
      'Editor-Plugin-Version': 'copilot-chat/0.26.7',
      'User-Agent': 'GitHubCopilotChat/0.26.7',
      'Copilot-Integration-Id': 'vscode-chat',
      'Openai-Intent': 'conversation-panel',
      'X-GitHub-Api-Version': '2025-04-01',
    };
  }
  if (oauthProviderId === 'openai-codex' && accessToken) {
    return buildCodexOAuthHeaders(accessToken, chatgptAccountId);
  }
  if (oauthProviderId === 'anthropic-claude') {
    return {
      'anthropic-beta': 'oauth-2025-04-20',
    };
  }
  if (oauthProviderId === 'qwen-portal') {
    const ua = `QwenCode/0.10.3 (${process.platform}; ${process.arch})`;
    return {
      'X-DashScope-AuthType': 'qwen-oauth',
      'X-DashScope-CacheControl': 'enable',
      'X-DashScope-UserAgent': ua,
      'User-Agent': ua,
    };
  }
  return undefined;
}

export async function buildProviderForCandidate(rt: ModelRouter, cand: ResolvedCandidate, forceRefresh = false, reqCtx?: { agentId?: string; metadata?: Record<string, unknown> }): Promise<LlmProvider> {
  const provCfg = cand.providerConfig;
  if (
    !rt.isDemoForced() &&
    provCfg &&
    provCfg.baseUrl !== 'demo://local' &&
    provCfg.authType === 'oauth' &&
    provCfg.oauthAccountId &&
    rt.oauthManager
  ) {
    const meta = await rt.oauthManager.resolveAccessTokenWithMeta(provCfg.oauthAccountId, { forceRefresh }).catch((err) => {
      if (err instanceof ProviderError) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      if (err instanceof OAuthTransientError || isTransientNetworkError(err)) {
        throw new ProviderError(`OAuth token refresh network error: ${msg}`, null, true, provCfg.id);
      }
      throw new ProviderError(msg, 401, false, provCfg.id);
    });
    const oauthHeaders = rt.buildOAuthHeaders(provCfg.oauthProviderId, meta.token, meta.chatgptAccountId);
    if (
      provCfg.oauthProviderId?.startsWith('magpie:') &&
      rt.magpiePlugins &&
      provCfg.oauthAccountId
    ) {
      const mpId = provCfg.oauthProviderId.slice('magpie:'.length);
      const sessionMeta = {
        ...(reqCtx?.metadata ?? {}),
        ...(reqCtx?.agentId ? { agentId: reqCtx.agentId } : {}),
      };
      const sessionId =
        typeof sessionMeta.agentId === 'string' && sessionMeta.agentId.trim().length > 0
          ? computeSessionPromptCacheKey(cand.model, undefined, undefined, sessionMeta)
          : undefined;
      const runtime = await rt.magpiePlugins.createRuntimeFetch(mpId, provCfg.oauthAccountId, {
        ...(sessionId ? { sessionId } : {}),
        modelId: cand.model,
        ...(reqCtx?.agentId ? { agentId: reqCtx.agentId } : {}),
      });
      return createProvider(
        {
          id: provCfg.id,
          name: provCfg.name,
          apiFormat: provCfg.apiFormat,
          baseUrl: runtime.baseUrl || provCfg.baseUrl,
          apiKey: runtime.apiKey || meta.token,
          authMode: 'oauth',
          oauthProviderId: provCfg.oauthProviderId,
          headers: { ...(oauthHeaders ?? {}), ...(provCfg.headers ?? {}), ...runtime.headers },
        },
        runtime.fetchImpl ?? rt.opts.fetchImpl,
      );
    }
    const isCursor =
      provCfg.oauthProviderId === 'cursor' || provCfg.baseUrl.toLowerCase().includes('api2.cursor.sh');
    const fetchFn = isCursor
      ? await createCursorChatFetch(meta.token, { customFetchImpl: rt.opts.fetchImpl })
      : rt.opts.fetchImpl;
    return createProvider(
      {
        id: provCfg.id,
        name: provCfg.name,
        apiFormat: provCfg.apiFormat,
        baseUrl: provCfg.baseUrl,
        apiKey: meta.token,
        authMode: 'oauth',
        ...(provCfg.oauthProviderId ? { oauthProviderId: provCfg.oauthProviderId } : {}),
        ...((oauthHeaders || provCfg.headers) ? { headers: { ...(oauthHeaders ?? {}), ...(provCfg.headers ?? {}) } } : {}),
      },
      fetchFn,
    );
  }
  return cand.provider;
}

export async function* streamWithFallback(rt: ModelRouter, agentId: string, req: Omit<StreamRequest, 'model' | 'effort'> & { effort?: string }, scenario?: ScenarioKey, snapshot?: TurnRouteSnapshot): AsyncGenerator<{ event: StreamEvent; candidate: ResolvedCandidate }, void, void> {
  let candidates = rt.resolveCandidates(agentId, scenario, snapshot);
  const ownerAgent = rt.db.getAgentRecord(agentId);
  const ownerUserId = ownerAgent?.ownerUserId;
  const ownerUser = ownerUserId ? rt.db.getUserById(ownerUserId) : null;
  const isAdmin = ownerUser?.role === 'admin';
  let acquiredUserSlot = false;
  let acquiredProviderId: string | null = null;

  if (ownerUserId) {
    const quota = rt.db.getUserQuota(ownerUserId);
    if (!quota.enabled && !isAdmin) {
      throw new ProviderError('Account model quota is disabled by administrator', 429, false);
    }
    if (!isAdmin) {
      if (quota.allowedProfileIds && quota.allowedProfileIds.length > 0) {
        candidates = candidates.filter((c) => quota.allowedProfileIds!.includes(c.profileId));
      }
      if (quota.allowedProviderIds && quota.allowedProviderIds.length > 0) {
        candidates = candidates.filter((c) => quota.allowedProviderIds!.includes(c.providerId));
      }
      if (candidates.length === 0) {
        throw new ProviderError('No permitted model profile available for this account quota', 403, false);
      }
    }
    const nowMs = Date.now();
    if (quota.dailySpendLimitUsd !== null || quota.dailyTokenLimit !== null) {
      const daily = rt.db.getUserSpendAndTokens(ownerUserId, nowMs - 86_400_000);
      if (quota.dailySpendLimitUsd !== null && daily.spendUsd >= quota.dailySpendLimitUsd) {
        throw new ProviderError(`Daily spend limit reached ($${quota.dailySpendLimitUsd.toFixed(2)})`, 429, false);
      }
      if (quota.dailyTokenLimit !== null && daily.totalTokens >= quota.dailyTokenLimit) {
        throw new ProviderError(`Daily token limit reached (${quota.dailyTokenLimit})`, 429, false);
      }
    }
    if (quota.monthlySpendLimitUsd !== null) {
      const monthly = rt.db.getUserSpendAndTokens(ownerUserId, nowMs - 30 * 86_400_000);
      if (monthly.spendUsd >= quota.monthlySpendLimitUsd) {
        throw new ProviderError(`Monthly spend limit reached ($${quota.monthlySpendLimitUsd.toFixed(2)})`, 429, false);
      }
    }
    if (quota.concurrencyLimit !== null && quota.concurrencyLimit > 0) {
      const cur = rt.activeUserRequests.get(ownerUserId) ?? 0;
      if (cur >= quota.concurrencyLimit) {
        throw new ProviderError(`Account concurrency limit reached (${quota.concurrencyLimit})`, 429, true);
      }
      rt.activeUserRequests.set(ownerUserId, cur + 1);
      acquiredUserSlot = true;
    }
  }

  const pinKey = `${agentId}:${scenario ?? 'chat'}`;
  let lastError: unknown;

  try {
    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i]!;
      const activeKeyObj = cand.providerConfig?.apiKeys?.find((k) => k.active) ?? cand.providerConfig?.apiKeys?.[0];
      if (activeKeyObj?.spendLimitUsd && activeKeyObj.spendLimitUsd > 0) {
        const provSpend = rt.db.getProviderSpendUsd(cand.providerId, Date.now() - 30 * 86_400_000);
        if (provSpend >= activeKeyObj.spendLimitUsd) {
          lastError = new ProviderError(`Provider key spend limit reached ($${activeKeyObj.spendLimitUsd.toFixed(2)})`, 429, false, cand.providerId);
          continue;
        }
      }
      if (activeKeyObj?.concurrencyLimit && activeKeyObj.concurrencyLimit > 0) {
        const curProv = rt.activeProviderRequests.get(cand.providerId) ?? 0;
        if (curProv >= activeKeyObj.concurrencyLimit) {
          lastError = new ProviderError(`Provider key concurrency limit reached (${activeKeyObj.concurrencyLimit})`, 429, true, cand.providerId);
          continue;
        }
        rt.activeProviderRequests.set(cand.providerId, curProv + 1);
        acquiredProviderId = cand.providerId;
      }
      let emittedVisibleOutput = false;
      let strippedParams = false;
      let retriedOAuth = false;
      let transientRetries = 0;
      const retryDelays = rt.opts.transientRetryDelaysMs ?? [350, 1000];
      let activeProvider: LlmProvider | null = null;
      const activeCred = cand.providerConfig ? resolveActiveProviderCredentials(cand.providerConfig) : undefined;
      const adaptation = activeCred
        ? rt.getAdaptationState(activeCred.apiFormat, activeCred.baseUrl, cand.model)
        : undefined;
      attemptLoop: while (true) {
      try {
        if (!activeProvider) {
          activeProvider = await rt.buildProviderForCandidate(cand, false, {
            agentId,
            metadata: req.metadata,
          });
        }
        const effectiveMaxOutput =
          req.maxOutputTokens ??
          cand.providerConfig?.modelMaxOutputTokens?.[cand.model] ??
          cand.providerConfig?.defaultMaxOutputTokens;
        const effectiveIdleTimeout = req.idleTimeoutMs ?? cand.providerConfig?.timeoutMs;
        const maxImagesLimit =
          cand.providerConfig?.modelMaxImagesPerRequest?.[cand.model] ??
          cand.providerConfig?.defaultMaxImagesPerRequest;
        const effectiveMessages = (() => {
          if (!maxImagesLimit || maxImagesLimit <= 0) return req.messages;
          let remaining = maxImagesLimit;
          const out = req.messages.slice();
          for (let mi = out.length - 1; mi >= 0; mi--) {
            const m = out[mi]!;
            if (m.role !== 'user' || !m.images || m.images.length === 0) continue;
            if (remaining <= 0) {
              const droppedNote = '[Earlier image omitted due to request image limit]';
              out[mi] = {
                ...m,
                images: undefined,
                content: m.content ? `${m.content}\n${droppedNote}` : droppedNote,
              };
            } else if (m.images.length > remaining) {
              out[mi] = { ...m, images: m.images.slice(-remaining) };
              remaining = 0;
            } else {
              remaining -= m.images.length;
            }
          }
          return out;
        })();
        // Buffer hidden pre-visible events (reasoning, signature, usage) until first text/tool-call/done
        // so retries/fallbacks never leak duplicate reasoning or double-counted usage downstream.
        const bufferedEvents: StreamEvent[] = [];
        const targetEffort = strippedParams ? 'default' : (req.effort ?? cand.effort);
        for await (const event of activeProvider.stream({
          ...req,
          messages: effectiveMessages,
          model: cand.model,
          effort: targetEffort,
          ...(strippedParams ? { temperature: undefined } : {}),
          ...(cand.efforts ? { efforts: cand.efforts } : {}),
          ...(adaptation ? { providerAdaptation: adaptation } : {}),
          ...(effectiveMaxOutput ? { maxOutputTokens: effectiveMaxOutput } : {}),
          ...(effectiveIdleTimeout ? { idleTimeoutMs: effectiveIdleTimeout } : {}),
          promptCache: req.promptCache ?? true,
          statelessReasoning: req.statelessReasoning ?? true,
        })) {
          if (!emittedVisibleOutput) {
            if (event.type === 'text' || event.type === 'tool-call') {
              emittedVisibleOutput = true;
              for (const prevEv of bufferedEvents) {
                yield { event: prevEv, candidate: cand };
              }
              bufferedEvents.length = 0;
              yield { event, candidate: cand };
            } else if (event.type === 'done') {
              for (const prevEv of bufferedEvents) {
                yield { event: prevEv, candidate: cand };
              }
              bufferedEvents.length = 0;
              yield { event, candidate: cand };
            } else if (event.type === 'discard-prefix-as-reasoning') {
              // No visible text has been forwarded yet during pre-visible buffering.
            } else {
              bufferedEvents.push(event);
            }
          } else {
            yield { event, candidate: cand };
          }
        }
        if (bufferedEvents.length > 0) {
          for (const prevEv of bufferedEvents) {
            yield { event: prevEv, candidate: cand };
          }
          bufferedEvents.length = 0;
        }
        rt.providerCooldownUntil.delete(cand.providerId);
        rt.routeCooldownUntil.delete(cand.profileId);
        rt.pinnedCandidate.set(pinKey, {
          profileId: cand.profileId,
          primaryProfileId: candidates[0]?.profileId ?? cand.profileId,
          expiresAtMs: Date.now() + 5 * 60_000,
        });
        rt.recordLog({
          atMs: Date.now(),
          agentId,
          scenario,
          profileId: cand.profileId,
          providerId: cand.providerId,
          model: cand.model,
          attempt: i + 1,
          ok: true,
        });
        return;
      } catch (err) {
        lastError = err;
        const errMsg = err instanceof Error ? err.message : String(err);
        const status = err instanceof ProviderError ? err.status : null;
        const code = err instanceof ProviderError ? err.code : undefined;
        const retryAfter = err instanceof ProviderError ? err.retryAfterMs : undefined;

        // Learn observed provider context ceilings from overflow errors.
        if (
          isInputTokenLimitError({ status, code, message: errMsg })
        ) {
          rt.recordObservedContextCeiling(cand, errMsg, req.maxOutputTokens);
        }

        // OAuth 401 forced refresh + retry once before visible output starts
        if (
          activeProvider !== null &&
          !emittedVisibleOutput &&
          !retriedOAuth &&
          status === 401 &&
          !rt.isDemoForced() &&
          cand.providerConfig?.authType === 'oauth' &&
          cand.providerConfig?.oauthAccountId &&
          rt.oauthManager
        ) {
          retriedOAuth = true;
          try {
            activeProvider = await rt.buildProviderForCandidate(cand, true, {
              agentId,
              metadata: req.metadata,
            });
            continue attemptLoop;
          } catch (refreshErr) {
            lastError = refreshErr;
          }
        }
        // Adaptive unsupported-param drop (only when the error explicitly names effort/temperature, never unrelated params)
        if (
          !emittedVisibleOutput &&
          !strippedParams &&
          status === 400 &&
          /(?:unsupported|unknown|invalid)[^\n]*(?:reasoning_effort|reasoning\.effort|\beffort\b|\btemperature\b)/i.test(errMsg) &&
          !/reasoning\.summary/i.test(errMsg)
        ) {
          strippedParams = true;
          continue attemptLoop;
        }

        // Transient TLS / socket disconnect / stream reset or last-resort 429/5xx auto-retry before surfacing error
        if (!emittedVisibleOutput && !req.signal?.aborted) {
          const isQuotaErrLocal = isQuotaExhaustedError({ status, code, message: errMsg });
          const isTransientNetwork = err instanceof ProviderError && err.retryable && status === null;
          const isTransientLastResort =
            err instanceof ProviderError &&
            isRetryableRateLimitOrOverload({
              status,
              code,
              retryable: err.retryable,
              isQuotaErr: isQuotaErrLocal,
            }) &&
            i + 1 >= candidates.length;
          const budget = resolveRetryBudget(scenario, req.retryBudget);
          const maxTransientRetries = isTransientNetwork
            ? retryDelays.length
            : isTransientLastResort
              ? resolveMaxTransientRetries(budget)
              : 0;
          if (transientRetries < maxTransientRetries) {
            const delayMs = isTransientLastResort
              ? computeRetryBackoffMs({
                  attempt: transientRetries,
                  retryAfterMs: retryAfter,
                  maxRetryAfterMs: resolveMaxRetryAfterMs(budget),
                  budget,
                })
              : (retryDelays[transientRetries] ?? 500);
            transientRetries += 1;
            await sleepAbortable(delayMs, req.signal);
            if (!req.signal?.aborted) {
              continue attemptLoop;
            }
          }
        }

        const isQuotaErr = isQuotaExhaustedError({ status, code, message: errMsg });
        const now = Date.now();
        if (isQuotaErr) {
          rt.providerCooldownUntil.set(cand.providerId, now + MAX_ROUTE_COOLDOWN_MS);
          // Skip subsequent candidates sharing the exact same exhausted API key.
          const exhaustedKey = cand.providerConfig?.apiKey;
          if (exhaustedKey) {
            const before = candidates.slice(0, i + 1);
            const later = candidates.slice(i + 1).filter((item) => item.providerConfig?.apiKey !== exhaustedKey);
            candidates = [...before, ...later];
          }
        } else if (
          status === 429 ||
          status === 503 ||
          status === 529 ||
          code === 'overloaded_error'
        ) {
          const waitMs =
            retryAfter !== undefined && Number.isFinite(retryAfter) && retryAfter > 0
              ? Math.min(retryAfter, MAX_ROUTE_COOLDOWN_MS)
              : 15_000;
          rt.routeCooldownUntil.set(cand.profileId, now + waitMs);
          rt.providerCooldownUntil.set(cand.providerId, now + waitMs);
        } else if (status !== null && status >= 500) {
          rt.routeCooldownUntil.set(cand.profileId, now + 15_000);
        } else if (status === 401 || status === 402 || status === 403) {
          rt.providerCooldownUntil.set(cand.providerId, now + 60_000);
        }

        rt.recordLog({
          atMs: now,
          agentId,
          scenario,
          profileId: cand.profileId,
          providerId: cand.providerId,
          model: cand.model,
          attempt: i + 1,
          ok: false,
          error: errMsg,
        });
        const retryable = err instanceof ProviderError ? err.retryable : false;
        const canFallback =
          retryable ||
          isQuotaErr ||
          status === 401 ||
          status === 402 ||
          status === 403 ||
          status === 404;
        if (!emittedVisibleOutput && canFallback && i + 1 < candidates.length && !req.signal?.aborted) {
          const backoffMs = Math.min(150, 30 * 2 ** i);
          await sleepAbortable(backoffMs, req.signal);
          if (!req.signal?.aborted) {
            break attemptLoop;
          }
        }
        throw lastError;
      }
    }
    if (acquiredProviderId) {
      const nextProv = (rt.activeProviderRequests.get(acquiredProviderId) ?? 1) - 1;
      if (nextProv <= 0) rt.activeProviderRequests.delete(acquiredProviderId);
      else rt.activeProviderRequests.set(acquiredProviderId, nextProv);
      acquiredProviderId = null;
    }
  }

  if (lastError) throw lastError;
  } finally {
    if (acquiredProviderId) {
      const nextProv = (rt.activeProviderRequests.get(acquiredProviderId) ?? 1) - 1;
      if (nextProv <= 0) rt.activeProviderRequests.delete(acquiredProviderId);
      else rt.activeProviderRequests.set(acquiredProviderId, nextProv);
    }
    if (acquiredUserSlot && ownerUserId) {
      const nextUser = (rt.activeUserRequests.get(ownerUserId) ?? 1) - 1;
      if (nextUser <= 0) rt.activeUserRequests.delete(ownerUserId);
      else rt.activeUserRequests.set(ownerUserId, nextUser);
    }
  }
}

export function recordLog(rt: ModelRouter, entry: RoutingLogEntry): void {
  rt.routingLog.push(entry);
  if (rt.routingLog.length > 200) rt.routingLog.shift();
}

export function recordDecisionLog(rt: ModelRouter, entry: {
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
  }): void {
  rt.recordLog({
    atMs: Date.now(),
    agentId: entry.agentId,
    scenario: entry.scenario,
    profileId: `${entry.providerId}/${entry.model}`,
    providerId: entry.providerId,
    model: entry.model,
    attempt: 1,
    ok: entry.ok,
    ...(entry.label !== undefined ? { label: entry.label } : {}),
    ...(entry.latencyMs !== undefined ? { latencyMs: entry.latencyMs } : {}),
    ...(entry.error ? { error: entry.error } : {}),
  });
  if (rt.db.db.open) {
    try {
      const resolvedUserId =
        entry.userId ??
        rt.db.getAgentRecord(entry.agentId)?.ownerUserId ??
        rt.db.getFirstAdminUser()?.id;
      if (resolvedUserId) {
        rt.db.recordUsage({
          userId: resolvedUserId,
          agentId: entry.agentId,
          providerId: entry.providerId,
          profileId: `${entry.providerId}/${entry.model}`,
          model: entry.model,
          kind: 'decision',
          status: entry.ok ? 'ok' : 'error',
          input: entry.usage?.input ?? 0,
          output: entry.usage?.output ?? 0,
          cacheRead: entry.usage?.cacheRead ?? 0,
          cacheWrite: entry.usage?.cacheWrite ?? 0,
          ...(entry.latencyMs !== undefined ? { latencyMs: Math.max(1, Math.round(entry.latencyMs)) } : {}),
        });
      }
    } catch {
      // Best-effort usage ledger recording: never fail decision routing on DB edge cases.
    }
  }
}

export function getRoutingLog(rt: ModelRouter): RoutingLogEntry[] {
  return [...rt.routingLog];
}
