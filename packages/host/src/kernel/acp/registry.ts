import os from 'node:os';
import type { HostDatabase } from '../../storage/db.js';
import { AcpAgentConnection } from './client.js';
import {
  ACP_SETTINGS_SCOPE,
  BUILTIN_ACP_PRESETS,
  type AcpAgentPreset,
  type AcpAgentProfile,
  type AcpInitializeResult,
  type AcpSandboxMode,
} from './types.js';

const PROFILE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const VALID_SANDBOX_MODES = new Set<AcpSandboxMode>(['workspace-write', 'read-only', 'none']);

interface StoredAcpAgentsScope {
  profiles?: Record<string, AcpAgentProfile>;
}

function normalizeProfile(idRaw: string, input: Record<string, unknown>): AcpAgentProfile {
  const id = idRaw.trim().toLowerCase();
  if (!PROFILE_ID_RE.test(id)) {
    throw new Error(`Invalid ACP agent profile id "${idRaw}" (use lowercase letters, digits, "-" or "_")`);
  }
  const command = String(input.command ?? '').trim();
  if (!command) {
    throw new Error(`ACP agent profile "${id}" requires a non-empty command`);
  }
  const sandboxRaw = String(input.sandbox ?? 'workspace-write').trim().toLowerCase() as AcpSandboxMode;
  if (!VALID_SANDBOX_MODES.has(sandboxRaw)) {
    throw new Error(`Invalid sandbox mode "${sandboxRaw}" (expected workspace-write, read-only, or none)`);
  }
  const args = Array.isArray(input.args)
    ? input.args.map((a) => String(a))
    : typeof input.args === 'string' && input.args.trim()
      ? input.args.trim().split(/\s+/)
      : [];
  const env: Record<string, string> = {};
  if (input.env && typeof input.env === 'object' && !Array.isArray(input.env)) {
    for (const [k, v] of Object.entries(input.env as Record<string, unknown>)) {
      const key = k.trim();
      if (!key) continue;
      env[key] = String(v ?? '');
    }
  }
  const allowedCwds = Array.isArray(input.allowedCwds)
    ? input.allowedCwds.map((c) => String(c).trim()).filter(Boolean)
    : undefined;
  const timeoutMs =
    typeof input.timeoutMs === 'number' && Number.isFinite(input.timeoutMs) && input.timeoutMs > 0
      ? Math.max(5_000, Math.min(3_600_000, Math.floor(input.timeoutMs)))
      : undefined;

  return {
    id,
    name: String(input.name ?? id).trim() || id,
    command,
    args,
    ...(Object.keys(env).length > 0 ? { env } : {}),
    ...(typeof input.defaultMode === 'string' && input.defaultMode.trim()
      ? { defaultMode: input.defaultMode.trim() }
      : {}),
    ...(typeof input.defaultModel === 'string' && input.defaultModel.trim()
      ? { defaultModel: input.defaultModel.trim() }
      : {}),
    sandbox: sandboxRaw,
    ...(allowedCwds && allowedCwds.length > 0 ? { allowedCwds } : {}),
    injectRokbotMcp: input.injectRokbotMcp !== false,
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    enabled: input.enabled !== false,
    ...(typeof input.presetId === 'string' && input.presetId.trim() ? { presetId: input.presetId.trim() } : {}),
    ...(typeof input.description === 'string' && input.description.trim()
      ? { description: input.description.trim() }
      : {}),
    updatedAtMs: Date.now(),
  };
}

export function readAcpProfilesMap(db: HostDatabase): Record<string, AcpAgentProfile> {
  const row = db.db
    .prepare('SELECT settings_json FROM host_settings WHERE scope = ?')
    .get(ACP_SETTINGS_SCOPE) as { settings_json?: string } | undefined;
  if (!row?.settings_json) return {};
  try {
    const parsed = JSON.parse(row.settings_json) as StoredAcpAgentsScope;
    if (parsed && typeof parsed === 'object' && parsed.profiles && typeof parsed.profiles === 'object') {
      return parsed.profiles;
    }
  } catch {
    // ignore malformed json
  }
  return {};
}

export function hasEnabledAcpAgents(db: HostDatabase): boolean {
  const map = readAcpProfilesMap(db);
  for (const p of Object.values(map)) {
    if (p && p.enabled === true && typeof p.command === 'string' && p.command.trim()) {
      return true;
    }
  }
  return false;
}

export interface AcpProbeResult {
  ok: boolean;
  profileId: string;
  latencyMs: number;
  protocolVersion?: number;
  agentInfo?: AcpInitializeResult['agentInfo'];
  agentCapabilities?: Record<string, unknown>;
  authMethods?: AcpInitializeResult['authMethods'];
  stderrTail?: string;
  error?: string;
}

export class AcpAgentRegistry {
  constructor(private readonly db: HostDatabase) {}

  private saveMap(profiles: Record<string, AcpAgentProfile>): void {
    const payload = JSON.stringify({ profiles });
    const now = Date.now();
    this.db.db
      .prepare(
        `INSERT INTO host_settings (scope, settings_json, updated_at_ms)
         VALUES (?, ?, ?)
         ON CONFLICT(scope) DO UPDATE SET settings_json = excluded.settings_json, updated_at_ms = excluded.updated_at_ms`,
      )
      .run(ACP_SETTINGS_SCOPE, payload, now);
  }

  listPresets(): readonly AcpAgentPreset[] {
    return BUILTIN_ACP_PRESETS;
  }

  listProfiles(): AcpAgentProfile[] {
    return Object.values(readAcpProfilesMap(this.db)).sort((a, b) => a.id.localeCompare(b.id));
  }

  listEnabledProfiles(): AcpAgentProfile[] {
    return this.listProfiles().filter((p) => p.enabled);
  }

  hasEnabledProfiles(): boolean {
    return hasEnabledAcpAgents(this.db);
  }

  getProfile(id: string): AcpAgentProfile | null {
    const key = id.trim().toLowerCase();
    const map = readAcpProfilesMap(this.db);
    return map[key] ?? null;
  }

  upsertProfile(id: string, input: Record<string, unknown>): AcpAgentProfile {
    const normalized = normalizeProfile(id, input);
    const map = readAcpProfilesMap(this.db);
    map[normalized.id] = normalized;
    this.saveMap(map);
    return normalized;
  }

  deleteProfile(id: string): boolean {
    const key = id.trim().toLowerCase();
    const map = readAcpProfilesMap(this.db);
    if (!Object.prototype.hasOwnProperty.call(map, key)) return false;
    delete map[key];
    this.saveMap(map);
    return true;
  }

  async probeAgent(
    id: string,
    opts?: { cwd?: string; userId?: string; agentId?: string; timeoutMs?: number },
  ): Promise<AcpProbeResult> {
    const profile = this.getProfile(id);
    if (!profile) {
      return {
        ok: false,
        profileId: id,
        latencyMs: 0,
        error: `ACP agent profile not found: ${id}`,
      };
    }
    const started = Date.now();
    const cwd = opts?.cwd ?? profile.allowedCwds?.[0] ?? os.tmpdir();
    const conn = new AcpAgentConnection({
      executable: profile.command,
      args: profile.args,
      cwd,
      allowedCwds: profile.allowedCwds,
      sandbox: profile.sandbox,
      profileEnv: profile.env,
      db: this.db,
      userId: opts?.userId,
      agentId: opts?.agentId,
      hostDataDir: this.db.dataDir,
    });
    const probeTimeout = opts?.timeoutMs ?? 15_000;
    try {
      const init = await Promise.race([
        conn.start(),
        new Promise<never>((_res, rej) => {
          const t = setTimeout(() => rej(new Error(`ACP probe timed out after ${probeTimeout}ms`)), probeTimeout);
          t.unref?.();
        }),
      ]);
      return {
        ok: true,
        profileId: profile.id,
        latencyMs: Date.now() - started,
        protocolVersion: init.protocolVersion,
        agentInfo: init.agentInfo,
        agentCapabilities: init.agentCapabilities,
        authMethods: init.authMethods,
        ...(conn.stderrTail ? { stderrTail: conn.stderrTail } : {}),
      };
    } catch (err) {
      return {
        ok: false,
        profileId: profile.id,
        latencyMs: Date.now() - started,
        ...(conn.stderrTail ? { stderrTail: conn.stderrTail } : {}),
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      conn.close();
    }
  }
}
