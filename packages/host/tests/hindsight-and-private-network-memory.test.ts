import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ExternalMemoryProviderConfigSchema } from '@rokbot/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRuntimeManager } from '../src/kernel/engine/memory-manager.js';
import { createExternalMemoryProvider } from '../src/kernel/engine/memory-providers.js';
import { safeJsonRequest } from '../src/kernel/engine/memory-providers/transport.js';
import { ADMIN_UI_CAP_WEBHOOKS_MEMORY_JS } from '../src/server/admin-ui/capabilities/webhooks-memory.js';
import { createHostServer } from '../src/server/app.js';
import { HostDatabase } from '../src/storage/db.js';

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  vi.restoreAllMocks();
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
});

function createTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-hindsight-mem-'));
  const db = new HostDatabase(dir);
  const now = Date.now();
  const admin = {
    id: 'user-1',
    username: 'admin',
    displayName: 'Admin',
    role: 'admin' as const,
    passwordHash: 'hash',
    avatarDataUrl: null,
    createdAtMs: now,
    updatedAtMs: now,
  };
  db.insertUser(admin);
  const agent = {
    id: 'agent-1',
    ownerUserId: admin.id,
    name: 'TestBot',
    title: 'Test',
    description: '',
    role: 'assistant',
    avatarPath: null,
    avatarVersion: 1,
    avatarShape: 'circle',
    avatarColor: '#000',
    isActive: true,
    isRunning: false,
    isComposingMessage: false,
    hasUnread: false,
    unreadCount: 0,
    lastViewedAtMs: 0,
    lastActivityAtMs: 0,
    awaitingUserResponse: null,
    activeProgress: null,
    notificationsEnabled: true,
    notifyOnUpdatesEnabled: true,
    isHiddenFromSidebar: false,
    origin: 'user',
    isGroup: false,
    voice: {},
    createdAtMs: now,
    updatedAtMs: now,
  };
  db.insertAgent(agent);
  cleanups.push(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, db, admin, agent };
}

async function bootTestServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-hindsight-srv-'));
  const server = createHostServer({
    dataDir: dir,
    port: 0,
    forceDemoLlm: true,
    boxMode: 'host',
    hostBoxWorkspaceDir: path.join(dir, 'workspace'),
  });
  await server.start(false);
  cleanups.push(async () => {
    server.kernel.backgroundJobs.shutdownAll();
    await server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const adminUser = server.auth.setupFirstRun({
    username: 'admin',
    displayName: 'Admin',
    password: 'password123',
  });
  const loginRes = await fetch(`${server.url}/admin/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-rokbot-csrf': '1' },
    body: JSON.stringify({ username: 'admin', password: 'password123' }),
  });
  const adminCookie = (loginRes.headers.get('set-cookie') ?? '').split(';')[0]!;
  const adminHeaders = {
    'content-type': 'application/json',
    cookie: adminCookie,
    'x-rokbot-csrf': '1',
  };
  return { dir, server, adminUser, adminCookie, adminHeaders };
}

describe('Hindsight memory provider & allowPrivateNetworks fixes (#756, #757, #758)', () => {
  it('#756: Hindsight retain() sends tags at top level and keeps metadata as string map', async () => {
    const captured: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
    const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      captured.push({ url: String(input), method: init?.method ?? 'GET', body });
      return Response.json({ success: true, items_count: 2 });
    }) as unknown as typeof fetch;

    const cfg = ExternalMemoryProviderConfigSchema.parse({
      provider: 'hindsight',
      mode: 'recall_and_write',
      baseUrl: 'https://hindsight.example.com',
      allowLocalhost: false,
      allowPrivateNetworks: false,
    });
    const adapter = createExternalMemoryProvider(cfg, 'hs-key', {
      fetchImpl: mockFetch,
      lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    })!;

    const res = await adapter.retain({
      userId: 'u1',
      agentId: 'a1',
      scope: 'agent',
      items: [
        { content: '退票手续费每张 23 元', category: 'fact', title: '退票规则', tags: ['fee', 'refund', '  '] },
        { content: '无标签条目', category: 'preference', tags: [] },
      ],
    });
    expect(res.ok).toBe(true);
    expect(res.written).toBe(2);
    expect(captured).toHaveLength(1);

    const items = captured[0]!.body.items as Array<Record<string, unknown>>;
    expect(items).toHaveLength(2);
    expect(items[0]).toEqual({
      content: '退票手续费每张 23 元',
      context: 'fact',
      tags: ['fee', 'refund'],
      metadata: {
        source: 'rokbot',
        scope: 'agent',
        title: '退票规则',
      },
    });
    expect('tags' in (items[0]!.metadata as Record<string, unknown>)).toBe(false);
    expect(Object.values(items[0]!.metadata as Record<string, unknown>).every((v) => typeof v === 'string')).toBe(true);

    expect(items[1]).toEqual({
      content: '无标签条目',
      context: 'preference',
      metadata: {
        source: 'rokbot',
        scope: 'agent',
      },
    });
    expect('tags' in items[1]!).toBe(false);
  });

  it('#756: ManageMemory add/replace with tags forwards top-level tags through retainBestEffort and logs sanitized warning on failure', async () => {
    const { db, admin, agent } = createTempDb();
    const captured: Array<{ url: string; body: Record<string, unknown> }> = [];
    let forceStatus = 200;
    const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      captured.push({ url: String(input), body });
      if (forceStatus !== 200) {
        return new Response(
          JSON.stringify({
            detail: [{ type: 'string_type', loc: ['body', 'items', 0], input: ['secret-memory-text'] }],
          }),
          { status: forceStatus, headers: { 'content-type': 'application/json' } },
        );
      }
      return Response.json({ success: true });
    }) as unknown as typeof fetch;

    db.saveMemoryConfig({
      externalProvider: {
        provider: 'hindsight',
        mode: 'recall_and_write',
        baseUrl: 'http://10.10.10.108:8888',
        allowLocalhost: false,
        allowPrivateNetworks: true,
      },
    });

    const mgr = new MemoryRuntimeManager({
      db,
      getVaultPlaintexts: () => [],
      fetchImpl: mockFetch,
    });

    await mgr.retainBestEffort({
      agentId: agent.id,
      userId: admin.id,
      scope: 'agent',
      items: [{ content: '退票手续费每张 23 元', category: 'fact', tags: ['RokBot', '退票'] }],
    });
    expect(captured).toHaveLength(1);
    const firstItem = (captured[0]!.body.items as Array<Record<string, unknown>>)[0]!;
    expect(firstItem.tags).toEqual(['RokBot', '退票']);
    expect((firstItem.metadata as Record<string, unknown>).tags).toBeUndefined();

    // Verify failure observability without leaking content
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    forceStatus = 422;
    for (let i = 0; i < 3; i++) {
      await mgr.retainBestEffort({
        agentId: agent.id,
        userId: admin.id,
        scope: 'agent',
        items: [{ content: 'secret-memory-text-do-not-log', category: 'fact', tags: ['private-tag'] }],
      });
    }
    expect(warnSpy).toHaveBeenCalledTimes(3);
    const warnings = warnSpy.mock.calls.map((c) => String(c[0]));
    for (const w of warnings) {
      expect(w).toContain('[rokbot-memory] external retain failed');
      expect(w).toContain('provider=hindsight');
      expect(w).toContain('status=422');
      expect(w).not.toContain('secret-memory-text');
      expect(w).not.toContain('private-tag');
    }
    expect(warnings[2]).toContain('breaker=open');
  });

  it('#758: Hindsight recall/prefetch/testConnection never send `limit`, map budget/max_tokens, and slice hits client-side', async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockResults = Array.from({ length: 12 }, (_, idx) => ({
      id: `hs-${idx}`,
      text: `Hindsight fact #${idx}: ${'x'.repeat(240)}`,
      score: 1 - idx * 0.05,
    }));
    const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      requests.push({ url: String(input), body });
      return Response.json({ results: mockResults });
    }) as unknown as typeof fetch;

    const cfg = ExternalMemoryProviderConfigSchema.parse({
      provider: 'hindsight',
      mode: 'recall_only',
      baseUrl: 'https://hindsight.example.com',
      allowLocalhost: false,
      allowPrivateNetworks: false,
      prefetchEnabled: true,
      prefetchTimeoutMs: 1200,
    });
    const adapter = createExternalMemoryProvider(cfg, null, {
      fetchImpl: mockFetch,
      lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    })!;

    // 1. testConnection must not send limit
    const testRes = await adapter.testConnection();
    expect(testRes.ok).toBe(true);
    expect('limit' in requests[0]!.body).toBe(false);
    expect(requests[0]!.body).toMatchObject({ query: 'ping', budget: 'low' });

    // 2. recall with small limit <= 4 -> budget: 'low', no limit on wire, sliced to 3
    requests.length = 0;
    const smallHits = await adapter.recall({
      userId: 'u1',
      agentId: 'a1',
      scope: 'agent',
      query: '退票手续费',
      limit: 3,
    });
    expect(smallHits).toHaveLength(3);
    expect('limit' in requests[0]!.body).toBe(false);
    expect(requests[0]!.body.budget).toBe('low');
    expect(typeof requests[0]!.body.max_tokens).toBe('number');

    // 3. recall with limit=8 -> budget: 'mid', no limit on wire, sliced to 8
    requests.length = 0;
    const midHits = await adapter.recall({
      userId: 'u1',
      agentId: 'a1',
      scope: 'agent',
      query: '退票手续费',
      limit: 8,
    });
    expect(midHits).toHaveLength(8);
    expect('limit' in requests[0]!.body).toBe(false);
    expect(requests[0]!.body.budget).toBe('mid');

    // 4. prefetch -> budget: 'low', max_tokens <= 1024, no limit on wire, sliced to 6
    requests.length = 0;
    const prefetchHits = await adapter.prefetch!({
      userId: 'u1',
      agentId: 'a1',
      scope: 'agent',
      query: '退票手续费',
      limit: 6,
    });
    expect(prefetchHits).toHaveLength(6);
    expect('limit' in requests[0]!.body).toBe(false);
    expect(requests[0]!.body.budget).toBe('low');
    expect(Number(requests[0]!.body.max_tokens)).toBeLessThanOrEqual(1024);

    // 5. prefetchForTurn preserves 1600-char section budget & 1.2s timeout behavior
    const { db, admin, agent } = createTempDb();
    db.saveMemoryConfig({
      externalProvider: {
        provider: 'hindsight',
        mode: 'recall_only',
        baseUrl: 'https://hindsight.example.com',
        allowLocalhost: false,
        prefetchEnabled: true,
        prefetchTimeoutMs: 1200,
      },
    });
    requests.length = 0;
    const mgr = new MemoryRuntimeManager({
      db,
      getVaultPlaintexts: () => [],
      fetchImpl: mockFetch,
      lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    });
    const section = await mgr.prefetchForTurn({
      agentId: agent.id,
      userId: admin.id,
      query: '退票手续费规则',
    });
    expect(section).not.toBeNull();
    expect(section!).toContain('<external-memory-data provider="Hindsight">');
    for (const r of requests) {
      expect('limit' in r.body).toBe(false);
      expect(r.body.budget).toBe('low');
    }
    const bodyLines = section!.split('\n').filter((l) => l.startsWith('- '));
    expect(bodyLines.join('\n').length).toBeLessThanOrEqual(1600);

    // 6. RecallMemory semantics: limit <= 10 enforced client-side even if upstream returns 12 items
    const recalled = await mgr.recall({
      scope: 'agent',
      agentId: agent.id,
      userId: admin.id,
      query: '退票手续费',
      limit: 25,
    });
    expect(recalled).toHaveLength(10);
  });

  it('#757: allowPrivateNetworks defaults to false, gates RFC1918/CGNAT/ULA in transport & all HTTP adapters, and keeps metadata/loopback strict', async () => {
    const parsedDefault = ExternalMemoryProviderConfigSchema.parse({});
    expect(parsedDefault.allowPrivateNetworks).toBe(false);
    expect(parsedDefault.allowLocalhost).toBe(true);

    const okFetch = vi.fn(async () => Response.json({ ok: true, results: [] })) as unknown as typeof fetch;

    // 1. Direct safeJsonRequest checks across RFC1918, CGNAT, ULA, metadata, and loopback
    for (const privateUrl of [
      'http://10.10.10.108:8888/v1/default/banks/rokbot/memories/recall',
      'http://192.168.1.50:8080/recall',
      'http://172.16.0.10:8080/recall',
      'http://100.64.0.1:8080/recall',
      'http://[fd12:3456::1]:8888/recall',
    ]) {
      await expect(
        safeJsonRequest({
          url: privateUrl,
          method: 'POST',
          headers: {},
          body: { query: 'ping' },
          allowLocalhost: true,
          allowPrivateNetworks: false,
          fetchImpl: okFetch,
        }),
      ).rejects.toThrow(/SSRF blocked/i);

      const allowed = await safeJsonRequest({
        url: privateUrl,
        method: 'POST',
        headers: {},
        body: { query: 'ping' },
        allowLocalhost: false,
        allowPrivateNetworks: true,
        fetchImpl: okFetch,
      });
      expect(allowed.ok).toBe(true);
    }

    // Hostname resolving to LAN IP (like 10.10.10.108.nip.io) follows allowPrivateNetworks
    const lanDnsLookup = async () => [{ address: '10.10.10.108', family: 4 }];
    await expect(
      safeJsonRequest({
        url: 'http://10.10.10.108.nip.io:8888/recall',
        method: 'POST',
        headers: {},
        allowLocalhost: true,
        allowPrivateNetworks: false,
        fetchImpl: okFetch,
        lookupFn: lanDnsLookup,
      }),
    ).rejects.toThrow(/SSRF blocked/i);
    const nipOk = await safeJsonRequest({
      url: 'http://10.10.10.108.nip.io:8888/recall',
      method: 'POST',
      headers: {},
      allowLocalhost: false,
      allowPrivateNetworks: true,
      fetchImpl: okFetch,
      lookupFn: lanDnsLookup,
    });
    expect(nipOk.ok).toBe(true);

    // Cloud metadata & link-local remain strictly blocked even when allowLocalhost=true AND allowPrivateNetworks=true
    for (const blockedUrl of [
      'http://169.254.169.254/latest/meta-data/',
      'http://169.254.10.20/health',
      'http://[fe80::1]/health',
      'http://metadata.google.internal/computeMetadata/v1/',
    ]) {
      await expect(
        safeJsonRequest({
          url: blockedUrl,
          method: 'GET',
          headers: {},
          allowLocalhost: true,
          allowPrivateNetworks: true,
          fetchImpl: okFetch,
        }),
      ).rejects.toThrow(/SSRF blocked/i);
    }
    await expect(
      safeJsonRequest({
        url: 'https://rebind-meta.example.test/recall',
        method: 'GET',
        headers: {},
        allowLocalhost: true,
        allowPrivateNetworks: true,
        fetchImpl: okFetch,
        lookupFn: async () => [{ address: '169.254.169.254', family: 4 }],
      }),
    ).rejects.toThrow(/SSRF blocked/i);

    // Loopback remains strictly gated by allowLocalhost even when allowPrivateNetworks=true
    for (const loopbackUrl of ['http://127.0.0.1:8888/recall', 'http://localhost:8888/recall', 'http://[::1]:8888/recall']) {
      await expect(
        safeJsonRequest({
          url: loopbackUrl,
          method: 'GET',
          headers: {},
          allowLocalhost: false,
          allowPrivateNetworks: true,
          fetchImpl: okFetch,
        }),
      ).rejects.toThrow(/SSRF blocked/i);
    }

    // 2. Adapters thread allowPrivateNetworks (hindsight, mem0, honcho, http_custom)
    for (const provider of ['hindsight', 'mem0', 'honcho', 'http_custom'] as const) {
      const blockedAdapter = createExternalMemoryProvider(
        ExternalMemoryProviderConfigSchema.parse({
          provider,
          baseUrl: 'http://10.10.10.108:8888',
          allowLocalhost: true,
          allowPrivateNetworks: false,
        }),
        null,
        { fetchImpl: okFetch },
      )!;
      const blockedTest = await blockedAdapter.testConnection();
      expect(blockedTest.ok).toBe(false);
      expect(blockedTest.detail).toMatch(/SSRF blocked/i);

      const allowedAdapter = createExternalMemoryProvider(
        ExternalMemoryProviderConfigSchema.parse({
          provider,
          baseUrl: 'http://10.10.10.108:8888',
          allowLocalhost: false,
          allowPrivateNetworks: true,
        }),
        null,
        { fetchImpl: okFetch },
      )!;
      const allowedTest = await allowedAdapter.testConnection();
      expect(allowedTest.ok).toBe(true);
    }
  });

  it('#757: Admin /memory/config, /memory/provider/test, and Admin UI enforce and expose allowPrivateNetworks', async () => {
    const { server, adminCookie, adminHeaders } = await bootTestServer();

    // 1. Default disallow: 10.10.10.108 rejected on PUT /admin/api/memory/config
    const blockedPut = await fetch(`${server.url}/admin/api/memory/config`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        externalProvider: {
          provider: 'hindsight',
          baseUrl: 'http://10.10.10.108:8888',
          allowLocalhost: true,
        },
      }),
    });
    expect(blockedPut.status).toBe(400);
    const blockedErr = (await blockedPut.json()) as { error: string };
    expect(blockedErr.error).toMatch(/SSRF blocked/i);

    // 2. Enabling allowPrivateNetworks allows saving 10.10.10.108 and persists it
    const allowedPut = await fetch(`${server.url}/admin/api/memory/config`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        externalProvider: {
          provider: 'hindsight',
          mode: 'recall_and_write',
          baseUrl: 'http://10.10.10.108:8888',
          allowLocalhost: false,
          allowPrivateNetworks: true,
        },
      }),
    });
    expect(allowedPut.status).toBe(200);
    const savedJson = (await allowedPut.json()) as {
      config: { externalProvider: { allowPrivateNetworks: boolean; allowLocalhost: boolean; baseUrl: string } };
    };
    expect(savedJson.config.externalProvider.allowPrivateNetworks).toBe(true);
    expect(savedJson.config.externalProvider.allowLocalhost).toBe(false);

    const getRes = await fetch(`${server.url}/admin/api/memory/config`, {
      headers: { cookie: adminCookie },
    });
    expect(getRes.status).toBe(200);
    const getJson = (await getRes.json()) as typeof savedJson;
    expect(getJson.config.externalProvider.allowPrivateNetworks).toBe(true);

    // 3. Even with allowPrivateNetworks=true, cloud metadata & loopback (when allowLocalhost=false) remain rejected
    const metaPut = await fetch(`${server.url}/admin/api/memory/config`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        externalProvider: {
          provider: 'hindsight',
          baseUrl: 'http://169.254.169.254/latest/meta-data/',
          allowLocalhost: true,
          allowPrivateNetworks: true,
        },
      }),
    });
    expect(metaPut.status).toBe(400);

    const loopbackPut = await fetch(`${server.url}/admin/api/memory/config`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        externalProvider: {
          provider: 'hindsight',
          baseUrl: 'http://127.0.0.1:8888',
          allowLocalhost: false,
          allowPrivateNetworks: true,
        },
      }),
    });
    expect(loopbackPut.status).toBe(400);

    // 4. POST /admin/api/memory/provider/test respects allowPrivateNetworks override & metadata block
    const testBlocked = await fetch(`${server.url}/admin/api/memory/provider/test`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        provider: 'hindsight',
        baseUrl: 'http://10.10.10.108:8888',
        allowLocalhost: true,
        allowPrivateNetworks: false,
      }),
    });
    expect(testBlocked.status).toBe(200);
    const testBlockedJson = (await testBlocked.json()) as { ok: boolean; detail: string };
    expect(testBlockedJson.ok).toBe(false);
    expect(testBlockedJson.detail).toMatch(/SSRF blocked/i);

    const testMetaBlocked = await fetch(`${server.url}/admin/api/memory/provider/test`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        provider: 'hindsight',
        baseUrl: 'http://169.254.169.254/latest',
        allowLocalhost: true,
        allowPrivateNetworks: true,
      }),
    });
    expect(testMetaBlocked.status).toBe(200);
    const testMetaJson = (await testMetaBlocked.json()) as { ok: boolean; detail: string };
    expect(testMetaJson.ok).toBe(false);
    expect(testMetaJson.detail).toMatch(/SSRF blocked/i);

    // 5. Admin UI renders the allowPrivateNetworks toggle next to allowLocalhost
    expect(ADMIN_UI_CAP_WEBHOOKS_MEMORY_JS).toContain('memExtAllowLocal');
    expect(ADMIN_UI_CAP_WEBHOOKS_MEMORY_JS).toContain('memExtAllowPrivate');
    expect(ADMIN_UI_CAP_WEBHOOKS_MEMORY_JS).toContain('allowPrivateNetworks');
  });

  it('#756 & #758 end-to-end via ManageMemory / RecallMemory tools with Hindsight provider', async () => {
    const { server, adminUser } = await bootTestServer();
    const calls: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
    const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      calls.push({ url, method, body });
      if (url.endsWith('/memories/recall')) {
        return Response.json({
          results: Array.from({ length: 14 }, (_, i) => ({
            id: `ext-hs-${i}`,
            text: `External Hindsight fact #${i}`,
            score: 0.9 - i * 0.01,
          })),
        });
      }
      return Response.json({ success: true });
    }) as unknown as typeof fetch;

    server.db.saveMemoryConfig({
      externalProvider: {
        provider: 'hindsight',
        mode: 'recall_and_write',
        baseUrl: 'https://hindsight.example.com',
        allowLocalhost: false,
        allowPrivateNetworks: false,
      },
    });
    // Inject mocked fetchImpl and lookupFn into kernel.memoryManager for end-to-end tool test
    const deps = (server.kernel.memoryManager as unknown as { deps: { fetchImpl?: typeof fetch; lookupFn?: unknown } }).deps;
    deps.fetchImpl = mockFetch;
    deps.lookupFn = async () => [{ address: '93.184.216.34', family: 4 }];

    const addRes = await server.kernel.tools.execute('main', adminUser.id, 'ManageMemory', {
      action: 'add',
      scope: 'agent',
      category: 'fact',
      content: 'RokBot 退票手续费每张 23 元',
      tags: ['RokBot', '退票', '手续费'],
    });
    expect(addRes.isError).toBeFalsy();
    await vi.waitFor(() => expect(calls.length).toBe(1));
    const retainItem = (calls[0]!.body.items as Array<Record<string, unknown>>)[0]!;
    expect(retainItem.tags).toEqual(['RokBot', '退票', '手续费']);
    expect(retainItem.metadata).toEqual({ source: 'rokbot', scope: 'agent' });

    calls.length = 0;
    const recallRes = await server.kernel.tools.execute('main', adminUser.id, 'RecallMemory', {
      scope: 'agent',
      query: '退票手续费',
      limit: 25,
    });
    expect(recallRes.isError).toBeFalsy();
    expect(calls).toHaveLength(1);
    expect('limit' in calls[0]!.body).toBe(false);
    expect(calls[0]!.body.budget).toBe('mid');
    const extItems = (recallRes.output as { externalItems?: unknown[] }).externalItems ?? [];
    expect(extItems).toHaveLength(10);
  });
});
