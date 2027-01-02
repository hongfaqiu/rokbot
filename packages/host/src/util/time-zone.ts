const FORMATTER_CACHE_LIMIT = 128;
const dateTimeFormatterCache = new Map<string, Intl.DateTimeFormat | null>();

function getDateTimeFormatter(tz: string): Intl.DateTimeFormat | null {
  if (dateTimeFormatterCache.has(tz)) {
    return dateTimeFormatterCache.get(tz) ?? null;
  }
  let fmt: Intl.DateTimeFormat | null = null;
  try {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    fmt = null;
  }
  if (dateTimeFormatterCache.size >= FORMATTER_CACHE_LIMIT) {
    dateTimeFormatterCache.clear();
  }
  dateTimeFormatterCache.set(tz, fmt);
  return fmt;
}

export function resolveValidTimeZone(rawTimeZone?: string | null): string {
  if (typeof rawTimeZone !== 'string') return 'UTC';
  const trimmed = rawTimeZone.trim();
  if (!trimmed) return 'UTC';
  return getDateTimeFormatter(trimmed) ? trimmed : 'UTC';
}

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dateStr: string;
}

function extractZonedParts(ms: number, tz: string): ZonedParts {
  const fmt = getDateTimeFormatter(tz);
  if (!fmt) {
    const d = new Date(ms);
    const year = d.getUTCFullYear();
    const month = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    return {
      year,
      month,
      day,
      hour: d.getUTCHours(),
      minute: d.getUTCMinutes(),
      second: d.getUTCSeconds(),
      dateStr: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    };
  }
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (const part of fmt.formatToParts(new Date(ms))) {
    if (part.type === 'year') year = Number(part.value);
    else if (part.type === 'month') month = Number(part.value);
    else if (part.type === 'day') day = Number(part.value);
    else if (part.type === 'hour') hour = Number(part.value);
    else if (part.type === 'minute') minute = Number(part.value);
    else if (part.type === 'second') second = Number(part.value);
  }
  if (hour === 24) hour = 0;
  return {
    year,
    month,
    day,
    hour: Number.isFinite(hour) ? hour : 0,
    minute: Number.isFinite(minute) ? minute : 0,
    second: Number.isFinite(second) ? second : 0,
    dateStr: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
  };
}

function resolveLocalMidnightUtcMs(year: number, month: number, day: number, tz: string): number {
  const targetUtcAsWall = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  const targetDateStr = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  let guess = targetUtcAsWall;
  for (let i = 0; i < 4; i++) {
    const parts = extractZonedParts(guess, tz);
    const wallAtGuess = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second, 0);
    const diff = targetUtcAsWall - wallAtGuess;
    if (diff === 0) break;
    guess += diff;
  }
  // Handle spring-forward DST gaps where 00:00 local wall clock does not exist.
  if (extractZonedParts(guess, tz).dateStr < targetDateStr) {
    guess += 3_600_000;
  }
  return guess;
}

export interface CalendarDayBounds {
  timeZone: string;
  dateStr: string;
  startMs: number;
  endExclusiveMs: number;
  yesterdayStartMs: number;
}

/**
 * Resolve exact UTC epoch boundaries for the user's calendar day (`00:00:00.000` local time)
 * in `timeZone`, properly handling arbitrary offsets and DST transitions.
 */
export function resolveCalendarDayBoundsMs(nowMs = Date.now(), rawTimeZone?: string | null): CalendarDayBounds {
  const tz = resolveValidTimeZone(rawTimeZone);
  const nowParts = extractZonedParts(nowMs, tz);
  const startMs = resolveLocalMidnightUtcMs(nowParts.year, nowParts.month, nowParts.day, tz);

  const prevNoonUtc = new Date(Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day - 1, 12, 0, 0));
  const yesterdayStartMs = resolveLocalMidnightUtcMs(
    prevNoonUtc.getUTCFullYear(),
    prevNoonUtc.getUTCMonth() + 1,
    prevNoonUtc.getUTCDate(),
    tz,
  );

  const nextNoonUtc = new Date(Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day + 1, 12, 0, 0));
  const endExclusiveMs = resolveLocalMidnightUtcMs(
    nextNoonUtc.getUTCFullYear(),
    nextNoonUtc.getUTCMonth() + 1,
    nextNoonUtc.getUTCDate(),
    tz,
  );

  return {
    timeZone: tz,
    dateStr: nowParts.dateStr,
    startMs,
    endExclusiveMs,
    yesterdayStartMs,
  };
}
