import React, { useEffect, useState } from 'react';
import { HostModelPicker, type HostModelCatalogItem } from '@/components/common/HostModelPicker';
import { displayModelName, favoriteModelKey, formatShortContext, loadFavoriteModels, ModelBrandIcon, resolveProfileBrandKey, toggleFavoriteModel } from '@/components/common/model-brand-icons';
import { enableModelProfileOnHost, fetchProviderCatalogBestEffort } from '@/lib/model-picker-actions';
import { CheckCircle2, ChevronDown, ChevronUp, ExternalLink, KeyRound, LayoutGrid, Loader2, Play, Plus, RefreshCw, Search, SlidersHorizontal, Star, X } from 'lucide-react';
import type { EffortLevel, ModelRoutingConfig, ModelSummaryProfile, RouteFallback, ScenarioKey } from '@rokbot/protocol';
import { bi } from '@/lib/i18n';
import { useRosterStore } from '@/stores/roster-store';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';
import { api } from '@/transport';
import { getDesktopBridge, openHostAdminUrl } from '@/transport/desktop-bridge';
import { ConnectorIconTile, resolveModelBrandKey } from '@/components/workspace/ConnectorIconTile';
import { RokBotLivingAvatar } from '@/components/common/LivingAvatar';

const SCENARIOS: Array<{ key: ScenarioKey; zh: string; en: string }> = [
  { key: 'suggestions', zh: '输入框建议', en: 'Input suggestions' },
  { key: 'summarization', zh: '上下文压缩', en: 'Context summarization' },
  { key: 'memoryExtraction', zh: '记忆提取', en: 'Memory extraction' },
  { key: 'autoReview', zh: '自动审核', en: 'Auto review' },
  { key: 'decisionGate', zh: '快速决策门控', en: 'Decision gate' },
  { key: 'subagent', zh: '子 Agent 执行', en: 'Subagent execution' },
  { key: 'automation', zh: '定时任务', en: 'Automations' },
  { key: 'proactive', zh: '主动互动', en: 'Proactive check-ins' },
  { key: 'voiceCall', zh: '语音通话', en: 'Voice call' },
  { key: 'computerUse', zh: '桌面操控 (CUA)', en: 'Computer use (CUA)' },
];

function isDecisionModelId(id: string): boolean {
  const bare = id.trim().toLowerCase().replace(/^[^/]+\//, '');
  return (
    bare.startsWith('gemini-decision') ||
    bare.includes('-decision-') ||
    bare.endsWith('-decision') ||
    bare.startsWith('omni-moderation') ||
    bare.startsWith('text-moderation') ||
    bare.includes('-moderation') ||
    bare === 'jev-latest' ||
    bare.startsWith('jev-') ||
    bare.includes('llama-guard') ||
    bare.includes('shieldgemma') ||
    bare.includes('rerank')
  );
}

export const ModelsSettingsPanel: React.FC = () => {
  const lang = useSessionStore((s) => s.lang);
  const activeAccount = useSessionStore((s) => s.activeAccount);
  const modelSummary = useSessionStore((s) => s.modelSummary);
  const loadModelSummary = useSessionStore((s) => s.loadModelSummary);
  const switchDefaultModelRoute = useSessionStore((s) => s.switchDefaultModelRoute);
  const switchBotModelRoute = useSessionStore((s) => s.switchBotModelRoute);
  const switchBotVoiceModelRoute = useSessionStore((s) => s.switchBotVoiceModelRoute);
  const agents = useRosterStore((s) => s.agents);
  const pushToast = useUiStore((s) => s.pushToast);

  const [config, setConfig] = useState<ModelRoutingConfig | null>(null);
  const [loading, setLoading] = useState(() => !modelSummary);
  const [canConfigure, setCanConfigure] = useState(true);
  const [adminPw, setAdminPw] = useState('');
  const [savingDefault, setSavingDefault] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testingProfileId, setTestingProfileId] = useState<string | null>(null);
  const [refreshingOAuthId, setRefreshingOAuthId] = useState<string | null>(null);
  const [profileLatency, setProfileLatency] = useState<Record<string, { ok: boolean; latencyMs?: number }>>({});
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [modelSearch, setModelSearch] = useState('');
  const [modelScope, setModelScope] = useState<'all' | 'fav' | string>('all');
  const [favoriteModels, setFavoriteModels] = useState<string[]>(() => loadFavoriteModels());
  const [catalogByProvider, setCatalogByProvider] = useState<Record<string, HostModelCatalogItem[]>>({});
  const [scenariosOpen, setScenariosOpen] = useState(false);
  const [botRoutesOpen, setBotRoutesOpen] = useState(false);
  const [savingBotId, setSavingBotId] = useState<string | null>(null);
  const scenariosInitRef = React.useRef(false);
  const fetchedCatalogProvsRef = React.useRef<Set<string>>(new Set());

  const isAdmin = activeAccount?.user?.role === 'admin';
  const hostUrl = activeAccount?.gatewayUrl ? activeAccount.gatewayUrl.replace(/\/+$/, '') : '';
  const adminPortalUrl = hostUrl ? `${hostUrl}/admin/` : '';

  const loadFullConfigBestEffort = () => {
    void api
      .getModelConfig()
      .then((res) => {
        setConfig(res.config);
        setCanConfigure(res.canConfigureModel ?? true);
        if (!scenariosInitRef.current && res.config?.scenarioRoutes && Object.keys(res.config.scenarioRoutes).length > 0) {
          scenariosInitRef.current = true;
          setScenariosOpen(true);
        }
      })
      .catch(() => undefined);
  };

  const load = () => {
    setLoading(true);
    void loadModelSummary()
      .then((summary) => {
        if (summary) {
          setLoading(false);
          if (summary.canEditDefaultRoute) {
            loadFullConfigBestEffort();
          }
          return;
        }
        return api
          .getModelConfig()
          .then((res) => {
            setConfig(res.config);
            setCanConfigure(res.canConfigureModel ?? true);
            if (!scenariosInitRef.current && res.config?.scenarioRoutes && Object.keys(res.config.scenarioRoutes).length > 0) {
              scenariosInitRef.current = true;
              setScenariosOpen(true);
            }
          })
          .catch(() => setCanConfigure(false))
          .finally(() => setLoading(false));
      });
  };

  useEffect(load, [loadModelSummary]);

  useEffect(() => {
    if (!config?.providers?.length) return;
    let cancelled = false;
    for (const prov of config.providers) {
      if (fetchedCatalogProvsRef.current.has(prov.id)) continue;
      fetchedCatalogProvsRef.current.add(prov.id);
      void fetchProviderCatalogBestEffort(prov.id, prov).then((items) => {
        if (cancelled || items.length === 0) return;
        setCatalogByProvider((prev) => ({ ...prev, [prov.id]: items }));
      });
    }
    return () => {
      cancelled = true;
    };
  }, [config?.providers]);

  const saveConfig = async (next: ModelRoutingConfig) => {
    try {
      const res = await api.updateModelConfig(next as ModelRoutingConfig);
      setConfig(res.config);
      pushToast(bi('模型配置已保存', 'Model configuration saved', lang), 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Save failed', 'danger');
    }
  };

  const handleStepUp = async (e: React.FormEvent) => {
    e.preventDefault();
    api.transport.setAdminPassword(adminPw);
    load();
  };

  const handleTestDefaultModel = async (profileId: string | undefined) => {
    if (!profileId) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testModelConfig({ profileId });
      const msg = res.ok
        ? bi(
            `默认模型响应正常（${res.latencyMs}ms）：${res.reply || res.model}`,
            `Default model OK (${res.latencyMs}ms): ${res.reply || res.model}`,
            lang,
          )
        : res.message || bi('模型测试未通过', 'Model test failed', lang);
      setTestResult({ ok: res.ok, text: msg });
      pushToast(msg, res.ok ? 'success' : 'warning');
    } catch (err) {
      const msg = err instanceof Error ? err.message : bi('测试默认模型失败', 'Default model test failed', lang);
      setTestResult({ ok: false, text: msg });
      pushToast(msg, 'danger');
    } finally {
      setTesting(false);
    }
  };

  const hostAdminCard = (
    <div
      data-testid="models-host-admin-note"
      className="p-4 rounded-[16px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] space-y-2.5"
    >
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="space-y-1 min-w-0 flex-1">
          <div className="text-[13px] font-semibold text-[var(--rok-text-primary)]">
            {bi('Host 管理后台（/admin/ → 模型与路由）', 'Host Admin Console (/admin/ -> Models & Routing)', lang)}
          </div>
          <p className="text-[12px] text-[var(--rok-text-muted)] leading-relaxed">
            {bi(
              '免费与本地模型预设、OAuth 服务商通道及 API Key 统一在 Host 管理后台（/admin/ → 模型与路由）中配置，客户端仅选择已配置档案。',
              'OAuth providers, free/local model presets, and API keys are configured in Host Admin (/admin/ -> Models & Routing). Clients select from configured profiles.',
              lang,
            )}
          </p>
        </div>
        {isAdmin && (getDesktopBridge() || adminPortalUrl) ? (
          <a
            data-testid="models-host-admin-link"
            href={adminPortalUrl || '#'}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              if (getDesktopBridge()) {
                e.preventDefault();
                void openHostAdminUrl(activeAccount?.gatewayUrl);
              }
            }}
            className="h-8 px-3.5 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 hover:opacity-90 transition"
          >
            <span>{bi('打开 Host 管理后台', 'Open Host Admin', lang)}</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        ) : (
          <span
            data-testid="models-host-admin-member-hint"
            className="text-[11.5px] text-[var(--rok-text-muted)] shrink-0"
          >
            {bi(
              '仅管理员可在 Host 管理后台配置服务商与密钥',
              'Admin access on Host is required to edit providers & keys',
              lang,
            )}
          </span>
        )}
      </div>
    </div>
  );

  if (!modelSummary && !config) {
    return (
      <div data-testid="settings-panel-models" className="space-y-4">
        {!loading && !canConfigure ? (
          <form
            onSubmit={handleStepUp}
            className="p-4 rounded-[18px] bg-[var(--rok-bg-card)] border border-[var(--rok-border)] space-y-3"
          >
            <div className="flex items-center gap-2 font-semibold text-sm">
              <KeyRound className="w-4 h-4 text-[var(--rok-warning)]" />
              <span>{bi('需要管理员密码以配置模型', 'Admin password required for model settings', lang)}</span>
            </div>
            <div className="flex gap-2">
              <input
                type="password"
                value={adminPw}
                onChange={(e) => setAdminPw(e.target.value)}
                placeholder={bi('输入管理员密码', 'Admin password', lang)}
                className="flex-1 h-9 px-3 rounded-[10px] bg-[var(--rok-bg-surface-2)] text-sm outline-none"
              />
              <button
                type="submit"
                className="h-9 px-4 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-xs font-semibold"
              >
                {bi('解锁', 'Unlock', lang)}
              </button>
            </div>
          </form>
        ) : (
          <div className="py-8 text-center text-sm text-[var(--rok-text-muted)]">
            {bi('加载模型配置…', 'Loading model configuration…', lang)}
          </div>
        )}
        {hostAdminCard}
      </div>
    );
  }

  const canEditDefault = modelSummary ? modelSummary.canEditDefaultRoute : (isAdmin || canConfigure);
  const providerById = new Map((config?.providers ?? []).map((pr) => [pr.id, pr]));

  const summaryProfiles: ModelSummaryProfile[] = modelSummary
    ? modelSummary.profiles
    : (config?.profiles ?? []).map((p) => {
        const prov = providerById.get(p.providerId);
        return {
          id: p.id,
          name: p.name,
          providerId: p.providerId,
          providerName: prov?.name ?? p.providerId,
          model: p.model,
          authType: prov?.authType ?? 'api-key',
          ...(p.efforts ? { efforts: p.efforts } : {}),
          ...(p.contextWindowTokens !== undefined ? { contextWindowTokens: p.contextWindowTokens } : {}),
          ...(p.summaryThresholdTokens !== undefined
            ? { summaryThresholdTokens: p.summaryThresholdTokens }
            : {}),
        };
      });

  const effectiveDefaultRoute = modelSummary
    ? modelSummary.defaultRoute
    : (config?.defaultRoute ?? null);

  const handleTestProfile = async (profileId: string) => {
    setTestingProfileId(profileId);
    try {
      const res = await api.testModelConfig({ profileId });
      setProfileLatency((prev) => ({
        ...prev,
        [profileId]: { ok: res.ok, latencyMs: res.latencyMs },
      }));
      if (profileId === effectiveDefaultRoute?.profileId) {
        const msg = res.ok
          ? bi(
              `默认模型响应正常（${res.latencyMs}ms）：${res.reply || res.model}`,
              `Default model OK (${res.latencyMs}ms): ${res.reply || res.model}`,
              lang,
            )
          : res.message || bi('模型测试未通过', 'Model test failed', lang);
        setTestResult({ ok: res.ok, text: msg });
      }
      pushToast(
        res.ok
          ? bi(`测试通过 (${res.latencyMs}ms)`, `Test OK (${res.latencyMs}ms)`, lang)
          : res.message || bi('测试未通过', 'Test failed', lang),
        res.ok ? 'success' : 'warning',
      );
    } catch (err) {
      setProfileLatency((prev) => ({ ...prev, [profileId]: { ok: false } }));
      pushToast(err instanceof Error ? err.message : bi('模型测试失败', 'Model test failed', lang), 'danger');
    } finally {
      setTestingProfileId(null);
    }
  };

  const handleRefreshOAuth = async (profileId: string, providerId?: string) => {
    if (!profileId || refreshingOAuthId) return;
    setRefreshingOAuthId(profileId);
    try {
      await api.refreshModelOAuth({ profileId, ...(providerId ? { providerId } : {}) });
      await loadModelSummary();
      if (canEditDefault) loadFullConfigBestEffort();
      pushToast(bi('OAuth 授权已刷新', 'OAuth credentials refreshed', lang), 'success');
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : bi('OAuth 刷新失败', 'OAuth refresh failed', lang),
        'danger',
      );
    } finally {
      setRefreshingOAuthId(null);
    }
  };

  const defaultProfile =
    summaryProfiles.find((p) => p.id === effectiveDefaultRoute?.profileId) ?? null;
  const defaultProvider = defaultProfile
    ? providerById.get(defaultProfile.providerId) ?? null
    : null;
  const heroBrandId = resolveModelBrandKey(
    defaultProvider?.name ?? defaultProfile?.providerName ?? defaultProfile?.name ?? 'AI',
    defaultProvider?.baseUrl,
    defaultProfile?.model,
  );
  const activeEffort = (effectiveDefaultRoute?.effort ?? 'default') as EffortLevel;
  const scenarioOverrideCount = config
    ? SCENARIOS.filter((sc) => Boolean(config.scenarioRoutes?.[sc.key]?.profileId)).length
    : 0;

  const q = modelSearch.trim().toLowerCase();

  const updateDefaultRoute = async (profileId: string | null, effort?: EffortLevel) => {
    if (!canEditDefault || savingDefault) return;
    setSavingDefault(true);
    try {
      if (modelSummary) {
        await switchDefaultModelRoute({
          profileId,
          ...(effort ? { effort } : effectiveDefaultRoute?.effort ? { effort: effectiveDefaultRoute.effort } : {}),
        });
        if (config) {
          setConfig({
            ...config,
            defaultRoute: profileId
              ? {
                  profileId,
                  effort: effort ?? config.defaultRoute?.effort ?? 'default',
                  fallbacks: config.defaultRoute?.fallbacks ?? [],
                }
              : null,
          });
        }
        pushToast(bi('默认模型已更新', 'Default model updated', lang), 'success');
      } else if (config) {
        await saveConfig({
          ...config,
          defaultRoute: profileId
            ? {
                profileId,
                effort: effort ?? config.defaultRoute?.effort ?? 'default',
                fallbacks: config.defaultRoute?.fallbacks ?? [],
              }
            : null,
        });
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Save failed', 'danger');
    } finally {
      setSavingDefault(false);
    }
  };

  const selectDefaultProfile = (profileId: string) => {
    void updateDefaultRoute(profileId || null);
  };

  const handleEnableModel = async (
    providerId: string,
    modelId: string,
    displayName: string,
    contextWindowTokens?: number,
  ): Promise<string | null> => {
    if (!canEditDefault) return null;
    try {
      const enabled = await enableModelProfileOnHost({
        providerId,
        modelId,
        displayName,
        contextWindowTokens,
        config,
        loadModelSummary,
      });
      setConfig(enabled.config);
      pushToast(bi(`已启用模型 ${displayName || modelId}`, `Enabled model ${displayName || modelId}`, lang), 'success');
      return enabled.profileId;
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('启用模型失败', 'Failed to enable model', lang), 'danger');
      return null;
    }
  };

  const favModelSet = new Set(favoriteModels);
  const allProvidersForFilter: Array<{ id: string; name: string; baseUrl: string; apiFormat: string; authType: string; profiles: ModelSummaryProfile[] }> = [];
  const seenFilterProv = new Set<string>();
  for (const prof of summaryProfiles) {
    if (seenFilterProv.has(prof.providerId)) continue;
    seenFilterProv.add(prof.providerId);
    const prov = providerById.get(prof.providerId);
    allProvidersForFilter.push({
      id: prof.providerId,
      name: prov?.name ?? prof.providerName ?? prof.providerId,
      baseUrl: prov?.baseUrl ?? '',
      apiFormat: prov?.apiFormat ?? '',
      authType: prof.authType ?? prov?.authType ?? 'api-key',
      profiles: [],
    });
  }

  // Group profiles cleanly by providerId (preserving provider order when config is available)
  const providerGroupsMap = new Map<
    string,
    { id: string; name: string; baseUrl: string; apiFormat: string; authType: string; profiles: ModelSummaryProfile[] }
  >();
  for (const prof of summaryProfiles) {
    if (modelScope !== 'all' && modelScope !== 'fav' && modelScope !== prof.providerId) {
      continue;
    }
    const fk = favoriteModelKey(prof.providerId, prof.model);
    if (modelScope === 'fav' && !favModelSet.has(fk)) {
      continue;
    }
    if (q && !`${prof.providerName} ${prof.name} ${prof.model}`.toLowerCase().includes(q)) {
      continue;
    }
    const prov = providerById.get(prof.providerId);
    const existing = providerGroupsMap.get(prof.providerId);
    if (existing) {
      existing.profiles.push(prof);
    } else {
      providerGroupsMap.set(prof.providerId, {
        id: prof.providerId,
        name: prov?.name ?? prof.providerName ?? prof.providerId,
        baseUrl: prov?.baseUrl ?? '',
        apiFormat: prov?.apiFormat ?? '',
        authType: prof.authType ?? prov?.authType ?? 'api-key',
        profiles: [prof],
      });
    }
  }
  const providerGroups = Array.from(providerGroupsMap.values());

  return (
    <div data-testid="settings-panel-models" className="space-y-4">
      {/* Member read-only notice */}
      {!canEditDefault && (
        <div
          data-testid="models-member-readonly-notice"
          className="px-3.5 py-2.5 rounded-[14px] bg-[var(--rok-bg-surface-2)]/80 border border-[var(--rok-border-subtle)] text-[12px] text-[var(--rok-text-secondary)]"
        >
          {bi(
            '当前为成员只读视图：你可以在对话中为单个 Bot 切换专属模型，全局默认路由与服务商配置仅管理员可修改。',
            'Read-only member view: you can quick-switch per-bot models in chat. Global default routes and providers are managed by an admin.',
            lang,
          )}
        </div>
      )}

      {/* 1. Hero Active Model Card */}
      <div
        data-testid="models-current-status"
        data-setting-item-id="models.default"
        className="p-4 rounded-[18px] bg-[var(--rok-bg-card)] border border-[var(--rok-border)] space-y-3"
      >
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <ConnectorIconTile
              id={heroBrandId}
              name={defaultProvider?.name ?? defaultProfile?.name ?? 'AI'}
              size="md"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11.5px] font-medium text-[var(--rok-text-muted)]">
                  {bi('当前默认模型', 'Current Default Model', lang)}
                </span>
                <span
                  className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full font-semibold ${
                    defaultProfile
                      ? 'bg-[var(--rok-success)]/12 text-[var(--rok-success)]'
                      : 'bg-[var(--rok-warning)]/12 text-[var(--rok-warning)]'
                  }`}
                >
                  {defaultProfile ? bi('已就绪', 'Active', lang) : bi('未指定', 'Unset', lang)}
                </span>
                {defaultProfile?.authType && defaultProfile.authType !== 'none' && (
                  <span
                    data-testid="models-default-auth-badge"
                    className={`text-[10.5px] px-1.5 py-0.5 rounded-full font-semibold ${
                      defaultProfile.authType === 'oauth' &&
                      (defaultProfile.oauthStatus === 'expired' || defaultProfile.oauthStatus === 'error')
                        ? 'bg-[var(--rok-danger)]/14 text-[var(--rok-danger)]'
                        : defaultProfile.authType === 'oauth'
                          ? 'bg-[var(--rok-success)]/14 text-[var(--rok-success)]'
                          : 'bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-muted)]'
                    }`}
                  >
                    {defaultProfile.authType === 'oauth'
                      ? defaultProfile.accountLabel
                        ? `OAuth · ${defaultProfile.accountLabel}`
                        : 'OAuth'
                      : 'API'}
                  </span>
                )}
                {defaultProfile?.authType === 'oauth' &&
                  (defaultProfile.oauthStatus === 'expired' || defaultProfile.oauthStatus === 'error') && (
                    <>
                      <span
                        data-testid="models-default-oauth-expired"
                        className="text-[10.5px] px-1.5 py-0.5 rounded-full font-semibold bg-[var(--rok-warning)]/18 text-[var(--rok-warning)]"
                      >
                        {defaultProfile.oauthStatus === 'error'
                          ? bi('授权异常', 'Error', lang)
                          : bi('已过期', 'Expired', lang)}
                      </span>
                      {isAdmin && adminPortalUrl && (
                        <a
                          data-testid="models-admin-reauth-link"
                          href={`${adminPortalUrl}#models`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[11px] font-semibold text-[var(--rok-text-primary)] hover:underline inline-flex items-center gap-0.5"
                        >
                          <span>{bi('前往后台续期', 'Re-auth in Admin', lang)}</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </>
                  )}
              </div>
              <div className="flex items-center gap-2 flex-wrap mt-0.5">
                <span className="text-[15px] font-semibold text-[var(--rok-text-primary)] truncate">
                  {defaultProfile
                    ? defaultProfile.name
                    : bi('尚未选择默认模型档案', 'No default profile selected', lang)}
                </span>
                {defaultProfile && (
                  <span className="px-2 py-0.5 rounded-md bg-[var(--rok-bg-surface-2)] font-mono text-[11px] text-[var(--rok-text-secondary)]">
                    {defaultProfile.model}
                  </span>
                )}
              </div>
              <div className="text-[11.5px] text-[var(--rok-text-muted)] truncate mt-0.5">
                {defaultProvider
                  ? `${defaultProvider.name} · ${defaultProvider.apiFormat}`
                  : defaultProfile
                    ? `${defaultProfile.providerName}`
                    : bi(
                        `共 ${summaryProfiles.length} 个已配置模型档案`,
                        `${summaryProfiles.length} configured profiles`,
                        lang,
                      )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {canEditDefault && defaultProfile?.authType === 'oauth' &&
              (defaultProfile.oauthStatus === 'expired' || defaultProfile.oauthStatus === 'error') && (
                <button
                  type="button"
                  data-testid="models-oauth-refresh-default"
                  disabled={refreshingOAuthId === defaultProfile.id}
                  onClick={() => void handleRefreshOAuth(defaultProfile.id, defaultProfile.providerId)}
                  className="h-8 px-3 rounded-full bg-[var(--rok-warning)]/18 hover:bg-[var(--rok-warning)]/28 text-[var(--rok-warning)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${
                      refreshingOAuthId === defaultProfile.id ? 'animate-spin' : ''
                    }`}
                  />
                  <span>{bi('刷新授权', 'Refresh', lang)}</span>
                </button>
              )}
            {canEditDefault && (
              <button
                type="button"
                data-testid="models-test-default-btn"
                disabled={testing || !defaultProfile}
                onClick={() => void handleTestDefaultModel(defaultProfile?.id)}
                className="h-7 px-2.5 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-surface-2)] hover:bg-[var(--rok-bg-card)] text-[var(--rok-text-primary)] text-[11.5px] font-medium flex items-center gap-1 cursor-pointer disabled:opacity-40 transition"
              >
                {testing ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />}
                <span>{testing ? bi('测试中…', 'Testing…', lang) : bi('测试', 'Test', lang)}</span>
              </button>
            )}
            <button
              type="button"
              data-testid="models-refresh-btn"
              title={bi('重载配置', 'Reload config', lang)}
              aria-label={bi('重载配置', 'Reload config', lang)}
              disabled={loading}
              onClick={() => {
                if (canEditDefault) {
                  void api.forceModelReload().catch(() => undefined).then(() => {
                    load();
                    pushToast(bi('已触发模型重载', 'Reload triggered', lang), 'info');
                  });
                } else {
                  load();
                }
              }}
              className="w-8 h-8 rounded-full border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-surface-2)] hover:bg-[var(--rok-bg-card)] flex items-center justify-center cursor-pointer disabled:opacity-60 transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[var(--rok-text-secondary)] ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Inline Reasoning Effort Pills */}
        {defaultProfile && (
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--rok-border-subtle)] flex-wrap">
            <span className="text-[12px] text-[var(--rok-text-secondary)] font-medium">
              {bi('推理强度', 'Reasoning effort', lang)}
            </span>
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-[var(--rok-bg-surface-2)] max-w-full overflow-x-auto rok-no-scrollbar">
              {(() => {
                const raw = defaultProfile.efforts && defaultProfile.efforts.length > 0
                  ? defaultProfile.efforts
                  : ['low', 'medium', 'high'];
                const choices: EffortLevel[] = ['default'];
                for (const item of raw) {
                  if (item && !choices.includes(item as EffortLevel)) {
                    choices.push(item as EffortLevel);
                  }
                }
                if (activeEffort && !choices.includes(activeEffort)) {
                  choices.push(activeEffort);
                }
                const labelOf = (ef: string) => {
                  switch (ef) {
                    case 'default': return bi('默认', 'Default', lang);
                    case 'auto': return bi('自动', 'Auto', lang);
                    case 'none': return bi('关闭', 'Off', lang);
                    case 'minimal': return bi('极低', 'Min', lang);
                    case 'low': return bi('低', 'Low', lang);
                    case 'medium': return bi('中', 'Med', lang);
                    case 'high': return bi('高', 'High', lang);
                    case 'xhigh': return bi('极高', 'XHigh', lang);
                    case 'max': return bi('最大', 'Max', lang);
                    case 'ultra': return bi('超高', 'Ultra', lang);
                    case 'persistent': return bi('持久', 'Persistent', lang);
                    default: return ef;
                  }
                };
                return choices.map((ef) => (
                  <button
                    key={ef}
                    type="button"
                    disabled={!canEditDefault || savingDefault}
                    onClick={() => void updateDefaultRoute(defaultProfile.id, ef)}
                    className={`h-6 px-2.5 rounded-full text-[11.5px] font-semibold whitespace-nowrap shrink-0 transition ${
                      canEditDefault ? 'cursor-pointer' : 'cursor-default'
                    } ${
                      activeEffort === ef
                        ? 'bg-[var(--rok-bg-card)] text-[var(--rok-text-primary)] shadow-xs'
                        : 'text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)]'
                    }`}
                  >
                    {labelOf(ef)}
                  </button>
                ));
              })()}
            </div>
          </div>
        )}

        {testResult && (
          <div
            data-testid="models-test-result"
            className={`px-3 py-2 rounded-[10px] text-xs flex items-center gap-2 ${
              testResult.ok
                ? 'bg-[var(--rok-success)]/10 text-[var(--rok-success)]'
                : 'bg-[var(--rok-danger)]/10 text-[var(--rok-danger)]'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{testResult.text}</span>
          </div>
        )}
      </div>

      {/* 1.5 Compact OAuth Quick-Connect Brand Cards (Magpie Style) */}
      {isAdmin && adminPortalUrl && (
        <div
          data-testid="models-oauth-compact-cards"
          className="p-3.5 rounded-[16px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-semibold text-[var(--rok-text-primary)]">
              OAuth
            </span>
            <button
              type="button"
              onClick={() => openHostAdminUrl(`${adminPortalUrl}#models`)}
              className="text-[11px] font-semibold text-[var(--rok-text-primary)] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
            >
              <span>{bi('管理', 'Manage', lang)}</span>
              <ExternalLink className="w-3 h-3" />
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {(
              [
                { id: 'openai', name: 'OpenAI', flow: 'PKCE' },
                { id: 'anthropic', name: 'Claude', flow: 'PKCE' },
                { id: 'google', name: 'Gemini', flow: 'PKCE' },
                { id: 'github-copilot', name: 'GitHub Copilot', flow: 'Device' },
                { id: 'qwen', name: 'Qwen', flow: 'OAuth' },
                { id: 'custom-oauth', name: bi('自定义', 'Custom', lang), flow: 'OAuth' },
              ] as const
            ).map((oauth) => (
              <button
                key={oauth.id}
                type="button"
                onClick={() => openHostAdminUrl(`${adminPortalUrl}#models`)}
                className="p-2 rounded-[12px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] hover:border-[var(--rok-border)] flex items-center gap-2 text-left cursor-pointer transition"
              >
                <ConnectorIconTile id={oauth.id} name={oauth.name} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="text-[12px] font-semibold text-[var(--rok-text-primary)] truncate">
                    {oauth.name}
                  </div>
                  <div className="text-[10px] text-[var(--rok-text-muted)]">
                    {oauth.flow}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 2. Provider-Grouped Interactive Model Cards + Synced Quick Selector */}
      <div className="space-y-2.5" data-setting-item-id="models.available">
        <div className="flex items-center justify-between gap-2 flex-wrap px-0.5">
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-semibold text-[var(--rok-text-primary)]">
              {bi('可用模型', 'Available Models', lang)}
            </span>
            <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-muted)] tabular-nums">
              {summaryProfiles.length}
            </span>
          </div>
          <HostModelPicker
            profiles={summaryProfiles}
            providers={config?.providers}
            value={effectiveDefaultRoute?.profileId ?? ''}
            defaultProfileId={effectiveDefaultRoute?.profileId ?? null}
            catalogModelsByProvider={catalogByProvider}
            size="pill"
            testId="models-default-route-select"
            ariaLabel={bi('已配置模型档案路由', 'Configured Model Profiles', lang)}
            emptyLabel={bi('未指定', 'None', lang)}
            disabled={!canEditDefault || savingDefault}
            lang={lang}
            onChange={(val) => selectDefaultProfile(val)}
            onEnableModel={
              canEditDefault && config
                ? async (pvId, mdId, disp, ctx) => {
                    const pid = await handleEnableModel(pvId, mdId, disp, ctx);
                    if (pid) selectDefaultProfile(pid);
                  }
                : undefined
            }
            className="h-8 max-w-[260px]"
          />
        </div>

        {summaryProfiles.length > 0 && (
          <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-[var(--rok-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={modelSearch}
                onChange={(e) => setModelSearch(e.target.value)}
                placeholder={bi('筛选，或输入任意模型 ID...', 'Filter, or enter any model ID...', lang)}
                className="w-full h-9 pl-8 pr-3 rounded-full bg-[var(--rok-bg-surface-2)] text-[13px] outline-none placeholder:text-[var(--rok-text-muted)]"
              />
            </div>
            <div className="flex items-center gap-1 overflow-x-auto rok-no-scrollbar shrink-0">
              <button
                type="button"
                aria-label={bi('全部服务商', 'All providers', lang)}
                onClick={() => setModelScope('all')}
                className={`h-8 w-8 rounded-[9px] inline-flex items-center justify-center shrink-0 cursor-pointer transition ${
                  modelScope === 'all'
                    ? 'bg-[#4F46E5]/12 text-[#4F46E5] dark:bg-[#818CF8]/22 dark:text-[#A5B4FC]'
                    : 'bg-[var(--rok-bg-surface-2)]/70 text-[var(--rok-text-secondary)] hover:bg-[var(--rok-bg-surface-2)]'
                }`}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
              <button
                type="button"
                aria-label={bi('收藏', 'Favorites', lang)}
                onClick={() => setModelScope('fav')}
                className={`h-8 w-8 rounded-[9px] inline-flex items-center justify-center shrink-0 cursor-pointer transition ${
                  modelScope === 'fav'
                    ? 'bg-[#4F46E5]/12 text-[#4F46E5] dark:bg-[#818CF8]/22 dark:text-[#A5B4FC]'
                    : 'bg-[var(--rok-bg-surface-2)]/70 text-[var(--rok-text-secondary)] hover:bg-[var(--rok-bg-surface-2)]'
                }`}
              >
                <Star className={`w-4 h-4 ${modelScope === 'fav' ? 'fill-current' : ''}`} />
              </button>
              {allProvidersForFilter.map((pf) => (
                <button
                  key={pf.id}
                  type="button"
                  title={pf.name}
                  aria-label={pf.name}
                  onClick={() => setModelScope(pf.id)}
                  className={`h-8 w-8 rounded-[9px] inline-flex items-center justify-center shrink-0 cursor-pointer transition ${
                    modelScope === pf.id
                      ? 'bg-[#4F46E5]/12 text-[#4F46E5] dark:bg-[#818CF8]/22 dark:text-[#A5B4FC]'
                      : 'bg-[var(--rok-bg-surface-2)]/70 text-[var(--rok-text-secondary)] hover:bg-[var(--rok-bg-surface-2)]'
                  }`}
                >
                  <ModelBrandIcon
                    brandKey={resolveModelBrandKey(pf.name, pf.baseUrl)}
                    fallbackLabel={pf.name}
                    size={16}
                  />
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-2.5">
          {providerGroups.length === 0 && (
            <div className="py-6 text-center text-[12.5px] text-[var(--rok-text-muted)] rounded-[14px] border border-dashed border-[var(--rok-border-subtle)]">
              {modelScope === 'fav'
                ? bi('暂无收藏模型，点击右侧星标收藏', 'No favorite models yet', lang)
                : bi('无匹配模型', 'No matching models', lang)}
            </div>
          )}
          {providerGroups.map((prov) => {
            const brandId = resolveModelBrandKey(prov.name, prov.baseUrl);
            return (
              <div
                key={prov.id}
                className="rounded-[16px] bg-[var(--rok-bg-card)] border border-[var(--rok-border)] overflow-hidden"
              >
                <div className="px-3.5 py-2.5 bg-[var(--rok-bg-paper)] border-b border-[var(--rok-border-subtle)] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <ModelBrandIcon brandKey={brandId} fallbackLabel={prov.name} size={18} />
                    <span className="text-[12.5px] font-semibold text-[var(--rok-text-primary)] truncate">
                      {prov.name}
                    </span>
                    {prov.apiFormat && (
                      <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-muted)] font-mono">
                        {prov.apiFormat}
                      </span>
                    )}
                    {prov.authType && prov.authType !== 'none' && (
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold ${
                          prov.authType === 'oauth'
                            ? 'bg-[var(--rok-success)]/14 text-[var(--rok-success)]'
                            : 'bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-muted)]'
                        }`}
                      >
                        {prov.authType === 'oauth' ? 'OAuth' : 'API'}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-[var(--rok-text-muted)] tabular-nums">
                    {prov.profiles.length}
                  </span>
                </div>
                <div className="divide-y divide-[var(--rok-border-subtle)]">
                  {prov.profiles.map((prof) => {
                    const isDecisionProf = isDecisionModelId(prof.model);
                    const isGateActive = Boolean(
                      isDecisionProf && config?.scenarioRoutes?.decisionGate?.profileId === prof.id,
                    );
                    const isActive = isDecisionProf
                      ? isGateActive
                      : prof.id === effectiveDefaultRoute?.profileId;
                    const lat = profileLatency[prof.id];
                    const isTestingThis = testingProfileId === prof.id;
                    const ctxLabel = formatShortContext(prof.contextWindowTokens);
                    const dispName = displayModelName(prof.name, prof.model, prov.name);
                    const fk = favoriteModelKey(prov.id, prof.model);
                    const isFav = favModelSet.has(fk);
                    const itemBrand = resolveProfileBrandKey(prof, { name: prov.name, baseUrl: prov.baseUrl });
                    return (
                      <div
                        key={prof.id}
                        className={`px-3.5 py-2.5 flex items-center justify-between gap-2 transition-colors ${
                          isActive
                            ? 'bg-[#4F46E5]/8 dark:bg-[#818CF8]/14'
                            : canEditDefault
                              ? 'hover:bg-[var(--rok-bg-surface-2)]/60'
                              : ''
                        }`}
                      >
                        <button
                          type="button"
                          disabled={!canEditDefault || savingDefault}
                          onClick={() => {
                            if (isDecisionProf && config) {
                              const nextSc = {
                                ...(config.scenarioRoutes ?? {}),
                                decisionGate: { profileId: prof.id, effort: 'default' as const },
                              };
                              void saveConfig({ ...config, scenarioRoutes: nextSc });
                              return;
                            }
                            selectDefaultProfile(prof.id);
                          }}
                          className={`flex items-center gap-2.5 min-w-0 flex-1 text-left ${
                            canEditDefault ? 'cursor-pointer' : 'cursor-default'
                          }`}
                        >
                          <ModelBrandIcon brandKey={itemBrand} fallbackLabel={dispName} size={18} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[13px] font-semibold text-[var(--rok-text-primary)] truncate">
                                {dispName}
                              </span>
                              {isDecisionProf ? (
                                <span className="text-[10.5px] px-1.5 py-[1px] rounded-[6px] font-medium bg-[#0EA5E9]/12 text-[#0284C7] dark:bg-[#38BDF8]/20 dark:text-[#7DD3FC]">
                                  {isGateActive ? bi('决策门控', 'Gate', lang) : 'DECISION'}
                                </span>
                              ) : (
                                <span className="text-[10.5px] px-1.5 py-[1px] rounded-[6px] font-medium bg-[#4F46E5]/10 text-[#4F46E5] dark:bg-[#818CF8]/22 dark:text-[#C7D2FE]">
                                  {isActive ? bi('默认', 'Default', lang) : ctxLabel ?? '128K'}
                                </span>
                              )}
                              <span className="text-[11px] font-mono text-[var(--rok-text-muted)] truncate">
                                {prof.model}
                              </span>
                              {prof.authType === 'oauth' && (
                                <span
                                  data-testid={`models-profile-oauth-${prof.id}`}
                                  className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold ${
                                    prof.oauthStatus === 'expired' || prof.oauthStatus === 'error'
                                      ? 'bg-[var(--rok-danger)]/14 text-[var(--rok-danger)]'
                                      : 'bg-[var(--rok-success)]/14 text-[var(--rok-success)]'
                                  }`}
                                >
                                  {prof.accountLabel ? `OAuth · ${prof.accountLabel}` : 'OAuth'}
                                </span>
                              )}
                              {prof.authType === 'oauth' &&
                                (prof.oauthStatus === 'expired' || prof.oauthStatus === 'error') && (
                                  <span
                                    data-testid={`models-profile-expired-${prof.id}`}
                                    className="text-[10px] px-1.5 py-0.5 rounded-full font-semibold bg-[var(--rok-warning)]/18 text-[var(--rok-warning)]"
                                  >
                                    {prof.oauthStatus === 'error'
                                      ? bi('授权异常', 'Error', lang)
                                      : bi('已过期', 'Expired', lang)}
                                  </span>
                                )}
                            </div>
                          </div>
                        </button>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {lat && (
                            <span
                              className={`text-[10.5px] px-1.5 py-0.5 rounded font-medium tabular-nums ${
                                lat.ok
                                  ? 'bg-[var(--rok-success)]/12 text-[var(--rok-success)]'
                                  : 'bg-[var(--rok-danger)]/12 text-[var(--rok-danger)]'
                              }`}
                            >
                              {lat.ok ? `${lat.latencyMs ?? 0}ms` : bi('失败', 'Err', lang)}
                            </span>
                          )}
                          {canEditDefault &&
                            prof.authType === 'oauth' &&
                            (prof.oauthStatus === 'expired' || prof.oauthStatus === 'error') && (
                              <button
                                type="button"
                                data-testid={`models-oauth-refresh-${prof.id}`}
                                disabled={refreshingOAuthId === prof.id}
                                onClick={() => void handleRefreshOAuth(prof.id, prof.providerId)}
                                className="h-6 px-2.5 rounded-full bg-[var(--rok-warning)]/18 hover:bg-[var(--rok-warning)]/28 text-[var(--rok-warning)] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <RefreshCw
                                  className={`w-3 h-3 ${
                                    refreshingOAuthId === prof.id ? 'animate-spin' : ''
                                  }`}
                                />
                                <span>{bi('刷新', 'Refresh', lang)}</span>
                              </button>
                            )}
                          {canEditDefault && (
                            <button
                              type="button"
                              disabled={isTestingThis}
                              onClick={() => void handleTestProfile(prof.id)}
                              className="h-6 px-2.5 rounded-full bg-[var(--rok-bg-surface-2)] hover:bg-[var(--rok-border)] text-[11px] font-medium text-[var(--rok-text-secondary)] cursor-pointer disabled:opacity-50"
                            >
                              {isTestingThis ? '…' : bi('测试', 'Test', lang)}
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={isFav ? bi('取消收藏', 'Unfavorite', lang) : bi('收藏', 'Favorite', lang)}
                            aria-pressed={isFav}
                            onClick={() => setFavoriteModels(toggleFavoriteModel(fk))}
                            className={`w-6 h-6 rounded-[6px] inline-flex items-center justify-center cursor-pointer transition ${
                              isFav
                                ? 'text-[#F59E0B]'
                                : 'text-[var(--rok-text-muted)] opacity-50 hover:opacity-100'
                            }`}
                          >
                            <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-current' : ''}`} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 3. Collapsible 6 Scenario Routes (when full config is accessible to admin) */}
      {config && canEditDefault && (
        <div
          data-testid="models-scenario-routes"
          className="rounded-[16px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] overflow-hidden"
        >
          <button
            type="button"
            onClick={() => setScenariosOpen((o) => !o)}
            className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left cursor-pointer hover:bg-[var(--rok-bg-surface-2)]/50 transition"
          >
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--rok-text-muted)]" />
              <span className="text-[13px] font-semibold text-[var(--rok-text-primary)]">
                {bi('场景专属路由', 'Scenario Routes', lang)}
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-muted)]">
                {scenarioOverrideCount > 0
                  ? bi(`${scenarioOverrideCount} 项自定义`, `${scenarioOverrideCount} custom`, lang)
                  : bi('全部沿用默认', 'All default', lang)}
              </span>
            </div>
            <ChevronDown
              className={`w-4 h-4 text-[var(--rok-text-muted)] transition-transform duration-200 ${
                scenariosOpen ? 'rotate-180' : ''
              }`}
            />
          </button>
          <div className="rok-accordion" data-open={scenariosOpen ? 'true' : 'false'}>
            <div className="rok-accordion-inner">
              <div className="px-4 pb-3.5 pt-1 grid grid-cols-1 sm:grid-cols-2 gap-2.5 border-t border-[var(--rok-border-subtle)]">
                {SCENARIOS.map((sc) => {
                  const cur = config.scenarioRoutes?.[sc.key]?.profileId ?? '';
                  const isVoiceCallScenario = sc.key === 'voiceCall';
                  return (
                    <div
                      key={sc.key}
                      className="p-2.5 rounded-[12px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] space-y-1.5"
                    >
                      <span className="block text-[12px] font-medium text-[var(--rok-text-secondary)]">
                        {bi(sc.zh, sc.en, lang)}
                      </span>
                      {isVoiceCallScenario && (
                        <span className="block text-[10.5px] leading-snug text-[var(--rok-text-muted)]">
                          {bi(
                            '未设置时默认跟随各 Bot 自身模型；通话时作为低延迟前台，复杂操作异步派单给主线程。',
                            'Defaults to each Bot’s own model when unset; runs as a fast spoken frontdesk that dispatches tasks to the main thread.',
                            lang,
                          )}
                        </span>
                      )}
                      <HostModelPicker
                        profiles={summaryProfiles}
                        providers={config.providers}
                        value={cur}
                        defaultProfileId={effectiveDefaultRoute?.profileId ?? null}
                        allowInherit
                        inheritLabel={
                          isVoiceCallScenario
                            ? bi('跟随 Bot 模型', 'Follow Bot model', lang)
                            : bi('沿用默认路由', 'Follow default route', lang)
                        }
                        catalogModelsByProvider={catalogByProvider}
                        allowedModalities={sc.key === 'decisionGate' ? ['decision', 'chat'] : undefined}
                        size="sm"
                        testId={`scenario-route-${sc.key}`}
                        title={bi(`选择「${sc.zh}」模型`, `Model for ${sc.en}`, lang)}
                        lang={lang}
                        onChange={(val) => {
                          const nextSc = { ...(config.scenarioRoutes ?? {}) };
                          if (!val) delete nextSc[sc.key];
                          else nextSc[sc.key] = { profileId: val, effort: 'default' };
                          void saveConfig({ ...config, scenarioRoutes: nextSc });
                        }}
                        onEnableModel={
                          canEditDefault
                            ? async (pvId, mdId, disp, ctx) => {
                                const pid = await handleEnableModel(pvId, mdId, disp, ctx);
                                if (pid) {
                                  const nextSc = { ...(config.scenarioRoutes ?? {}) };
                                  nextSc[sc.key] = { profileId: pid, effort: 'default' };
                                  void saveConfig({ ...config, scenarioRoutes: nextSc });
                                }
                              }
                            : undefined
                        }
                        className="w-full"
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 4. Collapsible Per-Bot Model Routing Management */}
      {(() => {
        const configurableBots = agents.filter((a) => !a.isGroup);
        if (configurableBots.length === 0) return null;
        const botRoutesMap = modelSummary?.botRoutes ?? config?.botRoutes ?? {};
        const botVoiceRoutesMap = modelSummary?.botVoiceRoutes ?? config?.botVoiceRoutes ?? {};
        const globalVoiceProfileId =
          modelSummary?.voiceCallRoute?.profileId ?? config?.scenarioRoutes?.voiceCall?.profileId ?? '';
        const botOverrideCount = configurableBots.filter(
          (b) => Boolean(botRoutesMap[b.id]?.profileId || botVoiceRoutesMap[b.id]?.profileId),
        ).length;
        const handleSwitchBotVoice = async (botId: string, nextProfileId: string | null) => {
          if (savingBotId) return;
          setSavingBotId(botId);
          try {
            await switchBotVoiceModelRoute(botId, { profileId: nextProfileId });
            if (config) {
              const nextBotVoiceRoutes = { ...(config.botVoiceRoutes ?? {}) };
              if (!nextProfileId) delete nextBotVoiceRoutes[botId];
              else {
                nextBotVoiceRoutes[botId] = {
                  profileId: nextProfileId,
                  effort: nextBotVoiceRoutes[botId]?.effort ?? 'default',
                };
              }
              setConfig({ ...config, botVoiceRoutes: nextBotVoiceRoutes });
            }
            pushToast(
              nextProfileId
                ? bi('已更新语音通话模型，下一句生效', 'Voice call model updated for next turn', lang)
                : bi('已恢复跟随 Bot/全局通话模型', 'Voice call model reset to inherit', lang),
              'success',
            );
          } catch (err) {
            pushToast(err instanceof Error ? err.message : bi('切换失败', 'Switch failed', lang), 'danger');
          } finally {
            setSavingBotId(null);
          }
        };
        const handleSwitchBot = async (
          botId: string,
          nextProfileId: string | null,
          nextFallbacksOverride?: RouteFallback[],
        ) => {
          if (savingBotId) return;
          setSavingBotId(botId);
          try {
            const existingRoute = botRoutesMap[botId];
            const preservedFallbacks = nextProfileId
              ? (nextFallbacksOverride ?? existingRoute?.fallbacks ?? []).slice(0, 12).map((fb, idx) => ({
                  profileId: fb.profileId,
                  effort: (fb.effort || 'default') as EffortLevel,
                  order: idx,
                }))
              : [];
            const res = await switchBotModelRoute(botId, {
              profileId: nextProfileId,
              ...(nextProfileId
                ? {
                    effort: existingRoute?.effort ?? 'default',
                    fallbacks: preservedFallbacks,
                  }
                : {}),
            });
            if (config) {
              const nextBotRoutes = { ...(config.botRoutes ?? {}) };
              if (!nextProfileId) delete nextBotRoutes[botId];
              else {
                nextBotRoutes[botId] = {
                  profileId: nextProfileId,
                  effort: existingRoute?.effort ?? nextBotRoutes[botId]?.effort ?? 'default',
                  fallbacks: preservedFallbacks,
                };
              }
              setConfig({ ...config, botRoutes: nextBotRoutes });
            }
            pushToast(
              nextFallbacksOverride !== undefined
                ? bi('次选回退模型已更新', 'Fallback models updated', lang)
                : res.applied === 'next_turn'
                  ? bi('已应用，下一轮对话生效', 'Applied for next turn', lang)
                  : bi('已更新 Bot 模型', 'Bot model updated', lang),
              'success',
            );
          } catch (err) {
            pushToast(err instanceof Error ? err.message : bi('切换失败', 'Switch failed', lang), 'danger');
          } finally {
            setSavingBotId(null);
          }
        };
        return (
          <div
            data-testid="models-per-bot-section"
            data-setting-item-id="models.per-bot"
            className="rounded-[16px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] overflow-hidden"
          >
            <button
              type="button"
              data-testid="models-per-bot-toggle"
              onClick={() => setBotRoutesOpen((o) => !o)}
              className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left cursor-pointer hover:bg-[var(--rok-bg-surface-2)]/50 transition"
            >
              <div className="flex items-center gap-2">
                <span className="text-[13px] font-semibold text-[var(--rok-text-primary)]">
                  {bi('Bot 专属模型', 'Per-Bot Models', lang)}
                </span>
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-muted)]">
                  {botOverrideCount > 0
                    ? bi(`${botOverrideCount} 个专属`, `${botOverrideCount} custom`, lang)
                    : bi('全部跟随默认', 'All default', lang)}
                </span>
              </div>
              <ChevronDown
                className={`w-4 h-4 text-[var(--rok-text-muted)] transition-transform duration-200 ${
                  botRoutesOpen ? 'rotate-180' : ''
                }`}
              />
            </button>
            <div className="rok-accordion" data-open={botRoutesOpen ? 'true' : 'false'}>
              <div className="rok-accordion-inner">
                <div className="px-3 pb-3 pt-2 border-t border-[var(--rok-border-subtle)] space-y-2">
                  {configurableBots.map((bot) => {
                    const curRoute = botRoutesMap[bot.id];
                    const curPid = curRoute?.profileId ?? '';
                    const curFallbacks: RouteFallback[] = Array.isArray(curRoute?.fallbacks)
                      ? curRoute.fallbacks
                      : [];
                    const isCustom = Boolean(curPid);
                    const ext = bot as { avatarStyle?: string; avatarShape?: string; avatarColor?: string };
                    return (
                      <div
                        key={bot.id}
                        className="px-2.5 py-2 rounded-[12px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] space-y-2"
                      >
                        <div className="flex items-center gap-2">
                          <RokBotLivingAvatar
                            id={bot.id}
                            name={bot.name}
                            avatarStyle={ext.avatarStyle}
                            avatarShape={ext.avatarShape}
                            avatarColor={ext.avatarColor}
                            avatarUrl={bot.avatarUrl}
                            avatarDataUrl={bot.avatarDataUrl}
                            size={28}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[12.5px] font-semibold text-[var(--rok-text-primary)] truncate">
                                {bot.name || bot.id}
                              </span>
                              <span
                                className={`text-[9.5px] px-1.5 py-0 rounded-full font-semibold shrink-0 ${
                                  isCustom
                                    ? 'bg-[var(--rok-accent)]/12 text-[var(--rok-text-primary)]'
                                    : 'bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-muted)]'
                                }`}
                              >
                                {isCustom ? bi('专属', 'Custom', lang) : bi('默认', 'Default', lang)}
                              </span>
                              {curFallbacks.length > 0 && (
                                <span className="text-[9.5px] px-1.5 py-0 rounded-full font-semibold bg-[#4F46E5]/10 text-[#4F46E5] dark:bg-[#818CF8]/22 dark:text-[#C7D2FE] shrink-0">
                                  {bi(`${curFallbacks.length} 次选`, `${curFallbacks.length} FB`, lang)}
                                </span>
                              )}
                            </div>
                          </div>
                          <HostModelPicker
                            profiles={summaryProfiles}
                            providers={config?.providers}
                            value={curPid}
                            defaultProfileId={effectiveDefaultRoute?.profileId ?? null}
                            allowInherit
                            inheritLabel={bi('沿用默认路由', 'Follow default route', lang)}
                            catalogModelsByProvider={catalogByProvider}
                            size="pill"
                            testId={`models-bot-route-select-${bot.id}`}
                            title={bi(`选择 ${bot.name || bot.id} 模型`, `Model for ${bot.name || bot.id}`, lang)}
                            disabled={savingBotId === bot.id}
                            lang={lang}
                            onChange={(val) => void handleSwitchBot(bot.id, val || null)}
                            onEnableModel={
                              canEditDefault && config
                                ? async (pvId, mdId, disp, ctx) => {
                                    const pid = await handleEnableModel(pvId, mdId, disp, ctx);
                                    if (pid) void handleSwitchBot(bot.id, pid);
                                  }
                                : undefined
                            }
                            className="max-w-[175px] rounded-lg"
                          />
                          {curFallbacks.length < 12 && summaryProfiles.length > 0 && (
                            <button
                              type="button"
                              disabled={savingBotId === bot.id}
                              onClick={() => {
                                const basePrimary = curPid || effectiveDefaultRoute?.profileId || summaryProfiles[0]?.id || '';
                                if (!basePrimary) return;
                                const used = new Set([basePrimary, ...curFallbacks.map((f) => f.profileId)]);
                                const cand =
                                  summaryProfiles.find((p) => !used.has(p.id)) ??
                                  summaryProfiles[1] ??
                                  summaryProfiles[0];
                                if (!cand) return;
                                void handleSwitchBot(bot.id, basePrimary, [
                                  ...curFallbacks,
                                  { profileId: cand.id, effort: 'default', order: curFallbacks.length },
                                ]);
                              }}
                              className="h-7 px-1.5 rounded-lg bg-[var(--rok-bg-surface-2)] hover:bg-[var(--rok-border)] text-[10.5px] font-medium text-[var(--rok-text-secondary)] shrink-0 cursor-pointer disabled:opacity-40 inline-flex items-center gap-0.5"
                              title={bi('添加次选回退模型', 'Add fallback model', lang)}
                            >
                              <Plus className="w-3 h-3" />
                              {bi('次选', 'FB', lang)}
                            </button>
                          )}
                          {isCustom && (
                            <button
                              type="button"
                              disabled={savingBotId === bot.id}
                              onClick={() => void handleSwitchBot(bot.id, null)}
                              className="h-7 px-2 rounded-lg bg-[var(--rok-bg-surface-2)] hover:bg-[var(--rok-border)] text-[10.5px] font-medium text-[var(--rok-text-secondary)] shrink-0 cursor-pointer disabled:opacity-50"
                            >
                              {bi('重置', 'Reset', lang)}
                            </button>
                          )}
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--rok-border-subtle)]/60">
                          <span className="text-[11px] text-[var(--rok-text-muted)] pl-1">
                            {bi('语音通话模型', 'Voice call model', lang)}
                          </span>
                          <HostModelPicker
                            profiles={summaryProfiles}
                            providers={config?.providers}
                            value={botVoiceRoutesMap[bot.id]?.profileId ?? ''}
                            defaultProfileId={curPid || globalVoiceProfileId || effectiveDefaultRoute?.profileId || null}
                            allowInherit
                            inheritLabel={
                              globalVoiceProfileId
                                ? bi('跟随全局通话模型', 'Follow global voice model', lang)
                                : bi('跟随 Bot 模型', 'Follow Bot model', lang)
                            }
                            catalogModelsByProvider={catalogByProvider}
                            size="pill"
                            testId={`models-bot-voice-route-select-${bot.id}`}
                            title={bi(`选择 ${bot.name || bot.id} 语音通话模型`, `Voice call model for ${bot.name || bot.id}`, lang)}
                            disabled={savingBotId === bot.id}
                            lang={lang}
                            onChange={(val) => void handleSwitchBotVoice(bot.id, val || null)}
                            className="max-w-[195px] rounded-lg"
                          />
                        </div>
                        {isCustom && curFallbacks.length > 0 && (
                          <div className="ml-8 pl-2.5 border-l-2 border-[var(--rok-border-subtle)] space-y-1.5">
                            {curFallbacks.map((fb, idx) => (
                              <div key={`${fb.profileId}-${idx}`} className="flex items-center gap-1.5">
                                <span className="text-[10px] font-semibold text-[var(--rok-text-muted)] w-8 shrink-0">
                                  {bi(`次${idx + 1}`, `FB${idx + 1}`, lang)}
                                </span>
                                <div className="min-w-0 flex-1">
                                  <HostModelPicker
                                    profiles={summaryProfiles}
                                    providers={config?.providers}
                                    value={fb.profileId}
                                    allowInherit={false}
                                    catalogModelsByProvider={catalogByProvider}
                                    size="pill"
                                    disabled={savingBotId === bot.id}
                                    lang={lang}
                                    onChange={(val) => {
                                      if (!val) return;
                                      const next = curFallbacks.map((item, i) =>
                                        i === idx ? { ...item, profileId: val } : item,
                                      );
                                      void handleSwitchBot(bot.id, curPid, next);
                                    }}
                                    className="w-full rounded-lg"
                                  />
                                </div>
                                <select
                                  value={fb.effort || 'default'}
                                  disabled={savingBotId === bot.id}
                                  onChange={(e) => {
                                    const next = curFallbacks.map((item, i) =>
                                      i === idx ? { ...item, effort: e.target.value as EffortLevel } : item,
                                    );
                                    void handleSwitchBot(bot.id, curPid, next);
                                  }}
                                  className="h-6 px-1.5 rounded-md bg-[var(--rok-bg-surface-2)] border border-[var(--rok-border-subtle)] text-[10.5px] text-[var(--rok-text-secondary)] shrink-0"
                                >
                                  {(() => {
                                    const fbProf = summaryProfiles.find((p) => p.id === fb.profileId);
                                    const raw = fbProf?.efforts && fbProf.efforts.length > 0
                                      ? fbProf.efforts
                                      : ['low', 'medium', 'high'];
                                    const opts: string[] = ['default'];
                                    for (const e of raw) if (e && !opts.includes(e)) opts.push(e);
                                    const cur = fb.effort || 'default';
                                    if (!opts.includes(cur)) opts.push(cur);
                                    return opts.map((ef) => (
                                      <option key={ef} value={ef}>
                                        {ef === 'default'
                                          ? bi('默认', 'Def', lang)
                                          : ef === 'none'
                                            ? bi('关闭', 'Off', lang)
                                            : ef === 'minimal'
                                              ? bi('极低', 'Min', lang)
                                              : ef === 'low'
                                                ? bi('低', 'Low', lang)
                                                : ef === 'medium'
                                                  ? bi('中', 'Med', lang)
                                                  : ef === 'high'
                                                    ? bi('高', 'High', lang)
                                                    : ef === 'xhigh'
                                                      ? bi('极高', 'XHigh', lang)
                                                      : ef === 'max'
                                                        ? bi('最大', 'Max', lang)
                                                        : ef === 'ultra'
                                                          ? bi('超高', 'Ultra', lang)
                                                          : ef === 'persistent'
                                                            ? bi('持久', 'Persistent', lang)
                                                            : ef}
                                      </option>
                                    ));
                                  })()}
                                </select>
                                <button
                                  type="button"
                                  disabled={savingBotId === bot.id || idx === 0}
                                  onClick={() => {
                                    const next = [...curFallbacks];
                                    [next[idx - 1], next[idx]] = [next[idx]!, next[idx - 1]!];
                                    void handleSwitchBot(bot.id, curPid, next);
                                  }}
                                  className="w-5 h-5 rounded flex items-center justify-center text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)] cursor-pointer disabled:opacity-30"
                                >
                                  <ChevronUp className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={savingBotId === bot.id || idx >= curFallbacks.length - 1}
                                  onClick={() => {
                                    const next = [...curFallbacks];
                                    [next[idx + 1], next[idx]] = [next[idx]!, next[idx + 1]!];
                                    void handleSwitchBot(bot.id, curPid, next);
                                  }}
                                  className="w-5 h-5 rounded flex items-center justify-center text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)] cursor-pointer disabled:opacity-30"
                                >
                                  <ChevronDown className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={savingBotId === bot.id}
                                  onClick={() => {
                                    const next = curFallbacks.filter((_, i) => i !== idx);
                                    void handleSwitchBot(bot.id, curPid, next);
                                  }}
                                  className="w-5 h-5 rounded flex items-center justify-center text-[var(--rok-text-muted)] hover:text-red-500 cursor-pointer disabled:opacity-30"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 5. Host Admin Console note */}
      {hostAdminCard}
    </div>
  );
};
