import React, { useEffect, useState } from 'react';
import { RokBotTimePicker } from '@/components/common/RokBotDateTimePickers';
import { Sparkles } from 'lucide-react';
import { bi } from '@/lib/i18n';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';
import { api } from '@/transport';
import { RokBotSwitch } from '@/components/common/RokBotSwitch';

interface ProactiveDefaultsShape {
  enabled: boolean;
  mode: 'off' | 'task_only' | 'full';
  personaAdapt: boolean;
  proactiveCallEnabled: boolean;
  quietHours: { enabled: boolean; start: string; end: string };
  maxDailyPerBot: number;
  minIntervalMinutes: number;
}

interface ProactiveBotItem {
  agentId: string;
  name: string;
  persona?: { labelZh?: string; labelEn?: string };
  effective?: { mode?: string; proactiveCallEnabled?: boolean; maxDaily?: number };
  state?: { dailySentCount?: number; inQuietHours?: boolean; backedOff?: boolean };
}

const DEFAULT_UI_PROACTIVE: ProactiveDefaultsShape = {
  enabled: false,
  mode: 'full',
  personaAdapt: true,
  proactiveCallEnabled: false,
  quietHours: { enabled: true, start: '22:30', end: '08:00' },
  maxDailyPerBot: 3,
  minIntervalMinutes: 60,
};

function parseProactiveDefaults(res: Record<string, unknown> | null | undefined): ProactiveDefaultsShape {
  if (!res || typeof res !== 'object') return { ...DEFAULT_UI_PROACTIVE };
  const settingsObj =
    res.settings && typeof res.settings === 'object' ? (res.settings as Record<string, unknown>) : res;
  const raw =
    settingsObj.defaults && typeof settingsObj.defaults === 'object'
      ? (settingsObj.defaults as Record<string, unknown>)
      : settingsObj;
  const qh =
    raw.quietHours && typeof raw.quietHours === 'object'
      ? (raw.quietHours as Record<string, unknown>)
      : {};
  const modeVal = raw.mode === 'off' || raw.mode === 'task_only' || raw.mode === 'full' ? raw.mode : 'full';
  return {
    enabled: Boolean(raw.enabled),
    mode: modeVal,
    personaAdapt: typeof raw.personaAdapt === 'boolean' ? raw.personaAdapt : true,
    proactiveCallEnabled: raw.proactiveCallEnabled === true,
    quietHours: {
      enabled: typeof qh.enabled === 'boolean' ? qh.enabled : true,
      start: typeof qh.start === 'string' && qh.start ? qh.start : '22:30',
      end: typeof qh.end === 'string' && qh.end ? qh.end : '08:00',
    },
    maxDailyPerBot: typeof raw.maxDailyPerBot === 'number' ? raw.maxDailyPerBot : 3,
    minIntervalMinutes: typeof raw.minIntervalMinutes === 'number' ? raw.minIntervalMinutes : 60,
  };
}

function formatProactiveTime(ms: unknown): string {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '';
  try {
    return new Date(n).toLocaleString([], {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return '';
  }
}

export const ProactiveSettingsPanel: React.FC = () => {
  const lang = useSessionStore((s) => s.lang);
  const pushToast = useUiStore((s) => s.pushToast);
  const [defaults, setDefaults] = useState<ProactiveDefaultsShape>(DEFAULT_UI_PROACTIVE);
  const [bots, setBots] = useState<ProactiveBotItem[]>([]);
  const [history, setHistory] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [triggeringId, setTriggeringId] = useState<string | null>(null);

  const loadAll = () => {
    setLoading(true);
    setError(null);
    Promise.all([
      api.getProactiveSettings(),
      api.getProactiveHistory(20).catch(() => ({ items: [] })),
    ])
      .then(([res, hist]) => {
        setDefaults(parseProactiveDefaults(res));
        const rawBots = (res as { bots?: unknown }).bots;
        setBots(Array.isArray(rawBots) ? (rawBots as ProactiveBotItem[]) : []);
        setHistory(Array.isArray(hist?.items) ? hist.items : []);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : bi('加载主动互动设置失败', 'Failed to load proactive settings', lang));
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const patchDefaults = async (patch: Partial<ProactiveDefaultsShape>) => {
    const prev = defaults;
    const optimistic: ProactiveDefaultsShape = {
      ...defaults,
      ...patch,
      ...(patch.quietHours ? { quietHours: { ...defaults.quietHours, ...patch.quietHours } } : {}),
    };
    setDefaults(optimistic);
    setSaving(true);
    try {
      const res = await api.updateProactiveSettings({ defaults: patch });
      setDefaults(parseProactiveDefaults(res));
      const rawBots = (res as { bots?: unknown }).bots;
      if (Array.isArray(rawBots)) setBots(rawBots as ProactiveBotItem[]);
    } catch (err) {
      setDefaults(prev);
      pushToast(err instanceof Error ? err.message : bi('保存失败', 'Failed to save', lang), 'danger');
    } finally {
      setSaving(false);
    }
  };

  const handleTrigger = async (agentId: string, name: string) => {
    setTriggeringId(agentId);
    try {
      await api.triggerProactive(agentId);
      pushToast(bi(`已触发 ${name} 主动互动`, `Triggered proactive check-in for ${name}`, lang), 'success');
      const hist = await api.getProactiveHistory(20).catch(() => ({ items: [] }));
      if (Array.isArray(hist?.items)) setHistory(hist.items);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('触发失败', 'Trigger failed', lang), 'danger');
    } finally {
      setTriggeringId(null);
    }
  };

  if (loading) {
    return (
      <div data-testid="settings-panel-proactive" className="py-10 flex items-center justify-center text-xs text-[var(--rok-text-muted)]">
        {bi('加载主动互动设置…', 'Loading proactive settings…', lang)}
      </div>
    );
  }

  return (
    <div data-testid="settings-panel-proactive" className="space-y-4">
      {error && (
        <div className="p-3 rounded-[14px] bg-[var(--rok-danger)]/10 border border-[var(--rok-danger)]/25 text-xs text-[var(--rok-danger)] flex items-center justify-between gap-2">
          <span>{error}</span>
          <button
            type="button"
            onClick={loadAll}
            className="h-7 px-3 rounded-full bg-[var(--rok-bg-card)] text-[var(--rok-text-primary)] font-semibold cursor-pointer"
          >
            {bi('重试', 'Retry', lang)}
          </button>
        </div>
      )}

      {/* Master toggle + mode */}
      <div data-setting-item-id="proactive.enabled" className="p-4 rounded-[18px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--rok-text-primary)]">
              <Sparkles className="w-4 h-4 text-[var(--rok-text-primary)] shrink-0" />
              <span>{bi('启用主动互动', 'Enable Proactive Interaction', lang)}</span>
            </div>
            <p className="text-xs text-[var(--rok-text-muted)] mt-1">
              {bi('允许 Bot 在合适时机主动总结进展、跟进任务或发起提醒。', 'Allows Bots to proactively check in, follow up on tasks, or summarize updates.', lang)}
            </p>
          </div>
          <RokBotSwitch
            testId="proactive-master-switch"
            checked={defaults.enabled}
            disabled={saving}
            onChange={(checked) => void patchDefaults({ enabled: checked })}
          />
        </div>

        <div className="pt-3 border-t border-[var(--rok-border-subtle)] flex items-center justify-between gap-3" data-setting-item-id="proactive.call">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-[var(--rok-text-primary)]">
              {bi('允许 Bot 主动打电话', 'Allow Proactive Bot Calls', lang)}
            </div>
            <p className="text-xs text-[var(--rok-text-muted)] mt-0.5">
              {bi(
                '默认关闭。开启后，Bot 遇到紧急阻塞或重要确认时会发起语音来电并弹出电话弹窗。',
                'Off by default. When enabled, Bots can ring you with an incoming call popup for urgent updates or confirmations.',
                lang,
              )}
            </p>
          </div>
          <RokBotSwitch
            testId="proactive-call-switch"
            checked={defaults.proactiveCallEnabled}
            disabled={saving}
            onChange={(checked) => void patchDefaults({ proactiveCallEnabled: checked })}
          />
        </div>

        <div className="pt-3 border-t border-[var(--rok-border-subtle)] space-y-2">
          <div className="text-xs font-medium text-[var(--rok-text-secondary)]">
            {bi('默认主动模式', 'Default Mode', lang)}
          </div>
          <div className="inline-flex p-1 rounded-[12px] bg-[var(--rok-bg-surface-2)] gap-1">
            {(
              [
                { id: 'full', zh: '全量主动', en: 'Full' },
                { id: 'task_only', zh: '仅任务汇报', en: 'Tasks only' },
                { id: 'off', zh: '关闭', en: 'Off' },
              ] as const
            ).map((opt) => {
              const active = defaults.mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`proactive-mode-${opt.id}`}
                  disabled={saving}
                  onClick={() => void patchDefaults({ mode: opt.id })}
                  className={`h-7 px-3 rounded-[9px] text-xs font-medium cursor-pointer transition ${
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
      </div>

      {/* Quiet hours & frequency */}
      <div className="p-4 rounded-[18px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] space-y-3.5">
        <div className="flex items-center justify-between gap-2" data-setting-item-id="proactive.quiet-hours">
          <div>
            <div className="text-sm font-semibold">{bi('免打扰时段', 'Quiet Hours', lang)}</div>
            <div className="text-xs text-[var(--rok-text-muted)] mt-0.5">
              {bi('此时间段内暂停主动消息推送', 'Pause proactive outreach during these hours', lang)}
            </div>
          </div>
          <RokBotSwitch
            testId="proactive-quiet-hours-switch"
            checked={defaults.quietHours.enabled}
            disabled={saving}
            onChange={(checked) =>
              void patchDefaults({ quietHours: { ...defaults.quietHours, enabled: checked } })
            }
          />
        </div>

        {defaults.quietHours.enabled && (
          <div className="flex items-center gap-2 text-xs">
            <RokBotTimePicker
              value={defaults.quietHours.start}
              onChange={(val) =>
                void patchDefaults({ quietHours: { ...defaults.quietHours, start: val } })
              }
            />
            <span className="text-[var(--rok-text-muted)]">—</span>
            <RokBotTimePicker
              value={defaults.quietHours.end}
              onChange={(val) =>
                void patchDefaults({ quietHours: { ...defaults.quietHours, end: val } })
              }
            />
          </div>
        )}

        <div className="pt-3 border-t border-[var(--rok-border-subtle)] grid grid-cols-1 sm:grid-cols-2 gap-3" data-setting-item-id="proactive.frequency">
          <label className="space-y-1 text-xs">
            <span className="text-[var(--rok-text-secondary)] font-medium block">
              {bi('每个 Bot 每日上限（条）', 'Max daily per Bot', lang)}
            </span>
            <input
              type="number"
              min={0}
              max={50}
              value={defaults.maxDailyPerBot}
              onChange={(e) =>
                void patchDefaults({ maxDailyPerBot: Math.max(0, Number(e.target.value) || 0) })
              }
              className="w-full h-8 px-2.5 rounded-[10px] bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-primary)] font-mono outline-none"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-[var(--rok-text-secondary)] font-medium block">
              {bi('最小冷却间隔（分钟）', 'Min cooldown (minutes)', lang)}
            </span>
            <input
              type="number"
              min={1}
              max={1440}
              value={defaults.minIntervalMinutes}
              onChange={(e) =>
                void patchDefaults({ minIntervalMinutes: Math.max(1, Number(e.target.value) || 1) })
              }
              className="w-full h-8 px-2.5 rounded-[10px] bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-primary)] font-mono outline-none"
            />
          </label>
        </div>
      </div>

      {/* Per-bot proactive status */}
      {bots.length > 0 && (
        <div className="p-4 rounded-[18px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] space-y-2.5">
          <div className="text-xs font-semibold text-[var(--rok-text-muted)] uppercase tracking-wide">
            {bi('各 Bot 状态', 'Bot Status', lang)}
          </div>
          <div className="divide-y divide-[var(--rok-border-subtle)]">
            {bots.map((bot) => (
              <div key={bot.agentId} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[13.5px] font-medium truncate">{bot.name}</span>
                    {bot.persona?.labelZh && (
                      <span className="px-2 py-0.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[10.5px] text-[var(--rok-text-secondary)] shrink-0">
                  {bi(bot.persona.labelZh, bot.persona.labelEn || bot.persona.labelZh, lang)}
                      </span>
                    )}
                  </div>
                  <div className="text-[11.5px] text-[var(--rok-text-muted)] mt-0.5 tabular-nums">
                    {bi(
                      `今日已发 ${bot.state?.dailySentCount ?? 0} / ${bot.effective?.maxDaily ?? defaults.maxDailyPerBot} · 模式：${bot.effective?.mode === 'full' ? '全量' : bot.effective?.mode === 'task_only' ? '仅任务' : '关闭'}`,
                      `Sent today ${bot.state?.dailySentCount ?? 0} / ${bot.effective?.maxDaily ?? defaults.maxDailyPerBot} · Mode: ${bot.effective?.mode ?? 'off'}`,
                      lang,
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    data-testid={`proactive-call-test-${bot.agentId}`}
                    onClick={() => {
                      void api
                        .triggerProactiveCall(bot.agentId, {
                          test: true,
                          reason: bi(
                            `${bot.name} 正在向你发起测试通话`,
                            `${bot.name} is placing a test call`,
                            lang,
                          ),
                        })
                        .then(() =>
                          pushToast(bi(`已发起 ${bot.name} 测试来电`, `Started test call from ${bot.name}`, lang), 'success'),
                        )
                        .catch((err) =>
                          pushToast(err instanceof Error ? err.message : bi('发起测试来电失败', 'Test call failed', lang), 'danger'),
                        );
                    }}
                    className="h-7 px-3 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-surface-2)] hover:bg-[var(--rok-ripple)] text-[11.5px] font-medium cursor-pointer shrink-0"
                  >
                    {bi('测试来电', 'Test Call', lang)}
                  </button>
                  <button
                    type="button"
                    data-testid={`proactive-trigger-${bot.agentId}`}
                    disabled={triggeringId === bot.agentId}
                    onClick={() => void handleTrigger(bot.agentId, bot.name)}
                    className="h-7 px-3 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-surface-2)] hover:bg-[var(--rok-ripple)] text-[11.5px] font-medium cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    {triggeringId === bot.agentId ? bi('触发中…', 'Running…', lang) : bi('立即测试', 'Test', lang)}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Structured trigger history (no raw JSON dump) */}
      <div className="p-4 rounded-[18px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold text-[var(--rok-text-muted)] uppercase tracking-wide">
            {bi('最近触发记录', 'Recent History', lang)}
          </div>
          <button
            type="button"
            onClick={loadAll}
            className="text-[11.5px] text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)] cursor-pointer"
          >
            {bi('刷新', 'Refresh', lang)}
          </button>
        </div>
        {history.length === 0 ? (
          <div className="text-xs text-[var(--rok-text-muted)] py-2">
            {bi('暂无记录', 'No proactive triggers yet', lang)}
          </div>
        ) : (
          <div className="divide-y divide-[var(--rok-border-subtle)]">
            {history.map((item, idx) => {
              const botName = String(item.botName || item.agentId || 'Bot');
              const decision = String(item.decision || 'sent');
              const trigger = String(item.trigger || 'auto');
              const preview = String(item.preview || item.message || item.summary || '');
              const ts = formatProactiveTime(item.atMs ?? item.createdAtMs);
              const sentOk = decision === 'sent';
              return (
                <div key={idx} className="py-2.5 first:pt-0 last:pb-0 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-semibold text-[var(--rok-text-primary)] truncate">{botName}</span>
                      <span className="px-1.5 py-0.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[10.5px] text-[var(--rok-text-secondary)] shrink-0">
                        {trigger === 'manual' ? bi('手动测试', 'Manual', lang) : trigger}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10.5px] font-medium shrink-0 ${
                          sentOk
                            ? 'bg-[var(--rok-accent)] text-[var(--rok-accent-text)]'
                            : 'bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-muted)]'
                        }`}
                      >
                        {sentOk ? bi('已发送', 'Sent', lang) : decision}
                      </span>
                    </div>
                    {ts && <span className="text-[11px] text-[var(--rok-text-muted)] tabular-nums shrink-0">{ts}</span>}
                  </div>
                  {preview && (
                    <div className="text-[12.5px] text-[var(--rok-text-secondary)] leading-snug break-words">
                      {preview}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
