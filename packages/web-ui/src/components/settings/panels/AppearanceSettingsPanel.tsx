import React from 'react';
import { Check } from 'lucide-react';
import { BOT_AVATAR_STYLES, type BotAvatarStyleId } from '@rokbot/design-tokens';
import { LanguageSelect } from '@/components/common/LanguageSelect';
import { bi } from '@/lib/i18n';
import { triggerHaptic } from '@/lib/sounds';
import type { AppearanceMode } from '@/lib/theme';
import { useRosterStore } from '@/stores/roster-store';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';
import { api } from '@/transport';
import { getDesktopBridge } from '@/transport/desktop-bridge';
import { RokBotLivingAvatar } from '@/components/common/LivingAvatar';
import { RokBotSwitch } from '@/components/common/RokBotSwitch';

export const AppearanceSettingsPanel: React.FC = () => {
  const lang = useSessionStore((s) => s.lang);
  const appearance = useSessionStore((s) => s.appearance);
  const localeMode = useSessionStore((s) => s.localeMode);
  const hapticsEnabled = useSessionStore((s) => s.hapticsEnabled);
  const hostSettings = useSessionStore((s) => s.hostSettings);
  const setAppearance = useSessionStore((s) => s.setAppearance);
  const setLocaleMode = useSessionStore((s) => s.setLocaleMode);
  const setHapticsEnabled = useSessionStore((s) => s.setHapticsEnabled);
  const updateHostSettings = useSessionStore((s) => s.updateHostSettings);
  const listArrangement = useRosterStore((s) => s.listArrangement);
  const setListArrangement = useRosterStore((s) => s.setListArrangement);
  const selectedAgentId = useRosterStore((s) => s.selectedAgentId);
  const agents = useRosterStore((s) => s.agents);
  const defaultBotAvatarStyle = useUiStore((s) => s.defaultBotAvatarStyle);
  const setDefaultBotAvatarStyle = useUiStore((s) => s.setDefaultBotAvatarStyle);
  const pushToast = useUiStore((s) => s.pushToast);

  const isDesktop = Boolean(getDesktopBridge());
  const selectedAgent = agents.find((a) => a.id === selectedAgentId) ?? null;

  const styleCards: Array<{
    key: string;
    styleId: BotAvatarStyleId;
    nameZh: string;
    nameEn: string;
    subZh: string;
    subEn: string;
    accent: string;
    isDefault?: boolean;
  }> = BOT_AVATAR_STYLES.map((st) => ({
    key: st.id,
    styleId: st.id,
    nameZh: st.nameZh,
    nameEn: st.nameEn,
    subZh: st.subtitleZh,
    subEn: st.subtitleEn,
    accent: st.accent,
    isDefault: st.default,
  }));

  const handleSelectBotStyle = (_choiceKey: string, styleId: BotAvatarStyleId) => {
    const nonGroupAgents = useRosterStore.getState().agents.filter((a) => !a.isGroup);
    const hasMismatch = nonGroupAgents.some(
      (a) => (a as { avatarStyle?: string }).avatarStyle !== styleId,
    );
    if (styleId === defaultBotAvatarStyle && !hasMismatch) return;
    setDefaultBotAvatarStyle(styleId);
    useRosterStore.setState((s) => ({
      agents: s.agents.map((a) => (a.isGroup ? a : ({ ...a, avatarStyle: styleId } as typeof a))),
    }));
    void updateHostSettings({ defaultBotAvatarStyle: styleId }).catch(() => undefined);
    const targets =
      nonGroupAgents.length > 0
        ? nonGroupAgents
        : selectedAgent && !selectedAgent.isGroup
          ? [selectedAgent]
          : [];
    if (targets.length > 0) {
      void Promise.allSettled(
        targets.map((a) => api.setAgentAvatarStyle(a.id, styleId)),
      ).then((results) => {
        const fulfilled = results.filter(
          (r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof api.setAgentAvatarStyle>>> =>
            r.status === 'fulfilled',
        );
        if (fulfilled.length > 0) {
          useRosterStore.setState((s) => {
            const byId = new Map(
              fulfilled
                .map((r) => r.value)
                .filter((ag): ag is NonNullable<typeof ag> => Boolean(ag && ag.id))
                .map((ag) => [ag.id, ag]),
            );
            if (byId.size === 0) return s;
            return {
              agents: s.agents.map((a) => byId.get(a.id) ?? a),
            };
          });
        } else {
          pushToast(
            bi('Bot 图标风格同步到 Host 失败', 'Failed to sync Bot icon style to Host', lang),
            'danger',
          );
        }
      });
    }
    pushToast(bi('Bot 图标风格已更新', 'Bot icon style updated', lang), 'success');
  };

  const activeStyleKey = defaultBotAvatarStyle;

  return (
    <div data-testid="settings-panel-appearance" className="space-y-5">
      {/* 1. 外观与语言 */}
      <section className="space-y-2">
        <div className="text-[12px] font-medium text-[var(--rok-text-muted)]">
          {bi('外观与语言', 'Appearance & Language', lang)}
        </div>
        <div className="p-4 rounded-[16px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] space-y-3.5">
          <div className="space-y-2" data-setting-item-id="appearance.theme">
            <span className="text-[13.5px] font-medium block">{bi('外观主题', 'Appearance', lang)}</span>
            <div className="grid grid-cols-3 gap-2.5">
              {(
                [
                  { mode: 'light' as AppearanceMode, zh: '浅色', en: 'Light' },
                  { mode: 'dark' as AppearanceMode, zh: '深色', en: 'Dark' },
                  { mode: 'auto' as AppearanceMode, zh: '跟随系统', en: 'System' },
                ] as const
              ).map(({ mode: m, zh, en }) => {
                const selected = appearance === m;
                return (
                  <button
                    key={m}
                    type="button"
                    data-testid={`settings-theme-${m}`}
                    aria-pressed={selected}
                    onClick={() => setAppearance(m)}
                    className={`p-2 rounded-[14px] border text-left cursor-pointer transition flex flex-col gap-2 ${
                      selected
                        ? 'border-[var(--rok-accent)] bg-[var(--rok-bg-card)] ring-1 ring-[var(--rok-accent)]'
                        : 'border-[var(--rok-border-subtle)] bg-[var(--rok-bg-card)] hover:border-[var(--rok-border)]'
                    }`}
                  >
                    <div
                      data-testid={`appearance-preview-card-${m}`}
                      className="relative h-14 rounded-[10px] overflow-hidden border border-[var(--rok-border-subtle)]"
                    >
                      {m === 'auto' ? (
                        <div className="h-full w-full grid grid-cols-2">
                          <div className="bg-[#F8FAFC] p-1.5 flex flex-col justify-between">
                            <div className="w-8 h-2 rounded-full bg-[#E2E8F0]" />
                            <div className="self-end w-7 h-2 rounded-full bg-[#2563EB]" />
                          </div>
                          <div className="bg-[#0F172A] p-1.5 flex flex-col justify-between">
                            <div className="w-8 h-2 rounded-full bg-[#334155]" />
                            <div className="self-end w-7 h-2 rounded-full bg-[#3B82F6]" />
                          </div>
                        </div>
                      ) : (
                        <div
                          className={`h-full w-full p-2 flex flex-col justify-between ${
                            m === 'dark' ? 'bg-[#0F172A]' : 'bg-[#F8FAFC]'
                          }`}
                        >
                          <div
                            className={`w-12 h-2.5 rounded-full ${
                              m === 'dark' ? 'bg-[#334155]' : 'bg-[#E2E8F0]'
                            }`}
                          />
                          <div className="self-end w-10 h-2.5 rounded-full bg-[#2563EB]" />
                        </div>
                      )}
                      {selected && (
                        <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] flex items-center justify-center">
                          <Check className="w-2.5 h-2.5" />
                        </span>
                      )}
                    </div>
                    <div className="text-[12px] font-semibold text-center text-[var(--rok-text-primary)]">
                      {bi(zh, en, lang)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-3 border-t border-[var(--rok-border-subtle)] flex items-center justify-between gap-3 flex-wrap" data-setting-item-id="appearance.language">
            <span className="text-[13.5px] font-medium">{bi('语言', 'Language', lang)}</span>
            <LanguageSelect
              value={localeMode}
              lang={lang}
              onChange={(next) => setLocaleMode(next)}
              testIdPrefix="settings-lang"
            />
          </div>
        </div>
      </section>

      {/* 2. Bot 动态图标 */}
      <section className="space-y-2" data-setting-item-id="appearance.avatar-style">
        <div className="text-[12px] font-medium text-[var(--rok-text-muted)]">
          {bi('Bot 动态图标', 'Bot Living Icons', lang)}
        </div>
        <div className="p-4 rounded-[16px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] space-y-3">
          <div>
            <div className="text-[13.5px] font-semibold text-[var(--rok-text-primary)]">
              {bi('风格选择', 'Style Selection', lang)}
            </div>
            <p className="text-[12px] text-[var(--rok-text-muted)] mt-0.5">
              {bi(
                '每个主题均完整保留全部有机轮廓与各自配色（快速添加与外观编辑同步），也可随时切换为 Grok Bot 样式。',
                'Every theme preserves all organic silhouettes & colors and can switch to the Grok Bot style anytime.',
                lang,
              )}
            </p>
          </div>

          <div data-testid="general-bot-style-grid" className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {styleCards.map((st) => {
              const selected = activeStyleKey === st.key;
              return (
                <button
                  key={st.key}
                  type="button"
                  data-testid={`general-bot-style-${st.key}`}
                  onClick={() => void handleSelectBotStyle(st.key, st.styleId)}
                  className={`relative p-3 rounded-[14px] border flex flex-col items-center text-center gap-1.5 cursor-pointer transition ${
                    selected
                      ? 'border-[var(--rok-text-primary)]/35 bg-[var(--rok-bg-card)] shadow-xs'
                      : 'border-[var(--rok-border-subtle)] bg-[var(--rok-bg-card)] hover:border-[var(--rok-border)]'
                  }`}
                >
                  {selected && (
                    <span className="absolute top-2 right-2 w-4.5 h-4.5 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] flex items-center justify-center">
                      <Check className="w-2.5 h-2.5 stroke-[2.5]" />
                    </span>
                  )}
                  <RokBotLivingAvatar
                    id={`preview-${st.key}`}
                    name={st.nameZh}
                    avatarStyle={st.styleId}
                    avatarColor={st.accent}
                    size={36}
                  />
                  <div className="flex items-center gap-1 mt-0.5">
                    <span className="text-[12.5px] font-semibold text-[var(--rok-text-primary)]">
                      {bi(st.nameZh, st.nameEn, lang)}
                    </span>
                    {st.isDefault && (
                      <span className="text-[10px] px-1.5 py-0 rounded-full border border-[var(--rok-border)] text-[var(--rok-text-muted)] font-medium">
                        {bi('默认', 'Default', lang)}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[var(--rok-text-muted)] line-clamp-1">
                    {bi(st.subZh, st.subEn, lang)}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* 3. 聊天视觉与交互 */}
      <section className="space-y-2">
        <div className="text-[12px] font-medium text-[var(--rok-text-muted)]">
          {bi('聊天视觉与交互', 'Chat Visuals & Interaction', lang)}
        </div>
        <div className="rounded-[16px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] divide-y divide-[var(--rok-border-subtle)]">
          <div className="p-4 space-y-3" data-setting-item-id="appearance.bot-color">
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-[13.5px] font-semibold text-[var(--rok-text-primary)]">
                  {bi('在聊天中使用 Bot 主题色', 'Use Bot accent color in chat', lang)}
                </div>
                <div className="text-[12px] text-[var(--rok-text-muted)] mt-0.5">
                  {bi(
                    '使用 Bot 头像颜色点缀群聊名称与强调元素',
                    'Tint speaker accents with each Bot avatar color',
                    lang,
                  )}
                </div>
              </div>
              <RokBotSwitch
                testId="settings-bot-color-switch"
                checked={Boolean(hostSettings.botColorInChatEnabled)}
                onChange={(checked) =>
                  void updateHostSettings({ botColorInChatEnabled: checked })
                }
              />
            </div>

            {(() => {
              const botTintOn = Boolean(hostSettings.botColorInChatEnabled);
              const previewBotColor =
                (selectedAgent as { avatarColor?: string } | null)?.avatarColor || '#2563EB';
              const previewBotName = selectedAgent?.name || 'RokBot Assistant';
              return (
                <div
                  data-testid="appearance-bot-color-preview"
                  data-bot-color-enabled={botTintOn ? 'true' : 'false'}
                  className="p-3 rounded-[12px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] flex items-center gap-3"
                >
                  <div
                    className="w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0 transition-all"
                    style={{
                      backgroundColor: botTintOn ? previewBotColor : '#64748B',
                      boxShadow: botTintOn ? `0 0 0 2px color-mix(in srgb, ${previewBotColor} 35%, transparent)` : 'none',
                    }}
                  >
                    {previewBotName.slice(0, 1).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        data-testid="appearance-bot-color-name"
                        className="text-xs font-semibold truncate transition-colors"
                        style={{ color: botTintOn ? previewBotColor : 'var(--rok-text-primary)' }}
                      >
                        {previewBotName}
                      </span>
                      <span
                        className="text-[10px] px-1.5 py-0.5 rounded-full font-medium transition-colors"
                        style={
                          botTintOn
                            ? {
                                backgroundColor: `color-mix(in srgb, ${previewBotColor} 15%, transparent)`,
                                color: previewBotColor,
                              }
                            : {
                                backgroundColor: 'var(--rok-bg-surface-2)',
                                color: 'var(--rok-text-muted)',
                              }
                        }
                      >
                        {botTintOn ? bi('主题色预览', 'Bot Accent Active', lang) : bi('默认中性色', 'Neutral Accent', lang)}
                      </span>
                    </div>
                    <div className="text-[11.5px] text-[var(--rok-text-secondary)] truncate mt-0.5">
                      {bi('已为你准备好今日任务摘要与日程提醒。', 'Ready with your daily summary and schedule.', lang)}
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>

          <div className="p-4 flex items-center justify-between gap-4" data-setting-item-id="appearance.list-arrangement">
            <div className="min-w-0">
              <div className="text-[13.5px] font-semibold text-[var(--rok-text-primary)]">
                {bi('按最后消息时间排列', 'Sort by last message time', lang)}
              </div>
              <div className="text-[12px] text-[var(--rok-text-muted)] mt-0.5">
                {bi(
                  '最新消息在前，分为「待处理」「进行中」「未读」「已读」四组，与安卓端一致；关闭后恢复默认排列。',
                  'Newest first across Needs attention, In progress, Unread, Read groups.',
                  lang,
                )}
              </div>
            </div>
            <RokBotSwitch
              testId="settings-list-arrangement-switch"
              checked={listArrangement === 'lastMessage'}
              onChange={(checked) => setListArrangement(checked ? 'lastMessage' : 'official')}
            />
          </div>

          {!isDesktop && (
            <div className="p-4 flex items-center justify-between gap-4" data-setting-item-id="appearance.haptics">
              <span className="text-[13.5px] font-medium">{bi('触感反馈', 'Haptics', lang)}</span>
              <RokBotSwitch
                checked={hapticsEnabled}
                onChange={(checked) => {
                  setHapticsEnabled(checked);
                  if (checked) triggerHaptic();
                }}
              />
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
