import http from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket, { WebSocketServer } from 'ws';
import { handleAgyRemoteHttp, handleAgyRemoteUpgrade } from '../src/plugins/agy-remote.js';
import {
  filterAgyUpstreamCookie,
  sanitizeAgyUpstreamHeaders,
} from '../src/plugins/agy-remote/proxy-request.js';
import { AgyTunnelHub } from '../src/plugins/agy-tunnel.js';

const cleanups: Array<() => void | Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

async function startServer(handler: http.RequestListener): Promise<{ url: string; server: http.Server }> {
  const server = http.createServer(handler);
  const sockets = new Set<Socket>();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  cleanups.push(async () => {
    for (const socket of sockets) socket.destroy();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      setTimeout(resolve, 500).unref();
    });
  });
  return { url: `http://127.0.0.1:${port}`, server };
}

function fakeAuth() {
  return { user: { id: 'u-admin', role: 'admin' }, via: 'bearer' } as never;
}

function fakeDeps(upstreamUrl: string, runtime?: unknown) {
  return {
    db: {
      getJsonScope: () => 's'.repeat(40),
      setJsonScope: () => undefined,
      getUserById: (id: string) => ({ id, role: 'admin' }),
    },
    engine: {
      getInstalled: () => ({ enabled: true, config: { upstreamUrl } }),
      verifyUiTicketDetails: () => null,
    },
    bus: { publish: () => undefined },
    ...(runtime ? { runtime } : {}),
  } as never;
}

const authHeaders = {
  Accept: 'application/json',
  'Content-Type': 'application/json',
  Authorization: 'Bearer rokbot-secret',
  Cookie: 'rokbot_agy_session=rokbot-secret; rokbot_agy_machine=mbp; agy_upstream=ok',
};

describe('AGY remote upstream authentication regression (#745)', () => {
  it('filters only RokBot cookies and authorization', () => {
    expect(
      filterAgyUpstreamCookie('rokbot_agy_session=secret; agy_upstream=ok; ROKBOT_agy_machine=mbp; theme=dark'),
    ).toBe('agy_upstream=ok; theme=dark');
    expect(filterAgyUpstreamCookie(['rokbot_agy_session=secret', 'agy_upstream=ok'])).toBe('agy_upstream=ok');
    expect(filterAgyUpstreamCookie('rokbot_agy_session=secret')).toBeUndefined();

    const headers = sanitizeAgyUpstreamHeaders({
      Authorization: 'Bearer rokbot-secret',
      Cookie: 'rokbot_agy_session=secret; agy_upstream=ok',
      Accept: 'application/json',
    });
    expect(headers).toEqual({ Cookie: 'agy_upstream=ok', Accept: 'application/json' });
  });

  it('direct HTTP keeps upstream auth for ListConversations without leaking RokBot credentials', async () => {
    let seen: { cookie?: string; authorization?: string } = {};
    const upstream = await startServer((req, res) => {
      seen = { cookie: String(req.headers.cookie ?? ''), authorization: String(req.headers.authorization ?? '') };
      if (!seen.cookie.includes('agy_upstream=ok')) {
        res.writeHead(401, { 'Content-Type': 'text/plain' });
        res.end('Unauthorized');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ conversations: [] }));
    });
    const front = await startServer((req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      void handleAgyRemoteHttp(req, res, url, fakeAuth(), fakeDeps(upstream.url));
    });

    const res = await fetch(`${front.url}/plugins/agy-remote/product.v1.ConversationService/ListConversations`, {
      method: 'POST',
      headers: authHeaders,
      body: '{}',
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ conversations: [] });
    expect(seen.cookie).toContain('agy_upstream=ok');
    expect(seen.cookie).not.toContain('rokbot_');
    expect(seen.authorization).toBe('');
  }, 10_000);

  it('tunnel HTTP applies the same upstream-cookie preservation', async () => {
    let seen: Record<string, string | string[] | undefined> = {};
    const session = {
      info: { machineId: 'mbp-live', label: 'MBP', tailcatLink: null },
      ws: { readyState: WebSocket.OPEN },
    };
    const runtime = {
      tunnelHub: {
        getSession: () => session,
        proxyHttp: async (_session: unknown, opts: {
          headers: Record<string, string | string[] | undefined>;
          streamTo?: http.ServerResponse;
        }) => {
          seen = opts.headers;
          const cookie = String(opts.headers.cookie ?? '');
          const status = cookie.includes('agy_upstream=ok') ? 200 : 401;
          const body = Buffer.from(status === 200 ? JSON.stringify({ conversations: [] }) : 'Unauthorized');
          opts.streamTo?.writeHead(status, { 'Content-Type': 'application/json' });
          opts.streamTo?.end(body);
          return { status, headers: {}, body };
        },
      },
    };
    const front = await startServer((req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      void handleAgyRemoteHttp(req, res, url, fakeAuth(), fakeDeps('auto', runtime));
    });

    const res = await fetch(`${front.url}/plugins/agy-remote/product.v1.ConversationService/ListConversations`, {
      method: 'POST',
      headers: authHeaders,
      body: '{}',
    });
    expect(res.status).toBe(200);
    expect(String(seen.cookie)).toContain('agy_upstream=ok');
    expect(String(seen.cookie)).not.toContain('rokbot_');
    expect(seen.authorization).toBeUndefined();
  }, 10_000);

  it('WS upgrade preserves upstream auth and strips RokBot credentials', async () => {
    let seen: { cookie?: string; authorization?: string } = {};
    const upstream = await startServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    const wss = new WebSocketServer({ noServer: true });
    cleanups.push(() => {
      for (const client of wss.clients) client.terminate();
      wss.close();
    });
    upstream.server.on('upgrade', (req, socket, head) => {
      seen = { cookie: String(req.headers.cookie ?? ''), authorization: String(req.headers.authorization ?? '') };
      if (!seen.cookie?.includes('agy_upstream=ok')) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        ws.on('message', (data) => ws.send(`echo:${data.toString()}`));
      });
    });

    const front = await startServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    front.server.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      void handleAgyRemoteUpgrade(req, socket, head, url, {
        ...fakeDeps(upstream.url),
        authenticate: () => fakeAuth(),
      } as never);
    });

    const ws = new WebSocket(`${front.url.replace(/^http:/, 'ws:')}/plugins/agy-remote/ws-echo`, {
      headers: authHeaders,
    });
    cleanups.push(() => ws.terminate());
    const echo = await new Promise<string>((resolve, reject) => {
      ws.once('open', () => ws.send('ping'));
      ws.once('message', (data) => resolve(data.toString()));
      ws.once('error', reject);
    });
    expect(echo).toBe('echo:ping');
    expect(seen.cookie).toContain('agy_upstream=ok');
    expect(seen.cookie).not.toContain('rokbot_');
    expect(seen.authorization).toBe('');
  }, 10_000);

  it('AgyTunnelHub ws_open frames use the same cookie filter', async () => {
    let captured: Record<string, unknown> | null = null;
    const capture = await startServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    const captureWss = new WebSocketServer({ noServer: true });
    cleanups.push(() => {
      for (const client of captureWss.clients) client.terminate();
      captureWss.close();
    });
    const frameReceived = new Promise<void>((resolve) => {
      capture.server.on('upgrade', (req, socket, head) => {
        captureWss.handleUpgrade(req, socket, head, (ws) => {
          ws.on('message', (raw) => {
            const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
            if (msg.type === 'ws_open') {
              captured = msg.headers as Record<string, unknown>;
              resolve();
            }
          });
        });
      });
    });
    const captureWs = new WebSocket(capture.url.replace(/^http:/, 'ws:'));
    cleanups.push(() => captureWs.terminate());
    await new Promise<void>((resolve, reject) => {
      captureWs.once('open', resolve);
      captureWs.once('error', reject);
    });

    const hub = new AgyTunnelHub();
    cleanups.push(() => hub.closeAll());
    const session = {
      ws: captureWs,
      pendingHttp: new Map(),
      pendingWs: new Map(),
      info: { userId: 'u-admin', machineId: 'mbp-live' },
      heartbeatTimer: setInterval(() => undefined, 60_000),
    };
    cleanups.push(() => clearInterval(session.heartbeatTimer));

    const front = await startServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    front.server.on('upgrade', (req, socket, head) => {
      hub.proxyWebSocket(session as never, req, socket, head, '/ws-echo');
    });
    const client = new WebSocket(`${front.url.replace(/^http:/, 'ws:')}/plugins/agy-remote/ws-echo`, {
      headers: authHeaders,
    });
    cleanups.push(() => client.terminate());
    await new Promise<void>((resolve, reject) => {
      client.once('open', resolve);
      client.once('error', reject);
    });
    await frameReceived;

    expect(captured).not.toBeNull();
    const headers = captured as Record<string, unknown>;
    expect(String(headers.cookie)).toContain('agy_upstream=ok');
    expect(String(headers.cookie)).not.toContain('rokbot_');
    expect(headers.authorization).toBeUndefined();
    client.close();
  }, 10_000);
});
