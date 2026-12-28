import type { EffortLevel, ModelCatalogSyncResult, ModelModality, ModelProfile, ModelTestResult, SyncedModelEntry } from '@rokbot/protocol';
import { resolveModelPricing, resolveModelReference } from '../model-pricing.js';
import { HttpError } from '../../util/http.js';
import { buildCodexOAuthHeaders, classifyModelModality, CODEX_CLIENT_VERSION, countModelsByModality, extractModelFamily, inferModelContextWindow, inferModelDisplayName, isOpenRouterBaseUrl, mergeBuiltinMediaModels, parseCodexModelsPayload, parseOpenRouterModelsPayload } from '../model-catalog.js';
import { mergeProviderHeaders, resolveCommonProviderDefaultHeaders } from '../provider-catalog.js';
import { createCursorChatFetch, fetchCursorModels } from '../providers/cursor-adapter.js';
import { DemoLlmProvider } from '../providers/demo.js';
import { createChatClassifierDecisionProvider, createDedicatedDecisionProvider, createProvider, detectDecisionProviderKind, type DecisionProvider } from '../providers/index.js';
import { extractProviderContextWindow, extractProviderEfforts, resolveModelCapabilities } from '../providers/model-policy.js';
import { joinUrl } from '../providers/sse-lines.js';
import { ProviderError, type FetchLike } from '../providers/types.js';
import type { ModelRouter } from '../router.js';
import { normalizeApiKeyInput, normalizeOpenRouterBaseUrl, resolveActiveProviderCredentials, resolveEffectiveProfileEfforts, configuredContextLimits } from './helpers.js';

export async function testProfile(rt: ModelRouter, input?:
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
  > {
  const start = Date.now();
  const { config } = rt.db.getModelConfigRow();
  const opts = typeof input === 'string' ? { profileId: input } : input ?? {};

  let pid = opts.profileId ?? config.defaultRoute?.profileId ?? config.profiles[0]?.id ?? 'prof-demo';
  const savedProfile = config.profiles.find((p) => p.id === pid);
  const savedProvider =
    (opts.providerId ? config.providers.find((p) => p.id === opts.providerId) : undefined) ??
    (savedProfile ? config.providers.find((p) => p.id === savedProfile.providerId) : undefined);

  if (!opts.baseUrl && !opts.apiFormat && !savedProfile) {
    throw new HttpError(404, `unknown profile: ${pid}`);
  }
  if (!opts.baseUrl && opts.apiFormat !== 'demo' && !savedProvider) {
    throw new HttpError(404, `unknown provider: ${savedProfile?.providerId ?? opts.providerId ?? 'unknown'}`);
  }

  const savedProvActiveCred =
    savedProvider && savedProvider.baseUrl !== 'demo://local' && savedProvider.authType !== 'oauth'
      ? resolveActiveProviderCredentials(savedProvider)
      : null;
  const rawBaseUrl = opts.baseUrl?.trim() || savedProvActiveCred?.baseUrl || savedProvider?.baseUrl || 'demo://local';
  const baseUrl = normalizeOpenRouterBaseUrl(rawBaseUrl);
  const apiFormat =
    opts.apiFormat ||
    (baseUrl === 'demo://local' ? 'demo' : savedProvActiveCred?.apiFormat ?? savedProvider?.apiFormat ?? 'openai');
  const isOAuth =
    !opts.apiKey &&
    savedProvider?.authType === 'oauth' &&
    Boolean(savedProvider.oauthAccountId) &&
    Boolean(rt.oauthManager);
  let apiKey =
    normalizeApiKeyInput(opts.apiKey) ??
    (isOAuth ? undefined : savedProvActiveCred?.apiKey ?? normalizeApiKeyInput(savedProvider?.apiKey));
  if (isOAuth && savedProvider?.oauthAccountId && rt.oauthManager) {
    try {
      apiKey = await rt.oauthManager.resolveAccessToken(savedProvider.oauthAccountId);
    } catch (err) {
      const latencyMs = Date.now() - start;
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        profileId: pid,
        providerId: savedProvider.id,
        model: opts.model?.trim() || savedProfile?.model || 'rokbot-demo-1',
        reply: '',
        replyPreview: '',
        latencyMs,
        error: msg,
        message: msg,
        testedAtMs: Date.now(),
      };
    }
  }
  const model = opts.model?.trim() || savedProfile?.model || 'rokbot-demo-1';
  const providerId = savedProvider?.id || opts.providerId || 'inline-test';
  if (!opts.profileId && opts.baseUrl) pid = 'inline-profile';

  const useDemo = baseUrl === 'demo://local' || apiFormat === 'demo';
  if (!useDemo && !isOAuth) {
    if (apiKey && /^https?:\/\//i.test(apiKey)) {
      const msg = '当前 API Key 误填为网址而非密钥，请在「账号」中点击编辑并填入有效的 API Key (如 sk-or-v1-...)';
      return {
        ok: false,
        profileId: pid,
        providerId,
        model,
        reply: '',
        replyPreview: '',
        latencyMs: Date.now() - start,
        statusCode: 400,
        error: msg,
        message: msg,
        testedAtMs: Date.now(),
      };
    }
    if (!apiKey && isOpenRouterBaseUrl(baseUrl)) {
      const msg = '未配置 OpenRouter API Key，请先在「账号」中填写有效密钥 (sk-or-v1-...)';
      return {
        ok: false,
        profileId: pid,
        providerId,
        model,
        reply: '',
        replyPreview: '',
        latencyMs: Date.now() - start,
        statusCode: 401,
        error: msg,
        message: msg,
        testedAtMs: Date.now(),
      };
    }
  }
  const extraDefaultHeaders = resolveCommonProviderDefaultHeaders(baseUrl);
  if (isOpenRouterBaseUrl(baseUrl)) {
    extraDefaultHeaders['HTTP-Referer'] ??= 'https://rokbot.dev';
    extraDefaultHeaders['X-Title'] ??= 'RokBot';
  }
  const baseCredHeaders = mergeProviderHeaders(
    extraDefaultHeaders,
    savedProvActiveCred?.headers ?? savedProvider?.headers,
  );
  const isMagpieTest =
    isOAuth &&
    Boolean(savedProvider?.oauthProviderId?.startsWith('magpie:')) &&
    Boolean(savedProvider?.oauthAccountId) &&
    Boolean(rt.magpiePlugins);
  const isCursorTest =
    !isMagpieTest &&
    isOAuth &&
    (savedProvider?.oauthProviderId === 'cursor' || baseUrl.toLowerCase().includes('api2.cursor.sh'));
  const oauthHeaders = isOAuth ? rt.buildOAuthHeaders(savedProvider?.oauthProviderId, apiKey) : undefined;
  const magpieRuntime =
    isMagpieTest && savedProvider?.oauthProviderId && savedProvider?.oauthAccountId && rt.magpiePlugins
      ? await rt.magpiePlugins.createRuntimeFetch(
          savedProvider.oauthProviderId.slice('magpie:'.length),
          savedProvider.oauthAccountId,
        )
      : null;
  const cursorFetchFor = async (tok?: string) =>
    magpieRuntime?.fetchImpl
      ? magpieRuntime.fetchImpl
      : isCursorTest && tok
        ? createCursorChatFetch(tok, { customFetchImpl: rt.opts.fetchImpl })
        : rt.opts.fetchImpl;
  const buildTestProvider = (tok?: string, customFetch?: FetchLike) => {
    const mergedHdrs =
      baseCredHeaders || oauthHeaders || magpieRuntime?.headers
        ? { ...(baseCredHeaders ?? {}), ...(oauthHeaders ?? {}), ...(magpieRuntime?.headers ?? {}) }
        : undefined;
    return useDemo
      ? new DemoLlmProvider(providerId, 0)
      : createProvider(
          {
            id: providerId,
            name: savedProvider?.name ?? 'Inline Test',
            apiFormat: apiFormat as 'openai' | 'openai-responses' | 'anthropic',
            baseUrl: magpieRuntime?.baseUrl || baseUrl,
            ...(magpieRuntime?.apiKey || tok ? { apiKey: magpieRuntime?.apiKey || tok } : {}),
            ...(isOAuth ? { authMode: 'oauth' as const } : {}),
            ...(savedProvider?.oauthProviderId ? { oauthProviderId: savedProvider.oauthProviderId } : {}),
            ...(mergedHdrs ? { headers: mergedHdrs } : {}),
          },
          customFetch ?? rt.opts.fetchImpl,
        );
  };

  const modelDecisionKind = !useDemo
    ? detectDecisionProviderKind(
        {
          apiFormat,
          baseUrl: magpieRuntime?.baseUrl || baseUrl,
          oauthProviderId: savedProvider?.oauthProviderId,
        },
        model,
      )
    : 'chat-classifier';
  const isDecisionTest =
    !useDemo && (classifyModelModality(model) === 'decision' || modelDecisionKind !== 'chat-classifier');
  const decisionKind = isDecisionTest
    ? detectDecisionProviderKind(
        {
          apiFormat,
          baseUrl: magpieRuntime?.baseUrl || baseUrl,
          oauthProviderId: savedProvider?.oauthProviderId,
          extraEndpoints: savedProvider?.extraEndpoints,
        },
        model,
      )
    : 'chat-classifier';

  try {
    if (isDecisionTest) {
      const epOverride = savedProvider?.extraEndpoints?.decision?.trim() || undefined;
      const mergedHeaders =
        oauthHeaders || magpieRuntime?.headers || baseCredHeaders
          ? { ...(baseCredHeaders ?? {}), ...(oauthHeaders ?? {}), ...(magpieRuntime?.headers ?? {}) }
          : undefined;
      const buildDecisionTestProvider = (tok?: string, customFetch?: FetchLike): DecisionProvider => {
        const effBase = magpieRuntime?.baseUrl || baseUrl;
        const effKey = magpieRuntime?.apiKey || tok;
        if (decisionKind !== 'chat-classifier') {
          return createDedicatedDecisionProvider(
            decisionKind,
            {
              id: providerId,
              model,
              baseUrl: effBase,
              ...(effKey ? { apiKey: effKey } : {}),
              ...(isOAuth ? { authMode: 'oauth' as const } : {}),
              ...(mergedHeaders ? { headers: mergedHeaders } : {}),
              ...(epOverride ? { endpointUrl: epOverride } : {}),
            },
            customFetch ?? rt.opts.fetchImpl,
          );
        }
        return createChatClassifierDecisionProvider({
          id: providerId,
          model,
          provider: buildTestProvider(tok, customFetch),
        });
      };

      let retriedDecisionOAuth = false;
      let decProvider = buildDecisionTestProvider(apiKey, await cursorFetchFor(apiKey));
      let decRes;
      while (true) {
        try {
          decRes = await decProvider.decide({
            instruction: 'Connectivity check. Reply OK.',
            input: 'Health check ping',
            candidates: ['OK', 'FAIL'],
            timeoutMs: 12_000,
          });
          break;
        } catch (innerErr) {
          const st = innerErr instanceof ProviderError ? innerErr.status : null;
          if (
            !retriedDecisionOAuth &&
            st === 401 &&
            isOAuth &&
            savedProvider?.oauthAccountId &&
            rt.oauthManager
          ) {
            retriedDecisionOAuth = true;
            const refreshed = await rt.oauthManager.resolveAccessToken(savedProvider.oauthAccountId, {
              forceRefresh: true,
            });
            decProvider = buildDecisionTestProvider(refreshed, await cursorFetchFor(refreshed));
            continue;
          }
          throw innerErr;
        }
      }
      const reply =
        decisionKind === 'openai-moderation'
          ? decRes.flagged
            ? 'Moderation OK (flagged)'
            : 'Moderation OK (unflagged)'
          : decisionKind === 'rerank'
            ? decRes.label
              ? `Rerank OK: ${decRes.label}`
              : 'Rerank OK'
            : decRes.label || decRes.rawLabel || 'Decision OK';
      const latencyMs = Date.now() - start;
      return {
        ok: true,
        profileId: pid,
        providerId,
        model,
        reply,
        replyPreview: reply.slice(0, 200),
        latencyMs,
        statusCode: 200,
        error: null,
        message: 'Decision endpoint verified',
        testedAtMs: Date.now(),
      };
    }

    let reply = '';
    let ttftMs: number | undefined;
    let provider = buildTestProvider(apiKey, await cursorFetchFor(apiKey));
    let retriedOAuth = false;
    while (true) {
      try {
        reply = '';
        ttftMs = undefined;
        for await (const ev of provider.stream({
          model,
          messages: [{ role: 'user', content: 'Reply with a short hello and confirm connectivity.' }],
          maxOutputTokens: 32,
        })) {
          if (ev.type === 'text') {
            if (ttftMs === undefined) ttftMs = Date.now() - start;
            reply += ev.delta;
          }
        }
        break;
      } catch (innerErr) {
        const st = innerErr instanceof ProviderError ? innerErr.status : null;
        if (
          !retriedOAuth &&
          !reply &&
          st === 401 &&
          isOAuth &&
          savedProvider?.oauthAccountId &&
          rt.oauthManager
        ) {
          retriedOAuth = true;
          const refreshed = await rt.oauthManager.resolveAccessToken(savedProvider.oauthAccountId, {
            forceRefresh: true,
          });
          provider = buildTestProvider(refreshed, await cursorFetchFor(refreshed));
          continue;
        }
        throw innerErr;
      }
    }
    const latencyMs = Date.now() - start;
    return {
      ok: true,
      profileId: pid,
      providerId,
      model,
      reply,
      replyPreview: reply.slice(0, 200),
      latencyMs,
      ...(ttftMs !== undefined ? { ttftMs } : {}),
      statusCode: 200,
      error: null,
      message: 'Connection verified',
      testedAtMs: Date.now(),
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    const statusCode = err instanceof ProviderError && err.status !== null ? err.status : undefined;
    const error = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      profileId: pid,
      providerId,
      model,
      reply: '',
      replyPreview: '',
      latencyMs,
      ...(statusCode !== undefined ? { statusCode } : {}),
      error,
      message: error,
      testedAtMs: Date.now(),
    };
  }
}

export function getSyncedCatalogV2(rt: ModelRouter): Record<
    string,
    {
      models: SyncedModelEntry[];
      syncedAtMs: number;
      clientVersion?: string;
      source: 'live' | 'fallback';
      error?: string | null;
      counts: Record<ModelModality, number>;
    }
  > {
  const raw = rt.db.getJsonScope<
    Record<
      string,
      {
        models?: SyncedModelEntry[];
        syncedAtMs?: number;
        clientVersion?: string;
        source?: 'live' | 'fallback';
        error?: string | null;
      }
    >
  >('model_catalog_synced_v2', {});
  const { config } = rt.db.getModelConfigRow();
  const out: Record<
    string,
    {
      models: SyncedModelEntry[];
      syncedAtMs: number;
      clientVersion?: string;
      source: 'live' | 'fallback';
      error?: string | null;
      counts: Record<ModelModality, number>;
    }
  > = {};

  for (const p of config.providers) {
    const stored = raw[p.id];
    const baseModels = Array.isArray(stored?.models) ? stored!.models : [];
    const merged = mergeBuiltinMediaModels(baseModels, p);
    out[p.id] = {
      models: merged,
      syncedAtMs: typeof stored?.syncedAtMs === 'number' ? stored.syncedAtMs : 0,
      ...(stored?.clientVersion ? { clientVersion: stored.clientVersion } : {}),
      source: stored?.source === 'live' ? 'live' : 'fallback',
      error: stored?.error ?? null,
      counts: countModelsByModality(merged),
    };
  }
  return out;
}

export function addCustomCatalogModel(rt: ModelRouter, providerId: string, input: {
      model: string;
      modality?: ModelModality;
      displayName?: string;
      contextWindowTokens?: number;
      enableProfile?: boolean;
    }): { entry: SyncedModelEntry; profileCreated?: ModelProfile } {
  const modelId = input.model.trim();
  if (!modelId) throw new HttpError(400, 'model id is required');
  const { config } = rt.db.getModelConfigRow();
  const provider = config.providers.find((p) => p.id === providerId);
  if (!provider) throw new HttpError(404, `provider not found: ${providerId}`);

  const modality = input.modality ?? classifyModelModality(modelId);
  const entry: SyncedModelEntry = {
    id: modelId,
    displayName: inferModelDisplayName(modelId, input.displayName),
    modality,
    ...(modality === 'chat'
      ? { contextWindowTokens: inferModelContextWindow(modelId, input.contextWindowTokens) }
      : input.contextWindowTokens
        ? { contextWindowTokens: input.contextWindowTokens }
        : {}),
    family: extractModelFamily(modelId),
    source: 'manual',
  };

  const existingV2 = rt.db.getJsonScope<
    Record<string, { models: SyncedModelEntry[]; syncedAtMs: number; source: 'live' | 'fallback'; error?: string | null }>
  >('model_catalog_synced_v2', {});
  const cur = existingV2[providerId] ?? { models: [], syncedAtMs: Date.now(), source: 'fallback' as const };
  const filtered = (cur.models ?? []).filter((m) => m.id !== modelId);
  existingV2[providerId] = {
    ...cur,
    models: [entry, ...filtered],
    syncedAtMs: cur.syncedAtMs || Date.now(),
  };
  rt.db.setJsonScope('model_catalog_synced_v2', existingV2);

  const existingLegacy = rt.db.getJsonScope<Record<string, string[]>>('model_catalog_synced', {});
  const legIds = new Set(existingLegacy[providerId] ?? []);
  legIds.add(modelId);
  existingLegacy[providerId] = [...legIds];
  rt.db.setJsonScope('model_catalog_synced', existingLegacy);

  let profileCreated: ModelProfile | undefined;
  if (input.enableProfile && (modality === 'chat' || modality === 'decision')) {
    rt.db.mutateModelConfig((cfg) => {
      const exists = cfg.profiles.find((pr) => pr.providerId === providerId && pr.model === modelId);
      if (!exists) {
        const ctx = entry.contextWindowTokens ?? 128_000;
        const inferredEfforts = resolveModelCapabilities(modelId).efforts;
        const prof: ModelProfile = {
          id: `prof-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          name: `${provider.name} · ${entry.displayName}`,
          providerId,
          model: modelId,
          efforts: (inferredEfforts.length > 0
            ? ['default', ...inferredEfforts]
            : ['default', 'low', 'medium', 'high']) as EffortLevel[],
          contextWindowTokens: ctx,
          summaryThresholdTokens: Math.round(ctx * 0.75),
        };
        cfg.profiles.push(prof);
        profileCreated = prof;
      }
      return { config: cfg };
    });
  }

  return { entry, ...(profileCreated ? { profileCreated } : {}) };
}

export async function syncCatalog(rt: ModelRouter, input:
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
  > {
  const { config } = rt.db.getModelConfigRow();
  const opts = typeof input === 'string' ? { providerId: input } : input ?? {};
  const provider = opts.providerId
    ? config.providers.find((p) => p.id === opts.providerId)
    : config.providers.find((p) => p.baseUrl !== 'demo://local') ?? config.providers[0];

  const providerId = provider?.id ?? opts.providerId ?? 'prov-demo';
  const baseUrl = opts.baseUrl?.trim() || provider?.baseUrl || 'demo://local';
  const apiFormat = opts.apiFormat || provider?.apiFormat || 'openai';
  const oauthProviderId = provider?.oauthProviderId;
  const isOAuth =
    !opts.apiKey &&
    provider?.authType === 'oauth' &&
    Boolean(provider.oauthAccountId) &&
    Boolean(rt.oauthManager);
  const isCodexBackend =
    oauthProviderId === 'openai-codex' || baseUrl.toLowerCase().includes('chatgpt.com/backend-api/codex');
  const isCursorBackend =
    oauthProviderId === 'cursor' || baseUrl.toLowerCase().includes('api2.cursor.sh');
  const isGeminiNative =
    (oauthProviderId === 'google-gemini' || baseUrl.toLowerCase().includes('generativelanguage.googleapis.com')) &&
    !baseUrl.toLowerCase().includes('/openai');
  let apiKey =
    normalizeApiKeyInput(opts.apiKey) ??
    (provider ? resolveActiveProviderCredentials(provider).apiKey : undefined);
  let chatgptAccountId: string | null = null;
  const syncedAtMs = Date.now();

  if (baseUrl === 'demo://local') {
    const demoEntries: SyncedModelEntry[] = [
      {
        id: 'rokbot-demo-1',
        displayName: 'RokBot Demo',
        modality: 'chat',
        contextWindowTokens: 128_000,
        family: 'rokbot-demo',
        source: 'builtin',
      },
    ];
    return {
      ok: true,
      providerId,
      syncedAtMs,
      addedCount: 0,
      updatedCount: 0,
      totalCount: demoEntries.length,
      modelIds: demoEntries.map((m) => m.id),
      models: demoEntries,
      source: 'live',
      counts: countModelsByModality(demoEntries),
      error: null,
    };
  }

  const persistSyncedEntries = (
    entries: SyncedModelEntry[],
    source: 'live' | 'fallback',
    errMsg: string | null,
    clientVersion?: string,
  ) => {
    // Preserve user-added manual entries across re-syncs
    const existingV2 = rt.db.getJsonScope<
      Record<
        string,
        { models: SyncedModelEntry[]; syncedAtMs: number; clientVersion?: string; source: 'live' | 'fallback'; error?: string | null }
      >
    >('model_catalog_synced_v2', {});
    const prevManual = (existingV2[providerId]?.models ?? []).filter((m) => m.source === 'manual');
    const seenIds = new Set(entries.map((m) => m.id.toLowerCase()));
    const combined = [...entries];
    for (const m of prevManual) {
      if (!seenIds.has(m.id.toLowerCase())) {
        seenIds.add(m.id.toLowerCase());
        combined.push(m);
      }
    }
    const mergedWithBuiltins = mergeBuiltinMediaModels(combined, {
      oauthProviderId,
      apiFormat,
      baseUrl,
    });

    const existingLegacy = rt.db.getJsonScope<Record<string, string[]>>('model_catalog_synced', {});
    const prevIds = new Set(existingLegacy[providerId] ?? []);
    const modelIds = mergedWithBuiltins.map((m) => m.id);
    const addedCount = modelIds.filter((id) => !prevIds.has(id)).length;
    const updatedCount = modelIds.length - addedCount;
    existingLegacy[providerId] = modelIds;
    rt.db.setJsonScope('model_catalog_synced', existingLegacy);

    existingV2[providerId] = {
      models: mergedWithBuiltins,
      syncedAtMs,
      ...(clientVersion ? { clientVersion } : {}),
      source,
      error: errMsg,
    };
    rt.db.setJsonScope('model_catalog_synced_v2', existingV2);

    return { mergedWithBuiltins, modelIds, addedCount, updatedCount };
  };

  const syncProfilesFromLive = (entries: SyncedModelEntry[]): boolean => {
    if (!provider) return false;
    const liveChat = entries.filter((m) => m.modality === 'chat' && !m.hidden);
    if (liveChat.length === 0) return false;

    let changed = false;
    rt.db.mutateModelConfig((cfg) => {
      const provProfiles = cfg.profiles.filter((p) => p.providerId === providerId);
      const liveById = new Map(liveChat.map((m) => [m.id, m]));

      // Always update context window / efforts on existing profiles that match live metadata
      for (const p of provProfiles) {
        const live = liveById.get(p.model);
        if (live) {
          if (
            live.contextWindowTokens &&
            p.contextMode !== 'manual' &&
            p.contextWindowTokens !== live.contextWindowTokens
          ) {
            p.contextWindowTokens = live.contextWindowTokens;
            p.summaryThresholdTokens = Math.round(live.contextWindowTokens * 0.75);
            changed = true;
          }
          if (live.efforts && live.efforts.length > 0 && p.effortsMode !== 'manual') {
            const nextEfforts = ['default', ...live.efforts.filter((e) => e !== 'default')] as EffortLevel[];
            const prevEfforts = p.efforts ?? [];
            if (
              prevEfforts.length !== nextEfforts.length ||
              prevEfforts.some((val, idx) => val !== nextEfforts[idx])
            ) {
              p.efforts = nextEfforts;
              changed = true;
            }
          }
        }
      }

      if (!opts.autoImportChatProfiles) {
        return { config: cfg };
      }

      // Determine if current profiles are exclusively outdated static fallback guesses
      const hasAnyMatchingLive = provProfiles.some((p) => liveById.has(p.model));
      const shouldSeedTopLive = provProfiles.length === 0 || (isOAuth && !hasAnyMatchingLive);
      if (shouldSeedTopLive) {
        const usedIds = new Set(cfg.profiles.map((p) => p.id));
        const isOpenRouterProv = isOpenRouterBaseUrl(baseUrl);
        const toSeed = isOpenRouterProv
          ? [
              ...liveChat.filter((m) => m.id === 'openrouter/free'),
              ...liveChat.filter((m) => m.id !== 'openrouter/free' && m.isFree).slice(0, 3),
              ...liveChat.filter((m) => m.id !== 'openrouter/free' && !m.isFree).slice(0, 2),
            ].slice(0, 6)
          : liveChat.slice(0, 6);
        const created: ModelProfile[] = [];
        for (const entry of toSeed) {
          const safeSlug = entry.id.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 28) || 'model';
          const provSlug = (oauthProviderId || providerId)
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '')
            .slice(0, 16) || 'prov';
          let candId = `prof-${provSlug}-${safeSlug}`;
          let n = 2;
          while (usedIds.has(candId)) {
            candId = `prof-${provSlug}-${safeSlug}-${n++}`;
          }
          usedIds.add(candId);
          const ctx = entry.contextWindowTokens ?? 128_000;
          const inferredEfforts =
            entry.efforts && entry.efforts.length > 0
              ? entry.efforts
              : resolveModelCapabilities(entry.id).efforts;
          created.push({
            id: candId,
            name: `${provider.name} · ${entry.displayName}`,
            providerId,
            model: entry.id,
            efforts: (inferredEfforts.length > 0
              ? ['default', ...inferredEfforts.filter((e) => e !== 'default')]
              : ['default', 'low', 'medium', 'high']) as EffortLevel[],
            contextWindowTokens: ctx,
            summaryThresholdTokens: Math.round(ctx * 0.75),
          });
        }

        if (isOAuth && !hasAnyMatchingLive && provProfiles.length > 0) {
          const oldIds = new Set(provProfiles.map((p) => p.id));
          const firstNewId = created[0]!.id;
          cfg.profiles = cfg.profiles.filter((p) => !oldIds.has(p.id));
          cfg.profiles.push(...created);
          if (cfg.defaultRoute && oldIds.has(cfg.defaultRoute.profileId)) {
            cfg.defaultRoute.profileId = firstNewId;
          }
          for (const [bid, br] of Object.entries(cfg.botRoutes)) {
            if (oldIds.has(br.profileId)) cfg.botRoutes[bid] = { ...br, profileId: firstNewId };
          }
          changed = true;
        } else {
          for (const prof of created) {
            if (!cfg.profiles.some((p) => p.providerId === providerId && p.model === prof.model)) {
              cfg.profiles.push(prof);
              changed = true;
            }
          }
        }
      }
      return { config: cfg };
    });
    return changed;
  };

  try {
    if (isOAuth && provider?.oauthAccountId && rt.oauthManager) {
      const meta = await rt.oauthManager.resolveAccessTokenWithMeta(provider.oauthAccountId);
      apiKey = meta.token;
      chatgptAccountId = meta.chatgptAccountId;
    }
    if (
      oauthProviderId?.startsWith('magpie:') &&
      rt.magpiePlugins &&
      provider?.oauthAccountId
    ) {
      const mpId = oauthProviderId.slice('magpie:'.length);
      const mpEntries = await rt.magpiePlugins.fetchModels(mpId, provider.oauthAccountId);
      const saved = persistSyncedEntries(mpEntries, 'live', null);
      const profilesUpdated = syncProfilesFromLive(mpEntries);
      return {
        ok: true,
        providerId,
        syncedAtMs,
        addedCount: saved.addedCount,
        updatedCount: saved.updatedCount,
        totalCount: saved.mergedWithBuiltins.length,
        modelIds: saved.modelIds,
        models: saved.mergedWithBuiltins,
        source: 'live',
        counts: countModelsByModality(saved.mergedWithBuiltins),
        profilesUpdated,
        error: null,
      };
    }
    if (isCursorBackend && apiKey) {
      const cursorEntries = await fetchCursorModels(apiKey, {
        refresh: true,
        fetchImpl: rt.opts.fetchImpl,
      });
      const saved = persistSyncedEntries(cursorEntries, 'live', null);
      const profilesUpdated = syncProfilesFromLive(cursorEntries);
      return {
        ok: true,
        providerId,
        syncedAtMs,
        addedCount: saved.addedCount,
        updatedCount: saved.updatedCount,
        totalCount: saved.mergedWithBuiltins.length,
        modelIds: saved.modelIds,
        models: saved.mergedWithBuiltins,
        source: 'live',
        counts: countModelsByModality(saved.mergedWithBuiltins),
        profilesUpdated,
        error: null,
      };
    }
    const fetchFn = rt.opts.fetchImpl ?? (globalThis.fetch as FetchLike);
    const isOpenRouter = isOpenRouterBaseUrl(baseUrl);
    if (isOpenRouter) {
      const cleanOrBase = baseUrl.replace(/\/+$/, '').replace(/\/models.*$/i, '');
      const orHeaders: Record<string, string> = {
        Accept: 'application/json',
        'HTTP-Referer': 'https://rokbot.dev',
        'X-Title': 'RokBot',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        ...(provider?.headers ?? {}),
      };
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 15_000);
      timer.unref?.();
      let allJson: unknown;
      let videoJson: unknown = null;
      try {
        const [allResp, vidResp] = await Promise.all([
          fetchFn(`${cleanOrBase}/models?output_modalities=all`, {
            method: 'GET',
            headers: orHeaders,
            signal: ac.signal,
          }),
          fetchFn(`${cleanOrBase}/videos/models`, {
            method: 'GET',
            headers: orHeaders,
            signal: ac.signal,
          }).catch(() => null),
        ]);
        if (!allResp.ok) {
          const txt = await allResp.text().catch(() => '');
          return {
            ok: false,
            providerId,
            syncedAtMs,
            addedCount: 0,
            updatedCount: 0,
            totalCount: 0,
            modelIds: [],
            error: `HTTP ${allResp.status}: ${txt.slice(0, 200)}`,
          };
        }
        allJson = await allResp.json();
        if (vidResp && vidResp.ok) {
          videoJson = await vidResp.json().catch(() => null);
        }
      } finally {
        clearTimeout(timer);
      }
      const orEntries = parseOpenRouterModelsPayload(allJson, videoJson);
      const saved = persistSyncedEntries(orEntries, 'live', null);
      const profilesUpdated = syncProfilesFromLive(saved.mergedWithBuiltins);
      rt.refreshExportedUsagePrices();
      return {
        ok: true,
        providerId,
        syncedAtMs,
        addedCount: saved.addedCount,
        updatedCount: saved.updatedCount,
        totalCount: saved.mergedWithBuiltins.length,
        modelIds: saved.modelIds,
        models: saved.mergedWithBuiltins,
        source: 'live',
        counts: countModelsByModality(saved.mergedWithBuiltins),
        profilesUpdated,
        error: null,
      };
    }
    const url = (() => {
      const trimmed = baseUrl.replace(/\/+$/, '');
      if (isCodexBackend) {
        return `${trimmed}/models?client_version=${encodeURIComponent(CODEX_CLIENT_VERSION)}`;
      }
      if (isGeminiNative) {
        return joinUrl(trimmed, '/models');
      }
      if (apiFormat === 'anthropic') {
        if (trimmed.endsWith('/models')) return trimmed;
        try {
          const parsed = new URL(trimmed);
          if (parsed.pathname === '' || parsed.pathname === '/') {
            return `${trimmed}/v1/models`;
          }
        } catch {
          // non-URL relative base path
        }
      }
      return joinUrl(trimmed, '/models');
    })();

    const buildHeaders = (tok?: string): Record<string, string> => {
      if (isCodexBackend && tok) {
        return buildCodexOAuthHeaders(tok, chatgptAccountId);
      }
      const headers: Record<string, string> = {
        Accept: 'application/json',
        ...mergeProviderHeaders(resolveCommonProviderDefaultHeaders(baseUrl), provider?.headers),
      };
      if (apiFormat === 'anthropic') {
        headers['anthropic-version'] = '2023-06-01';
        if (isOAuth) {
          if (tok) headers.Authorization = `Bearer ${tok}`;
          headers['anthropic-beta'] = 'oauth-2025-04-20';
        } else if (tok) {
          headers['x-api-key'] = tok;
        }
      } else if (tok) {
        if (!isOAuth && (isGeminiNative || (/\/v1beta(?:\/|$)/i.test(baseUrl) && !/\/openai(?:\/|$)/i.test(baseUrl)))) {
          headers['x-goog-api-key'] = tok;
        } else {
          headers.Authorization = `Bearer ${tok}`;
        }
      }
      const oauthHeaders = isOAuth ? rt.buildOAuthHeaders(oauthProviderId, tok, chatgptAccountId) : undefined;
      if (oauthHeaders) {
        Object.assign(headers, oauthHeaders);
      }
      return headers;
    };

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 12_000);
    timer.unref?.();
    let resp: Response;
    try {
      resp = await fetchFn(url, { method: 'GET', headers: buildHeaders(apiKey), signal: ac.signal });
      if (resp.status === 401 && isOAuth && provider?.oauthAccountId && rt.oauthManager) {
        const meta = await rt.oauthManager.resolveAccessTokenWithMeta(provider.oauthAccountId, {
          forceRefresh: true,
        });
        apiKey = meta.token;
        chatgptAccountId = meta.chatgptAccountId;
        resp = await fetchFn(url, { method: 'GET', headers: buildHeaders(apiKey), signal: ac.signal });
      }
    } finally {
      clearTimeout(timer);
    }

    if (!resp.ok) {
      const txt = await resp.text();
      // Anthropic OAuth tokens often receive 403/404 on /v1/models; fall back cleanly to curated models
      if (isOAuth && oauthProviderId === 'anthropic-claude' && (resp.status === 403 || resp.status === 404)) {
        const fallbackIds = ['claude-opus-4-6', 'claude-sonnet-4-6', 'claude-haiku-4-5'];
        const fallbackEntries: SyncedModelEntry[] = fallbackIds.map((id) => {
          const capEfforts = resolveModelCapabilities(id).efforts;
          return {
            id,
            displayName: inferModelDisplayName(id),
            modality: 'chat',
            contextWindowTokens: inferModelContextWindow(id),
            ...(capEfforts.length > 0 ? { efforts: capEfforts } : {}),
            family: extractModelFamily(id),
            source: 'fallback',
          };
        });
        const saved = persistSyncedEntries(fallbackEntries, 'fallback', null);
        const profilesUpdated = syncProfilesFromLive(saved.mergedWithBuiltins);
        return {
          ok: true,
          providerId,
          syncedAtMs,
          addedCount: saved.addedCount,
          updatedCount: saved.updatedCount,
          totalCount: saved.mergedWithBuiltins.length,
          modelIds: saved.modelIds,
          models: saved.mergedWithBuiltins,
          source: 'fallback',
          counts: countModelsByModality(saved.mergedWithBuiltins),
          profilesUpdated,
          error: null,
        };
      }
      return {
        ok: false,
        providerId,
        syncedAtMs,
        addedCount: 0,
        updatedCount: 0,
        totalCount: 0,
        modelIds: [],
        error: `HTTP ${resp.status}: ${txt.slice(0, 200)}`,
      };
    }

    const json = (await resp.json()) as Record<string, unknown>;
    let entries: SyncedModelEntry[];
    if (isCodexBackend) {
      entries = parseCodexModelsPayload(json);
    } else {
      const rawList = Array.isArray(json.data)
        ? (json.data as unknown[])
        : Array.isArray(json.models)
          ? (json.models as unknown[])
          : [];
      const seen = new Set<string>();
      entries = [];
      for (const item of rawList) {
        if (typeof item === 'string') {
          const id = item.replace(/^models\//, '').trim();
          if (!id || seen.has(id)) continue;
          seen.add(id);
          entries.push({
            id,
            displayName: inferModelDisplayName(id),
            modality: classifyModelModality(id),
            contextWindowTokens: inferModelContextWindow(id),
            family: extractModelFamily(id),
            source: 'live',
          });
          continue;
        }
        if (!item || typeof item !== 'object') continue;
        const obj = item as Record<string, unknown>;
        if (obj.visibility === 'hide') continue;
        const rawId =
          (typeof obj.slug === 'string' && obj.slug.trim()) ||
          (typeof obj.id === 'string' && obj.id.trim()) ||
          (typeof obj.name === 'string' && obj.name.trim()) ||
          '';
        const id = rawId.replace(/^models\//, '').trim();
        if (!id || seen.has(id)) continue;
        seen.add(id);

        const rawDisplay =
          (typeof obj.display_name === 'string' && obj.display_name) ||
          (typeof obj.displayName === 'string' && obj.displayName) ||
          (typeof obj.name === 'string' && !obj.name.startsWith('models/') && obj.name !== id ? obj.name : undefined);
        const rawCtx = extractProviderContextWindow(obj);
        const maxOut =
          (typeof obj.max_output_tokens === 'number' && obj.max_output_tokens > 0 && Math.round(obj.max_output_tokens)) ||
          (typeof obj.outputTokenLimit === 'number' && obj.outputTokenLimit > 0 && Math.round(obj.outputTokenLimit)) ||
          undefined;
        const outputModalities = Array.isArray(obj.output_modalities)
          ? obj.output_modalities.filter((x): x is string => typeof x === 'string')
          : undefined;
        const inputModalities = Array.isArray(obj.input_modalities)
          ? obj.input_modalities.filter((x): x is string => typeof x === 'string')
          : undefined;
        const efforts = extractProviderEfforts(obj);
        const supportedGenerationMethods = Array.isArray(obj.supported_generation_methods)
          ? obj.supported_generation_methods.filter((x): x is string => typeof x === 'string')
          : Array.isArray(obj.supportedGenerationMethods)
            ? obj.supportedGenerationMethods.filter((x): x is string => typeof x === 'string')
            : undefined;
        const modality = classifyModelModality(id, {
          outputModalities,
          type: typeof obj.type === 'string' ? obj.type : undefined,
          ...(supportedGenerationMethods && supportedGenerationMethods.length > 0
            ? { supportedGenerationMethods }
            : {}),
          ...(maxOut !== undefined ? { maxOutputTokens: maxOut } : {}),
        });
        const costPerMillion = modality === 'chat' ? resolveModelPricing(id) : undefined;
        const refMaxOut = maxOut ?? resolveModelReference(id).maxOutputTokens;
        entries.push({
          id,
          displayName: inferModelDisplayName(id, rawDisplay),
          modality,
          contextWindowTokens: inferModelContextWindow(id, rawCtx),
          ...(refMaxOut ? { maxOutputTokens: refMaxOut } : {}),
          ...(efforts && efforts.length > 0 ? { efforts } : {}),
          ...(inputModalities && inputModalities.length > 0 ? { inputModalities } : {}),
          ...(costPerMillion ? { costPerMillion } : {}),
          family: extractModelFamily(id),
          source: 'live',
        });
      }
    }

    const saved = persistSyncedEntries(
      entries,
      'live',
      null,
      isCodexBackend ? CODEX_CLIENT_VERSION : undefined,
    );
    const profilesUpdated = syncProfilesFromLive(saved.mergedWithBuiltins);
    rt.refreshExportedUsagePrices();

    return {
      ok: true,
      providerId,
      syncedAtMs,
      addedCount: saved.addedCount,
      updatedCount: saved.updatedCount,
      totalCount: saved.mergedWithBuiltins.length,
      modelIds: saved.modelIds,
      models: saved.mergedWithBuiltins,
      source: 'live',
      counts: countModelsByModality(saved.mergedWithBuiltins),
      profilesUpdated,
      ...(isCodexBackend ? { clientVersion: CODEX_CLIENT_VERSION } : {}),
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      providerId,
      syncedAtMs,
      addedCount: 0,
      updatedCount: 0,
      totalCount: 0,
      modelIds: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function listCatalog(rt: ModelRouter) {
  const { config } = rt.db.getModelConfigRow();
  const syncedCatalogs = rt.getSyncedCatalogV2();
  const models: {
    id: string;
    efforts: EffortLevel[];
    source: 'provider' | 'reference';
    contextWindowTokens: number;
    summaryThresholdTokens: number;
  }[] = config.profiles.map((p) => ({
    id: p.model,
    efforts: resolveEffectiveProfileEfforts(p, syncedCatalogs[p.providerId]?.models),
    source: 'provider' as const,
    contextWindowTokens: 128_000,
    summaryThresholdTokens: 96_000,
    ...configuredContextLimits(p),
  }));
  const syncedMap = rt.db.getJsonScope<Record<string, string[]>>('model_catalog_synced', {});
  for (const ids of Object.values(syncedMap)) {
    for (const id of ids) {
      if (!models.some((m) => m.id === id)) {
        models.push({
          id,
          efforts: ['default', 'low', 'medium', 'high'],
          source: 'provider',
          contextWindowTokens: 128_000,
          summaryThresholdTokens: 96_000,
        });
      }
    }
  }
  const reference: {
    id: string;
    efforts: EffortLevel[];
    source: 'reference';
    contextWindowTokens: number;
    summaryThresholdTokens: number;
  }[] = [
    { id: 'rokbot-demo-1', efforts: ['default', 'low', 'medium', 'high'], source: 'reference', contextWindowTokens: 128_000, summaryThresholdTokens: 96_000 },
    { id: 'gpt-4.1', efforts: ['default', 'low', 'medium', 'high'], source: 'reference', contextWindowTokens: 128_000, summaryThresholdTokens: 96_000 },
    { id: 'claude-sonnet-4-20250514', efforts: ['default', 'low', 'medium', 'high'], source: 'reference', contextWindowTokens: 200_000, summaryThresholdTokens: 150_000 },
  ];
  for (const r of reference) {
    if (!models.some((m) => m.id === r.id)) models.push(r);
  }
  return { ok: true, models };
}
