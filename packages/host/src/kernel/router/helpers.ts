import type { EffortLevel, ModelProfile, ModelProvider, ScenarioKey, SyncedModelEntry } from '@rokbot/protocol';
import { isOpenRouterBaseUrl } from '../model-catalog.js';
import { mergeProviderHeaders, resolveCommonProviderDefaultHeaders } from '../provider-catalog.js';
import { resolveModelCapabilities } from '../providers/model-policy.js';
import type { LlmProvider } from '../providers/types.js';

export function isDefaultFourEffortSeed(efforts?: readonly string[]): boolean {
  if (!efforts || efforts.length === 0) return true;
  const nonDefault = efforts.filter((e) => e !== 'default');
  return (
    nonDefault.length === 3 &&
    nonDefault.includes('low') &&
    nonDefault.includes('medium') &&
    nonDefault.includes('high')
  );
}

export function resolveEffectiveProfileEfforts(
  profile: Pick<ModelProfile, 'model' | 'efforts' | 'effortsMode'>,
  syncedList?: readonly SyncedModelEntry[],
): EffortLevel[] {
  if (profile.effortsMode === 'manual' && profile.efforts && profile.efforts.length > 0) {
    return profile.efforts;
  }
  const modelLower = profile.model.toLowerCase();
  const liveHit = Array.isArray(syncedList)
    ? syncedList.find((m) => m && typeof m.id === 'string' && m.id.toLowerCase() === modelLower)
    : undefined;
  const inferred =
    liveHit?.efforts && liveHit.efforts.length > 0
      ? liveHit.efforts
      : resolveModelCapabilities(profile.model).efforts;
  const existing = profile.efforts ?? [];
  const existingNonDefault: string[] = existing.filter((e) => e !== 'default');
  if (
    inferred &&
    inferred.length > 0 &&
    (existing.length === 0 ||
      isDefaultFourEffortSeed(existing) ||
      inferred.some((e: string) => e !== 'default' && !existingNonDefault.includes(e)))
  ) {
    const merged: EffortLevel[] = ['default'];
    for (const e of inferred) {
      if (e !== 'default' && !merged.includes(e as EffortLevel)) {
        merged.push(e as EffortLevel);
      }
    }
    return merged;
  }
  return existing.length > 0 ? existing : ['default', 'low', 'medium', 'high'];
}

export const OBSERVED_CEILING_TTL_MS = 6 * 60 * 60 * 1000;

export const OBSERVED_PERSIST_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const MAX_OBSERVED_CEILINGS = 256;

export const MAX_ROUTE_COOLDOWN_MS = 5 * 60 * 1000;

export const MAX_ADAPTATIONS = 256;

export const OBSERVED_CEILINGS_SCOPE = 'model_observed_ceilings';

export function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    timer.unref?.();
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function configuredContextLimits(profile: {
  contextWindowTokens?: number;
  summaryThresholdTokens?: number;
  contextMode?: 'auto' | 'manual';
}): { contextWindowTokens?: number; summaryThresholdTokens?: number } {
  const { contextWindowTokens: window, summaryThresholdTokens: threshold } = profile;
  const hasWindow = window !== undefined && window > 0;
  const hasThreshold =
    threshold !== undefined && (threshold > 0 || (hasWindow && profile.contextMode !== 'auto'));
  return {
    ...(hasWindow ? { contextWindowTokens: window } : {}),
    ...(hasThreshold ? { summaryThresholdTokens: threshold } : {}),
  };
}

export function normalizeApiKeyInput(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  let cleaned = raw.trim();
  if (!cleaned) return undefined;
  cleaned = cleaned.replace(/^bearer\s+/i, '').trim();
  return cleaned || undefined;
}

export function normalizeOpenRouterBaseUrl(baseUrl: string): string {
  if (!isOpenRouterBaseUrl(baseUrl)) return baseUrl;
  try {
    const u = new URL(baseUrl);
    if (u.protocol === 'http:') u.protocol = 'https:';
    if (u.hostname.toLowerCase() === 'www.openrouter.ai') u.hostname = 'openrouter.ai';
    return u.toString().replace(/\/+$/, '');
  } catch {
    return baseUrl.replace(/^http:\/\//i, 'https://').replace(/\/+$/, '');
  }
}

export function maskApiKeyPreview(key?: string): string | undefined {
  if (!key || typeof key !== 'string') return undefined;
  const trimmed = key.trim();
  if (!trimmed) return undefined;
  if (trimmed.length <= 8) return '****';
  return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
}

export function resolveActiveProviderCredentials(provCfg: ModelProvider): {
  apiKey?: string;
  apiFormat: 'openai' | 'openai-responses' | 'anthropic';
  baseUrl: string;
  headers?: Record<string, string>;
  activeKeyId?: string;
} {
  const keys = Array.isArray(provCfg.apiKeys) ? provCfg.apiKeys : [];
  const activeEntry =
    keys.find((k) => k && k.active !== false && Boolean(normalizeApiKeyInput(k.apiKey))) ??
    keys.find((k) => k && Boolean(normalizeApiKeyInput(k.apiKey)));
  const apiKey = normalizeApiKeyInput(activeEntry?.apiKey) ?? normalizeApiKeyInput(provCfg.apiKey);
  const isOR = isOpenRouterBaseUrl(provCfg.baseUrl) || isOpenRouterBaseUrl(provCfg.extraEndpoints?.openai);
  const proto = activeEntry?.protocol && activeEntry.protocol !== 'any' ? activeEntry.protocol : undefined;
  let apiFormat: 'openai' | 'openai-responses' | 'anthropic' = provCfg.apiFormat;
  let baseUrl = provCfg.baseUrl;
  if (proto === 'anthropic') {
    apiFormat = 'anthropic';
    baseUrl = provCfg.extraEndpoints?.anthropic || (isOR ? 'https://openrouter.ai/api' : provCfg.baseUrl);
  } else if (proto === 'openai-responses') {
    apiFormat = 'openai-responses';
    baseUrl = provCfg.extraEndpoints?.['openai-responses'] || provCfg.baseUrl;
  } else if (proto === 'openai') {
    apiFormat = 'openai';
    baseUrl = provCfg.extraEndpoints?.openai || provCfg.baseUrl;
  }
  if (isOR || isOpenRouterBaseUrl(baseUrl)) {
    baseUrl = normalizeOpenRouterBaseUrl(baseUrl);
  }
  const catalogDefaults = resolveCommonProviderDefaultHeaders(baseUrl, [
    provCfg.baseUrl,
    provCfg.extraEndpoints?.openai,
  ]);
  if (isOR || isOpenRouterBaseUrl(baseUrl)) {
    catalogDefaults['HTTP-Referer'] ??= 'https://rokbot.dev';
    catalogDefaults['X-Title'] ??= 'RokBot';
  }
  const mergedHeaders = mergeProviderHeaders(catalogDefaults, provCfg.headers);
  return {
    ...(apiKey ? { apiKey } : {}),
    apiFormat,
    baseUrl,
    ...(Object.keys(mergedHeaders).length > 0 ? { headers: mergedHeaders } : {}),
    ...(activeEntry?.id ? { activeKeyId: activeEntry.id } : {}),
  };
}

export interface ObservedCeilingEntry {
  contextWindowTokens: number;
  summaryThresholdTokens: number;
  observedAt: number;
  confirmCount: number;
  persisted: boolean;
}

export function candidateAdaptationKey(apiFormat: string, baseUrl: string, model: string): string {
  return `${apiFormat}\n${baseUrl}\n${model}`;
}

export interface ResolvedCandidate {
  providerId: string;
  profileId: string;
  model: string;
  effort: string;
  efforts?: readonly string[];
  contextWindowTokens: number;
  summaryThresholdTokens: number;
  supportsVision?: boolean;
  inputModalities?: string[];
  provider: LlmProvider;
  providerConfig?: ModelProvider;
}

export interface TurnRouteSnapshot {
  agentId: string;
  scenario?: ScenarioKey;
  revision: number;
  orderedItems: { profileId: string; effort: string }[];
}

export interface RoutingLogEntry {
  atMs: number;
  agentId: string;
  scenario?: string;
  profileId: string;
  providerId: string;
  model: string;
  attempt: number;
  ok: boolean;
  label?: string | null;
  latencyMs?: number;
  error?: string;
}
