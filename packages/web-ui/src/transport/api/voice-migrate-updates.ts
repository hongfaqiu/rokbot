import type { CreateSecretRequest, ListSecretsResponse, RevealSecretResponse, SecretMutationResponse, UpdateSecretRequest, VoicePreference, VoiceReplayResponse, VoiceSessionResponse, VoiceStatusResponse, VoiceTranscriptionResponse } from '@rokbot/protocol';
import type { RokBotApi } from '../api-client';
import type { HostUpdatesConfig, HostUpdatesConfigPatch, HostUpdatesStatus, HostUpdatesConfigResponse, VoiceOptionsResponse, VoiceCallRecordPayload, BotMemoryResponse } from './types';

export async function rerunAutomationFromCard(api: RokBotApi, automationId: string): Promise<Record<string, unknown>> {
  return api.rerunAutomation(automationId);
}

export async function startTeachRecording(api: RokBotApi, agentId: string, title?: string): Promise<Record<string, unknown>> {
  const r = await api.transport.request<Record<string, unknown>>({
    method: 'POST',
    path: '/api/startTeachRecording',
    body: { agentId, ...(title ? { title } : {}) },
  });
  return r.data;
}

export async function recordTeachFrame(api: RokBotApi, agentId: string, payload: {
      imageBase64: string;
      mimeType?: string;
      trigger?: 'start' | 'periodic' | 'window' | 'click' | 'annotation' | 'pick' | 'manual';
      note?: string;
      cursor?: {
        x: number;
        y: number;
        nx?: number;
        ny?: number;
        displayWidth?: number;
        displayHeight?: number;
        appName?: string;
        windowTitle?: string;
        element?: { role?: string; roleDescription?: string; label?: string; value?: string; url?: string };
      };
      annotations?: Array<{
        tool: 'pen' | 'arrow' | 'rect';
        color?: string;
        label?: string;
        points: Array<{ x: number; y: number }>;
      }>;
      caption?: string;
      capturedAtMs?: number;
    }): Promise<{
    ok: boolean;
    framesCount: number;
    annotationsCount: number;
  }> {
  const r = await api.transport.request<{
    ok: boolean;
    framesCount: number;
    annotationsCount: number;
  }>({
    method: 'POST',
    path: '/api/recordTeachFrame',
    body: { agentId, ...payload },
  });
  return r.data;
}

export async function recordTeachNarration(api: RokBotApi, agentId: string, payload: { text?: string; audioBase64?: string; mimeType?: string; language?: string; timestampMs?: number }): Promise<{ ok: boolean; text: string; segment: { seq: number; elapsedLabel: string; text: string } | null }> {
  const r = await api.transport.request<{
    ok: boolean;
    text: string;
    segment: { seq: number; elapsedLabel: string; text: string } | null;
  }>({
    method: 'POST',
    path: '/api/recordTeachNarration',
    body: { agentId, ...payload },
    timeoutMs: 125_000,
  });
  return r.data;
}

export async function stopTeachRecording(api: RokBotApi, agentId: string, opts: { saveSkill?: boolean; synthesize?: boolean } = {}): Promise<{
    ok?: boolean;
    synthesized?: boolean;
    status?: string;
    draft?: { title: string; description: string; content: string };
    generatedSkillId?: string;
    generatedSkillContent?: string;
    framesUsed?: number;
  }> {
  const r = await api.transport.request<{
    ok?: boolean;
    synthesized?: boolean;
    status?: string;
    draft?: { title: string; description: string; content: string };
    generatedSkillId?: string;
    generatedSkillContent?: string;
    framesUsed?: number;
  }>({
    method: 'POST',
    path: '/api/stopTeachRecording',
    body: { agentId, ...opts },
    timeoutMs: 65_000,
  });
  return r.data;
}

export async function cancelTeachRecording(api: RokBotApi, agentId: string): Promise<{ ok: boolean; status: string }> {
  const r = await api.transport.request<{ ok: boolean; status: string }>({
    method: 'POST',
    path: '/api/cancelTeachRecording',
    body: { agentId },
  });
  return r.data;
}

export async function confirmTeachSkillDraft(api: RokBotApi, agentId: string, overrides: { title?: string; description?: string; content?: string }): Promise<{ ok: boolean; skillId?: string; title: string; description: string; content: string }> {
  const r = await api.transport.request<{
    ok: boolean;
    skillId?: string;
    title: string;
    description: string;
    content: string;
  }>({
    method: 'POST',
    path: '/api/confirmTeachSkillDraft',
    body: { agentId, ...overrides },
  });
  return r.data;
}

export async function discardTeachSkillDraft(api: RokBotApi, agentId: string): Promise<{ ok: boolean; status: string }> {
  const r = await api.transport.request<{ ok: boolean; status: string }>({
    method: 'POST',
    path: '/api/discardTeachSkillDraft',
    body: { agentId },
  });
  return r.data;
}

export async function transcribeAudio(api: RokBotApi, audioBase64: string, mimeType = 'audio/webm', language?: string): Promise<VoiceTranscriptionResponse> {
  const r = await api.transport.request<VoiceTranscriptionResponse>({
    method: 'POST',
    path: '/local/audio/transcriptions',
    body: { audioBase64, mimeType, ...(language ? { language } : {}) },
    timeoutMs: 125_000,
  });
  return r.data;
}

export async function synthesizeSpeech(api: RokBotApi, text: string, agentId?: string, voiceId?: string): Promise<{ audio: string; mimeType: string }> {
  const r = await api.transport.request<{ audio: string; mimeType: string }>({
    method: 'POST',
    path: '/local/audio/speech',
    headers: { Accept: 'application/json' },
    body: { text, ...(agentId ? { agentId } : {}), ...(voiceId ? { voiceId } : {}) },
  });
  return r.data;
}

export async function createVoiceSession(api: RokBotApi, agentId: string, audioProcessing: 'legacy' | 'native-aec-v1' = 'legacy', voice?: VoicePreference, incomingCallId?: string): Promise<VoiceSessionResponse> {
  const r = await api.transport.request<VoiceSessionResponse>({
    method: 'POST',
    path: '/local/voice/session',
    body: {
      agentId,
      audioProcessing,
      ...(voice ? { voice } : {}),
      ...(incomingCallId ? { incomingCallId } : {}),
    },
  });
  return r.data;
}

export async function getActiveIncomingCall(api: RokBotApi): Promise<{ ok?: boolean; call: Record<string, unknown> | null }> {
  const r = await api.transport.request<{ ok?: boolean; call: Record<string, unknown> | null }>({
    method: 'GET',
    path: '/local/voice/incoming',
  });
  return r.data;
}

export async function respondIncomingCall(api: RokBotApi, callId: string, action: 'accept' | 'decline'): Promise<{ ok?: boolean; callId?: string; status?: string }> {
  const r = await api.transport.request<{ ok?: boolean; callId?: string; status?: string }>({
    method: 'POST',
    path: `/local/voice/incoming/${encodeURIComponent(callId)}/respond`,
    body: { action },
  });
  return r.data;
}

export async function triggerProactiveCall(api: RokBotApi, agentId: string, body: { reason?: string; openingLine?: string; urgent?: boolean; test?: boolean } = {}): Promise<{ ok?: boolean; call?: Record<string, unknown> }> {
  const r = await api.transport.request<{ ok?: boolean; call?: Record<string, unknown> }>({
    method: 'POST',
    path: `/local/agents/${encodeURIComponent(agentId)}/proactive-call`,
    body,
  });
  return r.data;
}

export async function getVoiceStatus(api: RokBotApi): Promise<VoiceStatusResponse> {
  const r = await api.transport.request<VoiceStatusResponse>({ method: 'GET', path: '/local/voice/status' });
  return r.data;
}

export async function getVoiceOptions(api: RokBotApi): Promise<VoiceOptionsResponse> {
  const r = await api.transport.request<VoiceOptionsResponse>({ method: 'GET', path: '/local/voice/options' });
  return r.data;
}

export async function updateVoicePreference(api: RokBotApi, agentId: string, voice: { id?: string; voiceId?: string; speed?: number }): Promise<{ ok?: boolean; applied?: boolean; voice?: VoicePreference } | void> {
  const r = await api.transport.request<{
    ok?: boolean;
    applied?: boolean;
    voice?: VoicePreference;
  }>({ method: 'PUT', path: '/local/voice/preference', body: { agentId, voice } });
  return r.data;
}

export async function replayVoiceTurn(api: RokBotApi, body: {
    agentId: string;
    speaker: 'user' | 'assistant';
    text: string;
    voice?: VoicePreference;
    callId?: string;
  }): Promise<VoiceReplayResponse> {
  const r = await api.transport.request<VoiceReplayResponse>({
    method: 'POST',
    path: '/local/voice/replay',
    body,
    timeoutMs: 60_000,
  });
  return r.data;
}

export async function retryVoiceMemo(api: RokBotApi, agentId: string, entryId: string): Promise<{ ok: boolean; status?: 'ready' | 'synthesizing'; entry?: unknown }> {
  const r = await api.transport.request<{ ok: boolean; status?: 'ready' | 'synthesizing'; entry?: unknown }>({
    method: 'POST',
    path: '/local/voice/memo/retry',
    body: { agentId, entryId },
    timeoutMs: 30_000,
  });
  return r.data;
}

export async function submitVoiceFeedback(api: RokBotApi, body: {
    agentId: string;
    callId: string;
    rating: 'good' | 'bad';
    comment?: string;
  }): Promise<{ ok?: boolean } | void> {
  const r = await api.transport.request<{ ok?: boolean }>({
    method: 'POST',
    path: '/local/voice/feedback',
    body,
  });
  return r.data;
}

export async function getVoiceCall(api: RokBotApi, agentId: string, callId?: string): Promise<VoiceCallRecordPayload | null> {
  const args: Record<string, unknown> = { id: agentId };
  if (callId) args.callId = callId;
  const raw = await api.transport.rpc<unknown>('getVoiceCall', args);
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  // Native Host wrapper: { active, callId?, startedAt?, lastCall }
  if ('lastCall' in obj || ('active' in obj && !('turns' in obj) && !('callId' in obj))) {
    const last = obj.lastCall;
    if (!last || typeof last !== 'object') return null;
    const lastObj = last as Record<string, unknown>;
    const lastId =
      (typeof lastObj.callId === 'string' && lastObj.callId) ||
      (typeof lastObj.id === 'string' && lastObj.id) ||
      '';
    if (callId && lastId && lastId !== callId) return null;
    return lastObj as VoiceCallRecordPayload;
  }
  // Optional { call: { ... } } wrapper
  if (obj.call && typeof obj.call === 'object' && !Array.isArray(obj.turns)) {
    return obj.call as VoiceCallRecordPayload;
  }
  // Legacy Host direct object: { callId, startedAtMs, endedAtMs, durationMs, ending, turns }
  return obj as VoiceCallRecordPayload;
}

export async function generateAvatar(api: RokBotApi, prompt: string, style?: string, agentId?: string): Promise<{ imageBase64?: string; dataUrl?: string; mimeType?: string }> {
  const r = await api.transport.request<{
    imageBase64?: string;
    dataUrl?: string;
    mimeType?: string;
    success?: { imageData?: string; mimeType?: string };
  }>({
    method: 'POST',
    path: '/local/avatar/generate',
    body: {
      prompt,
      description: prompt,
      ...(style ? { style } : {}),
      ...(agentId ? { agentId } : {}),
    },
    timeoutMs: 60_000,
  });
  const d = r.data;
  if (d?.success?.imageData) {
    const mime = d.success.mimeType || 'image/png';
    return {
      imageBase64: d.success.imageData,
      mimeType: mime,
      dataUrl: `data:${mime};base64,${d.success.imageData}`,
    };
  }
  return d;
}

export async function getProactiveSettings(api: RokBotApi): Promise<Record<string, unknown>> {
  const r = await api.transport.request<Record<string, unknown>>({ method: 'GET', path: '/local/proactive/settings' });
  return r.data;
}

export async function updateProactiveSettings(api: RokBotApi, patch: Record<string, unknown>): Promise<Record<string, unknown>> {
  const r = await api.transport.request<Record<string, unknown>>({
    method: 'PUT',
    path: '/local/proactive/settings',
    body: patch,
  });
  return r.data;
}

export async function getProactiveHistory(api: RokBotApi, limit = 30): Promise<{ items: Array<Record<string, unknown>> }> {
  const r = await api.transport.request<{ items: Array<Record<string, unknown>> }>({
    method: 'GET',
    path: `/local/proactive/history?limit=${limit}`,
  });
  return r.data;
}

export async function triggerProactive(api: RokBotApi, agentId: string): Promise<unknown> {
  const r = await api.transport.request({
    method: 'POST',
    path: `/local/proactive/${encodeURIComponent(agentId)}/trigger`,
    body: {},
    timeoutMs: 90_000,
  });
  return r.data;
}

export async function speedtestPing(api: RokBotApi): Promise<{ ok: boolean; at: number; rttMs: number }> {
  const start = performance.now();
  try {
    const r = await api.transport.request<{ ok: boolean; at: number }>({ method: 'GET', path: '/local/speedtest/ping' });
    return { ...r.data, rttMs: Math.round(performance.now() - start) };
  } catch (err) {
    const status = (err as { status?: number })?.status;
    if (status !== 404 && status !== 405) throw err;
    const r = await api.transport.request<{ ok?: boolean }>({ method: 'GET', path: '/health', auth: false });
    return { ok: r.data?.ok !== false, at: Date.now(), rttMs: Math.round(performance.now() - start) };
  }
}

export async function speedtestBandwidth(api: RokBotApi, opts?: {
    downloadBytes?: number;
    uploadBytes?: number;
  }): Promise<{
    ok: boolean;
    rttMs: number;
    downloadMbps: number | null;
    uploadMbps: number | null;
    downloadBytes: number;
    uploadBytes: number;
  }> {
  const dlTarget = opts?.downloadBytes ?? 1024 * 1024;
  const ulTarget = opts?.uploadBytes ?? 512 * 1024;
  const ping = await api.speedtestPing();

  let downloadMbps: number | null = null;
  let downloadBytes = 0;
  try {
    const dlStart = performance.now();
    const dl = await api.transport.request<unknown>({
      method: 'GET',
      path: `/local/speedtest/download?bytes=${dlTarget}`,
      responseType: 'base64',
      timeoutMs: 12_000,
    });
    const dlMs = Math.max(1, performance.now() - dlStart);
    if (dl.status >= 200 && dl.status < 300) {
      const hdr = Number(dl.headers?.['x-rokbot-speedtest-bytes'] || dlTarget);
      downloadBytes = Number.isFinite(hdr) && hdr > 0 ? hdr : dlTarget;
      downloadMbps = Number(((downloadBytes * 8) / (dlMs * 1000)).toFixed(2));
    }
  } catch {
    downloadMbps = null;
  }

  let uploadMbps: number | null = null;
  let uploadBytes = 0;
  try {
    const chunk = new Uint8Array(ulTarget);
    for (let i = 0; i < ulTarget; i += 4096) chunk[i] = (i * 31) & 0xff;
    let bin = '';
    for (let i = 0; i < chunk.length; i += 0x8000) {
      bin += String.fromCharCode(...chunk.subarray(i, i + 0x8000));
    }
    const b64 = btoa(bin);
    const ulStart = performance.now();
    const ul = await api.transport.request<{ bytes?: number; ms?: number }>({
      method: 'POST',
      path: '/local/speedtest/upload',
      body: b64,
      headers: {
        'content-type': 'application/octet-stream',
        'x-rokbot-body-encoding': 'base64',
      },
      timeoutMs: 12_000,
    });
    const ulMsClient = Math.max(1, performance.now() - ulStart);
    if (ul.status >= 200 && ul.status < 300) {
      uploadBytes = ul.data?.bytes && ul.data.bytes > 0 ? ul.data.bytes : ulTarget;
      const ulMs = ul.data?.ms && ul.data.ms > 0 ? ul.data.ms : ulMsClient;
      uploadMbps = Number(((uploadBytes * 8) / (ulMs * 1000)).toFixed(2));
    }
  } catch {
    uploadMbps = null;
  }

  return {
    ok: Boolean(ping.ok),
    rttMs: ping.rttMs,
    downloadMbps,
    uploadMbps,
    downloadBytes,
    uploadBytes,
  };
}

export async function getMigrateInfo(api: RokBotApi): Promise<Record<string, unknown>> {
  const r = await api.transport.request<Record<string, unknown>>({ method: 'GET', path: '/local/migrate' });
  return r.data;
}

export async function previewMigratePackage(api: RokBotApi, id: string): Promise<Record<string, unknown>> {
  const r = await api.transport.request<Record<string, unknown>>({
    method: 'GET',
    path: `/local/migrate/packages/${encodeURIComponent(id)}`,
  });
  return r.data;
}

export async function importMigratePackage(api: RokBotApi, id: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const r = await api.transport.request<Record<string, unknown>>({
    method: 'POST',
    path: `/local/migrate/packages/${encodeURIComponent(id)}/import`,
    body,
    timeoutMs: 180_000,
  });
  return r.data;
}

export async function discardMigratePackage(api: RokBotApi, id: string): Promise<unknown> {
  const r = await api.transport.request({
    method: 'DELETE',
    path: `/local/migrate/packages/${encodeURIComponent(id)}`,
  });
  return r.data;
}

export async function uploadMigratePackage(api: RokBotApi, file: File): Promise<Record<string, unknown>> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) {
    bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  }
  const b64 = btoa(bin);
  const isJson = /\.json$/i.test(file.name) || file.type.includes('json');
  const r = await api.transport.request<Record<string, unknown>>({
    method: 'POST',
    path: `/local/migrate/packages?name=${encodeURIComponent(file.name)}`,
    body: b64,
    headers: {
      'content-type': isJson ? 'application/json' : 'application/zip',
      'x-rokbot-body-encoding': 'base64',
    },
    timeoutMs: 120_000,
  });
  return r.data;
}

export async function createMigrateToken(api: RokBotApi, body?: Record<string, unknown>): Promise<Record<string, unknown>> {
  const r = await api.transport.request<Record<string, unknown>>({
    method: 'POST',
    path: '/local/migrate/tokens',
    body: body ?? {},
  });
  return r.data;
}

export async function deleteMigrateToken(api: RokBotApi, id: string): Promise<void> {
  await api.transport.request({ method: 'DELETE', path: `/local/migrate/tokens/${encodeURIComponent(id)}` });
}

export async function getUpdatesManifest(api: RokBotApi, platform = 'web', opts: { refresh?: boolean } = {}): Promise<Record<string, unknown> | null> {
  try {
    const qs = opts.refresh ? '?refresh=1' : '';
    const r = await api.transport.request<Record<string, unknown>>({
      method: 'GET',
      path: `/local/updates/${encodeURIComponent(platform)}.json${qs}`,
    });
    return r.data;
  } catch {
    return null;
  }
}

export async function applyWebUpdate(api: RokBotApi): Promise<{
    ok: boolean;
    version: string;
    previousVersion?: string | null;
    appliedAt?: string;
    downloadUrl?: string;
    sha256?: string;
  }> {
  const r = await api.transport.request<{
    ok: boolean;
    version: string;
    previousVersion?: string | null;
    appliedAt?: string;
    downloadUrl?: string;
    sha256?: string;
  }>({
    method: 'POST',
    path: '/local/updates/apply-web',
    timeoutMs: 120_000,
  });
  return r.data;
}

export async function getUpdatesConfig(api: RokBotApi): Promise<HostUpdatesConfigResponse> {
  const r = await api.transport.request<HostUpdatesConfigResponse>({
    method: 'GET',
    path: '/local/updates/config',
  });
  return r.data;
}

export async function updateUpdatesConfig(api: RokBotApi, patch: HostUpdatesConfigPatch): Promise<HostUpdatesConfigResponse> {
  const r = await api.transport.request<HostUpdatesConfigResponse>({
    method: 'PUT',
    path: '/local/updates/config',
    body: patch,
  });
  return r.data;
}

export async function syncUpdates(api: RokBotApi, opts: { notify?: boolean; platforms?: string[] } = {}): Promise<{
    ok: boolean;
    notified: boolean;
    results: Array<{
      platform: string;
      ok: boolean;
      upstreamUrl: string;
      versionName: string | null;
      versionCode: number | null;
      isNewVersion: boolean;
      notified: boolean;
      stale?: boolean;
      error?: string;
    }>;
    status: HostUpdatesStatus;
  }> {
  const r = await api.transport.request<{
    ok: boolean;
    notified: boolean;
    results: Array<{
      platform: string;
      ok: boolean;
      upstreamUrl: string;
      versionName: string | null;
      versionCode: number | null;
      isNewVersion: boolean;
      notified: boolean;
      stale?: boolean;
      error?: string;
    }>;
    status: HostUpdatesStatus;
  }>({
    method: 'POST',
    path: '/local/updates/sync',
    body: opts,
  });
  return r.data;
}

export async function notifyUpdates(api: RokBotApi, opts: { platform?: string; force?: boolean; locale?: string } = {}): Promise<{
    ok: boolean;
    deliveredUsers: number;
    platforms: string[];
    status: HostUpdatesStatus;
  }> {
  const r = await api.transport.request<{
    ok: boolean;
    deliveredUsers: number;
    platforms: string[];
    status: HostUpdatesStatus;
  }>({
    method: 'POST',
    path: '/local/updates/notify',
    body: opts,
  });
  return r.data;
}

export async function getUpdatesOverview(api: RokBotApi, opts: { refresh?: boolean } = {}): Promise<{
    ok: boolean;
    canEdit: boolean;
    host: {
      currentVersion: string;
      fullVersion: string;
      latestVersion: string | null;
      updateAvailable: boolean;
      releaseNotes: string | null;
      releaseNotesZh?: string | null;
      releaseNotesEn?: string | null;
      releaseNotesByLocale?: Record<string, string> | null;
      downloadUrl: string | null;
      publishedAt: string | null;
    };
    web: {
      currentVersion: string;
      latestVersion: string | null;
      updateAvailable: boolean;
      releaseNotes: string | null;
      releaseNotesZh?: string | null;
      releaseNotesEn?: string | null;
      releaseNotesByLocale?: Record<string, string> | null;
      downloadUrl: string | null;
      publishedAt: string | null;
    };
    computers: Array<{
      id: string;
      label: string;
      hostname?: string;
      platform: string;
      normalizedPlatform: string;
      arch?: string;
      online: boolean;
      connected: boolean;
      appVersion: string | null;
      updateChannel: string | null;
      updateState: string;
      updateProgress: number;
      latestVersion: string | null;
      updateAvailable: boolean;
      updateError: string | null;
      updateUpdatedAtMs: number | null;
      lastSeenAtMs?: number;
    }>;
    config: HostUpdatesConfig;
    status: HostUpdatesStatus;
  }> {
  const qs = opts.refresh ? '?refresh=1' : '';
  const r = await api.transport.request({
    method: 'GET',
    path: `/local/updates/overview${qs}`,
  });
  return r.data as any;
}

export async function applyHostUpdate(api: RokBotApi, opts: { track?: string } = {}): Promise<{
    ok: boolean;
    version: string;
    previousVersion: string | null;
    appliedAt: string;
    webUpdated: boolean;
    restarting: boolean;
    seamless: boolean;
  }> {
  const r = await api.transport.request({
    method: 'POST',
    path: '/local/updates/apply-host',
    body: opts,
    timeoutMs: 180_000,
  });
  return r.data as any;
}

export async function applyComputerUpdate(api: RokBotApi, computerId: string, opts: { targetVersion?: string; autoRestart?: boolean } = {}): Promise<{
    ok: boolean;
    command: { commandId: string; computerId: string; targetVersion: string | null; autoRestart: boolean; status: string };
    computer: Record<string, unknown>;
  }> {
  const r = await api.transport.request({
    method: 'POST',
    path: `/local/updates/computers/${encodeURIComponent(computerId)}/apply`,
    body: { autoRestart: true, ...opts },
  });
  return r.data as any;
}

export async function listSecrets(api: RokBotApi, query: { scope?: string; agentId?: string } = {}): Promise<ListSecretsResponse> {
  const qs = new URLSearchParams();
  if (query.scope) qs.set('scope', query.scope);
  if (query.agentId) qs.set('agentId', query.agentId);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const r = await api.transport.request<ListSecretsResponse>({
    method: 'GET',
    path: `/local/secrets${suffix}`,
  });
  return r.data;
}

export async function createSecret(api: RokBotApi, body: CreateSecretRequest): Promise<SecretMutationResponse> {
  const r = await api.transport.request<SecretMutationResponse>({
    method: 'POST',
    path: '/local/secrets',
    body,
  });
  return r.data;
}

export async function updateSecret(api: RokBotApi, id: string, body: UpdateSecretRequest): Promise<SecretMutationResponse> {
  const r = await api.transport.request<SecretMutationResponse>({
    method: 'PATCH',
    path: `/local/secrets/${encodeURIComponent(id)}`,
    body,
  });
  return r.data;
}

export async function revealSecret(api: RokBotApi, id: string): Promise<RevealSecretResponse> {
  const r = await api.transport.request<RevealSecretResponse>({
    method: 'POST',
    path: `/local/secrets/${encodeURIComponent(id)}/reveal`,
    body: {},
  });
  return r.data;
}

export async function deleteSecret(api: RokBotApi, id: string): Promise<{ ok: boolean; id: string }> {
  const r = await api.transport.request<{ ok: boolean; id: string }>({
    method: 'DELETE',
    path: `/local/secrets/${encodeURIComponent(id)}`,
  });
  return r.data;
}

export async function getUserMemory(api: RokBotApi): Promise<BotMemoryResponse> {
  const r = await api.transport.request<BotMemoryResponse>({
    method: 'GET',
    path: '/local/memory',
  });
  return {
    content: r.data?.content ?? '',
    entries: Array.isArray(r.data?.entries) ? r.data.entries : [],
    activeCount: r.data?.activeCount,
    archivedCount: r.data?.archivedCount,
    settings: r.data?.settings,
    updatedAtMs: r.data?.updatedAtMs ?? null,
  };
}
