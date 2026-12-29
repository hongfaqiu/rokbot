import { describe, expect, it, vi } from 'vitest';
import { createIdleCompaction } from '../src/kernel/runtime-services.js';

type CompactParams = { summaryThresholdTokens: number };

function makeDeps(candidate: unknown) {
  const compactIfNeeded = vi.fn(async (_p: CompactParams) => ({ compacted: true }));
  const scheduler = createIdleCompaction({
    db: {
      db: { open: true },
      getAgentRecord: () => ({ ownerUserId: 'u1' }),
      getLatestActiveCompaction: () => null,
      getActiveTranscriptAfterSeq: () => [],
    },
    router: { resolveCandidates: () => [candidate] },
    turns: { busy: () => false },
    toolSpills: {},
    observations: { lastMicroCompactionByAgent: new Map() },
    memoryExtractor: { flushBeforeCompaction: async () => {} },
    compactIfNeeded,
    invalidateSentPrefixState: () => {},
    compactIdleWorkersForAgent: async () => 0,
  } as never);
  return { compactIfNeeded, scheduler };
}

// 绕过调度器自身的 idle/百分比门控，专测 compactAgent 内部的阈值决策。
async function runIdleCompaction(candidate: unknown, estimatedTokens: number) {
  const { compactIfNeeded, scheduler } = makeDeps(candidate);
  vi.spyOn(scheduler, 'shouldCompactAgent').mockReturnValue(true);
  scheduler.markActivity('a1', estimatedTokens);
  await scheduler.tick();
  return compactIfNeeded;
}

describe('RD-117 D — idle compaction threshold: configured first, half-window fallback', () => {
  it('uses the configured summaryThresholdTokens when set', async () => {
    const compactIfNeeded = await runIdleCompaction(
      { contextMode: 'auto', summaryThresholdTokens: 40_000, contextWindowTokens: 1_000_000 },
      45_000,
    );
    expect(compactIfNeeded).toHaveBeenCalledTimes(1);
    expect(compactIfNeeded.mock.calls[0]![0].summaryThresholdTokens).toBe(40_000);
  });

  it('falls back to half the context window when no threshold is configured', async () => {
    const compactIfNeeded = await runIdleCompaction(
      { contextMode: 'auto', summaryThresholdTokens: null, contextWindowTokens: 128_000 },
      70_000,
    );
    expect(compactIfNeeded).toHaveBeenCalledTimes(1);
    expect(compactIfNeeded.mock.calls[0]![0].summaryThresholdTokens).toBe(64_000);
  });

  it('never compacts in manual context mode', async () => {
    const compactIfNeeded = await runIdleCompaction(
      { contextMode: 'manual', summaryThresholdTokens: 40_000, contextWindowTokens: 1_000_000 },
      45_000,
    );
    expect(compactIfNeeded).not.toHaveBeenCalled();
  });

  it('unstubbed tick() triggers at 45k on a 1M window when threshold is configured at 40k', async () => {
    const { compactIfNeeded, scheduler } = makeDeps(
      { contextMode: 'auto', summaryThresholdTokens: 40_000, contextWindowTokens: 1_000_000 },
    );
    scheduler.markActivity('a1', 45_000, Date.now() - 10 * 60_000);
    await scheduler.tick(Date.now());
    expect(compactIfNeeded).toHaveBeenCalledTimes(1);
    expect(compactIfNeeded.mock.calls[0]![0].summaryThresholdTokens).toBe(40_000);
  });
});
