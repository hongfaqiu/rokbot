import type { AgentProgressSnapshotResponse, AutomationRunsPage, BotTemplate, CreateLibraryDocRequest, CreateLibraryLinkRequest, ExportBotTemplateRequest, HostSettings, ImportBotTemplateRequest, LibraryDocsListResponse, LibraryLinksResponse, LibraryPagesResponse, LibraryUnifiedResponse, MainAgentResponse, SkillDiffResponse, SkillReviewsResponse, SkillsListResponse, TaskMutateRequest, TaskProgressOverviewResponse, TemplateDetailResponse, TemplateListResponse, ThreadsListResponse, TraysListResponse, UpdateLibraryDocRequest, VoiceTransferRequest, VoiceTransferResponse } from '@rokbot/protocol';
import type { RokBotApi } from '../api-client';
import type { BotMemoryEntry, AgentMemoryPolicy, MemoryProviderDescriptor, BotMemoryResponse } from './types';

export async function updateUserMemory(api: RokBotApi, content: string): Promise<BotMemoryResponse> {
  const r = await api.transport.request<BotMemoryResponse>({
    method: 'PUT',
    path: '/local/memory',
    body: { content },
  });
  return {
    content: r.data?.content ?? content,
    entries: Array.isArray(r.data?.entries) ? r.data.entries : [],
    activeCount: r.data?.activeCount,
    archivedCount: r.data?.archivedCount,
    updatedAtMs: r.data?.updatedAtMs ?? null,
  };
}

export async function createMemoryItem(api: RokBotApi, body: {
    scope: 'agent' | 'user';
    agentId?: string;
    category?: BotMemoryEntry['category'];
    title?: string;
    content: string;
    pinned?: boolean;
  }): Promise<{ ok: boolean; item: BotMemoryEntry }> {
  const r = await api.transport.request<{ ok: boolean; item: BotMemoryEntry }>({
    method: 'POST',
    path: '/local/memory/items',
    body,
  });
  return r.data;
}

export async function updateMemoryItem(api: RokBotApi, id: string, body: {
      category?: BotMemoryEntry['category'];
      status?: BotMemoryEntry['status'];
      title?: string;
      content?: string;
      pinned?: boolean;
    }): Promise<{ ok: boolean; item: BotMemoryEntry }> {
  const r = await api.transport.request<{ ok: boolean; item: BotMemoryEntry }>({
    method: 'PATCH',
    path: `/local/memory/items/${encodeURIComponent(id)}`,
    body,
  });
  return r.data;
}

export async function deleteMemoryItem(api: RokBotApi, id: string): Promise<{ ok: boolean; id: string }> {
  const r = await api.transport.request<{ ok: boolean; id: string }>({
    method: 'DELETE',
    path: `/local/memory/items/${encodeURIComponent(id)}`,
  });
  return r.data;
}

export async function extractAgentMemoryNow(api: RokBotApi, agentId: string): Promise<{
    ok: boolean;
    added: number;
    superseded: number;
    reinforced: number;
    archived: number;
    skippedReason?: string;
  }> {
  const r = await api.transport.request<{
    ok: boolean;
    added: number;
    superseded: number;
    reinforced: number;
    archived: number;
    skippedReason?: string;
  }>({
    method: 'POST',
    path: `/local/agents/${encodeURIComponent(agentId)}/memory/extract`,
    body: {},
  });
  return r.data;
}

export async function setAgentMemoryLearnEnabled(api: RokBotApi, agentId: string, learnEnabled: boolean): Promise<{ ok: boolean; agentId: string; learnEnabled: boolean; policy?: AgentMemoryPolicy }> {
  return api.updateAgentMemoryPolicy(agentId, { learnEnabled });
}

export async function updateAgentMemoryPolicy(api: RokBotApi, agentId: string, patch: Partial<AgentMemoryPolicy>): Promise<{ ok: boolean; agentId: string; learnEnabled: boolean; policy?: AgentMemoryPolicy }> {
  const r = await api.transport.request<{ ok: boolean; agentId: string; learnEnabled: boolean; policy?: AgentMemoryPolicy }>({
    method: 'PATCH',
    path: `/local/agents/${encodeURIComponent(agentId)}/memory/settings`,
    body: patch,
  });
  return r.data;
}

export async function getMemoryProviders(api: RokBotApi): Promise<{
    ok: boolean;
    providers: MemoryProviderDescriptor[];
    activeKind: string;
    activeLabel: string;
  }> {
  const r = await api.transport.request<{
    ok: boolean;
    providers: MemoryProviderDescriptor[];
    activeKind: string;
    activeLabel: string;
  }>({
    method: 'GET',
    path: '/local/memory/providers',
  });
  return r.data;
}

export async function runMemoryDream(api: RokBotApi, agentId?: string): Promise<{
    ok: boolean;
    scannedAgents: number;
    merged: number;
    superseded: number;
    archived: number;
    skippedReason?: string;
  }> {
  const r = await api.transport.request<{
    ok: boolean;
    scannedAgents: number;
    merged: number;
    superseded: number;
    archived: number;
    skippedReason?: string;
  }>({
    method: 'POST',
    path: '/local/memory/dream',
    body: agentId ? { agentId, force: true } : { force: true },
  });
  return r.data;
}

export async function getMainAgent(api: RokBotApi): Promise<MainAgentResponse> {
  const r = await api.transport.request<MainAgentResponse>({
    method: 'GET',
    path: '/local/main-agent',
  });
  return r.data;
}

export async function setMainAgent(api: RokBotApi, agentId: string | null): Promise<MainAgentResponse> {
  const normalized = agentId?.trim() || null;
  try {
    const r = await api.transport.request<MainAgentResponse>({
      method: 'PUT',
      path: '/local/main-agent',
      body: { agentId: normalized },
    });
    return r.data;
  } catch (err) {
    const status =
      typeof err === 'object' && err !== null && 'status' in err
        ? Number((err as { status?: unknown }).status)
        : typeof err === 'object' && err !== null && 'statusCode' in err
          ? Number((err as { statusCode?: unknown }).statusCode)
          : NaN;
    if (status === 404 || status === 405 || status === 501) {
      await api.setHostSettings({ mainAgentId: normalized } as Partial<HostSettings>);
      return { ok: true, mainAgentId: normalized };
    }
    throw err;
  }
}

export async function listTrays(api: RokBotApi): Promise<TraysListResponse> {
  try {
    const r = await api.transport.request<TraysListResponse>({
      method: 'GET',
      path: '/local/trays',
    });
    return r.data;
  } catch {
    const items = await api.getTrays();
    return { ok: true, trays: items as TraysListResponse['trays'] };
  }
}

export async function clearTrays(api: RokBotApi): Promise<void> {
  await api.transport.request({
    method: 'POST',
    path: '/api/clearTrays',
    body: {},
  });
}

export async function listAgentSkills(api: RokBotApi, agentId: string): Promise<SkillsListResponse> {
  const r = await api.transport.request<SkillsListResponse>({
    method: 'GET',
    path: `/local/skills?agentId=${encodeURIComponent(agentId)}`,
  });
  return r.data;
}

export async function getSkillDiff(api: RokBotApi, skillId: string, query: { fromVersion?: number; toVersion?: number } = {}): Promise<SkillDiffResponse> {
  const qs = new URLSearchParams();
  if (query.fromVersion !== undefined) qs.set('fromVersion', String(query.fromVersion));
  if (query.toVersion !== undefined) qs.set('toVersion', String(query.toVersion));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const r = await api.transport.request<SkillDiffResponse>({
    method: 'GET',
    path: `/local/skills/${encodeURIComponent(skillId)}/diff${suffix}`,
  });
  return r.data;
}

export async function listSkillReviews(api: RokBotApi, query: { agentId?: string; status?: string } = {}): Promise<SkillReviewsResponse> {
  const qs = new URLSearchParams();
  if (query.agentId) qs.set('agentId', query.agentId);
  if (query.status) qs.set('status', query.status);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const r = await api.transport.request<SkillReviewsResponse>({
    method: 'GET',
    path: `/local/skills/reviews${suffix}`,
  });
  return r.data;
}

export async function approveSkillReview(api: RokBotApi, reviewId: string): Promise<Record<string, unknown>> {
  const r = await api.transport.request<Record<string, unknown>>({
    method: 'POST',
    path: `/local/skills/reviews/${encodeURIComponent(reviewId)}/approve`,
    body: {},
  });
  return r.data;
}

export async function rejectSkillReview(api: RokBotApi, reviewId: string): Promise<Record<string, unknown>> {
  const r = await api.transport.request<Record<string, unknown>>({
    method: 'POST',
    path: `/local/skills/reviews/${encodeURIComponent(reviewId)}/reject`,
    body: {},
  });
  return r.data;
}

export async function listAutomationRuns(api: RokBotApi, automationId: string, query: { cursor?: string; limit?: number } = {}): Promise<AutomationRunsPage> {
  const qs = new URLSearchParams();
  if (query.cursor) qs.set('cursor', query.cursor);
  if (query.limit !== undefined) qs.set('limit', String(query.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const r = await api.transport.request<AutomationRunsPage>({
    method: 'GET',
    path: `/local/automations/${encodeURIComponent(automationId)}/runs${suffix}`,
  });
  return r.data;
}

export async function rerunAutomation(api: RokBotApi, automationId: string): Promise<Record<string, unknown>> {
  const r = await api.transport.request<Record<string, unknown>>({
    method: 'POST',
    path: `/local/automations/${encodeURIComponent(automationId)}/rerun`,
    body: {},
  });
  return r.data;
}

export async function listUnifiedLibrary(api: RokBotApi, query: { agentId?: string; kind?: string; q?: string; sort?: string; cursor?: string; limit?: number } = {}): Promise<LibraryUnifiedResponse> {
  const qs = new URLSearchParams();
  if (query.agentId) qs.set('agentId', query.agentId);
  if (query.kind && query.kind !== 'all') qs.set('kind', query.kind);
  if (query.q) qs.set('q', query.q);
  if (query.sort) qs.set('sort', query.sort);
  if (query.cursor) qs.set('cursor', query.cursor);
  if (query.limit !== undefined) qs.set('limit', String(query.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const r = await api.transport.request<LibraryUnifiedResponse>({
    method: 'GET',
    path: `/local/library${suffix}`,
  });
  return r.data;
}

export async function listLibraryDocs(api: RokBotApi, agentId: string): Promise<LibraryDocsListResponse> {
  const r = await api.transport.request<LibraryDocsListResponse>({
    method: 'GET',
    path: `/local/docs?agentId=${encodeURIComponent(agentId)}`,
  });
  return r.data;
}

export async function createLibraryDoc(api: RokBotApi, body: CreateLibraryDocRequest): Promise<unknown> {
  const r = await api.transport.request({
    method: 'POST',
    path: '/local/docs',
    body,
  });
  return r.data;
}

export async function updateLibraryDoc(api: RokBotApi, docId: string, body: UpdateLibraryDocRequest): Promise<unknown> {
  const r = await api.transport.request({
    method: 'PATCH',
    path: `/local/docs/${encodeURIComponent(docId)}`,
    body,
  });
  return r.data;
}

export async function deleteLibraryDoc(api: RokBotApi, docId: string): Promise<void> {
  await api.transport.request({
    method: 'DELETE',
    path: `/local/docs/${encodeURIComponent(docId)}`,
  });
}

export async function listLibraryLinks(api: RokBotApi, query: { agentId?: string; cursor?: string; limit?: number } = {}): Promise<LibraryLinksResponse> {
  const qs = new URLSearchParams();
  if (query.agentId) qs.set('agentId', query.agentId);
  if (query.cursor) qs.set('cursor', query.cursor);
  if (query.limit !== undefined) qs.set('limit', String(query.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const r = await api.transport.request<LibraryLinksResponse>({
    method: 'GET',
    path: `/local/library/links${suffix}`,
  });
  return r.data;
}

export async function createLibraryLink(api: RokBotApi, body: CreateLibraryLinkRequest): Promise<unknown> {
  const r = await api.transport.request({
    method: 'POST',
    path: '/local/library/links',
    body,
  });
  return r.data;
}

export async function deleteLibraryLink(api: RokBotApi, id: string): Promise<void> {
  await api.transport.request({
    method: 'DELETE',
    path: `/local/library/links/${encodeURIComponent(id)}`,
  });
}

export async function listLibraryPages(api: RokBotApi, query: { agentId?: string; cursor?: string; limit?: number } = {}): Promise<LibraryPagesResponse> {
  const qs = new URLSearchParams();
  if (query.agentId) qs.set('agentId', query.agentId);
  if (query.cursor) qs.set('cursor', query.cursor);
  if (query.limit !== undefined) qs.set('limit', String(query.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const r = await api.transport.request<LibraryPagesResponse>({
    method: 'GET',
    path: `/local/library/pages${suffix}`,
  });
  return r.data;
}

export async function createLibraryPage(api: RokBotApi, body: {
    agentId: string;
    title: string;
    content?: string;
    slug?: string;
    public?: boolean;
  }): Promise<unknown> {
  const r = await api.transport.request({
    method: 'POST',
    path: '/local/library/pages',
    body,
  });
  return r.data;
}

export async function deleteLibraryPage(api: RokBotApi, id: string): Promise<void> {
  await api.transport.request({
    method: 'DELETE',
    path: `/local/library/pages/${encodeURIComponent(id)}`,
  });
}

export async function listTemplates(api: RokBotApi): Promise<TemplateListResponse> {
  const r = await api.transport.request<TemplateListResponse>({
    method: 'GET',
    path: '/local/templates',
  });
  return r.data;
}

export async function exportTemplate(api: RokBotApi, body: ExportBotTemplateRequest): Promise<TemplateDetailResponse> {
  const r = await api.transport.request<TemplateDetailResponse>({
    method: 'POST',
    path: '/local/templates/export',
    body,
  });
  return r.data;
}

export async function importTemplate(api: RokBotApi, body: ImportBotTemplateRequest | { template: BotTemplate }): Promise<Record<string, unknown>> {
  const r = await api.transport.request<Record<string, unknown>>({
    method: 'POST',
    path: '/local/templates/import',
    body,
  });
  return r.data;
}

export async function transferVoiceCall(api: RokBotApi, body: VoiceTransferRequest): Promise<VoiceTransferResponse> {
  const r = await api.transport.request<VoiceTransferResponse>({
    method: 'POST',
    path: '/local/voice/transfer',
    body,
  });
  return r.data;
}

export async function getTasksOverview(api: RokBotApi): Promise<TaskProgressOverviewResponse> {
  const r = await api.transport.request<TaskProgressOverviewResponse>({
    method: 'GET',
    path: '/local/tasks/overview',
  });
  return r.data;
}

export async function getAgentTasksProgress(api: RokBotApi, agentId: string): Promise<AgentProgressSnapshotResponse> {
  const r = await api.transport.request<AgentProgressSnapshotResponse>({
    method: 'GET',
    path: `/local/tasks/${encodeURIComponent(agentId)}`,
  });
  return r.data;
}

export async function mutateAgentTasks(api: RokBotApi, agentId: string, body: TaskMutateRequest): Promise<AgentProgressSnapshotResponse> {
  const r = await api.transport.request<AgentProgressSnapshotResponse>({
    method: 'POST',
    path: `/local/tasks/${encodeURIComponent(agentId)}/mutate`,
    body,
  });
  return r.data;
}

export async function nudgeAgentTasks(api: RokBotApi, agentId: string, body: { note?: string; prompt?: string } = {}): Promise<unknown> {
  const r = await api.transport.request({
    method: 'POST',
    path: `/local/tasks/${encodeURIComponent(agentId)}/nudge`,
    body,
  });
  return r.data;
}

export async function markTasksSeen(api: RokBotApi, body: { agentId?: string; seenAtMs?: number } = {}): Promise<unknown> {
  const r = await api.transport.request({
    method: 'POST',
    path: '/local/tasks/seen',
    body,
  });
  return r.data;
}

export async function listThreads(api: RokBotApi, agentId: string): Promise<ThreadsListResponse> {
  const r = await api.transport.request<ThreadsListResponse>({
    method: 'GET',
    path: `/local/threads?agentId=${encodeURIComponent(agentId)}`,
  });
  return r.data;
}
