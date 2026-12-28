import React, { useEffect, useRef, useState } from 'react';
import { RokBotSelect } from '@/components/common/RokBotSelect';
import { Bell, Check, Mic, Play, RefreshCw, ShieldAlert, Volume2 } from 'lucide-react';
import { bi, type Lang } from '@/lib/i18n';
import { acquireMicStream, listAudioInputDevices, readMicPreferences, subscribeMicPreferences, writeMicPreferences, type AudioInputDeviceOption, type MicPreferences } from '@/lib/mic-capture';
import { SoftwareMicAgc, isMicPermissionDeniedError } from '@/lib/voice-audio';
import { playNotificationSound, SOUND_OPTIONS } from '@/lib/sounds';
import { useRosterStore } from '@/stores/roster-store';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';
import { api } from '@/transport';
import { getDesktopBridge } from '@/transport/desktop-bridge';
import { RokBotSwitch } from '@/components/common/RokBotSwitch';

const MicrophoneSettingsSection: React.FC<{ lang: Lang }> = ({ lang }) => {
  const pushToast = useUiStore((s) => s.pushToast);
  const [micPref, setMicPref] = useState<MicPreferences>(() => readMicPreferences());
  const [devices, setDevices] = useState<AudioInputDeviceOption[]>([]);
  const [testing, setTesting] = useState(false);
  const [activeTrackLabel, setActiveTrackLabel] = useState('');
  const [testLevel, setTestLevel] = useState(0);
  const [testGain, setTestGain] = useState(1.0);
  const [testError, setTestError] = useState<string | null>(null);
  const testCleanupRef = useRef<(() => void) | null>(null);
  const micPrefRef = useRef<MicPreferences>(micPref);
  const agcRef = useRef<SoftwareMicAgc | null>(null);

  const refreshDevices = async () => {
    const list = await listAudioInputDevices();
    setDevices(list);
  };

  useEffect(() => {
    micPrefRef.current = micPref;
    agcRef.current?.updateConfig({
      enabled: micPref.autoBoost,
      manualGain: micPref.inputGain,
    });
  }, [micPref]);

  useEffect(() => {
    void refreshDevices();
    const unsub = subscribeMicPreferences((next) => {
      micPrefRef.current = next;
      setMicPref(next);
    });
    const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    const onChange = () => {
      void refreshDevices();
    };
    if (md && typeof md.addEventListener === 'function') {
      md.addEventListener('devicechange', onChange);
    }
    return () => {
      unsub();
      if (md && typeof md.removeEventListener === 'function') {
        md.removeEventListener('devicechange', onChange);
      }
      testCleanupRef.current?.();
      testCleanupRef.current = null;
    };
  }, []);

  const stopMicTest = () => {
    testCleanupRef.current?.();
    testCleanupRef.current = null;
    agcRef.current = null;
    setTesting(false);
    setTestLevel(0);
    setTestGain(1.0);
    setActiveTrackLabel('');
  };

  const startMicTest = async () => {
    stopMicTest();
    setTestError(null);
    let stream: MediaStream | null = null;
    let audioCtx: AudioContext | null = null;
    let rafId = 0;
    let stopped = false;

    const cleanup = () => {
      if (stopped) return;
      stopped = true;
      if (rafId) cancelAnimationFrame(rafId);
      stream?.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      void audioCtx?.close?.().catch(() => undefined);
    };

    try {
      const pref = micPrefRef.current;
      stream = await acquireMicStream('dictation', pref);
      const track = stream.getAudioTracks()[0];
      setActiveTrackLabel(track?.label?.trim() || bi('默认麦克风', 'Default microphone', lang));
      void refreshDevices();

      const AudioCtx =
        typeof window !== 'undefined'
          ? window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
          : undefined;
      if (AudioCtx) {
        audioCtx = new AudioCtx();
        if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
          void audioCtx.resume().catch(() => undefined);
        }
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);

        const agc = new SoftwareMicAgc({
          enabled: pref.autoBoost,
          manualGain: pref.inputGain,
          targetRms: 0.11,
          maxGain: 6.5,
        });
        agcRef.current = agc;

        const floatBuf =
          typeof analyser.getFloatTimeDomainData === 'function'
            ? new Float32Array(analyser.fftSize || 512)
            : null;
        const byteBuf =
          !floatBuf && typeof analyser.getByteTimeDomainData === 'function'
            ? new Uint8Array(analyser.fftSize || 512)
            : null;

        const tick = () => {
          if (stopped) return;
          let sumSq = 0;
          let peak = 0;
          let count = 0;
          if (floatBuf) {
            analyser.getFloatTimeDomainData(floatBuf);
            count = floatBuf.length;
            for (let i = 0; i < count; i += 1) {
              const s = floatBuf[i] ?? 0;
              sumSq += s * s;
              const a = Math.abs(s);
              if (a > peak) peak = a;
            }
          } else if (byteBuf) {
            analyser.getByteTimeDomainData(byteBuf);
            count = byteBuf.length;
            for (let i = 0; i < count; i += 1) {
              const s = ((byteBuf[i] ?? 128) - 128) / 128;
              sumSq += s * s;
              const a = Math.abs(s);
              if (a > peak) peak = a;
            }
          }
          const rawRms = count > 0 ? Math.sqrt(sumSq / count) : 0;
          const gain = agc.computeGain(rawRms, peak);
          const boostedRms = Math.min(1, rawRms * gain);
          setTestGain(gain);
          setTestLevel(Math.max(0, Math.min(1, boostedRms * 4.5)));
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      }

      testCleanupRef.current = cleanup;
      setTesting(true);
    } catch (err) {
      cleanup();
      const msg = isMicPermissionDeniedError(err)
        ? bi('麦克风权限被拒绝', 'Microphone permission denied', lang)
        : bi('无法打开麦克风，请检查输入设备', 'Unable to open microphone, check input device', lang);
      setTestError(msg);
      pushToast(msg, 'danger');
    }
  };

  return (
    <section className="space-y-2" data-testid="settings-mic-section">
      <div className="text-[12px] font-medium text-[var(--rok-text-muted)]">
        {bi('麦克风与收音', 'Microphone & Voice Input', lang)}
      </div>
      <div className="p-4 rounded-[16px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] space-y-3.5">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[13.5px] font-medium">{bi('输入麦克风', 'Input microphone', lang)}</div>
            <button
              type="button"
              data-testid="settings-mic-refresh-btn"
              onClick={() => void refreshDevices()}
              className="text-xs text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)] inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              {bi('刷新设备', 'Refresh', lang)}
            </button>
          </div>
          <select
            data-testid="settings-mic-device-select"
            value={micPref.deviceId}
            onChange={(e) => {
              const next = writeMicPreferences({ deviceId: e.target.value });
              setMicPref(next);
              if (testing) {
                void startMicTest();
              }
            }}
            className="w-full h-9 px-3 rounded-[10px] border border-[var(--rok-border)] bg-[var(--rok-bg-card)] text-[13px] text-[var(--rok-text-primary)] outline-none cursor-pointer"
          >
            <option value="">{bi('系统默认麦克风', 'System default microphone', lang)}</option>
            {devices.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label ||
                  (d.isDefault
                    ? bi('默认输入设备', 'Default input device', lang)
                    : d.isCommunications
                      ? bi('通信输入设备', 'Communications input device', lang)
                      : `${bi('麦克风', 'Microphone', lang)} (${d.deviceId.slice(0, 6)})`)}
              </option>
            ))}
          </select>
        </div>

        <div className="pt-3 border-t border-[var(--rok-border-subtle)] flex items-center justify-between gap-3">
          <div>
            <div className="text-[13.5px] font-medium">{bi('自动收音增强', 'Auto pickup boost', lang)}</div>
            <div className="text-[12px] text-[var(--rok-text-muted)]">
              {bi(
                '智能抬升远距离或低音量麦克风电平，避免必须贴近说话',
                'Automatically boosts quiet or far-field microphones safely',
                lang,
              )}
            </div>
          </div>
          <RokBotSwitch
            testId="settings-mic-autoboost-switch"
            checked={micPref.autoBoost}
            onChange={(checked) => {
              setMicPref(writeMicPreferences({ autoBoost: checked }));
            }}
          />
        </div>

        <div className="pt-3 border-t border-[var(--rok-border-subtle)] space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13.5px] font-medium">{bi('手动输入增益', 'Manual input gain', lang)}</span>
            <span className="text-[12.5px] font-mono tabular-nums font-medium">
              {micPref.inputGain.toFixed(1)}×
            </span>
          </div>
          <input
            type="range"
            data-testid="settings-mic-gain-slider"
            min="1.0"
            max="4.0"
            step="0.25"
            value={micPref.inputGain}
            onChange={(e) => {
              setMicPref(writeMicPreferences({ inputGain: Number(e.target.value) }));
            }}
            className="w-full accent-[var(--rok-text-primary)] cursor-pointer"
          />
        </div>

        <div className="pt-3 border-t border-[var(--rok-border-subtle)] space-y-2">
          <div className="text-[13.5px] font-medium">{bi('通话收音灵敏度', 'Call pickup sensitivity', lang)}</div>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'auto', zh: '自动', en: 'Auto' },
                { id: 'high', zh: '高灵敏（远场）', en: 'High (Far-field)' },
                { id: 'normal', zh: '标准', en: 'Standard' },
              ] as const
            ).map((opt) => {
              const active = micPref.sensitivity === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`settings-mic-sensitivity-${opt.id}`}
                  aria-pressed={active}
                  onClick={() => {
                    setMicPref(writeMicPreferences({ sensitivity: opt.id }));
                  }}
                  className={`h-7 px-3 rounded-full text-xs transition cursor-pointer border ${
                    active
                      ? 'border-[var(--rok-text-primary)] bg-[var(--rok-bg-surface-2)] font-semibold text-[var(--rok-text-primary)]'
                      : 'border-[var(--rok-border)] bg-[var(--rok-bg-card)] text-[var(--rok-text-secondary)] hover:bg-[var(--rok-bg-surface-2)]/60'
                  }`}
                >
                  {bi(opt.zh, opt.en, lang)}
                </button>
              );
            })}
          </div>
        </div>

        <div className="pt-3 border-t border-[var(--rok-border-subtle)] flex items-center justify-between gap-3">
          <div>
            <div className="text-[13.5px] font-medium">
              {bi('语音输入浏览器降噪', 'Dictation browser noise suppression', lang)}
            </div>
            <div className="text-[12px] text-[var(--rok-text-muted)]">
              {bi(
                'Windows 推荐保持关闭，避免与系统驱动降噪叠加导致正常距离人声被压低',
                'Recommended off on Windows to avoid double noise suppression attenuating speech',
                lang,
              )}
            </div>
          </div>
          <RokBotSwitch
            testId="settings-mic-dictation-ns-switch"
            checked={micPref.dictationNoiseSuppression}
            onChange={(checked) => {
              setMicPref(writeMicPreferences({ dictationNoiseSuppression: checked }));
              if (testing) {
                void startMicTest();
              }
            }}
          />
        </div>

        <div className="pt-3 border-t border-[var(--rok-border-subtle)] space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <button
              type="button"
              data-testid="settings-mic-test-btn"
              onClick={() => {
                if (testing) {
                  stopMicTest();
                } else {
                  void startMicTest();
                }
              }}
              className={`h-8 px-4 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                testing
                  ? 'bg-[var(--rok-danger)] text-white'
                  : 'bg-[var(--rok-accent)] text-[var(--rok-accent-text)]'
              }`}
            >
              <Mic className="w-3.5 h-3.5" />
              {testing ? bi('停止测试', 'Stop test', lang) : bi('测试收音', 'Test mic', lang)}
            </button>
            {testing && (
              <span className="text-xs text-[var(--rok-text-secondary)] truncate">
                {activeTrackLabel} ·{' '}
                <span className="font-mono tabular-nums font-medium">{testGain.toFixed(1)}×</span>
              </span>
            )}
          </div>
          {testing && (
            <div
              data-testid="settings-mic-level-bar"
              className="h-2.5 w-full rounded-full bg-[var(--rok-bg-surface-2)] overflow-hidden"
            >
              <div
                className="h-full rounded-full bg-[#10B981] transition-all duration-75"
                style={{ width: `${Math.round(testLevel * 100)}%` }}
              />
            </div>
          )}
          {testError && <div className="text-xs text-[var(--rok-danger)]">{testError}</div>}
        </div>
      </div>
    </section>
  );
};

export const NotificationsSettingsPanel: React.FC = () => {
  const lang = useSessionStore((s) => s.lang);
  const soundId = useSessionStore((s) => s.soundId);
  const playNotificationSoundEnabled = useSessionStore((s) => s.playNotificationSound);
  const hostSettings = useSessionStore((s) => s.hostSettings);

  const setSoundId = useSessionStore((s) => s.setSoundId);
  const setPlayNotificationSound = useSessionStore((s) => s.setPlayNotificationSound);
  const setNotificationsEnabled = useSessionStore((s) => s.setNotificationsEnabled);
  const pushToast = useUiStore((s) => s.pushToast);
  const closeSettings = useUiStore((s) => s.closeSettings);
  const setNotificationsOpen = useUiStore((s) => s.setNotificationsOpen);

  const [frequency, setFrequency] = useState<'every-reply' | 'task-complete'>('every-reply');
  const [showBadge, setShowBadge] = useState<boolean>(true);
  const [customSoundName, setCustomSoundName] = useState<string | null>(() =>
    useSessionStore.getState().cache?.readCustomSound()?.name ?? null,
  );
  const customSoundInputRef = useRef<HTMLInputElement | null>(null);
  const [browserNotifPerm, setBrowserNotifPerm] = useState<string>(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
  );

  const bridge = getDesktopBridge();
  const isDesktop = Boolean(bridge);
  const [desktopNotifPerm, setDesktopNotifPerm] = useState<'granted' | 'denied' | 'default' | null>(null);

  useEffect(() => {
    void api
      .getNotificationSettings()
      .then((r) => setFrequency(r.frequency))
      .catch(() => undefined);
    if (bridge?.notify) {
      void bridge.notify.getPermission?.().then((p) => {
        if (p) setDesktopNotifPerm(p);
      }).catch(() => undefined);
      void bridge.notify.getPreferences?.().then((prefs) => {
        if (prefs?.frequency) setFrequency(prefs.frequency);
        if (typeof prefs?.showBadge === 'boolean') setShowBadge(prefs.showBadge);
        if (prefs?.sound) setSoundId(prefs.sound);
        setCustomSoundName(prefs?.customSoundName ?? null);
        if (typeof prefs?.enabled === 'boolean') {
          const cur = useSessionStore.getState().hostSettings;
          useSessionStore.getState().setHostSettingsLocal({
            ...cur,
            notifications: { ...cur.notifications, isEnabled: prefs.enabled },
          });
        }
      }).catch(() => undefined);
    }
  }, [bridge, setSoundId]);

  const handlePickCustomSound = async () => {
    if (bridge?.notify?.pickCustomSound) {
      try {
        const next = await bridge.notify.pickCustomSound();
        if (!next) return;
        setSoundId(next.sound);
        setCustomSoundName(next.customSoundName ?? null);
        void playNotificationSound('custom');
        pushToast(bi('已设置自定义提示音', 'Custom notification sound set', lang), 'success');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : bi('音频加载失败', 'Failed to set sound', lang), 'danger');
      }
      return;
    }
    customSoundInputRef.current?.click();
  };

  const handleBrowserCustomSoundFile = (file: File | undefined) => {
    if (!file) return;
    if (file.size > 1.2 * 1024 * 1024) {
      pushToast(bi('网页版自定义提示音请控制在 1.2MB 以内', 'Browser custom sound must be 1.2 MB or smaller', lang), 'warning');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl.startsWith('data:')) return;
      const saved = useSessionStore.getState().cache?.writeCustomSound({ name: file.name, dataUrl }) ?? false;
      if (!saved) {
        pushToast(bi('浏览器存储空间不足，无法保存该提示音', 'Browser storage quota exceeded for custom sound', lang), 'warning');
        return;
      }
      setCustomSoundName(file.name);
      setSoundId('custom');
      void playNotificationSound('custom', dataUrl);
      pushToast(bi('已设置自定义提示音', 'Custom notification sound set', lang), 'success');
    };
    reader.readAsDataURL(file);
  };

  const handleClearCustomSound = async () => {
    if (bridge?.notify?.clearCustomSound) {
      try {
        const next = await bridge.notify.clearCustomSound();
        setCustomSoundName(null);
        setSoundId(next.sound);
        pushToast(bi('已清除自定义提示音', 'Custom sound cleared', lang), 'success');
      } catch {
        // ignore
      }
      return;
    }
    useSessionStore.getState().cache?.writeCustomSound(null);
    setCustomSoundName(null);
    if (soundId === 'custom') setSoundId('ping-1-open-blip');
    pushToast(bi('已清除自定义提示音', 'Custom sound cleared', lang), 'success');
  };

  return (
    <div data-testid="settings-panel-notifications" className="space-y-5">
      {/* Notification preferences */}
      <section className="space-y-2">
        <div className="text-[12px] font-medium text-[var(--rok-text-muted)]">
          {bi('通知设置', 'Notification Preferences', lang)}
        </div>
        <div className="p-4 rounded-[16px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] space-y-3.5">
          <div className="flex items-center justify-between gap-3" data-setting-item-id="notifications.enabled">
            <div>
              <div className="text-[13.5px] font-medium">{bi('启用通知', 'Notifications enabled', lang)}</div>
              <div className="text-[12px] text-[var(--rok-text-muted)]">
                {bi('接收 Bot 回复与任务完成提醒', 'Receive alerts for Bot replies and completed tasks', lang)}
              </div>
            </div>
            <RokBotSwitch
              testId="settings-notifications-enabled-switch"
              checked={hostSettings.notifications?.isEnabled ?? true}
              onChange={(checked) => {
                void setNotificationsEnabled(checked);
              }}
            />
          </div>

          <div className="pt-3 border-t border-[var(--rok-border-subtle)] flex items-center justify-between gap-3" data-setting-item-id="notifications.play-sound">
            <div>
              <div className="text-[13.5px] font-medium">
                {bi('播放通知提示音', 'Play notification sound', lang)}
              </div>
              <div className="text-[12px] text-[var(--rok-text-muted)]">
                {bi('独立控制声音播放，关闭后仅显示静默横幅', 'Control alert audio independently from banners', lang)}
              </div>
            </div>
            <RokBotSwitch
              testId="settings-play-sound-switch"
              checked={playNotificationSoundEnabled && hostSettings.playNotificationSound !== false}
              onChange={(checked) => {
                setPlayNotificationSound(checked);
                void bridge?.notify?.setPreferences?.({ playSound: checked });
              }}
            />
          </div>

          <div className="pt-3 border-t border-[var(--rok-border-subtle)] flex items-center justify-between" data-setting-item-id="notifications.frequency">
            <span className="text-[13.5px] font-medium">{bi('通知频率', 'Frequency', lang)}</span>
            <RokBotSelect
              size="sm"
              value={frequency}
              options={[
                { value: 'every-reply', label: bi('每条回复', 'Every reply', lang) },
                { value: 'task-complete', label: bi('仅任务完成', 'Task complete only', lang) },
              ]}
              onChange={(val) => {
                const f = val as 'every-reply' | 'task-complete';
                setFrequency(f);
                void api.updateNotificationSettings(f);
                void bridge?.notify?.setPreferences?.({ frequency: f });
              }}
            />
          </div>

          {isDesktop && (
            <div className="pt-3 border-t border-[var(--rok-border-subtle)] flex items-center justify-between gap-3" data-setting-item-id="notifications.badge">
              <div>
                <div className="text-[13.5px] font-medium">
                  {bi('任务栏 / 图标未读角标', 'Taskbar & Dock unread badge', lang)}
                </div>
                <div className="text-[12px] text-[var(--rok-text-muted)]">
                  {bi('在应用图标右上角实时显示未读消息数', 'Show live unread count on the app icon', lang)}
                </div>
              </div>
              <RokBotSwitch
                testId="settings-notify-badge-switch"
                checked={showBadge}
                onChange={(checked) => {
                  setShowBadge(checked);
                  void bridge?.notify?.setPreferences?.({ showBadge: checked });
                }}
              />
            </div>
          )}

          {!isDesktop && browserNotifPerm !== 'unsupported' && (
            <div className="flex items-center justify-between pt-3 border-t border-[var(--rok-border-subtle)] text-xs">
              <span className="text-[var(--rok-text-secondary)]">
                {bi('浏览器通知权限', 'Browser notification permission', lang)}:{' '}
                <strong className="text-[var(--rok-text-primary)]">{browserNotifPerm}</strong>
              </span>
              {browserNotifPerm !== 'granted' && (
                <button
                  type="button"
                  data-testid="settings-request-browser-notif-btn"
                  onClick={() => {
                    if (typeof Notification !== 'undefined' && typeof Notification.requestPermission === 'function') {
                      void Notification.requestPermission().then((p) => setBrowserNotifPerm(p));
                    }
                  }}
                  className="h-7 px-3 rounded-full bg-[var(--rok-bg-surface-2)] font-semibold cursor-pointer"
                >
                  {bi('请求授权', 'Request permission', lang)}
                </button>
              )}
            </div>
          )}

          <div className="pt-2 flex flex-wrap items-center gap-2" data-setting-item-id="notifications.test-push">
            <button
              type="button"
              data-testid="settings-open-notifications-btn"
              onClick={() => {
                closeSettings();
                setNotificationsOpen(true);
              }}
              className="h-8 px-4 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-xs font-semibold cursor-pointer"
            >
              <Bell className="w-3.5 h-3.5 inline mr-1" />
              {bi('通知中心', 'Notifications Center', lang)}
            </button>

            <button
              type="button"
              data-testid="settings-send-test-push-btn"
              onClick={() => {
                void (async () => {
                  if (bridge?.notify?.show) {
                    try {
                      await bridge.notify.show({
                        title: bi('RokBot 测试通知', 'RokBot Test Notification', lang),
                        body: bi('桌面通知与提示音运行正常', 'Desktop notifications and sound are working', lang),
                        agentId: useRosterStore.getState().selectedAgentId ?? undefined,
                        messageId: `test-${Date.now()}`,
                        sound: soundId,
                        force: true,
                      });
                    } catch {
                      // ignore desktop bridge error and still attempt host push
                    }
                    void api.testPush().catch(() => api.sendTestNotification().catch(() => undefined));
                    pushToast(bi('已发送测试通知', 'Test notification sent', lang), 'success');
                    return;
                  }
                  try {
                    await api.testPush();
                  } catch {
                    await api.sendTestNotification().catch(() => undefined);
                  }
                  try {
                    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
                      const webNotif = new Notification(bi('RokBot 测试通知', 'RokBot Test Notification', lang), {
                        body: bi('通知与提示音运行正常', 'Notifications and sound are working', lang),
                      });
                      webNotif.onclick = () => {
                        if (typeof window !== 'undefined') window.focus();
                        webNotif.close();
                      };
                    }
                    void playNotificationSound(soundId);
                    pushToast(bi('已发送测试通知', 'Test notification sent', lang), 'success');
                  } catch {
                    pushToast(bi('推送测试失败', 'Push test failed', lang), 'danger');
                  }
                })();
              }}
              className="h-8 px-4 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)] text-xs font-semibold cursor-pointer"
            >
              <ShieldAlert className="w-3.5 h-3.5 inline mr-1" />
              {bi('发送测试推送', 'Send test push', lang)}
            </button>

            {bridge?.notify && (
              <>
                {desktopNotifPerm && desktopNotifPerm !== 'granted' && bridge.notify.requestPermission && (
                  <button
                    type="button"
                    data-testid="settings-native-notif-perm-btn"
                    onClick={() => {
                      void bridge.notify.requestPermission?.().then((p) => {
                        if (p) setDesktopNotifPerm(p);
                      });
                    }}
                    className="h-8 px-3.5 rounded-full bg-[var(--rok-bg-surface-2)] text-xs font-semibold cursor-pointer"
                  >
                    {bi('授权系统通知', 'Grant OS Permission', lang)}
                  </button>
                )}
                {bridge.notify.openSettings && (
                  <button
                    type="button"
                    data-testid="settings-native-notif-os-btn"
                    onClick={() => void bridge.notify.openSettings?.()}
                    className="h-8 px-3.5 rounded-full border border-[var(--rok-border)] text-xs font-semibold cursor-pointer"
                  >
                    {bi('系统通知设置', 'OS Notification Settings', lang)}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </section>

      {/* 5 Notification Sounds Preview (from design-tokens assets) */}
      <section className="space-y-2">
        <div className="text-[12px] font-medium text-[var(--rok-text-muted)]">
          {bi('提示音预览（5 种）', 'Notification Sounds (5)', lang)}
        </div>
        <div
          data-testid="settings-sounds-list"
          data-setting-item-id="notifications.sounds"
          className="p-4 rounded-[16px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] space-y-1.5"
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--rok-text-secondary)] mb-1">
            <Volume2 className="w-3.5 h-3.5" />
            <span>{bi('选择并试听提醒音效', 'Choose and preview alert sound', lang)}</span>
          </div>
          {SOUND_OPTIONS.map((s) => (
            <div
              key={s.id}
              className={`px-3 py-2 rounded-[12px] flex items-center justify-between ${
                soundId === s.id
                  ? 'bg-[var(--rok-bg-surface-2)] font-semibold'
                  : 'hover:bg-[var(--rok-bg-surface-2)]/50'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  setSoundId(s.id);
                  void bridge?.notify?.setPreferences?.({ sound: s.id });
                  void playNotificationSound(s.id);
                }}
                className="flex-1 text-left text-sm flex items-center gap-2 cursor-pointer"
              >
                <span
                  className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                    soundId === s.id ? 'border-[var(--rok-accent)] bg-[var(--rok-accent)] text-[var(--rok-accent-text)]' : 'border-[var(--rok-border)]'
                  }`}
                >
                  {soundId === s.id && <Check className="w-2.5 h-2.5" />}
                </span>
                <span>{bi(s.labelZh, s.labelEn, lang)}</span>
              </button>
              <button
                type="button"
                data-testid={`sound-preview-${s.id}`}
                onClick={() => void playNotificationSound(s.id)}
                className="h-7 px-2.5 rounded-full bg-[var(--rok-bg-card)] border border-[var(--rok-border)] text-xs flex items-center gap-1 cursor-pointer"
              >
                <Play className="w-3 h-3" />
                <span>{bi('试听', 'Preview', lang)}</span>
              </button>
            </div>
          ))}

          {/* Custom notification sound */}
          <div className="pt-2 mt-1 border-t border-[var(--rok-border-subtle)]">
            <input
              ref={customSoundInputRef}
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={(e) => {
                handleBrowserCustomSoundFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <div
              data-testid="sound-custom-row"
              className={`px-3 py-2 rounded-[12px] flex items-center justify-between gap-2 flex-wrap ${
                soundId === 'custom'
                  ? 'bg-[var(--rok-bg-surface-2)] font-semibold'
                  : 'hover:bg-[var(--rok-bg-surface-2)]/50'
              }`}
            >
              <button
                type="button"
                disabled={!customSoundName}
                onClick={() => {
                  if (!customSoundName) return;
                  setSoundId('custom');
                  void bridge?.notify?.setPreferences?.({ sound: 'custom' });
                  void playNotificationSound('custom');
                }}
                className={`flex-1 min-w-0 text-left text-sm flex items-center gap-2 ${
                  customSoundName ? 'cursor-pointer' : 'cursor-default opacity-80'
                }`}
              >
                <span
                  className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                    soundId === 'custom'
                      ? 'border-[var(--rok-accent)] bg-[var(--rok-accent)] text-[var(--rok-accent-text)]'
                      : 'border-[var(--rok-border)]'
                  }`}
                >
                  {soundId === 'custom' && <Check className="w-2.5 h-2.5" />}
                </span>
                <span className="truncate">
                  {customSoundName
                    ? `${bi('自定义', 'Custom', lang)}: ${customSoundName}`
                    : bi('自定义提示音（WAV / MP3 / M4A / OGG）', 'Custom Sound (WAV / MP3 / M4A / OGG)', lang)}
                </span>
              </button>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  data-testid="sound-custom-pick-btn"
                  onClick={() => void handlePickCustomSound()}
                  className="h-7 px-2.5 rounded-full bg-[var(--rok-bg-card)] border border-[var(--rok-border)] text-xs font-medium cursor-pointer"
                >
                  {customSoundName ? bi('更换', 'Change', lang) : bi('选择音频', 'Choose', lang)}
                </button>
                {customSoundName && (
                  <>
                    <button
                      type="button"
                      data-testid="sound-custom-preview-btn"
                      onClick={() => void playNotificationSound('custom')}
                      className="h-7 px-2.5 rounded-full bg-[var(--rok-bg-card)] border border-[var(--rok-border)] text-xs flex items-center gap-1 cursor-pointer"
                    >
                      <Play className="w-3 h-3" />
                      <span>{bi('试听', 'Preview', lang)}</span>
                    </button>
                    <button
                      type="button"
                      data-testid="sound-custom-clear-btn"
                      onClick={() => void handleClearCustomSound()}
                      className="h-7 px-2.5 rounded-full border border-[var(--rok-border)] text-xs text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)] cursor-pointer"
                    >
                      {bi('清除', 'Clear', lang)}
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      <MicrophoneSettingsSection lang={lang} />
    </div>
  );
};
