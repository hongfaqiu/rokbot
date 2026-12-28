import React from 'react';
import type { Lang } from '@/lib/i18n';
import type { ToastItem } from '@/stores/ui-store';
import { ChevronDown, ChevronUp, Plus, X } from 'lucide-react';
import type { AgentSummary, EffortLevel, RouteFallback } from '@rokbot/protocol';
import { bi } from '@/lib/i18n';
import { api } from '@/transport';
import { HostModelPicker } from '@/components/common/HostModelPicker';
import { ModelBrandIcon, resolveProfileBrandKey, formatShortContext } from '@/components/common/model-brand-icons';

export interface BotModelRoutingSubViewProps {
  activeProfile: { id: string; name: string; providerId: string; providerName: string; model: string; authType: "none" | "api-key" | "oauth"; accountLabel?: string | undefined; oauthStatus?: "error" | "expired" | "connected" | undefined; oauthExpiresAtMs?: number | undefined; efforts?: Array<"auto" | "none" | "default" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra" | "persistent"> | undefined; contextWindowTokens?: number | undefined; summaryThresholdTokens?: number | undefined; } | null;
  agent: AgentSummary;
  botEffort: "auto" | "none" | "default" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra" | "persistent";
  botFallbacks: Array<{ profileId: string; effort: "auto" | "none" | "default" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra" | "persistent"; order?: number | undefined; }>;
  botProfileId: string;
  handleRouteChange: (profileId: string, effortOverride?: EffortLevel, fallbacksOverride?: RouteFallback[]) => Promise<void>;
  isSubTabActive: boolean;
  lang: Lang;
  localSubView: "model" | "usage" | "context" | "persona" | null;
  modelUpdating: boolean;
  pushToast: (message: string, tone?: ToastItem["tone"], opts?: { durationMs?: number; action?: { label: string; onClick: () => void; }; }) => void;
  summaryDefaultProfileId: string;
  summaryProfiles: Array<{ id: string; name: string; providerId: string; providerName: string; model: string; authType: "none" | "api-key" | "oauth"; accountLabel?: string | undefined; oauthStatus?: "error" | "expired" | "connected" | undefined; oauthExpiresAtMs?: number | undefined; efforts?: Array<"auto" | "none" | "default" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra" | "persistent"> | undefined; contextWindowTokens?: number | undefined; summaryThresholdTokens?: number | undefined; }>;
  upsertAgent: (agent: AgentSummary) => void;
}

export const BotModelRoutingSubView: React.FC<BotModelRoutingSubViewProps> = ({
  activeProfile,
  agent,
  botEffort,
  botFallbacks,
  botProfileId,
  handleRouteChange,
  isSubTabActive,
  lang,
  localSubView,
  modelUpdating,
  pushToast,
  summaryDefaultProfileId,
  summaryProfiles,
  upsertAgent,
}) => (
  <>
        {!isSubTabActive && localSubView === 'model' && (
          <div data-testid="detail-model-subview" className="space-y-3.5">
            <div className="p-3.5 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] space-y-3">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-[12.5px] font-semibold text-[var(--rok-text-secondary)]">
                    {bi('专属模型路由', 'Model Route', lang)}
                  </label>
                  {activeProfile?.authType && activeProfile.authType !== 'none' && (
                    <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-secondary)]">
                      {activeProfile.authType === 'oauth' ? 'OAuth' : 'API Key'}
                    </span>
                  )}
                </div>

                <HostModelPicker
                  profiles={summaryProfiles}
                  value={botProfileId}
                  defaultProfileId={summaryDefaultProfileId || null}
                  allowInherit
                  testId="detail-model-select"
                  title={bi('选择 Bot 模型', 'Select Bot model', lang)}
                  ariaLabel={bi('专属模型路由', 'Model Route', lang)}
                  inheritLabel={bi('沿用默认路由', 'Follow default route', lang)}
                  disabled={modelUpdating}
                  size="md"
                  lang={lang}
                  onChange={(val) => void handleRouteChange(val)}
                  className="w-full"
                />

                {activeProfile && (
                  <div className="px-3 py-2.5 rounded-[12px] bg-[var(--rok-bg-surface-2)]/55 border border-[var(--rok-border-subtle)] flex items-center gap-2.5 min-w-0">
                    <ModelBrandIcon
                      brandKey={resolveProfileBrandKey(activeProfile, { name: activeProfile.providerName })}
                      fallbackLabel={activeProfile.name}
                      size={20}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[13px] font-semibold text-[var(--rok-text-primary)] truncate">
                          {activeProfile.name}
                        </span>
                        <span className="px-1.5 py-[1px] rounded-[6px] text-[10px] font-medium bg-[#4F46E5]/10 text-[#4F46E5] dark:bg-[#818CF8]/22 dark:text-[#C7D2FE] shrink-0">
                          {!botProfileId
                            ? bi('默认', 'Default', lang)
                            : formatShortContext(activeProfile.contextWindowTokens) ?? bi('专属', 'Custom', lang)}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-[var(--rok-text-muted)] truncate mt-0.5">
                        {activeProfile.providerName ? `${activeProfile.providerName} · ` : ''}
                        {activeProfile.model}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {(botProfileId || summaryDefaultProfileId) && (
                <div className="pt-3 border-t border-[var(--rok-border-subtle)] space-y-2">
                  <div className="text-[12px] font-medium text-[var(--rok-text-secondary)]">
                    {bi('推理强度', 'Reasoning Effort', lang)}
                  </div>
                  <div className="flex flex-nowrap items-center gap-1 p-1 rounded-[12px] bg-[var(--rok-bg-surface-2)] w-full overflow-x-auto rok-no-scrollbar">
                    {(
                      activeProfile?.efforts && activeProfile.efforts.length > 0
                        ? (activeProfile.efforts.includes('default')
                            ? activeProfile.efforts
                            : (['default', ...activeProfile.efforts] as EffortLevel[]))
                        : (['default', 'low', 'medium', 'high'] as EffortLevel[])
                    ).map((ef) => (
                      <button
                        key={ef}
                        type="button"
                        data-testid={`detail-model-effort-${ef}`}
                        disabled={modelUpdating}
                        onClick={() =>
                          void handleRouteChange(botProfileId || summaryDefaultProfileId, ef)
                        }
                        className={`flex-1 h-7 px-2.5 rounded-[9px] text-[11.5px] font-semibold whitespace-nowrap transition cursor-pointer ${
                          botEffort === ef
                            ? 'bg-[var(--rok-bg-card)] text-[var(--rok-text-primary)] shadow-xs'
                            : 'text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)]'
                        }`}
                      >
                        {ef === 'default'
                          ? bi('默认', 'Default', lang)
                          : ef === 'auto'
                            ? bi('自动', 'Auto', lang)
                            : ef === 'none'
                              ? bi('关闭', 'Off', lang)
                              : ef === 'minimal'
                                ? bi('极简', 'Minimal', lang)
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
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {(botProfileId || summaryDefaultProfileId) && (
                <div className="pt-3 border-t border-[var(--rok-border-subtle)] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[12px] font-medium text-[var(--rok-text-secondary)]">
                        {bi('次选回退模型', 'Fallback Models', lang)}
                      </span>
                      <span className="px-1.5 py-[1px] rounded-full text-[10px] font-semibold bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-muted)]">
                        {botFallbacks.length}/12
                      </span>
                    </div>
                    <button
                      type="button"
                      data-testid="detail-bot-fb-add"
                      disabled={modelUpdating || botFallbacks.length >= 12 || summaryProfiles.length === 0}
                      onClick={() => {
                        const basePrimary = botProfileId || summaryDefaultProfileId || summaryProfiles[0]?.id || '';
                        if (!basePrimary) return;
                        const used = new Set([basePrimary, ...botFallbacks.map((f) => f.profileId)]);
                        const candidate =
                          summaryProfiles.find((p) => !used.has(p.id)) ??
                          summaryProfiles[1] ??
                          summaryProfiles[0];
                        if (!candidate) return;
                        const nextFbs: RouteFallback[] = [
                          ...botFallbacks,
                          { profileId: candidate.id, effort: 'default', order: botFallbacks.length },
                        ];
                        void handleRouteChange(basePrimary, botEffort, nextFbs);
                      }}
                      className="inline-flex items-center gap-1 h-6 px-2 rounded-[8px] border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-surface-2)] hover:bg-[var(--rok-border)]/45 text-[11px] font-medium text-[var(--rok-text-primary)] cursor-pointer disabled:opacity-40"
                    >
                      <Plus className="w-3 h-3" />
                      {bi('添加', 'Add', lang)}
                    </button>
                  </div>

                  {botFallbacks.length === 0 ? (
                    <p className="text-[11px] text-[var(--rok-text-muted)] leading-relaxed">
                      {bi(
                        '主模型失败或无输出时，按顺序自动降级尝试次选回退模型（最多 12 个）。',
                        'When primary fails or outputs nothing, fallbacks run in order (up to 12).',
                        lang,
                      )}
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {botFallbacks.map((fb, idx) => (
                        <div
                          key={`${fb.profileId}-${idx}`}
                          data-testid={`detail-bot-fb-row-${idx}`}
                          className="p-2 rounded-[11px] bg-[var(--rok-bg-surface-2)]/60 border border-[var(--rok-border-subtle)] space-y-1.5"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="w-5 h-5 rounded-[6px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] text-[10.5px] font-semibold text-[var(--rok-text-secondary)] flex items-center justify-center shrink-0">
                              {idx + 1}
                            </span>
                            <div className="min-w-0 flex-1">
                              <HostModelPicker
                                profiles={summaryProfiles}
                                value={fb.profileId}
                                allowInherit={false}
                                size="pill"
                                disabled={modelUpdating}
                                lang={lang}
                                title={bi(`次选模型 ${idx + 1}`, `Fallback ${idx + 1}`, lang)}
                                onChange={(val) => {
                                  if (!val) return;
                                  const nextFbs = botFallbacks.map((item, i) =>
                                    i === idx ? { ...item, profileId: val } : item,
                                  );
                                  void handleRouteChange(botProfileId || summaryDefaultProfileId, botEffort, nextFbs);
                                }}
                                className="w-full"
                              />
                            </div>
                          </div>
                          <div className="flex items-center justify-between gap-1.5 pl-6">
                            <select
                              aria-label={bi(`次选 ${idx + 1} 推理强度`, `Fallback ${idx + 1} effort`, lang)}
                              value={fb.effort || 'default'}
                              disabled={modelUpdating}
                              onChange={(e) => {
                                const nextFbs = botFallbacks.map((item, i) =>
                                  i === idx ? { ...item, effort: e.target.value as EffortLevel } : item,
                                );
                                void handleRouteChange(botProfileId || summaryDefaultProfileId, botEffort, nextFbs);
                              }}
                              className="h-6 px-2 rounded-[7px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] text-[11px] text-[var(--rok-text-secondary)]"
                            >
                              {(() => {
                                const fbProfile = summaryProfiles.find((p) => p.id === fb.profileId);
                                const raw =
                                  fbProfile?.efforts && fbProfile.efforts.length > 0
                                    ? fbProfile.efforts
                                    : ['low', 'medium', 'high'];
                                const choices: EffortLevel[] = ['default'];
                                for (const item of raw) {
                                  if (item && !choices.includes(item as EffortLevel)) {
                                    choices.push(item as EffortLevel);
                                  }
                                }
                                if (fb.effort && !choices.includes(fb.effort as EffortLevel)) {
                                  choices.push(fb.effort as EffortLevel);
                                }
                                return choices.map((ef) => (
                                  <option key={ef} value={ef}>
                                    {ef === 'default'
                                      ? bi('默认强度', 'Default', lang)
                                      : ef === 'auto'
                                        ? bi('自动', 'Auto', lang)
                                        : ef === 'none'
                                          ? bi('关闭', 'Off', lang)
                                          : ef === 'minimal'
                                            ? bi('极简', 'Minimal', lang)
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
                            <div className="flex items-center gap-0.5 shrink-0">
                              <button
                                type="button"
                                disabled={modelUpdating || idx === 0}
                                title={bi('上移', 'Move up', lang)}
                                onClick={() => {
                                  const nextFbs = [...botFallbacks];
                                  [nextFbs[idx - 1], nextFbs[idx]] = [nextFbs[idx]!, nextFbs[idx - 1]!];
                                  void handleRouteChange(botProfileId || summaryDefaultProfileId, botEffort, nextFbs);
                                }}
                                className="w-6 h-6 rounded-[6px] flex items-center justify-center text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)] hover:bg-[var(--rok-bg-card)] cursor-pointer disabled:opacity-30"
                              >
                                <ChevronUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={modelUpdating || idx >= botFallbacks.length - 1}
                                title={bi('下移', 'Move down', lang)}
                                onClick={() => {
                                  const nextFbs = [...botFallbacks];
                                  [nextFbs[idx + 1], nextFbs[idx]] = [nextFbs[idx]!, nextFbs[idx + 1]!];
                                  void handleRouteChange(botProfileId || summaryDefaultProfileId, botEffort, nextFbs);
                                }}
                                className="w-6 h-6 rounded-[6px] flex items-center justify-center text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)] hover:bg-[var(--rok-bg-card)] cursor-pointer disabled:opacity-30"
                              >
                                <ChevronDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={modelUpdating}
                                title={bi('移除', 'Remove', lang)}
                                onClick={() => {
                                  const nextFbs = botFallbacks.filter((_, i) => i !== idx);
                                  void handleRouteChange(botProfileId || summaryDefaultProfileId, botEffort, nextFbs);
                                }}
                                className="w-6 h-6 rounded-[6px] flex items-center justify-center text-[var(--rok-text-muted)] hover:text-red-500 hover:bg-red-500/10 cursor-pointer disabled:opacity-30"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
            <div
              data-testid="detail-execution-mode-card"
              className="p-3.5 rounded-[14px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] space-y-2.5"
            >
              <div className="min-w-0">
                <div className="text-[13px] font-semibold text-[var(--rok-text-primary)]">
                  {bi('执行模式', 'Execution Mode', lang)}
                </div>
                <div className="text-[11.5px] text-[var(--rok-text-muted)] mt-0.5 leading-relaxed">
                  {bi(
                    '自适应（默认）在常规回合零额外开销，仅在长命令或并发任务时自动分叉并后台推进；单脑为严格串行单循环。',
                    'Adaptive (default) keeps zero overhead on normal turns and auto-forks or promotes background work when busy; Single runs strictly serially.',
                    lang,
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-1 p-1 rounded-[12px] bg-[var(--rok-bg-surface-2)]">
                {(
                  [
                    { id: 'inherit', zh: '跟随全局', en: 'Inherit' },
                    { id: 'adaptive', zh: '自适应', en: 'Adaptive' },
                    { id: 'single', zh: '单脑', en: 'Single' },
                  ] as const
                ).map((opt) => {
                  const rawExecMode = (agent.executionMode as string | undefined) ?? 'inherit';
                  const curExecMode = rawExecMode === 'frontdesk' ? 'adaptive' : rawExecMode;
                  const active = curExecMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`detail-execution-mode-${opt.id}`}
                      onClick={() =>
                        void api
                          .updateAgent(agent.id, { executionMode: opt.id })
                          .then((res) => {
                            const rawAgent = (res as { agent?: typeof agent } | null)?.agent;
                            const nextAgent =
                              rawAgent && typeof rawAgent === 'object' && 'id' in rawAgent
                                ? rawAgent
                                : { ...agent, executionMode: opt.id };
                            upsertAgent(nextAgent);
                            pushToast(
                              bi(`已切换执行模式：${opt.zh}`, `Execution mode set to ${opt.en}`, lang),
                              'success',
                            );
                          })
                          .catch((err) =>
                            pushToast(
                              err instanceof Error
                                ? err.message
                                : bi('更新执行模式失败', 'Failed to update execution mode', lang),
                              'danger',
                            ),
                          )
                      }
                      className={`flex-1 min-w-[64px] h-7 px-2 rounded-[9px] text-[11px] font-semibold cursor-pointer transition ${
                        active
                          ? 'bg-[var(--rok-bg-card)] text-[var(--rok-text-primary)] shadow-xs'
                          : 'text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)]'
                      }`}
                    >
                      {bi(opt.zh, opt.en, lang)}
                    </button>
                  );
                })}
              </div>
            </div>
            <p className="px-1 text-[11.5px] text-[var(--rok-text-muted)]">
              {bi('如要更换 Bot 头像或外观样式，请返回上一页点击头像。', 'To change Bot avatar or appearance style, go back and tap the avatar.', lang)}
            </p>
          </div>
        )}
  </>
);
