import { createDecipheriv } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { uuid } from '../../util/ids.js';
import { mimeForFilename } from '../attachments.js';

export const LEGACY_EXPORT_SCHEMA = 'rokbot-legacy-host-bundle/v1';

export const LEGACY_CONFIG_BACKUP_KIND = 'rokbot-host-config-backup';

export type LegacyMigrationSourceKind =
  | 'remote-full'
  | 'remote-compat'
  | 'archive-tgz'
  | 'archive-zip'
  | 'directory'
  | 'bundle-json'
  | 'config-backup-json';

export type LegacyConflictStrategy = 'merge' | 'overwrite' | 'skip';

export interface LegacyProviderEntry {
  id: string;
  name: string;
  apiFormat: string;
  baseUrl: string;
  apiKey?: string;
  hasApiKey?: boolean;
  authType?: string;
  oauthProviderId?: string;
  oauthAccountId?: string;
  accountLabel?: string;
  oauthStatus?: string;
  oauthExpiresAtMs?: number;
}

export interface LegacyModelRouting {
  version: number;
  providers: LegacyProviderEntry[];
  profiles: Array<Record<string, unknown>>;
  defaultRoute: Record<string, unknown> | null;
  botRoutes: Record<string, Record<string, unknown>>;
  scenarioRoutes?: Record<string, Record<string, unknown>>;
  adaptiveRouting?: unknown;
  jevApiKey?: string;
}

export interface LegacyAttachmentItem {
  name: string;
  sizeBytes?: number;
  mimeType?: string;
  inlineBase64?: string;
  localPath?: string;
  downloadable?: boolean;
}

export interface LegacyTranscriptEntry {
  seq?: number;
  id?: string;
  entry?: Record<string, unknown>;
  [k: string]: unknown;
}

export interface LegacyAgentEntry {
  id: string;
  ownerUserId?: string;
  profile?: Record<string, unknown>;
  settings?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  origin?: string;
  unreadState?: unknown;
  instructions?: string;
  memory?: string;
  avatarImage?: { mimeType?: string; base64: string } | null;
  isGroup?: boolean;
  groupMemberIds?: string[];
  transcriptEntries?: LegacyTranscriptEntry[];
  automations?: Array<Record<string, unknown>>;
  attachments?: LegacyAttachmentItem[];
  assets?: LegacyAttachmentItem[];
  tasks?: Array<Record<string, unknown>>;
  voiceCalls?: Array<Record<string, unknown>>;
  createdAtMs?: number;
  lastActivityAtMs?: number;
}

export interface LegacyUserEntry {
  id: string;
  username: string;
  displayName?: string;
  role?: 'admin' | 'member';
  disabled?: boolean;
  isPrimary?: boolean;
  createdAt?: string | null;
  passwordScrypt?: { salt: string; hash: string } | null;
  passwordHash?: string | null;
}

export interface LegacyHostMigrationBundle {
  schema: string;
  sourceKind: LegacyMigrationSourceKind;
  exportedAt: string;
  includesCredentials: boolean;
  modelRouting: LegacyModelRouting | null;
  externalServices: Record<string, Record<string, unknown>>;
  users: LegacyUserEntry[];
  userMemories: Record<string, string>;
  agents: LegacyAgentEntry[];
  skills: Array<Record<string, unknown>>;
  connectors: Array<Record<string, unknown>>;
  oauthApps: Array<Record<string, unknown>>;
  autoApprove: { mode?: string; rules: Array<Record<string, unknown>> };
  webhooks: Array<Record<string, unknown>>;
  automationWebhookCredentials: Record<string, unknown>;
  canvases: Array<Record<string, unknown>>;
  proactive: Record<string, Record<string, unknown>>;
  settings: Record<string, unknown>;
  usage: Array<Record<string, unknown>>;
  devices?: Array<Record<string, unknown>>;
  userProfiles?: Record<string, Record<string, unknown>>;
  suggestionHabits?: Record<string, unknown>;
  warnings: string[];
}

export interface LegacyMigrationPreview {
  previewId: string;
  sourceKind: LegacyMigrationSourceKind;
  exportedAt: string;
  includesCredentials: boolean;
  counts: {
    providers: number;
    profiles: number;
    users: number;
    agents: number;
    transcripts: number;
    memories: number;
    attachments: number;
    skills: number;
    automations: number;
    connectors: number;
    autoApproveRules: number;
    webhooks: number;
    canvases: number;
    proactive: number;
    externalServices: number;
    usage: number;
    hasSettings: boolean;
  };
  providers: Array<{
    id: string;
    name: string;
    apiFormat: string;
    baseUrl: string;
    hasApiKey: boolean;
    authType?: string;
  }>;
  missingApiKeyProviders: Array<{
    id: string;
    name: string;
    apiFormat: string;
    baseUrl: string;
  }>;
  bots: Array<{
    id: string;
    name: string;
    title: string;
    messagesCount: number;
    attachmentsCount: number;
    automationsCount: number;
    hasMemory: boolean;
    hasAvatar: boolean;
  }>;
  warnings: string[];
}

export interface LegacyMigrationImportOptions {
  selectedSections?: string[];
  conflictStrategy?: LegacyConflictStrategy;
  apiKeyOverrides?: Record<string, string>;
  pauseImportedAutomations?: boolean;
  selectedBotIds?: string[];
  preservePrimaryPassword?: boolean;
  includeDevices?: boolean;
  rewriteDockerInternalHost?: boolean;
}

export interface LegacyMigrationImportResult {
  ok: boolean;
  sourceKind: LegacyMigrationSourceKind;
  conflictStrategy: LegacyConflictStrategy;
  restored: {
    modelRouting: number;
    modelProvidersWithKeys: number;
    externalServices: number;
    users: number;
    agents: number;
    transcripts: number;
    memories: number;
    attachments: number;
    assets: number;
    avatars: number;
    skills: number;
    automations: number;
    tasks: number;
    voiceCalls: number;
    devices: number;
    suggestionHabits: number;
    connectors: number;
    autoApproveRules: number;
    webhooks: number;
    canvases: number;
    proactive: number;
    settings: number;
    usage: number;
  };
  skipped: Record<string, number>;
  missingApiKeyProviders: Array<{ id: string; name: string; baseUrl: string }>;
  warnings: string[];
}

export const VALID_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;

export const STAGING_TTL_MS = 15 * 60 * 1000;

export const STAGING_MAX_ENTRIES = 8;

export interface StagedEntry {
  id: string;
  ownerUserId: string;
  bundle: LegacyHostMigrationBundle;
  tempDirs: string[];
  createdAtMs: number;
}

export class LegacyMigrationStagingStore {
  private readonly entries = new Map<string, StagedEntry>();

  put(ownerUserId: string, bundle: LegacyHostMigrationBundle, tempDirs: string[] = []): string {
    this.gc();
    while (this.entries.size >= STAGING_MAX_ENTRIES) {
      const oldestKey = this.entries.keys().next().value;
      if (!oldestKey) break;
      this.remove(oldestKey);
    }
    const id = `lmig-${uuid().slice(0, 12)}`;
    this.entries.set(id, {
      id,
      ownerUserId,
      bundle,
      tempDirs,
      createdAtMs: Date.now(),
    });
    return id;
  }

  get(id: string, ownerUserId: string): StagedEntry | null {
    this.gc();
    const entry = this.entries.get(id);
    if (!entry) return null;
    if (entry.ownerUserId !== ownerUserId) return null;
    return entry;
  }

  remove(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.entries.delete(id);
    for (const d of entry.tempDirs) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  }

  gc(): void {
    const cutoff = Date.now() - STAGING_TTL_MS;
    for (const [id, entry] of this.entries.entries()) {
      if (entry.createdAtMs < cutoff) {
        this.remove(id);
      }
    }
  }
}

export const globalLegacyMigrationStaging = new LegacyMigrationStagingStore();

export function safeReadJson(filePath: string): unknown | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

export function safeReadText(filePath: string): string {
  try {
    if (!fs.existsSync(filePath)) return '';
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

export function parseEnvFile(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1);
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

export function normalizeApiFormat(raw: unknown): 'openai' | 'openai-responses' | 'anthropic' {
  const s = String(raw ?? 'openai').trim().toLowerCase();
  if (s === 'anthropic' || s === 'claude') return 'anthropic';
  if (s === 'openai-responses' || s === 'responses') return 'openai-responses';
  return 'openai';
}

export function parseModelEnvToRouting(modelEnvRaw: string, warnings: string[]): LegacyModelRouting | null {
  const env = parseEnvFile(modelEnvRaw);
  const routingStr = env.ROKBOT_MODEL_ROUTING || env.GROKBOT_MODEL_ROUTING || '';
  if (routingStr) {
    try {
      const parsed = JSON.parse(routingStr) as Record<string, unknown>;
      if (isPlainObject(parsed) && Array.isArray(parsed.providers) && Array.isArray(parsed.profiles)) {
        const providers: LegacyProviderEntry[] = parsed.providers
          .filter(isPlainObject)
          .map((p) => {
            const apiKey = typeof p.apiKey === 'string' && p.apiKey.length > 0 ? p.apiKey : undefined;
            return {
              id: String(p.id ?? '').trim() || `prov-${uuid().slice(0, 6)}`,
              name: String(p.name ?? p.id ?? 'Provider').trim(),
              apiFormat: normalizeApiFormat(p.apiFormat),
              baseUrl: String(p.baseUrl ?? '').trim(),
              ...(apiKey ? { apiKey, hasApiKey: true } : { hasApiKey: Boolean(p.hasApiKey) }),
              ...(typeof p.authType === 'string' ? { authType: p.authType } : {}),
              ...(typeof p.oauthProviderId === 'string' ? { oauthProviderId: p.oauthProviderId } : {}),
              ...(typeof p.oauthAccountId === 'string' ? { oauthAccountId: p.oauthAccountId } : {}),
              ...(typeof p.accountLabel === 'string' ? { accountLabel: p.accountLabel } : {}),
              ...(typeof p.oauthStatus === 'string' ? { oauthStatus: p.oauthStatus } : {}),
              ...(typeof p.oauthExpiresAtMs === 'number' ? { oauthExpiresAtMs: p.oauthExpiresAtMs } : {}),
            };
          })
          .filter((p) => p.baseUrl.length > 0);
        const profiles = parsed.profiles.filter(isPlainObject);
        const defaultRoute = isPlainObject(parsed.defaultRoute) ? parsed.defaultRoute : null;
        const botRoutes: Record<string, Record<string, unknown>> = {};
        if (isPlainObject(parsed.botRoutes)) {
          for (const [k, v] of Object.entries(parsed.botRoutes)) {
            if (isPlainObject(v)) botRoutes[k] = v;
          }
        }
        const scenarioRoutes: Record<string, Record<string, unknown>> = {};
        if (isPlainObject(parsed.scenarioRoutes)) {
          for (const [k, v] of Object.entries(parsed.scenarioRoutes)) {
            if (isPlainObject(v)) scenarioRoutes[k] = v;
          }
        }
        return {
          version: 1,
          providers,
          profiles,
          defaultRoute,
          botRoutes,
          ...(Object.keys(scenarioRoutes).length > 0 ? { scenarioRoutes } : {}),
          ...(parsed.adaptiveRouting !== undefined ? { adaptiveRouting: parsed.adaptiveRouting } : {}),
          ...(env.JEV_API_KEY ? { jevApiKey: env.JEV_API_KEY } : {}),
        };
      }
    } catch (err) {
      warnings.push(`解析 ROKBOT_MODEL_ROUTING 失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Fallback to legacy OPENAI_* env vars
  const baseUrl = (env.OPENAI_BASE_URL || '').trim();
  const model = (env.OPENAI_MODEL || '').trim();
  if (!baseUrl || !model) return null;
  const apiKey = (env.OPENAI_API_KEY || '').trim();
  const ctx = Number(env.OPENAI_CONTEXT_WINDOW_TOKENS || '0');
  const providerId = 'prov-legacy';
  const profileId = 'prof-legacy-default';
  return {
    version: 1,
    providers: [
      {
        id: providerId,
        name: 'Legacy Default Provider',
        apiFormat: normalizeApiFormat(env.MODEL_API_FORMAT),
        baseUrl,
        ...(apiKey ? { apiKey, hasApiKey: true } : { hasApiKey: false }),
      },
    ],
    profiles: [
      {
        id: profileId,
        name: model,
        providerId,
        model,
        efforts: ['default'],
        ...(Number.isFinite(ctx) && ctx > 0 ? { contextWindowTokens: ctx } : {}),
      },
    ],
    defaultRoute: { profileId, effort: 'default', fallbacks: [] },
    botRoutes: {},
    ...(env.JEV_API_KEY ? { jevApiKey: env.JEV_API_KEY } : {}),
  };
}

export function normalizeModelRoutingObject(raw: unknown): LegacyModelRouting | null {
  if (!isPlainObject(raw)) return null;
  const rawProviders = Array.isArray(raw.providers) ? raw.providers : [];
  const rawProfiles = Array.isArray(raw.profiles) ? raw.profiles : [];
  if (rawProviders.length === 0 || rawProfiles.length === 0) return null;
  const providers: LegacyProviderEntry[] = rawProviders
    .filter(isPlainObject)
    .map((p) => {
      const apiKey = typeof p.apiKey === 'string' && p.apiKey.length > 0 ? p.apiKey : undefined;
      return {
        id: String(p.id ?? '').trim() || `prov-${uuid().slice(0, 6)}`,
        name: String(p.name ?? p.id ?? 'Provider').trim(),
        apiFormat: normalizeApiFormat(p.apiFormat),
        baseUrl: String(p.baseUrl ?? '').trim(),
        ...(apiKey ? { apiKey, hasApiKey: true } : { hasApiKey: Boolean(p.hasApiKey) }),
        ...(typeof p.authType === 'string' ? { authType: p.authType } : {}),
        ...(typeof p.oauthProviderId === 'string' ? { oauthProviderId: p.oauthProviderId } : {}),
        ...(typeof p.oauthAccountId === 'string' ? { oauthAccountId: p.oauthAccountId } : {}),
        ...(typeof p.accountLabel === 'string' ? { accountLabel: p.accountLabel } : {}),
        ...(typeof p.oauthStatus === 'string' ? { oauthStatus: p.oauthStatus } : {}),
        ...(typeof p.oauthExpiresAtMs === 'number' ? { oauthExpiresAtMs: p.oauthExpiresAtMs } : {}),
      };
    })
    .filter((p) => p.baseUrl.length > 0);
  if (providers.length === 0) return null;
  const profiles = rawProfiles.filter(isPlainObject);
  const botRoutes: Record<string, Record<string, unknown>> = {};
  if (isPlainObject(raw.botRoutes)) {
    for (const [k, v] of Object.entries(raw.botRoutes)) {
      if (isPlainObject(v)) botRoutes[k] = v;
    }
  }
  const scenarioRoutes: Record<string, Record<string, unknown>> = {};
  if (isPlainObject(raw.scenarioRoutes)) {
    for (const [k, v] of Object.entries(raw.scenarioRoutes)) {
      if (isPlainObject(v)) scenarioRoutes[k] = v;
    }
  }
  return {
    version: 1,
    providers,
    profiles,
    defaultRoute: isPlainObject(raw.defaultRoute) ? raw.defaultRoute : null,
    botRoutes,
    ...(Object.keys(scenarioRoutes).length > 0 ? { scenarioRoutes } : {}),
    ...(raw.adaptiveRouting !== undefined ? { adaptiveRouting: raw.adaptiveRouting } : {}),
    ...(typeof raw.jevApiKey === 'string' && raw.jevApiKey ? { jevApiKey: raw.jevApiKey } : {}),
  };
}

export function unsealLegacyConnectorValue(keyBuf: Buffer | null, value: unknown): Record<string, unknown> | null {
  if (!value) return null;
  if (!keyBuf) return null;
  if (!isPlainObject(value)) return null;
  if (typeof value.iv !== 'string' || typeof value.tag !== 'string' || typeof value.data !== 'string') return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', keyBuf, Buffer.from(value.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(value.tag, 'base64'));
    const dec = Buffer.concat([decipher.update(Buffer.from(value.data, 'base64')), decipher.final()]);
    const parsed = JSON.parse(dec.toString('utf8')) as unknown;
    return isPlainObject(parsed) ? parsed : { value: parsed };
  } catch {
    return null;
  }
}

export function readMemoryDir(memoryDir: string): string {
  const parts: string[] = [];
  if (!fs.existsSync(memoryDir)) return '';
  const profile = safeReadText(path.join(memoryDir, 'profile.md')).trim();
  if (profile) parts.push(profile);
  const logDir = path.join(memoryDir, 'log');
  if (fs.existsSync(logDir)) {
    const files = fs
      .readdirSync(logDir)
      .filter((f) => f.endsWith('.md'))
      .sort();
    for (const f of files) {
      const content = safeReadText(path.join(logDir, f)).trim();
      if (content) parts.push(`## ${f}\n\n${content}`);
    }
  }
  return parts.join('\n\n').trim();
}

export function parseLegacyKvValue(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    if (/^[0-9a-f]+$/i.test(raw) && raw.length >= 2 && raw.length % 2 === 0) {
      try {
        return JSON.parse(Buffer.from(raw, 'hex').toString('utf8'));
      } catch {
        // fall through to raw string
      }
    }
    return raw;
  }
}

export function isLegacyBlankDraftAgent(input: {
  agentId: string;
  isGroup: boolean;
  transcriptCount: number;
  automationsCount: number;
  attachmentsCount: number;
  assetsCount: number;
  tasksCount: number;
  voiceCallsCount: number;
  memory: string;
  instructions: string;
  hasAvatar: boolean;
  referencedAgentIds: Set<string>;
  profile: Record<string, unknown>;
  kvMeta: Record<string, unknown>;
}): boolean {
  if (input.isGroup) return false;
  if (
    input.transcriptCount > 0 ||
    input.automationsCount > 0 ||
    input.attachmentsCount > 0 ||
    input.assetsCount > 0 ||
    input.tasksCount > 0 ||
    input.voiceCallsCount > 0
  ) {
    return false;
  }
  if (input.memory.trim() || input.instructions.trim() || input.hasAvatar) return false;
  if (input.referencedAgentIds.has(input.agentId)) return false;
  const description = typeof input.profile.description === 'string' ? input.profile.description.trim() : '';
  const title = typeof input.profile.title === 'string' ? input.profile.title.trim() : '';
  if (description || title) return false;
  const namedBy = typeof input.profile.namedBy === 'string' ? input.profile.namedBy : '';
  if (namedBy === 'user') return false;
  const rawName =
    typeof input.profile.name === 'string'
      ? input.profile.name
      : typeof input.kvMeta.name === 'string'
        ? input.kvMeta.name
        : '';
  const name = rawName.trim();
  return name === '' || name === 'New Agent' || name === 'New Bot';
}

export function normalizeLegacySuggestionsSettings(raw: Record<string, unknown>): {
  enabled: boolean;
  aiEnabled: boolean;
  completionEnabled: boolean;
  learningEnabled: boolean;
  localCompletionEnabled: boolean;
  quickPhrases: Array<{ id: string; text: string }>;
  updatedAt: string;
} {
  const seen = new Set<string>();
  const quickPhrases: Array<{ id: string; text: string }> = [];
  if (Array.isArray(raw.quickPhrases)) {
    for (const item of raw.quickPhrases) {
      const rawText = typeof item === 'string' ? item : isPlainObject(item) ? item.text : undefined;
      if (typeof rawText !== 'string') continue;
      const text = rawText.replace(/\s+/g, ' ').trim();
      if (!text || text.length > 200) continue;
      const key = text.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const rawId = isPlainObject(item) && typeof item.id === 'string' ? item.id.trim() : '';
      const id = rawId && /^[A-Za-z0-9_-]{1,64}$/.test(rawId) ? rawId : `p_${uuid().slice(0, 12)}`;
      quickPhrases.push({ id, text });
      if (quickPhrases.length >= 50) break;
    }
  }
  return {
    enabled: raw.enabled !== false,
    aiEnabled: raw.aiEnabled !== false,
    completionEnabled: raw.completionEnabled !== false,
    learningEnabled: raw.learningEnabled !== false,
    localCompletionEnabled: raw.localCompletionEnabled !== false,
    quickPhrases,
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt.trim() ? raw.updatedAt.trim() : new Date().toISOString(),
  };
}

export function readLegacyAgentStoreDb(
  agentDir: string,
  warnings: string[],
): { kv: Record<string, unknown>; transcriptEntries: LegacyTranscriptEntry[] } {
  const dbPath = path.join(agentDir, 'store.db');
  if (!fs.existsSync(dbPath)) return { kv: {}, transcriptEntries: [] };
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-old-agent-db-'));
  let db: Database.Database | null = null;
  try {
    fs.copyFileSync(dbPath, path.join(workDir, 'store.db'));
    for (const suffix of ['-wal', '-shm']) {
      const sidecar = dbPath + suffix;
      if (fs.existsSync(sidecar)) {
        fs.copyFileSync(sidecar, path.join(workDir, `store.db${suffix}`));
      }
    }
    db = new Database(path.join(workDir, 'store.db'));
    const kv: Record<string, unknown> = {};
    const wanted = new Set(['metadata', 'origin', 'unreadState', 'agentProfilePromptSnapshot']);
    try {
      const rows = db.prepare('SELECT key, value FROM kv').all() as Array<{ key: string; value: string }>;
      for (const row of rows) {
        if (!wanted.has(row.key)) continue;
        kv[row.key] = parseLegacyKvValue(row.value);
      }
    } catch {
      // kv table absent
    }
    const transcriptEntries: LegacyTranscriptEntry[] = [];
    try {
      const rows = db
        .prepare('SELECT seq, id, entry FROM transcript_entries ORDER BY seq ASC')
        .all() as Array<{ seq: number; id: string; entry: string }>;
      for (const row of rows) {
        try {
          const parsed = JSON.parse(row.entry) as Record<string, unknown>;
          transcriptEntries.push({
            seq: Number(row.seq),
            id: String(row.id),
            entry: parsed,
          });
        } catch {
          // skip corrupt row
        }
      }
    } catch {
      // transcript_entries table absent
    }
    return { kv, transcriptEntries };
  } catch (err) {
    warnings.push(`读取 Bot ${path.basename(agentDir)} 的 store.db 失败: ${err instanceof Error ? err.message : String(err)}`);
    return { kv: {}, transcriptEntries: [] };
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

export function readAgentAvatarFile(agentDir: string): { mimeType: string; base64: string } | null {
  const candidates = [
    'avatar.png',
    'avatar.webp',
    'avatar.jpg',
    'avatar.jpeg',
    path.join('assets', 'avatar.png'),
    path.join('assets', 'avatar.webp'),
    path.join('assets', 'avatar.jpg'),
    path.join('assets', 'avatar.jpeg'),
  ];
  for (const rel of candidates) {
    const full = path.join(agentDir, rel);
    try {
      if (!fs.existsSync(full)) continue;
      const lst = fs.lstatSync(full);
      if (!lst.isFile() || lst.isSymbolicLink() || lst.size <= 0 || lst.size > 5 * 1024 * 1024) continue;
      const buf = fs.readFileSync(full);
      return { mimeType: mimeForFilename(full), base64: buf.toString('base64') };
    } catch {
      // try next
    }
  }
  return null;
}

export function emptyBundle(sourceKind: LegacyMigrationSourceKind): LegacyHostMigrationBundle {
  return {
    schema: LEGACY_EXPORT_SCHEMA,
    sourceKind,
    exportedAt: new Date().toISOString(),
    includesCredentials: false,
    modelRouting: null,
    externalServices: {},
    users: [],
    userMemories: {},
    agents: [],
    skills: [],
    connectors: [],
    oauthApps: [],
    autoApprove: { mode: 'off', rules: [] },
    webhooks: [],
    automationWebhookCredentials: {},
    canvases: [],
    proactive: {},
    settings: {},
    usage: [],
    devices: [],
    userProfiles: {},
    suggestionHabits: {},
    warnings: [],
  };
}

export function rewriteDockerInternalUrls<T>(value: T): T {
  if (typeof value === 'string') {
    return value.replace(/^(https?:\/\/)host\.docker\.internal:/i, '$1127.0.0.1:') as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => rewriteDockerInternalUrls(item)) as unknown as T;
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = rewriteDockerInternalUrls(v);
    }
    return out as T;
  }
  return value;
}
