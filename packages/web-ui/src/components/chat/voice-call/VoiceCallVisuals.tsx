import React from 'react';
import { bi } from '@/lib/i18n';
import { useRosterStore } from '@/stores/roster-store';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore, type VoiceCallPhase } from '@/stores/ui-store';
import { RokBotLivingAvatar } from '@/components/common/LivingAvatar';
import { formatCallDuration, type VoiceCallActivity } from './helpers';

export const ThinActivityTrack: React.FC<{
  phase: VoiceCallPhase;
  activity: VoiceCallActivity;
  level: number;
  muted: boolean;
}> = ({ phase, activity, level, muted }) => {
  const activeRatio =
    phase === 'failed' || (muted && activity !== 'agent-speaking')
      ? 0.12
      : activity === 'agent-speaking'
        ? Math.min(0.96, Math.max(0.24, 0.24 + level * 0.72))
        : activity === 'caller-speaking'
          ? Math.min(0.92, Math.max(0.22, level))
          : activity === 'agent-thinking'
            ? 0.42
            : phase === 'live'
              ? Math.min(0.45, Math.max(0.22, level))
              : 0.24;

  const barColor =
    phase === 'failed'
      ? 'bg-[var(--rok-danger)]'
      : phase === 'reconnecting'
        ? 'bg-amber-500'
        : muted && activity !== 'agent-speaking'
          ? 'bg-[var(--rok-text-muted)]/45'
          : activity === 'caller-speaking'
            ? 'bg-[#10B981]'
            : 'bg-[#14B8A6]';

  const offsetPct =
    activity === 'agent-thinking' || phase === 'connecting' || phase === 'reconnecting'
      ? '28%'
      : '16%';

  return (
    <div
      data-testid="voice-call-level-bar"
      data-activity={activity}
      data-muted={muted ? 'true' : 'false'}
      aria-label="Voice activity waveform"
      className="relative h-[3px] w-full rounded-full bg-[var(--rok-border-subtle)]/80 overflow-hidden"
    >
      <div
        className={`absolute top-0 bottom-0 rounded-full transition-all duration-100 ${barColor} ${
          activity === 'agent-thinking' || phase === 'connecting' ? 'animate-pulse' : ''
        }`}
        style={{
          left: offsetPct,
          width: `${Math.round(activeRatio * 68)}%`,
        }}
      />
    </div>
  );
};

export const DottedWaveform: React.FC<{
  phase: VoiceCallPhase;
  activity: VoiceCallActivity;
  level: number;
  muted: boolean;
  dotCount?: number;
}> = ({ phase, activity, level, muted, dotCount = 14 }) => {
  const dotColor =
    phase === 'failed'
      ? 'bg-[var(--rok-danger)]'
      : phase === 'reconnecting'
        ? 'bg-amber-500'
        : muted && activity !== 'agent-speaking'
          ? 'bg-[var(--rok-text-muted)]/45'
          : activity === 'agent-speaking'
            ? 'bg-[var(--rok-blue-accent)]'
            : activity === 'caller-speaking'
              ? 'bg-[var(--rok-success)]'
              : activity === 'agent-thinking'
                ? 'bg-[var(--rok-blue-accent)]/75'
                : phase === 'live'
                  ? 'bg-[var(--rok-blue-accent)]/55'
                  : 'bg-[var(--rok-text-muted)]/50';

  const center = (dotCount - 1) / 2;

  return (
    <div
      data-testid="voice-call-level-bar"
      data-activity={activity}
      data-muted={muted ? 'true' : 'false'}
      className="flex items-center gap-[3.5px] h-3.5"
      aria-label="Voice activity waveform"
    >
      {Array.from({ length: dotCount }).map((_, idx) => {
        const dist = Math.abs(idx - center) / Math.max(1, center);
        const envelope = Math.max(0.28, 1 - dist * 0.65);
        let heightPx = 3.5;
        if (phase === 'failed' || (muted && activity !== 'agent-speaking')) {
          heightPx = 3.5;
        } else if (activity === 'agent-speaking') {
          heightPx = 3.5 + 8.5 * Math.max(0.18, level) * envelope;
        } else if (activity === 'caller-speaking') {
          heightPx = 3.5 + 8.0 * Math.max(0.2, level) * envelope;
        } else if (activity === 'agent-thinking') {
          heightPx = 3.5 + 4.0 * envelope;
        } else if (phase === 'connecting' || phase === 'reconnecting') {
          heightPx = 3.2 + 2.4 * envelope;
        } else {
          heightPx = 3.2 + 2.2 * Math.min(1, level * 1.4) * envelope;
        }
        return (
          <span
            key={idx}
            className={`w-[3.5px] rounded-full transition-[height] duration-75 ${dotColor} ${
              activity === 'agent-thinking' || phase === 'connecting' ? 'animate-pulse' : ''
            }`}
            style={{
              height: `${heightPx.toFixed(1)}px`,
              ...(activity === 'agent-thinking' ? { animationDelay: `${(idx % 5) * 90}ms` } : {}),
            }}
          />
        );
      })}
    </div>
  );
};

/**
 * Green pulsing duration pill (`mm:ss`) shown when an active voice call continues
 * while the user navigates to another bot or back to the mobile list view.
 */
export const HiddenCallButton: React.FC<{ className?: string }> = ({ className = '' }) => {
  const voiceCallAgentId = useUiStore((s) => s.voiceCallAgentId);
  const voiceCallElapsedSec = useUiStore((s) => s.voiceCallElapsedSec);
  const voiceCallPhase = useUiStore((s) => s.voiceCallPhase);
  const setVoiceCallMeta = useUiStore((s) => s.setVoiceCallMeta);
  const setMobileView = useUiStore((s) => s.setMobileView);
  const agents = useRosterStore((s) => s.agents);
  const selectAgent = useRosterStore((s) => s.selectAgent);
  const lang = useSessionStore((s) => s.lang);

  if (!voiceCallAgentId) return null;
  const callAgent = agents.find((a) => a.id === voiceCallAgentId);
  const label = callAgent?.name ?? bi('语音通话', 'Voice call', lang);
  const callAgentStyle = (callAgent as { avatarStyle?: string } | undefined)?.avatarStyle;

  return (
    <button
      type="button"
      data-testid="hidden-call-button"
      onClick={() => {
        selectAgent(voiceCallAgentId);
        setMobileView('chat');
        setVoiceCallMeta({ voiceCallMinimized: false });
        window.dispatchEvent(
          new CustomEvent('rokbot:voice-call-expand', { detail: { agentId: voiceCallAgentId } }),
        );
      }}
      title={bi(`返回与 ${label} 的语音通话`, `Return to voice call with ${label}`, lang)}
      style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      className={`rok-titlebar-no-drag pointer-events-auto h-8 pl-2 pr-3 rounded-full bg-[#10B981] hover:bg-[#059669] text-white shadow-[0_6px_18px_rgba(16,185,129,0.35)] inline-flex items-center gap-1.5 text-[12px] font-semibold transition cursor-pointer shrink-0 ${className}`}
    >
      <span
        data-testid="hidden-call-pulse-dot"
        className={`w-2 h-2 rounded-full bg-white ${
          voiceCallPhase === 'failed' ? 'opacity-60' : 'animate-pulse'
        }`}
      />
      <RokBotLivingAvatar
        id={callAgent?.id ?? voiceCallAgentId}
        name={label}
        avatarShape={callAgent?.avatarShape}
        avatarColor={callAgent?.avatarColor}
        avatarStyle={callAgentStyle}
        avatarUrl={callAgent?.avatarUrl ?? undefined}
        avatarDataUrl={callAgent?.avatarDataUrl ?? undefined}
        avatarVersion={(callAgent as { avatarVersion?: string | number | null } | undefined)?.avatarVersion}
        size={18}
      />
      <span className="truncate max-w-[96px]">{label}</span>
      <span data-testid="hidden-call-duration" className="font-mono tabular-nums">
        {formatCallDuration(voiceCallElapsedSec)}
      </span>
    </button>
  );
};

/**
 * Post-call feedback sheet allowing quick thumbs rating and optional comment submission.
 */
export const VoiceCallFeedbackSheet: React.FC = () => null;
