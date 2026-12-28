import type { AutomationSummary, ForeverBoxStatusResponse, InlineCompletionResponse, LibraryListResponse, LocalModelResponse, ModelCatalogResponse, ModelRoutingConfig, ModelSummaryResponse, ModelTestResponse, QuickPhrase, SetBotModelRoute, SetBotModelRouteResponse, SetBotVoiceModelRoute, SetBotVoiceModelRouteResponse, SetDefaultModelRoute, SetDefaultModelRouteResponse, SetVoiceCallModelRoute, SetVoiceCallModelRouteResponse, SuggestionsResponse, SuggestionsSettings, TolerantTranscriptEntry, WorkflowSummary } from '@rokbot/protocol';
import type { RokBotApi } from '../api-client';
import { type ContextOverviewItem, type AutomationWebhookCredentialResponse, type AgentExchangeResponse, type BotMemoryEntry, type BotMemoryResponse, type RoutineRunRecord, isLegacyNotFoundError, normalizeSuggestionUpdatedAt, normalizeSuggestionsSettings, extractMemoryFromContextItems, extractMemoryFromMainContext } from './types';

export function getTrays(api: RokBotApi): Promise<Array<{ id: string; title?: string; message?: string; level?: string }>> {
  return api.transport.rpc('getTrays', {});
}

export function dismissTray(api: RokBotApi, id: string): Promise<null> {
  return api.transport.rpc('dismissTray', { id });
}

export function getForeverBoxStatus(api: RokBotApi, id: string): Promise<ForeverBoxStatusResponse> {
  return api.transport.rpc('getForeverBoxStatus', { id });
}

export function ensureForeverBox(api: RokBotApi, id: string): Promise<ForeverBoxStatusResponse> {
  return api.transport.rpc('ensureForeverBox', { id }, { timeoutMs: 65_000 });
}

export function handBackForeverBox(api: RokBotApi, id: string): Promise<null> {
  return api.transport.rpc('handBackForeverBox', { id });
}

export async function exportSharedBrowserState(api: RokBotApi, agentId: string, allowedHosts: string[]): Promise<{
    ok: boolean;
    allowedHosts: string[];
    cookies: Array<Record<string, unknown>>;
    storage?: Array<Record<string, unknown>>;
  }> {
  const r = await api.transport.request<{
    ok: boolean;
    allowedHosts: string[];
    cookies: Array<Record<string, unknown>>;
    storage?: Array<Record<string, unknown>>;
  }>({
    method: 'POST',
    path: `/local/agents/${encodeURIComponent(agentId)}/box/shared-browser/export`,
    body: { allowedHosts },
  });
  return r.data;
}

export async function importSharedBrowserState(api: RokBotApi, agentId: string, payload: {
      allowedHosts: string[];
      cookies: Array<Record<string, unknown>>;
      storage?: Array<Record<string, unknown>>;
    }): Promise<{
    ok: boolean;
    importedCookies?: number;
    importedOrigins?: number;
    allowedHosts?: string[];
  }> {
  const r = await api.transport.request<{
    ok: boolean;
    importedCookies?: number;
    importedOrigins?: number;
    allowedHosts?: string[];
  }>({
    method: 'POST',
    path: `/local/agents/${encodeURIComponent(agentId)}/box/shared-browser/import`,
    body: payload,
  });
  return r.data;
}

export function getAgentAutomations(api: RokBotApi, id: string): Promise<Array<AutomationSummary & { triggerType?: 'cron' | 'webhook' | 'event' | 'manual' | string; timeZone?: string; eventTrigger?: Record<string, unknown>; webhook?: { id: string } | null }>> {
  return api.transport.rpc('getAgentAutomations', { id });
}

export function createAgentAutomation(api: RokBotApi, id: string, automation: {
      name: string;
      triggerType?: 'cron' | 'webhook' | 'event' | 'manual';
      cron?: string;
      timeZone?: string;
      eventTrigger?: Record<string, unknown>;
      prompt: string;
      enabled?: boolean;
      schedule?: { kind: 'cron' | 'webhook' | 'event' | 'manual'; cron?: string; timeZone?: string };
    }): Promise<AutomationSummary & { triggerType?: 'cron' | 'webhook' | 'event' | 'manual' | string; timeZone?: string; eventTrigger?: Record<string, unknown>; webhook?: { id: string } | null }> {
  return api.transport.rpc('createAgentAutomation', { id, automation });
}

export function updateAgentAutomation(api: RokBotApi, id: string, automationId: string, automation: {
      name?: string;
      triggerType?: 'cron' | 'webhook' | 'event' | 'manual';
      cron?: string;
      timeZone?: string;
      eventTrigger?: Record<string, unknown>;
      prompt?: string;
      enabled?: boolean;
      schedule?: { kind: 'cron' | 'webhook' | 'event' | 'manual'; cron?: string; timeZone?: string };
    }): Promise<AutomationSummary & { triggerType?: 'cron' | 'webhook' | 'event' | 'manual' | string; timeZone?: string; eventTrigger?: Record<string, unknown>; webhook?: { id: string } | null }> {
  return api.transport.rpc('updateAgentAutomation', { id, automationId, automation });
}

export function getAutomationWebhookCredential(api: RokBotApi, id: string, automationId: string): Promise<AutomationWebhookCredentialResponse & { targetUrl?: string; headers?: Record<string, string> }> {
  return api.transport.rpc('getAutomationWebhookCredential', { id, automationId });
}

export async function updateAutomationWebhook(api: RokBotApi, automationId: string, patch: { targetUrl?: string; headers?: Record<string, string>; rotateSecret?: boolean }): Promise<AutomationWebhookCredentialResponse & { ok?: boolean; targetUrl?: string; headers?: Record<string, string> }> {
  const r = await api.transport.request<
    AutomationWebhookCredentialResponse & { ok?: boolean; targetUrl?: string; headers?: Record<string, string> }
  >({
    method: 'PATCH',
    path: `/local/automations/${encodeURIComponent(automationId)}/webhook`,
    body: patch,
  });
  return r.data;
}

export function deleteAgentAutomation(api: RokBotApi, id: string, automationId: string): Promise<null> {
  return api.transport.rpc('deleteAgentAutomation', { id, automationId });
}

export function runAgentAutomationNow(api: RokBotApi, id: string, automationId: string): Promise<null> {
  return api.transport.rpc('runAgentAutomationNow', { id, automationId });
}

export function setAgentAutomationEnabled(api: RokBotApi, id: string, automationId: string, enabled: boolean): Promise<null> {
  return api.transport.rpc('setAgentAutomationEnabled', { id, automationId, enabled });
}

export async function getAutomationRuns(api: RokBotApi, id: string, automationId: string, limit = 10): Promise<RoutineRunRecord[]> {
  try {
    const r = await api.transport.request<
      RoutineRunRecord[] | { runs?: RoutineRunRecord[]; items?: RoutineRunRecord[] }
    >({
      method: 'GET',
      path: `/local/automations/${encodeURIComponent(automationId)}/runs?limit=${encodeURIComponent(String(limit))}`,
    });
    const raw = r.data;
    const list = Array.isArray(raw) ? raw : (raw?.runs ?? raw?.items ?? []);
    return list.slice(0, limit);
  } catch {
    try {
      const res = await api.transport.rpc<
        RoutineRunRecord[] | { runs?: RoutineRunRecord[]; items?: RoutineRunRecord[] }
      >('getAutomationRuns', { id, automationId, limit });
      const list = Array.isArray(res) ? res : (res?.runs ?? res?.items ?? []);
      return list.slice(0, limit);
    } catch {
      return [];
    }
  }
}

export async function getAgentExchange(api: RokBotApi, id: string, peerAgentId: string, limit?: number): Promise<AgentExchangeResponse> {
  try {
    return await api.transport.rpc('getAgentExchange', {
      id,
      peerAgentId,
      ...(limit !== undefined ? { limit } : {}),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    const isLegacyMissing =
      isLegacyNotFoundError(err) || /unknown gateway method|unknown-method/i.test(msg);
    if (!isLegacyMissing) throw err;
    const bounded = Math.max(1, Math.min(limit ?? 60, 200));
    const fetchLimit = Math.max(bounded * 4, 200);
    let rawEntries: TolerantTranscriptEntry[] = [];
    try {
      const tail = await api.getAgentTranscriptTail({ id, limit: fetchLimit });
      if (Array.isArray(tail?.entries) && tail.entries.length > 0) {
        rawEntries = tail.entries;
      }
    } catch {
      // Fallback below
    }
    if (rawEntries.length === 0) {
      try {
        const win = await api.getAgentTranscriptWindow({ id, limit: fetchLimit });
        if (Array.isArray(win?.entries) && win.entries.length > 0) {
          rawEntries = win.entries;
        }
      } catch {
        // Fallback below
      }
    }
    if (rawEntries.length === 0) {
      try {
        const full = await api.transport.rpc<
          TolerantTranscriptEntry[] | { entries?: TolerantTranscriptEntry[] }
        >('getAgentTranscript', { id });
        rawEntries = Array.isArray(full) ? full : Array.isArray(full?.entries) ? full.entries : [];
      } catch {
        rawEntries = [];
      }
    }
    const refId = (val: unknown): string => {
      if (typeof val === 'string') return val.trim();
      if (val && typeof val === 'object' && 'id' in val) {
        const inner = (val as { id?: unknown }).id;
        return typeof inner === 'string' ? inner.trim() : '';
      }
      return '';
    };
    const filtered = rawEntries.filter((e) => {
      const rec = e as unknown as Record<string, unknown>;
      const kind = typeof rec.kind === 'string' ? rec.kind : '';
      if (kind !== 'message' && kind !== 'agent-message' && kind !== 'send-message') return false;
      const msgObj =
        rec.message && typeof rec.message === 'object'
          ? (rec.message as Record<string, unknown>)
          : undefined;
      const fromId = refId(rec.fromAgent) || refId(msgObj?.fromAgent);
      const toId = refId(rec.toAgent) || refId(msgObj?.toAgent);
      return fromId === peerAgentId || toId === peerAgentId;
    });
    return { ok: true, entries: filtered.slice(-bounded) };
  }
}

export function getAgentWorkflows(api: RokBotApi, id: string): Promise<WorkflowSummary[]> {
  return api.transport.rpc('getAgentWorkflows', { id });
}

export function getSubagents(api: RokBotApi, id: string): Promise<{ items: Array<{ id: string; name: string; status: string }> }> {
  return api.transport.rpc('getSubagents', { id });
}

export async function getModelSummary(api: RokBotApi): Promise<ModelSummaryResponse> {
  try {
    const r = await api.transport.request<ModelSummaryResponse>({
      method: 'GET',
      path: '/local/model/summary',
    });
    return r.data;
  } catch (err) {
    if (!isLegacyNotFoundError(err)) throw err;
    try {
      const legacy = await api.getModelConfig();
      if (legacy?.ok && legacy.config) {
        const providerById = new Map((legacy.config.providers ?? []).map((p) => [p.id, p]));
        const profiles = (legacy.config.profiles ?? []).map((prof) => {
          const prov = providerById.get(prof.providerId);
          return {
            id: prof.id,
            name: prof.name,
            providerId: prof.providerId,
            providerName: prov?.name || prof.providerId,
            model: prof.model,
            authType: prov?.authType ?? 'api-key',
            ...(prov?.accountLabel ? { accountLabel: prov.accountLabel } : {}),
            ...(prov?.oauthStatus ? { oauthStatus: prov.oauthStatus } : {}),
            ...(prov?.oauthExpiresAtMs ? { oauthExpiresAtMs: prov.oauthExpiresAtMs } : {}),
            ...(prof.efforts ? { efforts: prof.efforts } : {}),
            ...(prof.contextWindowTokens !== undefined ? { contextWindowTokens: prof.contextWindowTokens } : {}),
            ...(prof.summaryThresholdTokens !== undefined ? { summaryThresholdTokens: prof.summaryThresholdTokens } : {}),
          };
        });
        return {
          ok: true,
          revision: legacy.reload?.revision ?? '0',
          defaultRoute: legacy.config.defaultRoute ?? null,
          botRoutes: legacy.config.botRoutes ?? {},
          voiceCallRoute: legacy.config.scenarioRoutes?.voiceCall ?? null,
          botVoiceRoutes: legacy.config.botVoiceRoutes ?? {},
          profiles,
          canEditDefaultRoute: Boolean(legacy.canConfigureModel),
        };
      }
    } catch {
      // Fall through to empty summary if /local/model is also unavailable
    }
    return {
      ok: false,
      revision: '0',
      defaultRoute: null,
      botRoutes: {},
      voiceCallRoute: null,
      botVoiceRoutes: {},
      profiles: [],
      canEditDefaultRoute: false,
    };
  }
}

export function coerceRouteEffort(api: RokBotApi, profileId: string, effort: string | undefined, profiles: Array<{ id: string; efforts?: string[] }>): string {
  const validEfforts = new Set(profiles.find((p) => p.id === profileId)?.efforts ?? []);
  if (effort && (effort === 'default' || validEfforts.size === 0 || validEfforts.has(effort))) {
    return effort;
  }
  return 'default';
}

export async function setBotModelRoute(api: RokBotApi, agentId: string, body: SetBotModelRoute): Promise<SetBotModelRouteResponse> {
  try {
    const r = await api.transport.request<SetBotModelRouteResponse>({
      method: 'POST',
      path: `/local/agents/${encodeURIComponent(agentId)}/model`,
      body,
    });
    return r.data;
  } catch (err) {
    if (!isLegacyNotFoundError(err)) throw err;
    const legacy = await api.getModelConfig();
    if (!legacy?.ok || !legacy.config) throw err;
    const nextBotRoutes = { ...(legacy.config.botRoutes ?? {}) };
    let nextRoute: SetBotModelRouteResponse['route'] = null;
    if (body.profileId === null) {
      delete nextBotRoutes[agentId];
    } else {
      const existing = nextBotRoutes[agentId];
      const effort = api.coerceRouteEffort(
        body.profileId,
        body.effort ?? existing?.effort ?? 'default',
        legacy.config.profiles ?? [],
      );
      nextRoute = {
        profileId: body.profileId,
        effort: effort as NonNullable<SetBotModelRouteResponse['route']>['effort'],
        fallbacks: body.fallbacks ?? existing?.fallbacks ?? [],
      };
      nextBotRoutes[agentId] = nextRoute;
    }
    const isMemberScope = (legacy as { scope?: string }).scope === 'member';
    const saved = isMemberScope
      ? await api.transport
          .request<LocalModelResponse>({
            method: 'PUT',
            path: '/local/model',
            body: { botRoutes: nextBotRoutes },
          })
          .then((r) => r.data)
      : await api.updateModelConfig({
          ...legacy.config,
          botRoutes: nextBotRoutes,
          ...(legacy.routingMigrated === true ? { migrateLegacyRouting: true } : {}),
        });
    return {
      ok: Boolean(saved?.ok),
      agentId,
      applied: 'next_turn',
      wasBusy: false,
      route: nextRoute,
      revision: saved?.reload?.revision ?? legacy.reload?.revision ?? '0',
    };
  }
}

export async function setBotVoiceModelRoute(api: RokBotApi, agentId: string, body: SetBotVoiceModelRoute): Promise<SetBotVoiceModelRouteResponse> {
  try {
    const r = await api.transport.request<SetBotVoiceModelRouteResponse>({
      method: 'POST',
      path: `/local/agents/${encodeURIComponent(agentId)}/voice-model`,
      body,
    });
    return r.data;
  } catch (err) {
    if (!isLegacyNotFoundError(err)) throw err;
    const legacy = await api.getModelConfig();
    if (!legacy?.ok || !legacy.config) throw err;
    const nextBotVoiceRoutes = { ...(legacy.config.botVoiceRoutes ?? {}) };
    let nextRoute: SetBotVoiceModelRouteResponse['route'] = null;
    if (body.profileId === null) {
      delete nextBotVoiceRoutes[agentId];
    } else {
      const existing = nextBotVoiceRoutes[agentId];
      const effort = api.coerceRouteEffort(
        body.profileId,
        body.effort ?? existing?.effort ?? 'default',
        legacy.config.profiles ?? [],
      );
      nextRoute = {
        profileId: body.profileId,
        effort: effort as NonNullable<SetBotVoiceModelRouteResponse['route']>['effort'],
      };
      nextBotVoiceRoutes[agentId] = nextRoute;
    }
    const saved = await api.updateModelConfig({
      ...legacy.config,
      botVoiceRoutes: nextBotVoiceRoutes,
      ...(legacy.routingMigrated === true ? { migrateLegacyRouting: true } : {}),
    });
    return {
      ok: Boolean(saved?.ok),
      agentId,
      route: nextRoute,
      revision: saved?.reload?.revision ?? legacy.reload?.revision ?? '0',
    };
  }
}

export async function setVoiceCallModelRoute(api: RokBotApi, body: SetVoiceCallModelRoute): Promise<SetVoiceCallModelRouteResponse> {
  try {
    const r = await api.transport.request<SetVoiceCallModelRouteResponse>({
      method: 'POST',
      path: '/local/model/voice-call-route',
      body,
    });
    return r.data;
  } catch (err) {
    if (!isLegacyNotFoundError(err)) throw err;
    const legacy = await api.getModelConfig();
    if (!legacy?.ok || !legacy.config) throw err;
    const nextScenarioRoutes = { ...(legacy.config.scenarioRoutes ?? {}) };
    let nextRoute: SetVoiceCallModelRouteResponse['voiceCallRoute'] = null;
    if (body.profileId === null) {
      delete nextScenarioRoutes.voiceCall;
    } else {
      const existing = nextScenarioRoutes.voiceCall;
      const effort = api.coerceRouteEffort(
        body.profileId,
        body.effort ?? existing?.effort ?? 'default',
        legacy.config.profiles ?? [],
      );
      nextRoute = {
        profileId: body.profileId,
        effort: effort as NonNullable<SetVoiceCallModelRouteResponse['voiceCallRoute']>['effort'],
      };
      nextScenarioRoutes.voiceCall = nextRoute;
    }
    const saved = await api.updateModelConfig({
      ...legacy.config,
      scenarioRoutes: nextScenarioRoutes,
      ...(legacy.routingMigrated === true ? { migrateLegacyRouting: true } : {}),
    });
    return {
      ok: Boolean(saved?.ok),
      voiceCallRoute: nextRoute,
      revision: saved?.reload?.revision ?? legacy.reload?.revision ?? '0',
    };
  }
}

export async function setDefaultModelRoute(api: RokBotApi, body: SetDefaultModelRoute): Promise<SetDefaultModelRouteResponse> {
  try {
    const r = await api.transport.request<SetDefaultModelRouteResponse>({
      method: 'POST',
      path: '/local/model/default-route',
      body,
    });
    return r.data;
  } catch (err) {
    if (!isLegacyNotFoundError(err)) throw err;
    const legacy = await api.getModelConfig();
    if (!legacy?.ok || !legacy.config) throw err;
    let nextDefault: SetDefaultModelRouteResponse['defaultRoute'] = null;
    if (body.profileId !== null) {
      const existing = legacy.config.defaultRoute;
      const effort = api.coerceRouteEffort(
        body.profileId,
        body.effort ?? existing?.effort ?? 'default',
        legacy.config.profiles ?? [],
      );
      nextDefault = {
        profileId: body.profileId,
        effort: effort as NonNullable<SetDefaultModelRouteResponse['defaultRoute']>['effort'],
        fallbacks: existing?.fallbacks ?? [],
      };
    }
    const isMemberScope = (legacy as { scope?: string }).scope === 'member';
    const saved = isMemberScope
      ? await api.transport
          .request<LocalModelResponse>({
            method: 'PUT',
            path: '/local/model',
            body: { userDefaultRoute: nextDefault },
          })
          .then((r) => r.data)
      : await api.updateModelConfig({
          ...legacy.config,
          defaultRoute: nextDefault,
          ...(legacy.routingMigrated === true ? { migrateLegacyRouting: true } : {}),
        });
    return {
      ok: Boolean(saved?.ok),
      defaultRoute: nextDefault,
      revision: saved?.reload?.revision ?? legacy.reload?.revision ?? '0',
    };
  }
}

export async function getModelConfig(api: RokBotApi): Promise<LocalModelResponse> {
  try {
    const r = await api.transport.request<LocalModelResponse>({ method: 'GET', path: '/local/model' });
    return r.data;
  } catch (err) {
    if (!isLegacyNotFoundError(err)) throw err;
    return {
      ok: false,
      config: {
        version: 1,
        providers: [],
        profiles: [],
        defaultRoute: null,
        botRoutes: {},
        scenarioRoutes: {},
      },
      configured: false,
      needsModel: false,
      reload: {
        revision: '0',
        status: 'applied',
        error: null,
        updatedAt: new Date(0).toISOString(),
      },
      canConfigureModel: false,
    };
  }
}

export async function updateModelConfig(api: RokBotApi, config: ModelRoutingConfig & { migrateLegacyRouting?: boolean }): Promise<LocalModelResponse> {
  const r = await api.transport.request<LocalModelResponse>({
    method: 'PUT',
    path: '/local/model',
    body: config,
  });
  return r.data;
}

export async function fetchModelCatalog(api: RokBotApi, body: { providerId?: string; provider?: unknown }): Promise<ModelCatalogResponse> {
  const r = await api.transport.request<ModelCatalogResponse>({
    method: 'POST',
    path: '/local/model/catalog',
    body,
  });
  return r.data;
}

export async function testModelConfig(api: RokBotApi, body: Record<string, unknown>): Promise<ModelTestResponse> {
  const r = await api.transport.request<ModelTestResponse>({
    method: 'POST',
    path: '/local/model/test',
    body,
  });
  return r.data;
}

export async function forceModelReload(api: RokBotApi): Promise<unknown> {
  const r = await api.transport.request({ method: 'POST', path: '/local/model/reload/force', body: {} });
  return r.data;
}

export async function refreshModelOAuth(api: RokBotApi, params: {
    profileId?: string;
    providerId?: string;
    oauthAccountId?: string;
  }): Promise<{ ok: boolean; account?: Record<string, unknown> }> {
  const r = await api.transport.request<{ ok: boolean; account?: Record<string, unknown> }>({
    method: 'POST',
    path: '/local/model/oauth/refresh',
    body: params,
  });
  return r.data ?? { ok: true };
}

export async function getContextDetail(api: RokBotApi, agentId: string, includeItems = true, workerId?: string): Promise<ContextOverviewItem> {
  const qs = new URLSearchParams({
    includeItems: includeItems ? '1' : '0',
    category: 'all',
  });
  if (workerId) qs.set('workerId', workerId);
  const r = await api.transport.request<ContextOverviewItem>({
    method: 'GET',
    path: `/local/context/${encodeURIComponent(agentId)}?${qs.toString()}`,
  });
  return r.data;
}

export async function compactContext(api: RokBotApi, agentId: string, force = true, scope?: 'main' | 'workers' | 'all', resetIdleWorkers?: boolean): Promise<Record<string, unknown>> {
  const body: Record<string, unknown> = { force };
  if (scope) body.scope = scope;
  if (resetIdleWorkers !== undefined) body.resetIdleWorkers = resetIdleWorkers;
  const r = await api.transport.request<Record<string, unknown>>({
    method: 'POST',
    path: `/local/context/${encodeURIComponent(agentId)}/compact`,
    body,
  });
  return r.data;
}

export async function slimContext(api: RokBotApi, agentId: string, opts?: { keepRecentMessages?: number; archiveToSubagentHistory?: boolean }): Promise<Record<string, unknown>> {
  const r = await api.transport.request<Record<string, unknown>>({
    method: 'POST',
    path: `/local/context/${encodeURIComponent(agentId)}/slim`,
    body: opts ?? {},
  });
  return r.data;
}

export async function compactWorkerContext(api: RokBotApi, agentId: string, subagentId?: string): Promise<Record<string, unknown>> {
  const path = subagentId
    ? `/local/context/${encodeURIComponent(agentId)}/workers/${encodeURIComponent(subagentId)}/compact`
    : `/local/context/${encodeURIComponent(agentId)}/workers/compact`;
  const r = await api.transport.request<Record<string, unknown>>({
    method: 'POST',
    path,
    body: {},
  });
  return r.data;
}

export async function resetWorkerContext(api: RokBotApi, agentId: string, subagentId?: string): Promise<Record<string, unknown>> {
  const path = subagentId
    ? `/local/context/${encodeURIComponent(agentId)}/workers/${encodeURIComponent(subagentId)}/reset`
    : `/local/context/${encodeURIComponent(agentId)}/workers/reset`;
  const r = await api.transport.request<Record<string, unknown>>({
    method: 'POST',
    path,
    body: {},
  });
  return r.data;
}

export async function getAgentMemory(api: RokBotApi, agentId: string): Promise<BotMemoryResponse & { readOnly?: boolean; source?: string }> {
  const parsePayload = (d: Record<string, unknown>) => {
    const rawEntries = Array.isArray(d.entries) ? d.entries : Array.isArray(d.items) ? d.items : [];
    const entries: Array<BotMemoryEntry & { date?: string; title?: string }> = rawEntries
      .map((raw) => {
        const item = (raw ?? {}) as Record<string, unknown>;
        const contentStr = String(item.content ?? item.text ?? '');
        return {
          ...(typeof item.id === 'string' && item.id ? { id: item.id } : {}),
          ...(item.scope === 'agent' || item.scope === 'user'
            ? { scope: item.scope as 'agent' | 'user' }
            : {}),
          ...(typeof item.ownerId === 'string' ? { ownerId: item.ownerId } : {}),
          ...(typeof item.category === 'string' ? { category: item.category as BotMemoryEntry['category'] } : {}),
          ...(typeof item.status === 'string' ? { status: item.status as BotMemoryEntry['status'] } : {}),
          ...(typeof item.date === 'string' && item.date ? { date: item.date } : {}),
          ...(typeof item.title === 'string' && item.title ? { title: item.title } : {}),
          content: contentStr,
          ...(Array.isArray(item.tags) ? { tags: item.tags.filter((t): t is string => typeof t === 'string') } : {}),
          ...(typeof item.importance === 'number' ? { importance: item.importance } : {}),
          ...(typeof item.confidence === 'number' ? { confidence: item.confidence } : {}),
          ...(typeof item.pinned === 'boolean' ? { pinned: item.pinned } : {}),
          ...(typeof item.source === 'string' ? { source: item.source } : {}),
          ...(typeof item.evidenceCount === 'number' ? { evidenceCount: item.evidenceCount } : {}),
          ...(item.supersededBy === null || typeof item.supersededBy === 'string'
            ? { supersededBy: item.supersededBy }
            : {}),
          ...(typeof item.validAtMs === 'number' ? { validAtMs: item.validAtMs } : {}),
          ...(typeof item.invalidAtMs === 'number' ? { invalidAtMs: item.invalidAtMs } : {}),
          ...(typeof item.updatedAtMs === 'number' ? { updatedAtMs: item.updatedAtMs } : {}),
        };
      })
      .filter((item) => item.content.length > 0);
    const rawContent =
      typeof d.content === 'string'
        ? d.content
        : typeof d.memory === 'string'
          ? d.memory
          : typeof d.profile === 'string'
            ? d.profile
            : typeof d.markdown === 'string'
              ? d.markdown
              : '';
    const synthesized = rawContent;
    return {
      content: synthesized,
      entries,
      ...(typeof d.activeCount === 'number' ? { activeCount: d.activeCount } : {}),
      ...(typeof d.archivedCount === 'number' ? { archivedCount: d.archivedCount } : {}),
      ...(typeof d.learnEnabled === 'boolean' ? { learnEnabled: d.learnEnabled } : {}),
      ...(d.lastExtractedAtMs === null || typeof d.lastExtractedAtMs === 'number'
        ? { lastExtractedAtMs: d.lastExtractedAtMs }
        : {}),
      ...(d.lastDreamAtMs === null || typeof d.lastDreamAtMs === 'number'
        ? { lastDreamAtMs: d.lastDreamAtMs }
        : {}),
      ...(d.settings && typeof d.settings === 'object'
        ? { settings: d.settings as BotMemoryResponse['settings'] }
        : {}),
      updatedAtMs: (typeof d.updatedAtMs === 'number' ? d.updatedAtMs : null) as number | null,
    };
  };

  try {
    const r = await api.transport.request<Record<string, unknown>>({
      method: 'GET',
      path: `/local/agents/${encodeURIComponent(agentId)}/memory`,
    });
    return parsePayload((r.data ?? {}) as Record<string, unknown>);
  } catch (err) {
    const status = (err as { status?: number; statusCode?: number })?.status ?? (err as { statusCode?: number })?.statusCode;
    if (status !== 404 && status !== 405 && status !== 501) throw err;
  }

  try {
    const r2 = await api.transport.request<Record<string, unknown>>({
      method: 'GET',
      path: `/local/memory?agentId=${encodeURIComponent(agentId)}`,
    });
    return parsePayload((r2.data ?? {}) as Record<string, unknown>);
  } catch (err2) {
    const status2 = (err2 as { status?: number; statusCode?: number })?.status ?? (err2 as { statusCode?: number })?.statusCode;
    if (status2 !== 404 && status2 !== 405 && status2 !== 501) throw err2;
  }

  // Legacy Host fallback 1: try readMainAgentContext RPC if available
  try {
    const mainCtx = await api.transport.rpc<unknown>('readMainAgentContext', { id: agentId });
    const parsedMain = extractMemoryFromMainContext(mainCtx);
    if (parsedMain.content.trim().length > 0 || parsedMain.entries.length > 0) {
      return {
        content: parsedMain.content,
        entries: parsedMain.entries,
        updatedAtMs: null,
        readOnly: true,
        source: 'main_context_fallback',
      };
    }
  } catch {
    // Continue to context snapshot fallback
  }

  // Legacy Host fallback 2: extract memory sections from full context inspection
  try {
    const ctx = await api.transport.request<{
      items?: Array<{ category?: string; title?: string; content?: string; text?: string; preview?: string }>;
      context?: { items?: Array<{ category?: string; title?: string; content?: string; text?: string; preview?: string }> };
    }>({
      method: 'GET',
      path: `/local/context/${encodeURIComponent(agentId)}?includeItems=1&category=all`,
    });
    const ctxItems = Array.isArray(ctx.data?.items)
      ? ctx.data!.items
      : Array.isArray(ctx.data?.context?.items)
        ? ctx.data!.context!.items
        : [];
    const extracted = extractMemoryFromContextItems(ctxItems);
    if (extracted.trim().length > 0) {
      return { content: extracted, entries: [], updatedAtMs: null, readOnly: true, source: 'context_fallback' };
    }
  } catch {
    // Continue to workspace files fallback
  }

  // Legacy Host fallback 3: inspect workspace files for profile.md / memory.md
  try {
    const filesResp = await api.transport.request<{
      files?: Array<{ name?: string; path?: string }>;
      items?: Array<{ name?: string; path?: string }>;
    }>({
      method: 'GET',
      path: `/local/files?agentId=${encodeURIComponent(agentId)}`,
    });
    const fileList = Array.isArray(filesResp.data?.files)
      ? filesResp.data!.files
      : Array.isArray(filesResp.data?.items)
        ? filesResp.data!.items
        : [];
    const memFile = fileList.find((f) => {
      const fname = String(f?.name ?? f?.path ?? '').trim();
      return /(?:^|\/)(?:profile|memory|agent[_-]?memory|user[_-]?memory)\.md$/i.test(fname);
    });
    const targetName = memFile?.name ?? memFile?.path;
    if (targetName) {
      const contentResp = await api.transport.request<string | { content?: string }>({
        method: 'GET',
        path: `/local/files/content?agentId=${encodeURIComponent(agentId)}&name=${encodeURIComponent(targetName)}`,
        responseType: 'text',
      });
      const text =
        typeof contentResp.data === 'string'
          ? contentResp.data
          : typeof contentResp.data?.content === 'string'
            ? contentResp.data.content
            : '';
      if (text.trim().length > 0) {
        return { content: text, entries: [], updatedAtMs: null, readOnly: true, source: 'files_fallback' };
      }
    }
  } catch {
    // Ignore workspace files fallback errors
  }

  return { content: '', entries: [], updatedAtMs: null, readOnly: true, source: 'context_fallback' };
}

export async function updateAgentMemory(api: RokBotApi, agentId: string, body: { content: string }): Promise<BotMemoryResponse & { ok?: boolean }> {
  let r: { data?: Record<string, unknown> };
  try {
    r = await api.transport.request<Record<string, unknown>>({
      method: 'PUT',
      path: `/local/agents/${encodeURIComponent(agentId)}/memory`,
      body,
    });
  } catch (err) {
    const status = (err as { status?: number; statusCode?: number })?.status ?? (err as { statusCode?: number })?.statusCode;
    if (status === 404 || status === 405 || status === 501) {
      try {
        r = await api.transport.request<Record<string, unknown>>({
          method: 'PUT',
          path: '/local/memory',
          body: { agentId, ...body },
        });
      } catch (err2) {
        const status2 = (err2 as { status?: number; statusCode?: number })?.status ?? (err2 as { statusCode?: number })?.statusCode;
        if (status2 === 404 || status2 === 405 || status2 === 501) {
          throw new Error('当前连接的旧版 Host 暂不支持直接编辑 Bot 记忆，请升级 Host');
        }
        throw err2;
      }
    } else {
      throw err;
    }
  }
  const d = (r.data ?? {}) as Record<string, unknown>;
  return {
    ok: typeof d.ok === 'boolean' ? d.ok : true,
    content:
      typeof d.content === 'string'
        ? d.content
        : typeof d.memory === 'string'
          ? d.memory
          : body.content,
    entries: Array.isArray(d.entries) ? (d.entries as BotMemoryEntry[]) : [],
    updatedAtMs: typeof d.updatedAtMs === 'number' ? d.updatedAtMs : Date.now(),
  };
}

export async function getSuggestions(api: RokBotApi, body: {
    agentId: string;
    lastEntryId?: string;
    locale?: string;
    requestId?: string;
    prefetch?: boolean;
    recentMessages?: Array<{ role: string; text: string }>;
  }): Promise<SuggestionsResponse & { updatedAt?: string | null }> {
  const r = await api.transport.request<
    SuggestionsResponse & { updatedAt?: string | number | null }
  >({
    method: 'POST',
    path: '/local/suggestions',
    body,
  });
  const data = r.data;
  if (data && 'updatedAt' in data) {
    return { ...data, updatedAt: normalizeSuggestionUpdatedAt(data.updatedAt) };
  }
  return data as SuggestionsResponse;
}

export async function getInlineCompletion(api: RokBotApi, body: { agentId: string; text: string; locale?: string }, signal?: AbortSignal): Promise<InlineCompletionResponse> {
  const r = await api.transport.request<InlineCompletionResponse>({
    method: 'POST',
    path: '/local/suggestions/complete',
    body,
    signal,
  });
  return r.data;
}

export async function sendSuggestionFeedback(api: RokBotApi, body: {
    agentId: string;
    action: 'tap' | 'dismiss';
    text: string;
    shown: string[];
  }): Promise<void> {
  await api.transport.request({ method: 'POST', path: '/local/suggestions/feedback', body });
}

export async function getSuggestionsSettings(api: RokBotApi): Promise<SuggestionsSettings> {
  const r = await api.transport.request<
    Omit<SuggestionsSettings, 'updatedAt'> & { updatedAt?: string | number | null }
  >({
    method: 'GET',
    path: '/local/suggestions/settings',
  });
  return normalizeSuggestionsSettings(r.data);
}

export async function updateSuggestionsSettings(api: RokBotApi, patch: Partial<SuggestionsSettings>): Promise<SuggestionsSettings> {
  const r = await api.transport.request<
    Omit<SuggestionsSettings, 'updatedAt'> & { updatedAt?: string | number | null }
  >({
    method: 'PUT',
    path: '/local/suggestions/settings',
    body: patch,
  });
  return normalizeSuggestionsSettings(r.data);
}

export async function addQuickPhrase(api: RokBotApi, text: string): Promise<{ quickPhrases: QuickPhrase[]; updatedAt?: string | null }> {
  const r = await api.transport.request<{
    quickPhrases: QuickPhrase[];
    updatedAt?: string | number | null;
  }>({
    method: 'POST',
    path: '/local/suggestions/phrases',
    body: { text },
  });
  const { updatedAt, ...rest } = r.data;
  return {
    ...rest,
    ...('updatedAt' in r.data ? { updatedAt: normalizeSuggestionUpdatedAt(updatedAt) } : {}),
  };
}

export async function updateQuickPhrase(api: RokBotApi, id: string, text: string): Promise<{ quickPhrases: QuickPhrase[]; updatedAt?: string | null }> {
  const r = await api.transport.request<{
    quickPhrases: QuickPhrase[];
    updatedAt?: string | number | null;
  }>({
    method: 'PUT',
    path: `/local/suggestions/phrases/${encodeURIComponent(id)}`,
    body: { text },
  });
  const { updatedAt, ...rest } = r.data;
  return {
    ...rest,
    ...('updatedAt' in r.data ? { updatedAt: normalizeSuggestionUpdatedAt(updatedAt) } : {}),
  };
}

export async function deleteQuickPhrase(api: RokBotApi, id: string): Promise<{ quickPhrases: QuickPhrase[]; updatedAt?: string | null }> {
  const r = await api.transport.request<{
    quickPhrases: QuickPhrase[];
    updatedAt?: string | number | null;
  }>({
    method: 'DELETE',
    path: `/local/suggestions/phrases/${encodeURIComponent(id)}`,
  });
  const { updatedAt, ...rest } = r.data;
  return {
    ...rest,
    ...('updatedAt' in r.data ? { updatedAt: normalizeSuggestionUpdatedAt(updatedAt) } : {}),
  };
}

export async function reorderQuickPhrases(api: RokBotApi, ids: string[]): Promise<{ quickPhrases: QuickPhrase[]; updatedAt?: string | null }> {
  const r = await api.transport.request<{
    quickPhrases: QuickPhrase[];
    updatedAt?: string | number | null;
  }>({
    method: 'PUT',
    path: '/local/suggestions/phrases/reorder',
    body: { ids },
  });
  const { updatedAt, ...rest } = r.data;
  return {
    ...rest,
    ...('updatedAt' in r.data ? { updatedAt: normalizeSuggestionUpdatedAt(updatedAt) } : {}),
  };
}

export async function clearSuggestionHabits(api: RokBotApi): Promise<void> {
  await api.transport.request({ method: 'POST', path: '/local/suggestions/habits/clear', body: {} });
}

export async function listLibraryFiles(api: RokBotApi, agentId: string): Promise<LibraryListResponse> {
  const r = await api.transport.request<LibraryListResponse>({
    method: 'GET',
    path: `/local/files?agentId=${encodeURIComponent(agentId)}`,
  });
  return r.data;
}

export async function uploadLibraryFile(api: RokBotApi, body: {
    agentId: string;
    fileName: string;
    contentType?: string;
    base64: string;
  }): Promise<unknown> {
  const r = await api.transport.request({ method: 'POST', path: '/local/files', body, timeoutMs: 60_000 });
  return r.data;
}
