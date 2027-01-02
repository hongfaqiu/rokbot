export type BotDetailQuickActionId =
  | 'voice'
  | 'search'
  | 'mute'
  | 'pin'
  | 'computer'
  | 'model'
  | 'usage'
  | 'context'
  | 'compact'
  | 'persona'
  | 'files'
  | 'skills'
  | 'memory'
  | 'routines'
  | 'tools'
  | 'notifications'
  | 'members';

export interface BotDetailActionUsageRecord {
  decayedCount: number;
  totalCount: number;
  lastUsedAtMs: number;
}

export interface BotDetailQuickActionUsageState {
  global: Record<string, BotDetailActionUsageRecord>;
  byAgent: Record<string, Record<string, BotDetailActionUsageRecord>>;
}

export const BOT_DETAIL_QUICK_ACTIONS_STORAGE_KEY = 'rokbot_bot_detail_quick_actions_v1';
export const BOT_DETAIL_HALF_LIFE_MS = 14 * 24 * 60 * 60 * 1000;
export const BOT_DETAIL_GLOBAL_WEIGHT = 0.35;
export const BOT_DETAIL_MIN_ACTIVE_SCORE = 0.05;
export const BOT_DETAIL_MAX_PROMOTED = 5;
export const BOT_DETAIL_MAX_TRACKED_AGENTS = 64;
export const BOT_DETAIL_PRUNE_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
export const BOT_DETAIL_PRUNE_MIN_SCORE = 0.01;
const SCORE_EPSILON = 1e-6;

const ALL_BOT_ACTIONS: readonly BotDetailQuickActionId[] = [
  'voice',
  'search',
  'mute',
  'pin',
  'computer',
  'model',
  'usage',
  'context',
  'compact',
  'persona',
  'files',
  'skills',
  'memory',
  'routines',
  'tools',
  'notifications',
];

const GROUP_ACTIONS: readonly BotDetailQuickActionId[] = [
  'search',
  'mute',
  'pin',
  'members',
  'persona',
  'files',
  'skills',
  'memory',
  'routines',
  'tools',
  'notifications',
];

export function isInPlaceToggleQuickAction(id: BotDetailQuickActionId): boolean {
  return id === 'mute' || id === 'pin';
}

export function getEligibleBotDetailQuickActions(isGroup: boolean): readonly BotDetailQuickActionId[] {
  return isGroup ? GROUP_ACTIONS : ALL_BOT_ACTIONS;
}

export function getDefaultBotDetailQuickActions(isGroup: boolean): readonly BotDetailQuickActionId[] {
  return isGroup ? ['search', 'mute', 'pin'] : ['voice', 'search', 'mute', 'pin', 'computer'];
}

export function getEssentialBotDetailQuickActions(isGroup: boolean): readonly BotDetailQuickActionId[] {
  return isGroup ? ['search', 'mute', 'pin'] : ['voice', 'search', 'mute', 'pin'];
}

export function emptyBotDetailQuickActionUsage(): BotDetailQuickActionUsageState {
  return { global: {}, byAgent: {} };
}

export function effectiveQuickActionScore(
  record: BotDetailActionUsageRecord | undefined,
  nowMs: number,
): number {
  if (!record || !Number.isFinite(record.decayedCount) || record.decayedCount <= 0) {
    return 0;
  }
  const elapsedMs = Math.max(0, nowMs - (Number.isFinite(record.lastUsedAtMs) ? record.lastUsedAtMs : 0));
  return record.decayedCount * Math.pow(0.5, elapsedMs / BOT_DETAIL_HALF_LIFE_MS);
}

function pruneUsageMap(
  map: Record<string, BotDetailActionUsageRecord> | undefined,
  nowMs: number,
): Record<string, BotDetailActionUsageRecord> {
  if (!map || typeof map !== 'object') return {};
  const out: Record<string, BotDetailActionUsageRecord> = {};
  for (const [key, record] of Object.entries(map)) {
    if (!record || typeof record !== 'object') continue;
    const score = effectiveQuickActionScore(record, nowMs);
    const lastMs = Number.isFinite(record.lastUsedAtMs) ? record.lastUsedAtMs : 0;
    const isStale = nowMs - lastMs > BOT_DETAIL_PRUNE_MAX_AGE_MS && score < BOT_DETAIL_PRUNE_MIN_SCORE;
    if (!isStale && Number.isFinite(record.decayedCount) && record.decayedCount > 0) {
      out[key] = {
        decayedCount: record.decayedCount,
        totalCount: Number.isFinite(record.totalCount) ? record.totalCount : 0,
        lastUsedAtMs: lastMs,
      };
    }
  }
  return out;
}

function bumpUsageMap(
  map: Record<string, BotDetailActionUsageRecord> | undefined,
  actionKey: string,
  nowMs: number,
): Record<string, BotDetailActionUsageRecord> {
  const next = pruneUsageMap(map, nowMs);
  const prev = next[actionKey];
  next[actionKey] = {
    decayedCount: effectiveQuickActionScore(prev, nowMs) + 1,
    totalCount: (prev?.totalCount ?? 0) + 1,
    lastUsedAtMs: nowMs,
  };
  return next;
}

export function recordBotDetailQuickActionUsage(
  state: BotDetailQuickActionUsageState,
  agentId: string,
  actionKey: BotDetailQuickActionId,
  nowMs: number = Date.now(),
): BotDetailQuickActionUsageState {
  const nextGlobal = bumpUsageMap(state.global, actionKey, nowMs);
  const cleanAgentId = agentId.trim();

  const prunedByAgent: Record<string, Record<string, BotDetailActionUsageRecord>> = {};
  if (state.byAgent && typeof state.byAgent === 'object') {
    for (const [id, entries] of Object.entries(state.byAgent)) {
      const pruned = pruneUsageMap(entries, nowMs);
      if (Object.keys(pruned).length > 0) {
        prunedByAgent[id] = pruned;
      }
    }
  }

  if (cleanAgentId) {
    prunedByAgent[cleanAgentId] = bumpUsageMap(prunedByAgent[cleanAgentId], actionKey, nowMs);
  }

  const agentIds = Object.keys(prunedByAgent);
  let nextByAgent = prunedByAgent;
  if (agentIds.length > BOT_DETAIL_MAX_TRACKED_AGENTS) {
    const kept = agentIds
      .map((id) => {
        const entries = prunedByAgent[id];
        const vals = entries ? Object.values(entries) : [];
        const maxLast = vals.reduce((acc, rec) => Math.max(acc, rec.lastUsedAtMs), 0);
        return { id, maxLast };
      })
      .sort((a, b) => b.maxLast - a.maxLast)
      .slice(0, BOT_DETAIL_MAX_TRACKED_AGENTS);
    nextByAgent = {};
    for (const item of kept) {
      const entries = prunedByAgent[item.id];
      if (entries) {
        nextByAgent[item.id] = entries;
      }
    }
  }

  return {
    global: nextGlobal,
    byAgent: nextByAgent,
  };
}

export function resolveBotDetailQuickActions(
  state: BotDetailQuickActionUsageState,
  agentId: string,
  isGroup: boolean,
  nowMs: number = Date.now(),
  maxPromoted: number = BOT_DETAIL_MAX_PROMOTED,
): BotDetailQuickActionId[] {
  const eligible = getEligibleBotDetailQuickActions(isGroup);
  const defaults = getDefaultBotDetailQuickActions(isGroup);
  const essentialFallbacks = getEssentialBotDetailQuickActions(isGroup);
  const cleanAgentId = agentId.trim();
  const botMap = cleanAgentId ? state.byAgent?.[cleanAgentId] ?? {} : {};

  const defaultIndex = new Map<BotDetailQuickActionId, number>();
  defaults.forEach((id, idx) => defaultIndex.set(id, idx));
  const eligibleIndex = new Map<BotDetailQuickActionId, number>();
  eligible.forEach((id, idx) => eligibleIndex.set(id, idx));

  const used: Array<{
    action: BotDetailQuickActionId;
    score: number;
    latestMs: number;
    defaultRank: number;
    eligibleRank: number;
  }> = [];

  for (const action of eligible) {
    const botEntry = botMap[action];
    const globalEntry = state.global?.[action];
    const botScore = effectiveQuickActionScore(botEntry, nowMs);
    const globalScore = effectiveQuickActionScore(globalEntry, nowMs);
    const combined = botScore + BOT_DETAIL_GLOBAL_WEIGHT * globalScore;
    if (combined >= BOT_DETAIL_MIN_ACTIVE_SCORE) {
      const latestMs = Math.max(botEntry?.lastUsedAtMs ?? 0, globalEntry?.lastUsedAtMs ?? 0);
      used.push({
        action,
        score: combined,
        latestMs,
        defaultRank: defaultIndex.get(action) ?? Number.MAX_SAFE_INTEGER,
        eligibleRank: eligibleIndex.get(action) ?? Number.MAX_SAFE_INTEGER,
      });
    }
  }

  used.sort((a, b) => {
    const diff = b.score - a.score;
    if (Math.abs(diff) > SCORE_EPSILON) return diff > 0 ? 1 : -1;
    if (a.latestMs !== b.latestMs) return b.latestMs - a.latestMs;
    if (a.defaultRank !== b.defaultRank) return a.defaultRank - b.defaultRank;
    return a.eligibleRank - b.eligibleRank;
  });

  const result: BotDetailQuickActionId[] = [];
  const seen = new Set<BotDetailQuickActionId>();
  for (const item of used.slice(0, maxPromoted)) {
    if (!seen.has(item.action)) {
      seen.add(item.action);
      result.push(item.action);
    }
  }
  if (result.length < defaults.length) {
    for (const action of defaults) {
      if (!seen.has(action)) {
        seen.add(action);
        result.push(action);
      }
    }
  }
  for (const action of essentialFallbacks) {
    if (!seen.has(action)) {
      seen.add(action);
      result.push(action);
    }
  }
  return result;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function loadBotDetailQuickActionUsage(
  storage?: StorageLike | null,
): BotDetailQuickActionUsageState {
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) return emptyBotDetailQuickActionUsage();
  try {
    const raw = target.getItem(BOT_DETAIL_QUICK_ACTIONS_STORAGE_KEY);
    if (!raw) return emptyBotDetailQuickActionUsage();
    const parsed = JSON.parse(raw) as Partial<BotDetailQuickActionUsageState>;
    if (!parsed || typeof parsed !== 'object') return emptyBotDetailQuickActionUsage();
    return {
      global: parsed.global && typeof parsed.global === 'object' ? parsed.global : {},
      byAgent: parsed.byAgent && typeof parsed.byAgent === 'object' ? parsed.byAgent : {},
    };
  } catch {
    return emptyBotDetailQuickActionUsage();
  }
}

export function saveBotDetailQuickActionUsage(
  state: BotDetailQuickActionUsageState,
  storage?: StorageLike | null,
): void {
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) return;
  try {
    target.setItem(BOT_DETAIL_QUICK_ACTIONS_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota or private browsing storage failures.
  }
}

export function resolveStoredBotDetailQuickActions(
  agentId: string,
  isGroup: boolean,
  storage?: StorageLike | null,
  nowMs: number = Date.now(),
): BotDetailQuickActionId[] {
  return resolveBotDetailQuickActions(
    loadBotDetailQuickActionUsage(storage),
    agentId,
    isGroup,
    nowMs,
  );
}

export function recordStoredBotDetailQuickAction(
  agentId: string,
  isGroup: boolean,
  action: BotDetailQuickActionId,
  storage?: StorageLike | null,
  nowMs: number = Date.now(),
): BotDetailQuickActionId[] {
  const next = recordBotDetailQuickActionUsage(
    loadBotDetailQuickActionUsage(storage),
    agentId,
    action,
    nowMs,
  );
  saveBotDetailQuickActionUsage(next, storage);
  return resolveBotDetailQuickActions(next, agentId, isGroup, nowMs);
}
