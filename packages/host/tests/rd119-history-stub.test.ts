import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToolSpillStore } from '../src/kernel/engine/tool-spill.js';
import type { ChatMessage } from '../src/kernel/providers/types.js';
import { capToolResultContent, formatHistoricalToolStub } from '../src/kernel/tool-results.js';
import { createHostServer } from '../src/server/app.js';

// RD-119 #3: history replay stubs earlier tool results instead of re-inlining their preview.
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

const STUB_RE = /^\[tool ([\w.-]+): ([^\]]*)\] Output from an earlier turn omitted; (.*)\.$/;
const kbOf = (raw: unknown) => (Buffer.byteLength(JSON.stringify(raw)) / 1024).toFixed(1);

describe('RD-119 #3 formatHistoricalToolStub', () => {
  it('keeps tiny outputs verbatim so cheap back-references survive', () => {
    const tiny = { ok: true, path: '/workspace/a.ts', bytes: 12 };
    const live = capToolResultContent(tiny, { toolName: 'box_read_file' });
    expect(formatHistoricalToolStub(tiny, { toolName: 'box_read_file' })).toBe(live);
    expect(formatHistoricalToolStub('done', { toolName: 'await_shell' })).toBe('done');
  });

  it('stubs a spilled command result with exit, line count, error flag and a readable spill id', () => {
    const store = new ToolSpillStore(temporaryDirectory('.tmp-rd119-stub-'));
    const raw = commandOutput(LINES);
    const live = capToolResultContent(raw, { toolName: 'box_exec', agentId: 'bot', spillStore: store });
    const liveSpillId = /spillId="(sp-[a-f0-9]+)"/.exec(live)![1];
    const stub = formatHistoricalToolStub(raw, { toolName: 'box_exec', agentId: 'bot', spillStore: store, isError: true });
    const [, name, facts, hint] = STUB_RE.exec(stub)!;
    expect(name).toBe('box_exec');
    expect(facts).toBe(`exit=1, ${LINES + 6} lines, ${kbOf(raw)} KB, isError=true, spillId=${liveSpillId}`);
    expect(hint).toContain('ReadSpilledOutput');
    expect(stub).not.toContain('build failed');
    expect(stub.length).toBeLessThan(256);
    // Guard: the spill stays readable through the existing path.
    expect(store.read('bot', liveSpillId, { grep: '^ERROR' })).toMatchObject({ ok: true, matchCount: 1, content: `${LINES + 3}: ERROR: build failed` });
  });

  it('omits the spill id when no store is configured or the file was evicted', () => {
    const raw = commandOutput(LINES);
    const noStore = formatHistoricalToolStub(raw, { toolName: 'box_exec' });
    expect(noStore).toBe(`[tool box_exec: exit=1, ${LINES + 6} lines, ${kbOf(raw)} KB] Output from an earlier turn omitted; re-run the tool if you need its output again.`);

    const store = new ToolSpillStore(temporaryDirectory('.tmp-rd119-stub-'), { maxFilesPerAgent: 1 });
    capToolResultContent(raw, { toolName: 'box_exec', agentId: 'bot', spillStore: store });
    store.save('bot', 'box_exec', 'newer output'); // evicts the earlier spill
    const writes = vi.spyOn(fs, 'writeFileSync');
    const evicted = formatHistoricalToolStub(raw, { toolName: 'box_exec', agentId: 'bot', spillStore: store });
    expect(evicted).not.toContain('spillId=');
    expect(writes).not.toHaveBeenCalled();
  });

  it('defaults the tool label and stays deterministic across calls', () => {
    const raw = commandOutput(LINES);
    const a = formatHistoricalToolStub(raw);
    expect(a).toMatch(new RegExp(`^\\[tool tool: exit=1, ${LINES + 6} lines, `));
    expect(a).toBe(formatHistoricalToolStub(raw));
  });
});

describe('RD-119 #3 buildChatHistory replays stubs only for earlier turns', () => {
  it('stubs the historical result, keeps isError, and leaves the live turn output readable', async () => {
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
    expect(String(toolMessage.content)).toMatch(new RegExp(`^\\[tool box_exec: exit=1, ${LINES + 6} lines, [\\d.]+ KB, isError=true, spillId=sp-[a-f0-9]+\\] `));
    expect(String(toolMessage.content)).toContain(liveSpillId);
    expect(String(toolMessage.content)).not.toContain('build failed');
    expect(save).not.toHaveBeenCalled();

    // Guard: the current turn still reads the same output in full (only history is stubbed).
    expect(live).not.toMatch(STUB_RE);
    expect(server.kernel.toolSpills.read('main', liveSpillId, { grep: '^ERROR' }).content).toBe(`${LINES + 3}: ERROR: build failed`);
    expect(server.db.getTranscriptEntry('main', 'tr')).toMatchObject({ output, isError: true });
  });
});
