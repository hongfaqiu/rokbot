import React from 'react';
import { RefreshCw, Volume2, VolumeX } from 'lucide-react';
import { bi } from '@/lib/i18n';
import { ClientSilenceVad, SoftwareMicAgc, VOICE_VAD_PACING_OPTIONS, type VoiceVadPacing } from '@/lib/voice-audio';
import { getVadThresholdsForSensitivity, writeMicPreferences, type AudioInputDeviceOption, type MicPreferences } from '@/lib/mic-capture';
import type { SetBotVoiceModelRoute, SetBotVoiceModelRouteResponse } from '@rokbot/protocol';
import type { Lang } from '@/lib/i18n';
import type { ToastItem } from '@/stores/ui-store';
import { SPEED_PRESETS, VOICE_LANGUAGES, formatSpeedChip, turnDetectionForPacing, type VoiceOptionPill } from './helpers';

export interface VoiceCallSettingsPanelProps {
  includeSpeakerToggle?: boolean;
  agentId: string | null;
  applyVadPacing: (nextPacing: VoiceVadPacing) => void;
  applyVoicePref: (nextVoice: string, rawSpeed: number, nextLanguage?: string) => void;
  lang: Lang;
  micAgcRef: React.RefObject<SoftwareMicAgc | null>;
  micDevices: Array<AudioInputDeviceOption>;
  micPref: MicPreferences;
  micPrefRef: React.RefObject<MicPreferences>;
  modelSummary: { ok: boolean; revision: string; defaultRoute: { profileId: string; effort: "auto" | "none" | "default" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra" | "persistent"; fallbacks: Array<{ profileId: string; effort: "auto" | "none" | "default" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra" | "persistent"; order?: number | undefined; }>; } | null; botRoutes: Record<string, { profileId: string; effort: "auto" | "none" | "default" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra" | "persistent"; fallbacks: Array<{ profileId: string; effort: "auto" | "none" | "default" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra" | "persistent"; order?: number | undefined; }>; }>; profiles: Array<{ id: string; name: string; providerId: string; providerName: string; model: string; authType: "none" | "api-key" | "oauth"; accountLabel?: string | undefined; oauthStatus?: "error" | "expired" | "connected" | undefined; oauthExpiresAtMs?: number | undefined; efforts?: Array<"auto" | "none" | "default" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra" | "persistent"> | undefined; contextWindowTokens?: number | undefined; summaryThresholdTokens?: number | undefined; }>; canEditDefaultRoute: boolean; voiceCallRoute?: { profileId: string; effort: "auto" | "none" | "default" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra" | "persistent"; } | null | undefined; botVoiceRoutes?: Record<string, { profileId: string; effort: "auto" | "none" | "default" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra" | "persistent"; }> | undefined; } | null;
  phase: "failed" | "connecting" | "live" | "reconnecting" | "ending";
  prefFeedback: "none" | "applied" | "saved";
  pushToast: (message: string, tone?: ToastItem["tone"], opts?: { durationMs?: number; action?: { label: string; onClick: () => void; }; }) => void;
  refreshMicDevices: () => Promise<void>;
  selectedLanguage: string;
  selectedVoice: string;
  setMicPref: React.Dispatch<React.SetStateAction<MicPreferences>>;
  setSpeakerMuted: React.Dispatch<React.SetStateAction<boolean>>;
  speakerMuted: boolean;
  speed: number;
  startMicRef: React.RefObject<(() => Promise<void>) | null>;
  switchBotVoiceModelRoute: (agentId: string, body: SetBotVoiceModelRoute) => Promise<SetBotVoiceModelRouteResponse>;
  vadPacing: VoiceVadPacing;
  vadPacingRef: React.RefObject<VoiceVadPacing>;
  vadRef: React.RefObject<ClientSilenceVad | null>;
  voicePills: Array<VoiceOptionPill>;
  wsRef: React.RefObject<WebSocket | null>;
}

export const VoiceCallSettingsPanel: React.FC<VoiceCallSettingsPanelProps> = ({
  includeSpeakerToggle = false,
  agentId,
  applyVadPacing,
  applyVoicePref,
  lang,
  micAgcRef,
  micDevices,
  micPref,
  micPrefRef,
  modelSummary,
  phase,
  prefFeedback,
  pushToast,
  refreshMicDevices,
  selectedLanguage,
  selectedVoice,
  setMicPref,
  setSpeakerMuted,
  speakerMuted,
  speed,
  startMicRef,
  switchBotVoiceModelRoute,
  vadPacing,
  vadPacingRef,
  vadRef,
  voicePills,
  wsRef,
}) => {
  return (
    <div data-testid="voice-call-settings-panel" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[13.5px] font-semibold text-[var(--rok-text-primary)]">
          {bi('通话设置', 'Call Settings', lang)}
        </div>
        {includeSpeakerToggle && (
          <button
            type="button"
            data-testid="voice-call-speaker-btn"
            aria-pressed={speakerMuted}
            onClick={() => setSpeakerMuted((s) => !s)}
            className={`h-7 px-2.5 rounded-full border text-[11.5px] inline-flex items-center gap-1.5 cursor-pointer transition ${
              speakerMuted
                ? 'border-[var(--rok-danger)]/50 bg-[var(--rok-danger)]/10 text-[var(--rok-danger)]'
                : 'border-[var(--rok-border)] bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-primary)]'
            }`}
          >
            {speakerMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            {speakerMuted ? bi('扬声器已关', 'Speaker Off', lang) : bi('扬声器已开', 'Speaker On', lang)}
          </button>
        )}
      </div>

      {/* Language selector */}
      {agentId && modelSummary?.profiles && modelSummary.profiles.length > 0 && (() => {
        const currentVoiceProfileId = modelSummary.botVoiceRoutes?.[agentId]?.profileId ?? '';
        const globalVoiceProfileId = modelSummary.voiceCallRoute?.profileId ?? '';
        return (
          <div className="space-y-1.5">
            <div className="text-[12px] font-medium text-[var(--rok-text-secondary)]">
              {bi('通话模型', 'Voice Model', lang)}
            </div>
            <select
              data-testid="voice-call-model-select"
              value={currentVoiceProfileId}
              onChange={(e) => {
                const next = e.target.value;
                void switchBotVoiceModelRoute(agentId, { profileId: next || null })
                  .then(() => {
                    pushToast(
                      bi('已更新语音通话模型，下一句生效', 'Voice call model updated for next turn', lang),
                      'success',
                    );
                  })
                  .catch((err) => {
                    pushToast(err instanceof Error ? err.message : bi('切换失败', 'Switch failed', lang), 'danger');
                  });
              }}
              className="w-full h-8 px-2.5 rounded-lg border border-[var(--rok-border)] bg-[var(--rok-bg-card)] text-[12px] text-[var(--rok-text-primary)] outline-none cursor-pointer"
            >
              <option value="">
                {globalVoiceProfileId
                  ? bi('跟随全局通话模型', 'Follow global voice model', lang)
                  : bi('跟随 Bot 模型', 'Follow Bot model', lang)}
              </option>
              {modelSummary.profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name || p.model} · {p.model}
                </option>
              ))}
            </select>
          </div>
        );
      })()}

      <div className="space-y-1.5">
        <div className="text-[12px] font-medium text-[var(--rok-text-secondary)]">
          {bi('语言', 'Language', lang)}
        </div>
        <div data-testid="voice-call-language-chips" className="flex flex-wrap gap-1.5">
          {VOICE_LANGUAGES.map((item) => {
            const active = selectedLanguage === item.code;
            return (
              <button
                key={item.code}
                type="button"
                aria-pressed={active}
                onClick={() => applyVoicePref(selectedVoice, speed, item.code)}
                className={`h-7 px-2.5 rounded-full text-[12px] shrink-0 transition cursor-pointer border ${
                  active
                    ? 'border-[var(--rok-text-primary)] bg-[var(--rok-bg-surface-2)] font-semibold text-[var(--rok-text-primary)]'
                    : 'border-[var(--rok-border)] bg-[var(--rok-bg-card)] text-[var(--rok-text-secondary)] hover:bg-[var(--rok-bg-surface-2)]/60'
                }`}
              >
                {bi(item.zh, item.en, lang)}
              </button>
            );
          })}
        </div>
      </div>

      {/* Voice selector */}
      <div className="space-y-1.5">
        <div className="text-[12px] font-medium text-[var(--rok-text-secondary)]">
          {bi('音色', 'Voice', lang)}
        </div>
        <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
          {voicePills.map((vp) => {
            const active = selectedVoice === vp.id;
            return (
              <button
                key={vp.id || 'auto'}
                type="button"
                data-testid={`voice-pill-${vp.id || 'auto'}`}
                aria-pressed={active}
                onClick={() => applyVoicePref(vp.id, speed, selectedLanguage)}
                className={`h-7 px-3 rounded-full text-[12px] transition cursor-pointer border ${
                  active
                    ? 'border-[var(--rok-text-primary)] bg-[var(--rok-bg-surface-2)] font-semibold text-[var(--rok-text-primary)]'
                    : 'border-[var(--rok-border)] bg-[var(--rok-bg-card)] text-[var(--rok-text-secondary)] hover:bg-[var(--rok-bg-surface-2)]/60'
                }`}
              >
                {vp.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Speed slider + preset chips (0.5x, 0.75x, 1x, 1.25x, 1.5x, 2x) */}
      <div className="space-y-2">
        <div className="flex items-center gap-2.5">
          <span className="text-[12px] font-medium text-[var(--rok-text-secondary)] shrink-0">
            {bi('语速', 'Speed', lang)}
          </span>
          <input
            type="range"
            data-testid="voice-speed-slider"
            min="0.5"
            max="2.0"
            step="0.1"
            value={speed}
            onChange={(e) => applyVoicePref(selectedVoice, Number(e.target.value), selectedLanguage)}
            className="flex-1 accent-[var(--rok-text-primary)] cursor-pointer"
          />
          <span
            data-testid="voice-speed-value"
            className="text-[12.5px] font-mono tabular-nums font-medium w-10 text-right shrink-0"
          >
            {speed.toFixed(1)}×
          </span>
          <button
            type="button"
            data-testid="voice-speed-reset-btn"
            onClick={() => applyVoicePref(selectedVoice, 1.0, selectedLanguage)}
            className="h-7 px-2.5 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)] text-[11.5px] text-[var(--rok-text-secondary)] cursor-pointer shrink-0"
          >
            {bi('默认', 'Default', lang)}
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {SPEED_PRESETS.map((preset) => {
            const active = Math.abs(speed - preset) < 0.04;
            return (
              <button
                key={preset}
                type="button"
                aria-pressed={active}
                onClick={() => applyVoicePref(selectedVoice, preset, selectedLanguage)}
                className={`h-7 px-2.5 rounded-full text-[11.5px] font-mono transition cursor-pointer border ${
                  active
                    ? 'border-[var(--rok-text-primary)] bg-[var(--rok-bg-surface-2)] font-semibold text-[var(--rok-text-primary)]'
                    : 'border-[var(--rok-border)] bg-[var(--rok-bg-card)] text-[var(--rok-text-secondary)] hover:bg-[var(--rok-bg-surface-2)]/60'
                }`}
              >
                {formatSpeedChip(preset)}
              </button>
            );
          })}
        </div>
      </div>

      {/* Turn pacing: 4 presets (fast / normal / long / manual commit) */}
      <div className="space-y-1.5">
        <div className="text-[12px] font-medium text-[var(--rok-text-secondary)]">
          {bi('断句节奏', 'Turn pacing', lang)}
        </div>
        <div data-testid="voice-vad-pacing-chips" className="flex flex-wrap gap-1.5">
          {VOICE_VAD_PACING_OPTIONS.map((opt) => {
            const active = vadPacing === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                data-testid={`voice-vad-pacing-${opt.id}`}
                aria-pressed={active}
                onClick={() => applyVadPacing(opt.id)}
                className={`h-7 px-2.5 rounded-full text-[11.5px] transition cursor-pointer border ${
                  active
                    ? 'border-[var(--rok-text-primary)] bg-[var(--rok-bg-surface-2)] font-semibold text-[var(--rok-text-primary)]'
                    : 'border-[var(--rok-border)] bg-[var(--rok-bg-card)] text-[var(--rok-text-secondary)] hover:bg-[var(--rok-bg-surface-2)]/60'
                }`}
              >
                {bi(opt.zhLabel, opt.enLabel, lang)}
              </button>
            );
          })}
        </div>
      </div>

      {/* Microphone input device, sensitivity, gain & AEC */}
      <div className="space-y-2.5 pt-2 border-t border-[var(--rok-border-subtle)]">
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-[var(--rok-text-secondary)]">
              {bi('麦克风', 'Microphone', lang)}
            </span>
            <button
              type="button"
              data-testid="voice-call-mic-refresh-btn"
              onClick={() => void refreshMicDevices()}
              className="text-[11px] text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)] inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              {bi('刷新', 'Refresh', lang)}
            </button>
          </div>
          <select
            data-testid="voice-call-mic-select"
            value={micPref.deviceId}
            onChange={(e) => {
              const next = writeMicPreferences({ deviceId: e.target.value });
              micPrefRef.current = next;
              setMicPref(next);
              if (phase === 'live') {
                void startMicRef.current?.();
              }
            }}
            className="w-full h-8 px-2.5 rounded-lg border border-[var(--rok-border)] bg-[var(--rok-bg-card)] text-[12px] text-[var(--rok-text-primary)] outline-none cursor-pointer"
          >
            <option value="">{bi('系统默认麦克风', 'System default microphone', lang)}</option>
            {micDevices.map((d) => (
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

        <div className="space-y-1.5">
          <div className="text-[12px] font-medium text-[var(--rok-text-secondary)]">
            {bi('收音灵敏度', 'Pickup Sensitivity', lang)}
          </div>
          <div data-testid="voice-mic-sensitivity-chips" className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'auto', zh: '自动增益', en: 'Auto' },
                { id: 'high', zh: '高灵敏（远场）', en: 'High (Far-field)' },
                { id: 'normal', zh: '标准', en: 'Standard' },
              ] as const
            ).map((opt) => {
              const active = micPref.sensitivity === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`voice-mic-sensitivity-${opt.id}`}
                  aria-pressed={active}
                  onClick={() => {
                    const next = writeMicPreferences({ sensitivity: opt.id });
                    micPrefRef.current = next;
                    setMicPref(next);
                    const th = getVadThresholdsForSensitivity(opt.id);
                    micAgcRef.current?.updateConfig({
                      enabled: next.autoBoost,
                      manualGain: next.inputGain,
                      targetRms: th.agcTargetRms,
                      maxGain: th.agcMaxGain,
                    });
                    vadRef.current?.updateConfig({
                      speechThreshold: th.clientSpeechThreshold,
                      silenceThreshold: th.clientSilenceThreshold,
                    });
                    const ws = wsRef.current;
                    if (ws && ws.readyState === WebSocket.OPEN) {
                      try {
                        ws.send(
                          JSON.stringify({
                            type: 'session.update',
                            session: {
                              turn_detection: turnDetectionForPacing(vadPacingRef.current, opt.id),
                            },
                          }),
                        );
                      } catch {
                        // ignore
                      }
                    }
                  }}
                  className={`h-7 px-2.5 rounded-full text-[11.5px] transition cursor-pointer border ${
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

        <div className="flex items-center gap-2.5">
          <span className="text-[12px] font-medium text-[var(--rok-text-secondary)] shrink-0">
            {bi('麦克风增益', 'Input Gain', lang)}
          </span>
          <input
            type="range"
            data-testid="voice-mic-gain-slider"
            min="1.0"
            max="4.0"
            step="0.25"
            value={micPref.inputGain}
            onChange={(e) => {
              const gain = Number(e.target.value);
              const next = writeMicPreferences({ inputGain: gain });
              micPrefRef.current = next;
              setMicPref(next);
              micAgcRef.current?.updateConfig({ manualGain: next.inputGain });
            }}
            className="flex-1 accent-[var(--rok-text-primary)] cursor-pointer"
          />
          <span className="text-[12px] font-mono tabular-nums font-medium w-10 text-right shrink-0">
            {micPref.inputGain.toFixed(1)}×
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] font-medium text-[var(--rok-text-secondary)]">
            {bi('通话回声消除', 'Echo Cancellation', lang)}
          </span>
          <button
            type="button"
            data-testid="voice-mic-aec-toggle"
            aria-pressed={micPref.callEchoCancellation}
            onClick={() => {
              const next = writeMicPreferences({
                callEchoCancellation: !micPref.callEchoCancellation,
              });
              micPrefRef.current = next;
              setMicPref(next);
              if (phase === 'live') {
                void startMicRef.current?.();
              }
            }}
            className={`h-7 px-2.5 rounded-full text-[11.5px] transition cursor-pointer border ${
              micPref.callEchoCancellation
                ? 'border-[var(--rok-text-primary)] bg-[var(--rok-bg-surface-2)] font-semibold text-[var(--rok-text-primary)]'
                : 'border-[var(--rok-border)] bg-[var(--rok-bg-card)] text-[var(--rok-text-secondary)] hover:bg-[var(--rok-bg-surface-2)]/60'
            }`}
          >
            {micPref.callEchoCancellation ? bi('已开启', 'On', lang) : bi('已关闭', 'Off', lang)}
          </button>
        </div>
      </div>

      <p data-testid="voice-pref-feedback" className="text-[11.5px] text-[var(--rok-text-muted)] m-0">
        {prefFeedback === 'applied'
          ? bi('已保存 · 将从下一句回复开始生效', 'Applied from next reply', lang)
          : prefFeedback === 'saved'
            ? bi('已保存 · 将在下次通话生效', 'Saved for next call', lang)
            : bi(
                '设置按 Bot 保存，通话中更改从下一句回复开始生效。',
                'Saved per Bot. Changes apply starting from the next reply.',
                lang,
              )}
      </p>
    </div>
  );
};
