import type { HostDatabase } from '../../storage/db.js';
import { buildUsageReport, type UsagePriceResolver } from '../../storage/usage.js';
import { safeJsonParse } from '../../storage/db-helpers.js';
import { uuid } from '../../util/ids.js';

export type DiagnosticScope =
  | 'usage:read'
  | 'perf:read'
  | 'cache:read'
  | 'health:read'
  | 'reports:read';

export type DiagnosticGrantPreset =
  | 'none'
  | 'usage_readonly'
  | 'perf_readonly'
  | 'full_readonly'
  | 'custom';

export type DiagnosticPolicySource = 'explicit' | 'admin_default' | 'none';

export const ADMIN_DEFAULT_DIAGNOSTIC_SCOPES: readonly DiagnosticScope[] = [
  'usage:read',
  'perf:read',
  'cache:read',
];

export interface DiagnosticCallerContext {
  userId?: string | null;
  conversationAgentId?: string | null;
  role?: string | null;
  automationRun?: unknown;
  isGroup?: boolean | null;
  isSharedAccess?: boolean | null;
  isProactive?: boolean | null;
  peerDelegation?: boolean | null;
  isWorker?: boolean | null;
  activeScenario?: string | null;
  nowMs?: number;
}

export const DIAGNOSTIC_SCOPE_LIST: readonly DiagnosticScope[] = [
  'usage:read',
  'perf:read',
  'cache:read',
  'health:read',
  'reports:read',
];

const VALID_SCOPE_SET = new Set<string>(DIAGNOSTIC_SCOPE_LIST);

export const DIAGNOSTIC_GRANT_PRESETS: Record<
  Exclude<DiagnosticGrantPreset, 'custom'>,
  {
    id: Exclude<DiagnosticGrantPreset, 'custom'>;
    labelZh: string;
    labelEn: string;
    scopes: readonly DiagnosticScope[];
    defaultTtlSec: number | null;
  }
> = {
  none: {
    id: 'none',
    labelZh: '未授权',
    labelEn: 'None',
    scopes: [],
    defaultTtlSec: null,
  },
  usage_readonly: {
    id: 'usage_readonly',
    labelZh: '只读用量诊断',
    labelEn: 'Usage Read-Only',
    scopes: ['usage:read'],
    defaultTtlSec: 24 * 3600,
  },
  perf_readonly: {
    id: 'perf_readonly',
    labelZh: '用量与延迟/缓存只读诊断',
    labelEn: 'Usage + Latency & Cache Read-Only',
    scopes: ['usage:read', 'perf:read', 'cache:read'],
    defaultTtlSec: 24 * 3600,
  },
  full_readonly: {
    id: 'full_readonly',
    labelZh: '全量只读自我诊断',
    labelEn: 'Full Diagnostics Read-Only',
    scopes: ['usage:read', 'perf:read', 'cache:read', 'health:read', 'reports:read'],
    defaultTtlSec: 7 * 24 * 3600,
  },
};

export const DIAGNOSTIC_TOOL_REQUIRED_SCOPES: Readonly<Record<string, readonly DiagnosticScope[]>> = {
  DiagnoseUsage: ['usage:read'],
  DiagnoseLatencyAndCache: ['perf:read', 'cache:read'],
  DiagnoseSystemHealth: ['health:read'],
};

export function isDiagnosticToolName(toolName: string): boolean {
  return Object.prototype.hasOwnProperty.call(DIAGNOSTIC_TOOL_REQUIRED_SCOPES, toolName);
}

export type DiagnosticGrantStatus = 'active' | 'expired' | 'revoked' | 'none';

export interface DiagnosticGrantRecord {
  id: string;
  agentId: string;
  ownerUserId: string;
  preset: DiagnosticGrantPreset;
  scopes: DiagnosticScope[];
  allowedScenarios: string[] | null;
  allowCrossScenario: boolean;
  grantedByUserId: string;
  note: string;
  expiresAtMs: number | null;
  revokedAtMs: number | null;
  revokedByUserId: string | null;
  createdAtMs: number;
  updatedAtMs: number;
  status: DiagnosticGrantStatus;
}

function normalizeScopes(raw: unknown): DiagnosticScope[] {
  if (!Array.isArray(raw)) return [];
  const out: DiagnosticScope[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!VALID_SCOPE_SET.has(trimmed) || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed as DiagnosticScope);
  }
  return out;
}

function normalizeScenarios(raw: unknown): string[] | null {
  if (raw === null || raw === undefined) return null;
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out.length > 0 ? out : null;
}

export function resolveGrantStatus(
  row: { revokedAtMs: number | null; expiresAtMs: number | null; scopes: readonly DiagnosticScope[] },
  nowMs = Date.now(),
): DiagnosticGrantStatus {
  if (row.revokedAtMs !== null) return 'revoked';
  if (row.expiresAtMs !== null && nowMs >= row.expiresAtMs) return 'expired';
  if (row.scopes.length === 0) return 'none';
  return 'active';
}

function mapGrantRow(r: Record<string, unknown>, nowMs = Date.now()): DiagnosticGrantRecord {
  const scopes = normalizeScopes(safeJsonParse<unknown>(String(r.scopes_json ?? '[]'), []));
  const allowedScenarios =
    r.allowed_scenarios_json !== null && r.allowed_scenarios_json !== undefined
      ? normalizeScenarios(safeJsonParse<unknown>(String(r.allowed_scenarios_json), null))
      : null;
  const expiresAtMs =
    r.expires_at_ms !== null && r.expires_at_ms !== undefined && Number.isFinite(Number(r.expires_at_ms))
      ? Number(r.expires_at_ms)
      : null;
  const revokedAtMs =
    r.revoked_at_ms !== null && r.revoked_at_ms !== undefined && Number.isFinite(Number(r.revoked_at_ms))
      ? Number(r.revoked_at_ms)
      : null;
  const rawPreset = String(r.preset || 'custom');
  const preset: DiagnosticGrantPreset =
    rawPreset === 'none' ||
    rawPreset === 'usage_readonly' ||
    rawPreset === 'perf_readonly' ||
    rawPreset === 'full_readonly' ||
    rawPreset === 'custom'
      ? rawPreset
      : 'custom';
  return {
    id: String(r.id),
    agentId: String(r.agent_id),
    ownerUserId: String(r.owner_user_id),
    preset,
    scopes,
    allowedScenarios,
    allowCrossScenario: Boolean(r.allow_cross_scenario),
    grantedByUserId: String(r.granted_by_user_id),
    note: String(r.note ?? ''),
    expiresAtMs,
    revokedAtMs,
    revokedByUserId: r.revoked_by_user_id ? String(r.revoked_by_user_id) : null,
    createdAtMs: Number(r.created_at_ms),
    updatedAtMs: Number(r.updated_at_ms),
    status: resolveGrantStatus({ revokedAtMs, expiresAtMs, scopes }, nowMs),
  };
}

function hasDiagnosticGrantsTable(db: HostDatabase): boolean {
  try {
    const row = db.db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'diagnostic_grants'")
      .get();
    return Boolean(row);
  } catch {
    return false;
  }
}

export function getLatestDiagnosticGrant(
  db: HostDatabase,
  agentId: string,
  nowMs = Date.now(),
): DiagnosticGrantRecord | null {
  if (!hasDiagnosticGrantsTable(db)) return null;
  const row = db.db
    .prepare(
      `SELECT * FROM diagnostic_grants
       WHERE agent_id = ?
       ORDER BY created_at_ms DESC, rowid DESC
       LIMIT 1`,
    )
    .get(agentId) as Record<string, unknown> | undefined;
  return row ? mapGrantRow(row, nowMs) : null;
}

export function getActiveDiagnosticGrant(
  db: HostDatabase,
  agentId: string,
  nowMs = Date.now(),
): DiagnosticGrantRecord | null {
  const latest = getLatestDiagnosticGrant(db, agentId, nowMs);
  if (!latest || latest.status !== 'active') return null;
  return latest;
}

export function getActiveDiagnosticScopesKey(
  db: HostDatabase,
  agentId: string,
  ctxOrNowMs?: DiagnosticCallerContext | number,
  nowMsArg?: number,
): string {
  const ctx: DiagnosticCallerContext =
    typeof ctxOrNowMs === 'number'
      ? { nowMs: ctxOrNowMs }
      : { ...(ctxOrNowMs ?? {}), ...(nowMsArg !== undefined ? { nowMs: nowMsArg } : {}) };
  const policy = resolveEffectiveDiagnosticPolicy(db, { agentId, ...ctx });
  if (policy.status !== 'active' || !policy.grant) {
    return 'denied';
  }
  const scenarios = policy.grant.allowedScenarios ? policy.grant.allowedScenarios.join(',') : '*';
  return `${policy.source}:${policy.grant.id}:${policy.grant.scopes.join(',')}:${scenarios}:${policy.grant.allowCrossScenario ? 1 : 0}:${policy.scopedUserId ?? ''}`;
}

export function listDiagnosticGrants(
  db: HostDatabase,
  opts?: { agentId?: string; includeRevoked?: boolean; nowMs?: number },
): DiagnosticGrantRecord[] {
  if (!hasDiagnosticGrantsTable(db)) return [];
  const nowMs = opts?.nowMs ?? Date.now();
  const rows = (
    opts?.agentId
      ? db.db
          .prepare('SELECT * FROM diagnostic_grants WHERE agent_id = ? ORDER BY updated_at_ms DESC, rowid DESC')
          .all(opts.agentId)
      : db.db
          .prepare('SELECT * FROM diagnostic_grants ORDER BY updated_at_ms DESC, rowid DESC LIMIT 200')
          .all()
  ) as Record<string, unknown>[];
  const mapped = rows.map((r) => mapGrantRow(r, nowMs));
  return opts?.includeRevoked === false ? mapped.filter((g) => g.revokedAtMs === null) : mapped;
}

export function upsertDiagnosticGrant(
  db: HostDatabase,
  params: {
    agentId: string;
    grantedByUserId: string;
    preset?: DiagnosticGrantPreset;
    scopes?: readonly string[];
    allowedScenarios?: readonly string[] | null;
    allowCrossScenario?: boolean;
    expiresInSec?: number | null;
    expiresAtMs?: number | null;
    note?: string;
    remoteIp?: string | null;
    nowMs?: number;
  },
): DiagnosticGrantRecord {
  const agent = db.getAgentRecord(params.agentId);
  if (!agent) {
    throw new Error(`Agent not found: ${params.agentId}`);
  }
  const nowMs = params.nowMs ?? Date.now();
  const presetInput = params.preset ?? 'usage_readonly';
  let scopes: DiagnosticScope[];
  let preset: DiagnosticGrantPreset = presetInput;
  if (presetInput !== 'custom' && Object.prototype.hasOwnProperty.call(DIAGNOSTIC_GRANT_PRESETS, presetInput)) {
    const def = DIAGNOSTIC_GRANT_PRESETS[presetInput];
    scopes = params.scopes ? normalizeScopes(params.scopes) : [...def.scopes];
    if (params.scopes && scopes.join(',') !== def.scopes.join(',')) {
      preset = 'custom';
    }
  } else {
    preset = 'custom';
    scopes = normalizeScopes(params.scopes ?? []);
  }

  let expiresAtMs: number | null = null;
  if (typeof params.expiresAtMs === 'number' && Number.isFinite(params.expiresAtMs) && params.expiresAtMs > 0) {
    expiresAtMs = Math.floor(params.expiresAtMs);
  } else if (typeof params.expiresInSec === 'number' && Number.isFinite(params.expiresInSec) && params.expiresInSec > 0) {
    expiresAtMs = nowMs + Math.floor(params.expiresInSec * 1000);
  } else if (params.expiresInSec === undefined && params.expiresAtMs === undefined && preset !== 'custom' && preset !== 'none') {
    const defaultTtl = DIAGNOSTIC_GRANT_PRESETS[preset].defaultTtlSec;
    if (defaultTtl) expiresAtMs = nowMs + defaultTtl * 1000;
  }

  const allowedScenarios = normalizeScenarios(params.allowedScenarios);
  const allowCrossScenario = Boolean(params.allowCrossScenario);
  const note = typeof params.note === 'string' ? params.note.trim().slice(0, 240) : '';
  const id = `dgrant-${uuid().slice(0, 12)}`;

  db.db.transaction(() => {
    // Supersede any existing non-revoked grants for this Bot so only one latest active policy exists.
    db.db
      .prepare(
        `UPDATE diagnostic_grants
         SET revoked_at_ms = ?, revoked_by_user_id = ?, updated_at_ms = ?
         WHERE agent_id = ? AND revoked_at_ms IS NULL`,
      )
      .run(nowMs, params.grantedByUserId, nowMs, params.agentId);

    if (preset === 'none' || scopes.length === 0) {
      db.db
        .prepare(
          `INSERT INTO diagnostic_grants
           (id, agent_id, owner_user_id, preset, scopes_json, allowed_scenarios_json, allow_cross_scenario,
            granted_by_user_id, note, expires_at_ms, revoked_at_ms, revoked_by_user_id, created_at_ms, updated_at_ms)
           VALUES (?, ?, ?, 'none', '[]', ?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
        )
        .run(
          id,
          params.agentId,
          agent.ownerUserId,
          allowedScenarios ? JSON.stringify(allowedScenarios) : null,
          allowCrossScenario ? 1 : 0,
          params.grantedByUserId,
          note,
          nowMs,
          params.grantedByUserId,
          nowMs,
          nowMs,
        );
    } else {
      db.db
        .prepare(
          `INSERT INTO diagnostic_grants
           (id, agent_id, owner_user_id, preset, scopes_json, allowed_scenarios_json, allow_cross_scenario,
            granted_by_user_id, note, expires_at_ms, revoked_at_ms, revoked_by_user_id, created_at_ms, updated_at_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
        )
        .run(
          id,
          params.agentId,
          agent.ownerUserId,
          preset,
          JSON.stringify(scopes),
          allowedScenarios ? JSON.stringify(allowedScenarios) : null,
          allowCrossScenario ? 1 : 0,
          params.grantedByUserId,
          note,
          expiresAtMs,
          nowMs,
          nowMs,
        );
    }
  })();

  db.recordSecurityAudit({
    eventType: preset === 'none' || scopes.length === 0 ? 'diagnostic_grant_cleared' : 'diagnostic_grant_saved',
    actorUserId: params.grantedByUserId,
    targetId: params.agentId,
    remoteIp: params.remoteIp ?? null,
    outcome: 'allowed',
    detail: {
      grantId: id,
      preset,
      scopes,
      allowedScenarios,
      allowCrossScenario,
      expiresAtMs,
    },
  });

  return getLatestDiagnosticGrant(db, params.agentId, nowMs)!;
}

export function revokeDiagnosticGrant(
  db: HostDatabase,
  params: {
    agentId: string;
    revokedByUserId: string;
    reason?: string;
    remoteIp?: string | null;
    nowMs?: number;
  },
): { ok: boolean; revokedCount: number; latest: DiagnosticGrantRecord | null } {
  const nowMs = params.nowMs ?? Date.now();
  const reason = typeof params.reason === 'string' ? params.reason.trim().slice(0, 200) : '';
  let revokedCount = 0;
  let persistedDisable = false;

  db.db.transaction(() => {
    const res = db.db
      .prepare(
        `UPDATE diagnostic_grants
         SET revoked_at_ms = ?, revoked_by_user_id = ?, updated_at_ms = ?
         WHERE agent_id = ? AND revoked_at_ms IS NULL`,
      )
      .run(nowMs, params.revokedByUserId, nowMs, params.agentId);
    revokedCount = res.changes;

    // Even if no explicit grant record existed previously, persist a revoked 'none'
    // record so default admin diagnostic access stays permanently disabled for this Bot.
    if (revokedCount === 0 && hasDiagnosticGrantsTable(db)) {
      const existing = getLatestDiagnosticGrant(db, params.agentId, nowMs);
      if (!existing) {
        const agent = db.getAgentRecord(params.agentId);
        if (agent) {
          const id = `dgrant-${uuid().slice(0, 12)}`;
          db.db
            .prepare(
              `INSERT INTO diagnostic_grants
               (id, agent_id, owner_user_id, preset, scopes_json, allowed_scenarios_json, allow_cross_scenario,
                granted_by_user_id, note, expires_at_ms, revoked_at_ms, revoked_by_user_id, created_at_ms, updated_at_ms)
               VALUES (?, ?, ?, 'none', '[]', NULL, 0, ?, ?, NULL, ?, ?, ?, ?)`,
            )
            .run(
              id,
              params.agentId,
              agent.ownerUserId,
              params.revokedByUserId,
              reason || 'Disabled default diagnostic access',
              nowMs,
              params.revokedByUserId,
              nowMs,
              nowMs,
            );
          persistedDisable = true;
        }
      }
    }
  })();

  db.recordSecurityAudit({
    eventType: 'diagnostic_grant_revoked',
    actorUserId: params.revokedByUserId,
    targetId: params.agentId,
    remoteIp: params.remoteIp ?? null,
    outcome: 'allowed',
    detail: {
      revokedCount,
      persistedDisable,
      reason,
    },
  });

  return {
    ok: true,
    revokedCount,
    latest: getLatestDiagnosticGrant(db, params.agentId, nowMs),
  };
}

export type DiagnosticDenialCode =
  | 'cross_bot_denied'
  | 'cross_user_denied'
  | 'unknown_identity'
  | 'owner_mismatch'
  | 'no_grant'
  | 'grant_revoked'
  | 'grant_expired'
  | 'insufficient_scope'
  | 'cross_scenario_denied'
  | 'scenario_not_allowed'
  | 'tool_denied';

export interface EffectiveDiagnosticPolicyResolution {
  source: DiagnosticPolicySource;
  status: DiagnosticGrantStatus;
  grant: DiagnosticGrantRecord | null;
  scopedUserId: string | null;
  denialCode?: DiagnosticDenialCode;
  denialReason?: string;
}

export interface EffectiveDiagnosticPolicyView {
  source: DiagnosticPolicySource;
  status: DiagnosticGrantStatus;
  scopes: DiagnosticScope[];
  preset: DiagnosticGrantPreset;
  defaultApplied: boolean;
  explicitRecordExists: boolean;
  canDisablePersistently: boolean;
  allowedScenarios: string[] | null;
  allowCrossScenario: boolean;
  isGroup: boolean;
  denialCode?: DiagnosticDenialCode;
  denialReason?: string;
}

function buildAdminDefaultSyntheticGrant(
  agentId: string,
  ownerUserId: string,
  nowMs: number,
): DiagnosticGrantRecord {
  return {
    id: 'default:admin-1on1',
    agentId,
    ownerUserId,
    preset: 'perf_readonly',
    scopes: [...ADMIN_DEFAULT_DIAGNOSTIC_SCOPES],
    allowedScenarios: null,
    allowCrossScenario: false,
    grantedByUserId: 'system:admin-default',
    note: 'Default read-only usage/latency/cache diagnostics for admin owner 1:1 chat',
    expiresAtMs: null,
    revokedAtMs: null,
    revokedByUserId: null,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
    status: 'active',
  };
}

const lightMetaStmtCache = new WeakMap<
  object,
  {
    getUser: { get: (id: string) => { id: string; role: string } | undefined };
    getAgent: { get: (id: string) => { id: string; owner_user_id: string; is_group: number } | undefined };
  }
>();

function readLightUserMeta(
  db: HostDatabase,
  userId: string,
): { id: string; role: 'admin' | 'member' } | null {
  const sqlite = db?.db as { prepare?: (sql: string) => { get: (id: string) => unknown } } | undefined;
  if (sqlite && typeof sqlite.prepare === 'function') {
    let cached = lightMetaStmtCache.get(sqlite);
    if (!cached) {
      cached = {
        getUser: sqlite.prepare('SELECT id, role FROM users WHERE id = ? LIMIT 1') as {
          get: (id: string) => { id: string; role: string } | undefined;
        },
        getAgent: sqlite.prepare('SELECT id, owner_user_id, is_group FROM agents WHERE id = ? LIMIT 1') as {
          get: (id: string) => { id: string; owner_user_id: string; is_group: number } | undefined;
        },
      };
      lightMetaStmtCache.set(sqlite, cached);
    }
    try {
      const row = cached.getUser.get(userId);
      if (!row) return null;
      return { id: String(row.id), role: row.role === 'admin' ? 'admin' : 'member' };
    } catch {
      // fall through to repository helper on partial test doubles
    }
  }
  const full = typeof db.getUserById === 'function' ? db.getUserById(userId) : null;
  return full ? { id: full.id, role: full.role === 'admin' ? 'admin' : 'member' } : null;
}

function readLightAgentMeta(
  db: HostDatabase,
  agentId: string,
): { id: string; ownerUserId: string; isGroup: boolean } | null {
  const sqlite = db?.db as { prepare?: (sql: string) => { get: (id: string) => unknown } } | undefined;
  if (sqlite && typeof sqlite.prepare === 'function') {
    let cached = lightMetaStmtCache.get(sqlite);
    if (!cached) {
      cached = {
        getUser: sqlite.prepare('SELECT id, role FROM users WHERE id = ? LIMIT 1') as {
          get: (id: string) => { id: string; role: string } | undefined;
        },
        getAgent: sqlite.prepare('SELECT id, owner_user_id, is_group FROM agents WHERE id = ? LIMIT 1') as {
          get: (id: string) => { id: string; owner_user_id: string; is_group: number } | undefined;
        },
      };
      lightMetaStmtCache.set(sqlite, cached);
    }
    try {
      const row = cached.getAgent.get(agentId);
      if (!row) return null;
      return {
        id: String(row.id),
        ownerUserId: String(row.owner_user_id),
        isGroup: Boolean(row.is_group),
      };
    } catch {
      // fall through to repository helper on partial test doubles
    }
  }
  const full = typeof db.getAgentRecord === 'function' ? db.getAgentRecord(agentId) : null;
  return full ? { id: full.id, ownerUserId: full.ownerUserId, isGroup: Boolean(full.isGroup) } : null;
}

export function resolveEffectiveDiagnosticPolicy(
  db: HostDatabase,
  params: { agentId: string } & DiagnosticCallerContext,
): EffectiveDiagnosticPolicyResolution {
  const nowMs = params.nowMs ?? Date.now();
  const agent = readLightAgentMeta(db, params.agentId);
  const callerUserId = typeof params.userId === 'string' ? params.userId.trim() : '';
  const callerUser = callerUserId ? readLightUserMeta(db, callerUserId) : null;

  const latest = getLatestDiagnosticGrant(db, params.agentId, nowMs);
  if (latest) {
    if (!callerUser) {
      return {
        source: 'explicit',
        status: 'none',
        grant: latest,
        scopedUserId: null,
        denialCode: 'unknown_identity',
        denialReason: 'Caller identity could not be verified',
      };
    }
    if (!agent || agent.ownerUserId !== callerUser.id) {
      return {
        source: 'explicit',
        status: 'none',
        grant: latest,
        scopedUserId: null,
        denialCode: 'owner_mismatch',
        denialReason: 'Bot does not belong to the calling user',
      };
    }
    if (latest.status === 'revoked') {
      return {
        source: 'explicit',
        status: 'revoked',
        grant: latest,
        scopedUserId: callerUser.id,
        denialCode: 'grant_revoked',
        denialReason: `Diagnostic grant for bot "${params.agentId}" has been revoked`,
      };
    }
    if (latest.status === 'expired') {
      return {
        source: 'explicit',
        status: 'expired',
        grant: latest,
        scopedUserId: callerUser.id,
        denialCode: 'grant_expired',
        denialReason: `Diagnostic grant for bot "${params.agentId}" has expired`,
      };
    }
    if (latest.status !== 'active') {
      return {
        source: 'explicit',
        status: 'none',
        grant: latest,
        scopedUserId: callerUser.id,
        denialCode: 'no_grant',
        denialReason: `Diagnostic grant for bot "${params.agentId}" is inactive`,
      };
    }
    return {
      source: 'explicit',
      status: 'active',
      grant: latest,
      scopedUserId: callerUser.id,
    };
  }

  // No explicit policy row exists in diagnostic_grants -> fail-closed default policy.
  // ONLY allow when server DB confirms caller is an active admin owner of a non-group Bot
  // executing inside a direct 1:1 private conversation with that same Bot in scenario === 'chat'.
  if (!callerUser) {
    return {
      source: 'none',
      status: 'none',
      grant: null,
      scopedUserId: null,
      denialCode: 'unknown_identity',
      denialReason: 'Default diagnostic access denied: caller identity is unknown',
    };
  }
  if (!agent || agent.ownerUserId !== callerUser.id) {
    return {
      source: 'none',
      status: 'none',
      grant: null,
      scopedUserId: null,
      denialCode: 'owner_mismatch',
      denialReason: 'Bot does not belong to the calling user',
    };
  }
  if (callerUser.role !== 'admin') {
    return {
      source: 'none',
      status: 'none',
      grant: null,
      scopedUserId: null,
      denialCode: 'no_grant',
      denialReason: `Default diagnostic access requires an active admin owner (bot "${params.agentId}")`,
    };
  }
  const convId =
    typeof params.conversationAgentId === 'string' ? params.conversationAgentId.trim() : '';
  if (!convId || convId !== agent.id) {
    return {
      source: 'none',
      status: 'none',
      grant: null,
      scopedUserId: null,
      denialCode: 'no_grant',
      denialReason: convId
        ? 'Default diagnostic access is restricted to direct 1:1 private chats with the Bot'
        : 'Default diagnostic access denied: conversationAgentId is missing for 1:1 verification',
    };
  }
  const conv = readLightAgentMeta(db, convId);
  if (agent.isGroup || !conv || conv.isGroup || conv.ownerUserId !== callerUser.id || params.isGroup !== false) {
    return {
      source: 'none',
      status: 'none',
      grant: null,
      scopedUserId: null,
      denialCode: 'no_grant',
      denialReason: 'Default diagnostic access requires verified non-group 1:1 private chat',
    };
  }
  if (params.isSharedAccess === true || params.peerDelegation === true || params.isWorker === true) {
    return {
      source: 'none',
      status: 'none',
      grant: null,
      scopedUserId: null,
      denialCode: 'no_grant',
      denialReason: 'Default diagnostic access is disabled for shared, peer-delegated, or worker execution',
    };
  }
  const normalizedRole = typeof params.role === 'string' ? params.role.trim() : '';
  if (
    (normalizedRole && normalizedRole !== 'parent') ||
    (params.automationRun !== undefined && params.automationRun !== null)
  ) {
    return {
      source: 'none',
      status: 'none',
      grant: null,
      scopedUserId: null,
      denialCode: 'no_grant',
      denialReason: 'Default diagnostic access is disabled outside standard 1:1 parent chat turns',
    };
  }
  if (params.isProactive === true) {
    return {
      source: 'none',
      status: 'none',
      grant: null,
      scopedUserId: null,
      denialCode: 'no_grant',
      denialReason: 'Default diagnostic access is disabled in unsolicited proactive turns',
    };
  }
  const activeScenario =
    typeof params.activeScenario === 'string' ? params.activeScenario.trim() : '';
  if (activeScenario !== 'chat') {
    return {
      source: 'none',
      status: 'none',
      grant: null,
      scopedUserId: null,
      denialCode: 'no_grant',
      denialReason: activeScenario
        ? `Default diagnostic access is disabled in non-chat scenario "${activeScenario}"`
        : 'Default diagnostic access denied: active scenario is missing or unknown',
    };
  }

  return {
    source: 'admin_default',
    status: 'active',
    grant: buildAdminDefaultSyntheticGrant(agent.id, callerUser.id, nowMs),
    scopedUserId: callerUser.id,
  };
}

/**
 * Admin-UI-only policy preview helper. Evaluates explicit grants or previews the
 * admin 1:1 private chat default strictly for management UI display without
 * altering runtime execution authorization (`resolveEffectiveDiagnosticPolicy`).
 */
export function previewEffectiveDiagnosticPolicyForAdmin(
  db: HostDatabase,
  agentId: string,
  requesterUserId?: string | null,
  nowMs = Date.now(),
): EffectiveDiagnosticPolicyView {
  const agent = readLightAgentMeta(db, agentId);
  const callerUserId = typeof requesterUserId === 'string' ? requesterUserId.trim() : '';
  const callerUser = callerUserId ? readLightUserMeta(db, callerUserId) : null;
  const latest = getLatestDiagnosticGrant(db, agentId, nowMs);

  if (latest) {
    if (!callerUser) {
      return {
        source: 'explicit',
        status: 'none',
        scopes: [],
        preset: latest.preset,
        defaultApplied: false,
        explicitRecordExists: true,
        canDisablePersistently: false,
        allowedScenarios: latest.allowedScenarios ? [...latest.allowedScenarios] : null,
        allowCrossScenario: Boolean(latest.allowCrossScenario),
        isGroup: Boolean(agent?.isGroup),
        denialCode: 'unknown_identity',
        denialReason: 'Caller identity could not be verified',
      };
    }
    if (!agent || agent.ownerUserId !== callerUser.id) {
      return {
        source: 'explicit',
        status: 'none',
        scopes: [],
        preset: latest.preset,
        defaultApplied: false,
        explicitRecordExists: true,
        canDisablePersistently: false,
        allowedScenarios: latest.allowedScenarios ? [...latest.allowedScenarios] : null,
        allowCrossScenario: Boolean(latest.allowCrossScenario),
        isGroup: Boolean(agent?.isGroup),
        denialCode: 'owner_mismatch',
        denialReason: 'Bot does not belong to the calling user',
      };
    }
    const active = latest.status === 'active';
    return {
      source: 'explicit',
      status: latest.status,
      scopes: active ? [...latest.scopes] : [],
      preset: latest.preset,
      defaultApplied: false,
      explicitRecordExists: true,
      canDisablePersistently: active,
      allowedScenarios: latest.allowedScenarios ? [...latest.allowedScenarios] : null,
      allowCrossScenario: Boolean(latest.allowCrossScenario),
      isGroup: Boolean(agent.isGroup),
      ...(latest.status === 'revoked'
        ? {
            denialCode: 'grant_revoked' as const,
            denialReason: `Diagnostic grant for bot "${agentId}" has been revoked`,
          }
        : latest.status === 'expired'
          ? {
              denialCode: 'grant_expired' as const,
              denialReason: `Diagnostic grant for bot "${agentId}" has expired`,
            }
          : latest.status !== 'active'
            ? {
                denialCode: 'no_grant' as const,
                denialReason: `Diagnostic grant for bot "${agentId}" is inactive`,
              }
            : {}),
    };
  }

  if (!callerUser) {
    return {
      source: 'none',
      status: 'none',
      scopes: [],
      preset: 'none',
      defaultApplied: false,
      explicitRecordExists: false,
      canDisablePersistently: false,
      allowedScenarios: null,
      allowCrossScenario: false,
      isGroup: Boolean(agent?.isGroup),
      denialCode: 'unknown_identity',
      denialReason: 'Default diagnostic access denied: caller identity is unknown',
    };
  }
  if (!agent || agent.ownerUserId !== callerUser.id) {
    return {
      source: 'none',
      status: 'none',
      scopes: [],
      preset: 'none',
      defaultApplied: false,
      explicitRecordExists: false,
      canDisablePersistently: false,
      allowedScenarios: null,
      allowCrossScenario: false,
      isGroup: Boolean(agent?.isGroup),
      denialCode: 'owner_mismatch',
      denialReason: 'Bot does not belong to the calling user',
    };
  }
  if (callerUser.role !== 'admin') {
    return {
      source: 'none',
      status: 'none',
      scopes: [],
      preset: 'none',
      defaultApplied: false,
      explicitRecordExists: false,
      canDisablePersistently: false,
      allowedScenarios: null,
      allowCrossScenario: false,
      isGroup: Boolean(agent.isGroup),
      denialCode: 'no_grant',
      denialReason: `Default diagnostic access requires an active admin owner (bot "${agentId}")`,
    };
  }
  if (agent.isGroup) {
    return {
      source: 'none',
      status: 'none',
      scopes: [],
      preset: 'none',
      defaultApplied: false,
      explicitRecordExists: false,
      canDisablePersistently: false,
      allowedScenarios: null,
      allowCrossScenario: false,
      isGroup: true,
      denialCode: 'no_grant',
      denialReason: 'Default diagnostic access is disabled in group chats',
    };
  }

  return {
    source: 'admin_default',
    status: 'active',
    scopes: [...ADMIN_DEFAULT_DIAGNOSTIC_SCOPES],
    preset: 'perf_readonly',
    defaultApplied: true,
    explicitRecordExists: false,
    canDisablePersistently: true,
    allowedScenarios: null,
    allowCrossScenario: false,
    isGroup: false,
  };
}

export function getEffectiveDiagnosticPolicyView(
  db: HostDatabase,
  agentId: string,
  requesterUserId?: string | null,
  nowMs = Date.now(),
): EffectiveDiagnosticPolicyView {
  return previewEffectiveDiagnosticPolicyForAdmin(db, agentId, requesterUserId, nowMs);
}

export function authorizeDiagnosticToolListing(
  db: HostDatabase,
  agentId: string,
  toolName: string,
  ctxOrNowMs?: DiagnosticCallerContext | number,
  nowMsArg?: number,
): boolean {
  const required = DIAGNOSTIC_TOOL_REQUIRED_SCOPES[toolName];
  if (!required || required.length === 0) return false;
  const ctx: DiagnosticCallerContext =
    typeof ctxOrNowMs === 'number'
      ? { nowMs: ctxOrNowMs }
      : { ...(ctxOrNowMs ?? {}), ...(nowMsArg !== undefined ? { nowMs: nowMsArg } : {}) };
  const policy = resolveEffectiveDiagnosticPolicy(db, { agentId, ...ctx });
  if (policy.status !== 'active' || !policy.grant) return false;
  return required.every((scope) => policy.grant!.scopes.includes(scope));
}

export type DiagnosticAuthDecision =
  | {
      allowed: true;
      grant: DiagnosticGrantRecord;
      policySource: DiagnosticPolicySource;
      scopedAgentId: string;
      scopedUserId: string;
      effectiveScenarios: string[] | null;
      includeNullScenario: boolean;
    }
  | {
      allowed: false;
      code: DiagnosticDenialCode;
      policySource: DiagnosticPolicySource;
      reason: string;
    };

export function authorizeDiagnosticToolCall(
  db: HostDatabase,
  params: {
    agentId: string;
    userId: string;
    toolName: string;
    activeScenario?: string | null;
    requestedScenario?: string | null;
    requestedAgentId?: string | null;
    requestedUserId?: string | null;
    conversationAgentId?: string | null;
    role?: string | null;
    automationRun?: unknown;
    isGroup?: boolean | null;
    isSharedAccess?: boolean | null;
    isProactive?: boolean | null;
    peerDelegation?: boolean | null;
    isWorker?: boolean | null;
    nowMs?: number;
    audit?: boolean;
  },
): DiagnosticAuthDecision {
  const nowMs = params.nowMs ?? Date.now();
  const auditDeny = (
    code: DiagnosticDenialCode,
    reason: string,
    policySource: DiagnosticPolicySource = 'none',
  ): DiagnosticAuthDecision => {
    if (params.audit !== false) {
      db.recordSecurityAudit({
        eventType: 'diagnostic_tool_denied',
        actorUserId: (typeof params.userId === 'string' && params.userId.trim()) ? params.userId.trim() : 'unknown',
        targetId: params.agentId,
        outcome: 'denied',
        detail: {
          toolName: params.toolName,
          code,
          policySource,
          conversationAgentId: params.conversationAgentId ?? null,
          activeScenario: params.activeScenario ?? null,
          requestedScenario: params.requestedScenario ?? null,
          role: params.role ?? null,
          isGroup: params.isGroup ?? null,
          isAutomation: params.role === 'automation' || Boolean(params.automationRun),
          isSharedAccess: Boolean(params.isSharedAccess),
          isWorker: Boolean(params.isWorker),
        },
      });
    }
    return { allowed: false, code, policySource, reason };
  };

  if (params.requestedAgentId && params.requestedAgentId.trim() !== params.agentId) {
    return auditDeny('cross_bot_denied', 'Cross-bot diagnostic access is prohibited');
  }
  if (params.requestedUserId && params.requestedUserId.trim() !== params.userId) {
    return auditDeny('cross_user_denied', 'Cross-user diagnostic access is prohibited');
  }

  const policy = resolveEffectiveDiagnosticPolicy(db, {
    agentId: params.agentId,
    userId: params.userId,
    conversationAgentId: params.conversationAgentId,
    role: params.role,
    automationRun: params.automationRun,
    isGroup: params.isGroup,
    isSharedAccess: params.isSharedAccess,
    isProactive: params.isProactive,
    peerDelegation: params.peerDelegation,
    isWorker: params.isWorker,
    activeScenario: params.activeScenario,
    nowMs,
  });

  if (policy.status !== 'active' || !policy.grant || !policy.scopedUserId) {
    return auditDeny(
      policy.denialCode ?? 'no_grant',
      policy.denialReason ?? `No diagnostic authorization grant for bot "${params.agentId}"`,
      policy.source,
    );
  }

  const grant = policy.grant;
  const required = DIAGNOSTIC_TOOL_REQUIRED_SCOPES[params.toolName] ?? [];
  for (const scope of required) {
    if (!grant.scopes.includes(scope)) {
      return auditDeny(
        'insufficient_scope',
        `Diagnostic grant lacks required scope "${scope}" for ${params.toolName}`,
        policy.source,
      );
    }
  }

  const activeScenario =
    typeof params.activeScenario === 'string' && params.activeScenario.trim()
      ? params.activeScenario.trim()
      : null;
  const requestedScenario =
    typeof params.requestedScenario === 'string' && params.requestedScenario.trim()
      ? params.requestedScenario.trim()
      : null;

  let effectiveScenarios: string[] | null = grant.allowedScenarios ? [...grant.allowedScenarios] : null;

  if (requestedScenario) {
    if (!grant.allowCrossScenario && activeScenario && requestedScenario !== activeScenario) {
      return auditDeny(
        'cross_scenario_denied',
        `Cross-scenario diagnostic access denied (active="${activeScenario}", requested="${requestedScenario}")`,
        policy.source,
      );
    }
    if (effectiveScenarios && !effectiveScenarios.includes(requestedScenario)) {
      return auditDeny(
        'scenario_not_allowed',
        `Scenario "${requestedScenario}" is not included in this bot's diagnostic grant`,
        policy.source,
      );
    }
    effectiveScenarios = [requestedScenario];
  } else if (!grant.allowCrossScenario && activeScenario) {
    if (effectiveScenarios && !effectiveScenarios.includes(activeScenario)) {
      return auditDeny(
        'scenario_not_allowed',
        `Active scenario "${activeScenario}" is not included in this bot's diagnostic grant`,
        policy.source,
      );
    }
    effectiveScenarios = [activeScenario];
  }

  const includeNullScenario =
    policy.source === 'admin_default' &&
    !requestedScenario &&
    activeScenario === 'chat';

  if (params.audit !== false) {
    db.recordSecurityAudit({
      eventType: 'diagnostic_tool_invoked',
      actorUserId: policy.scopedUserId,
      targetId: params.agentId,
      outcome: 'allowed',
      detail: {
        toolName: params.toolName,
        grantId: policy.source === 'explicit' ? grant.id : null,
        policySource: policy.source,
        preset: grant.preset,
        scopes: grant.scopes,
        effectiveScenarios,
      },
    });
  }

  return {
    allowed: true,
    grant,
    policySource: policy.source,
    scopedAgentId: params.agentId,
    scopedUserId: policy.scopedUserId,
    effectiveScenarios,
    includeNullScenario,
  };
}

/**
 * Strictly isolated, aggregated-only usage diagnostic readout for a single Bot + User + Scenario(s).
 * Never runs with admin global scope, never returns raw ledger/event rows, prompts, or secrets.
 */
export function buildBotIsolatedUsageDiagnostic(
  db: HostDatabase,
  params: {
    agentId: string;
    userId: string;
    allowedScenarios: readonly string[] | null;
    includeNullScenario?: boolean;
    range?: string;
    timeZone?: string;
    resolvePrice?: UsagePriceResolver;
  },
) {
  const tz = params.timeZone || db.getHostSettings(params.userId).userTimeZone || 'UTC';
  const range = ['today', '7d', '30d', 'all'].includes(params.range ?? '') ? params.range! : '7d';
  const report = buildUsageReport(db, params.userId, 'member', {
    timeZone: tz,
    range,
    scope: 'self',
    filters: {
      agent: params.agentId,
      user: params.userId,
    },
    allowedScenarios: params.allowedScenarios,
    includeNullScenario: params.includeNullScenario,
    offset: 0,
    limit: 0, // Never materialize raw request rows
    resolvePrice: params.resolvePrice,
  });

  return {
    ok: true,
    isolation: {
      botId: params.agentId,
      userId: params.userId,
      scenarios: params.allowedScenarios ? [...params.allowedScenarios] : 'all_authorized',
      rawDataAccess: false,
    },
    missingDataSemantics: 'null_preserved_never_zero',
    timeZone: report.timeZone,
    range: report.range,
    totals: report.totals,
    previousTotals: report.previousTotals,
    changes: report.changes,
    roleBreakdown: report.roleBreakdown,
    dimensions: {
      model: report.dimensions.model,
      provider: report.dimensions.provider,
      kind: report.dimensions.kind,
      scenario: report.dimensions.scenario,
    },
    buckets: report.buckets.map((b) => ({
      start: b.start,
      requests: b.requests,
      failed: b.failed,
      cancelled: b.cancelled,
      input: b.input,
      output: b.output,
      cached: b.cached,
      uncachedInputTokens: b.uncachedInputTokens,
      cacheHitRate: b.cacheHitRate,
      avgDurationMs: b.avgDurationMs,
      avgTtftMs: b.avgTtftMs,
      ttftCoverage: b.ttftCoverage,
      cost: b.cost,
    })),
  };
}
