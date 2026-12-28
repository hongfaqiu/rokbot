import type { BotAvatarStyleId } from '@rokbot/design-tokens';
import type { AgentSummary, ApprovalType, ConnectStatusResponse, EditMessageResponse, HealthResponse, HostSettings, LinkPreviewResponse, LocalStatusResponse, RegenerateMessageResponse, SearchAgentsResponse, SendPromptRequest, SendPromptResponse, TolerantTranscriptEntry, TranscriptWindowRequest, TranscriptWindowResponse } from '@rokbot/protocol';
import { getDesktopBridge } from '../desktop-bridge';
import { TransportError } from '../transport';
import type { RokBotApi } from '../api-client';
import { type SearchMediaItem, type SearchConversationItem, type SearchConversationResponse, type SearchMessagesBotHit, type SearchMessagesResponse, isLegacyNotFoundError, normaliseWidgetResponseValue } from './types';

export async function health(api: RokBotApi): Promise<HealthResponse> {
  const r = await api.transport.request<HealthResponse>({ method: 'GET', path: '/health', auth: false });
  return r.data;
}

export async function connectStatus(api: RokBotApi): Promise<ConnectStatusResponse> {
  const r = await api.transport.request<ConnectStatusResponse>({ method: 'GET', path: '/connect/status' });
  return r.data;
}

export async function localStatus(api: RokBotApi): Promise<LocalStatusResponse> {
  const r = await api.transport.request<
    LocalStatusResponse & {
      userId?: string;
      role?: 'admin' | 'member' | string;
      isAdmin?: boolean;
      hostName?: string;
    }
  >({ method: 'GET', path: '/local/status' });
  const d = r.data;
  if (d && typeof d === 'object' && !d.user && (d.userId || d.role || d.isAdmin !== undefined)) {
    const synthesizedRole: 'admin' | 'member' =
      d.isAdmin === true || d.role === 'admin' ? 'admin' : 'member';
    const uid = d.userId || (synthesizedRole === 'admin' ? 'admin' : 'member');
    return {
      ...d,
      user: {
        id: uid,
        username: uid,
        displayName: d.hostName || uid,
        role: synthesizedRole,
      },
    } as LocalStatusResponse;
  }
  return d;
}

export async function webLogout(api: RokBotApi): Promise<void> {
  await api.transport.request({ method: 'POST', path: '/web/api/logout', body: {} });
}

export async function listAgents(api: RokBotApi): Promise<AgentSummary[]> {
  const raw = await api.transport.rpc<AgentSummary[] | { agents: AgentSummary[] }>('listAgents', {});
  return Array.isArray(raw) ? raw : (raw?.agents ?? []);
}

export function getAgent(api: RokBotApi, id: string): Promise<AgentSummary> {
  return api.transport.rpc('getAgent', { id });
}

export function createAgent(api: RokBotApi, body: {
    name: string;
    title?: string;
    description?: string;
    avatarShape?: string;
    avatarColor?: string;
    avatarStyle?: string;
  }): Promise<{ agent: AgentSummary; transcript: unknown[] }> {
  return api.transport.rpc('createAgent', {
    ...body,
    title: body.title?.trim() ?? '',
    description: body.description?.trim() ?? '',
  });
}

export function createGroup(api: RokBotApi, body: {
    name?: string;
    description?: string;
    memberAgentIds: string[];
  }): Promise<{ agent: AgentSummary; transcript: unknown[] }> {
  return api.transport.rpc('createGroup', body);
}

export function setGroupMembers(api: RokBotApi, id: string, memberAgentIds: string[]): Promise<{ agent: AgentSummary }> {
  return api.transport.rpc('setGroupMembers', { id, memberAgentIds });
}

export function updateAgent(api: RokBotApi, id: string, profile: {
      name?: string;
      title?: string;
      description?: string;
      avatarShape?: string;
      avatarColor?: string;
      avatarStyle?: BotAvatarStyleId;
      voiceId?: string;
      voiceSpeed?: number;
      executionMode?: 'inherit' | 'adaptive' | 'single';
    }): Promise<AgentSummary> {
  return api.transport.rpc('updateAgent', { id, profile });
}

export function setAgentVoice(api: RokBotApi, id: string, voice: { voiceId?: string; id?: string; speed?: number }): Promise<unknown> {
  return api.transport.rpc('setAgentVoice', { id, voice });
}

export async function setAgentAvatarStyle(api: RokBotApi, id: string, avatarStyle: BotAvatarStyleId): Promise<AgentSummary> {
  try {
    const r = await api.transport.request<AgentSummary | { agent: AgentSummary }>({
      method: 'PATCH',
      path: `/local/agents/${encodeURIComponent(id)}`,
      body: { avatarStyle },
    });
    const data = r.data as AgentSummary & { agent?: AgentSummary };
    return data.agent ?? data;
  } catch {
    return api.transport.rpc<AgentSummary>('agents.setAvatarStyle', { id, avatarStyle });
  }
}

export function duplicateAgent(api: RokBotApi, id: string): Promise<{ agent: AgentSummary }> {
  return api.transport.rpc('duplicateAgent', { id });
}

export function setAgentAvatarBytes(api: RokBotApi, id: string, pngBase64: string): Promise<AgentSummary> {
  return api.transport.rpc('setAgentAvatarBytes', { id, pngBase64 });
}

export function deleteAgents(api: RokBotApi, ids: string[]): Promise<{
    ok?: boolean;
    deletedIds?: string[];
    failedAgentIds?: string[];
    refusedAgentIds?: string[];
  }> {
  return api.transport.rpc('deleteAgents', { ids }, { timeoutMs: 60_000 });
}

export function setAgentUnread(api: RokBotApi, id: string, unread: boolean): Promise<null> {
  return api.transport.rpc('setAgentUnread', { id, isUnread: unread, unread });
}

export function setAgentHiddenFromSidebar(api: RokBotApi, id: string, hidden: boolean): Promise<null> {
  return api.transport.rpc('setAgentHiddenFromSidebar', { id, isHidden: hidden, hidden });
}

export function setAgentNotifyOnUpdates(api: RokBotApi, id: string, enabled: boolean): Promise<null> {
  return api.transport.rpc('setAgentNotifyOnUpdates', { id, enabled, isEnabled: enabled });
}

export function markAgentRead(api: RokBotApi, id: string): Promise<null> {
  return api.transport.rpc('markAgentRead', { id });
}

export async function markAllAgentsRead(api: RokBotApi): Promise<{ ok?: boolean; cleared?: number }> {
  const r = await api.transport.request<{ ok?: boolean; cleared?: number }>({
    method: 'POST',
    path: '/local/agents/read-all',
    body: {},
  });
  return r.data ?? { ok: true };
}

export function createAgentFromTemplate(api: RokBotApi, body: {
    templateId: string;
    name?: string;
  }): Promise<{ agent: AgentSummary }> {
  return api.transport.rpc('createAgentFromTemplate', body);
}

export async function getAgentDraft(api: RokBotApi, agentId: string): Promise<{ text: string; replyTo?: string | null; updatedAtMs?: number }> {
  const r = await api.transport.request<{
    ok?: boolean;
    text?: string;
    replyTo?: string | null;
    updatedAtMs?: number;
  }>({
    method: 'GET',
    path: `/local/agents/${encodeURIComponent(agentId)}/draft`,
  });
  return {
    text: typeof r.data?.text === 'string' ? r.data.text : '',
    replyTo: r.data?.replyTo ?? null,
    updatedAtMs: typeof r.data?.updatedAtMs === 'number' ? r.data.updatedAtMs : undefined,
  };
}

export async function saveAgentDraft(api: RokBotApi, agentId: string, text: string, replyTo?: string | null): Promise<void> {
  await api.transport.request({
    method: 'PUT',
    path: `/local/agents/${encodeURIComponent(agentId)}/draft`,
    body: { text, ...(replyTo !== undefined ? { replyTo } : {}) },
  });
}

export async function clearAgentDraft(api: RokBotApi, agentId: string): Promise<void> {
  await api.transport.request({
    method: 'DELETE',
    path: `/local/agents/${encodeURIComponent(agentId)}/draft`,
  });
}

export function markAgentViewed(api: RokBotApi, id: string): Promise<null> {
  return api.transport.rpc('markAgentViewed', { id });
}

export async function searchAgents(api: RokBotApi, query: string, limit = 30): Promise<SearchAgentsResponse> {
  const raw = await api.transport.rpc<
    SearchAgentsResponse & { matches?: Array<{ agentId?: string; id?: string; name?: string; title?: string; snippet?: string }> }
  >('searchAgents', { query, limit });
  if (Array.isArray(raw?.bots)) return raw;
  if (Array.isArray(raw?.matches)) {
    return {
      ...raw,
      bots: raw.matches.map((m) => ({
        id: m.agentId || m.id || '',
        name: m.name || m.agentId || '',
        ...(m.title ? { title: m.title } : {}),
        ...(m.snippet ? { snippet: m.snippet } : {}),
      })) as unknown as SearchAgentsResponse['bots'],
    };
  }
  return { ...raw, bots: [] };
}

export async function searchMessages(api: RokBotApi, params:
      | string
      | {
          query: string;
          agentId?: string;
          limit?: number;
          cursor?: string;
          includeBots?: boolean;
        }, limit = 50): Promise<SearchMessagesResponse> {
  const payload =
    typeof params === 'string'
      ? { query: params, limit }
      : {
          query: params.query,
          ...(params.agentId ? { agentId: params.agentId } : {}),
          ...(params.limit !== undefined ? { limit: params.limit } : {}),
          ...(params.cursor ? { cursor: params.cursor } : {}),
          ...(params.includeBots !== undefined ? { includeBots: params.includeBots } : {}),
        };
  let raw: Partial<SearchMessagesResponse>;
  try {
    raw = await api.transport.rpc<Partial<SearchMessagesResponse>>('searchMessages', payload);
  } catch (err) {
    if (!isLegacyNotFoundError(err)) throw err;
    let bots: SearchMessagesBotHit[] = [];
    let fallbackMatches: SearchConversationItem[] = [];
    let nextCursor: string | undefined;
    let coverage: SearchMessagesResponse['coverage'];
    let hadLegacySuccess = false;
    try {
      const legacyRaw = await api.transport.rpc<
        Partial<SearchAgentsResponse> & {
          matches?: Array<Record<string, unknown>>;
          coverage?: SearchMessagesResponse['coverage'];
          nextCursor?: string;
        }
      >('searchAgents', {
        query: payload.query,
        limit: payload.limit ?? 50,
        ...(payload.cursor ? { cursor: payload.cursor, continuation: payload.cursor } : {}),
      });
      hadLegacySuccess = true;
      if (Array.isArray(legacyRaw?.bots)) {
        bots = legacyRaw.bots;
      }
      if (Array.isArray(legacyRaw?.matches)) {
        for (const m of legacyRaw.matches) {
          const aid = String(m.agentId ?? m.id ?? '');
          if (!aid) continue;
          if (payload.agentId && aid !== payload.agentId) continue;
          const entryId = typeof m.entryId === 'string' ? m.entryId : '';
          if (entryId) {
            fallbackMatches.push({
              agentId: aid,
              entryId,
              snippet: typeof m.snippet === 'string' ? m.snippet : '',
              timestampMs: typeof m.timestampMs === 'number' ? m.timestampMs : 0,
              ...(typeof m.seq === 'number' ? { seq: m.seq } : {}),
              ...(m.role === 'user' || m.role === 'assistant' ? { role: m.role } : {}),
            });
          } else if (!Array.isArray(legacyRaw?.bots)) {
            bots.push({
              agentId: aid,
              id: aid,
              name: String(m.name ?? aid),
              ...(typeof m.title === 'string' ? { title: m.title } : {}),
              ...(typeof m.snippet === 'string' ? { snippet: m.snippet } : {}),
            } as SearchMessagesBotHit);
          }
        }
      }
      if (typeof legacyRaw?.nextCursor === 'string' && legacyRaw.nextCursor) {
        nextCursor = legacyRaw.nextCursor;
      }
      if (legacyRaw?.coverage) coverage = legacyRaw.coverage;
    } catch (innerErr) {
      if (!isLegacyNotFoundError(innerErr)) throw innerErr;
    }

    if (fallbackMatches.length === 0) {
      try {
        const trRes = await api.transport.request<{
          messageMatches?: Array<{
            agentId?: string;
            entryId?: string;
            seq?: number;
            role?: string;
            timestampMs?: number;
            snippet?: string;
          }>;
        }>({
          method: 'POST',
          path: '/aiserver.v1.GrokBotService/SearchGrokBotTranscripts',
          body: {
            query: payload.query,
            limit: payload.limit ?? 30,
            ...(payload.agentId ? { agentId: payload.agentId } : {}),
          },
        });
        hadLegacySuccess = true;
        const trList = Array.isArray(trRes.data?.messageMatches) ? trRes.data.messageMatches : [];
        fallbackMatches = trList
          .filter((m): m is typeof m & { agentId: string } => typeof m.agentId === 'string' && m.agentId.length > 0)
          .map((m) => ({
            agentId: m.agentId,
            entryId: m.entryId ?? '',
            snippet: typeof m.snippet === 'string' ? m.snippet : '',
            timestampMs: typeof m.timestampMs === 'number' ? m.timestampMs : 0,
            ...(typeof m.seq === 'number' ? { seq: m.seq } : {}),
            ...(m.role === 'user' || m.role === 'assistant' ? { role: m.role } : {}),
          }));
      } catch (trErr) {
        const status =
          trErr instanceof TransportError
            ? trErr.status
            : trErr && typeof trErr === 'object' && 'status' in trErr
              ? Number((trErr as { status?: unknown }).status)
              : NaN;
        if (!isLegacyNotFoundError(trErr) && status !== 400 && status !== 404 && status !== 501) {
          throw trErr;
        }
      }
    }

    if (!hadLegacySuccess) {
      return { ok: false, query: payload.query, bots: [], matches: [], items: [] };
    }
    return {
      ok: true,
      query: payload.query,
      bots,
      matches: fallbackMatches,
      items: fallbackMatches,
      ...(nextCursor ? { nextCursor } : {}),
      ...(coverage ? { coverage } : {}),
    };
  }
  const matches = Array.isArray(raw?.matches)
    ? raw.matches
    : Array.isArray(raw?.items)
      ? raw.items
      : [];
  const items = Array.isArray(raw?.items) ? raw.items : matches;
  return {
    ok: raw?.ok ?? true,
    query: raw?.query ?? payload.query,
    bots: Array.isArray(raw?.bots) ? raw.bots : [],
    matches,
    items,
    ...(raw?.nextCursor ? { nextCursor: raw.nextCursor } : {}),
    ...(raw?.coverage ? { coverage: raw.coverage } : {}),
  };
}

export async function searchMedia(api: RokBotApi, params: {
    query?: string;
    agentId?: string;
    kinds?: string[];
    limit?: number;
    cursor?: string;
  }): Promise<{ items: SearchMediaItem[]; nextCursor?: string }> {
  try {
    return await api.transport.rpc('searchMedia', params);
  } catch (err) {
    if (isLegacyNotFoundError(err)) return { items: [] };
    throw err;
  }
}

export async function searchConversation(api: RokBotApi, agentId: string, query: string, beforeSeq?: number): Promise<SearchConversationResponse> {
  const raw = await api.transport.rpc<Partial<SearchConversationResponse>>('searchConversation', {
    agentId,
    query,
    ...(beforeSeq !== undefined ? { beforeSeq } : {}),
  });
  const rawItems = Array.isArray(raw?.items)
    ? raw.items
    : Array.isArray(raw?.matches)
      ? raw.matches
      : [];
  return {
    ok: raw?.ok ?? true,
    query: raw?.query ?? query,
    items: rawItems,
    matches: Array.isArray(raw?.matches) ? raw.matches : rawItems,
    ...(raw?.nextCursor ? { nextCursor: raw.nextCursor } : {}),
    ...(raw?.coverage ? { coverage: raw.coverage } : {}),
  };
}

export function normalizeTranscriptWindowResponse(api: RokBotApi, raw: unknown): TranscriptWindowResponse {
  if (Array.isArray(raw)) {
    return { entries: raw as TolerantTranscriptEntry[], nextBeforeSeq: null };
  }
  if (!raw || typeof raw !== 'object') {
    return { entries: [], nextBeforeSeq: null };
  }
  const obj = raw as Record<string, unknown>;
  const nestedPage = obj.page && typeof obj.page === 'object' ? (obj.page as Record<string, unknown>) : null;
  const entriesCandidate =
    (Array.isArray(obj.entries) ? obj.entries : null) ??
    (Array.isArray(nestedPage?.entries) ? nestedPage.entries : null) ??
    (Array.isArray(obj.transcript) ? obj.transcript : null) ??
    (Array.isArray(obj.messages) ? obj.messages : null) ??
    (Array.isArray(obj.items) ? obj.items : null) ??
    [];
  const nextBeforeSeqRaw = obj.nextBeforeSeq ?? nestedPage?.nextBeforeSeq ?? null;
  const nextBeforeSeq =
    typeof nextBeforeSeqRaw === 'number' && Number.isFinite(nextBeforeSeqRaw)
      ? nextBeforeSeqRaw
      : null;
  return {
    entries: entriesCandidate as TolerantTranscriptEntry[],
    nextBeforeSeq,
  };
}

export async function openAgentWindowed(api: RokBotApi, body: TranscriptWindowRequest): Promise<TranscriptWindowResponse> {
  const limit =
    typeof body.limit === 'number' && Number.isFinite(body.limit) && body.limit > 0
      ? Math.floor(body.limit)
      : 80;
  const payload: Record<string, unknown> = { id: body.id, limit };
  try {
    const raw = await api.transport.rpc<unknown>('openAgentWindowed', payload);
    return api.normalizeTranscriptWindowResponse(raw);
  } catch {
    try {
      return await api.getAgentTranscriptTail({ ...body, limit });
    } catch {
      try {
        return await api.getAgentTranscriptWindow({ ...body, limit });
      } catch {
        const full = await api.transport.rpc<unknown>('getAgentTranscript', { id: body.id });
        return api.normalizeTranscriptWindowResponse(full);
      }
    }
  }
}

export async function getAgentTranscriptWindow(api: RokBotApi, body: TranscriptWindowRequest): Promise<TranscriptWindowResponse> {
  const limit =
    typeof body.limit === 'number' && Number.isFinite(body.limit) && body.limit > 0
      ? Math.floor(body.limit)
      : 80;
  const payload: Record<string, unknown> = {
    id: body.id,
    limit,
    ...(body.beforeSeq !== undefined ? { beforeSeq: body.beforeSeq } : {}),
  };
  const raw = await api.transport.rpc<unknown>('getAgentTranscriptWindow', payload);
  return api.normalizeTranscriptWindowResponse(raw);
}

export async function getAgentTranscriptTail(api: RokBotApi, body: TranscriptWindowRequest): Promise<TranscriptWindowResponse> {
  const limit =
    typeof body.limit === 'number' && Number.isFinite(body.limit) && body.limit > 0
      ? Math.floor(body.limit)
      : 80;
  const payload: Record<string, unknown> = {
    id: body.id,
    limit,
    ...(body.beforeSeq !== undefined ? { beforeSeq: body.beforeSeq } : {}),
  };
  const raw = await api.transport.rpc<unknown>('getAgentTranscriptTail', payload);
  return api.normalizeTranscriptWindowResponse(raw);
}

export function sendPrompt(api: RokBotApi, body: SendPromptRequest): Promise<SendPromptResponse> {
  const compatBody: Record<string, unknown> = { ...body };
  const replyTo = (body as Record<string, unknown>).replyTo;
  if (typeof replyTo === 'string' && replyTo && compatBody.replyToId === undefined) {
    compatBody.replyToId = replyTo;
  }
  const quote = (body as Record<string, unknown>).quote;
  if (quote !== undefined && compatBody.replyQuote === undefined) {
    compatBody.replyQuote = quote;
  }
  return api.transport.rpc('sendPrompt', compatBody);
}

export async function promptAcceptanceStatus(api: RokBotApi, clientNonce: string, agentId?: string): Promise<SendPromptResponse> {
  const res = await api.transport.rpc<SendPromptResponse & { outcome?: string }>('promptAcceptanceStatus', {
    clientNonce,
    ...(agentId ? { agentId } : {}),
  });
  if (res && typeof res === 'object' && res.accepted === undefined && res.outcome === 'accepted') {
    return { ...res, accepted: true };
  }
  return res;
}

export function interruptAgentRun(api: RokBotApi, id: string): Promise<{ accepted: boolean }> {
  return api.transport.rpc('interruptAgentRun', { id });
}

export function getSessionProjection(api: RokBotApi, agentId: string): Promise<{
    ok: boolean;
    projection: {
      version: number;
      agentId: string;
      generatedAtMs: number;
      status: { isRunning: boolean; awaitingUserResponse: unknown | null };
      plan: {
        status: string;
        title?: string;
        content?: string;
        feedback?: string;
        version?: number;
      } | null;
      goal: {
        objective?: string;
        status: string;
        roundsCompleted?: number;
        maxRounds?: number;
        blockReason?: string | null;
      } | null;
      workingState: {
        touchedFiles?: string[];
        verifications?: Array<{ command: string; passed: boolean; summary?: string; atMs?: number }>;
      };
      activeSubagents?: Array<{
        id: string;
        prompt?: string;
        subagentType?: string;
        status?: string;
        model?: string;
        currentActivity?: string;
        background?: boolean;
        startedAtMs?: number;
        endedAtMs?: number;
        stepsCompleted?: number;
        result?: string;
        error?: string;
      }>;
      backgroundJobs?: Array<{
        jobId: string;
        command: string;
        status: string;
        startedAtMs?: number;
        exitCode?: number | null;
      }>;
      pendingApprovalsCount?: number;
      fileSnapshotsCount?: number;
    };
  }> {
  return api.transport.rpc('getSessionProjection', { agentId });
}

export function cancelActiveTool(api: RokBotApi, agentId: string): Promise<{ ok: boolean; cancelled: boolean }> {
  return api.transport.rpc('cancelActiveTool', { agentId });
}

export function stopBackgroundJob(api: RokBotApi, agentId: string, jobId: string): Promise<{ ok: boolean; job?: { jobId: string; status: string }; error?: string }> {
  return api.transport.rpc('stopBackgroundJob', { agentId, jobId });
}

export function stopSubagent(api: RokBotApi, agentId: string, subagentId: string, reason?: string): Promise<{ ok: boolean; stopped: boolean }> {
  return api.transport.rpc('stopSubagent', {
    agentId,
    subagentId,
    ...(reason ? { reason } : {}),
  });
}

export function resolvePlanMode(api: RokBotApi, agentId: string, decision: 'approve' | 'reject' | 'exit', feedback = ''): Promise<{ ok: boolean; plan?: { status: string; title?: string } }> {
  return api.transport.rpc('resolvePlanMode', { agentId, decision, feedback });
}

export function controlAgentGoal(api: RokBotApi, agentId: string, action: 'pause' | 'resume' | 'clear'): Promise<{ ok: boolean; goal?: { status: string; objective?: string } | null }> {
  return api.transport.rpc('controlAgentGoal', { agentId, action });
}

export function startFreshConversation(api: RokBotApi, id: string): Promise<null> {
  return api.transport.rpc('startFreshConversation', { id });
}

export function rollBackConversation(api: RokBotApi, id: string, toEntryId: string): Promise<null> {
  return api.transport.rpc('rollBackConversation', { id, toEntryId });
}

export function editMessage(api: RokBotApi, agentId: string, entryId: string, content: string, rerun = true): Promise<EditMessageResponse> {
  return api.transport.rpc('editMessage', { agentId, entryId, content, rerun });
}

export function regenerateMessage(api: RokBotApi, agentId: string, entryId?: string): Promise<RegenerateMessageResponse> {
  return api.transport.rpc('regenerateMessage', {
    agentId,
    ...(entryId ? { entryId } : {}),
  });
}

export function branchConversation(api: RokBotApi, id: string, toEntryId: string, name?: string): Promise<{
    ok: boolean;
    agent: AgentSummary;
    transcript: unknown[];
    branchedFrom: { agentId: string; entryId: string };
  }> {
  return api.transport.rpc('branchConversation', {
    id,
    toEntryId,
    ...(name ? { name } : {}),
  });
}

export async function getLinkPreview(api: RokBotApi, url: string, opts?: { cacheOnly?: boolean }): Promise<LinkPreviewResponse> {
  try {
    const r = await api.transport.request<LinkPreviewResponse>({
      method: 'POST',
      path: '/local/link-preview',
      body: { url, ...(opts?.cacheOnly ? { cacheOnly: true } : {}) },
    });
    if (r.data?.ok && r.data.preview) {
      return r.data;
    }
  } catch {
    // Fall back to desktop main-process link preview fetcher on legacy Hosts
  }
  if (!opts?.cacheOnly) {
    const desktopPreview = await getDesktopBridge()?.app?.fetchLinkPreview?.(url).catch(() => null);
    if (desktopPreview?.ok && desktopPreview.preview) {
      return {
        ok: true,
        cached: false,
        preview: desktopPreview.preview as unknown as LinkPreviewResponse['preview'],
      };
    }
  }
  return { ok: false, cached: false, preview: null };
}

export function voteFeedback(api: RokBotApi, agentId: string, entryId: string, vote: 'up' | 'down'): Promise<null> {
  return api.transport.rpc('voteFeedback', { agentId, entryId, vote });
}

export function reactToMessage(api: RokBotApi, agentId: string, entryId: string, emoji: string): Promise<{ ok?: boolean; reactions?: Record<string, string[]> } | null> {
  return api.transport.rpc('reactToMessage', { agentId, entryId, emoji, reaction: emoji });
}

export async function deleteMessages(api: RokBotApi, agentId: string, ids: string[]): Promise<{ ok: boolean; agentId: string; deletedIds: string[]; remainingCount: number }> {
  const r = await api.transport.request<{
    ok: boolean;
    agentId: string;
    deletedIds: string[];
    remainingCount: number;
  }>({
    method: 'POST',
    path: '/local/messages/delete',
    body: { agentId, ids },
  });
  return r.data;
}

export function resolveApproval(api: RokBotApi, params: {
    agentId: string;
    entryId: string;
    approvalType: ApprovalType;
    decision: 'allow' | 'allow-once' | 'deny' | 'always';
    requestId?: string;
  }): Promise<unknown> {
  const map: Record<ApprovalType, string> = {
    'auto-review-approval': 'resolveAutoReviewApproval',
    'local-tool-permission': 'resolveLocalToolPermission',
    'connector-grant': 'resolveConnectorGrant',
    'virtual-card-approval': 'resolveVirtualCardApproval',
    'meeting-join-consent': 'resolveAutoReviewApproval',
    'cookie-origin-approval': 'resolveAutoReviewApproval',
    'publish-approval': 'resolveAutoReviewApproval',
    'x-money-challenge': 'respondToWidget',
    'credential-request': 'submitSecret',
  };
  const method = map[params.approvalType] ?? 'resolveAutoReviewApproval';
  const rawDecision = params.decision;
  let decision: string = rawDecision;
  let resolution: string;
  if (method === 'resolveAutoReviewApproval') {
    if (decision === 'allow-once') decision = 'allow';
    resolution = rawDecision === 'deny' ? 'denied' : rawDecision === 'always' ? 'always' : 'approved';
  } else if (method === 'resolveLocalToolPermission') {
    if (decision === 'allow') decision = 'allow-once';
    resolution =
      rawDecision === 'deny' ? 'deny' : rawDecision === 'always' ? 'always' : 'allow-once';
  } else if (method === 'resolveConnectorGrant') {
    if (decision === 'allow') decision = 'allow-once';
    resolution =
      rawDecision === 'deny'
        ? 'skipped'
        : rawDecision === 'always'
          ? 'always_this_bot'
          : 'allowed';
  } else if (method === 'resolveVirtualCardApproval') {
    if (decision === 'allow') decision = 'allow-once';
    resolution = rawDecision === 'deny' ? 'denied' : 'approved';
  } else {
    resolution = rawDecision === 'deny' ? 'denied' : 'approved';
  }
  const requestId = params.requestId?.trim() || params.entryId;
  const payload: Record<string, unknown> = {
    agentId: params.agentId,
    entryId: params.entryId,
    requestId,
    decision,
    resolution,
  };
  return api.transport.rpc(method, payload);
}

export function respondToWidget(api: RokBotApi, agentId: string, entryId: string, value: unknown): Promise<{ accepted?: boolean } | null> {
  const resolvedValue = normaliseWidgetResponseValue(value);
  return api.transport.rpc('respondToWidget', { agentId, entryId, value: resolvedValue });
}

export function dismissWidget(api: RokBotApi, agentId: string, entryId: string): Promise<{ accepted?: boolean } | null> {
  return api.transport.rpc('dismissWidget', { agentId, entryId });
}

export function submitUserForm(api: RokBotApi, agentId: string, entryId: string, values: Record<string, unknown>): Promise<null> {
  return api.transport.rpc('submitUserForm', { agentId, entryId, values });
}

export function dismissUserForm(api: RokBotApi, agentId: string, entryId: string): Promise<null> {
  return api.transport.rpc('dismissUserForm', { agentId, entryId });
}

export function submitSecret(api: RokBotApi, agentId: string, entryId: string, value: string): Promise<null> {
  return api.transport.rpc('submitSecret', { agentId, entryId, value });
}

export function uploadAttachmentChunk(api: RokBotApi, body: {
    agentId: string;
    uploadId: string;
    filename: string;
    offset: number;
    totalSize: number;
    bytesBase64: string;
  }): Promise<{ committedPath?: string }> {
  return api.transport.rpc('uploadAttachmentChunk', body, { timeoutMs: 60_000 });
}

export function uploadAttachment(api: RokBotApi, body: {
    agentId: string;
    filename: string;
    bytesBase64: string;
  }): Promise<{ path: string }> {
  return api.transport.rpc('uploadAttachment', body, { timeoutMs: 60_000 });
}

export function readAttachmentImage(api: RokBotApi, path: string, agentId?: string): Promise<{ dataUrl: string }> {
  return api.transport.rpc('readAttachmentImage', {
    path,
    ...(agentId ? { agentId } : {}),
  });
}

export function readAttachmentChunk(api: RokBotApi, agentId: string, path: string, offset = 0, length = 65536): Promise<{ bytesBase64: string; totalSize: number; mime: string }> {
  return api.transport.rpc('readAttachmentChunk', { agentId, path, offset, length });
}

export function getHostSettings(api: RokBotApi): Promise<HostSettings> {
  return api.transport.rpc('getHostSettings', {});
}

export function setHostSettings(api: RokBotApi, patch: Partial<HostSettings> & { localToolPermissionMachineId?: string }): Promise<HostSettings> {
  return api.transport.rpc('setHostSettings', patch);
}

export function getHostStatus(api: RokBotApi): Promise<{
    hostVersion?: string;
    latestHostVersion?: string;
    hostUpdateAvailable?: boolean;
    isBusy?: boolean;
    capabilities?: string[];
  }> {
  return api.transport.rpc('getHostStatus', {});
}

export function setWindowFocused(api: RokBotApi, focused: boolean): Promise<null> {
  return api.transport.rpc('setWindowFocused', { focused, isFocused: focused });
}
