/**
 * Rewrites relative asset references in plugin UI HTML so they keep working
 * inside the sandboxed iframe (`/plugin-ui/<id>/?ticket=<ticket>`).
 *
 * The iframe is sandboxed without `allow-same-origin`, so it has an opaque
 * origin: cookies/Authorization headers are not attached to the requests the
 * page makes for `./app.js` / `./app.css`. Those requests hit the host
 * without the one-time UI ticket and are rejected with 401. Adding the ticket
 * to every same-origin asset URL fixes such pages.
 */

const ATTR_RE = /\b(src|href|poster|data-src)\s*=\s*("([^"]*)"|'([^']*)')/gi;

function shouldRewrite(value: string): boolean {
  const v = value.trim();
  if (!v) return false;
  if (v.startsWith('#')) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return false; // http:, https:, data:, mailto:, javascript:, ...
  if (v.startsWith('//')) return false;
  if (/[?&]ticket=/.test(v)) return false;
  return true;
}

export function rewritePluginUiHtmlWithTicket(
  html: string,
  pluginId: string,
  ticket: string,
): string {
  if (!html || !ticket) return html;
  const basePath = `/plugin-ui/${encodeURIComponent(pluginId)}/`;
  return html.replace(ATTR_RE, (match, attr: string, quoted: string, dq: string | undefined, sq: string | undefined) => {
    const value = dq !== undefined ? dq : (sq ?? '');
    if (!shouldRewrite(value)) return match;
    let resolved: URL;
    try {
      resolved = new URL(value, `https://rokbot.invalid${basePath}`);
    } catch {
      return match;
    }
    resolved.searchParams.set('ticket', ticket);
    const next = `${resolved.pathname}?${resolved.searchParams.toString()}`;
    return `${attr}="${next}"`;
  });
}
