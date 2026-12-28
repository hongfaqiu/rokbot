import React from 'react';
import {
  BadgeCheck,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  Compass,
  Eraser,
  FileText,
  Flame,
  LayoutTemplate,
  Lightbulb,
  ListChecks,
  MessageCircle,
  Puzzle,
  RefreshCw,
  Scissors,
  Search,
  ShieldAlert,
  Sparkles,
  Target,
  Wand2,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react';

const ICON_NAME_MAP: Record<string, LucideIcon> = {
  sparkles: Sparkles,
  compass: Compass,
  'message-circle': MessageCircle,
  'list-checks': ListChecks,
  'shield-alert': ShieldAlert,
  'clipboard-list': ClipboardList,
  target: Target,
  'layout-template': LayoutTemplate,
  'refresh-cw': RefreshCw,
  lightbulb: Lightbulb,
  'badge-check': BadgeCheck,
  eraser: Eraser,
  'book-open': BookOpen,
  puzzle: Puzzle,
  zap: Zap,
  wand: Wand2,
  wrench: Wrench,
  check: CheckCircle2,
  'file-text': FileText,
  search: Search,
  flame: Flame,
  scissors: Scissors,
};

// Backward-compatible mapping from legacy built-in emoji strings to Lucide icons
const LEGACY_EMOJI_TO_ICON_NAME: Record<string, string> = {
  '✨': 'sparkles',
  '🧭': 'compass',
  '🗣': 'message-circle',
  '🗣️': 'message-circle',
  '📋': 'list-checks',
  '🛡': 'shield-alert',
  '🛡️': 'shield-alert',
  '🔥': 'clipboard-list',
  '🎯': 'target',
  '📐': 'layout-template',
  '🛑': 'refresh-cw',
  '💡': 'lightbulb',
  '✅': 'badge-check',
  '✂️': 'eraser',
  '✂': 'eraser',
  '🧠': 'book-open',
  '🧩': 'puzzle',
  '⚡': 'zap',
};

const BUILTIN_ID_TO_ICON_NAME: Record<string, string> = {
  'advisor-polish': 'sparkles',
  'advisor-stuck': 'compass',
  'advisor-plain': 'message-circle',
  'advisor-progress': 'list-checks',
  'advisor-challenge': 'shield-alert',
  'shortcut-grill-me': 'clipboard-list',
  'shortcut-align': 'target',
  'shortcut-minimal-plan': 'layout-template',
  'shortcut-check-premise': 'refresh-cw',
  'shortcut-teach-me': 'lightbulb',
  'shortcut-real-evidence': 'badge-check',
  'shortcut-de-ai': 'eraser',
  'shortcut-retro': 'book-open',
};

export interface AdvisorIconPreset {
  name: string;
  labelZh: string;
  labelEn: string;
}

export const ADVISOR_ICON_PRESETS: AdvisorIconPreset[] = [
  { name: 'sparkles', labelZh: '星光', labelEn: 'Sparkles' },
  { name: 'compass', labelZh: '指南', labelEn: 'Compass' },
  { name: 'message-circle', labelZh: '对话', labelEn: 'Message' },
  { name: 'list-checks', labelZh: '清单', labelEn: 'Checklist' },
  { name: 'shield-alert', labelZh: '把关', labelEn: 'Shield' },
  { name: 'clipboard-list', labelZh: '问卷', labelEn: 'Clipboard' },
  { name: 'target', labelZh: '目标', labelEn: 'Target' },
  { name: 'layout-template', labelZh: '方案', labelEn: 'Layout' },
  { name: 'refresh-cw', labelZh: '换思路', labelEn: 'Refresh' },
  { name: 'lightbulb', labelZh: '启发', labelEn: 'Lightbulb' },
  { name: 'badge-check', labelZh: '验证', labelEn: 'BadgeCheck' },
  { name: 'eraser', labelZh: '精简', labelEn: 'Eraser' },
  { name: 'book-open', labelZh: '总结', labelEn: 'Book' },
  { name: 'puzzle', labelZh: '自定义', labelEn: 'Puzzle' },
  { name: 'zap', labelZh: '快捷', labelEn: 'Zap' },
  { name: 'wand', labelZh: '润色', labelEn: 'Wand' },
  { name: 'search', labelZh: '排查', labelEn: 'Search' },
  { name: 'wrench', labelZh: '工具', labelEn: 'Wrench' },
];

export function resolveCanonicalIconName(
  icon?: string,
  buttonId?: string,
): string | null {
  const trimmed = icon?.trim() ?? '';
  if (trimmed) {
    if (ICON_NAME_MAP[trimmed]) return trimmed;
    if (LEGACY_EMOJI_TO_ICON_NAME[trimmed]) return LEGACY_EMOJI_TO_ICON_NAME[trimmed]!;
    return null;
  }
  if (buttonId && BUILTIN_ID_TO_ICON_NAME[buttonId]) {
    return BUILTIN_ID_TO_ICON_NAME[buttonId]!;
  }
  return null;
}

export interface AdvisorIconProps {
  icon?: string;
  buttonId?: string;
  kind?: 'advisor' | 'shortcut';
  className?: string;
}

export const AdvisorIcon: React.FC<AdvisorIconProps> = ({
  icon,
  buttonId,
  kind,
  className = 'w-3.5 h-3.5 shrink-0',
}) => {
  const trimmed = icon?.trim() ?? '';
  const canonical = resolveCanonicalIconName(trimmed, buttonId);
  if (canonical) {
    const LucideComp = ICON_NAME_MAP[canonical]!;
    return (
      <LucideComp
        data-advisor-icon={canonical}
        aria-hidden="true"
        strokeWidth={1.85}
        className={className}
      />
    );
  }
  if (trimmed) {
    return (
      <span
        data-advisor-custom-icon="true"
        aria-hidden="true"
        className="inline-flex items-center justify-center leading-none text-[12px] shrink-0"
      >
        {trimmed}
      </span>
    );
  }
  const Fallback = kind === 'shortcut' ? Zap : Sparkles;
  return (
    <Fallback
      data-advisor-icon={kind === 'shortcut' ? 'zap' : 'sparkles'}
      aria-hidden="true"
      strokeWidth={1.85}
      className={className}
    />
  );
};
