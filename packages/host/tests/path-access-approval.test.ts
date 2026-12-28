import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createHostServer, type HostServer } from '../src/server/app.js';

/**
 * Path-access approval (Claude-Code-style): when a host-mode bot's file tool
 * targets a folder outside its allowed roots, the bot gets an approval card
 * instead of a hard 403. These tests pin the grant validation, the probe
 * semantics (what is allowed / promptable / never promptable) and cleanup.
 */
describe('Host mode path access approval', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) await cleanups.pop()!();
  });

  async function setupHost() {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-path-access-'));
    const dataDir = path.join(tmpRoot, 'data');
    const wsDir = path.join(tmpRoot, 'workspace');
    const extraRoot = path.join(tmpRoot, 'extra-root');
    const otherRoot = path.join(tmpRoot, 'other-outside');
    const siblingDir = path.join(wsDir, 'sibling-project');
    fs.mkdirSync(siblingDir, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(wsDir, { recursive: true });
    fs.mkdirSync(extraRoot, { recursive: true });
    fs.mkdirSync(otherRoot, { recursive: true });

    const server: HostServer = createHostServer({
      dataDir,
      port: 0,
      forceDemoLlm: true,
      boxMode: 'host',
      hostBoxWorkspaceDir: wsDir,
      hostBoxAllowedRoots: [extraRoot],
      hostBoxGuiEnabled: false,
    });
    const admin = server.auth.setupFirstRun({ username: 'admin', password: 'admin-password-123' });
    await server.start(false);

    const createBot = (id: string, name: string) => {
      const base = server.db.getAgentRecord('main')!;
      const now = Date.now();
      server.db.insertAgent({
        ...base,
        id,
        name,
        title: name,
        ownerUserId: admin.id,
        visibility: 'private',
        createdAtMs: now,
        updatedAtMs: now,
      });
      return server.db.getAgentRecord(id)!;
    };

    cleanups.push(async () => {
      await server.stop();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    });

    return { tmpRoot, dataDir, wsDir, siblingDir, extraRoot, otherRoot, server, admin, createBot };
  }

  it('allows its own workspace, agent home and tmp without prompting (scoped bot)', async () => {
    const ctx = await setupHost();
    const bot = ctx.createBot('bot-a', 'Bot A');
    ctx.server.boxManager.setBotWorkspaceDir(bot.id, ctx.extraRoot);

    const own = ctx.server.boxManager.checkHostPathAccess(bot.id, '/workspace/note.txt');
    expect(own.allowed).toBe(true);
    expect(own.promptable).toBe(false);

    const inTmp = path.join(os.tmpdir(), 'some-file.txt');
    expect(ctx.server.boxManager.checkHostPathAccess(bot.id, inTmp).allowed).toBe(true);

    const inWorkspaceRoot = path.join(ctx.extraRoot, 'x.txt');
    expect(ctx.server.boxManager.checkHostPathAccess(bot.id, inWorkspaceRoot).allowed).toBe(true);
  });

  it('offers the folder for approval when a path is outside, but never the filesystem root', async () => {
    const ctx = await setupHost();
    const bot = ctx.createBot('bot-a', 'Bot A');
    ctx.server.boxManager.setBotWorkspaceDir(bot.id, ctx.extraRoot);

    const outsideFile = path.join(ctx.siblingDir, 'other.txt');
    const probe = ctx.server.boxManager.checkHostPathAccess(bot.id, outsideFile);
    expect(probe.allowed).toBe(false);
    expect(probe.promptable).toBe(true);
    expect(probe.folder).toBe(path.resolve(ctx.siblingDir));

    // A non-existent top-level path must not collapse into a grant for '/'
    const topLevel = ctx.server.boxManager.checkHostPathAccess(bot.id, '/no-such-top-level-dir-xyz/file.txt');
    expect(topLevel.promptable).toBe(false);

    // Protected host files are never promptable
    const dbProbe = ctx.server.boxManager.checkHostPathAccess(bot.id, path.join(ctx.dataDir, 'host.db'));
    expect(dbProbe.promptable).toBe(false);
    expect(dbProbe.allowed).toBe(false);

    // Paths outside the grantable base roots (hostWorkspaceDir + hostAllowedRoots) are not promptable
    const unrelated = ctx.server.boxManager.checkHostPathAccess(bot.id, path.join(ctx.otherRoot, 'x.txt'));
    expect(unrelated.promptable).toBe(false);
  });

  it('grantBotPathAccess validates the folder, persists or keeps it for the session', async () => {
    const ctx = await setupHost();
    const bot = ctx.createBot('bot-a', 'Bot A');
    ctx.server.boxManager.setBotWorkspaceDir(bot.id, ctx.extraRoot);

    expect(() => ctx.server.boxManager.grantBotPathAccess(bot.id, '/', true)).toThrow();
    expect(() => ctx.server.boxManager.grantBotPathAccess(bot.id, ctx.dataDir, true)).toThrow();
    expect(() => ctx.server.boxManager.grantBotPathAccess(bot.id, path.join(ctx.otherRoot), true)).toThrow();

    // The shared root itself must never be granted (that would lift isolation).
    expect(() => ctx.server.boxManager.grantBotPathAccess(bot.id, ctx.wsDir, true)).toThrow();

    // allow once: session only
    ctx.server.boxManager.grantBotPathAccess(bot.id, ctx.siblingDir, false);
    expect(ctx.server.boxManager.getBotAllowedRoots(bot.id)).toEqual([]);
    expect(ctx.server.boxManager.checkHostPathAccess(bot.id, path.join(ctx.siblingDir, 'other.txt')).allowed).toBe(true);

    // allow always: persisted
    ctx.server.boxManager.grantBotPathAccess(bot.id, ctx.siblingDir, true);
    expect(ctx.server.boxManager.getBotAllowedRoots(bot.id)).toContain(path.resolve(ctx.siblingDir));
  });

  it('clearBotBinding drops session grants too', async () => {
    const ctx = await setupHost();
    const bot = ctx.createBot('bot-a', 'Bot A');
    ctx.server.boxManager.setBotWorkspaceDir(bot.id, ctx.extraRoot);
    ctx.server.boxManager.grantBotPathAccess(bot.id, ctx.siblingDir, false);
    expect(ctx.server.boxManager.checkHostPathAccess(bot.id, path.join(ctx.siblingDir, 'other.txt')).allowed).toBe(true);

    ctx.server.boxManager.clearBotBinding(bot.id);
    // Re-create the same scoped setup to verify the session grant is really gone.
    ctx.server.boxManager.setBotWorkspaceDir(bot.id, ctx.extraRoot);
    const after = ctx.server.boxManager.checkHostPathAccess(bot.id, path.join(ctx.siblingDir, 'other.txt'));
    expect(after.allowed).toBe(false);
    expect(after.promptable).toBe(true);
  });

  it('runs the path-access review after auto-review so blocked commands stay blocked', () => {
    const src = fs.readFileSync(new URL('../src/kernel/kernel.ts', import.meta.url), 'utf8');
    const csIdx = src.indexOf('let review = this.tools.checkAutoReview(');
    const classifyIdx = src.indexOf('classifyAutoReviewAction({', csIdx);
    const pathIdx = src.indexOf('this.pathAccessApprovalReview(speaker.id, userId, tc.name, tc.arguments)', csIdx);
    expect(csIdx).toBeGreaterThan(0);
    expect(classifyIdx).toBeGreaterThan(csIdx);
    expect(pathIdx).toBeGreaterThan(classifyIdx);
    // And it is guarded by !review.required && !review.blocked right before it
    expect(src.slice(pathIdx - 200, pathIdx)).toContain('!review.required && !review.blocked');
  });
});
