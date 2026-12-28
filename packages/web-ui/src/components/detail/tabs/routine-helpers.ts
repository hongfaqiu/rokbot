import { type AutomationSummary, type VisualCronFrequency } from '@rokbot/protocol';

export type RoutineTriggerKind = 'cron' | 'webhook' | 'event' | 'manual';

export type RoutineItem = AutomationSummary & {
  triggerType?: RoutineTriggerKind | string;
  timeZone?: string;
  eventTrigger?: Record<string, unknown>;
  webhook?: { id: string } | null;
};

export const ROUTINE_TIMEZONES = [
  'Asia/Shanghai',
  'America/New_York',
  'America/Los_Angeles',
  'Europe/London',
  'UTC',
];

export const CRON_VISUAL_PRESETS = [
  { labelZh: '每天 09:00', labelEn: 'Daily 09:00', cron: '0 9 * * *' },
  { labelZh: '每小时', labelEn: 'Hourly', cron: '0 * * * *' },
  { labelZh: '工作日 09:00', labelEn: 'Weekdays 09:00', cron: '0 9 * * 1-5' },
  { labelZh: '每周一 10:00', labelEn: 'Mondays 10:00', cron: '0 10 * * 1' },
];

export function resolveRoutineTriggerType(r: RoutineItem): RoutineTriggerKind {
  if (r.triggerType === 'webhook' || r.schedule?.kind === 'webhook') return 'webhook';
  if (r.triggerType === 'event' || r.schedule?.kind === 'event') return 'event';
  if (r.triggerType === 'manual' || r.schedule?.kind === 'manual') return 'manual';
  return 'cron';
}

export function resolveRoutineCron(r: RoutineItem): string {
  return (r.schedule?.cron || r.cron || '').trim();
}

export function resolveRoutineTimeZone(r: RoutineItem): string {
  return (r.timeZone || r.schedule?.timeZone || '').trim();
}

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    return '';
  }
}

export function pad2(n: number): string {
  return String(Math.max(0, Math.trunc(n))).padStart(2, '0');
}

export function visualTimeValue(hour: number, minute: number): string {
  return `${pad2(hour)}:${pad2(minute)}`;
}

export function parseVisualTimeValue(value: string): { hour: number; minute: number } | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(value.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }
  return { hour, minute };
}

export const ROUTINE_VISUAL_FREQUENCIES: ReadonlyArray<{
  key: VisualCronFrequency;
  zh: string;
  en: string;
}> = [
  { key: 'hourly', zh: '每小时', en: 'Hourly' },
  { key: 'daily', zh: '每天', en: 'Daily' },
  { key: 'weekdays', zh: '工作日', en: 'Weekdays' },
  { key: 'weekly', zh: '每周', en: 'Weekly' },
  { key: 'monthly', zh: '每月', en: 'Monthly' },
  { key: 'interval', zh: '间隔', en: 'Interval' },
  { key: 'custom', zh: '自定义', en: 'Custom' },
];

export const ROUTINE_WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

export const ROUTINE_WEEKDAY_ZH: Record<number, string> = {
  0: '日',
  1: '一',
  2: '二',
  3: '三',
  4: '四',
  5: '五',
  6: '六',
};

export const ROUTINE_WEEKDAY_EN: Record<number, string> = {
  0: 'Sun',
  1: 'Mon',
  2: 'Tue',
  3: 'Wed',
  4: 'Thu',
  5: 'Fri',
  6: 'Sat',
};
