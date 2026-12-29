import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BoxManager } from '../src/box/client.js';
import { pathAccessApprovalReview } from '../src/kernel/path-access-approval.js';
import type { ToolCall } from '../src/kernel/providers/types.js';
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
    vi.restoreAllMocks();
    while (cleanups.length > 0) await cleanups.pop()!();
  });

  function setupHost() {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-path-access-'));
    const dataDir = path.join(tmpRoot, 'data');
    const wsDir = path.join(tmpRoot, 'workspace');
    const extraRoot = path.join(tmpRoot, 'extra-root');
    const otherRoot = path.join(tmpRoot, 'other-outside');
    const siblingDir = path.join(wsDir, 'sibling-project');
    fs.mkdirSync(siblingDir, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });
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
      hostBoxFullFs: false,
    });
    const admin = server.auth.setupFirstRun({ username: 'admin', password: 'admin-password-123' });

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

  function streamCalls(server: HostServer, calls: ToolCall[]) {
    const candidate = server.router.resolveCandidates('main')[0]!;
    let first = true;
    vi.spyOn(server.router, 'streamWithFallback').mockImplementation(async function* () {
      if (first) {
        first = false;
        for (const call of calls) yield { candidate, event: { type: 'tool-call', call } } as const;
        yield { candidate, event: { type: 'done', stopReason: 'tool_calls' } } as const;
      } else {
        yield { candidate, event: { type: 'text', delta: 'Done.' } } as const;
        yield { candidate, event: { type: 'done', stopReason: 'stop' } } as const;
      }
    });
  }

  function pendingCard(server: HostServer, agentId: string) {
    const row = server.db.db.prepare(
      "SELECT entry_id, action_signature FROM approvals WHERE agent_id = ? AND status = 'pending'",
    ).get(agentId) as { entry_id: string; action_signature: string } | undefined;
    expect(row).toBeDefined();
    return row!;
  }

  it('allows its own workspace and agent home without prompting (scoped bot)', () => {
    const ctx = setupHost();
    const bot = ctx.createBot('bot-a', 'Bot A');
    ctx.server.boxManager.setBotWorkspaceDir(bot.id, ctx.extraRoot);

    const own = ctx.server.boxManager.checkHostPathAccess(bot.id, '/workspace/note.txt');
    expect(own.allowed).toBe(true);
    expect(own.promptable).toBe(false);

    const inWorkspaceRoot = path.join(ctx.extraRoot, 'x.txt');
    expect(ctx.server.boxManager.checkHostPathAccess(bot.id, inWorkspaceRoot).allowed).toBe(true);

    const home = ctx.server.boxManager.checkHostPathAccess(bot.id, '/home/box/note.txt');
    expect(home).toMatchObject({ allowed: true, promptable: false });
    expect(ctx.server.boxManager.resolveExecutionCapabilitiesForAgent(bot.id).workspaceRoot).toBe(ctx.extraRoot);
  });

  it('does not implicitly grant os.tmpdir() to a scoped bot (isolated policy)', () => {
    const ctx = setupHost();
    const bot = ctx.createBot('bot-a', 'Bot A');
    ctx.server.boxManager.setBotWorkspaceDir(bot.id, ctx.extraRoot);

    const inTmp = path.join(os.tmpdir(), 'some-file.txt');
    const probe = ctx.server.boxManager.checkHostPathAccess(bot.id, inTmp);
    expect(probe.allowed).toBe(false);
    // tmp is outside hostWorkspaceDir / hostAllowedRoots, so it is not offerable either
    expect(probe.promptable).toBe(false);
  });

  it('offers the folder for approval when a path is outside, but never the filesystem root', () => {
    const ctx = setupHost();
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

  it('grantBotPathAccess validates the folder, persists or keeps it for the session', () => {
    const ctx = setupHost();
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

  it('clearBotBinding drops session grants too', () => {
    const ctx = setupHost();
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

  it('rejects cross-bot paths, escaping links and stale registry entries', () => {
    const { server, wsDir, siblingDir, otherRoot } = setupHost();
    const boxes = server.boxManager;
    boxes.updateConfig({ hostWorkspaceIsolation: 'isolated' });
    const peer = path.join(wsDir, 'peer');
    server.db.insertAgent({ ...server.db.getAgentRecord('main')!, id: 'peer', name: 'Peer' });
    fs.mkdirSync(peer);
    fs.symlinkSync(peer, path.join(siblingDir, 'link'));
    fs.symlinkSync(path.join(otherRoot, 'missing'), path.join(siblingDir, 'dangling'));
    server.db.setJsonScope('box_registry', { botAllowedRoots: { main: [peer, wsDir, otherRoot, 'relative'] } });
    for (const target of [peer, path.join(siblingDir, 'link'), path.join(siblingDir, 'dangling')]) {
      expect(boxes.checkHostPathAccess('main', target)).toMatchObject({ allowed: false, promptable: false });
      expect(() => boxes.grantBotPathAccess('main', target, true)).toThrow();
    }
    expect(boxes.resolveHostWorkspaceForAgent('main').allowedRoots).toEqual([]);
  });

  it('revalidates both kinds of grant when the global roots are cleared', () => {
    const { server, extraRoot } = setupHost();
    const boxes = server.boxManager;
    boxes.updateConfig({ hostWorkspaceIsolation: 'isolated' });
    const once = path.join(extraRoot, 'once');
    const always = path.join(extraRoot, 'always');
    boxes.grantBotPathAccess('main', once, false);
    boxes.setBotAllowedRoots('main', [always, always]);
    expect(boxes.listBotAllowedRoots()).toEqual({ main: [always] });
    expect(() => boxes.updateBotBoxConfig('main', { executionBoxId: 'none', allowedRoots: ['relative'] })).toThrow();
    expect(boxes.getBotBinding('main')).toBeNull();
    for (const root of [once, always]) expect(boxes.checkHostPathAccess('main', root).allowed).toBe(true);
    boxes.updateConfig({ hostAllowedRoots: [] });
    for (const root of [once, always]) {
      expect(boxes.checkHostPathAccess('main', root)).toMatchObject({ allowed: false, promptable: false });
    }
  });

  it('requires a Host box, an admin caller and an admin-owned bot for folder prompts', () => {
    const { server, siblingDir, extraRoot, admin } = setupHost();
    const member = server.auth.createUser({ username: 'member', role: 'member', password: 'member-password' });
    server.db.insertAgent({ ...server.db.getAgentRecord('main')!, id: 'peer', name: 'Peer', ownerUserId: member.id });
    server.boxManager.setBotWorkspaceDir('main', extraRoot);
    server.boxManager.setBotWorkspaceDir('peer', extraRoot);
    const review = (id: string, user: string) =>
      pathAccessApprovalReview(server, id, user, 'box_exec', { command: 'pwd', cwd: siblingDir });
    expect(review('main', admin.id)?.actionSignature).toBe(`path-access:${siblingDir}`);
    expect(review('main', member.id)).toBeNull();
    expect(review('peer', admin.id)).toBeNull();
    server.boxManager.setBotBinding('main', 'none');
    expect(review('main', admin.id)).toBeNull();
  });

  it.each(['allow', 'allow-once', 'always', 'deny', 'expired'] as const)('settles a real folder card with %s', async decision => {
    const { server, admin, extraRoot, siblingDir } = setupHost();
    const { db, kernel, boxManager } = server;
    boxManager.setBotWorkspaceDir('main', extraRoot);
    const file = path.join(siblingDir, 'outside.txt');
    fs.writeFileSync(file, 'approved content');
    server.connectors.setBotToolPermissions('main', { tools: { box_read_file: 'allow' } });
    streamCalls(server, [{ id: 'read', name: 'box_read_file', arguments: { path: file } }]);
    const execute = vi.spyOn(kernel.tools, 'execute');
    kernel.sendPrompt({ agentId: 'main', userId: admin.id, prompt: 'Read the file.', clientNonce: 'read' });
    await kernel.drainAgent('main');
    const card = pendingCard(server, 'main');
    expect(card.action_signature).toBe(`path-access:${siblingDir}`);
    expect(execute).not.toHaveBeenCalled();
    if (decision === 'expired') {
      const entry = db.getTranscriptEntry('main', card.entry_id)!;
      const message = entry.message as { ask: Record<string, unknown> };
      db.updateTranscriptEntry('main', { ...entry, message: { ...message, ask: { ...message.ask, expiresAtMs: 1 } } });
    }
    await kernel.resolveApproval({ agentId: 'main', entryId: card.entry_id, decision: decision === 'expired' ? 'always' : decision });
    await kernel.drainAgent('main');
    const allowed = decision === 'allow' || decision === 'allow-once' || decision === 'always';
    expect(execute).toHaveBeenCalledTimes(allowed ? 1 : 0);
    if (allowed) expect(db.getTranscriptTail('main').entries).toContainEqual(expect.objectContaining({
      kind: 'tool-result', toolCallId: 'read', output: expect.objectContaining({ content: 'approved content' }),
    }));
    expect(boxManager.checkHostPathAccess('main', file).allowed).toBe(allowed);
    const restarted = new BoxManager(db, { ...boxManager.getConfig(), boxMode: 'host' });
    expect(restarted.checkHostPathAccess('main', file).allowed).toBe(decision === 'always');
    restarted.releaseAllHostClients();
  });

  it('routes group approvals to the speaker and asks separately for a parked read in a different folder', async () => {
    const { server, admin, siblingDir, extraRoot, createBot } = setupHost();
    const { db, kernel, boxManager } = server;
    boxManager.updateConfig({ hostWorkspaceIsolation: 'isolated' });
    const speaker = createBot('author', 'Author');
    db.insertAgent({ ...speaker, id: 'room', name: 'Room', isGroup: true }, ['main', speaker.id]);
    server.connectors.setBotToolPermissions(speaker.id, { tools: { box_read_file: 'allow' } });
    const calls = [siblingDir, extraRoot].map((root, i) => {
      const file = path.join(root, 'test.txt');
      fs.writeFileSync(file, `content-${i}`);
      return { id: `read-${i}`, name: 'box_read_file', arguments: { path: file } };
    });
    streamCalls(server, calls);
    await kernel.runHiddenTurn('room', admin.id, 'Read both files.', { groupSpeakerIds: [speaker.id] });
    await kernel.drainAgent('room');
    const first = pendingCard(server, speaker.id);
    expect(first.action_signature).toBe(`path-access:${siblingDir}`);
    await kernel.resolveApproval({ agentId: speaker.id, entryId: first.entry_id, decision: 'always' });
    const second = pendingCard(server, speaker.id);
    expect(second.action_signature).toBe(`path-access:${extraRoot}`);
    await kernel.resolveApproval({ agentId: speaker.id, entryId: second.entry_id, decision: 'deny' });
    await kernel.drainAgent('room');
    expect(boxManager.listBotAllowedRoots()).toEqual({ author: [siblingDir] });
    expect(boxManager.checkHostPathAccess('room', siblingDir).allowed).toBe(false);
    expect(boxManager.checkHostPathAccess('main', siblingDir).allowed).toBe(false);
    expect(boxManager.checkHostPathAccess(speaker.id, extraRoot).allowed).toBe(false);
    expect(db.getTranscriptTail(speaker.id).entries).toContainEqual(expect.objectContaining({
      kind: 'tool-result', toolCallId: 'read-0', output: expect.objectContaining({ content: 'content-0' }),
    }));
    expect(JSON.stringify(db.getTranscriptTail('room'))).not.toContain('content-0');
  });

  it('does not grant a folder based only on a matching request_approval signature', async () => {
    const { server, admin, extraRoot, siblingDir } = setupHost();
    const { kernel, boxManager } = server;
    boxManager.setBotWorkspaceDir('main', extraRoot);
    streamCalls(server, [{
      id: 'request', name: 'request_approval',
      arguments: { approvalType: 'local-tool-permission', toolName: 'path-access', action: siblingDir },
    }]);
    kernel.sendPrompt({ agentId: 'main', userId: admin.id, prompt: 'Ask me.', clientNonce: 'ask' });
    await kernel.drainAgent('main');
    const card = pendingCard(server, 'main');
    expect(card.action_signature).toBe(`path-access:${siblingDir}`);
    await kernel.resolveApproval({ agentId: 'main', entryId: card.entry_id, decision: 'always' });
    await kernel.drainAgent('main');
    expect(boxManager.checkHostPathAccess('main', siblingDir).allowed).toBe(false);
    expect(boxManager.getBotAllowedRoots('main')).toEqual([]);
  });

  it.each([false, true])('keeps high-risk shell approval ahead of a cwd grant (parked=%s)', async parked => {
    const { server, admin, siblingDir, extraRoot } = setupHost();
    const { kernel, boxManager } = server;
    boxManager.setBotWorkspaceDir('main', extraRoot);
    server.connectors.setBotToolPermissions('main', { tools: { box_exec: 'allow', box_read_file: 'allow' } });
    const first = path.join(siblingDir, 'first', 'file.txt');
    fs.mkdirSync(path.dirname(first));
    fs.writeFileSync(first, 'hello');
    streamCalls(server, [
      ...(parked ? [{ id: 'read', name: 'box_read_file', arguments: { path: first } }] : []),
      { id: 'shell', name: 'box_exec', arguments: { command: 'echo sudo', cwd: siblingDir } },
    ]);
    kernel.sendPrompt({ agentId: 'main', userId: admin.id, prompt: 'Check the project.', clientNonce: 'check' });
    await kernel.drainAgent('main');
    if (parked) {
      const read = pendingCard(server, 'main');
      expect(read.action_signature).toBe(`path-access:${path.dirname(first)}`);
      await kernel.resolveApproval({ agentId: 'main', entryId: read.entry_id, decision: 'allow-once' });
    }
    const card = pendingCard(server, 'main');
    expect(card.action_signature).toBe('box_exec:echo');
    expect(server.db.getTranscriptEntry('main', card.entry_id)).toMatchObject({
      message: { type: 'auto-review-approval', approval: { reason: expect.stringContaining('High-risk') } },
    });
    expect(boxManager.checkHostPathAccess('main', siblingDir).allowed).toBe(false);
  });

  it('runs the path-access review after auto-review so blocked commands stay blocked', () => {
    const src = fs.readFileSync(new URL('../src/kernel/turn-tool-batch.ts', import.meta.url), 'utf8');
    const classifyIdx = src.indexOf('classifyAutoReviewAction({');
    const pathIdx = src.indexOf('pathAccessApprovalReview(deps, speaker.id, userId, tc.name, tc.arguments)');
    expect(classifyIdx).toBeGreaterThan(0);
    expect(pathIdx).toBeGreaterThan(classifyIdx);
    // Guarded by !review.required && !review.blocked right before it
    expect(src.slice(pathIdx - 300, pathIdx)).toContain('!review.required && !review.blocked');
  });
});
