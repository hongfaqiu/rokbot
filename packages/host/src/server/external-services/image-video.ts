import path from 'node:path';
import { buildCodexOAuthHeaders } from '../../kernel/model-catalog.js';
import type { FetchLike } from '../../kernel/providers/types.js';
import { fetchWithTransientRetry } from '../../util/fetch-retry.js';
import { detectMediaProviderKind, getMediaProviderDescriptor, getSupportedImageAdapters } from '../media-provider-registry.js';
import { type ExternalOAuthResolver, getExternalOAuthResolver, getExternalAdminMediaResolver, readJsonCached, readErrorSnippet } from './config.js';

export interface MediaProviderConfig {
  id: string;
  name?: string;
  adapter: string;
  baseUrl: string;
  enabled?: boolean;
  apiKey?: string;
  oauthAccountId?: string;
  headers?: Record<string, string>;
}

export interface MediaModelConfig {
  id: string;
  providerId: string;
  model: string;
  kind: string;
  enabled?: boolean;
  name?: string;
  description?: string;
  parameters?: Record<string, unknown>;
}

export interface MediaFileConfig {
  version?: number;
  providers?: MediaProviderConfig[];
  models?: MediaModelConfig[];
  defaults?: {
    image?: string;
    video?: string;
    watchVideo?: string;
    videoReview?: string;
  };
}

export function readMediaConfig(dataDir: string): MediaFileConfig | null {
  const fileFallback = readJsonCached<MediaFileConfig | null>(path.join(dataDir, 'media.json'), null);
  const resolver = getExternalAdminMediaResolver(dataDir);
  return resolver ? resolver.getMediaConfig(fileFallback) : fileFallback;
}

export function isUnreachableLocalSidecarUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    return u.hostname.toLowerCase() === 'host.docker.internal' && u.port === '18765';
  } catch {
    return true;
  }
}

export async function generateMediaImageDirect(opts: {
  provider: MediaProviderConfig;
  model: string;
  prompt: string;
  size?: string;
  parameters?: Record<string, unknown>;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: FetchLike;
  resolveOAuthToken?: ExternalOAuthResolver;
  dataDir?: string;
}): Promise<
  | { ok: true; buffer: Buffer; mimeType: string; model: string; providerId: string }
  | { ok: false; error: string; status?: number }
> {
  const { provider } = opts;
  const base = provider.baseUrl.replace(/\/+$/, '');
  if (!base) {
    return { ok: false, error: 'Image generation base URL is not configured' };
  }
  const fetchFn: FetchLike = opts.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  const timeoutSig = AbortSignal.timeout(opts.timeoutMs ?? 60_000);
  const signal = opts.signal ? AbortSignal.any([timeoutSig, opts.signal]) : timeoutSig;

  let authToken = provider.apiKey?.trim() || '';
  let chatgptAccountId: string | null = null;
  if (!authToken && provider.oauthAccountId) {
    const resolver = opts.resolveOAuthToken ?? (opts.dataDir ? getExternalOAuthResolver(opts.dataDir) : undefined);
    if (!resolver) {
      return { ok: false, error: 'OAuth token resolver unavailable' };
    }
    try {
      const resolved = await resolver(provider.oauthAccountId);
      authToken = resolved.token;
      chatgptAccountId = resolved.chatgptAccountId ?? null;
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'OAuth token resolution failed' };
    }
  }

  const effectiveImageAdapter =
    provider.adapter ||
    getMediaProviderDescriptor(detectMediaProviderKind(base, undefined, provider.id))?.imageGen?.adapter ||
    'openai-images';
  if (effectiveImageAdapter === 'openrouter-images') {
    const cleanOrBase = base.replace(/\/chat\/completions\/?$/i, '').replace(/\/images\/generations\/?$/i, '');
    const orHeaders = getMediaProviderDescriptor('openrouter')?.imageGen?.extraHeaders ?? {
      'HTTP-Referer': 'https://rokbot.dev',
      'X-Title': 'RokBot',
    };
    const aspectRatio =
      opts.size === '1024x1792' || opts.size === '9:16'
        ? '9:16'
        : opts.size === '1792x1024' || opts.size === '16:9'
          ? '16:9'
          : opts.size === '1:1' || opts.size === '1024x1024'
            ? '1:1'
            : undefined;
    try {
      const resp = await fetchWithTransientRetry(
        fetchFn,
        `${cleanOrBase}/chat/completions`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...orHeaders,
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
            ...(provider.headers ?? {}),
          },
          body: JSON.stringify({
            ...(opts.parameters ?? {}),
            model: opts.model,
            messages: [{ role: 'user', content: opts.prompt }],
            modalities: ['image', 'text'],
            ...(aspectRatio ? { image_config: { aspect_ratio: aspectRatio } } : {}),
          }),
          signal,
        },
        { delaysMs: [350, 1000], signal },
      );
      if (!resp.ok) {
        const detail = await readErrorSnippet(resp);
        return {
          ok: false,
          status: resp.status,
          error: detail ? `OpenRouter Image HTTP ${resp.status}: ${detail}` : `OpenRouter Image HTTP ${resp.status}`,
        };
      }
      const json = (await resp.json()) as {
        choices?: Array<{
          message?: {
            images?: Array<{ url?: string; image_url?: { url?: string } }>;
            content?: Array<{ type?: string; image_url?: { url?: string } }> | string;
          };
        }>;
      };
      const msg = json.choices?.[0]?.message;
      let imgUrl =
        msg?.images?.[0]?.image_url?.url?.trim() ||
        msg?.images?.[0]?.url?.trim() ||
        '';
      if (!imgUrl && Array.isArray(msg?.content)) {
        const imgPart = msg!.content.find((c) => c?.type === 'image_url' && c.image_url?.url);
        if (imgPart?.image_url?.url) imgUrl = imgPart.image_url.url.trim();
      }
      if (!imgUrl) {
        return { ok: false, error: 'OpenRouter chat completions response missing image payload' };
      }
      const dataMatch = /^data:(image\/[a-z0-9+.-]+);base64,(.+)$/i.exec(imgUrl);
      if (dataMatch) {
        const buffer = Buffer.from(dataMatch[2]!, 'base64');
        if (buffer.length > 0) {
          return {
            ok: true,
            buffer,
            mimeType: dataMatch[1]!.toLowerCase() || detectImageMime(buffer),
            model: opts.model,
            providerId: provider.id,
          };
        }
      }
      if (/^https?:\/\//i.test(imgUrl)) {
        const imgRes = await fetchWithTransientRetry(
          fetchFn,
          imgUrl,
          { method: 'GET', signal },
          { delaysMs: [350, 1000], signal, retryOn5xx: true },
        );
        if (!imgRes.ok) {
          return { ok: false, status: imgRes.status, error: `Failed to download OpenRouter image (HTTP ${imgRes.status})` };
        }
        const buffer = Buffer.from(await imgRes.arrayBuffer());
        if (buffer.length > 0) {
          const ct = (imgRes.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
          return {
            ok: true,
            buffer,
            mimeType: ct.startsWith('image/') ? ct : detectImageMime(buffer),
            model: opts.model,
            providerId: provider.id,
          };
        }
      }
      return { ok: false, error: 'Invalid OpenRouter image URL format' };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  if (effectiveImageAdapter === 'chatgpt-codex-images') {
    if (!authToken) {
      return { ok: false, error: 'OAuth token missing for chatgpt-codex-images' };
    }
    try {
      const resp = await fetchWithTransientRetry(
        fetchFn,
        `${base}/responses`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...buildCodexOAuthHeaders(authToken, chatgptAccountId, { stream: true }),
            ...(provider.headers ?? {}),
          },
          body: JSON.stringify({
            model: 'gpt-5.4',
            store: false,
            stream: true,
            instructions: 'Generate the requested image using the image_generation tool.',
            input: [{ role: 'user', content: opts.prompt }],
            tools: [{ type: 'image_generation', ...(opts.size ? { size: opts.size } : {}) }],
          }),
          signal,
        },
        { delaysMs: [350, 1000], signal },
      );
      if (!resp.ok) {
        const detail = await readErrorSnippet(resp);
        return { ok: false, status: resp.status, error: detail ? `Image HTTP ${resp.status}: ${detail}` : `Image HTTP ${resp.status}` };
      }
      const sseText = await resp.text();
      let b64Result = '';
      for (const line of sseText.split(/\r?\n/)) {
        if (!line.startsWith('data:')) continue;
        const dataStr = line.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') continue;
        try {
          const ev = JSON.parse(dataStr) as {
            type?: string;
            result?: string;
            item?: { type?: string; result?: string };
            response?: { output?: Array<{ type?: string; result?: string }> };
          };
          if (ev.item?.type === 'image_generation_call' && typeof ev.item.result === 'string' && ev.item.result.trim()) {
            b64Result = ev.item.result.trim();
          } else if (ev.type?.includes('image_generation_call') && typeof ev.result === 'string' && ev.result.trim()) {
            b64Result = ev.result.trim();
          } else if (Array.isArray(ev.response?.output)) {
            for (const out of ev.response.output) {
              if (out?.type === 'image_generation_call' && typeof out.result === 'string' && out.result.trim()) {
                b64Result = out.result.trim();
              }
            }
          }
        } catch {
          // ignore non-JSON SSE lines
        }
      }
      if (b64Result) {
        const buffer = Buffer.from(b64Result, 'base64');
        if (buffer.length > 0) {
          return { ok: true, buffer, mimeType: detectImageMime(buffer), model: opts.model, providerId: provider.id };
        }
      }
      return { ok: false, error: 'Codex responses stream returned no image payload' };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  const endpoint = base.endsWith('/images/generations') ? base : `${base}/images/generations`;
  const bodyObj: Record<string, unknown> = {
    ...(opts.parameters ?? {}),
    model: opts.model,
    prompt: opts.prompt,
    n: 1,
    ...(opts.size ? { size: opts.size } : {}),
  };
  try {
    const resp = await fetchWithTransientRetry(
      fetchFn,
      endpoint,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          ...(provider.headers ?? {}),
        },
        body: JSON.stringify(bodyObj),
        signal,
      },
      { delaysMs: [350, 1000], signal },
    );
    if (!resp.ok) {
      const detail = await readErrorSnippet(resp);
      return { ok: false, status: resp.status, error: detail ? `Image HTTP ${resp.status}: ${detail}` : `Image HTTP ${resp.status}` };
    }
    const json = (await resp.json()) as {
      data?: Array<{ b64_json?: string; url?: string }>;
    };
    const first = Array.isArray(json?.data) ? json.data[0] : undefined;
    if (!first) {
      return { ok: false, error: 'Image API returned empty data array' };
    }

    if (typeof first.b64_json === 'string' && first.b64_json.trim()) {
      const buffer = Buffer.from(first.b64_json.trim(), 'base64');
      if (buffer.length > 0) {
        return { ok: true, buffer, mimeType: detectImageMime(buffer), model: opts.model, providerId: provider.id };
      }
    }
    if (typeof first.url === 'string' && first.url.trim()) {
      const imgRes = await fetchWithTransientRetry(
        fetchFn,
        first.url.trim(),
        { method: 'GET', signal },
        { delaysMs: [350, 1000], signal, retryOn5xx: true },
      );
      if (imgRes.ok) {
        const buffer = Buffer.from(await imgRes.arrayBuffer());
        if (buffer.length > 0) {
          const ct = (imgRes.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
          const mimeType = ct.startsWith('image/') ? ct : detectImageMime(buffer);
          return { ok: true, buffer, mimeType, model: opts.model, providerId: provider.id };
        }
      }
      return { ok: false, status: imgRes.status, error: `Failed to download image URL (HTTP ${imgRes.status})` };
    }
    return { ok: false, error: 'Image API response missing b64_json and url' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function generateMediaImageWithResult(
  dataDir: string,
  opts: {
    prompt: string;
    size?: string;
    signal?: AbortSignal;
    fetchImpl?: FetchLike;
    resolveOAuthToken?: ExternalOAuthResolver;
  },
): Promise<
  | { ok: true; buffer: Buffer; mimeType: string; model: string; providerId: string }
  | { ok: false; configured: boolean; error: string }
> {
  const cfg = readMediaConfig(dataDir);
  if (!cfg || !Array.isArray(cfg.providers) || !Array.isArray(cfg.models)) {
    return { ok: false, configured: false, error: 'No image generation model is configured in Voice & Media (/admin/#/media).' };
  }
  const supportedImageAdapters = getSupportedImageAdapters();
  const providersById = new Map<string, MediaProviderConfig>();
  for (const p of cfg.providers) {
    if (!p || typeof p.id !== 'string') continue;
    if (p.enabled === false) continue;
    if (!supportedImageAdapters.has(p.adapter)) continue;
    if (!p.baseUrl || isUnreachableLocalSidecarUrl(p.baseUrl)) continue;
    providersById.set(p.id, p);
  }
  if (providersById.size === 0) {
    return { ok: false, configured: false, error: 'No image generation model is configured in Voice & Media (/admin/#/media).' };
  }

  const eligibleModels = cfg.models.filter(
    (m) => m && m.enabled !== false && m.kind === 'image' && providersById.has(m.providerId),
  );
  if (eligibleModels.length === 0) {
    return { ok: false, configured: false, error: 'No image generation model is configured in Voice & Media (/admin/#/media).' };
  }

  const defaultId = cfg.defaults?.image?.trim();
  const ordered = defaultId
    ? [
        ...eligibleModels.filter((m) => m.id === defaultId),
        ...eligibleModels.filter((m) => m.id !== defaultId),
      ]
    : eligibleModels;

  let lastError = 'Image generation failed';
  for (const model of ordered) {
    const provider = providersById.get(model.providerId);
    if (!provider) continue;
    const res = await generateMediaImageDirect({
      provider,
      model: model.model,
      prompt: opts.prompt,
      size: opts.size,
      parameters: model.parameters,
      timeoutMs: 45_000,
      signal: opts.signal,
      fetchImpl: opts.fetchImpl,
      resolveOAuthToken: opts.resolveOAuthToken,
      dataDir,
    });
    if (res.ok) {
      return { ok: true, buffer: res.buffer, mimeType: res.mimeType, model: res.model, providerId: res.providerId };
    }
    lastError = res.error;
  }
  return { ok: false, configured: true, error: lastError };
}

export async function generateMediaImage(
  dataDir: string,
  opts: {
    prompt: string;
    size?: string;
    signal?: AbortSignal;
    fetchImpl?: FetchLike;
    resolveOAuthToken?: ExternalOAuthResolver;
  },
): Promise<{ buffer: Buffer; mimeType: string; model: string; providerId: string } | null> {
  const res = await generateMediaImageWithResult(dataDir, opts);
  if (!res.ok) return null;
  return { buffer: res.buffer, mimeType: res.mimeType, model: res.model, providerId: res.providerId };
}

export function detectImageMime(buf: Buffer): string {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png';
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  return 'image/png';
}

export async function generateMediaVideoDirect(opts: {
  provider: MediaProviderConfig;
  model: string;
  prompt: string;
  duration?: number;
  resolution?: string;
  aspectRatio?: string;
  generateAudio?: boolean;
  waitForCompletion?: boolean;
  pollIntervalMs?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: FetchLike;
  resolveOAuthToken?: ExternalOAuthResolver;
  dataDir?: string;
}): Promise<
  | {
      ok: true;
      jobId?: string;
      status: string;
      videoUrl?: string;
      pollingUrl?: string;
      model: string;
      providerId: string;
    }
  | { ok: false; error: string; status?: number }
> {
  const { provider } = opts;
  const base = provider.baseUrl.replace(/\/+$/, '');
  if (!base) {
    return { ok: false, error: 'Video generation base URL is not configured' };
  }
  if (!opts.prompt?.trim()) {
    return { ok: false, error: 'Video prompt is empty' };
  }
  const fetchFn: FetchLike = opts.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  const timeoutMs = opts.timeoutMs ?? 120_000;
  const deadline = Date.now() + timeoutMs;
  const timeoutSig = AbortSignal.timeout(timeoutMs);
  const signal = opts.signal ? AbortSignal.any([timeoutSig, opts.signal]) : timeoutSig;

  let authToken = provider.apiKey?.trim() || '';
  if (!authToken && provider.oauthAccountId) {
    const resolver = opts.resolveOAuthToken ?? (opts.dataDir ? getExternalOAuthResolver(opts.dataDir) : undefined);
    if (!resolver) return { ok: false, error: 'OAuth token resolver unavailable' };
    try {
      const resolved = await resolver(provider.oauthAccountId);
      authToken = resolved.token;
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'OAuth token resolution failed' };
    }
  }

  const effectiveVideoAdapter =
    provider.adapter ||
    getMediaProviderDescriptor(detectMediaProviderKind(base, undefined, provider.id))?.videoGen?.adapter ||
    'openai-videos';
  const isOpenRouter = effectiveVideoAdapter === 'openrouter-videos';
  const extraVidHeaders = isOpenRouter
    ? (getMediaProviderDescriptor('openrouter')?.videoGen?.extraHeaders ?? {
        'HTTP-Referer': 'https://rokbot.dev',
        'X-Title': 'RokBot',
      })
    : {};
  const endpoint = /\/videos$/i.test(base) ? base : `${base}/videos`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    ...extraVidHeaders,
    ...(provider.headers ?? {}),
  };

  const payload: Record<string, unknown> = {
    model: opts.model,
    prompt: opts.prompt.trim(),
    ...(opts.duration && opts.duration > 0 ? { duration: opts.duration } : {}),
    ...(opts.resolution ? { resolution: opts.resolution } : {}),
    ...(opts.aspectRatio ? { aspect_ratio: opts.aspectRatio } : {}),
    ...(typeof opts.generateAudio === 'boolean' ? { generate_audio: opts.generateAudio } : {}),
  };

  const extractVideoUrl = (j: Record<string, unknown>): string | undefined => {
    const unsigned = Array.isArray(j.unsigned_urls) ? j.unsigned_urls : [];
    const urls = Array.isArray(j.urls) ? j.urls : [];
    const data = Array.isArray(j.data) ? (j.data as Array<{ url?: unknown }>) : [];
    const cand =
      (typeof unsigned[0] === 'string' && unsigned[0].trim()) ||
      (typeof urls[0] === 'string' && urls[0].trim()) ||
      (typeof j.output_url === 'string' && j.output_url.trim()) ||
      (typeof j.video_url === 'string' && j.video_url.trim()) ||
      (typeof j.url === 'string' && j.url.trim()) ||
      (typeof data[0]?.url === 'string' && data[0].url.trim()) ||
      '';
    return cand || undefined;
  };

  try {
    const resp = await fetchWithTransientRetry(
      fetchFn,
      endpoint,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal,
      },
      { delaysMs: [350], signal },
    );
    if (!resp.ok) {
      const detail = await readErrorSnippet(resp);
      return {
        ok: false,
        status: resp.status,
        error: detail ? `Video HTTP ${resp.status}: ${detail}` : `Video HTTP ${resp.status}`,
      };
    }
    const initial = (await resp.json()) as Record<string, unknown>;
    const jobId = typeof initial.id === 'string' && initial.id.trim() ? initial.id.trim() : undefined;
    let status = typeof initial.status === 'string' ? initial.status.trim().toLowerCase() : 'completed';
    const pollingUrl =
      (typeof initial.polling_url === 'string' && initial.polling_url.trim()) ||
      (jobId ? `${endpoint}/${encodeURIComponent(jobId)}` : undefined);
    let videoUrl = extractVideoUrl(initial);

    if (videoUrl || status === 'completed' || status === 'succeeded') {
      return {
        ok: true,
        ...(jobId ? { jobId } : {}),
        status: 'completed',
        ...(videoUrl ? { videoUrl } : {}),
        ...(pollingUrl ? { pollingUrl } : {}),
        model: opts.model,
        providerId: provider.id,
      };
    }

    if (status === 'failed' || status === 'error') {
      return {
        ok: false,
        error: String(initial.error ?? 'Video generation job failed'),
      };
    }

    if (opts.waitForCompletion === false || !pollingUrl) {
      return {
        ok: true,
        ...(jobId ? { jobId } : {}),
        status: status || 'processing',
        ...(pollingUrl ? { pollingUrl } : {}),
        model: opts.model,
        providerId: provider.id,
      };
    }

    const pollIntervalMs = Math.max(100, opts.pollIntervalMs ?? 2000);
    while (Date.now() < deadline && !signal.aborted) {
      await new Promise((r) => setTimeout(r, pollIntervalMs));
      if (signal.aborted) break;
      const pollResp = await fetchWithTransientRetry(
        fetchFn,
        pollingUrl,
        {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
            ...extraVidHeaders,
            ...(provider.headers ?? {}),
          },
          signal,
        },
        { delaysMs: [350, 1000], signal, retryOn5xx: true },
      );
      if (!pollResp.ok) {
        const detail = await readErrorSnippet(pollResp);
        return {
          ok: false,
          status: pollResp.status,
          error: detail ? `Video poll HTTP ${pollResp.status}: ${detail}` : `Video poll HTTP ${pollResp.status}`,
        };
      }
      const pj = (await pollResp.json()) as Record<string, unknown>;
      status = typeof pj.status === 'string' ? pj.status.trim().toLowerCase() : status;
      videoUrl = extractVideoUrl(pj);
      if (videoUrl || status === 'completed' || status === 'succeeded') {
        return {
          ok: true,
          ...(jobId ? { jobId } : {}),
          status: 'completed',
          ...(videoUrl ? { videoUrl } : {}),
          ...(pollingUrl ? { pollingUrl } : {}),
          model: opts.model,
          providerId: provider.id,
        };
      }
      if (status === 'failed' || status === 'error' || status === 'cancelled') {
        return {
          ok: false,
          error: String(pj.error ?? `Video generation ${status}`),
        };
      }
    }

    return {
      ok: true,
      ...(jobId ? { jobId } : {}),
      status: status || 'processing',
      ...(pollingUrl ? { pollingUrl } : {}),
      model: opts.model,
      providerId: provider.id,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function generateMediaVideoWithResult(
  dataDir: string,
  opts: {
    prompt: string;
    duration?: number;
    resolution?: string;
    aspectRatio?: string;
    generateAudio?: boolean;
    waitForCompletion?: boolean;
    signal?: AbortSignal;
    fetchImpl?: FetchLike;
    resolveOAuthToken?: ExternalOAuthResolver;
  },
): Promise<
  | {
      ok: true;
      jobId?: string;
      status: string;
      videoUrl?: string;
      pollingUrl?: string;
      model: string;
      providerId: string;
    }
  | { ok: false; configured: boolean; error: string }
> {
  const cfg = readMediaConfig(dataDir);
  if (!cfg || !Array.isArray(cfg.providers) || !Array.isArray(cfg.models)) {
    return { ok: false, configured: false, error: 'No video generation model is configured in Voice & Media (/admin/#/media).' };
  }
  const providersById = new Map<string, MediaProviderConfig>();
  for (const p of cfg.providers) {
    if (!p || typeof p.id !== 'string' || p.enabled === false) continue;
    if (!p.baseUrl || isUnreachableLocalSidecarUrl(p.baseUrl)) continue;
    providersById.set(p.id, p);
  }
  const eligibleModels = cfg.models.filter(
    (m) => m && m.enabled !== false && m.kind === 'video' && providersById.has(m.providerId),
  );
  if (eligibleModels.length === 0) {
    return { ok: false, configured: false, error: 'No video generation model is configured in Voice & Media (/admin/#/media).' };
  }
  const defaultId = cfg.defaults?.video?.trim();
  const ordered = defaultId
    ? [...eligibleModels.filter((m) => m.id === defaultId), ...eligibleModels.filter((m) => m.id !== defaultId)]
    : eligibleModels;
  let lastError = 'Video generation failed';
  for (const model of ordered) {
    const provider = providersById.get(model.providerId);
    if (!provider) continue;
    const res = await generateMediaVideoDirect({
      provider,
      model: model.model,
      prompt: opts.prompt,
      duration: opts.duration,
      resolution: opts.resolution,
      aspectRatio: opts.aspectRatio,
      generateAudio: opts.generateAudio,
      waitForCompletion: opts.waitForCompletion,
      signal: opts.signal,
      fetchImpl: opts.fetchImpl,
      resolveOAuthToken: opts.resolveOAuthToken,
      dataDir,
    });
    if (res.ok) return res;
    lastError = res.error;
  }
  return { ok: false, configured: true, error: lastError };
}

export async function generateMediaVideo(
  dataDir: string,
  opts: {
    prompt: string;
    duration?: number;
    resolution?: string;
    aspectRatio?: string;
    generateAudio?: boolean;
    waitForCompletion?: boolean;
    signal?: AbortSignal;
    fetchImpl?: FetchLike;
    resolveOAuthToken?: ExternalOAuthResolver;
  },
): Promise<{
  ok: true;
  jobId?: string;
  status: string;
  videoUrl?: string;
  pollingUrl?: string;
  model: string;
  providerId: string;
} | null> {
  const res = await generateMediaVideoWithResult(dataDir, opts);
  return res.ok ? res : null;
}
