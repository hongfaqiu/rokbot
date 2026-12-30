import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToolSpillStore } from '../src/kernel/engine/tool-spill.js';
import {
  capToolResultContent, capToolResultContentAsync, SEMANTIC_COMPRESS_MIN_BYTES,
  TOOL_RESULT_COMPRESS_SYSTEM_PROMPT, toolResultCompressorFrom, type ToolResultCompressInput,
} from '../src/kernel/tool-results.js';

// RD-119 #5: model-backed semantic compression only for output above 64 KB.
const cleanups: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  while (cleanups.length) cleanups.pop()!();
});

function temporaryDirectory(prefix: string) {
  const dir = fs.mkdtempSync(path.join(process.cwd(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Non-command payload whose serialized view is exactly `bytes` long. */
function payloadOf(bytes: number) {
  const wrapper = Buffer.byteLength(JSON.stringify({ stdout: '' }));
  return { stdout: 'x'.repeat(bytes - wrapper) };
}

function spyCompressor(conclusion = 'Tests: 3 failed, 212 passed. Failure: parser edge case.') {
  const inputs: ToolResultCompressInput[] = [];
  const compress = vi.fn(async (input: ToolResultCompressInput) => {
    inputs.push(input);
    return conclusion;
  });
  return { compress, inputs };
}

describe('RD-119 #5 semantic compression threshold', () => {
  it.each([1_024, 8_192, 16_384, 32_768, 65_536])('never calls the model for a %i byte output', async (bytes) => {
    const { compress } = spyCompressor();
    const opts = { toolName: 'web_fetch', agentId: 'bot', spillStore: new ToolSpillStore(temporaryDirectory('.tmp-rd119-sem-')), compress };
    const raw = payloadOf(bytes);
    const out = await capToolResultContentAsync(raw, opts);
    expect(compress).not.toHaveBeenCalled();
    expect(out).toBe(capToolResultContent(raw, opts));
  });

  it('never calls the model for command output, which is digested locally', async () => {
    const { compress } = spyCompressor();
    const out = await capToolResultContentAsync({ exitCode: 1, stdout: 'x'.repeat(70_000) }, {
      toolName: 'box_exec', agentId: 'bot', spillStore: new ToolSpillStore(temporaryDirectory('.tmp-rd119-sem-')), compress,
    });
    expect(compress).not.toHaveBeenCalled();
    expect(out).toMatch(/^\[box_exec · exit=1 · \d+ lines · [\d.]+ KB\]/);
  });

  it('compresses a 100 KB output into conclusion + key lines + spill path', async () => {
    const store = new ToolSpillStore(temporaryDirectory('.tmp-rd119-sem-'));
    const { compress, inputs } = spyCompressor();
    const onSpill = vi.fn();
    const raw = { stdout: `${'compiled module\n'.repeat(5_000)}ERROR: link failed\n${'x'.repeat(20_000)}` };
    expect(Buffer.byteLength(JSON.stringify(raw))).toBeGreaterThan(SEMANTIC_COMPRESS_MIN_BYTES);
    const out = await capToolResultContentAsync(raw, { toolName: 'web_fetch', agentId: 'bot', spillStore: store, compress, onSpill });

    expect(compress).toHaveBeenCalledTimes(1);
    expect(onSpill).toHaveBeenCalledTimes(1);
    const [input] = inputs;
    expect(input).toMatchObject({ agentId: 'bot', toolName: 'web_fetch', systemPrompt: expect.stringContaining('compress') });
    expect(input!.spillId).toMatch(/^sp-[a-f0-9]{16}$/);
    expect(fs.readFileSync(input!.spillPath, 'utf8')).toContain('ERROR: link failed');
    expect(input!.text.length).toBeLessThan(48_000 + 16_000 + 64);
    expect(input!.text).toContain('...[');
    expect(input!.signal.aborted).toBe(false);

    expect(out).toMatch(/^\[web_fetch · \d+ lines · [\d.]+ KB · compressed\]\nConclusion:\nTests: 3 failed, 212 passed\. Failure: parser edge case\.\nLines matching error\|fail\|warn \(showing 1 of 1\):\n  L5003: ERROR: link failed\n/);
    expect(out).toContain('Call ReadSpilledOutput({ spillId: "sp-');
    expect(out).not.toContain('compiled module');
    expect(out.length).toBeLessThan(900);
    // Guard: the full output stays readable through the existing spill path.
    expect(store.read('bot', input!.spillId, { grep: '^ERROR' })).toMatchObject({ ok: true, matchCount: 1, content: '5003: ERROR: link failed' });
  });

  it('marks error results in the compressed header so the failure is not lost', async () => {
    const { compress } = spyCompressor('Command crashed.');
    const out = await capToolResultContentAsync(payloadOf(100_000), {
      toolName: 'web_fetch', agentId: 'bot', spillStore: new ToolSpillStore(temporaryDirectory('.tmp-rd119-sem-')), compress, isError: true,
    });
    expect(out).toMatch(/^\[web_fetch · \d+ lines · [\d.]+ KB · compressed · ERROR\]\nConclusion:\nCommand crashed\./);
  });

  it('clips an over-long conclusion', async () => {
    const { compress } = spyCompressor('c'.repeat(5_000));
    const out = await capToolResultContentAsync(payloadOf(100_000), {
      toolName: 'web_fetch', agentId: 'bot', spillStore: new ToolSpillStore(temporaryDirectory('.tmp-rd119-sem-')), compress,
    });
    expect(out).toContain(`Conclusion:\n${'c'.repeat(2_000)}\n`);
    expect(out).not.toContain('c'.repeat(2_001));
  });
});

describe('RD-119 #5 fallbacks keep the local cap', () => {
  const base = () => ({ toolName: 'web_fetch', agentId: 'bot', spillStore: new ToolSpillStore(temporaryDirectory('.tmp-rd119-sem-')) });

  it.each([
    ['throws', async () => { throw new Error('model offline'); }],
    ['throws synchronously', () => { throw new Error('summarizer unavailable'); }],
    ['returns empty text', async () => '   '],
    ['returns null', async () => null],
  ])('falls back when the compressor %s', async (_label, compress) => {
    const opts = base();
    const onSpill = vi.fn();
    const raw = payloadOf(100_000);
    const save = vi.spyOn(opts.spillStore!, 'save');
    const out = await capToolResultContentAsync(raw, { ...opts, compress, onSpill });
    // RD-119 review: the fallback is formatted from the spill already in hand, not re-saved.
    expect(save).toHaveBeenCalledTimes(1);
    expect(out).not.toContain('Conclusion:');
    expect(out).toBe(capToolResultContent(raw, { ...opts, onSpill: undefined }));
    expect(onSpill).toHaveBeenCalledTimes(1);
  });

  it('aborts a slow compressor through the merged signal and still writes the spill once', async () => {
    const store = new ToolSpillStore(temporaryDirectory('.tmp-rd119-sem-'));
    const save = vi.spyOn(store, 'save');
    const controller = new AbortController();
    const compress = vi.fn((input: ToolResultCompressInput) => new Promise<string>((_, reject) => {
      input.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      setTimeout(() => controller.abort(), 5);
    }));
    const out = await capToolResultContentAsync(payloadOf(100_000), {
      toolName: 'web_fetch', agentId: 'bot', spillStore: store, compress, signal: controller.signal,
    });
    expect(compress).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(out).toContain('Output spilled to disk');
    expect(out).not.toContain('Conclusion:');
  });

  it('skips the model when the step is already aborted', async () => {
    const { compress } = spyCompressor();
    const opts = base();
    const raw = payloadOf(100_000);
    const out = await capToolResultContentAsync(raw, { ...opts, compress, signal: AbortSignal.abort() });
    expect(compress).not.toHaveBeenCalled();
    expect(out).toBe(capToolResultContent(raw, opts));
  });

  it('skips the model on replay and for workspace row tools', async () => {
    const { compress } = spyCompressor();
    const opts = base();
    const raw = payloadOf(100_000);
    // A replayed turn never writes a spill, so both sides must be computed in replay mode.
    expect(await capToolResultContentAsync(raw, { ...opts, compress, replay: true })).toBe(capToolResultContent(raw, { ...opts, replay: true }));
    const matches = Array.from({ length: 2_000 }, (_, i) => `/ws/src/${i}/main.ts:${i}:field`);
    const grep = { ok: true, path: '/ws', pattern: 'field', matches, truncated: false };
    expect(await capToolResultContentAsync(grep, { ...opts, toolName: 'box_grep', compress })).toBe(capToolResultContent(grep, { ...opts, toolName: 'box_grep' }));
    expect(compress).not.toHaveBeenCalled();
  });

  it('still falls back when the spill store cannot write', async () => {
    const { compress } = spyCompressor();
    const store = new ToolSpillStore(temporaryDirectory('.tmp-rd119-sem-'));
    vi.spyOn(store, 'save').mockImplementation(() => { throw new Error('EACCES'); });
    const raw = payloadOf(100_000);
    const out = await capToolResultContentAsync(raw, { toolName: 'web_fetch', agentId: 'bot', spillStore: store, compress });
    expect(compress).not.toHaveBeenCalled();
    expect(out).toContain('...[truncated at 16 KB]...');
  });
});

describe('RD-119 #5 compress system prompt', () => {
  it('tells the summarizer the output comes from the current turn and is still unread', () => {
    // RD-119 review: compression runs before the agent sees the output, so the prompt must not
    // claim the output was already consumed in an earlier step.
    expect(TOOL_RESULT_COMPRESS_SYSTEM_PROMPT).toContain('current turn');
    expect(TOOL_RESULT_COMPRESS_SYSTEM_PROMPT).not.toMatch(/already consumed|earlier step/);
  });

  it('reaches the compressor verbatim', async () => {
    const { compress, inputs } = spyCompressor();
    await capToolResultContentAsync(payloadOf(100_000), {
      toolName: 'web_fetch', agentId: 'bot', spillStore: new ToolSpillStore(temporaryDirectory('.tmp-rd119-sem-')), compress,
    });
    expect(inputs[0]!.systemPrompt).toBe(TOOL_RESULT_COMPRESS_SYSTEM_PROMPT);
  });
});

describe('RD-119 #5 toolResultCompressorFrom', () => {
  it('maps the compress input onto the summarizer stream signature', async () => {
    const stream = vi.fn(async () => 'ok');
    const controller = new AbortController();
    await toolResultCompressorFrom(stream)({
      agentId: 'bot', toolName: 'web_fetch', systemPrompt: 'SYS', text: 'BODY', byteLength: 1, spillId: 'sp-1', spillPath: '/tmp/x', signal: controller.signal,
    });
    expect(stream).toHaveBeenCalledWith({ agentId: 'bot', systemPrompt: 'SYS', transcriptText: 'BODY', signal: controller.signal });
  });
});
