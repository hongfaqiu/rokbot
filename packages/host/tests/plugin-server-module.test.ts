import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHostServer, type HostServer } from '../src/server/app.js';
import { getPluginEngine, clearPluginServerModuleCache } from '../src/plugins/engine.js';

const REPO_ROOT = path.resolve(__dirname, '../../..');
const NOTES_PLUGIN_DIR = path.join(REPO_ROOT, 'plugins', 'agent-notes');

function copyDir(src: string, dest: string): void {
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      mkdirSync(d, { recursive: true });
      copyDir(s, d);
    } else {
      copyFileSync(s, d);
    }
  }
}

describe('Plugin server modules (manifest.entry)', () => {
  let tmpDir: string;
  let dataDir: string;
  let server: HostServer;
  let adminUserId: string;

  beforeEach(async () => {
    clearPluginServerModuleCache();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-plugin-module-'));
    dataDir = path.join(tmpDir, 'data');
    server = createHostServer({ dataDir, port: 0, forceDemoLlm: true });
    adminUserId = server.auth.setupFirstRun({ username: 'admin', password: 'password123' }).id;
    await server.start(false);
  });

  afterEach(async () => {
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function installAgentNotesFromFolder(): void {
    const dir = path.join(dataDir, 'plugins', 'agent-notes');
    mkdirSync(dir, { recursive: true });
    copyDir(NOTES_PLUGIN_DIR, dir);
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'rokbot-plugin.json'), 'utf8'));
    getPluginEngine(server.db, { bus: server.bus }).createCustomPlugin({ manifest });
  }

  it('loads the plugin module from disk and runs its tools (agent-notes example)', async () => {
    installAgentNotesFromFolder();
    const engine = getPluginEngine(server.db, { bus: server.bus });

    const add = await engine.executeTool('main', adminUserId, 'plugin_notes_add', {
      title: 'Деплой',
      body: '1. тесты\n2. тег',
      tags: ['ops'],
    });
    expect(add.isError).toBe(false);
    const note = (add.output as { note: { id: string; title: string; tags: string[] } }).note;
    expect(note.title).toBe('Деплой');
    expect(note.tags).toEqual(['ops']);
    expect(typeof note.id).toBe('string');

    // Persisted on disk inside the plugin's own dir (no Host schema involved).
    const file = path.join(dataDir, 'plugins', 'agent-notes', 'data', 'notes-main.json');
    expect(fs.existsSync(file)).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).toContain('Деплой');

    const list = await engine.executeTool('main', adminUserId, 'plugin_notes_list', {});
    expect((list.output as { notes: unknown[] }).total).toBe(1);

    const search = await engine.executeTool('main', adminUserId, 'plugin_notes_search', { query: 'тег' });
    expect((search.output as { count: number }).count).toBe(1);

    const get = await engine.executeTool('main', adminUserId, 'plugin_notes_get', { id: note.id });
    expect((get.output as { note: { body: string } }).note.body).toContain('тесты');

    const upd = await engine.executeTool('main', adminUserId, 'plugin_notes_update', { id: note.id, pinned: true });
    expect((upd.output as { note: { pinned: boolean } }).note.pinned).toBe(true);

    // Notes are private to the bot that created them.
    const otherBot = await engine.executeTool('other-bot', adminUserId, 'plugin_notes_list', {});
    expect((otherBot.output as { notes: unknown[] }).notes).toEqual([]);

    const del = await engine.executeTool('main', adminUserId, 'plugin_notes_delete', { id: note.id });
    expect((del.output as { total: number }).total).toBe(0);
  });

  it('runs the plugin action and returns a widget for the chat header button', async () => {
    installAgentNotesFromFolder();
    const engine = getPluginEngine(server.db, { bus: server.bus });
    await engine.executeTool('main', adminUserId, 'plugin_notes_add', { title: 'T-ONE', body: 'Body-ONE' });

    const res = await engine.executeAction('agent-notes', {
      actionId: 'open-notes',
      agentId: 'main',
      userId: adminUserId,
    });
    const widget = (res as unknown as { widget?: { type?: string; content?: string } }).widget;
    expect(widget?.type).toBe('markdown');
    expect(widget?.content).toContain('T-ONE');
    expect(widget?.content).toContain('Body-ONE');
  });

  it('picks up an edited server module without a Host restart (mtime cache invalidation)', async () => {
    const dir = path.join(dataDir, 'plugins', 'mini');
    mkdirSync(path.join(dir, 'server'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'server', 'index.mjs'),
      `export default () => ({ tools: { plugin_mini_echo: (args) => ({ output: { ok: true, v: 'one', args } }) } });\n`,
    );
    const engine = getPluginEngine(server.db, { bus: server.bus });
    engine.createCustomPlugin({
      manifest: {
        id: 'mini',
        apiVersion: 2,
        name: { zh: 'Mini', en: 'Mini' },
        category: 'productivity',
        entry: 'server/index.mjs',
        tools: [{ name: 'plugin_mini_echo', description: 'echo', parameters: { type: 'object' } }],
      },
    });
    const first = await engine.executeTool('main', adminUserId, 'plugin_mini_echo', { x: 1 });
    expect((first.output as { v: string }).v).toBe('one');

    const file = path.join(dir, 'server', 'index.mjs');
    writeFileSync(
      file,
      `export default () => ({ tools: { plugin_mini_echo: (args) => ({ output: { ok: true, v: 'two', args } }) } });\n`,
    );
    // Ensure a distinct mtime even on a coarse filesystem clock.
    const future = new Date(Date.now() + 2000);
    fs.utimesSync(file, future, future);
    const second = await engine.executeTool('main', adminUserId, 'plugin_mini_echo', { x: 1 });
    expect((second.output as { v: string }).v).toBe('two');
  });

  it('falls back to the echo stub when the plugin has no module, and rejects path traversal in entry', async () => {
    const engine = getPluginEngine(server.db, { bus: server.bus });
    engine.createCustomPlugin({
      manifest: {
        id: 'nomodule',
        apiVersion: 2,
        name: { zh: 'NoModule', en: 'NoModule' },
        category: 'productivity',
        tools: [{ name: 'plugin_nomodule_x', description: 'x', parameters: { type: 'object' } }],
      },
    });
    const res = await engine.executeTool('main', adminUserId, 'plugin_nomodule_x', { a: 1 });
    // Echo stub carries the plugin id and tool name but no real data.
    expect((res.output as { pluginId: string }).pluginId).toBe('nomodule');

    // `entry` pointing outside the plugin dir must be rejected by the manifest validator.
    expect(() =>
      engine.createCustomPlugin({
        manifest: {
          id: 'evil',
          apiVersion: 2,
          name: { zh: 'Evil', en: 'Evil' },
          category: 'productivity',
          entry: '../../etc/passwd',
        },
      }),
    ).toThrow();
  });

  it('returns an error tool result when the module throws', async () => {
    const dir = path.join(dataDir, 'plugins', 'boom');
    mkdirSync(path.join(dir, 'server'), { recursive: true });
    writeFileSync(
      path.join(dir, 'server', 'index.mjs'),
      `export default () => ({ tools: { plugin_boom_x: () => { throw new Error('kaboom'); } } });\n`,
    );
    const engine = getPluginEngine(server.db, { bus: server.bus });
    engine.createCustomPlugin({
      manifest: {
        id: 'boom',
        apiVersion: 2,
        name: { zh: 'Boom', en: 'Boom' },
        category: 'productivity',
        entry: 'server/index.mjs',
        tools: [{ name: 'plugin_boom_x', description: 'x', parameters: { type: 'object' } }],
      },
    });
    const res = await engine.executeTool('main', adminUserId, 'plugin_boom_x', {});
    expect(res.isError).toBe(true);
    expect(String((res.output as { error?: string }).error)).toContain('kaboom');
  });
});
