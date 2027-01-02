import {
  AGY_REMOTE_MACHINE_COOKIE,
  AGY_REMOTE_MOUNT_PREFIX,
  AGY_REMOTE_SESSION_COOKIE,
} from './constants.js';

export function getMachineFromReferer(refererHeader: string | string[] | undefined): string | null {
  const raw = Array.isArray(refererHeader) ? refererHeader[0] : refererHeader;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const u = new URL(raw);
    if (u.pathname !== AGY_REMOTE_MOUNT_PREFIX && !u.pathname.startsWith(`${AGY_REMOTE_MOUNT_PREFIX}/`)) {
      return null;
    }
    return u.searchParams.get('machine')?.trim() || null;
  } catch {
    return null;
  }
}

export function stripTicketFromPath(rawUrl: string): string {
  const qIdx = rawUrl.indexOf('?');
  const basePath = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;
  let stripped = basePath;
  if (stripped === AGY_REMOTE_MOUNT_PREFIX) {
    stripped = '/';
  } else if (stripped.startsWith(`${AGY_REMOTE_MOUNT_PREFIX}/`)) {
    stripped = stripped.slice(AGY_REMOTE_MOUNT_PREFIX.length);
  }
  if (!stripped.startsWith('/')) stripped = `/${stripped}`;
  if (qIdx < 0) return stripped;
  const params = new URLSearchParams(rawUrl.slice(qIdx + 1));
  params.delete('ticket');
  params.delete('machine');
  const qs = params.toString();
  return qs ? `${stripped}?${qs}` : stripped;
}

export function getMachineCookie(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  const match = cookieHeader.match(/(?:^|;\s*)rokbot_agy_machine=([^;\s]+)/);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

export function rewriteHeaderUrl(raw: string | undefined, upstreamUrl: string): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    const up = new URL(upstreamUrl);
    let p = parsed.pathname;
    if (p.startsWith(AGY_REMOTE_MOUNT_PREFIX)) {
      p = p.slice(AGY_REMOTE_MOUNT_PREFIX.length) || '/';
    }
    return `${up.protocol}//${up.host}${p}${parsed.search}`;
  } catch {
    return upstreamUrl;
  }
}

const ROKBOT_OWNED_COOKIE_NAMES = new Set([AGY_REMOTE_SESSION_COOKIE, AGY_REMOTE_MACHINE_COOKIE]);

/** Keep upstream Antigravity cookies, but never forward RokBot's own credentials. */
export function filterAgyUpstreamCookie(
  cookieHeader: string | string[] | undefined,
): string | undefined {
  const raw = Array.isArray(cookieHeader) ? cookieHeader.join('; ') : cookieHeader;
  if (!raw) return undefined;
  const kept = raw
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => {
      const eq = part.indexOf('=');
      const name = (eq >= 0 ? part.slice(0, eq) : part).trim().toLowerCase();
      return !name.startsWith('rokbot_') && !ROKBOT_OWNED_COOKIE_NAMES.has(name);
    });
  return kept.length > 0 ? kept.join('; ') : undefined;
}

/** Strip RokBot credentials while preserving the upstream Antigravity session. */
export function sanitizeAgyUpstreamHeaders(
  headers: Record<string, string | string[] | undefined>,
): Record<string, string | string[] | undefined> {
  for (const key of Object.keys(headers)) {
    const lower = key.toLowerCase();
    if (lower === 'authorization') {
      Reflect.deleteProperty(headers, key);
    } else if (lower === 'cookie') {
      const filtered = filterAgyUpstreamCookie(headers[key]);
      if (filtered) headers[key] = filtered;
      else Reflect.deleteProperty(headers, key);
    }
  }
  return headers;
}
