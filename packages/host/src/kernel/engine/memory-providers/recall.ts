import type { ExternalMemoryProviderKind, ExternalMemoryScopePolicy } from '@rokbot/protocol';
import type { ExternalMemoryHit } from './types.js';

export function effectiveScopeForQuery(
  requested: 'agent' | 'user' | 'all',
  policy?: ExternalMemoryScopePolicy,
): 'agent' | 'user' | 'all' | null {
  const p = policy ?? 'both';
  if (p === 'both') return requested;
  if (requested === 'all') return p === 'agent_only' ? 'agent' : 'user';
  if (p === 'agent_only' && requested !== 'agent') return null;
  if (p === 'user_only' && requested !== 'user') return null;
  return requested;
}

export function extractHitsFromArray(
  arr: unknown[],
  kind: ExternalMemoryProviderKind,
  limit: number,
  opts?: { contentField?: string; idField?: string; scoreField?: string; categoryField?: string; scope?: 'agent' | 'user' },
): ExternalMemoryHit[] {
  const out: ExternalMemoryHit[] = [];
  for (const raw of arr) {
    if (typeof raw === 'string' && raw.trim()) {
      out.push({
        content: raw.trim(),
        provider: kind,
        ...(opts?.scope ? { scope: opts.scope } : {}),
      });
      if (out.length >= limit) break;
      continue;
    }
    if (!raw || typeof raw !== 'object') continue;
    const obj = raw as Record<string, unknown>;
    const contentRaw =
      (opts?.contentField ? obj[opts.contentField] : undefined) ??
      obj.memory ??
      obj.content ??
      obj.text ??
      obj.chunk ??
      obj.document;
    const content = String(contentRaw ?? '').trim();
    if (!content) continue;
    const idRaw = (opts?.idField ? obj[opts.idField] : undefined) ?? obj.id;
    const scoreRaw = (opts?.scoreField ? obj[opts.scoreField] : undefined) ?? obj.score;
    const categoryRaw = (opts?.categoryField ? obj[opts.categoryField] : undefined) ?? obj.category;
    const itemScope =
      obj.scope === 'agent' || obj.scope === 'user' ? obj.scope : opts?.scope;
    out.push({
      ...(idRaw !== undefined ? { id: String(idRaw) } : {}),
      content,
      ...(typeof scoreRaw === 'number' ? { score: scoreRaw } : {}),
      ...(typeof categoryRaw === 'string' ? { category: categoryRaw } : {}),
      ...(itemScope ? { scope: itemScope } : {}),
      provider: kind,
      ...(obj.metadata && typeof obj.metadata === 'object' ? { metadata: obj.metadata as Record<string, unknown> } : {}),
    });
    if (out.length >= limit) break;
  }
  return out;
}

// Prefer the agent-specific match when both scopes return the same memory.
export function mergeScopedHits(
  agentHits: ExternalMemoryHit[],
  userHits: ExternalMemoryHit[],
  limit: number,
): ExternalMemoryHit[] {
  const seen = new Set<string>();
  const merged: ExternalMemoryHit[] = [];
  for (const h of [...agentHits, ...userHits]) {
    const key = h.id ?? h.content;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(h);
    if (merged.length >= limit) break;
  }
  return merged;
}

export class ExternalMemoryTimeoutError extends Error {
  constructor(message = 'External memory request timed out') {
    super(message);
    this.name = 'ExternalMemoryTimeoutError';
  }
}

export class ExternalMemoryUpstreamError extends Error {
  constructor(message = 'External memory upstream request failed') {
    super(message);
    this.name = 'ExternalMemoryUpstreamError';
  }
}

export interface ScopedRecallOutcome {
  status: 'ok' | 'timeout' | 'error';
  hits: ExternalMemoryHit[];
}

export async function runScopedRecallBranch(
  fn: () => Promise<ScopedRecallOutcome>,
  timeoutMs?: number,
): Promise<ScopedRecallOutcome> {
  if (!timeoutMs || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    try {
      return await fn();
    } catch {
      return { status: 'error', hits: [] };
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const branchMs = Math.max(50, timeoutMs - 25);
  const work = fn().catch((): ScopedRecallOutcome => ({ status: 'error', hits: [] }));
  try {
    return await Promise.race([
      work,
      new Promise<ScopedRecallOutcome>((resolve) => {
        timer = setTimeout(() => resolve({ status: 'timeout', hits: [] }), branchMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function resolveScopedOutcomes(
  outcomes: ScopedRecallOutcome[],
  opts?: { throwOnAllFailed?: boolean },
): { anyOk: boolean; allTimedOut: boolean; allFailed: boolean } {
  const anyOk = outcomes.some((o) => o.status === 'ok');
  const anyTimeout = outcomes.some((o) => o.status === 'timeout');
  const allTimedOut = !anyOk && outcomes.length > 0 && outcomes.every((o) => o.status === 'timeout');
  const allFailed = !anyOk && outcomes.length > 0;
  if (opts?.throwOnAllFailed && allFailed) {
    if (anyTimeout) throw new ExternalMemoryTimeoutError();
    throw new ExternalMemoryUpstreamError();
  }
  return { anyOk, allTimedOut, allFailed };
}
