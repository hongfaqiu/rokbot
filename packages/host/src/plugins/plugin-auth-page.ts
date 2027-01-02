import crypto from 'node:crypto';
import type { HostDatabase } from '../storage/db.js';
import { parseCookies } from '../util/http.js';

export const PLUGIN_UI_SESSION_COOKIE = 'rokbot_plugin_ui_session';
export const PLUGIN_UI_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

const SENSITIVE_QUERY_KEYS = new Set([
  'ticket',
  'token',
  'access_token',
  'refresh_token',
  'id_token',
  'auth',
  'authorization',
  'bearer',
  'secret',
  'password',
  'api_key',
  'apikey',
  'csrf',
  'prompt',
  'handoffid',
  'handoff',
]);

function escapeHtml(value: string): string {
  return value.replace(/[<>&"']/g, (ch) =>
    ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '&' ? '&amp;' : ch === '"' ? '&quot;' : '&#39;',
  );
}

/**
 * Normalizes and validates a relative plugin path for post-login `?next=` redirects
 * so unauthenticated 401 pages can never be abused for open redirects or token leakage.
 */
export function sanitizePluginReturnPath(rawUrl: string | undefined | null, fallbackPath: string): string {
  const safeFallback =
    fallbackPath.startsWith('/plugins/') || fallbackPath.startsWith('/plugin-ui/')
      ? fallbackPath
      : '/plugins/';
  if (!rawUrl || typeof rawUrl !== 'string') return safeFallback;
  const trimmed = rawUrl.trim();
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('\\') ||
    /[\r\n\t\0]/.test(trimmed)
  ) {
    return safeFallback;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed, 'http://rokbot.invalid');
  } catch {
    return safeFallback;
  }
  if (parsed.origin !== 'http://rokbot.invalid') return safeFallback;
  const pathname = parsed.pathname || '/';
  if (pathname.split('/').some((seg) => seg === '..')) return safeFallback;
  if (!pathname.startsWith('/plugins/') && !pathname.startsWith('/plugin-ui/')) {
    return safeFallback;
  }
  for (const key of Array.from(parsed.searchParams.keys())) {
    if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
      parsed.searchParams.delete(key);
    }
  }
  const qs = parsed.searchParams.toString();
  return `${pathname}${qs ? `?${qs}` : ''}`;
}

export function buildPluginAppDeepLink(pluginId: string, safeReturnPath: string): string {
  const cleanId = encodeURIComponent(pluginId);
  let tailPath = '';
  let search = '';
  try {
    const parsed = new URL(safeReturnPath, 'http://rokbot.invalid');
    const mountPrefixes = [`/plugins/${cleanId}`, `/plugin-ui/${cleanId}`, `/plugins/${pluginId}`, `/plugin-ui/${pluginId}`];
    let p = parsed.pathname;
    for (const prefix of mountPrefixes) {
      if (p === prefix || p.startsWith(`${prefix}/`)) {
        p = p.slice(prefix.length);
        break;
      }
    }
    if (p && p !== '/') {
      tailPath = p.startsWith('/') ? p : `/${p}`;
    }
    search = parsed.search || '';
  } catch {
    tailPath = '';
    search = '';
  }
  return `rokbot://plugins/${cleanId}${tailPath}${search}`;
}

export interface PluginAuthRequiredPageOptions {
  pluginId: string;
  pluginNameZh: string;
  pluginNameEn: string;
  returnPath: string;
  hintZh?: string;
  hintEn?: string;
}

export function renderPluginAuthRequiredHtml(opts: PluginAuthRequiredPageOptions): string {
  const fallbackPath =
    opts.pluginId === 'agy-remote' || opts.pluginId === 'coding-workbench'
      ? `/plugins/${encodeURIComponent(opts.pluginId)}/`
      : `/plugin-ui/${encodeURIComponent(opts.pluginId)}/`;
  const safeReturnPath = sanitizePluginReturnPath(opts.returnPath, fallbackPath);
  const loginHref = `/web/login?next=${encodeURIComponent(safeReturnPath)}`;
  const appDeepLink = buildPluginAppDeepLink(opts.pluginId, safeReturnPath);
  const titleZh = escapeHtml(opts.pluginNameZh);
  const titleEn = escapeHtml(opts.pluginNameEn);
  const hintZh = escapeHtml(
    opts.hintZh ?? `当前浏览器会话未授权或已过期，请登录 RokBot 后继续访问${opts.pluginNameZh}，或返回 RokBot 应用重新打开。`,
  );
  const hintEn = escapeHtml(
    opts.hintEn ?? `This browser session is missing or expired. Sign in to RokBot to re-authorize ${opts.pluginNameEn}, or reopen from the RokBot app.`,
  );

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>需要登录 RokBot · ${titleZh}</title>
  <style>
    :root { color-scheme: light dark; --bg: #f6f7f9; --card: #ffffff; --border: #e5e7eb; --text: #111827; --muted: #4b5563; --primary: #111827; --primary-fg: #ffffff; --secondary-bg: #f3f4f6; --secondary-fg: #111827; }
    @media (prefers-color-scheme: dark) {
      :root { --bg: #0f1115; --card: #181b22; --border: #2a2f3a; --text: #f3f4f6; --muted: #9ca3af; --primary: #f3f4f6; --primary-fg: #111827; --secondary-bg: #232833; --secondary-fg: #f3f4f6; }
    }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 20px; background: var(--bg); color: var(--text); font-family: system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; }
    .card { width: 100%; max-width: 420px; background: var(--card); border: 1px solid var(--border); border-radius: 18px; padding: 26px 22px; text-align: center; box-shadow: 0 10px 30px rgba(0,0,0,0.08); }
    h2 { margin: 0 0 8px; font-size: 20px; line-height: 1.3; }
    .sub { margin: 0 0 10px; font-size: 13.5px; color: var(--muted); line-height: 1.5; }
    .sub-en { margin: 0 0 20px; font-size: 12.5px; color: var(--muted); line-height: 1.45; opacity: 0.9; }
    .actions { display: flex; flex-direction: column; gap: 10px; }
    .btn { display: inline-flex; align-items: center; justify-content: center; width: 100%; padding: 11px 16px; border-radius: 999px; font-size: 14px; font-weight: 600; text-decoration: none; cursor: pointer; border: 1px solid transparent; }
    .btn-primary { background: var(--primary); color: var(--primary-fg); }
    .btn-secondary { background: var(--secondary-bg); color: var(--secondary-fg); border-color: var(--border); }
    .badge { display: inline-block; margin-bottom: 12px; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; background: var(--secondary-bg); color: var(--muted); }
  </style>
</head>
<body>
  <main class="card">
    <span class="badge">${titleZh} · ${titleEn}</span>
    <h2>需要登录 RokBot</h2>
    <p class="sub">${hintZh}</p>
    <p class="sub-en">Sign in to RokBot — ${hintEn}</p>
    <div class="actions">
      <a class="btn btn-primary" data-testid="plugin-auth-login-btn" href="${escapeHtml(loginHref)}">登录 RokBot 重新授权 · Sign in</a>
      <a class="btn btn-secondary" data-testid="plugin-auth-app-btn" href="${escapeHtml(appDeepLink)}">在 RokBot App 中打开 · Open in App</a>
    </div>
  </main>
</body>
</html>`;
}

function getPluginUiSessionSecret(db: HostDatabase): string {
  const existing = db.getJsonScope<string | null>('plugin_ui_session_secret', null);
  if (typeof existing === 'string' && existing.length >= 32) return existing;
  const fresh = crypto.randomBytes(32).toString('hex');
  db.setJsonScope('plugin_ui_session_secret', fresh);
  return fresh;
}

export function signPluginUiSessionCookieValue(db: HostDatabase, pluginId: string, userId: string): string {
  const secret = getPluginUiSessionSecret(db);
  const payload = Buffer.from(
    JSON.stringify({ pluginId, userId, exp: Date.now() + PLUGIN_UI_SESSION_TTL_MS }),
    'utf8',
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyPluginUiSessionCookie(
  db: HostDatabase,
  pluginId: string,
  cookieHeader: string | undefined,
): { userId: string; pluginId: string } | null {
  if (!cookieHeader) return null;
  const raw = parseCookies(cookieHeader)[PLUGIN_UI_SESSION_COOKIE];
  if (!raw) return null;
  const dot = raw.indexOf('.');
  if (dot <= 0) return null;
  const payload = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  if (!payload || !sig) return null;
  const secret = getPluginUiSessionSecret(db);
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      pluginId?: string;
      userId?: string;
      exp?: number;
    };
    if (
      !parsed.userId ||
      parsed.pluginId !== pluginId ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Date.now()
    ) {
      return null;
    }
    return { userId: parsed.userId, pluginId: parsed.pluginId };
  } catch {
    return null;
  }
}
