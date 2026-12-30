import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToolSpillStore } from '../src/kernel/engine/tool-spill.js';
import type { ChatMessage } from '../src/kernel/providers/types.js';
import { capToolResultContent, formatHistoricalToolStub } from '../src/kernel/tool-results.js';
import { createHostServer } from '../src/server/app.js';

// RD-119 #3: history replay stubs only what the live loop already spilled. Everything else —
// including 1–16 KB output that never reached the spill store — replays byte-for-byte, so a
// warm KV prefix cache survives the turn boundary and no payload is silently lost.
const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  while (cleanups.length) await cleanups.pop()!();
});

function temporaryDirectory(prefix: string) {
  const dir = fs.mkdtempSync(path.join(process.cwd(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const LINES = 2_000;
function commandOutput(lines: number) {
  return {
    exitCode: 1, durationMs: 1234,
    stdout: Array.from({ length: lines }, (_, i) => `step ${i} ok`).join('\n') + '\nERROR: build failed\n',
    stderr: 'warning: deprecated flag',
  };
}
/** Just under the 16 KB inline cap, so the live loop never spills it. */
const FIFTEEN_KB = { note: 'x'.repeat(15_000) };

const STUB_RE = /^\[tool ([\w.-]+): ([^\]]*)\] Output from an earlier turn omitted; (.*)\.$/;
const kbOf = (raw: unknown) => (Buffer.byteLength(JSON.stringify(raw)) / 1024).toFixed(1);
const serialized = (raw: unknown) => JSON.stringify(raw);

describe('RD-119 #3 formatHistoricalToolStub', () => {
  it('stubs a spilled command result with exit, line count, error flag and a readable spill id', () => {
    const store = new ToolSpillStore(temporaryDirectory('.tmp-rd119-stub-'));
    const raw = commandOutput(LINES);
    const live = capToolResultContent(raw, { toolName: 'box_exec', agentId: 'bot', spillStore: store });
    const liveSpillId = /spillId="(sp-[a-f0-9]+)"/.exec(live)![1];
    const stub = formatHistoricalToolStub(raw, { toolName: 'box_exec', agentId: 'bot', spillStore: store, isError: true });
    const [, name, facts, hint] = STUB_RE.exec(stub)!;
    expect(name).toBe('box_exec');
    expect(facts).toBe(`exit=1, ${LINES + 6} lines, ${kbOf(raw)} KB, isError=true, spillId=${liveSpillId}`);
    expect(hint).toBe(`call ReadSpilledOutput({ spillId: "${liveSpillId}", offset, limit, grep }) to read it back`);
    expect(stub).not.toContain('build failed');
    expect(stub.length).toBeLessThan(256);
    // Guard: the spill stays readable through the existing path.
    expect(store.read('bot', liveSpillId, { grep: '^ERROR' })).toMatchObject({ ok: true, matchCount: 1, content: `${LINES + 3}: ERROR: build failed` });
  });

  it('replays 1–16 KB output verbatim because the live loop never spilled it', () => {
    const store = new ToolSpillStore(temporaryDirectory('.tmp-rd119-stub-'));
    expect(Buffer.byteLength(serialized(FIFTEEN_KB))).toBeGreaterThan(1_024);
    expect(Buffer.byteLength(serialized(FIFTEEN_KB))).toBeLessThan(16_384);
    const live = capToolResultContent(FIFTEEN_KB, { toolName: 'web_fetch', agentId: 'bot', spillStore: store });
    expect(live).toBe(serialized(FIFTEEN_KB));
    expect(formatHistoricalToolStub(FIFTEEN_KB, { toolName: 'web_fetch', agentId: 'bot', spillStore: store, isError: true })).toBe(live);
    expect(formatHistoricalToolStub(FIFTEEN_KB, { toolName: 'web_fetch', agentId: 'bot', spillStore: store })).not.toMatch(STUB_RE);
  });

  it('replays small command output verbatim too', () => {
    const store = new ToolSpillStore(temporaryDirectory('.tmp-rd119-stub-'));
    const raw = { exitCode: 0, stdout: `${'step ok\n'.repeat(400)}`, stderr: '' };
    expect(Buffer.byteLength(serialized(raw))).toBeLessThan(8_192);
    const stub = formatHistoricalToolStub(raw, { toolName: 'await_shell', agentId: 'bot', spillStore: store });
    expect(stub).toBe(serialized(raw));
    expect(stub).not.toContain('earlier turn');
  });

  it('keeps tiny outputs verbatim so cheap back-references survive', () => {
    const tiny = { ok: true, path: '/workspace/a.ts', bytes: 12 };
    expect(formatHistoricalToolStub(tiny, { toolName: 'box_read_file' })).toBe(capToolResultContent(tiny, { toolName: 'box_read_file' }));
    expect(formatHistoricalToolStub('done', { toolName: 'await_shell' })).toBe('done');
  });

  it('falls back to the inline cap when the spill is gone, and never writes during replay', () => {
    const raw = commandOutput(LINES);
    const store = new ToolSpillStore(temporaryDirectory('.tmp-rd119-stub-'), { maxFilesPerAgent: 1 });
    capToolResultContent(raw, { toolName: 'box_exec', agentId: 'bot', spillStore: store });
    store.save('bot', 'box_exec', 'newer output'); // evicts the earlier spill
    const writes = vi.spyOn(fs, 'writeFileSync');
    const replayed = formatHistoricalToolStub(raw, { toolName: 'box_exec', agentId: 'bot', spillStore: store });
    expect(replayed).not.toMatch(STUB_RE);
    expect(replayed).not.toContain('spillId=');
    expect(replayed).toContain('step 0 ok');
    expect(writes).not.toHaveBeenCalled();

    // Without a store the same thing happens: the inline cap, not a stub.
    const noStore = formatHistoricalToolStub(raw, { toolName: 'box_exec' });
    expect(noStore).toContain('...[truncated at 16 KB]...');
    expect(noStore).not.toMatch(STUB_RE);
  });

  it('defaults the tool label and stays deterministic across calls', () => {
    const store = new ToolSpillStore(temporaryDirectory('.tmp-rd119-stub-'));
    const raw = commandOutput(LINES);
    const live = capToolResultContent(raw, { agentId: 'bot', spillStore: store });
    const spillId = /spillId="(sp-[a-f0-9]+)"/.exec(live)![1];
    const opts = { agentId: 'bot', spillStore: store };
    const a = formatHistoricalToolStub(raw, opts);
    expect(a).toBe(`[tool tool: exit=1, ${LINES + 6} lines, ${kbOf(raw)} KB, spillId=${spillId}] Output from an earlier turn omitted; call ReadSpilledOutput({ spillId: "${spillId}", offset, limit, grep }) to read it back.`);
    expect(a).toBe(formatHistoricalToolStub(raw, opts));
  });
});

describe('RD-119 #3 buildChatHistory replays stubs only for earlier turns', () => {
  it('stubs the spilled historical result, keeps isError, and leaves the live turn output readable', async () => {
    const dir = temporaryDirectory('.tmp-rd119-stub-');
    const server = createHostServer({
      dataDir: dir, port: 0, forceDemoLlm: true, boxMode: 'host', hostBoxWorkspaceDir: path.join(dir, 'workspace'),
    });
    cleanups.push(() => server.stop());
    const { id } = server.auth.setupFirstRun({ username: 'admin', password: 'password123' });
    server.connectors.setBotToolPermissions('main', { connectors: { box: 'allow' }, tools: { box_exec: 'allow' } });
    const speaker = server.db.getAgentRecord('main')!;
    const output = commandOutput(LINES);
    const live = capToolResultContent(output, { agentId: 'main', spillStore: server.kernel.toolSpills, toolName: 'box_exec' });
    const liveSpillId = /spillId="(sp-[a-f0-9]+)"/.exec(live)![1];

    server.db.appendTranscriptEntry('main', { kind: 'message', id: 'u1', role: 'user', content: 'run build', timestampMs: 1 });
    server.db.appendTranscriptEntry('main', { kind: 'tool-call', id: 'tc', toolCallId: 'call', status: 'error',
      name: 'box_exec', input: { cmd: 'make' }, timestampMs: 2 });
    server.db.appendTranscriptEntry('main', { kind: 'tool-result', id: 'tr', toolCallId: 'call', output, isError: true, timestampMs: 3 });

    const kernel = server.kernel as unknown as {
      buildChatHistory(agent: string, bot: typeof speaker, opts: { userId: string }): ChatMessage[];
    };
    const save = vi.spyOn(server.kernel.toolSpills, 'save');
    const history = kernel.buildChatHistory('main', speaker, { userId: id });
    const toolMessage = history.find(m => m.role === 'tool')!;
    expect(toolMessage.isError).toBe(true);
    expect(String(toolMessage.content)).toMatch(new RegExp(`^\\[tool box_exec: exit=1, ${LINES + 6} lines, [\\d.]+ KB, isError=true, spillId=${liveSpillId}\\] `));
    expect(String(toolMessage.content)).not.toContain('build failed');
    expect(save).not.toHaveBeenCalled();

    // Guard: the current turn still reads the same output in full (only history is stubbed).
    expect(live).not.toMatch(STUB_RE);
    expect(server.kernel.toolSpills.read('main', liveSpillId, { grep: '^ERROR' }).content).toBe(`${LINES + 3}: ERROR: build failed`);
    expect(server.db.getTranscriptEntry('main', 'tr')).toMatchObject({ output, isError: true });
  });

  it('replays a never-spilled 15 KB result byte-for-byte on the next turn', async () => {
    const dir = temporaryDirectory('.tmp-rd119-stub-');
    const server = createHostServer({
      dataDir: dir, port: 0, forceDemoLlm: true, boxMode: 'host', hostBoxWorkspaceDir: path.join(dir, 'workspace'),
    });
    cleanups.push(() => server.stop());
    const { id } = server.auth.setupFirstRun({ username: 'admin', password: 'password123' });
    server.connectors.setBotToolPermissions('main', { connectors: { box: 'allow' }, tools: { box_read_file: 'allow' } });
    const speaker = server.db.getAgentRecord('main')!;
    const live = capToolResultContent(FIFTEEN_KB, { agentId: 'main', spillStore: server.kernel.toolSpills, toolName: 'box_read_file' });
    // 15 KB is under the 16 KB inline cap, so the live turn keeps it whole and never spills.
    expect(live).toContain('x'.repeat(15_000));
    expect(live).not.toContain('earlier turn');

    server.db.appendTranscriptEntry('main', { kind: 'message', id: 'u1', role: 'user', content: 'read it', timestampMs: 1 });
    server.db.appendTranscriptEntry('main', { kind: 'tool-call', id: 'tc', toolCallId: 'call', status: 'done',
      name: 'box_read_file', input: { path: '/workspace/note.md' }, timestampMs: 2 });
    server.db.appendTranscriptEntry('main', { kind: 'tool-result', id: 'tr', toolCallId: 'call', output: FIFTEEN_KB, timestampMs: 3 });

    const kernel = server.kernel as unknown as {
      buildChatHistory(agent: string, bot: typeof speaker, opts: { userId: string }): ChatMessage[];
    };
    const first = kernel.buildChatHistory('main', speaker, { userId: id }).find(m => m.role === 'tool')!;
    const second = kernel.buildChatHistory('main', speaker, { userId: id }).find(m => m.role === 'tool')!;
    // Byte-identical to the live turn and across rebuilds: the KV prefix never moves.
    expect(String(first.content)).toBe(live);
    expect(String(second.content)).toBe(live);
  });
});
