import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startMockLlmServer, type MockLlmServerHandle } from '../benchmarks/mock-llm-server.js';
import { assertCallerCanSetBotToolPermissions } from '../src/connectors/manager/permissions.js';
import {
  authorizeDiagnosticToolCall,
  getEffectiveDiagnosticPolicyView,
  getLatestDiagnosticGrant,
  previewEffectiveDiagnosticPolicyForAdmin,
  resolveEffectiveDiagnosticPolicy,
  revokeDiagnosticGrant,
  upsertDiagnosticGrant,
} from '../src/kernel/diagnostics/grants.js';
import { generatePeriodicDiagnosticReport } from '../src/kernel/diagnostics/reports.js';
import { recordTurnDiagnostic } from '../src/kernel/diagnostics/turn-telemetry.js';
import { ADMIN_UI_CORE_JS } from '../src/server/admin-ui-core.js';
import { ADMIN_UI_PAGES_PRIMARY_JS } from '../src/server/admin-ui-pages-primary.js';
import { ADMIN_SVG_JS } from '../src/server/admin-ui-svg.js';
import { createHostServer, type HostServer } from '../src/server/app.js';
import { HostDatabase } from '../src/storage/db.js';

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  vi.useRealTimers();
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
});

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

async function bootIsolatedHost(opts?: {
  dataDir?: string;
  forceDemoLlm?: boolean;
  mockModel?: MockLlmServerHandle;
}) {
  const dir = opts?.dataDir ?? makeTempDir('rokbot-diag-def-');
  const server: HostServer = createHostServer({
    dataDir: dir,
    port: 0,
    host: '127.0.0.1',
    forceDemoLlm: opts?.forceDemoLlm ?? true,
    boxMode: 'none',
  });

  let admin = server.db.listUsers().find((u) => u.role === 'admin');
  let member = server.db.listUsers().find((u) => u.username === 'alice');
  if (!admin) {
    admin = server.auth.setupFirstRun({
      username: 'admin',
      displayName: 'Admin',
      password: 'admin-password-123',
    });
  }
  if (!member) {
    member = server.auth.createUser({
      username: 'alice',
      displayName: 'Alice',
      password: 'alice-password-123',
      role: 'member',
    });
  }

  if (opts?.mockModel) {
    server.db.saveModelConfig({
      version: 1,
      providers: [
        {
          id: 'local-mock',
          name: 'LocalMock',
          apiFormat: 'openai',
          baseUrl: opts.mockModel.url,
          apiKey: 'test-only-key',
        },
      ],
      profiles: [
        {
          id: 'prof-mock',
          name: 'MockModel',
          providerId: 'local-mock',
          model: 'mock-diag-model',
          contextWindowTokens: 128_000,
        },
      ],
      defaultRoute: { profileId: 'prof-mock', effort: 'default', fallbacks: [] },
      botRoutes: {},
      botVoiceRoutes: {},
      scenarioRoutes: {},
    });
    server.router.reloadFromDb();
  }

  await server.start(false);
  cleanups.push(() => server.stop());

  const adminPair = server.auth.pair(
    {
      deviceName: 'Admin Desk',
      platform: 'desktop',
      clientDeviceId: `adm-${Date.now()}-${Math.random()}`,
      username: admin.username,
      password: 'admin-password-123',
    },
    server.url,
  );
  const memberPair = server.auth.pair(
    {
      deviceName: 'Alice Desk',
      platform: 'desktop',
      clientDeviceId: `mem-${Date.now()}-${Math.random()}`,
      username: member.username,
      password: 'alice-password-123',
    },
    server.url,
  );

  const loginRes = await fetch(`${server.url}/admin/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-rokbot-csrf': '1' },
    body: JSON.stringify({ username: admin.username, password: 'admin-password-123' }),
  });
  expect(loginRes.status).toBe(200);
  const adminCookie = (loginRes.headers.get('set-cookie') ?? '').split(';')[0] ?? '';

  return {
    dir,
    server,
    admin,
    member,
    adminToken: adminPair.token,
    memberToken: memberPair.token,
    adminCookie,
  };
}

describe('admin 1:1 default diagnostics (usage:read, perf:read, cache:read) & security isolation', () => {
  it('enables usage/perf/cache by default for valid admin owner 1:1 private chat across old and new bots without adding health/global/write permissions', async () => {
    const { server, admin, member } = await bootIsolatedHost();
    const mainAgent = server.db.getAgentRecord('main')!;

    // Create a second admin bot ("new bot") and a member bot
    server.db.insertAgent({
      ...mainAgent,
      id: 'admin-new-bot',
      ownerUserId: admin.id,
      name: 'AdminNewBot',
      isActive: false,
    });
    server.db.insertAgent({
      ...mainAgent,
      id: 'member-bot',
      ownerUserId: member.id,
      name: 'MemberBot',
      isActive: false,
    });

    const now = Date.now();
    // Seed usage across main, admin-new-bot (with null legacy scenario), and member-bot
    server.db.recordUsage({
      id: 'u-main-1',
      userId: admin.id,
      agentId: 'main',
      providerId: 'prov-a',
      profileId: 'prof-a',
      model: 'model-main',
      scenario: 'chat',
      input: 1200,
      output: 300,
      cacheRead: 600,
      ttftMs: 90,
      latencyMs: 320,
      createdAtMs: now - 2000,
    });
    server.db.recordUsage({
      id: 'u-new-legacy-null',
      userId: admin.id,
      agentId: 'admin-new-bot',
      providerId: 'prov-a',
      profileId: 'prof-a',
      model: 'model-new',
      scenario: null,
      input: 800,
      output: 150,
      cacheRead: 400,
      createdAtMs: now - 1500,
    });
    server.db.recordUsage({
      id: 'u-member-1',
      userId: member.id,
      agentId: 'member-bot',
      providerId: 'prov-b',
      profileId: 'prof-b',
      model: 'model-member-secret',
      scenario: 'chat',
      input: 9999,
      output: 888,
      createdAtMs: now - 1000,
    });

    recordTurnDiagnostic(server.db, {
      turnId: 't-new-1',
      requestId: 'r-new-1',
      agentId: 'admin-new-bot',
      botId: 'admin-new-bot',
      userId: admin.id,
      scenario: 'chat',
      stepIndex: 0,
      providerId: 'prov-a',
      profileId: 'prof-a',
      model: 'model-new',
      apiFormat: 'openai',
      status: 'ok',
      errorCategory: null,
      promptAssemblyMs: 12,
      firstEventMs: 45,
      firstEventKind: 'text',
      firstVisibleTextMs: 55,
      ttftMs: 55,
      reasoningMs: null,
      generationMs: 140,
      toolExecutionMs: null,
      totalDurationMs: 195,
      retryCount: 0,
      failoverCount: 0,
      inputTokens: 800,
      outputTokens: 150,
      reasoningTokens: null,
      cacheReadTokens: 400,
      cacheWriteTokens: 100,
      cacheReported: true,
      cacheReadReported: true,
      cacheWriteReported: true,
      cacheHitRate: 0.5,
      prefixStatus: 'warm-append',
      blockFingerprints: {},
      changedBlocks: [],
      attributionFacts: {},
      attributionHypotheses: [],
      hostVersion: '0.3.16',
      createdAtMs: now - 1000,
    });

    // Neither bot has an explicit diagnostic_grants row
    expect(getLatestDiagnosticGrant(server.db, 'main')).toBeNull();
    expect(getLatestDiagnosticGrant(server.db, 'admin-new-bot')).toBeNull();

    for (const botId of ['main', 'admin-new-bot']) {
      // Tool discovery via getToolsForAgent (with verified 1:1 private chat context)
      const listed = server.kernel.tools
        .getToolsForAgent(botId, {
          userId: admin.id,
          conversationAgentId: botId,
          isGroup: false,
          isSharedAccess: false,
          activeScenario: 'chat',
        })
        .map((t) => t.name);
      expect(listed).toContain('DiagnoseUsage');
      expect(listed).toContain('DiagnoseLatencyAndCache');
      expect(listed).not.toContain('DiagnoseSystemHealth');

      // Tool discovery via ToolSearch (with verified 1:1 private chat context)
      const searchRes = await server.kernel.tools.execute(
        botId,
        admin.id,
        'ToolSearch',
        { query: 'Diagnose' },
        { conversationAgentId: botId, isGroup: false, isSharedAccess: false, scenario: 'chat' },
      );
      expect(searchRes.isError).toBeUndefined();
      const activated = (searchRes.output as { activated?: string[] }).activated ?? [];
      expect(activated).toContain('DiagnoseUsage');
      expect(activated).toContain('DiagnoseLatencyAndCache');
      expect(activated).not.toContain('DiagnoseSystemHealth');

      // checkAutoReview allows Usage & Latency/Cache, blocks SystemHealth
      expect(
        server.kernel.tools.checkAutoReview(botId, admin.id, 'DiagnoseUsage', {}, undefined, botId, {
          isGroup: false,
          isSharedAccess: false,
          scenario: 'chat',
        }).blocked,
      ).toBeFalsy();
      expect(
        server.kernel.tools.checkAutoReview(botId, admin.id, 'DiagnoseLatencyAndCache', {}, undefined, botId, {
          isGroup: false,
          isSharedAccess: false,
          scenario: 'chat',
        }).blocked,
      ).toBeFalsy();
      expect(
        server.kernel.tools.checkAutoReview(botId, admin.id, 'DiagnoseSystemHealth', {}, undefined, botId, {
          isGroup: false,
          isSharedAccess: false,
          scenario: 'chat',
        }).blocked,
      ).toBe(true);
    }

    // Execution on admin-new-bot returns ONLY admin-new-bot stats (including legacy null-scenario rows), never main or member-bot
    const usageExec = await server.kernel.tools.execute(
      'admin-new-bot',
      admin.id,
      'DiagnoseUsage',
      { range: '7d', timeZone: 'UTC' },
      { conversationAgentId: 'admin-new-bot', isGroup: false, isSharedAccess: false, scenario: 'chat' },
    );
    expect(usageExec.isError).toBeUndefined();
    const uOut = usageExec.output as {
      ok: boolean;
      isolation: { botId: string; userId: string; rawDataAccess: boolean };
      totals: { input: number; output: number; requests: number };
      grant: { source: string; preset: string };
    };
    expect(uOut.ok).toBe(true);
    expect(uOut.isolation).toMatchObject({ botId: 'admin-new-bot', userId: admin.id, rawDataAccess: false });
    expect(uOut.totals).toMatchObject({ input: 800, output: 150, requests: 1 });
    expect(uOut.grant.source).toBe('admin_default');
    expect(JSON.stringify(uOut)).not.toContain('model-main');
    expect(JSON.stringify(uOut)).not.toContain('model-member-secret');

    const perfExec = await server.kernel.tools.execute(
      'admin-new-bot',
      admin.id,
      'DiagnoseLatencyAndCache',
      { range: '7d' },
      { conversationAgentId: 'admin-new-bot', isGroup: false, isSharedAccess: false, scenario: 'chat' },
    );
    expect(perfExec.isError).toBeUndefined();
    const pOut = perfExec.output as { totalSteps: number; cache: { weightedHitRate: number }; grant: { source: string } };
    expect(pOut.totalSteps).toBe(1);
    expect(pOut.cache.weightedHitRate).toBe(0.5);
    expect(pOut.grant.source).toBe('admin_default');

    // DiagnoseSystemHealth remains denied
    const healthExec = await server.kernel.tools.execute(
      'admin-new-bot',
      admin.id,
      'DiagnoseSystemHealth',
      {},
      { conversationAgentId: 'admin-new-bot', isGroup: false, isSharedAccess: false, scenario: 'chat' },
    );
    expect(healthExec.isError).toBe(true);
    expect((healthExec.output as { code: string }).code).toBe('insufficient_scope');

    // Cross-bot / cross-user / cross-scenario still denied
    const crossBot = await server.kernel.tools.execute(
      'admin-new-bot',
      admin.id,
      'DiagnoseUsage',
      { agentId: 'main' },
      { conversationAgentId: 'admin-new-bot', isGroup: false, isSharedAccess: false, scenario: 'chat' },
    );
    expect(crossBot.isError).toBe(true);
    expect((crossBot.output as { code: string }).code).toBe('cross_bot_denied');

    const crossScenario = await server.kernel.tools.execute(
      'admin-new-bot',
      admin.id,
      'DiagnoseUsage',
      { scenario: 'automation' },
      { conversationAgentId: 'admin-new-bot', isGroup: false, isSharedAccess: false, scenario: 'chat' },
    );
    expect(crossScenario.isError).toBe(true);
    expect((crossScenario.output as { code: string }).code).toBe('cross_scenario_denied');
  });

  it('denies default access for member, spoofed client role, shared access, group chat, automation, proactive, unknown identity, and demoted admin with immediate cache invalidation and audit', async () => {
    const { server, admin, member, memberToken } = await bootIsolatedHost();
    const mainAgent = server.db.getAgentRecord('main')!;
    const secondAdmin = server.auth.createUser({
      username: 'admin2',
      displayName: 'Admin 2',
      password: 'admin2-password-123',
      role: 'admin',
    });

    server.db.insertAgent({
      ...mainAgent,
      id: 'admin2-bot',
      ownerUserId: secondAdmin.id,
      name: 'Admin2Bot',
      isActive: false,
    });
    server.db.insertAgent({
      ...mainAgent,
      id: 'member-bot',
      ownerUserId: member.id,
      name: 'MemberBot',
      isActive: false,
    });
    server.db.insertAgent(
      {
        ...mainAgent,
        id: 'admin-group',
        ownerUserId: admin.id,
        name: 'AdminGroup',
        isGroup: true,
        isActive: false,
      },
      ['main'],
    );

    const expectDeniedEverywhere = async (
      label: string,
      agentId: string,
      userId: string,
      opts: {
        conversationAgentId?: string;
        role?: 'parent' | 'automation';
        automationRun?: Record<string, unknown>;
        isGroup?: boolean;
      isSharedAccess?: boolean;
      proactiveTurn?: boolean;
      peerDelegation?: boolean;
      isWorker?: boolean;
      scenario?: string;
      skipListing?: boolean;
    }) => {
      if (!opts.skipListing) {
        const listed = server.kernel.tools
          .getToolsForAgent(agentId, {
            userId: userId || undefined,
            conversationAgentId: opts.conversationAgentId,
            role: opts.role,
            automationRun: opts.automationRun as never,
            isGroup: opts.isGroup,
            isSharedAccess: opts.isSharedAccess,
            proactiveTurn: opts.proactiveTurn,
            peerDelegation: opts.peerDelegation,
            isWorker: opts.isWorker,
            activeScenario: opts.scenario,
          })
          .map((t) => t.name);
        expect(listed, `${label}: listing should hide DiagnoseUsage`).not.toContain('DiagnoseUsage');
        expect(listed, `${label}: listing should hide DiagnoseLatencyAndCache`).not.toContain('DiagnoseLatencyAndCache');

        const tsRes = await server.kernel.tools.execute(
          agentId,
          userId,
          'ToolSearch',
          { names: ['DiagnoseUsage', 'DiagnoseLatencyAndCache'] },
          {
            conversationAgentId: opts.conversationAgentId,
            role: opts.role,
            automationRun: opts.automationRun as never,
            isGroup: opts.isGroup,
            isSharedAccess: opts.isSharedAccess,
            proactiveTurn: opts.proactiveTurn,
            peerDelegation: opts.peerDelegation,
            isWorker: opts.isWorker,
            scenario: opts.scenario,
          },
        );
        const activated = (tsRes.output as { activated?: string[] }).activated ?? [];
        expect(activated, `${label}: ToolSearch should not activate diagnostics`).toEqual([]);
      }

      const review = server.kernel.tools.checkAutoReview(
        agentId,
        userId,
        'DiagnoseUsage',
        {},
        undefined,
        opts.conversationAgentId,
        {
          role: opts.role,
          automationRun: opts.automationRun as never,
          isGroup: opts.isGroup,
          isSharedAccess: opts.isSharedAccess,
          proactiveTurn: opts.proactiveTurn,
          peerDelegation: opts.peerDelegation,
          isWorker: opts.isWorker,
          scenario: opts.scenario,
        },
      );
      expect(review.blocked, `${label}: checkAutoReview must block`).toBe(true);

      const execRes = await server.kernel.tools.execute(
        agentId,
        userId,
        'DiagnoseUsage',
        {},
        {
          conversationAgentId: opts.conversationAgentId,
          role: opts.role,
          automationRun: opts.automationRun as never,
          isGroup: opts.isGroup,
          isSharedAccess: opts.isSharedAccess,
          proactiveTurn: opts.proactiveTurn,
          peerDelegation: opts.peerDelegation,
          isWorker: opts.isWorker,
          scenario: opts.scenario,
        },
      );
      expect(execRes.isError, `${label}: execute must fail`).toBe(true);
    };

    // 1. Ordinary member on their own Bot (even in verified 1:1 chat)
    await expectDeniedEverywhere('member own bot', 'member-bot', member.id, {
      conversationAgentId: 'member-bot',
      isGroup: false,
      scenario: 'chat',
    });

    // 2. Client role spoofing rejected server-side
    expect(() =>
      assertCallerCanSetBotToolPermissions(server.db, 'member', {
        tools: { DiagnoseUsage: 'allow', DiagnoseLatencyAndCache: 'allow' },
      }),
    ).toThrow();
    const spoofAdminRes = await fetch(`${server.url}/admin/api/diagnostics/grants`, {
      headers: { Authorization: `Bearer ${memberToken}`, 'X-User-Role': 'admin' },
    });
    expect(spoofAdminRes.status).toBe(401);

    // 3. Shared access / non-owner admin / peer delegation
    await expectDeniedEverywhere('admin on member bot', 'member-bot', admin.id, {
      conversationAgentId: 'member-bot',
      isGroup: false,
      scenario: 'chat',
    });
    await expectDeniedEverywhere('shared access flag on own bot', 'main', admin.id, {
      conversationAgentId: 'main',
      isGroup: false,
      isSharedAccess: true,
      scenario: 'chat',
    });
    await expectDeniedEverywhere('peer delegation on own bot', 'main', admin.id, {
      conversationAgentId: 'main',
      isGroup: false,
      peerDelegation: true,
      scenario: 'chat',
    });
    await expectDeniedEverywhere('worker execution on own bot', 'main', admin.id, {
      conversationAgentId: 'main',
      isGroup: false,
      isWorker: true,
      scenario: 'chat',
    });

    // 4. Group chat (group bot itself & member bot speaking in group room)
    await expectDeniedEverywhere('group bot', 'admin-group', admin.id, {
      conversationAgentId: 'admin-group',
      isGroup: true,
      scenario: 'chat',
    });
    await expectDeniedEverywhere('bot speaking inside group room', 'main', admin.id, {
      conversationAgentId: 'admin-group',
      isGroup: true,
      scenario: 'chat',
    });

    // 5. Automation & Proactive
    await expectDeniedEverywhere('automation role', 'main', admin.id, {
      conversationAgentId: 'main',
      isGroup: false,
      role: 'automation',
      automationRun: { runId: 'run-1', automationId: 'auto-1', automationName: 'Daily', trigger: 'cron', startedAtMs: Date.now() },
      scenario: 'automation',
    });
    await expectDeniedEverywhere('proactive turn', 'main', admin.id, {
      conversationAgentId: 'main',
      isGroup: false,
      proactiveTurn: true,
      scenario: 'proactive',
    });

    // 6. Unknown identity (empty, non-existent, and omitted userId on getToolsForAgent)
    await expectDeniedEverywhere('empty userId', 'main', '', { conversationAgentId: 'main', isGroup: false, scenario: 'chat' });
    await expectDeniedEverywhere('non-existent userId', 'main', 'user-does-not-exist', {
      conversationAgentId: 'main',
      isGroup: false,
      scenario: 'chat',
    });
    expect(server.kernel.tools.getToolsForAgent('main').map((t) => t.name)).not.toContain('DiagnoseUsage');
    expect(server.kernel.tools.getToolsForAgent('main').map((t) => t.name)).not.toContain('DiagnoseLatencyAndCache');

    // 7. Admin demotion immediately invalidates primed ToolLookupCache & blocks execution
    expect(
      server.kernel.tools
        .getToolsForAgent('admin2-bot', {
          userId: secondAdmin.id,
          conversationAgentId: 'admin2-bot',
          isGroup: false,
          activeScenario: 'chat',
        })
        .map((t) => t.name),
    ).toContain('DiagnoseUsage');
    const okBeforeDemote = await server.kernel.tools.execute(
      'admin2-bot',
      secondAdmin.id,
      'DiagnoseUsage',
      {},
      { conversationAgentId: 'admin2-bot', isGroup: false, scenario: 'chat' },
    );
    expect(okBeforeDemote.isError).toBeUndefined();

    // Demote via admin API
    const demoteRes = await fetch(`${server.url}/admin/api/users/${encodeURIComponent(secondAdmin.id)}`, {
      method: 'PATCH',
      headers: { Cookie: (await (async () => {
        const l = await fetch(`${server.url}/admin/api/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-rokbot-csrf': '1' },
          body: JSON.stringify({ username: admin.username, password: 'admin-password-123' }),
        });
        return (l.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
      })()), 'Content-Type': 'application/json', 'x-rokbot-csrf': '1' },
      body: JSON.stringify({ role: 'member' }),
    });
    expect(demoteRes.status).toBe(200);

    // Primed cache MUST immediately drop diagnostic tools after demotion
    expect(
      server.kernel.tools
        .getToolsForAgent('admin2-bot', {
          userId: secondAdmin.id,
          conversationAgentId: 'admin2-bot',
          isGroup: false,
          activeScenario: 'chat',
        })
        .map((t) => t.name),
    ).not.toContain('DiagnoseUsage');
    expect(
      server.kernel.tools
        .getToolsForAgent('admin2-bot', {
          userId: secondAdmin.id,
          conversationAgentId: 'admin2-bot',
          isGroup: false,
          activeScenario: 'chat',
        })
        .map((t) => t.name),
    ).not.toContain('DiagnoseLatencyAndCache');
    const deniedAfterDemote = await server.kernel.tools.execute(
      'admin2-bot',
      secondAdmin.id,
      'DiagnoseUsage',
      {},
      { conversationAgentId: 'admin2-bot', isGroup: false, scenario: 'chat' },
    );
    expect(deniedAfterDemote.isError).toBe(true);
    expect((deniedAfterDemote.output as { code: string }).code).toBe('no_grant');

    // Audit recorded denied attempts
    const audits = server.db.listSecurityAuditLogs(50);
    expect(audits.some((a) => a.eventType === 'diagnostic_tool_denied' && a.targetId === 'admin2-bot')).toBe(true);
  });

  it('persists explicit disable even without prior grant record across Host restarts, and respects bot_tool_permissions deny', async () => {
    const dir = makeTempDir('rokbot-diag-persist-');
    const firstBoot = await bootIsolatedHost({ dataDir: dir });
    const { server, admin, adminCookie } = firstBoot;

    // Initially default active with no DB grant row
    const initGet = await fetch(`${server.url}/admin/api/agents/main/diagnostic-grant`, {
      headers: { Cookie: adminCookie },
    });
    expect(initGet.status).toBe(200);
    const initBody = (await initGet.json()) as {
      grant: unknown;
      effectivePolicy: { source: string; status: string; defaultApplied: boolean; explicitRecordExists: boolean; canDisablePersistently: boolean };
    };
    expect(initBody.grant).toBeNull();
    expect(initBody.effectivePolicy).toMatchObject({
      source: 'admin_default',
      status: 'active',
      defaultApplied: true,
      explicitRecordExists: false,
      canDisablePersistently: true,
    });

    // One-click disable via /revoke WITHOUT prior grant record
    const revokeRes = await fetch(`${server.url}/admin/api/agents/main/diagnostic-grant/revoke`, {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'application/json', 'x-rokbot-csrf': '1' },
      body: JSON.stringify({ reason: 'Disable default from Admin UI' }),
    });
    expect(revokeRes.status).toBe(200);
    const revokeBody = (await revokeRes.json()) as {
      grant: { preset: string; status: string } | null;
      effectivePolicy: { source: string; status: string; defaultApplied: boolean; explicitRecordExists: boolean };
    };
    expect(revokeBody.grant).not.toBeNull();
    expect(revokeBody.grant!.preset).toBe('none');
    expect(revokeBody.grant!.status).toBe('revoked');
    expect(revokeBody.effectivePolicy).toMatchObject({
      source: 'explicit',
      status: 'revoked',
      defaultApplied: false,
      explicitRecordExists: true,
    });

    // Immediately hidden & denied
    expect(server.kernel.tools.getToolsForAgent('main', { userId: admin.id }).map((t) => t.name)).not.toContain('DiagnoseUsage');
    const execAfterRevoke = await server.kernel.tools.execute('main', admin.id, 'DiagnoseUsage', {});
    expect(execAfterRevoke.isError).toBe(true);
    expect((execAfterRevoke.output as { code: string }).code).toBe('grant_revoked');

    // Restart Host on the same dataDir -> persistent disable MUST survive restart
    await server.stop();
    const secondBoot = await bootIsolatedHost({ dataDir: dir });
    expect(
      secondBoot.server.kernel.tools.getToolsForAgent('main', { userId: secondBoot.admin.id }).map((t) => t.name),
    ).not.toContain('DiagnoseUsage');
    const execAfterRestart = await secondBoot.server.kernel.tools.execute('main', secondBoot.admin.id, 'DiagnoseLatencyAndCache', {});
    expect(execAfterRestart.isError).toBe(true);
    expect((execAfterRestart.output as { code: string }).code).toBe('grant_revoked');

    // Test per-tool bot_tool_permissions deny on a separate bot with default enabled
    const mainAgent = secondBoot.server.db.getAgentRecord('main')!;
    secondBoot.server.db.insertAgent({
      ...mainAgent,
      id: 'bot-tool-deny',
      ownerUserId: secondBoot.admin.id,
      name: 'BotToolDeny',
      isActive: false,
    });
    secondBoot.server.connectors.setBotToolPermissions('bot-tool-deny', {
      tools: { DiagnoseUsage: 'deny' },
    });
    const listedDeny = secondBoot.server.kernel.tools
      .getToolsForAgent('bot-tool-deny', {
        userId: secondBoot.admin.id,
        conversationAgentId: 'bot-tool-deny',
        isGroup: false,
        activeScenario: 'chat',
      })
      .map((t) => t.name);
    expect(listedDeny).not.toContain('DiagnoseUsage');
    expect(listedDeny).toContain('DiagnoseLatencyAndCache');
    const deniedByToolPerm = await secondBoot.server.kernel.tools.execute(
      'bot-tool-deny',
      secondBoot.admin.id,
      'DiagnoseUsage',
      {},
      { conversationAgentId: 'bot-tool-deny', isGroup: false, scenario: 'chat' },
    );
    expect(deniedByToolPerm.isError).toBe(true);
    expect((deniedByToolPerm.output as { code: string }).code).toBe('tool_denied');
  });

  it('renders default source and one-click persistent disable clearly in Admin UI bots page', async () => {
    const mockApiCalls: Array<{ path: string; method?: string }> = [];
    let currentGrant: Record<string, unknown> | null = null;
    let currentEffective: Record<string, unknown> = {
      source: 'admin_default',
      status: 'active',
      scopes: ['usage:read', 'perf:read', 'cache:read'],
      preset: 'perf_readonly',
      defaultApplied: true,
      explicitRecordExists: false,
      canDisablePersistently: true,
      isGroup: false,
    };

    const elements = new Map<string, Record<string, unknown>>([
      ['app', { innerHTML: '' }],
      ['refreshBotsBtn', {}],
      ['saveBotPermsBtn', {}],
      ['saveBotDiagGrantBtn', {}],
      ['revokeBotDiagGrantBtn', {
        getAttribute: (attr: string) => (attr === 'data-diag-revoke-agent' ? 'main' : null),
      }],
      ['botDiagPreset', { value: '__default__' }],
      ['botDiagTtlSec', { value: '86400' }],
      ['botDiagScenarios', { value: '' }],
      ['botDiagCrossScenario', { checked: false }],
    ]);

    const context = vm.createContext({
      window: { location: { hash: '' }, history: { replaceState() {} }, addEventListener() {}, scrollTo() {} },
      document: {
        getElementById: (id: string) => elements.get(id) ?? null,
        querySelectorAll: () => [],
        documentElement: { setAttribute() {}, style: {} },
      },
      localStorage: { getItem: () => null, setItem() {} },
      confirm: () => true,
      Intl,
      Date,
      Promise,
      Math,
      Number,
      String,
      Boolean,
      Array,
      Object,
      JSON,
      encodeURIComponent,
      isFinite,
    });

    vm.runInContext(ADMIN_UI_CORE_JS, context);
    vm.runInContext(ADMIN_SVG_JS, context);
    context.RokBotSvg = context.window.RokBotSvg;
    context.bindWebhookInboundAuthEvents = () => {};
    vm.runInContext(ADMIN_UI_PAGES_PRIMARY_JS, context);
    context.toast = () => {};
    context.api = async (reqPath: string, init?: { method?: string }) => {
      mockApiCalls.push({ path: reqPath, method: init?.method });
      if (reqPath === '/agents') {
        return {
          agents: [
            { id: 'main', name: 'MainBot', isGroup: false, avatarStyle: 'orb', avatarColor: 'blue' },
            { id: 'grp-1', name: 'TeamGroup', isGroup: true, avatarStyle: 'orb', avatarColor: 'green' },
          ],
        };
      }
      if (reqPath === '/model') return { config: { profiles: [], botRoutes: {} } };
      if (reqPath === '/connectors') return { connectors: [] };
      if (reqPath === '/webhooks') return { webhooks: [] };
      if (reqPath === '/boxes') return { boxes: [], bindings: {} };
      if (reqPath.endsWith('/tool-permissions')) return { agentId: 'main', defaultLevel: 'ask', tools: {}, connectors: {} };
      if (reqPath === '/agents/main/diagnostic-grant') {
        return { grant: currentGrant, effectivePolicy: currentEffective };
      }
      if (reqPath === '/agents/grp-1/diagnostic-grant') {
        return {
          grant: null,
          effectivePolicy: { source: 'none', status: 'none', scopes: [], defaultApplied: false, explicitRecordExists: false, isGroup: true },
        };
      }
      if (reqPath === '/agents/main/diagnostic-grant/revoke' && init?.method === 'POST') {
        currentGrant = { id: 'dg-rev', preset: 'none', status: 'revoked', scopes: [] };
        currentEffective = {
          source: 'explicit',
          status: 'revoked',
          scopes: [],
          preset: 'none',
          defaultApplied: false,
          explicitRecordExists: true,
          canDisablePersistently: false,
          isGroup: false,
        };
        return { ok: true, grant: currentGrant, effectivePolicy: currentEffective };
      }
      return {};
    };
    context.render = () => {
      context.__lastHtml = context.renderBotsPage();
      context.bindBotsEvents();
    };

    await context.loadBots();
    context.render();
    const initialHtml = String(context.__lastHtml);
    expect(initialHtml).toContain('默认启用 · 管理员本人私聊');
    expect(initialHtml).toContain('系统默认策略（未建授权记录）');
    expect(initialHtml).toContain('关闭默认权限');

    // Click one-click disable without prior grant record
    const revokeBtn = elements.get('revokeBotDiagGrantBtn')!;
    await (revokeBtn.onclick as (this: unknown) => Promise<void>).call(revokeBtn);
    expect(mockApiCalls.some((c) => c.path === '/agents/main/diagnostic-grant/revoke' && c.method === 'POST')).toBe(true);
    const afterDisableHtml = String(context.__lastHtml);
    expect(afterDisableHtml).toContain('已关闭 / 已撤销（覆盖默认）');

    // Selecting group bot shows group default-deny note
    context.state.selectedBotId = 'grp-1';
    context.render();
    expect(String(context.__lastHtml)).toContain('群聊默认拒绝');
  });

  it('executes real E2E LLM turns via sendPrompt for admin 1:1 allow, group deny, shared-prefix automation deny, and member deny', async () => {
    const model = await startMockLlmServer();
    cleanups.push(() => model.close());
    const { server, admin, member } = await bootIsolatedHost({ forceDemoLlm: false, mockModel: model });
    const mainAgent = server.db.getAgentRecord('main')!;

    server.db.insertAgent({
      ...mainAgent,
      id: 'alice-e2e-bot',
      ownerUserId: member.id,
      name: 'AliceE2E',
      isActive: false,
    });
    server.db.insertAgent(
      {
        ...mainAgent,
        id: 'admin-e2e-group',
        ownerUserId: admin.id,
        name: 'AdminE2EGroup',
        isGroup: true,
        isActive: false,
      },
      ['main'],
    );

    server.db.recordUsage({
      id: 'e2e-seed-1',
      userId: admin.id,
      agentId: 'main',
      providerId: 'local-mock',
      profileId: 'prof-mock',
      model: 'mock-diag-model',
      scenario: 'chat',
      input: 555,
      output: 111,
      cacheRead: 222,
      createdAtMs: Date.now() - 500,
    });

    // 1. Admin 1:1 private chat: DiagnoseUsage succeeds end-to-end
    let seenAdminToolNames: string[] = [];
    model.setScript(async (body, index) => {
      seenAdminToolNames = (body.tools ?? []).map((t: { function?: { name?: string }; name?: string }) => t.function?.name ?? t.name ?? '');
      if (index === 0) {
        return { toolCalls: [{ id: 'tc-e2e-1', name: 'DiagnoseUsage', arguments: { range: '7d', timeZone: 'UTC' } }] };
      }
      return { text: 'Admin 1:1 usage verified.' };
    });

    const p1 = server.kernel.sendPrompt({
      agentId: 'main',
      userId: admin.id,
      clientNonce: 'e2e-admin-1',
      prompt: 'Check your usage stats',
    });
    expect(p1.accepted).toBe(true);
    await server.kernel.drainAgent('main');
    expect(seenAdminToolNames).toContain('ToolSearch');
    const mainEntries = server.db.getTranscriptTail('main', undefined, 20).entries;
    const toolRes1 = mainEntries.find((e) => e.kind === 'tool-result' && e.toolCallId === 'tc-e2e-1') as
      | { isError?: boolean; output?: { ok?: boolean; totals?: { input?: number }; grant?: { source?: string } } }
      | undefined;
    expect(toolRes1).toBeDefined();
    expect(toolRes1!.isError).toBe(false);
    expect(toolRes1!.output?.ok).toBe(true);
    expect(toolRes1!.output?.totals?.input).toBeGreaterThanOrEqual(555);
    expect(toolRes1!.output?.grant?.source).toBe('admin_default');

    // 2. Admin automation turn (even with parent KV prefix sharing): runtime blocks forced DiagnoseUsage
    model.setScript(async (_body, index) => {
      if (index === 0) {
        return { toolCalls: [{ id: 'tc-e2e-auto', name: 'DiagnoseUsage', arguments: { range: '7d' } }] };
      }
      return { text: 'Automation blocked.' };
    });
    await server.kernel.runHiddenTurn('main', admin.id, 'Scheduled automation check', {
      role: 'automation',
      automationRun: {
        runId: 'run-e2e-1',
        automationId: 'auto-e2e-1',
        automationName: 'E2E Auto',
        trigger: 'cron',
        startedAtMs: Date.now(),
      },
    });
    await server.kernel.drainAgent('main');
    const autoEntries = server.db.getTranscriptTail('main', undefined, 30).entries;
    const autoBlockedRes = autoEntries.find(
      (e) => e.kind === 'tool-result' && e.toolCallId === 'tc-e2e-auto',
    ) as { isError?: boolean; output?: Record<string, unknown> } | undefined;
    expect(autoBlockedRes?.isError).toBe(true);

    // 3. Group chat owned by admin: group tools exclude diagnostics and forced call is blocked
    let seenGroupTools: string[] = [];
    model.setScript(async (body, index) => {
      seenGroupTools = (body.tools ?? []).map((t: { function?: { name?: string }; name?: string }) => t.function?.name ?? t.name ?? '');
      if (index === 0) {
        return { toolCalls: [{ id: 'tc-e2e-grp', name: 'DiagnoseLatencyAndCache', arguments: { range: '7d' } }] };
      }
      return { text: 'Group blocked.' };
    });
    server.kernel.sendPrompt({
      agentId: 'admin-e2e-group',
      userId: admin.id,
      clientNonce: 'e2e-grp-1',
      prompt: '@main check cache stats',
    });
    await server.kernel.drainAgent('admin-e2e-group');
    expect(seenGroupTools).not.toContain('DiagnoseLatencyAndCache');
    const grpEntries = server.db.getTranscriptTail('admin-e2e-group', undefined, 20).entries;
    const grpBlockedRes = grpEntries.find((e) => e.kind === 'tool-result' && e.toolCallId === 'tc-e2e-grp') as
      | { isError?: boolean }
      | undefined;
    expect(grpBlockedRes?.isError).toBe(true);

    // 4. Member 1:1 bot: forced DiagnoseUsage blocked and audited
    model.setScript(async (_body, index) => {
      if (index === 0) {
        return { toolCalls: [{ id: 'tc-e2e-mem', name: 'DiagnoseUsage', arguments: { range: '7d' } }] };
      }
      return { text: 'Member blocked.' };
    });
    server.kernel.sendPrompt({
      agentId: 'alice-e2e-bot',
      userId: member.id,
      clientNonce: 'e2e-mem-1',
      prompt: 'Check usage',
    });
    await server.kernel.drainAgent('alice-e2e-bot');
    const memEntries = server.db.getTranscriptTail('alice-e2e-bot', undefined, 20).entries;
    const memBlockedRes = memEntries.find((e) => e.kind === 'tool-result' && e.toolCallId === 'tc-e2e-mem') as
      | { isError?: boolean }
      | undefined;
    expect(memBlockedRes?.isError).toBe(true);

    const audits = server.db.listSecurityAuditLogs(100);
    expect(audits.some((a) => a.eventType === 'diagnostic_tool_invoked' && a.targetId === 'main')).toBe(true);
    expect(audits.some((a) => a.eventType === 'diagnostic_tool_denied' && a.targetId === 'alice-e2e-bot')).toBe(true);
  });

  it('computes today cache and latency statistics by user timezone calendar day (including UTC+8, UTC-5, and 25h DST fall-back)', async () => {
    const { server, admin, adminToken, adminCookie } = await bootIsolatedHost();

    // Case 1: Asia/Shanghai (UTC+8) at 2027-01-02 10:00:00+08:00 (2027-01-02T02:00:00Z)
    // Today in Shanghai starts at 2027-01-02 00:00:00+08:00 = 2027-01-01T16:00:00Z.
    // Yesterday 20:00+08:00 = 2027-01-01T12:00:00Z (within 24h rolling, MUST BE EXCLUDED from today!)
    // Today 01:00+08:00 = 2027-01-01T17:00:00Z (MUST BE INCLUDED in today!)
    vi.useFakeTimers({ toFake: ['Date'] });
    const nowSh = Date.parse('2027-01-02T02:00:00Z');
    vi.setSystemTime(nowSh);

    server.db.setHostSettings(admin.id, 'admin', { userTimeZone: 'Asia/Shanghai' });

    const seedStep = (id: string, createdAtMs: number, inputTokens: number, cacheReadTokens: number) => {
      server.db.recordUsage({
        id: `u-${id}`,
        userId: admin.id,
        agentId: 'main',
        providerId: 'prov-tz',
        profileId: 'prof-tz',
        model: 'model-tz',
        scenario: 'chat',
        input: inputTokens,
        output: 50,
        cacheRead: cacheReadTokens,
        createdAtMs,
      });
      recordTurnDiagnostic(server.db, {
        turnId: `turn-${id}`,
        requestId: `req-${id}`,
        agentId: 'main',
        botId: 'main',
        userId: admin.id,
        scenario: 'chat',
        stepIndex: 0,
        providerId: 'prov-tz',
        profileId: 'prof-tz',
        model: 'model-tz',
        apiFormat: 'openai',
        status: 'ok',
        errorCategory: null,
        promptAssemblyMs: 10,
        firstEventMs: 40,
        firstEventKind: 'text',
        firstVisibleTextMs: 50,
        ttftMs: 50,
        reasoningMs: null,
        generationMs: 100,
        toolExecutionMs: null,
        totalDurationMs: 150,
        retryCount: 0,
        failoverCount: 0,
        inputTokens,
        outputTokens: 50,
        reasoningTokens: null,
        cacheReadTokens,
        cacheWriteTokens: 0,
        cacheReported: true,
        cacheReadReported: true,
        cacheWriteReported: true,
        cacheHitRate: cacheReadTokens / inputTokens,
        prefixStatus: 'warm-append',
        blockFingerprints: {},
        changedBlocks: [],
        attributionFacts: {},
        attributionHypotheses: [],
        hostVersion: '0.3.16',
        createdAtMs,
      });
    };

    // Yesterday in Shanghai (20:00+08:00), within rolling 24h window -> must be EXCLUDED from today
    seedStep('sh-yesterday', Date.parse('2027-01-01T12:00:00Z'), 1000, 100);
    // Today in Shanghai (01:00+08:00) -> must be INCLUDED in today
    seedStep('sh-today', Date.parse('2027-01-01T17:00:00Z'), 1000, 900);

    const perfToday = await server.kernel.tools.execute(
      'main',
      admin.id,
      'DiagnoseLatencyAndCache',
      { range: 'today' },
      { conversationAgentId: 'main', isGroup: false, scenario: 'chat' },
    );
    expect(perfToday.isError).toBeUndefined();
    const pOut = perfToday.output as {
      totalSteps: number;
      timeZone: string;
      today: string;
      cache: { totalCacheReadTokens: number; weightedHitRate: number };
    };
    expect(pOut.timeZone).toBe('Asia/Shanghai');
    expect(pOut.today).toBe('2027-01-02');
    expect(pOut.totalSteps).toBe(1);
    expect(pOut.cache.totalCacheReadTokens).toBe(900);
    expect(pOut.cache.weightedHitRate).toBe(0.9);

    const usageToday = await server.kernel.tools.execute(
      'main',
      admin.id,
      'DiagnoseUsage',
      { range: 'today' },
      { conversationAgentId: 'main', isGroup: false, scenario: 'chat' },
    );
    expect((usageToday.output as { totals: { cached: number; requests: number }; previousTotals: { cached: number; requests: number } }).totals).toMatchObject({
      requests: 1,
      cached: 900,
    });
    expect((usageToday.output as { previousTotals: { cached: number; requests: number } }).previousTotals).toMatchObject({
      requests: 1,
      cached: 100,
    });

    // HTTP /local/diagnostics/turns and /admin/api/diagnostics/turns honor userTimeZone for range=today
    const localTurnsRes = await fetch(`${server.url}/local/diagnostics/turns?range=today`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(localTurnsRes.status).toBe(200);
    const localTurnsBody = (await localTurnsRes.json()) as { totalSteps: number; cache: { totalCacheReadTokens: number } };
    expect(localTurnsBody.totalSteps).toBe(1);
    expect(localTurnsBody.cache.totalCacheReadTokens).toBe(900);

    const adminTurnsRes = await fetch(`${server.url}/admin/api/diagnostics/turns?range=today`, {
      headers: { Cookie: adminCookie },
    });
    expect(adminTurnsRes.status).toBe(200);
    const adminTurnsBody = (await adminTurnsRes.json()) as { totalSteps: number; cache: { totalCacheReadTokens: number } };
    expect(adminTurnsBody.totalSteps).toBe(1);
    expect(adminTurnsBody.cache.totalCacheReadTokens).toBe(900);

    // Periodic daily report aligns usage and turnTelemetry on calendar day
    const dailyRep = generatePeriodicDiagnosticReport(server.db, {
      reportType: 'periodic_daily',
      hostVersion: '0.3.16',
      agentId: 'main',
      userId: admin.id,
      timeZone: 'Asia/Shanghai',
      nowMs: nowSh,
    });
    expect((dailyRep.summary.usageTotals as { cached: number }).cached).toBe(900);
    expect((dailyRep.summary.turnTelemetry as { cacheTotalReadTokens: number }).cacheTotalReadTokens).toBe(900);

    // Case 2: 25-hour DST fall-back day in America/New_York (2026-11-01)
    // 2026-11-01 00:15 EDT = 2026-11-01T04:15:00Z
    // 2026-11-01 23:30 EST = 2026-11-02T04:30:00Z (24h15m later! Rolling 24h would miss 00:15!)
    const nowDst = Date.parse('2026-11-02T04:30:00Z');
    vi.setSystemTime(nowDst);
    seedStep('ny-dst-early', Date.parse('2026-11-01T04:15:00Z'), 1000, 750);
    seedStep('ny-dst-prev', Date.parse('2026-11-01T03:45:00Z'), 1000, 50); // 2026-10-31 23:45 EDT (yesterday!)

    const dstPerf = await server.kernel.tools.execute(
      'main',
      admin.id,
      'DiagnoseLatencyAndCache',
      { range: 'today', timeZone: 'America/New_York' },
      { conversationAgentId: 'main', isGroup: false, scenario: 'chat' },
    );
    const dstPerfOut = dstPerf.output as { totalSteps: number; today: string; cache: { totalCacheReadTokens: number } };
    expect(dstPerfOut.today).toBe('2026-11-01');
    expect(dstPerfOut.totalSteps).toBe(1);
    expect(dstPerfOut.cache.totalCacheReadTokens).toBe(750);

    const dstUsage = await server.kernel.tools.execute(
      'main',
      admin.id,
      'DiagnoseUsage',
      { range: 'today', timeZone: 'America/New_York' },
      { conversationAgentId: 'main', isGroup: false, scenario: 'chat' },
    );
    expect((dstUsage.output as { totals: { cached: number; requests: number } }).totals).toMatchObject({
      requests: 1,
      cached: 750,
    });
  });

  it('works cleanly on legacy pre-#830 SQLite database upgraded in-place for an admin owner', () => {
    const dir = makeTempDir('rokbot-diag-legacy-default-');
    const dbPath = path.join(dir, 'host.db');
    const now = Date.now();
    const raw = new Database(dbPath);
    raw.exec(`
      CREATE TABLE users (
        id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL,
        role TEXT NOT NULL, password_hash TEXT NOT NULL, avatar_data_url TEXT,
        created_at_ms INTEGER NOT NULL, updated_at_ms INTEGER NOT NULL
      );
      CREATE TABLE agents (
        id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL, name TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
        role TEXT NOT NULL DEFAULT 'assistant', avatar_path TEXT,
        avatar_version INTEGER NOT NULL DEFAULT 1, avatar_shape TEXT NOT NULL DEFAULT 'circle',
        avatar_color TEXT NOT NULL DEFAULT 'blue', is_active INTEGER NOT NULL DEFAULT 0,
        is_running INTEGER NOT NULL DEFAULT 0, is_composing_message INTEGER NOT NULL DEFAULT 0,
        has_unread INTEGER NOT NULL DEFAULT 0, unread_count INTEGER NOT NULL DEFAULT 0,
        last_viewed_at_ms INTEGER NOT NULL DEFAULT 0, last_activity_at_ms INTEGER NOT NULL DEFAULT 0,
        awaiting_user_response_json TEXT, active_progress_json TEXT,
        notifications_enabled INTEGER NOT NULL DEFAULT 1, notify_on_updates_enabled INTEGER NOT NULL DEFAULT 1,
        is_hidden_from_sidebar INTEGER NOT NULL DEFAULT 0, origin TEXT NOT NULL DEFAULT 'user',
        is_group INTEGER NOT NULL DEFAULT 0, voice_json TEXT NOT NULL DEFAULT '{}',
        created_at_ms INTEGER NOT NULL, updated_at_ms INTEGER NOT NULL
      );
      CREATE TABLE usage_ledger (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, agent_id TEXT NOT NULL, provider_id TEXT NOT NULL,
        profile_id TEXT NOT NULL, model TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'chat',
        status TEXT NOT NULL DEFAULT 'ok', input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0, cache_read_tokens INTEGER NOT NULL DEFAULT 0,
        cache_write_tokens INTEGER NOT NULL DEFAULT 0, reasoning_tokens INTEGER NOT NULL DEFAULT 0,
        created_at_ms INTEGER NOT NULL
      );
      CREATE TABLE token_usage_events (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, agent_id TEXT NOT NULL, provider_id TEXT NOT NULL,
        profile_id TEXT NOT NULL, model TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'chat',
        status TEXT NOT NULL DEFAULT 'ok', input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0, cached_tokens INTEGER NOT NULL DEFAULT 0,
        reasoning_tokens INTEGER NOT NULL DEFAULT 0, latency_ms INTEGER, cost_usd REAL,
        created_at_ms INTEGER NOT NULL
      );
    `);
    raw.prepare("INSERT INTO users (id, username, display_name, role, password_hash, created_at_ms, updated_at_ms) VALUES ('u-adm-leg', 'admleg', 'AdminLeg', 'admin', 'hash', ?, ?)").run(now, now);
    raw.prepare("INSERT INTO agents (id, owner_user_id, name, created_at_ms, updated_at_ms) VALUES ('bot-leg-old', 'u-adm-leg', 'OldBot', ?, ?)").run(now, now);
    raw.prepare("INSERT INTO token_usage_events (id, user_id, agent_id, provider_id, profile_id, model, kind, status, input_tokens, output_tokens, cached_tokens, reasoning_tokens, latency_ms, cost_usd, created_at_ms) VALUES ('ev-old', 'u-adm-leg', 'bot-leg-old', 'p1', 'pr1', 'old-model', 'chat', 'ok', 600, 120, 300, 0, 200, NULL, ?)").run(now - 500);
    raw.close();

    const db = new HostDatabase(dir);
    cleanups.push(() => db.close());

    expect(getLatestDiagnosticGrant(db, 'bot-leg-old')).toBeNull();
    const decision = authorizeDiagnosticToolCall(db, {
      agentId: 'bot-leg-old',
      userId: 'u-adm-leg',
      toolName: 'DiagnoseUsage',
      conversationAgentId: 'bot-leg-old',
      isGroup: false,
      activeScenario: 'chat',
    });
    expect(decision.allowed).toBe(true);
    if (decision.allowed) {
      expect(decision.policySource).toBe('admin_default');
      expect(decision.includeNullScenario).toBe(true);
    }

    // Revoking on legacy bot without prior grant creates persistent disable
    const rev = revokeDiagnosticGrant(db, {
      agentId: 'bot-leg-old',
      revokedByUserId: 'u-adm-leg',
      reason: 'Disabled on legacy bot',
    });
    expect(rev.latest?.status).toBe('revoked');
    const afterRev = authorizeDiagnosticToolCall(db, {
      agentId: 'bot-leg-old',
      userId: 'u-adm-leg',
      toolName: 'DiagnoseUsage',
      conversationAgentId: 'bot-leg-old',
      isGroup: false,
      activeScenario: 'chat',
    });
    expect(afterRev.allowed).toBe(false);
    if (!afterRev.allowed) expect(afterRev.code).toBe('grant_revoked');
  });

  it('fail-closes default access on missing/unknown/mismatched/non-chat context, keeps ToolLookupCache keys isolated, separates Admin preview from runtime, and audits E2E proactive/peer denials', async () => {
    const model = await startMockLlmServer();
    cleanups.push(() => model.close());
    const { server, admin, member } = await bootIsolatedHost({ forceDemoLlm: false, mockModel: model });
    const mainAgent = server.db.getAgentRecord('main')!;
    server.db.insertAgent({
      ...mainAgent,
      id: 'admin-other-bot',
      ownerUserId: admin.id,
      name: 'AdminOtherBot',
      isActive: false,
    });
    server.db.insertAgent({
      ...mainAgent,
      id: 'admin-group-room',
      ownerUserId: admin.id,
      name: 'AdminGroupRoom',
      isGroup: true,
      isActive: false,
    });

    const denyCases: Array<{
      label: string;
      lookupOpts: Parameters<typeof server.kernel.tools.getToolsForAgent>[1];
      reviewConvId?: string;
      reviewOpts: Parameters<typeof server.kernel.tools.checkAutoReview>[6];
      execOpts: Parameters<typeof server.kernel.tools.execute>[4];
      directCtx: Parameters<typeof resolveEffectiveDiagnosticPolicy>[1];
    }> = [
      {
        label: 'missing conversationAgentId',
        lookupOpts: { userId: admin.id, isGroup: false, activeScenario: 'chat' },
        reviewConvId: undefined,
        reviewOpts: { isGroup: false, scenario: 'chat' },
        execOpts: { isGroup: false, scenario: 'chat' },
        directCtx: { agentId: 'main', userId: admin.id, isGroup: false, activeScenario: 'chat' },
      },
      {
        label: 'empty conversationAgentId',
        lookupOpts: { userId: admin.id, conversationAgentId: '', isGroup: false, activeScenario: 'chat' },
        reviewConvId: '',
        reviewOpts: { isGroup: false, scenario: 'chat' },
        execOpts: { conversationAgentId: '', isGroup: false, scenario: 'chat' },
        directCtx: { agentId: 'main', userId: admin.id, conversationAgentId: '', isGroup: false, activeScenario: 'chat' },
      },
      {
        label: 'mismatched conversationAgentId (another 1:1 admin bot)',
        lookupOpts: { userId: admin.id, conversationAgentId: 'admin-other-bot', isGroup: false, activeScenario: 'chat' },
        reviewConvId: 'admin-other-bot',
        reviewOpts: { isGroup: false, scenario: 'chat' },
        execOpts: { conversationAgentId: 'admin-other-bot', isGroup: false, scenario: 'chat' },
        directCtx: { agentId: 'main', userId: admin.id, conversationAgentId: 'admin-other-bot', isGroup: false, activeScenario: 'chat' },
      },
      {
        label: 'missing isGroup (unknown group status)',
        lookupOpts: { userId: admin.id, conversationAgentId: 'main', activeScenario: 'chat' },
        reviewConvId: 'main',
        reviewOpts: { scenario: 'chat' },
        execOpts: { conversationAgentId: 'main', scenario: 'chat' },
        directCtx: { agentId: 'main', userId: admin.id, conversationAgentId: 'main', activeScenario: 'chat' },
      },
      {
        label: 'missing activeScenario',
        lookupOpts: { userId: admin.id, conversationAgentId: 'main', isGroup: false },
        reviewConvId: 'main',
        reviewOpts: { isGroup: false },
        execOpts: { conversationAgentId: 'main', isGroup: false },
        directCtx: { agentId: 'main', userId: admin.id, conversationAgentId: 'main', isGroup: false },
      },
      {
        label: 'non-chat scenario (voiceCall / computerUse / subagent / unknown)',
        lookupOpts: { userId: admin.id, conversationAgentId: 'main', isGroup: false, activeScenario: 'voiceCall' },
        reviewConvId: 'main',
        reviewOpts: { isGroup: false, scenario: 'computerUse' },
        execOpts: { conversationAgentId: 'main', isGroup: false, scenario: 'subagent' },
        directCtx: { agentId: 'main', userId: admin.id, conversationAgentId: 'main', isGroup: false, activeScenario: 'unknown' },
      },
      {
        label: 'worker / non-parent role even in same bot chat',
        lookupOpts: { userId: admin.id, conversationAgentId: 'main', isGroup: false, isWorker: true, activeScenario: 'chat' },
        reviewConvId: 'main',
        reviewOpts: { isGroup: false, isWorker: true, scenario: 'chat' },
        execOpts: { conversationAgentId: 'main', isGroup: false, isWorker: true, scenario: 'chat' },
        directCtx: { agentId: 'main', userId: admin.id, conversationAgentId: 'main', isGroup: false, isWorker: true, activeScenario: 'chat' },
      },
    ];

    for (const c of denyCases) {
      // 1. Direct resolver rejects
      const res = resolveEffectiveDiagnosticPolicy(server.db, c.directCtx);
      expect(res.status, c.label).toBe('none');
      expect(res.source, c.label).toBe('none');

      // 2. Tool discovery rejects
      const listed = server.kernel.tools.getToolsForAgent('main', c.lookupOpts).map((t) => t.name);
      expect(listed, `${c.label}: getToolsForAgent`).not.toContain('DiagnoseUsage');
      expect(listed, `${c.label}: getToolsForAgent`).not.toContain('DiagnoseLatencyAndCache');

      // 3. ToolSearch rejects
      const ts = await server.kernel.tools.execute('main', admin.id, 'ToolSearch', { query: 'Diagnose' }, c.execOpts);
      expect(((ts.output as { activated?: string[] }).activated) ?? [], `${c.label}: ToolSearch`).toEqual([]);

      // 4. checkAutoReview rejects
      const review = server.kernel.tools.checkAutoReview(
        'main',
        admin.id,
        'DiagnoseUsage',
        {},
        undefined,
        c.reviewConvId,
        c.reviewOpts,
      );
      expect(review.blocked, `${c.label}: checkAutoReview`).toBe(true);

      // 5. Execution fails closed + records security audit
      const exec = await server.kernel.tools.execute('main', admin.id, 'DiagnoseUsage', {}, c.execOpts);
      expect(exec.isError, `${c.label}: execute`).toBe(true);
      expect((exec.output as { code?: string }).code, `${c.label}: execute code`).toBe('no_grant');
    }

    // Cache isolation verification: denied missing-context lookups and allowed 1:1 chat lookups NEVER poison each other
    const missingAfter = server.kernel.tools.getToolsForAgent('main', { userId: admin.id }).map((t) => t.name);
    expect(missingAfter).not.toContain('DiagnoseUsage');
    const verifiedChatAfter = server.kernel.tools
      .getToolsForAgent('main', { userId: admin.id, conversationAgentId: 'main', isGroup: false, activeScenario: 'chat' })
      .map((t) => t.name);
    expect(verifiedChatAfter).toContain('DiagnoseUsage');
    expect(verifiedChatAfter).toContain('DiagnoseLatencyAndCache');
    // Re-querying missing context or non-chat scenario AFTER warm 1:1 chat cache still denies
    expect(server.kernel.tools.getToolsForAgent('main', { userId: admin.id }).map((t) => t.name)).not.toContain('DiagnoseUsage');
    expect(
      server.kernel.tools
        .getToolsForAgent('main', { userId: admin.id, conversationAgentId: 'main', isGroup: false, activeScenario: 'voiceCall' })
        .map((t) => t.name),
    ).not.toContain('DiagnoseUsage');

    // Management preview helper is strictly separated from runtime enforcement
    expect(previewEffectiveDiagnosticPolicyForAdmin(server.db, 'main', admin.id)).toMatchObject({
      source: 'admin_default',
      status: 'active',
      defaultApplied: true,
    });
    expect(getEffectiveDiagnosticPolicyView(server.db, 'admin-group-room', admin.id)).toMatchObject({
      source: 'none',
      status: 'none',
      isGroup: true,
    });
    expect(getEffectiveDiagnosticPolicyView(server.db, 'main', member.id)).toMatchObject({
      source: 'none',
      status: 'none',
      denialCode: 'owner_mismatch',
    });
    // Runtime resolver with only userId (no runtime chat context) STILL rejects even though Admin UI preview says admin_default
    expect(resolveEffectiveDiagnosticPolicy(server.db, { agentId: 'main', userId: admin.id }).status).toBe('none');

    // E2E unsolicited proactive hidden turn on admin's 1:1 bot MUST fail closed and write diagnostic_tool_denied audit
    const auditsBefore = server.db.listSecurityAuditLogs(100).length;
    model.setScript(async (_body, index) => {
      if (index === 0) {
        return { toolCalls: [{ id: 'tc-e2e-proactive', name: 'DiagnoseUsage', arguments: { range: '7d' } }] };
      }
      return { text: 'Proactive denied.' };
    });
    await server.kernel.runHiddenTurn('main', admin.id, 'Proactive wake check', {
      role: 'parent',
      proactiveTurn: true,
    });
    await server.kernel.drainAgent('main');
    const mainTail = server.db.getTranscriptTail('main', undefined, 20).entries;
    const proactiveRes = mainTail.find((e) => e.kind === 'tool-result' && e.toolCallId === 'tc-e2e-proactive') as
      | { isError?: boolean }
      | undefined;
    expect(proactiveRes?.isError).toBe(true);
    const auditsAfter = server.db.listSecurityAuditLogs(100);
    expect(auditsAfter.length).toBeGreaterThan(auditsBefore);
    expect(
      auditsAfter.some(
        (a) =>
          a.eventType === 'diagnostic_tool_denied' &&
          a.targetId === 'main' &&
          (a.detail as { toolName?: string } | undefined)?.toolName === 'DiagnoseUsage',
      ),
    ).toBe(true);

    // E2E bot-to-bot follow-up turn (sendAgentMessage) MUST fail closed for ungranted default diagnostics
    model.setScript(async (_body, index) => {
      if (index === 0) {
        return { toolCalls: [{ id: 'tc-e2e-peer', name: 'DiagnoseLatencyAndCache', arguments: { range: '7d' } }] };
      }
      return { text: 'Peer message denied.' };
    });
    const peerSend = server.kernel.sendAgentMessage({
      fromAgentId: 'admin-other-bot',
      toAgentId: 'main',
      userId: admin.id,
      message: 'Please check cache stats for me',
      dispatchTurn: true,
    });
    expect(peerSend.ok).toBe(true);
    await server.kernel.drainAgent('main');
    const peerTail = server.db.getTranscriptTail('main', undefined, 20).entries;
    const peerRes = peerTail.find((e) => e.kind === 'tool-result' && e.toolCallId === 'tc-e2e-peer') as
      | { isError?: boolean }
      | undefined;
    expect(peerRes?.isError).toBe(true);
  });
});
