import React, { useEffect, useState } from 'react';
import { RokBotSelect } from '@/components/common/RokBotSelect';
import { DEFAULT_SPOTLIGHT_SHORTCUT, ShortcutRecorder } from '../ShortcutRecorder';
import { bi } from '@/lib/i18n';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';
import { getDesktopBridge, type DesktopMountState, type DesktopSpotlightPrefs, type SpotlightHoldPickKey } from '@/transport/desktop-bridge';
import { RokBotSwitch } from '@/components/common/RokBotSwitch';

export const DesktopQuickAccessSettingsPanel: React.FC = () => {
  const lang = useSessionStore((s) => s.lang);
  const pushToast = useUiStore((s) => s.pushToast);
  const cuaIndicatorEnabled = useUiStore((s) => s.cuaIndicatorEnabled);
  const setCuaIndicatorEnabled = useUiStore((s) => s.setCuaIndicatorEnabled);
  const bridge = getDesktopBridge();
  const isMac =
    bridge?.platform === 'darwin' ||
    (typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.userAgent || ''));

  const [quickAskPrefs, setQuickAskPrefs] = useState<DesktopSpotlightPrefs | null>(null);
  const [quickAskBusy, setQuickAskBusy] = useState(false);
  const [desktopMountState, setDesktopMountState] = useState<DesktopMountState | null>(null);

  useEffect(() => {
    if (!bridge) return;
    void Promise.all([
      bridge.spotlight?.getPrefs?.().catch(() => null),
      bridge.desktopMount?.getState?.().catch(() => null),
    ]).then(([sp, dm]) => {
      if (sp) setQuickAskPrefs(sp);
      if (dm) setDesktopMountState(dm);
    });
    const unsubMount = bridge.desktopMount?.onStateChanged?.((st) => setDesktopMountState(st));
    return () => {
      unsubMount?.();
    };
  }, [bridge]);

  const holdKeyOptions: Array<{ value: SpotlightHoldPickKey; label: string }> = [
    { value: 'Alt', label: isMac ? 'Option (⌥)' : 'Alt' },
    { value: 'Control', label: isMac ? 'Control (⌃)' : 'Ctrl' },
    { value: 'Meta', label: isMac ? 'Command (⌘)' : 'Win' },
    { value: 'Shift', label: isMac ? 'Shift (⇧)' : 'Shift' },
    { value: 'off', label: bi('关闭', 'Off', lang) },
  ];

  const updateSpotlightPrefs = (
    patch: {
      shortcut?: string;
      cursorFollow?: boolean;
      autoPickOnShortcut?: boolean;
      autoPickOnFloatingButton?: boolean;
      holdPickKey?: SpotlightHoldPickKey;
    },
    successMsg?: string,
  ) => {
    const sp = bridge?.spotlight;
    if (!sp) return;
    setQuickAskBusy(true);
    void sp
      .setPrefs(patch)
      .then((next) => {
        setQuickAskPrefs(next);
        if (next.error) {
          pushToast(next.error, 'warning');
        } else if (successMsg) {
          pushToast(successMsg, 'success');
        }
      })
      .catch((err) => pushToast(err instanceof Error ? err.message : String(err), 'danger'))
      .finally(() => setQuickAskBusy(false));
  };

  if (!bridge) {
    return (
      <div data-testid="settings-panel-desktop-quick-access" className="space-y-4">
        <div className="p-5 rounded-[16px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] text-[13px] text-[var(--rok-text-muted)]">
          {bi(
            '桌面快捷与悬浮窗功能仅在 RokBot 桌面端可用。',
            'Desktop Quick Access and floating windows are available in the RokBot desktop app.',
            lang,
          )}
        </div>
      </div>
    );
  }

  return (
    <div data-testid="settings-panel-desktop-quick-access" className="space-y-5">
      {bridge.spotlight && (
        <section className="space-y-2" data-testid="settings-desktop-quick-access-section">
          <div className="text-[12px] font-medium text-[var(--rok-text-muted)]">
            {bi('指点快问', 'Quick Ask', lang)}
          </div>
          <div className="rounded-[16px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] divide-y divide-[var(--rok-border-subtle)] overflow-hidden">
            <div
              data-testid="quick-ask-shortcut-card"
              data-setting-item-id="desktop-quick-access.shortcut"
              className="p-4 flex items-center justify-between gap-3 flex-wrap"
            >
              <div className="min-w-0 flex-1">
                <div className="text-[13.5px] font-semibold text-[var(--rok-text-primary)]">
                  {bi('全局快问快捷键', 'Quick Ask Global Shortcut', lang)}
                </div>
                <div className="text-[12px] text-[var(--rok-text-muted)] mt-0.5">
                  {quickAskPrefs?.waylandPortalStatus === 'available'
                    ? bi('在任意应用中快速弹出悬浮输入框向 Bot 提问（已通过 Wayland Portal 注册）', 'Press from any app to open a floating prompt bar (registered via Wayland Portal)', lang)
                    : quickAskPrefs?.waylandPortalStatus === 'unavailable'
                      ? bi('在任意应用中快速弹出悬浮输入框向 Bot 提问（当前 Wayland Portal 不可用，已回退默认注册）', 'Press from any app to open a floating prompt bar (Wayland portal unavailable; using fallback)', lang)
                      : bi('在任意应用中按下快捷键弹出悬浮输入框，快速向 Bot 提问或下达指令', 'Press from any app to open a floating prompt bar and message your Bot instantly', lang)}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <ShortcutRecorder
                  testId="quick-ask-shortcut-recorder"
                  value={quickAskPrefs?.shortcut ?? DEFAULT_SPOTLIGHT_SHORTCUT}
                  defaultValue={DEFAULT_SPOTLIGHT_SHORTCUT}
                  disabled={quickAskBusy || !quickAskPrefs}
                  lang={lang}
                  onChange={(shortcut) =>
                    updateSpotlightPrefs(
                      { shortcut },
                      bi(`全局快问快捷键已更新为 ${shortcut}`, `Quick Ask shortcut updated to ${shortcut}`, lang),
                    )
                  }
                />
                <button
                  type="button"
                  data-testid="quick-ask-try-btn"
                  onClick={() => void (bridge.window?.toggleSpotlight?.() ?? bridge.toggleSpotlight?.())}
                  className="h-8 px-3 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)] text-[12px] font-medium cursor-pointer transition whitespace-nowrap"
                >
                  {bi('立即试用', 'Try Now', lang)}
                </button>
              </div>
            </div>

            <div
              data-testid="quick-ask-auto-pick-shortcut-row"
              data-setting-item-id="desktop-quick-access.auto-pick-shortcut"
              className="p-4 flex items-center justify-between gap-4"
            >
              <div className="min-w-0">
                <div className="text-[13.5px] font-semibold text-[var(--rok-text-primary)]">
                  {bi('快捷键启动时自动激活指点屏幕', 'Auto-activate Screen Pick on shortcut', lang)}
                </div>
                <div className="text-[12px] text-[var(--rok-text-muted)] mt-0.5">
                  {bi(
                    '按下全局快捷键呼出指点快问时，直接进入指点屏幕框选状态（默认开启）',
                    'Immediately enter Screen Pick mode when opening Quick Ask via the global shortcut (on by default)',
                    lang,
                  )}
                </div>
              </div>
              <RokBotSwitch
                testId="quick-ask-auto-pick-shortcut-switch"
                checked={quickAskPrefs?.autoPickOnShortcut ?? true}
                disabled={quickAskBusy || !quickAskPrefs}
                onChange={(autoPickOnShortcut) => updateSpotlightPrefs({ autoPickOnShortcut })}
              />
            </div>

            <div
              data-testid="quick-ask-auto-pick-floating-row"
              data-setting-item-id="desktop-quick-access.auto-pick-floating"
              className="p-4 flex items-center justify-between gap-4"
            >
              <div className="min-w-0">
                <div className="text-[13.5px] font-semibold text-[var(--rok-text-primary)]">
                  {bi('点击浮动按钮启动时自动激活指点屏幕', 'Auto-activate Screen Pick on floating button', lang)}
                </div>
                <div className="text-[12px] text-[var(--rok-text-muted)] mt-0.5">
                  {bi(
                    '点击桌面悬浮 Bot 或右键「指点快问」时自动进入指点屏幕；关闭则直接弹出快问输入框（默认关闭）',
                    'Automatically enter Screen Pick mode when clicking the floating Bot; when off, opens the prompt bar directly (off by default)',
                    lang,
                  )}
                </div>
              </div>
              <RokBotSwitch
                testId="quick-ask-auto-pick-floating-switch"
                checked={quickAskPrefs?.autoPickOnFloatingButton ?? false}
                disabled={quickAskBusy || !quickAskPrefs}
                onChange={(autoPickOnFloatingButton) => updateSpotlightPrefs({ autoPickOnFloatingButton })}
              />
            </div>

            <div
              data-testid="quick-ask-hold-pick-key-row"
              data-setting-item-id="desktop-quick-access.hold-pick-key"
              className="p-4 flex items-center justify-between gap-4 flex-wrap"
            >
              <div className="min-w-0 flex-1">
                <div className="text-[13.5px] font-semibold text-[var(--rok-text-primary)]">
                  {bi('聚焦快问时按住快捷键开启指点屏幕', 'Hold modifier key to start Screen Pick', lang)}
                </div>
                <div className="text-[12px] text-[var(--rok-text-muted)] mt-0.5">
                  {bi(
                    '鼠标聚焦在指点快问框时，长按该键（约 0.3 秒）或按住点击悬浮 Bot 即可快速开启指点屏幕',
                    'While Quick Ask is focused, hold this key (~0.3s) or hold it while clicking the floating Bot to start Screen Pick',
                    lang,
                  )}
                </div>
              </div>
              <div className="w-[156px] shrink-0">
                <RokBotSelect
                  testId="quick-ask-hold-pick-key-select"
                  value={quickAskPrefs?.holdPickKey ?? 'Alt'}
                  disabled={quickAskBusy || !quickAskPrefs}
                  options={holdKeyOptions}
                  onChange={(val) => updateSpotlightPrefs({ holdPickKey: val as SpotlightHoldPickKey })}
                />
              </div>
            </div>

            <div
              data-setting-item-id="desktop-quick-access.cursor-follow"
              className="p-4 flex items-center justify-between gap-4"
            >
              <div className="min-w-0">
                <div className="text-[13.5px] font-semibold text-[var(--rok-text-primary)]">
                  {bi('在光标所在屏幕弹出', 'Open Quick Ask near cursor', lang)}
                </div>
                <div className="text-[12px] text-[var(--rok-text-muted)] mt-0.5">
                  {bi(
                    '多屏环境下，优先在鼠标光标所在的显示器居中弹出全局快问浮窗',
                    'On multi-monitor setups, open Quick Ask on the display containing your cursor',
                    lang,
                  )}
                </div>
              </div>
              <RokBotSwitch
                testId="quick-ask-cursor-follow-switch"
                checked={quickAskPrefs?.cursorFollow ?? false}
                disabled={quickAskBusy || !quickAskPrefs}
                onChange={(cursorFollow) => updateSpotlightPrefs({ cursorFollow })}
              />
            </div>
          </div>
        </section>
      )}

      {(bridge.desktopMount || bridge.cua) && (
        <section className="space-y-2" data-testid="settings-desktop-floating-section">
          <div className="text-[12px] font-medium text-[var(--rok-text-muted)]">
            {bi('桌面悬浮窗', 'Floating Windows', lang)}
          </div>
          <div className="rounded-[16px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] divide-y divide-[var(--rok-border-subtle)] overflow-hidden">
            {bridge.desktopMount && (
              <div
                data-setting-item-id="desktop-quick-access.floating-bot"
                className="p-4 flex items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold text-[var(--rok-text-primary)]">
                    {bi('在桌面上显示悬浮 Bot', 'Show Floating Bot on Desktop', lang)}
                  </div>
                  <div className="text-[12px] text-[var(--rok-text-muted)] mt-0.5">
                    {bi(
                      '在桌面角落常驻 Bot 头像，支持快捷切换对话与语音通话状态展示',
                      'Keep a floating Bot avatar on your desktop for quick chat access and call status',
                      lang,
                    )}
                  </div>
                </div>
                <RokBotSwitch
                  testId="desktop-mount-toggle-switch"
                  checked={Boolean(desktopMountState?.visible)}
                  onChange={(checked) => {
                    const dm = bridge.desktopMount;
                    if (!dm) return;
                    const task = checked ? dm.show() : dm.hide();
                    void task.then((st) => setDesktopMountState(st)).catch(() => undefined);
                  }}
                />
              </div>
            )}

            <div
              data-setting-item-id="desktop-quick-access.cua-indicator"
              className="p-4 flex items-center justify-between gap-4"
            >
              <div className="min-w-0">
                <div className="text-[13.5px] font-semibold text-[var(--rok-text-primary)]">
                  {bi('显示 CUA 运行状态提示', 'Show CUA running indicator', lang)}
                </div>
                <div className="text-[12px] text-[var(--rok-text-muted)] mt-0.5">
                  {bi(
                    '长耗时 CUA 任务运行期间，在屏幕底部悬浮条与当前会话胶囊右侧显示状态与急停提示；关闭后不影响 CUA 执行（仍可用 ⌘/Ctrl+Shift+. 急停）',
                    'Show the bottom floating bar and active chat header badge during long-running CUA tasks; turning this off hides the UI only (Cmd/Ctrl+Shift+. emergency stop stays available)',
                    lang,
                  )}
                </div>
              </div>
              <RokBotSwitch
                testId="cua-indicator-toggle-switch"
                checked={cuaIndicatorEnabled}
                onChange={(checked) => {
                  setCuaIndicatorEnabled(checked);
                  void bridge.app?.setCuaIndicatorEnabled?.(checked).catch(() => undefined);
                }}
              />
            </div>
          </div>
        </section>
      )}
    </div>
  );
};
