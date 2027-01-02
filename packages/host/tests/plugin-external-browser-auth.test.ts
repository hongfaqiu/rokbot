import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import { HostServer } from '../src/server/app.js';
import { buildAgyMountShimScript } from '../src/plugins/agy-remote/browser-shim.js';
import { pluginInstallDir } from '../src/plugins/hot-plug.js';
import { buildPluginAppDeepLink, sanitizePluginReturnPath } from '../src/plugins/plugin-auth-page.js';

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
});

async function setupIsolatedHost() {
  const mockAgy = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    if (u.pathname === '/' || u.pathname.startsWith('/c/')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><head><title>Agy</title></head><body><div id="root"><div>ok</div></div></body></html>');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise<void>((resolve) => mockAgy.listen(0, '127.0.0.1', resolve));
  const mockAddr = mockAgy.address() as { port: number };
  const upstreamUrl = `http://127.0.0.1:${mockAddr.port}`;
  cleanups.push(() => new Promise((resolve) => mockAgy.close(() => resolve())));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-ext-browser-auth-'));
  cleanups.push(async () => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const host = new HostServer({ dataDir: dir, port: 0, forceDemoLlm: true });
  host.auth.setupFirstRun({ username: 'admin', displayName: 'Admin', password: 'password123' });
  await host.start(false);
  cleanups.push(() => host.stop());

  const loginRes = await fetch(`${host.url}/connect/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      deviceName: 'android-sim',
      platform: 'android',
      username: 'admin',
      password: 'password123',
    }),
  });
  const loginJson = (await loginRes.json()) as { token: string };
  const appToken = loginJson.token;

  await fetch(`${host.url}/local/plugins/marketplace/install`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${appToken}` },
    body: JSON.stringify({ pluginId: 'agy-remote' }),
  });
  await fetch(`${host.url}/local/plugins/marketplace/install`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${appToken}` },
    body: JSON.stringify({ pluginId: 'coding-workbench' }),
  });
  await fetch(`${host.url}/local/plugins/agy-remote/config`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${appToken}` },
    body: JSON.stringify({ upstreamUrl }),
  });

  return { host, appToken, dir };
}

describe('External browser plugin auth, refresh, re-auth, and compatibility', () => {
  it('returns actionable 401 re-auth HTML (not dead-end) for agy-remote, coding-workbench, and /plugin-ui/:id', async () => {
    const { host, appToken } = await setupIsolatedHost();

    // Install a custom declarative plugin under /plugin-ui/custom-panel/
    const customRes = await fetch(`${host.url}/local/plugins/custom`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${appToken}` },
      body: JSON.stringify({
        manifest: {
          id: 'custom-panel',
          name: { zh: '自定义面板', en: 'Custom Panel' },
          description: { zh: '测试面板', en: 'Test panel' },
          version: '1.0.0',
          ui: { panelHtml: '<section><h1>Custom Panel OK</h1></section>' },
        },
        enabled: true,
      }),
    });
    expect(customRes.status).toBe(200);

    // 1. agy-remote unauthenticated with stale/expired ticket
    const agyRes = await fetch(
      `${host.url}/plugins/agy-remote/c/conv-1?machine=mbp-1&ticket=expired-t&token=leak`,
      { headers: { Accept: 'text/html' } },
    );
    expect(agyRes.status).toBe(401);
    const agyHtml = await agyRes.text();
    expect(agyHtml).toContain('需要登录 RokBot');
    expect(agyHtml).toContain('href="/web/login?next=%2Fplugins%2Fagy-remote%2Fc%2Fconv-1%3Fmachine%3Dmbp-1"');
    expect(agyHtml).toContain('href="rokbot://plugins/agy-remote/c/conv-1?machine=mbp-1"');
    expect(agyHtml).not.toContain('expired-t');
    expect(agyHtml).not.toContain('leak');

    // 2. coding-workbench unauthenticated HTML
    const wbRes = await fetch(`${host.url}/plugins/coding-workbench/?machine=mbp-2`, {
      headers: { Accept: 'text/html' },
    });
    expect(wbRes.status).toBe(401);
    const wbHtml = await wbRes.text();
    expect(wbHtml).toContain('需要登录 RokBot');
    expect(wbHtml).toContain('href="/web/login?next=%2Fplugins%2Fcoding-workbench%2F%3Fmachine%3Dmbp-2"');
    expect(wbHtml).toContain('href="rokbot://plugins/coding-workbench?machine=mbp-2"');

    // 3. Generic /plugin-ui/custom-panel/ unauthenticated HTML vs JSON
    const customHtmlRes = await fetch(`${host.url}/plugin-ui/custom-panel/?theme=dark`, {
      headers: { Accept: 'text/html' },
    });
    expect(customHtmlRes.status).toBe(401);
    const customHtml = await customHtmlRes.text();
    expect(customHtml).toContain('需要登录 RokBot');
    expect(customHtml).toContain('/web/login?next=%2Fplugin-ui%2Fcustom-panel%2F%3Ftheme%3Ddark');

    const customJsonRes = await fetch(`${host.url}/plugin-ui/custom-panel/`, {
      headers: { Accept: 'application/json' },
    });
    expect(customJsonRes.status).toBe(401);
  });

  it('first open with ui-ticket issues HttpOnly session cookie, supports refresh without ticket, and web login re-authorizes after expiry', async () => {
    const { host, appToken, dir } = await setupIsolatedHost();

    // Install custom disk-backed plugin with index.html + app.js
    const pDir = pluginInstallDir(dir, 'disk-ext-plugin');
    fs.mkdirSync(path.join(pDir, 'ui'), { recursive: true });
    fs.writeFileSync(
      path.join(pDir, 'rokbot-plugin.json'),
      JSON.stringify({ id: 'disk-ext-plugin', apiVersion: 3, name: { zh: '磁盘插件', en: 'Disk Plugin' }, version: '1.0.0' }),
    );
    fs.writeFileSync(
      path.join(pDir, 'ui', 'index.html'),
      '<!doctype html><html><body><script src="./app.js"></script></body></html>',
    );
    fs.writeFileSync(path.join(pDir, 'ui', 'app.js'), 'console.log("disk-ext-ok");');

    const customRes = await fetch(`${host.url}/local/plugins/custom`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${appToken}` },
      body: JSON.stringify({
        manifest: {
          id: 'disk-ext-plugin',
          apiVersion: 3,
          name: { zh: '磁盘插件', en: 'Disk Plugin' },
          description: { zh: '测试刷新', en: 'Refresh test' },
          version: '1.0.0',
          ui: { entry: 'ui/index.html' },
        },
        enabled: true,
      }),
    });
    expect(customRes.status).toBe(200);

    // 1. Issue ticket from paired Android app -> open agy-remote in external browser
    const tAgyRes = await fetch(`${host.url}/local/plugins/ui-ticket`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${appToken}` },
      body: JSON.stringify({ pluginId: 'agy-remote' }),
    });
    const { ticket: agyTicket } = (await tAgyRes.json()) as { ticket: string };

    const firstAgy = await fetch(`${host.url}/plugins/agy-remote/?theme=light&lang=zh&ticket=${agyTicket}`, {
      headers: { Accept: 'text/html' },
    });
    expect(firstAgy.status).toBe(200);
    const agySetCookies = firstAgy.headers.getSetCookie();
    const agyCookie = agySetCookies.map((c) => c.split(';')[0]!).find((c) => c.startsWith('rokbot_agy_session='));
    expect(agyCookie).toBeTruthy();

    // Refresh without ticket using cookie
    const refreshAgy = await fetch(`${host.url}/plugins/agy-remote/c/conv-refresh?theme=light&lang=zh`, {
      headers: { Accept: 'text/html', Cookie: agyCookie! },
    });
    expect(refreshAgy.status).toBe(200);

    // 2. Generic disk plugin: ticket -> rokbot_plugin_ui_session cookie -> refresh without ticket mints fresh asset ticket
    const tDiskRes = await fetch(`${host.url}/local/plugins/ui-ticket`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${appToken}` },
      body: JSON.stringify({ pluginId: 'disk-ext-plugin' }),
    });
    const { ticket: diskTicket } = (await tDiskRes.json()) as { ticket: string };

    const firstDisk = await fetch(`${host.url}/plugin-ui/disk-ext-plugin/?ticket=${diskTicket}`, {
      headers: { Accept: 'text/html' },
    });
    expect(firstDisk.status).toBe(200);
    const diskCookie = firstDisk.headers
      .getSetCookie()
      .map((c) => c.split(';')[0]!)
      .find((c) => c.startsWith('rokbot_plugin_ui_session='));
    expect(diskCookie).toBeTruthy();

    const refreshDisk = await fetch(`${host.url}/plugin-ui/disk-ext-plugin/`, {
      headers: { Accept: 'text/html', Cookie: diskCookie! },
    });
    expect(refreshDisk.status).toBe(200);
    const refreshDiskHtml = await refreshDisk.text();
    expect(refreshDiskHtml).toMatch(/app\.js\?ticket=/);

    // 3. After session expiry, browser signs in via /connect/login (platform: 'web') -> rokbot_web cookie authorizes plugin pages
    const webLoginRes = await fetch(`${host.url}/connect/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceName: 'Chrome on Android',
        platform: 'web',
        username: 'admin',
        password: 'password123',
      }),
    });
    expect(webLoginRes.status).toBe(201);
    const webCookie = webLoginRes.headers
      .getSetCookie()
      .map((c) => c.split(';')[0]!)
      .find((c) => c.startsWith('rokbot_web='));
    expect(webCookie).toBeTruthy();

    const reauthAgy = await fetch(`${host.url}/plugins/agy-remote/`, {
      headers: { Accept: 'text/html', Cookie: webCookie! },
    });
    expect(reauthAgy.status).toBe(200);
    const reauthDisk = await fetch(`${host.url}/plugin-ui/disk-ext-plugin/`, {
      headers: { Accept: 'text/html', Cookie: webCookie! },
    });
    expect(reauthDisk.status).toBe(200);
  });

  it('browser-shim treats Android Chrome as top-level browser (restoring /plugins/agy-remote/) while treating Android WebView as embedded', () => {
    const scriptTag = buildAgyMountShimScript('/plugins/agy-remote', 'zh', null);
    const scriptBody = scriptTag.replace(/^<script>/, '').replace(/<\/script>$/, '');

    const runWithEnv = (opts: { ua: string; search?: string; hasDownloadBridge?: boolean; inIframe?: boolean }) => {
      const calls: string[] = [];
      let currentPath = '/plugins/agy-remote/';
      let currentSearch = opts.search ?? '?theme=light&lang=zh&ticket=t1';
      const selfObj: Record<string, unknown> = {};
      const topObj = opts.inIframe ? {} : selfObj;
      const win: Record<string, unknown> = {
        self: selfObj,
        top: topObj,
        navigator: { userAgent: opts.ua },
        location: {
          get href() {
            return `http://127.0.0.1:44479${currentPath}${currentSearch}`;
          },
          get pathname() {
            return currentPath;
          },
          get search() {
            return currentSearch;
          },
          hash: '',
          origin: 'http://127.0.0.1:44479',
          host: '127.0.0.1:44479',
          protocol: 'http:',
        },
        history: {
          state: null,
          pushState(_s: unknown, _t: string, url: string) {
            calls.push(`push:${url}`);
            const u = new URL(url, 'http://127.0.0.1:44479');
            currentPath = u.pathname;
            currentSearch = u.search;
          },
          replaceState(_s: unknown, _t: string, url: string) {
            calls.push(`replace:${url}`);
            const u = new URL(url, 'http://127.0.0.1:44479');
            currentPath = u.pathname;
            currentSearch = u.search;
          },
        },
        addEventListener() {},
        WebViewDownloadBridge: opts.hasDownloadBridge ? {} : undefined,
      };
      win.window = win;
      const sandbox = {
        window: win,
        navigator: win.navigator,
        location: win.location,
        history: win.history,
        document: {
          cookie: '',
          documentElement: { dataset: {}, classList: { toggle() {}, contains: () => false }, style: {} },
          getElementById: () => null,
          createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }),
          addEventListener() {},
          readyState: 'complete',
        },
        URL,
        URLSearchParams,
        Element: { prototype: { setAttribute() {} } },
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
      };
      vm.runInNewContext(scriptBody, sandbox);
      (win.history as { pushState: (s: unknown, t: string, u: string) => void }).pushState(null, '', '/c/conv-1');
      return { currentPath, currentSearch, calls };
    };

    // Android Chrome (external browser): NOT embedded -> pushState('/c/conv-1') keeps /plugins/agy-remote/c/conv-1!
    const chromeRes = runWithEnv({
      ua: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    });
    expect(chromeRes.currentPath).toBe('/plugins/agy-remote/c/conv-1');
    expect(chromeRes.calls.some((c) => c.includes('ticket='))).toBe(false);

    // Android in-app WebView (; wv) + WebViewDownloadBridge): embedded -> strips base for SPA router
    const webviewRes = runWithEnv({
      ua: 'Mozilla/5.0 (Linux; Android 15; sdk_gphone64_arm64; wv) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
      hasDownloadBridge: true,
    });
    expect(webviewRes.currentPath).toBe('/c/conv-1');
  });

  it('sanitizes return paths and app deep links against open redirects and token leakage', () => {
    expect(sanitizePluginReturnPath('https://evil.example/phish', '/plugins/agy-remote/')).toBe('/plugins/agy-remote/');
    expect(sanitizePluginReturnPath('//evil.example/plugins/agy-remote/', '/plugins/agy-remote/')).toBe('/plugins/agy-remote/');
    expect(sanitizePluginReturnPath('/admin/?ticket=1', '/plugins/agy-remote/')).toBe('/plugins/agy-remote/');
    expect(
      sanitizePluginReturnPath('/plugins/agy-remote/c/123?ticket=t&token=tok&machine=m1&prompt=secret', '/plugins/agy-remote/'),
    ).toBe('/plugins/agy-remote/c/123?machine=m1');
    expect(buildPluginAppDeepLink('agy-remote', '/plugins/agy-remote/c/123?machine=m1')).toBe(
      'rokbot://plugins/agy-remote/c/123?machine=m1',
    );
  });
});
