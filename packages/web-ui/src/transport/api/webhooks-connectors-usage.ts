import type { BotToolPermissions, ConnectorAccount, ConnectorCatalogItem, ConnectorHealthResult, InstalledConnector, NotificationItem, RokBotAppPackage, ToolPermissionLevel, UsageReportResponse } from '@rokbot/protocol';
import type { RokBotApi } from '../api-client';
import { type ActivityInboxStatus, type ActivityInboxItem, type ComputerNodeInfo, type UserProfilePayload, type WebhookRecord, type WebhookDeliveryLog, type WebhookTestDelivery, type ConnectorOAuthAppMeta, type BeginOAuthResponse, type ComposioGatewayStatus, type ComposioToolkitItem, type LoadedConnectorPackInfo, isLegacyNotFoundError } from './types';

export async function createWebhook(api: RokBotApi, body: {
    name: string;
    agentId?: string | null;
    direction?: 'inbound' | 'outbound' | 'both';
    targetUrl?: string;
    events?: string[];
    enabled?: boolean;
  }): Promise<{ ok: boolean; id: string; secret: string; webhook: WebhookRecord }> {
  const r = await api.transport.request<{
    ok: boolean;
    id: string;
    secret: string;
    webhook: WebhookRecord;
  }>({
    method: 'POST',
    path: '/local/webhooks',
    body,
  });
  return r.data;
}

export async function updateWebhook(api: RokBotApi, id: string, patch: {
      name?: string;
      direction?: 'inbound' | 'outbound' | 'both';
      targetUrl?: string;
      events?: string[];
      enabled?: boolean;
    }): Promise<{ ok: boolean; id: string; webhook: WebhookRecord }> {
  const r = await api.transport.request<{ ok: boolean; id: string; webhook: WebhookRecord }>({
    method: 'PATCH',
    path: `/local/webhooks/${encodeURIComponent(id)}`,
    body: patch,
  });
  return r.data;
}

export async function deleteWebhook(api: RokBotApi, id: string): Promise<void> {
  await api.transport.request({
    method: 'DELETE',
    path: `/local/webhooks/${encodeURIComponent(id)}`,
  });
}

export async function testWebhook(api: RokBotApi, id: string): Promise<{ ok: boolean; delivery: WebhookTestDelivery }> {
  const r = await api.transport.request<{ ok: boolean; delivery: WebhookTestDelivery }>({
    method: 'POST',
    path: `/local/webhooks/${encodeURIComponent(id)}/test`,
    body: {},
  });
  return r.data;
}

export async function getWebhookLogs(api: RokBotApi, id: string): Promise<WebhookDeliveryLog[]> {
  const r = await api.transport.request<{ ok: boolean; logs: WebhookDeliveryLog[] }>({
    method: 'GET',
    path: `/local/webhooks/${encodeURIComponent(id)}/logs`,
  });
  return Array.isArray(r.data?.logs) ? r.data.logs : [];
}

export async function sendPluginCommand(api: RokBotApi, machineId: string, pluginId: string, command: string, args?: unknown): Promise<unknown> {
  const r = await api.transport.request({
    method: 'POST',
    path: `/local/plugins/${encodeURIComponent(machineId)}/${encodeURIComponent(pluginId)}/command`,
    body: { command, ...(args !== undefined ? { args } : {}) },
  });
  return r.data;
}

export async function listConnectors(api: RokBotApi): Promise<InstalledConnector[]> {
  const r = await api.transport.request<InstalledConnector[] | { connectors: InstalledConnector[] }>({
    method: 'GET',
    path: '/local/connectors',
  });
  return Array.isArray(r.data) ? r.data : (r.data?.connectors ?? []);
}

export async function getConnectorsCatalog(api: RokBotApi, category?: string): Promise<ConnectorCatalogItem[]> {
  const qs = category && category !== 'all' ? `?category=${encodeURIComponent(category)}` : '';
  const r = await api.transport.request<ConnectorCatalogItem[] | { items: ConnectorCatalogItem[] }>({
    method: 'GET',
    path: `/local/connectors/catalog${qs}`,
  });
  return Array.isArray(r.data) ? r.data : (r.data?.items ?? []);
}

export async function installConnector(api: RokBotApi, body: {
    catalogId?: string;
    name: string;
    kind: string;
    category?: string;
    url?: string;
    command?: string;
    args?: string[];
    env?: Record<string, string>;
    config?: Record<string, unknown>;
    enabled?: boolean;
  }): Promise<InstalledConnector> {
  const r = await api.transport.request<InstalledConnector | { connector: InstalledConnector }>({
    method: 'POST',
    path: '/local/connectors',
    body,
  });
  const d = r.data as InstalledConnector & { connector?: InstalledConnector };
  return d.connector ?? d;
}

export async function updateConnector(api: RokBotApi, id: string, patch: Record<string, unknown>): Promise<InstalledConnector> {
  const r = await api.transport.request<InstalledConnector>({
    method: 'PATCH',
    path: `/local/connectors/${encodeURIComponent(id)}`,
    body: patch,
  });
  return r.data;
}

export async function deleteConnector(api: RokBotApi, id: string): Promise<void> {
  await api.transport.request({
    method: 'DELETE',
    path: `/local/connectors/${encodeURIComponent(id)}`,
  });
}

export async function testConnector(api: RokBotApi, id: string): Promise<ConnectorHealthResult> {
  const r = await api.transport.request<ConnectorHealthResult>({
    method: 'POST',
    path: `/local/connectors/${encodeURIComponent(id)}/test`,
    body: {},
  });
  return r.data;
}

export async function importRokBotApp(api: RokBotApi, pkg: RokBotAppPackage | Record<string, unknown>): Promise<unknown> {
  const r = await api.transport.request({
    method: 'POST',
    path: '/local/connectors/import',
    body: pkg,
  });
  return r.data;
}

export async function listConnectorAccounts(api: RokBotApi, connectorId?: string): Promise<ConnectorAccount[]> {
  const path = connectorId
    ? `/local/connectors/${encodeURIComponent(connectorId)}/accounts`
    : '/local/connectors/accounts';
  const r = await api.transport.request<ConnectorAccount[] | { accounts: ConnectorAccount[] }>({
    method: 'GET',
    path,
  });
  return Array.isArray(r.data) ? r.data : (r.data?.accounts ?? []);
}

export async function beginConnectorOAuth(api: RokBotApi, connectorId: string, body?: {
      label?: string;
      returnTo?: string;
      redirectUri?: string;
      strategy?: 'auto' | 'mcp-dcr' | 'composio' | 'oauth-app';
      authorizeUrl?: string;
      tokenUrl?: string;
      clientId?: string;
      clientSecret?: string;
      scopes?: string[];
    }): Promise<BeginOAuthResponse> {
  const r = await api.transport.request<BeginOAuthResponse>({
    method: 'POST',
    path: `/local/connectors/${encodeURIComponent(connectorId)}/authorize`,
    body: body ?? { returnTo: 'client' },
  });
  return r.data;
}

export async function getConnectorOAuthStatus(api: RokBotApi, state: string): Promise<{
    ok: boolean;
    state: string;
    connectorId: string;
    status: 'pending' | 'completed' | 'error';
    accountId?: string;
    error?: string;
  }> {
  const r = await api.transport.request<{
    ok: boolean;
    state: string;
    connectorId: string;
    status: 'pending' | 'completed' | 'error';
    accountId?: string;
    error?: string;
  }>({
    method: 'GET',
    path: `/local/connectors/oauth/status?state=${encodeURIComponent(state)}`,
  });
  return r.data;
}

export async function getConnectorOAuthApp(api: RokBotApi, connectorId: string): Promise<{
    ok: boolean;
    connectorId: string;
    redirectUri: string;
    oauthApp: ConnectorOAuthAppMeta;
    defaults: BeginOAuthResponse['defaults'] | null;
  }> {
  const r = await api.transport.request<{
    ok: boolean;
    connectorId: string;
    redirectUri: string;
    oauthApp: ConnectorOAuthAppMeta;
    defaults: BeginOAuthResponse['defaults'] | null;
  }>({
    method: 'GET',
    path: `/local/connectors/${encodeURIComponent(connectorId)}/oauth-app`,
  });
  return r.data;
}

export async function saveConnectorOAuthApp(api: RokBotApi, connectorId: string, body: {
      clientId: string;
      clientSecret?: string | null;
      authorizeUrl?: string;
      tokenUrl?: string;
      scopes?: string[];
      tokenEndpointAuthMethod?: 'client_secret_post' | 'client_secret_basic' | 'none';
    }): Promise<{ ok: boolean; redirectUri: string; oauthApp: ConnectorOAuthAppMeta }> {
  const r = await api.transport.request<{
    ok: boolean;
    redirectUri: string;
    oauthApp: ConnectorOAuthAppMeta;
  }>({
    method: 'PUT',
    path: `/local/connectors/${encodeURIComponent(connectorId)}/oauth-app`,
    body,
  });
  return r.data;
}

export async function deleteConnectorOAuthApp(api: RokBotApi, connectorId: string): Promise<void> {
  await api.transport.request({
    method: 'DELETE',
    path: `/local/connectors/${encodeURIComponent(connectorId)}/oauth-app`,
  });
}

export async function getConnectorGateways(api: RokBotApi): Promise<{ ok: boolean; composio: ComposioGatewayStatus }> {
  const r = await api.transport.request<{ ok: boolean; composio: ComposioGatewayStatus }>({
    method: 'GET',
    path: '/local/connectors/gateways',
  });
  return r.data;
}

export async function saveComposioGateway(api: RokBotApi, body: {
    apiKey?: string | null;
    enabled?: boolean;
    baseUrl?: string;
  }): Promise<{ ok: boolean; composio: ComposioGatewayStatus }> {
  const r = await api.transport.request<{ ok: boolean; composio: ComposioGatewayStatus }>({
    method: 'PUT',
    path: '/local/connectors/gateways/composio',
    body,
  });
  return r.data;
}

export async function testComposioGateway(api: RokBotApi): Promise<{
    ok: boolean;
    latencyMs: number;
    authConfigCount?: number;
    error?: string;
  }> {
  const r = await api.transport.request<{
    ok: boolean;
    latencyMs: number;
    authConfigCount?: number;
    error?: string;
  }>({
    method: 'POST',
    path: '/local/connectors/gateways/composio/test',
    body: {},
  });
  return r.data;
}

export async function listComposioToolkits(api: RokBotApi, query?: string): Promise<{
    ok: boolean;
    configured: boolean;
    toolkits: ComposioToolkitItem[];
  }> {
  const qs = query?.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
  const r = await api.transport.request<{
    ok: boolean;
    configured: boolean;
    toolkits: ComposioToolkitItem[];
  }>({
    method: 'GET',
    path: `/local/connectors/gateways/composio/toolkits${qs}`,
  });
  return r.data;
}

export async function listConnectorPlugins(api: RokBotApi): Promise<{
    ok: boolean;
    revision: number;
    packs: LoadedConnectorPackInfo[];
    connectors: ConnectorCatalogItem[];
  }> {
  const r = await api.transport.request<{
    ok: boolean;
    revision: number;
    packs: LoadedConnectorPackInfo[];
    connectors: ConnectorCatalogItem[];
  }>({
    method: 'GET',
    path: '/local/connectors/plugins',
  });
  return r.data;
}

export async function installConnectorPlugin(api: RokBotApi, body: {
    manifest?: Record<string, unknown>;
    bundleUrl?: string;
    sha256?: string;
  }): Promise<{ ok: boolean; pack: LoadedConnectorPackInfo; revision: number; catalogCount: number }> {
  const r = await api.transport.request<{
    ok: boolean;
    pack: LoadedConnectorPackInfo;
    revision: number;
    catalogCount: number;
  }>({
    method: 'POST',
    path: '/local/connectors/plugins/install',
    body,
  });
  return r.data;
}

export async function reloadConnectorPlugins(api: RokBotApi): Promise<{
    ok: boolean;
    revision: number;
    packs: LoadedConnectorPackInfo[];
    dynamicConnectorCount: number;
    catalogCount: number;
  }> {
  const r = await api.transport.request<{
    ok: boolean;
    revision: number;
    packs: LoadedConnectorPackInfo[];
    dynamicConnectorCount: number;
    catalogCount: number;
  }>({
    method: 'POST',
    path: '/local/connectors/plugins/reload',
    body: {},
  });
  return r.data;
}

export async function deleteConnectorPlugin(api: RokBotApi, packId: string): Promise<{ ok: boolean; id: string; revision: number }> {
  const r = await api.transport.request<{ ok: boolean; id: string; revision: number }>({
    method: 'DELETE',
    path: `/local/connectors/plugins/${encodeURIComponent(packId)}`,
  });
  return r.data;
}

export async function connectConnectorAccount(api: RokBotApi, connectorId: string, body: {
      label?: string;
      email?: string;
      token?: string;
      accessToken?: string;
      apiKey?: string;
      appId?: string;
      appSecret?: string;
      appKey?: string;
      corpId?: string;
      agentId?: string;
      corpSecret?: string;
      webhookUrl?: string;
      region?: string;
      connectionString?: string;
      mode?: string;
      demo?: boolean;
      verify?: boolean;
      code?: string;
      state?: string;
      callbackUrl?: string;
      redirectUri?: string;
    }): Promise<ConnectorAccount & { health?: ConnectorHealthResult }> {
  const r = await api.transport.request<
    ConnectorAccount | { account: ConnectorAccount; health?: ConnectorHealthResult }
  >({
    method: 'POST',
    path: `/local/connectors/${encodeURIComponent(connectorId)}/accounts`,
    body,
  });
  const d = r.data as ConnectorAccount & {
    account?: ConnectorAccount;
    health?: ConnectorHealthResult;
  };
  const acct = d.account ?? d;
  return d.health ? { ...acct, health: d.health } : acct;
}

export async function deleteConnectorAccount(api: RokBotApi, connectorId: string, accountId: string): Promise<void> {
  await api.transport.request({
    method: 'DELETE',
    path: `/local/connectors/${encodeURIComponent(connectorId)}/accounts/${encodeURIComponent(accountId)}`,
  });
}

export async function getBotToolPermissions(api: RokBotApi, agentId: string): Promise<BotToolPermissions> {
  const r = await api.transport.request<BotToolPermissions>({
    method: 'GET',
    path: `/local/agents/${encodeURIComponent(agentId)}/tool-permissions`,
  });
  return r.data;
}

export async function updateBotToolPermissions(api: RokBotApi, agentId: string, body: {
      defaultLevel?: ToolPermissionLevel;
      tools?: Record<string, ToolPermissionLevel | 'inherit' | '' | null>;
      connectors?: Record<string, ToolPermissionLevel | 'inherit' | '' | null>;
    }): Promise<BotToolPermissions> {
  const r = await api.transport.request<BotToolPermissions>({
    method: 'PUT',
    path: `/local/agents/${encodeURIComponent(agentId)}/tool-permissions`,
    body,
  });
  return r.data;
}

export async function sendComputerCuaCommand(api: RokBotApi, computerId: string, action: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const r = await api.transport.request<Record<string, unknown>>({
    method: 'POST',
    path: `/local/computers/${encodeURIComponent(computerId)}/cua`,
    body: { action, args },
    timeoutMs: 30_000,
  });
  return r.data;
}

export async function getBotProactive(api: RokBotApi, agentId: string): Promise<Record<string, unknown>> {
  const r = await api.transport.request<Record<string, unknown>>({
    method: 'GET',
    path: `/local/agents/${encodeURIComponent(agentId)}/proactive`,
  });
  return r.data;
}

export async function updateBotProactive(api: RokBotApi, agentId: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const r = await api.transport.request<Record<string, unknown>>({
    method: 'PUT',
    path: `/local/agents/${encodeURIComponent(agentId)}/proactive`,
    body,
  });
  return r.data;
}

export async function testBotProactive(api: RokBotApi, agentId: string): Promise<Record<string, unknown>> {
  const r = await api.transport.request<Record<string, unknown>>({
    method: 'POST',
    path: `/local/agents/${encodeURIComponent(agentId)}/proactive/test`,
    body: {},
  });
  return r.data;
}

export async function getProfile(api: RokBotApi): Promise<UserProfilePayload> {
  const r = await api.transport.request<UserProfilePayload>({
    method: 'GET',
    path: '/local/profile',
  });
  return r.data;
}

export async function updateProfile(api: RokBotApi, body: {
    displayName?: string;
    avatarDataUrl?: string | null;
  }): Promise<UserProfilePayload> {
  const r = await api.transport.request<UserProfilePayload>({
    method: 'PUT',
    path: '/local/profile',
    body,
  });
  return r.data;
}

export async function deleteProfileAvatar(api: RokBotApi): Promise<{ ok?: boolean; profile?: UserProfilePayload }> {
  try {
    const r = await api.transport.request<{ ok?: boolean; profile?: UserProfilePayload }>({
      method: 'DELETE',
      path: '/local/profile/avatar',
    });
    return r.data;
  } catch (err) {
    if (!isLegacyNotFoundError(err)) throw err;
    const cur = await api.transport
      .request<Record<string, unknown>>({ method: 'GET', path: '/local/profile' })
      .then((r) => (r.data && typeof r.data === 'object' ? r.data : {}))
      .catch(() => ({} as Record<string, unknown>));
    const displayName = typeof cur.displayName === 'string' ? cur.displayName : '';
    const r = await api.transport.request<{ ok?: boolean; profile?: UserProfilePayload }>({
      method: 'PUT',
      path: '/local/profile',
      body: { displayName, avatarDataUrl: null },
    });
    return r.data;
  }
}

export async function changePassword(api: RokBotApi, currentPassword: string, newPassword: string, revokeOtherDevices?: boolean): Promise<{ ok?: boolean; revokedDevicesCount?: number } | void> {
  const r = await api.transport.request<{ ok?: boolean; revokedDevicesCount?: number }>({
    method: 'POST',
    path: '/local/account/password',
    body: {
      currentPassword,
      newPassword,
      ...(revokeOtherDevices !== undefined ? { revokeOtherDevices } : {}),
    },
  });
  return r.data;
}

export async function getUsageReport(api: RokBotApi, params: {
    range?: 'today' | '7d' | '30d' | 'all' | 'custom';
    from?: string;
    to?: string;
    scope?: 'self' | 'all';
    timeZone?: string;
    agent?: string;
    model?: string;
    provider?: string;
    profile?: string;
    kind?: string;
    role?: string;
    subagentId?: string;
    user?: string;
    status?: string;
    offset?: number;
    limit?: number;
  }): Promise<UsageReportResponse> {
  const qs = new URLSearchParams();
  const tz =
    params.timeZone ||
    (typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC');
  if (params.range) qs.set('range', params.range);
  if (params.from) qs.set('from', params.from);
  if (params.to) qs.set('to', params.to);
  if (params.scope) qs.set('scope', params.scope);
  if (tz) qs.set('timeZone', tz);
  if (params.agent) qs.set('agent', params.agent);
  if (params.model) qs.set('model', params.model);
  if (params.provider) qs.set('provider', params.provider);
  if (params.profile) qs.set('profile', params.profile);
  if (params.kind) qs.set('kind', params.kind);
  if (params.role) qs.set('role', params.role);
  if (params.subagentId) qs.set('subagentId', params.subagentId);
  if (params.user) qs.set('user', params.user);
  if (params.status) qs.set('status', params.status);
  if (params.offset !== undefined) qs.set('offset', String(params.offset));
  if (params.limit !== undefined) qs.set('limit', String(params.limit));
  try {
    const r = await api.transport.request<UsageReportResponse>({
      method: 'GET',
      path: `/local/usage/report?${qs.toString()}`,
    });
    return r.data;
  } catch (err) {
    if (!isLegacyNotFoundError(err)) throw err;
    const period = params.range === '7d' || params.range === '30d' ? params.range : 'today';
    const summary = await api.getUsageSummary(period, tz);
    const total = Number(summary.total ?? 0);
    const input = Number(summary.input ?? 0);
    const output = Number(summary.output ?? 0);
    const today = new Date().toISOString().slice(0, 10);
    return {
      version: 2,
      timeZone: tz,
      generatedAt: new Date().toISOString(),
      today,
      range: { id: period, from: today, to: today, days: 1, unit: 'hour' },
      previous: null,
      filters: {},
      priced: false,
      currency: null,
      totals: {
        requests: 0,
        input,
        output,
        cached: 0,
        cacheWrite: 0,
        reasoning: 0,
        total,
        failed: 0,
        cancelled: 0,
        statusRecorded: 0,
        durationRecorded: 0,
        ttftRecorded: 0,
        avgDurationMs: null,
        p50DurationMs: null,
        p95DurationMs: null,
        avgTtftMs: null,
        p50TtftMs: null,
        outputTokensPerSec: null,
        totalTokensPerSec: null,
        failureRate: null,
        cacheHitRate: null,
        cost: null,
        costRecorded: 0,
      },
      previousTotals: null,
      changes: null,
      series: [],
      buckets: [],
      dimensions: { model: [], provider: [], profile: [], kind: [], agent: [], user: [] },
      options: {},
      recorded: { rows: 0, agent: 0, duration: 0, status: 0, profile: 0 },
      requests: { total: 0, offset: 0, limit: params.limit ?? 20, items: [] },
    };
  }
}

export async function exportUsageCsv(api: RokBotApi, params: {
    range?: 'today' | '7d' | '30d' | 'all' | 'custom';
    from?: string;
    to?: string;
    scope?: 'self' | 'all';
    timeZone?: string;
    agent?: string;
    model?: string;
    provider?: string;
    profile?: string;
    kind?: string;
    role?: string;
    subagentId?: string;
    user?: string;
    status?: string;
  }): Promise<{ filename: string; csv: string; count?: number }> {
  const qs = new URLSearchParams({ export: 'csv' });
  const tz =
    params.timeZone ||
    (typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC');
  if (params.range) qs.set('range', params.range);
  if (params.from) qs.set('from', params.from);
  if (params.to) qs.set('to', params.to);
  if (params.scope) qs.set('scope', params.scope);
  if (tz) qs.set('timeZone', tz);
  if (params.agent) qs.set('agent', params.agent);
  if (params.model) qs.set('model', params.model);
  if (params.provider) qs.set('provider', params.provider);
  if (params.profile) qs.set('profile', params.profile);
  if (params.kind) qs.set('kind', params.kind);
  if (params.role) qs.set('role', params.role);
  if (params.subagentId) qs.set('subagentId', params.subagentId);
  if (params.user) qs.set('user', params.user);
  if (params.status) qs.set('status', params.status);
  const r = await api.transport.request<string | { filename?: string; csv?: string; count?: number }>({
    method: 'GET',
    path: `/local/usage/report?${qs.toString()}`,
    headers: { Accept: 'application/json' },
  });
  if (typeof r.data === 'string') {
    const disp = r.headers['content-disposition'] || r.headers['Content-Disposition'] || '';
    const match = /filename="?([^";]+)"?/i.exec(disp);
    return {
      filename: match?.[1] || `rokbot-usage-${params.range ?? 'today'}.csv`,
      csv: r.data,
    };
  }
  return {
    filename: r.data?.filename || `rokbot-usage-${params.range ?? 'today'}.csv`,
    csv: r.data?.csv || '',
    count: r.data?.count,
  };
}

export async function getUsageSummary(api: RokBotApi, period: 'today' | '7d' | '30d', timeZone?: string): Promise<Record<string, unknown>> {
  const qs = new URLSearchParams({ period });
  if (timeZone) qs.set('timeZone', timeZone);
  const r = await api.transport.request<Record<string, unknown>>({
    method: 'GET',
    path: `/local/usage?${qs.toString()}`,
  });
  return r.data;
}

export async function getComputers(api: RokBotApi): Promise<{
    available: boolean;
    computerControlEnabled?: boolean;
    cuaPluginEnabled?: boolean;
    hostLocalAvailable?: boolean;
    computers: ComputerNodeInfo[];
  }> {
  const r = await api.transport.request<{
    available: boolean;
    computerControlEnabled?: boolean;
    cuaPluginEnabled?: boolean;
    hostLocalAvailable?: boolean;
    computers: ComputerNodeInfo[];
  }>({
    method: 'GET',
    path: '/local/computers',
  });
  return r.data;
}

export async function setComputerControlEnabled(api: RokBotApi, enabled: boolean): Promise<{ ok: boolean; enabled: boolean }> {
  const r = await api.transport.request<{ ok: boolean; enabled: boolean }>({
    method: 'PATCH',
    path: '/local/computers/cua/settings',
    body: { enabled },
  });
  return r.data;
}

export async function updateComputer(api: RokBotApi, computerId: string, patch: { label?: string; cuaEnabled?: boolean }): Promise<{ ok: boolean; computer?: ComputerNodeInfo }> {
  const r = await api.transport.request<{ ok: boolean; computer?: ComputerNodeInfo }>({
    method: 'PATCH',
    path: `/local/computers/${encodeURIComponent(computerId)}`,
    body: patch,
  });
  return r.data;
}

export async function emergencyStopComputer(api: RokBotApi, computerId: string, reason?: string): Promise<{ ok: boolean; computerId: string; stopped: boolean }> {
  const r = await api.transport.request<{ ok: boolean; computerId: string; stopped: boolean }>({
    method: 'POST',
    path: `/local/computers/${encodeURIComponent(computerId)}/cua/stop`,
    body: reason ? { reason } : {},
  });
  return r.data;
}

export async function resetComputerEmergencyStop(api: RokBotApi, computerId: string): Promise<{ ok: boolean; computerId: string; stopped: boolean }> {
  const r = await api.transport.request<{ ok: boolean; computerId: string; stopped: boolean }>({
    method: 'POST',
    path: `/local/computers/${encodeURIComponent(computerId)}/cua/reset-stop`,
    body: {},
  });
  return r.data;
}

export async function getDeviceInfo(api: RokBotApi): Promise<{
    deviceId: string;
    name: string;
    kind: string;
    pushCapable?: boolean;
    push?: Record<string, unknown>;
  }> {
  const r = await api.transport.request<{
    deviceId: string;
    name: string;
    kind: string;
    pushCapable?: boolean;
    push?: Record<string, unknown>;
  }>({ method: 'GET', path: '/local/device' });
  return r.data;
}

export async function updateDeviceInfo(api: RokBotApi, body: Record<string, unknown>): Promise<unknown> {
  const r = await api.transport.request({ method: 'PUT', path: '/local/device', body });
  return r.data;
}

export async function testPush(api: RokBotApi, agentId?: string): Promise<Record<string, unknown>> {
  const r = await api.transport.request<Record<string, unknown>>({
    method: 'POST',
    path: '/local/device/push/test',
    body: { ...(agentId ? { agentId } : {}), bypassForeground: true },
  });
  return r.data;
}

export async function revokeDevice(api: RokBotApi): Promise<void> {
  await api.transport.request({ method: 'POST', path: '/local/device/revoke', body: {} });
}

export async function getNotificationSettings(api: RokBotApi): Promise<{ frequency: 'every-reply' | 'task-complete' }> {
  const r = await api.transport.request<{ frequency: 'every-reply' | 'task-complete' }>({
    method: 'GET',
    path: '/local/notification-settings',
  });
  return r.data;
}

export async function updateNotificationSettings(api: RokBotApi, frequency: 'every-reply' | 'task-complete'): Promise<{ frequency: string }> {
  const r = await api.transport.request<{ frequency: string }>({
    method: 'PUT',
    path: '/local/notification-settings',
    body: { frequency },
  });
  return r.data;
}

export async function getNotifications(api: RokBotApi): Promise<NotificationItem[]> {
  const r = await api.transport.request<NotificationItem[] | { items?: NotificationItem[] }>({
    method: 'GET',
    path: '/notifications',
  });
  if (Array.isArray(r.data)) return r.data;
  if (r.data && typeof r.data === 'object' && Array.isArray(r.data.items)) return r.data.items;
  return [];
}

export async function clearNotifications(api: RokBotApi): Promise<void> {
  await api.transport.request({ method: 'DELETE', path: '/notifications' });
}

export async function markNotificationsReadAll(api: RokBotApi): Promise<void> {
  await api.transport.request({ method: 'POST', path: '/notifications/read-all', body: {} });
}

export async function sendTestNotification(api: RokBotApi, agentId?: string): Promise<void> {
  await api.transport.request({
    method: 'POST',
    path: '/notifications/test',
    body: agentId ? { agentId } : {},
  });
}

export async function getActivityInbox(api: RokBotApi, query: { status?: ActivityInboxStatus | 'unresolved'; agentId?: string; limit?: number } = {}): Promise<ActivityInboxItem[]> {
  const qs = new URLSearchParams();
  if (query.status) qs.set('status', query.status);
  if (query.agentId) qs.set('agentId', query.agentId);
  if (query.limit !== undefined) qs.set('limit', String(query.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const r = await api.transport.request<ActivityInboxItem[] | { items?: ActivityInboxItem[] }>({
    method: 'GET',
    path: `/local/activity-inbox${suffix}`,
  });
  if (Array.isArray(r.data)) return r.data;
  if (r.data && typeof r.data === 'object' && Array.isArray(r.data.items)) {
    return r.data.items;
  }
  return [];
}

export async function markAllActivityInboxRead(api: RokBotApi): Promise<void> {
  await api.transport.request({
    method: 'POST',
    path: '/local/activity-inbox/read-all',
    body: {},
  });
}

export async function setActivityInboxState(api: RokBotApi, itemId: string, state: ActivityInboxStatus, resolution?: string): Promise<Record<string, unknown>> {
  const r = await api.transport.request<Record<string, unknown>>({
    method: 'POST',
    path: `/local/activity-inbox/${encodeURIComponent(itemId)}/state`,
    body: { state, ...(resolution !== undefined ? { resolution } : {}) },
  });
  return r.data ?? {};
}
