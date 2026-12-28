import type { AgentSummary, ConnectorAccount, ModelRoutingConfig, SuggestionsSettings, TolerantTranscriptEntry } from '@rokbot/protocol';
import { TransportError } from '../transport';

export interface HostUpdatesPlatformUrls {
  android?: string;
  ios?: string;
  macos?: string;
  windows?: string;
  linux?: string;
  web?: string;
}

export interface HostUpdatesConfig {
  enabled: boolean;
  upstreamBaseUrl: string;
  track: 'stable' | 'beta';
  autoCheckEnabled: boolean;
  autoCheckIntervalMinutes: number;
  autoPushEnabled: boolean;
  allowProxyDownload: boolean;
  platformUrls: HostUpdatesPlatformUrls;
  updatedAt: string;
}

export type HostUpdatesConfigPatch = Partial<
  Omit<HostUpdatesConfig, 'updatedAt' | 'platformUrls'>
> & {
  platformUrls?: HostUpdatesPlatformUrls;
};

export interface PlatformManifestStatus {
  platform: 'android' | 'ios' | 'mac' | 'win' | 'linux' | 'web';
  upstreamUrl: string;
  fetchedAt: string | null;
  lastError: string | null;
  versionName: string | null;
  versionCode: number | null;
  downloadUrl: string | null;
  releaseNotes: string | null;
  releaseNotesZh?: string | null;
  releaseNotesEn?: string | null;
  releaseNotesByLocale?: Record<string, string> | null;
  deltaCount: number;
  size: number | null;
  publishedAt: string | null;
  lastPushedVersion: string | null;
}

export interface HostUpdatesStatus {
  enabled: boolean;
  upstreamBaseUrl: string;
  track: 'stable' | 'beta';
  lastSyncedAt: string | null;
  platforms: Record<'android' | 'ios' | 'mac' | 'win' | 'linux' | 'web', PlatformManifestStatus>;
}

export interface HostUpdatesConfigResponse {
  ok: boolean;
  canEdit: boolean;
  config: HostUpdatesConfig;
  status: HostUpdatesStatus;
}

export const LEGACY_MISSING_METHOD_RE =
  /\b404\b|\b501\b|unknown(?:\s+gateway)?\s+method|unknown-method|unsupported(?:\s+gateway)?\s+method|not found/i;

export function isLegacyNotFoundError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (err instanceof TransportError) {
    if (err.status === 404 || err.status === 405 || err.status === 501) return true;
    return LEGACY_MISSING_METHOD_RE.test(msg);
  }
  if (err && typeof err === 'object' && 'status' in err) {
    const s = Number((err as { status?: unknown }).status);
    if (s === 404 || s === 405 || s === 501) return true;
  }
  return LEGACY_MISSING_METHOD_RE.test(msg);
}

export type ActivityInboxStatus = 'unread' | 'read' | 'resolved';

export interface ActivityInboxItem {
  id: string;
  userId: string;
  agentId: string | null;
  kind: string;
  title: string;
  body: string;
  status: ActivityInboxStatus | string;
  payload?: Record<string, unknown>;
  readAtMs?: number | null;
  resolvedAtMs?: number | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface LegacyToolBloatStats {
  toolEntries: number;
  totalEntries: number;
  toolTokens: number;
  conversationTokens: number;
  toolSharePercent: number;
  recommendSlim: boolean;
}

export interface ContextWorkerUsageTotals {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  totalTokens: number;
  costUsd: number | null;
}

export interface ContextAggregateInfo {
  mainUsagePercent: number;
  mainHealth: 'ok' | 'warn' | 'critical';
  workerCount: number;
  activeWorkerCount: number;
  stickyWorkerCount: number;
  maxWorkerUsagePercent: number;
  maxUsagePercent: number;
  totalUsedTokens: number;
  overallHealth: 'ok' | 'warn' | 'critical';
  highestWorkerId: string | null;
}

export interface ContextWorkerPolicyInfo {
  resumeThresholdPercent: number;
  stepThresholdPercent: number;
  idleCompactionEnabled: boolean;
  overflowRetryEnabled: boolean;
}

export interface WorkerContextSnapshot {
  subagentId: string;
  subagentType: string;
  status: string;
  isSticky: boolean;
  model: string;
  usedTokens: number;
  contextWindowTokens: number;
  remainingTokens: number;
  usagePercent: number;
  health: 'ok' | 'warn' | 'critical';
  source: 'live' | 'estimated';
  inFlight: boolean;
  stepsCompleted: number;
  messageCount: number;
  promptPreview: string;
  promptCache: {
    cacheReadTokens: number;
    cacheWriteTokens: number;
    hitRatio: number;
  };
  breakdown?: Record<string, number>;
  usageTotals?: ContextWorkerUsageTotals;
  worktreeBranch?: string;
  startedAtMs: number;
  endedAtMs?: number;
  updatedAtMs: number;
}

export interface ContextOverviewItem {
  agentId: string;
  usedTokens: number;
  contextWindowTokens: number;
  remainingTokens: number;
  usagePercent?: number;
  health?: 'ok' | 'warn' | 'critical';
  breakdown?: Record<string, number>;
  compaction?: Record<string, unknown> & {
    lastCompactedAtMs?: number | null;
    entryCount?: number;
    thresholdTokens?: number;
    workerPolicy?: ContextWorkerPolicyInfo;
  };
  aggregate?: ContextAggregateInfo;
  legacyToolBloat?: LegacyToolBloatStats;
  stickyWorkerId?: string | null;
  workers?: WorkerContextSnapshot[];
  selectedWorkerId?: string;
  workerItems?: Array<{ id?: string; category?: string; label?: string; tokens: number; preview?: string }>;
  items?: Array<{ id?: string; category?: string; label?: string; tokens: number; preview?: string }>;
}

export interface SearchMediaItem {
  agentId: string;
  entryId: string;
  path: string;
  fileName: string;
  mimeType: string;
  kind: string;
  timestampMs: number;
}

export interface ComputerNodeInfo {
  id: string;
  label: string;
  connected: boolean;
  platform: string;
  hostname?: string;
  arch?: string;
  cuaEnabled?: boolean;
  cuaReady?: boolean;
  updatedAtMs?: number;
  capabilities?: string[];
  localToolPermission?: string;
}

export interface VoiceOptionsResponse {
  automatic?: boolean;
  voices: Array<{ id: string; name: string; language?: string; previewText?: string }>;
  speed?: { min: number; max: number; default: number };
  speeds?: number[];
  defaults?: { voiceId?: string; speed?: number };
}

export interface VoiceCallRecordPayload {
  callId?: string;
  id?: string;
  agentId?: string;
  startedAtMs?: number;
  endedAtMs?: number;
  durationMs?: number;
  ending?: string;
  status?: string;
  summary?: string;
  turnCount?: number;
  turns?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

export interface SearchConversationItem {
  entryId: string;
  agentId?: string;
  agentName?: string;
  snippet: string;
  timestampMs: number;
  seq?: number;
  role?: string;
}

export interface SearchConversationResponse {
  ok?: boolean;
  query?: string;
  items: SearchConversationItem[];
  matches?: SearchConversationItem[];
  nextCursor?: string;
  coverage?: { kind?: 'complete' | 'resumable'; scannedUntilMs?: number; continuation?: string };
}

export interface SearchMessagesBotHit {
  agentId: string;
  name: string;
  title?: string;
  description?: string;
  avatarUrl?: string | null;
  avatarShape?: string | null;
  avatarColor?: string | null;
  avatarStyle?: string | null;
  isGroup?: boolean;
  updatedAtMs?: number;
}

export interface SearchMessagesResponse {
  ok?: boolean;
  query?: string;
  bots: SearchMessagesBotHit[];
  matches: SearchConversationItem[];
  items: SearchConversationItem[];
  nextCursor?: string;
  coverage?: { kind?: 'complete' | 'resumable'; scannedUntilMs?: number; continuation?: string };
}

export interface UserProfilePayload {
  displayName?: string;
  avatarDataUrl?: string | null;
  avatarUrl?: string | null;
  updatedAtMs?: number;
}

export interface I18nText {
  zh: string;
  en: string;
}

export type PluginSlotName =
  | 'home.banner'
  | 'chat.banner'
  | 'chat.header.actions'
  | 'chat.composer.actions'
  | 'chat.message.actions'
  | 'botDetail.sections'
  | 'computer.node.card'
  | 'settings.panel'
  | 'workspace.workbench'
  | 'message.card';

export interface PluginWorkbenchTabItem {
  id: string;
  pluginId: string;
  pluginName?: I18nText;
  title: I18nText;
  icon?: string;
  renderMode: 'native-component' | 'iframe' | 'ports-grid';
  componentId?: string;
  uiPath?: string;
  entryUrl?: string;
  keepAlive?: boolean;
  order?: number;
}

export interface AgyMachineInfo {
  machineId: string;
  userId?: string | null;
  label: string;
  platform?: string;
  source?: 'tunnel' | 'local';
  hubOnline: boolean;
  hubPid?: number | null;
  hubPort?: number | null;
  runningCount?: number;
  tailcatLink?: string | null;
  lanUrl?: string | null;
  caffeinate?: { enabled: boolean; pid: number | null; since: number | null };
  connectedAtMs?: number;
  lastHeartbeatMs?: number;
}

export interface AgyLanPortItem {
  port: number;
  url?: string;
  path?: string;
  title?: string;
  process?: string;
}

export interface StatGridWidget {
  type: 'stat_grid';
  title?: I18nText;
  items: {
    label: I18nText;
    value: string | number;
    delta?: string;
    tone?: 'default' | 'accent' | 'success' | 'warn';
  }[];
}

export interface KvListWidget {
  type: 'kv_list';
  title?: I18nText;
  items: {
    key: I18nText;
    value: string;
  }[];
}

export interface ProgressWidget {
  type: 'progress';
  label: I18nText;
  value: number;
  max?: number;
  unit?: string;
  hint?: I18nText;
}

export interface TabsWidget {
  type: 'tabs';
  activeTabId?: string;
  tabs: {
    id: string;
    label: I18nText;
    body: PluginWidgetPayload;
  }[];
}

export interface MarkdownWidget {
  type: 'markdown';
  title?: I18nText;
  content: string;
}

export interface FormWidgetField {
  key: string;
  label: I18nText;
  type: 'string' | 'boolean' | 'select' | 'number';
  placeholder?: string;
  options?: string[];
  defaultValue?: unknown;
  required?: boolean;
}

export interface FormWidget {
  type: 'form';
  title?: I18nText;
  actionId: string;
  submitLabel?: I18nText;
  fields: FormWidgetField[];
}

export interface ButtonRowWidget {
  type: 'button_row';
  title?: I18nText;
  buttons: {
    id: string;
    label: I18nText;
    actionId: string;
    payload?: Record<string, unknown>;
    style?: 'primary' | 'secondary' | 'danger';
    insertText?: string;
  }[];
}

export type PluginWidgetPayload =
  | StatGridWidget
  | KvListWidget
  | ProgressWidget
  | TabsWidget
  | MarkdownWidget
  | FormWidget
  | ButtonRowWidget;

export interface PluginConfigField {
  key: string;
  label: I18nText;
  type: 'string' | 'url' | 'number' | 'boolean' | 'select';
  options?: string[];
  defaultValue?: unknown;
  placeholder?: string;
  description?: I18nText | string;
}

export interface PluginSlashCommandDef {
  command: string;
  title: I18nText;
  description: I18nText;
  actionId?: string;
  insertText?: string;
}

export interface PluginRuntimeSlotItem {
  pluginId: string;
  pluginName: I18nText;
  slotDefId: string;
  slot: PluginSlotName;
  title: I18nText;
  kind: 'widget' | 'button' | 'badge';
  icon?: string;
  badgeText?: I18nText;
  widget?: PluginWidgetPayload;
  actionId?: string;
}

export interface InstalledPluginRecord {
  id: string;
  name: string;
  nameI18n?: I18nText;
  description: string;
  descriptionI18n?: I18nText;
  icon: string;
  category: string;
  version: string;
  author: string;
  experimental: boolean;
  thirdParty: boolean;
  removable: boolean;
  enabled: boolean;
  available: boolean;
  running: boolean;
  hasUi: boolean;
  source: 'builtin' | 'marketplace' | 'custom';
  overridingBuiltin?: boolean;
  events?: string[];
  promptInstructions?: I18nText | string;
  capabilities: string[];
  permissions: string[];
  config: Record<string, unknown>;
  manifest: Record<string, unknown> | null;
  updatedAtMs: number;
  createdAtMs: number;
}

export interface PluginRuntimeDeepLink {
  pluginId: string;
  pluginName: I18nText;
  pathPrefix: string;
  openMode: 'workbench' | 'panel';
  workbenchTabId?: string;
  title?: I18nText;
  icon?: string;
}

export interface PluginRuntimePayload {
  ok: true;
  themeTokens: Record<string, string>;
  slots: Partial<Record<PluginSlotName, PluginRuntimeSlotItem[]>>;
  workbenchTabs?: PluginWorkbenchTabItem[];
  deepLinks?: PluginRuntimeDeepLink[];
  slashCommands: Array<PluginSlashCommandDef & { pluginId: string; pluginName: I18nText }>;
  tools: Array<{ name: string; description: string; parameters: Record<string, unknown>; pluginId: string }>;
  plugins: InstalledPluginRecord[];
}

export interface MarketplacePluginItem {
  id: string;
  name: I18nText | string;
  description: I18nText | string;
  version: string;
  author: string;
  icon: string;
  category: string;
  builtin?: boolean;
  installed?: boolean;
  installedVersion?: string | null;
  updateAvailable?: boolean;
  overridingBuiltin?: boolean;
  canOverrideBuiltin?: boolean;
  registryUrl?: string;
  enabled?: boolean;
  experimental?: boolean;
  permissions?: string[];
  config?: Record<string, unknown>;
  configSchema?: PluginConfigField[];
  hasUi?: boolean;
  tools?: Array<{ name: string; description: string }>;
  slashCommands?: PluginSlashCommandDef[];
  slots?: Array<{ id: string; slot: PluginSlotName; title: I18nText; kind: string }>;
  themeTokens?: Record<string, string>;
}

export interface PluginActionResult {
  ok: boolean;
  toast?: I18nText;
  insertText?: string;
  openPanelUrl?: string;
  openWorkbenchTab?: {
    tabId: string;
    pluginId: string;
    machineId?: string;
    conversationId?: string;
    prompt?: string;
    handoffId?: string;
  };
  widget?: PluginWidgetPayload;
  data?: unknown;
}

export interface WebhookRecord {
  id: string;
  agentId: string | null;
  automationId: string | null;
  name: string;
  direction: 'outbound' | 'inbound' | 'both' | string;
  targetUrl: string;
  events: string[];
  enabled: boolean;
  inboundUrl: string;
  lastDeliveryAtMs: number | null;
  lastStatus: number | null;
  createdAtMs: number;
}

export interface WebhookDeliveryLog {
  id: string;
  webhookId: string;
  automationId: string | null;
  statusCode: number;
  ok: boolean;
  sourceIp: string | null;
  signatureValid: boolean | null;
  latencyMs: number | null;
  error: string | null;
  payloadJson: string | null;
  receivedAtMs: number;
}

export interface WebhookTestDelivery {
  id?: string;
  webhookId?: string;
  statusCode?: number;
  ok: boolean;
  latencyMs?: number | null;
  error?: string | null;
}

export interface AutomationWebhookCredentialResponse {
  automationId: string;
  webhookId?: string;
  url?: string;
  webhookUrl?: string;
  secret?: string;
  key?: string;
  header?: string;
  hasSecret?: boolean;
}

export interface AgentExchangeResponse {
  ok?: boolean;
  entries?: TolerantTranscriptEntry[];
  items?: TolerantTranscriptEntry[];
  peer?: AgentSummary;
}

export interface BotMemoryEntry {
  id?: string;
  scope?: 'agent' | 'user';
  ownerId?: string;
  category?: 'profile' | 'preference' | 'feedback' | 'project' | 'fact' | 'reference';
  status?: 'active' | 'superseded' | 'archived' | 'rejected';
  title?: string;
  date?: string;
  content: string;
  tags?: string[];
  importance?: number;
  confidence?: number;
  pinned?: boolean;
  source?: string;
  evidenceCount?: number;
  supersededBy?: string | null;
  validAtMs?: number | null;
  invalidAtMs?: number | null;
  sourceEntryIds?: string[];
  updatedAtMs?: number;
}

export interface AgentMemoryPolicy {
  learnEnabled: boolean;
  sharedMemoryAccess: 'read_write' | 'read_only' | 'disabled';
  externalProviderEnabled: boolean;
}

export interface MemoryProviderDescriptor {
  id: string;
  kind: string;
  name: string;
  description?: string;
  available?: boolean;
  scopeSupport?: 'both' | 'agent_only' | 'user_only';
  capabilities?: string[];
  tools?: string[];
}

export interface BotMemoryResponse {
  content: string;
  entries: BotMemoryEntry[];
  activeCount?: number;
  archivedCount?: number;
  budgetChars?: number;
  usedChars?: number;
  usagePct?: number;
  learnEnabled?: boolean;
  policy?: AgentMemoryPolicy;
  externalProviderKind?: string;
  externalProviderLabel?: string;
  lastExtractedAtMs?: number | null;
  lastDreamAtMs?: number | null;
  settings?: {
    enabled?: boolean;
    autoDreamEnabled?: boolean;
    writeGuardEnabled?: boolean;
    externalProviderKind?: string;
    externalProviderMode?: string;
    externalProviderLabel?: string;
  };
  updatedAtMs?: number | null;
}

export interface RoutineRunRecord {
  id: string;
  automationId?: string;
  status: 'ok' | 'success' | 'error' | 'failed' | 'running' | 'pending' | string;
  startedAtMs?: number;
  finishedAtMs?: number;
  durationMs?: number | null;
  output?: string | null;
  summary?: string | null;
  error?: string | null;
  trigger?: string | null;
}

export interface ConnectorOAuthAppMeta {
  configured: boolean;
  clientId?: string;
  hasClientSecret: boolean;
  authorizeUrl?: string;
  tokenUrl?: string;
  scopes?: string[];
  tokenEndpointAuthMethod?: 'client_secret_post' | 'client_secret_basic' | 'none';
  source: 'db' | 'env' | 'none';
}

export interface ConnectorAuthFieldMeta {
  key: string;
  label: string;
  labelZh?: string;
  type?: 'text' | 'password' | 'url' | 'select';
  placeholder?: string;
  required?: boolean;
  options?: Array<{ value: string; label: string }>;
  defaultValue?: string;
}

export interface BeginOAuthResponse {
  ok?: boolean;
  status?: 'setup_required' | string;
  needsSetup?: boolean;
  strategy?: 'mcp-dcr' | 'composio' | 'oauth-app' | string;
  connectorId?: string;
  name?: string;
  authorizeUrl?: string;
  authUrl?: string;
  url?: string;
  state?: string;
  redirectUri?: string;
  authMethods?: string[];
  defaults?: {
    authorizeUrl?: string;
    tokenUrl?: string;
    scopes?: string[];
    tokenEndpointAuthMethod?: 'client_secret_post' | 'client_secret_basic' | 'none';
    docsUrl?: string;
  };
  authFields?: ConnectorAuthFieldMeta[];
  tokenGuideUrl?: string;
  composioToolkit?: string;
  composioConfigured?: boolean;
  mcpEndpointUrl?: string;
  oauthAppMeta?: ConnectorOAuthAppMeta;
  reason?: string;
  account?: ConnectorAccount;
}

export interface ComposioGatewayStatus {
  configured: boolean;
  enabled: boolean;
  baseUrl: string;
  source: 'db' | 'env' | 'none';
  apiKeyMasked?: string;
  updatedAtMs?: number;
}

export interface ComposioToolkitItem {
  slug: string;
  name: string;
  description?: string;
  logo?: string;
  noAuth?: boolean;
}

export interface LoadedConnectorPackInfo {
  id: string;
  name: string;
  version: string;
  description?: string;
  source: 'plugin-engine' | 'disk';
  connectorCount: number;
  connectorIds: string[];
  loadedAtMs: number;
  error?: string;
}

export interface FreeModelPreset {
  id: string;
  name: string;
  apiFormat: 'openai';
  baseUrl: string;
  requiresKey: boolean;
  models: string[];
  badge: string;
  description: string;
  descriptionZh: string;
  docsUrl: string;
}

export interface QuickConnectResult {
  ok: true;
  presetId: string;
  providerId: string;
  profileId: string;
  profileIds: string[];
  defaultRouteChanged: boolean;
  config: ModelRoutingConfig;
  configured: boolean;
}

export function normalizeSuggestionUpdatedAt(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const ms = raw > 0 && raw < 1e11 ? raw * 1000 : raw;
    return new Date(ms).toISOString();
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      const n = Number(trimmed);
      if (Number.isFinite(n)) {
        const ms = n > 0 && n < 1e11 ? n * 1000 : n;
        return new Date(ms).toISOString();
      }
    }
    return trimmed;
  }
  return null;
}

export function normalizeSuggestionsSettings(
  raw: Omit<SuggestionsSettings, 'updatedAt'> & { updatedAt?: string | number | null },
): SuggestionsSettings {
  return {
    ...raw,
    updatedAt: normalizeSuggestionUpdatedAt(raw.updatedAt),
  };
}

export function normaliseWidgetResponseValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    for (const key of ['value', 'label', 'text', 'title', 'id'] as const) {
      const candidate = obj[key];
      if (typeof candidate === 'string' && candidate.trim().length > 0) {
        return candidate;
      }
      if (candidate != null && typeof candidate !== 'object') {
        const str = String(candidate);
        if (str.trim().length > 0) return str;
      }
    }
    return '';
  }
  if (value != null) return String(value);
  return '';
}

export function extractMemoryFromText(rawText: string): string {
  const sysText = String(rawText ?? '');
  if (!sysText.trim()) return '';

  const found: string[] = [];
  const seen = new Set<string>();
  const add = (s: string) => {
    const trimmed = s.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      found.push(trimmed);
    }
  };

  const xmlRe =
    /<((?:agent|bot|user|shared|long[_-]?term|persistent|recalled|recent)?[_-]?memor(?:y|ies|y[_-]?profile|y[_-]?context|y[_-]?log)|user[_-]?profile|agent[_-]?profile|recent[_-]?facts)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let xmlMatch: RegExpExecArray | null;
  while ((xmlMatch = xmlRe.exec(sysText)) !== null) {
    add(xmlMatch[2] ?? '');
  }
  if (found.length > 0) return found.join('\n\n');

  const headingRe =
    /^(#{1,4})\s*(?:(?:Memory|Memories|Long[- ]term Memory|Persistent Memory|Agent Memory|Bot Memory|User Memory|Shared User Memory|User Profile|Bot Profile|Profile|Recent Facts|Known Facts|About the User|What you remember)\b|记忆|长期记忆|持久记忆|用户记忆|共享用户记忆|用户画像|Bot\s*记忆|最近事实|已知事实)[^\n]*$/gim;
  let hMatch: RegExpExecArray | null;
  while ((hMatch = headingRe.exec(sysText)) !== null) {
    const level = (hMatch[1] ?? '##').length;
    const start = hMatch.index;
    const after = start + hMatch[0].length;
    const rest = sysText.slice(after);
    const nextRe = new RegExp(`^#{1,${level}}\\s+`, 'm');
    const nextMatch = nextRe.exec(rest);
    const end = nextMatch ? after + nextMatch.index : sysText.length;
    add(sysText.slice(start, end));
  }
  if (found.length > 0) return found.join('\n\n');

  const bracketRe = /^\[(?:Memory|Memories|User Memory|Agent Memory|Shared User Memory|记忆)\][^\n]*\n([\s\S]*?)(?=\n\[[A-Z\u4e00-\u9fa5][^\]]{1,40}\]|$)/gim;
  let bMatch: RegExpExecArray | null;
  while ((bMatch = bracketRe.exec(sysText)) !== null) {
    add(bMatch[0] ?? '');
  }
  return found.join('\n\n');
}

export function extractMemoryFromContextItems(
  items: Array<{ category?: string; title?: string; content?: string; text?: string; preview?: string }>,
): string {
  const toText = (it: { content?: string; text?: string; preview?: string }) =>
    String(it.content ?? it.text ?? it.preview ?? '');

  const primaryText = items
    .filter((it) => {
      const cat = (it.category ?? '').toLowerCase();
      return !cat || cat === 'system' || cat === 'developer';
    })
    .map(toText)
    .filter((s) => s.trim().length > 0)
    .join('\n\n');
  const fromPrimary = extractMemoryFromText(primaryText);
  if (fromPrimary) return fromPrimary;

  const taggedText = items
    .filter((it) => /(?:memory|profile|记忆)/i.test(`${it.category ?? ''} ${it.title ?? ''}`))
    .map(toText)
    .filter((s) => s.trim().length > 0)
    .join('\n\n');
  if (taggedText) {
    return extractMemoryFromText(taggedText) || taggedText.trim();
  }
  return '';
}

export function extractMemoryFromMainContext(
  raw: unknown,
): { content: string; entries: Array<BotMemoryEntry & { date?: string; title?: string }> } {
  if (!raw) return { content: '', entries: [] };
  if (typeof raw === 'string') {
    return { content: extractMemoryFromText(raw), entries: [] };
  }
  if (typeof raw !== 'object') return { content: '', entries: [] };
  const d = raw as Record<string, unknown>;
  const entries: Array<BotMemoryEntry & { date?: string; title?: string }> = [];
  const rawArr = Array.isArray(d.memories)
    ? d.memories
    : Array.isArray(d.memoryEntries)
      ? d.memoryEntries
      : Array.isArray(d.entries)
        ? d.entries
        : [];
  for (const item of rawArr) {
    if (typeof item === 'string' && item.trim()) {
      entries.push({ content: item.trim() });
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const text = String(obj.content ?? obj.text ?? obj.value ?? '').trim();
      if (text) {
        entries.push({
          ...(typeof obj.id === 'string' && obj.id ? { id: obj.id } : {}),
          ...(typeof obj.date === 'string' && obj.date ? { date: obj.date } : {}),
          ...(typeof obj.title === 'string' && obj.title ? { title: obj.title } : {}),
          content: text,
          ...(typeof obj.updatedAtMs === 'number' ? { updatedAtMs: obj.updatedAtMs } : {}),
        });
      }
    }
  }
  const directFields = [
    d.memory,
    d.agentMemory,
    d.botMemory,
    d.userMemory,
    d.memoryProfile,
    d.profile,
  ];
  for (const field of directFields) {
    if (typeof field === 'string' && field.trim()) {
      return { content: field.trim(), entries };
    }
  }
  if (entries.length > 0) {
    const synthesized = entries
      .map((e) => {
        const heading = e.title || e.date;
        return heading ? `## ${heading}\n${e.content}` : `- ${e.content}`;
      })
      .join('\n\n');
    return { content: synthesized, entries };
  }
  const promptText = [d.systemPrompt, d.context, d.prompt]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .join('\n\n');
  if (promptText) {
    const extracted = extractMemoryFromText(promptText);
    if (extracted) return { content: extracted, entries: [] };
  }
  const nestedItems = Array.isArray(d.items)
    ? d.items
    : Array.isArray(d.sections)
      ? d.sections
      : [];
  if (nestedItems.length > 0) {
    const extracted = extractMemoryFromContextItems(
      nestedItems as Array<{ category?: string; title?: string; content?: string; text?: string; preview?: string }>,
    );
    if (extracted) return { content: extracted, entries: [] };
  }
  return { content: '', entries: [] };
}
