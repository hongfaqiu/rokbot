import type { CanvasDetailResponse, CanvasListResponse, CanvasVisibility, PluginListResponse } from '@rokbot/protocol';
import type { RokBotApi } from '../api-client';
import type { AgyMachineInfo, AgyLanPortItem, InstalledPluginRecord, PluginRuntimePayload, MarketplacePluginItem, PluginActionResult, WebhookRecord, FreeModelPreset, QuickConnectResult } from './types';

export async function deleteLibraryFile(api: RokBotApi, agentId: string, name: string): Promise<void> {
  await api.transport.request({ method: 'DELETE', path: '/local/files', body: { agentId, name } });
}

export async function downloadLibraryFileBase64(api: RokBotApi, agentId: string, name: string): Promise<string> {
  const r = await api.transport.request<string>({
    method: 'GET',
    path: `/local/files/content?agentId=${encodeURIComponent(agentId)}&name=${encodeURIComponent(name)}`,
    responseType: 'base64',
  });
  return r.data;
}

export async function listCanvases(api: RokBotApi, agentId: string): Promise<CanvasListResponse> {
  const r = await api.transport.request<CanvasListResponse>({
    method: 'GET',
    path: `/local/canvases?agentId=${encodeURIComponent(agentId)}`,
  });
  return r.data;
}

export async function getCanvas(api: RokBotApi, id: string): Promise<CanvasDetailResponse> {
  const r = await api.transport.request<CanvasDetailResponse>({
    method: 'GET',
    path: `/local/canvases/${encodeURIComponent(id)}`,
  });
  return r.data;
}

export async function getCanvasFrameHtml(api: RokBotApi, id: string): Promise<string> {
  const r = await api.transport.request<string>({
    method: 'GET',
    path: `/canvas/app/${encodeURIComponent(id)}/frame`,
    responseType: 'text',
  });
  return typeof r.data === 'string' ? r.data : '';
}

export async function deleteCanvas(api: RokBotApi, id: string): Promise<void> {
  await api.transport.request({ method: 'DELETE', path: `/local/canvases/${encodeURIComponent(id)}` });
}

export async function setCanvasVisibility(api: RokBotApi, id: string, visibility: CanvasVisibility): Promise<CanvasDetailResponse> {
  const r = await api.transport.request<CanvasDetailResponse>({
    method: 'POST',
    path: `/local/canvases/${encodeURIComponent(id)}/visibility`,
    body: { visibility },
  });
  return r.data;
}

export async function listCanvasAnnotations(api: RokBotApi, canvasId: string): Promise<Array<{
    id: string;
    canvasId: string;
    userId: string;
    xPct: number;
    yPct: number;
    selector: string;
    comment: string;
    status: 'open' | 'resolved';
    createdAtMs: number;
  }>> {
  const r = await api.transport.request<{
    annotations?: Array<{
      id: string;
      canvasId: string;
      userId: string;
      xPct: number;
      yPct: number;
      selector: string;
      comment: string;
      status: 'open' | 'resolved';
      createdAtMs: number;
    }>;
  }>({
    method: 'GET',
    path: `/local/canvases/${encodeURIComponent(canvasId)}/annotations`,
  });
  return Array.isArray(r.data?.annotations) ? r.data.annotations : [];
}

export async function createCanvasAnnotation(api: RokBotApi, canvasId: string, payload: { xPct: number; yPct: number; selector?: string; comment: string; sendToBot?: boolean }) {
  const r = await api.transport.request<{
    ok: boolean;
    sentToBot?: boolean;
    annotation: {
      id: string;
      canvasId: string;
      userId: string;
      xPct: number;
      yPct: number;
      selector: string;
      comment: string;
      status: 'open' | 'resolved';
      createdAtMs: number;
    };
  }>({
    method: 'POST',
    path: `/local/canvases/${encodeURIComponent(canvasId)}/annotations`,
    body: payload,
  });
  return r.data;
}

export async function updateCanvasAnnotationStatus(api: RokBotApi, canvasId: string, annotationId: string, status: 'open' | 'resolved') {
  const r = await api.transport.request<{
    ok: boolean;
    annotation: {
      id: string;
      canvasId: string;
      userId: string;
      xPct: number;
      yPct: number;
      selector: string;
      comment: string;
      status: 'open' | 'resolved';
      createdAtMs: number;
    };
  }>({
    method: 'PATCH',
    path: `/local/canvases/${encodeURIComponent(canvasId)}/annotations/${encodeURIComponent(annotationId)}`,
    body: { status },
  });
  return r.data;
}

export async function deleteCanvasAnnotation(api: RokBotApi, canvasId: string, annotationId: string): Promise<void> {
  await api.transport.request({
    method: 'DELETE',
    path: `/local/canvases/${encodeURIComponent(canvasId)}/annotations/${encodeURIComponent(annotationId)}`,
  });
}

export async function listPlugins(api: RokBotApi): Promise<PluginListResponse> {
  const r = await api.transport.request<PluginListResponse>({ method: 'GET', path: '/local/plugins' });
  return r.data;
}

export async function searchMarketplace(api: RokBotApi, q = ''): Promise<{ ok: boolean; items: Array<Record<string, unknown>> }> {
  const r = await api.transport.request<{ ok: boolean; items: Array<Record<string, unknown>> }>({
    method: 'GET',
    path: `/local/plugins/marketplace?q=${encodeURIComponent(q)}`,
  });
  return r.data;
}

export async function installPlugin(api: RokBotApi, pluginId: string, machineId?: string): Promise<void> {
  await api.transport.request({
    method: 'POST',
    path: '/local/plugins/marketplace/install',
    body: { pluginId, ...(machineId ? { machineId } : {}) },
  });
}

export async function uninstallPlugin(api: RokBotApi, pluginId: string, machineId?: string): Promise<void> {
  await api.transport.request({
    method: 'POST',
    path: '/local/plugins/marketplace/uninstall',
    body: { pluginId, ...(machineId ? { machineId } : {}) },
  });
}

export async function togglePlugin(api: RokBotApi, pluginId: string, enabled: boolean, machineId?: string): Promise<void> {
  await api.transport.request({
    method: 'POST',
    path: '/local/plugins/marketplace/toggle',
    body: { pluginId, enabled, ...(machineId ? { machineId } : {}) },
  });
}

export async function getPluginRuntime(api: RokBotApi, agentId?: string): Promise<PluginRuntimePayload> {
  const qs = agentId ? `?agentId=${encodeURIComponent(agentId)}` : '';
  const r = await api.transport.request<PluginRuntimePayload>({
    method: 'GET',
    path: `/local/plugins/runtime${qs}`,
  });
  return r.data;
}

export async function getPluginMarketplace(api: RokBotApi, q = '', category = 'all'): Promise<{ ok: boolean; items: MarketplacePluginItem[]; categories?: string[] }> {
  const params = new URLSearchParams();
  if (q.trim()) params.set('q', q.trim());
  if (category && category !== 'all') params.set('category', category);
  const qs = params.toString();
  const r = await api.transport.request<{
    ok: boolean;
    items: MarketplacePluginItem[];
    categories?: string[];
  }>({
    method: 'GET',
    path: `/local/plugins/marketplace${qs ? `?${qs}` : ''}`,
  });
  return r.data;
}

export async function createCustomPlugin(api: RokBotApi, body: {
    manifest?: Record<string, unknown>;
    config?: Record<string, unknown>;
    enabled?: boolean;
  } | Record<string, unknown>): Promise<{ ok: boolean; id: string; plugin: InstalledPluginRecord }> {
  const r = await api.transport.request<{ ok: boolean; id: string; plugin: InstalledPluginRecord }>({
    method: 'POST',
    path: '/local/plugins/custom',
    body,
  });
  return r.data;
}

export async function updatePluginConfig(api: RokBotApi, pluginId: string, config: Record<string, unknown>): Promise<{ ok: boolean; id: string; config: Record<string, unknown>; plugin: InstalledPluginRecord }> {
  const r = await api.transport.request<{
    ok: boolean;
    id: string;
    config: Record<string, unknown>;
    plugin: InstalledPluginRecord;
  }>({
    method: 'PATCH',
    path: `/local/plugins/${encodeURIComponent(pluginId)}/config`,
    body: { config },
  });
  return r.data;
}

export async function executePluginAction(api: RokBotApi, pluginId: string, body: {
      actionId?: string;
      slotId?: string;
      agentId?: string;
      payload?: Record<string, unknown>;
    }): Promise<PluginActionResult> {
  const r = await api.transport.request<PluginActionResult>({
    method: 'POST',
    path: `/local/plugins/${encodeURIComponent(pluginId)}/action`,
    body,
  });
  return r.data;
}

export async function reloadPlugin(api: RokBotApi, pluginId?: string): Promise<{ ok: boolean; pluginId: string | null; plugins: InstalledPluginRecord[] }> {
  const r = await api.transport.request<{ ok: boolean; pluginId: string | null; plugins: InstalledPluginRecord[] }>({
    method: 'POST',
    path: '/local/plugins/marketplace/reload',
    body: pluginId ? { pluginId } : {},
  });
  return r.data;
}

export async function upgradePlugin(api: RokBotApi, body: {
    pluginId: string;
    registryUrl?: string;
    bundle?: Record<string, unknown>;
  }): Promise<{ ok: boolean; id: string; plugin: InstalledPluginRecord }> {
  const r = await api.transport.request<{ ok: boolean; id: string; plugin: InstalledPluginRecord }>({
    method: 'POST',
    path: '/local/plugins/marketplace/upgrade',
    body,
  });
  return r.data;
}

export async function listPluginTriggers(api: RokBotApi, pluginId?: string): Promise<{
    ok: boolean;
    triggers: Array<Record<string, unknown>>;
    history: Array<Record<string, unknown>>;
    bots: Array<{ id: string; name: string; title: string; isGroup: boolean }>;
  }> {
  const qs = pluginId ? `?pluginId=${encodeURIComponent(pluginId)}` : '';
  const r = await api.transport.request<{
    ok: boolean;
    triggers: Array<Record<string, unknown>>;
    history: Array<Record<string, unknown>>;
    bots: Array<{ id: string; name: string; title: string; isGroup: boolean }>;
  }>({ method: 'GET', path: `/local/plugins/triggers${qs}` });
  return r.data;
}

export async function createPluginTrigger(api: RokBotApi, body: Record<string, unknown>): Promise<{ ok: boolean; trigger: Record<string, unknown> }> {
  const r = await api.transport.request<{ ok: boolean; trigger: Record<string, unknown> }>({
    method: 'POST',
    path: '/local/plugins/triggers',
    body,
  });
  return r.data;
}

export async function updatePluginTrigger(api: RokBotApi, id: string, patch: Record<string, unknown>): Promise<{ ok: boolean; trigger: Record<string, unknown> }> {
  const r = await api.transport.request<{ ok: boolean; trigger: Record<string, unknown> }>({
    method: 'PATCH',
    path: `/local/plugins/triggers/${encodeURIComponent(id)}`,
    body: patch,
  });
  return r.data;
}

export async function deletePluginTrigger(api: RokBotApi, id: string): Promise<{ ok: boolean; deleted: boolean; id: string }> {
  const r = await api.transport.request<{ ok: boolean; deleted: boolean; id: string }>({
    method: 'DELETE',
    path: `/local/plugins/triggers/${encodeURIComponent(id)}`,
  });
  return r.data;
}

export async function testPluginTrigger(api: RokBotApi, id: string): Promise<{ ok: boolean; triggerId: string; results: Record<string, unknown> }> {
  const r = await api.transport.request<{ ok: boolean; triggerId: string; results: Record<string, unknown> }>({
    method: 'POST',
    path: `/local/plugins/triggers/${encodeURIComponent(id)}/test`,
    body: {},
  });
  return r.data;
}

export async function listAgyMachines(api: RokBotApi): Promise<AgyMachineInfo[]> {
  try {
    const r = await api.transport.request<{ ok: boolean; machines?: AgyMachineInfo[] }>({
      method: 'GET',
      path: '/local/plugins/agy-remote/machines',
    });
    return Array.isArray(r.data?.machines) ? r.data.machines : [];
  } catch {
    return [];
  }
}

export async function getAgyLanPorts(api: RokBotApi, machineId?: string): Promise<AgyLanPortItem[]> {
  try {
    const r = await api.executePluginAction('agy-remote', {
      actionId: 'lan.ports',
      payload: machineId ? { machineId } : {},
    });
    const data = r.data as { ports?: AgyLanPortItem[] } | undefined;
    return Array.isArray(data?.ports) ? data.ports : [];
  } catch {
    return [];
  }
}

export async function listWorkbenchProxyMachines(api: RokBotApi): Promise<
    Array<{
      machineId: string;
      label: string;
      platform: string;
      hubOnline: boolean;
      runningCount: number;
      waitingCount: number;
      engines?: { codex?: boolean; claude?: boolean; agy?: boolean; acp?: boolean };
      transport: 'tunnel' | 'direct' | 'local-hub';
      isHostLocal?: boolean;
    }>
  > {
  try {
    const r = await api.transport.request<{
      ok: boolean;
      machines?: Array<{
        machineId: string;
        label: string;
        platform: string;
        hubOnline: boolean;
        runningCount: number;
        waitingCount: number;
        engines?: { codex?: boolean; claude?: boolean; agy?: boolean; acp?: boolean };
        transport: 'tunnel' | 'direct' | 'local-hub';
        isHostLocal?: boolean;
      }>;
    }>({
      method: 'GET',
      path: '/local/plugins/coding-workbench/proxy-machines',
    });
    return Array.isArray(r.data?.machines) ? r.data.machines : [];
  } catch {
    return [];
  }
}

export async function getMcpStatus(api: RokBotApi): Promise<{
    ok: boolean;
    endpointUrl: string;
    capabilities: {
      protocolVersions: string[];
      modules: Array<{ id: string; version: string; toolCount: number }>;
      toolCount: number;
      resourceCount: number;
      resourceTemplateCount: number;
      promptCount: number;
      availableScopes: string[];
      defaultScopes: string[];
    };
    activeTokenCount: number;
    recentHandoffCount: number;
    tools: Array<{ name: string; title?: string; description: string; requiredScope: string }>;
    toolDefinitions: Array<{
      id: string;
      name: string;
      description: { zh: string; en: string };
      format: 'antigravity-plugin' | 'json' | 'toml';
      configRelative: string;
    }>;
    snippets: Record<string, { config: string; cliCommand?: string; format: 'json' | 'toml' }>;
  }> {
  const r = await api.transport.request({
    method: 'GET',
    path: '/local/mcp/status',
  });
  return r.data as ReturnType<RokBotApi['getMcpStatus']> extends Promise<infer T> ? T : never;
}

export async function listMcpTokens(api: RokBotApi): Promise<Array<{
    id: string;
    userId: string;
    name: string;
    clientKind: string;
    tokenPrefix: string;
    scopes: string[];
    allowedAgentIds: string[] | null;
    lastUsedAtMs: number | null;
    expiresAtMs: number | null;
    revokedAtMs: number | null;
    createdAtMs: number;
  }>> {
  const r = await api.transport.request<{ ok: boolean; tokens?: Array<Record<string, unknown>> }>({
    method: 'GET',
    path: '/local/mcp/tokens',
  });
  return (Array.isArray(r.data?.tokens) ? r.data.tokens : []) as ReturnType<RokBotApi['listMcpTokens']> extends Promise<infer T> ? T : never;
}

export async function createMcpToken(api: RokBotApi, input: {
    name?: string;
    clientKind?: string;
    scopes?: string[];
    allowedAgentIds?: string[] | null;
    expiresInDays?: number | null;
  }): Promise<{
    ok: boolean;
    token: string;
    endpointUrl: string;
    record: {
      id: string;
      name: string;
      clientKind: string;
      tokenPrefix: string;
      scopes: string[];
      createdAtMs: number;
    };
  }> {
  const r = await api.transport.request({
    method: 'POST',
    path: '/local/mcp/tokens',
    body: input,
  });
  return r.data as ReturnType<RokBotApi['createMcpToken']> extends Promise<infer T> ? T : never;
}

export async function revokeMcpToken(api: RokBotApi, id: string): Promise<{ ok: boolean; id: string }> {
  const r = await api.transport.request<{ ok: boolean; id: string }>({
    method: 'DELETE',
    path: `/local/mcp/tokens/${encodeURIComponent(id)}`,
  });
  return r.data;
}

export async function listMcpHandoffs(api: RokBotApi, params?: {
    status?: string;
    agentId?: string;
    targetTool?: string;
    limit?: number;
  }): Promise<Array<{
    id: string;
    agentId: string;
    agentName: string;
    targetTool: string;
    title: string;
    summary: string;
    prompt: string;
    status: 'pending' | 'claimed' | 'completed' | 'cancelled';
    claimedBy: string | null;
    resultSummary: string | null;
    createdAtMs: number;
    updatedAtMs: number;
  }>> {
  const qs = new URLSearchParams();
  if (params?.status) qs.set('status', params.status);
  if (params?.agentId) qs.set('agentId', params.agentId);
  if (params?.targetTool) qs.set('targetTool', params.targetTool);
  if (params?.limit) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const r = await api.transport.request<{ ok: boolean; handoffs?: Array<Record<string, unknown>> }>({
    method: 'GET',
    path: `/local/mcp/handoffs${suffix}`,
  });
  return (Array.isArray(r.data?.handoffs) ? r.data.handoffs : []) as ReturnType<RokBotApi['listMcpHandoffs']> extends Promise<infer T> ? T : never;
}

export async function createMcpHandoff(api: RokBotApi, input: {
    agentId: string;
    entryId?: string;
    text?: string;
    targetTool?: string;
    title?: string;
    recentLimit?: number;
  }): Promise<{
    ok: boolean;
    handoff: {
      id: string;
      agentId: string;
      agentName: string;
      title: string;
      summary: string;
      prompt: string;
      mcpPrompt: string;
      plainPrompt: string;
      status: string;
      createdAtMs: number;
    };
  }> {
  const r = await api.transport.request({
    method: 'POST',
    path: '/local/mcp/handoffs',
    body: input,
  });
  return r.data as ReturnType<RokBotApi['createMcpHandoff']> extends Promise<infer T> ? T : never;
}

export async function deleteMcpHandoff(api: RokBotApi, id: string): Promise<{ ok: boolean; id: string }> {
  const r = await api.transport.request<{ ok: boolean; id: string }>({
    method: 'DELETE',
    path: `/local/mcp/handoffs/${encodeURIComponent(id)}`,
  });
  return r.data;
}

export async function detectHostMcpClients(api: RokBotApi): Promise<{
    ok: boolean;
    endpointUrl: string;
    clients: Array<{
      id: string;
      name: string;
      description: { zh: string; en: string };
      detected: boolean;
      installed: boolean;
      configPath: string;
      mode: 'http' | 'stdio' | null;
      endpointUrl: string | null;
      cliCommand?: string;
    }>;
  }> {
  const r = await api.transport.request({
    method: 'GET',
    path: '/local/mcp/clients',
  });
  return r.data as ReturnType<RokBotApi['detectHostMcpClients']> extends Promise<infer T> ? T : never;
}

export async function installHostMcpClient(api: RokBotApi, input: {
    toolId: string;
    mcpUrl?: string;
    token?: string;
    mode?: 'http' | 'stdio';
  }): Promise<{
    ok: boolean;
    toolId: string;
    configPath: string;
    mode: 'http' | 'stdio';
    endpointUrl: string;
    tokenId?: string;
    clients: Array<{
      id: string;
      name: string;
      description: { zh: string; en: string };
      detected: boolean;
      installed: boolean;
      configPath: string;
      mode: 'http' | 'stdio' | null;
      endpointUrl: string | null;
      cliCommand?: string;
    }>;
  }> {
  const r = await api.transport.request({
    method: 'POST',
    path: '/local/mcp/clients/install',
    body: input,
  });
  return r.data as ReturnType<RokBotApi['installHostMcpClient']> extends Promise<infer T> ? T : never;
}

export async function uninstallHostMcpClient(api: RokBotApi, toolId: string): Promise<{
    ok: boolean;
    toolId: string;
    removed: boolean;
    configPath: string;
    clients: Array<{
      id: string;
      name: string;
      description: { zh: string; en: string };
      detected: boolean;
      installed: boolean;
      configPath: string;
      mode: 'http' | 'stdio' | null;
      endpointUrl: string | null;
      cliCommand?: string;
    }>;
  }> {
  const r = await api.transport.request({
    method: 'POST',
    path: '/local/mcp/clients/uninstall',
    body: { toolId },
  });
  return r.data as ReturnType<RokBotApi['uninstallHostMcpClient']> extends Promise<infer T> ? T : never;
}

export async function issuePluginUiTicket(api: RokBotApi, pluginId: string): Promise<{ ok: boolean; ticket: string; expiresAtMs?: number; uiUrl?: string }> {
  const r = await api.transport.request<{
    ok: boolean;
    ticket: string;
    expiresAtMs?: number;
    expiresAt?: number | string;
    uiUrl?: string;
    url?: string;
  }>({
    method: 'POST',
    path: '/local/plugins/ui-ticket',
    body: { pluginId },
  });
  const d = r.data;
  const rawExpires = d?.expiresAtMs ?? d?.expiresAt;
  const expiresAtMs =
    typeof rawExpires === 'number'
      ? rawExpires
      : typeof rawExpires === 'string'
        ? Date.parse(rawExpires) || undefined
        : undefined;
  return {
    ok: Boolean(d?.ok),
    ticket: d?.ticket ?? '',
    ...(d?.uiUrl || d?.url ? { uiUrl: d.uiUrl || d.url } : {}),
    ...(expiresAtMs !== undefined ? { expiresAtMs } : {}),
  };
}

export async function getModelPresets(api: RokBotApi): Promise<FreeModelPreset[]> {
  const r = await api.transport.request<{ ok: boolean; presets: FreeModelPreset[] }>({
    method: 'GET',
    path: '/local/models/presets',
  });
  return Array.isArray(r.data?.presets) ? r.data.presets : [];
}

export async function quickConnectModelPreset(api: RokBotApi, body: {
    presetId: string;
    apiKey?: string;
    baseUrl?: string;
    model?: string;
    models?: string[];
    name?: string;
    setAsDefault?: boolean;
  }): Promise<QuickConnectResult> {
  const r = await api.transport.request<QuickConnectResult>({
    method: 'POST',
    path: '/local/models/quick-connect',
    body,
  });
  return r.data;
}

export async function listWebhooks(api: RokBotApi, agentId?: string): Promise<WebhookRecord[]> {
  const qs = agentId ? `?agentId=${encodeURIComponent(agentId)}` : '';
  const r = await api.transport.request<{ ok: boolean; webhooks: WebhookRecord[] }>({
    method: 'GET',
    path: `/local/webhooks${qs}`,
  });
  return Array.isArray(r.data?.webhooks) ? r.data.webhooks : [];
}
