import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HostLocalBoxClient } from '../src/box/host-local-box.js';
import { ToolSpillStore } from '../src/kernel/engine/tool-spill.js';
import type { ChatMessage } from '../src/kernel/providers/types.js';
import { capToolResultContent } from '../src/kernel/tool-results.js';
import { createHostServer } from '../src/server/app.js';

const root = '/private/var/folders/staged-projects/local/workspace-0123456789abcdef';
const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  while (cleanups.length) await cleanups.pop()!();
});

function temporaryDirectory() {
  const dir = fs.mkdtempSync(path.join(process.cwd(), '.tmp-workspace-output-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

describe('workspace tool results on the model wire', () => {
  it('distinguishes full glob pages from truncated results and propagates upstream byte caps', async () => {
    const dir = temporaryDirectory();
    const server = createHostServer({
      dataDir: dir, port: 0, forceDemoLlm: true, boxMode: 'host', hostBoxWorkspaceDir: path.join(dir, 'workspace'),
    });
    cleanups.push(() => server.stop());
    const { id } = server.auth.setupFirstRun({ username: 'admin', password: 'password123' });
    const exec = vi.spyOn(HostLocalBoxClient.prototype, 'exec');
    const response = (stdout: string, truncated = false) => ({
      id: 'test', exitCode: 0, stdout, stderr: '', stdoutBase64: false, stderrBase64: false,
      timedOut: false, cancelled: false, signal: null, durationMs: 1, truncated,
    });
    const paths = ['/workspace/a', '/workspace/b'];
    const glob = () => server.kernel.tools.execute('main', id, 'box_glob', { pattern: '*', maxResults: 2 });
    exec.mockResolvedValueOnce(response(JSON.stringify(paths)));
    expect((await glob()).output).toMatchObject({ matches: paths, truncated: false });
    expect(exec.mock.calls[0]?.[0].cmd?.at(-1)).toBe('3');
    exec.mockResolvedValueOnce(response(JSON.stringify([...paths, '/workspace/c'])));
    expect((await glob()).output).toMatchObject({ matches: paths, truncated: true });
    exec.mockResolvedValueOnce(response(JSON.stringify(paths), true));
    expect((await glob()).output).toMatchObject({ matches: paths, truncated: true });
    exec.mockResolvedValueOnce(response('/workspace/a:1:partial', true));
    expect((await server.kernel.tools.execute('main', id, 'box_grep', { pattern: 'partial' })).output)
      .toMatchObject({ matches: ['/workspace/a:1:partial'], truncated: true });
  });

  it('factors out only a complete base directory, preserving line numbers, source and raw evidence', () => {
    const matches = [root + '/src/main.ts:3:import "' + root + '/dep"', root + '-alt/file.ts:1:abc', '4:' + root + '/foo'];
    const raw = { ok: true, path: root, pattern: 'import', matches: [...matches], truncated: true };
    const wire = JSON.parse(capToolResultContent(raw, { toolName: 'box_grep' }));
    expect(wire).toEqual({ ...raw, matchesRelativeToPath: true,
      matches: ['src/main.ts:3:import "' + root + '/dep"', ...matches.slice(1)] });
    expect(raw.matches).toEqual(matches);
    const single = { ...raw, matches: ['11:found', '12:found'] };
    expect(JSON.parse(capToolResultContent(single, { toolName: 'box_grep' }))).toEqual(single);
    expect(capToolResultContent(raw, { toolName: 'other' })).toBe(JSON.stringify(raw));
  });

  it('keeps glob paths complete and ordered while avoiding repeated roots', () => {
    const paths = Array.from({ length: 100 }, (_, i) => 'lib/' + i + '/config.json');
    const raw = { ok: true, path: root + '/', pattern: '**/*.json', matches: paths.map(p => root + '/' + p), truncated: false };
    const wire = capToolResultContent(raw, { toolName: 'box_glob' });
    expect(Buffer.byteLength(wire)).toBeLessThan(Buffer.byteLength(JSON.stringify(raw)) / 3);
    expect(JSON.parse(wire)).toEqual({ ...raw, matchesRelativeToPath: true, matches: paths });
    const windows = { ...raw, path: 'C:\\repo', matches: ['C:\\repo\\a.txt'] };
    expect(JSON.parse(capToolResultContent(windows, { toolName: 'box_glob' })).matches).toEqual(['a.txt']);
  });

  it('retains every stat column, unfamiliar listing fields and ordered batch read receipts', () => {
    const entries = Array.from({ length: 40 }, (_, i) =>
      ({ name: 'file-' + i, type: 'file', size: i, mode: '0644', mtimeMs: 100000 + i }));
    const raw = { path: root, entries };
    const wire = capToolResultContent(raw, { toolName: 'box_list_files' });
    expect(Buffer.byteLength(wire)).toBeLessThan(0.6 * Buffer.byteLength(JSON.stringify(raw)));
    const listing = JSON.parse(wire);
    expect(listing.entryFields).toEqual(Object.keys(entries[0]!));
    expect(listing.entries).toEqual(entries.map(entry => Object.values(entry)));
    const unknown = { ...raw, entries: [...entries, { name: 'new', linkTarget: '../other' }] };
    expect(capToolResultContent(unknown, { toolName: 'box_list_files' })).toBe(JSON.stringify(unknown));
    const reads = { files: [
      { ok: true, path: root + '/file-0', content: '猫', bytes: 3, truncated: false },
      { ok: false, path: 'missing', error: 'File not found', bytes: 0, truncated: false },
      { ok: true, path: 'big', content: '', bytes: 0, truncated: true, size: 123456, spillId: 'sp-abc' },
    ] };
    expect(capToolResultContent(reads, { toolName: 'box_read_files' })).toBe(JSON.stringify(reads));
  });

  it('caps broad and minified searches, with complete searchable rows retrievable by the same agent', () => {
    const spillStore = new ToolSpillStore(temporaryDirectory());
    const matches = Array.from({ length: 100 }, (_, i) => root + '/app/' + i + '.ts:22:' + 'field '.repeat(20));
    matches[0] += '🎈'.repeat(15_000) + 'near-end';
    matches[45] += 'specific-evidence';
    const raw = { ok: true, path: root, pattern: 'field', matches, truncated: false };
    const options = { toolName: 'box_grep', agentId: 'bot', spillStore };
    const wire = capToolResultContent(raw, options);
    expect(Buffer.byteLength(wire)).toBeLessThanOrEqual(4096);
    const preview = JSON.parse(wire);
    expect(preview).toMatchObject({ ok: true, truncated: true, spillRows: 100, read: 'ReadSpilledOutput' });
    expect(preview.sourceTruncated).toBeUndefined();
    expect(JSON.parse(capToolResultContent({ ...raw, truncated: true }, options)))
      .toMatchObject({ truncated: true, sourceTruncated: true });
    expect(preview.matches[0]).toMatch(/^app\/0\.ts:22:.*…\[clipped\]….*near-end$/u);
    expect(preview.matches[0]).toBe(Buffer.from(preview.matches[0]).toString('utf8'));
    expect(preview.matches.at(-1)).toContain('app/99.ts:22:');
    expect(wire).not.toContain('specific-evidence');
    expect(spillStore.read('bot', preview.spillId, { grep: 'specific-evidence' }))
      .toMatchObject({ ok: true, matchCount: 1, content: expect.stringContaining('app/45.ts:22:') });
    expect(spillStore.read('bot', preview.spillId, { grep: 'near-end' }).content).toContain('near-end');
    expect(spillStore.read('other', preview.spillId).ok).toBe(false);
    expect(capToolResultContent(raw, options)).toBe(wire);
  });

  it('replays command spill previews read-only and never resurrects an evicted spill', () => {
    const spillStore = new ToolSpillStore(temporaryDirectory(), { maxFilesPerAgent: 1 });
    const opts = { agentId: 'bot', toolName: 'box_exec', spillStore };
    const raw = { exitCode: 1, stdout: 'log\n'.repeat(10_000), stderr: 'diagnostic' };
    const live = capToolResultContent(raw, opts);
    const replay = () => capToolResultContent(raw, { ...opts, replay: true });
    expect(live).toContain('ReadSpilledOutput');
    expect(replay()).toBe(live);
    const newer = spillStore.save('bot', 'box_exec', 'later output');
    const writes = vi.spyOn(fs, 'writeFileSync');
    expect(replay()).not.toContain('ReadSpilledOutput');
    expect(writes).not.toHaveBeenCalled();
    expect(spillStore.read('bot', newer.spillId)).toMatchObject({ ok: true, content: '1: later output' });
  });

  it('rebuilds byte-identical search previews from the full transcript on the next turn', async () => {
    const dir = temporaryDirectory();
    const server = createHostServer({
      dataDir: dir, port: 0, forceDemoLlm: true, boxMode: 'host', hostBoxWorkspaceDir: path.join(dir, 'workspace'),
    });
    cleanups.push(() => server.stop());
    const { id } = server.auth.setupFirstRun({ username: 'admin', password: 'password123' });
    server.connectors.setBotToolPermissions('main', { connectors: { box: 'allow' }, tools: { box_glob: 'allow' } });
    const speaker = server.db.getAgentRecord('main')!;
    const matches = Array.from({ length: 300 }, (_, i) => root + '/project/' + i + '/main.ts');
    const output = { ok: true, path: root, matches, pattern: '**/*.ts', truncated: false };
    const live = capToolResultContent(output, { agentId: 'main', spillStore: server.kernel.toolSpills, toolName: 'box_glob' });
    expect(JSON.parse(live).spillId).toBeDefined();
    server.db.appendTranscriptEntry('main', { kind: 'message', id: 'user', role: 'user', content: 'find files', timestampMs: 1 });
    server.db.appendTranscriptEntry('main', { kind: 'tool-call', id: 'tc', toolCallId: 'call', status: 'done',
      name: 'box_glob', input: { pattern: '**/*.ts' }, timestampMs: 2 });
    server.db.appendTranscriptEntry('main', { kind: 'tool-result', id: 'tr', toolCallId: 'call', output, isError: false, timestampMs: 3 });
    const kernel = server.kernel as unknown as {
      buildChatHistory(agent: string, bot: typeof speaker, opts: { userId: string }): ChatMessage[];
    };
    const save = vi.spyOn(server.kernel.toolSpills, 'save');
    const messages = kernel.buildChatHistory('main', speaker, { userId: id });
    expect(messages.find(m => m.role === 'tool')?.content).toBe(live);
    expect(save).not.toHaveBeenCalled();
    expect(server.db.getTranscriptEntry('main', 'tr')).toMatchObject({ output });
  });
});
