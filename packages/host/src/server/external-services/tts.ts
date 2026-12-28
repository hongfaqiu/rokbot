import type { FetchLike } from '../../kernel/providers/types.js';
import { fetchWithTransientRetry } from '../../util/fetch-retry.js';
import { deriveMediaEndpointForProvider, getMediaProviderDescriptor } from '../media-provider-registry.js';
import { PcmResampler, VOICE_PCM_OUTPUT_SAMPLE_RATE, WavStreamDecoder, parseSampleRateHeader } from '../voice-stream-audio.js';
import { type ExternalOAuthResolver, getExternalOAuthResolver, type TtsStreamFormat, type VoiceTtsStreamChunk, providerStreamFormatCache, type VoiceFileConfig, readVoiceConfig, resolveTtsApiKey, OPENROUTER_FISH_PLACEHOLDER_VOICES, resolveVoiceTarget, readErrorSnippet, TTS_RATE_LIMIT_RETRY_DELAYS_MS, sleepAbortable, parseRetryAfterMs, isRiffWavePrefix, isMp3MagicPrefix, type TtsBodyOptions, type ResolvedTtsRequestParams } from './config.js';

export async function resolveTtsRequestParams(
  cfg: VoiceFileConfig,
  opts: {
    text: string;
    voice?: string;
    speed?: number;
    signal?: AbortSignal;
    fetchImpl?: FetchLike;
    resolveOAuthToken?: ExternalOAuthResolver;
    dataDir?: string;
  },
): Promise<{ ok: true; params: ResolvedTtsRequestParams } | { ok: false; error: string; status?: number }> {
  const endpoint = cfg?.tts?.endpoint?.trim();
  if (!cfg || !endpoint) {
    return { ok: false, error: 'TTS endpoint is not configured' };
  }
  if (!opts.text?.trim()) {
    return { ok: false, error: 'TTS text is empty' };
  }
  if (opts.signal?.aborted) {
    return { ok: false, error: 'Request aborted' };
  }

  const fetchFn: FetchLike = opts.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  let apiKey = opts.dataDir
    ? resolveTtsApiKey(opts.dataDir, cfg)
    : typeof cfg.tts?.apiKey === 'string'
      ? cfg.tts.apiKey.trim()
      : '';
  if (!apiKey && cfg.tts?.oauthAccountId) {
    const resolver =
      opts.resolveOAuthToken ?? (opts.dataDir ? getExternalOAuthResolver(opts.dataDir) : undefined);
    if (!resolver) {
      return { ok: false, error: 'OAuth token resolver unavailable' };
    }
    try {
      const resolved = await resolver(cfg.tts.oauthAccountId);
      apiKey = resolved.token;
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'OAuth token resolution failed' };
    }
  }
  if (/^https?:\/\//i.test(apiKey)) {
    return {
      ok: false,
      status: 401,
      error: 'TTS API key is configured as a URL instead of a valid API key — please update the provider API key in Admin',
    };
  }
  const target = resolveVoiceTarget(cfg, opts.voice);
  const speed =
    typeof opts.speed === 'number' && Number.isFinite(opts.speed)
      ? Math.round(Math.max(0.5, Math.min(2.0, opts.speed)) * 100) / 100
      : typeof cfg.tts?.speed === 'number' && Number.isFinite(cfg.tts.speed)
        ? Math.round(Math.max(0.5, Math.min(2.0, cfg.tts.speed)) * 100) / 100
        : 1.0;
  const timeoutMs =
    typeof cfg.tts?.timeoutMs === 'number' && cfg.tts.timeoutMs >= 1000 ? cfg.tts.timeoutMs : 30_000;
  const timeoutSig = AbortSignal.timeout(timeoutMs);
  const signal = opts.signal ? AbortSignal.any([timeoutSig, opts.signal]) : timeoutSig;

  const desc = getMediaProviderDescriptor(target.provider) ?? getMediaProviderDescriptor('openai')!;
  const isOpenRouterTts = desc.id === 'openrouter' || /openrouter\.ai/i.test(endpoint);
  const protocol = isOpenRouterTts ? 'openai-speech' : (desc.tts?.protocol ?? 'openai-speech');
  const openRouterHeaders = isOpenRouterTts
    ? (getMediaProviderDescriptor('openrouter')?.tts?.extraHeaders ?? {
        'HTTP-Referer': 'https://rokbot.dev',
        'X-Title': 'RokBot',
      })
    : {};
  const extraHeaders = { ...openRouterHeaders, ...(desc.tts?.extraHeaders ?? {}) };
  const defaultVoice = isOpenRouterTts ? '' : (desc.tts?.defaultVoice ?? 'alloy');
  const isFish = protocol === 'fish-tts' && !isOpenRouterTts;
  const isElevenLabs = protocol === 'elevenlabs-tts';

  const modelName = cfg.tts?.model || desc.defaultModels?.tts || 'tts-1';
  const isOpenRouterFish = isOpenRouterTts && /fish-audio/i.test(modelName);
  const fishRefId = target.referenceId || (isFish && target.voice ? target.voice : '');
  const elevenVoiceId =
    (target.voice && target.voice !== 'alloy' ? target.voice : '') ||
    target.referenceId ||
    cfg.tts?.voice?.trim() ||
    defaultVoice ||
    '21m00Tcm4TlvDq8ikWAM';
  const rawResolvedVoice = isFish
    ? fishRefId || ''
    : isElevenLabs
      ? elevenVoiceId
      : isOpenRouterTts
        ? target.voice || target.referenceId || defaultVoice || ''
        : target.voice || target.referenceId || defaultVoice || 'alloy';
  const resolvedVoice =
    isOpenRouterFish &&
    !target.matchedCandidate &&
    OPENROUTER_FISH_PLACEHOLDER_VOICES.has(rawResolvedVoice.toLowerCase())
      ? ''
      : rawResolvedVoice;
  const cleanEp = endpoint.replace(/\/+$/, '');
  const targetEndpoint =
    isElevenLabs && /\/text-to-speech\/?$/i.test(endpoint)
      ? `${cleanEp}/${encodeURIComponent(elevenVoiceId)}`
      : isOpenRouterTts && !/\/(?:audio\/speech|tts|text-to-speech)\/?$/i.test(cleanEp)
        ? /^https?:\/\/(?:www\.)?openrouter\.ai$/i.test(cleanEp)
          ? 'https://openrouter.ai/api/v1/audio/speech'
          : deriveMediaEndpointForProvider('tts', 'openrouter', cleanEp).endpoint
        : endpoint;

  const headers: Record<string, string> =
    protocol === 'elevenlabs-tts'
      ? {
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg',
          ...(apiKey ? { 'xi-api-key': apiKey } : {}),
          ...extraHeaders,
          ...(cfg.tts?.headers ?? {}),
        }
      : {
          'Content-Type': 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
          ...extraHeaders,
          ...(cfg.tts?.headers ?? {}),
        };
  if (protocol === 'fish-tts' && modelName) {
    headers.model = modelName;
  }

  const latency = cfg.tts?.latency ?? 'balanced';
  const defaultRef =
    cfg.tts?.referenceId?.trim() ||
    cfg.selection?.candidates?.[0]?.referenceId?.trim() ||
    '';
  const defaultFishRefFallback = defaultRef && defaultRef !== fishRefId ? defaultRef : null;
  const rawOrDefaultVoice =
    cfg.tts?.referenceId?.trim() ||
    cfg.tts?.voice?.trim() ||
    cfg.selection?.candidates?.[0]?.voice?.trim() ||
    cfg.selection?.candidates?.[0]?.referenceId?.trim() ||
    '';
  const defaultOpenRouterVoiceFallback =
    rawOrDefaultVoice &&
    rawOrDefaultVoice !== resolvedVoice &&
    !(isOpenRouterFish && OPENROUTER_FISH_PLACEHOLDER_VOICES.has(rawOrDefaultVoice.toLowerCase()))
      ? rawOrDefaultVoice
      : null;
  const providerKey = `${isFish ? 'fish' : isElevenLabs ? 'elevenlabs' : isOpenRouterTts ? 'openrouter' : target.provider || 'openai'}\0${targetEndpoint}\0${modelName}`;

  const makeBody = (format: TtsStreamFormat, bodyOpts?: TtsBodyOptions) => {
    if (isFish) {
      const effectiveFishRef =
        bodyOpts?.overrideVoice === undefined ? fishRefId : (bodyOpts.overrideVoice ?? '');
      return JSON.stringify({
        text: opts.text,
        format,
        ...(format === 'wav' || format === 'pcm' ? { sample_rate: VOICE_PCM_OUTPUT_SAMPLE_RATE } : {}),
        latency,
        prosody: { speed },
        ...(effectiveFishRef ? { reference_id: effectiveFishRef } : {}),
      });
    }
    if (isElevenLabs) {
      return JSON.stringify({
        text: opts.text,
        model_id: modelName,
        ...(speed !== 1.0 ? { voice_settings: { stability: 0.5, similarity_boost: 0.75, speed } } : {}),
      });
    }
    const effectiveVoice =
      bodyOpts?.overrideVoice === undefined ? resolvedVoice : (bodyOpts.overrideVoice ?? '');
    if (isOpenRouterTts) {
      const shouldSendSpeed = (bodyOpts?.includeSpeed ?? true) && speed !== 1;
      return JSON.stringify({
        model: modelName,
        input: opts.text,
        ...(effectiveVoice ? { voice: effectiveVoice } : {}),
        ...(shouldSendSpeed ? { speed } : {}),
        response_format: format,
      });
    }
    const shouldSendSpeed = bodyOpts?.includeSpeed ?? true;
    return JSON.stringify({
      model: modelName,
      input: opts.text,
      voice: effectiveVoice || 'alloy',
      ...(shouldSendSpeed ? { speed } : {}),
      response_format: format,
    });
  };

  return {
    ok: true,
    params: {
      fetchFn,
      targetEndpoint,
      headers,
      signal,
      isFish,
      isElevenLabs,
      isOpenRouterTts,
      isOpenRouterFish,
      providerKey,
      modelName,
      fishRefId,
      resolvedVoice,
      speed,
      latency,
      defaultFishRefFallback,
      defaultOpenRouterVoiceFallback,
      makeBody,
    },
  };
}

export function getPreferredStreamFormats(params: ResolvedTtsRequestParams): TtsStreamFormat[] {
  if (params.isElevenLabs) return ['mp3'];
  const cached = providerStreamFormatCache.get(params.providerKey);
  if (params.isOpenRouterTts) {
    const allowed: TtsStreamFormat[] = params.isOpenRouterFish ? ['mp3', 'pcm'] : ['mp3', 'pcm', 'wav'];
    if (cached && allowed.includes(cached)) {
      return [cached, ...allowed.filter((f) => f !== cached)];
    }
    return allowed;
  }
  if (cached === 'mp3') return ['mp3'];
  if (cached === 'pcm') return ['pcm', 'mp3'];
  return ['wav', 'pcm', 'mp3'];
}

export async function fetchTtsWith429Retry(
  params: ResolvedTtsRequestParams,
  format: TtsStreamFormat,
  bodyOpts?: TtsBodyOptions,
): Promise<Response> {
  let resp: Response | null = null;
  for (let attempt = 0; attempt <= TTS_RATE_LIMIT_RETRY_DELAYS_MS.length; attempt += 1) {
    resp = await fetchWithTransientRetry(
      params.fetchFn,
      params.targetEndpoint,
      {
        method: 'POST',
        headers: params.headers,
        body: params.makeBody(format, bodyOpts),
        signal: params.signal,
      },
      { delaysMs: [350, 1000], signal: params.signal },
    );
    if (resp.status !== 429 || attempt >= TTS_RATE_LIMIT_RETRY_DELAYS_MS.length || params.signal.aborted) {
      return resp;
    }
    const waitMs = parseRetryAfterMs(resp.headers, TTS_RATE_LIMIT_RETRY_DELAYS_MS[attempt]!);
    await resp.body?.cancel().catch(() => {});
    await sleepAbortable(waitMs, params.signal);
  }
  return resp!;
}

export async function fetchTtsWithSmartFallback(
  params: ResolvedTtsRequestParams,
  format: TtsStreamFormat,
): Promise<{ resp: Response; detail: string; usedVoice: string }> {
  let resp = await fetchTtsWith429Retry(params, format);
  if (resp.ok) {
    return { resp, detail: '', usedVoice: params.resolvedVoice };
  }
  let detail = await readErrorSnippet(resp);
  let usedVoice = params.resolvedVoice;

  if (
    params.isFish &&
    resp.status === 400 &&
    /reference not found/i.test(detail) &&
    params.fishRefId &&
    !params.signal.aborted
  ) {
    await resp.body?.cancel().catch(() => {});
    resp = await fetchTtsWith429Retry(params, format, { overrideVoice: params.defaultFishRefFallback });
    if (resp.ok) {
      return { resp, detail: '', usedVoice: params.defaultFishRefFallback ?? '' };
    }
    detail = await readErrorSnippet(resp);
  }

  if (params.isOpenRouterTts && [400, 404, 422].includes(resp.status) && !params.signal.aborted) {
    // 1. If non-default speed was sent, retry without speed first (e.g. :free tier rejecting speed param).
    if (params.speed !== 1) {
      await resp.body?.cancel().catch(() => {});
      resp = await fetchTtsWith429Retry(params, format, { includeSpeed: false });
      if (resp.ok) {
        return { resp, detail: '', usedVoice };
      }
      detail = await readErrorSnippet(resp);
    }

    // 2. If voice was sent and rejected, try fallback default voice, then omit voice altogether.
    if ([400, 404, 422].includes(resp.status) && params.resolvedVoice && !params.signal.aborted) {
      if (params.defaultOpenRouterVoiceFallback) {
        await resp.body?.cancel().catch(() => {});
        resp = await fetchTtsWith429Retry(params, format, {
          overrideVoice: params.defaultOpenRouterVoiceFallback,
          includeSpeed: false,
        });
        if (resp.ok) {
          return { resp, detail: '', usedVoice: params.defaultOpenRouterVoiceFallback };
        }
        detail = await readErrorSnippet(resp);
      }

      if ([400, 404, 422].includes(resp.status) && !params.signal.aborted) {
        await resp.body?.cancel().catch(() => {});
        resp = await fetchTtsWith429Retry(params, format, {
          overrideVoice: null,
          includeSpeed: false,
        });
        if (resp.ok) {
          return { resp, detail: '', usedVoice: '' };
        }
        detail = await readErrorSnippet(resp);
      }
    }
  }

  return { resp, detail, usedVoice };
}

export function normalizeAudioMimeType(rawMime: string, fallback = 'audio/mpeg'): string {
  const ct = rawMime.toLowerCase().split(';')[0]!.trim();
  if (ct.includes('wav')) return 'audio/wav';
  if (ct.includes('mpeg') || ct.includes('mp3')) return 'audio/mpeg';
  if (ct.includes('ogg')) return 'audio/ogg';
  if (ct.includes('opus')) return 'audio/opus';
  if (ct.includes('flac')) return 'audio/flac';
  if (ct.includes('mp4') || ct.includes('m4a')) return 'audio/mp4';
  if (ct.includes('pcm') || ct.includes('raw')) return ct || 'audio/pcm';
  if (ct.startsWith('audio/')) return ct;
  return fallback;
}

export function extractJsonAudioPayload(json: unknown):
  | { kind: 'url'; url: string }
  | { kind: 'buffer'; buffer: Buffer; contentType: string }
  | null {
  if (!json || typeof json !== 'object') return null;
  const obj = json as {
    url?: unknown;
    audio_url?: unknown;
    audio?: unknown;
    audio_base64?: unknown;
    media_type?: unknown;
    mime_type?: unknown;
    content_type?: unknown;
    data?: Array<{ url?: unknown; b64_json?: unknown }>;
  };
  const dlUrl =
    (typeof obj.url === 'string' && obj.url.trim()) ||
    (typeof obj.audio_url === 'string' && obj.audio_url.trim()) ||
    (typeof obj.data?.[0]?.url === 'string' && obj.data[0].url.trim()) ||
    '';
  if (dlUrl) {
    return { kind: 'url', url: dlUrl };
  }
  const rawB64 =
    (typeof obj.audio === 'string' && obj.audio.trim()) ||
    (typeof obj.audio_base64 === 'string' && obj.audio_base64.trim()) ||
    (typeof obj.data?.[0]?.b64_json === 'string' && obj.data[0].b64_json.trim()) ||
    '';
  if (!rawB64) return null;
  const dataUrlMatch = /^data:([^;,]+)(?:;[^,]*)?;base64,([\s\S]+)$/i.exec(rawB64);
  const b64Body = (dataUrlMatch ? dataUrlMatch[2]! : rawB64).replace(/\s+/g, '');
  const buf = Buffer.from(b64Body, 'base64');
  if (buf.length === 0) return null;
  const rawMime =
    (dataUrlMatch ? dataUrlMatch[1]! : '') ||
    (typeof obj.media_type === 'string' ? obj.media_type : '') ||
    (typeof obj.mime_type === 'string' ? obj.mime_type : '') ||
    (typeof obj.content_type === 'string' ? obj.content_type : '');
  return {
    kind: 'buffer',
    buffer: buf,
    contentType: rawMime ? normalizeAudioMimeType(rawMime) : 'audio/mpeg',
  };
}

export async function* streamTtsResponseToChunks(
  resp: Response,
  opts: {
    signal?: AbortSignal;
    onDetectedMp3?: () => void;
    fallbackSampleRate?: number;
  } = {},
): AsyncGenerator<VoiceTtsStreamChunk> {
  const rawCt = (resp.headers.get('content-type') ?? '').toLowerCase();
  const audioMediaHeader = (resp.headers.get('x-audio-media-type') ?? '').toLowerCase();
  const effectiveMediaCt = audioMediaHeader || rawCt;
  const baseCt = effectiveMediaCt.split(';')[0]!.trim();

  if (rawCt.includes('text/')) {
    const snippet = (await resp.text().catch(() => '')).slice(0, 160);
    throw new Error(`TTS returned non-audio response (${rawCt}): ${snippet}`);
  }

  const isExplicitCompressed =
    effectiveMediaCt.includes('mpeg') ||
    effectiveMediaCt.includes('mp3') ||
    effectiveMediaCt.includes('ogg') ||
    effectiveMediaCt.includes('aac') ||
    effectiveMediaCt.includes('opus') ||
    effectiveMediaCt.includes('flac') ||
    effectiveMediaCt.includes('mp4');

  if (isExplicitCompressed) {
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length === 0) throw new Error('TTS returned empty audio buffer');
    opts.onDetectedMp3?.();
    yield { kind: 'mp3', data: buf, contentType: baseCt || 'audio/mpeg' };
    return;
  }

  const isExplicitRawPcm =
    effectiveMediaCt.includes('audio/pcm') ||
    effectiveMediaCt.includes('audio/x-pcm') ||
    effectiveMediaCt.includes('audio/raw');
  const fallbackRate = opts.fallbackSampleRate ?? parseSampleRateHeader(resp.headers) ?? VOICE_PCM_OUTPUT_SAMPLE_RATE;

  const hasReadableStream = Boolean(resp.body && typeof resp.body.getReader === 'function');
  const decoder = new WavStreamDecoder({ fallbackSampleRate: fallbackRate });
  let resampler: PcmResampler | null = null;
  let sniffed = false;
  let sniffBuf: Buffer = Buffer.alloc(0);
  let collectedMp3: Buffer[] | null = null;
  let yieldedAny = false;

  const emitRaw = (chunk: Buffer): Buffer | null => {
    const pcmChunk = decoder.push(chunk);
    if (decoder.format && !resampler) {
      resampler = new PcmResampler(decoder.format, VOICE_PCM_OUTPUT_SAMPLE_RATE);
    }
    if (resampler && pcmChunk.length > 0) {
      const out = resampler.push(pcmChunk);
      if (out.length > 0) return out;
    }
    return null;
  };

  if (hasReadableStream) {
    const reader = resp.body!.getReader();
    try {
      while (true) {
        opts.signal?.throwIfAborted();
        const { value, done } = await reader.read();
        if (done) break;
        const buf = Buffer.from(value);
        if (!buf.length) continue;

        if (collectedMp3) {
          collectedMp3.push(buf);
          continue;
        }

        if (!sniffed) {
          sniffBuf = sniffBuf.length ? Buffer.concat([sniffBuf, buf]) : buf;
          if (sniffBuf.length < 12) continue;
          sniffed = true;
          if (!isExplicitRawPcm && !isRiffWavePrefix(sniffBuf) && isMp3MagicPrefix(sniffBuf)) {
            collectedMp3 = [sniffBuf];
            sniffBuf = Buffer.alloc(0);
            continue;
          }
          const out = emitRaw(sniffBuf);
          sniffBuf = Buffer.alloc(0);
          if (out) {
            yieldedAny = true;
            yield { kind: 'pcm', data: out };
          }
          continue;
        }

        const out = emitRaw(buf);
        if (out) {
          yieldedAny = true;
          yield { kind: 'pcm', data: out };
        }
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  } else {
    const full = Buffer.from(await resp.arrayBuffer());
    if (full.length === 0) throw new Error('TTS returned empty audio buffer');
    if (!isExplicitRawPcm && !isRiffWavePrefix(full) && isMp3MagicPrefix(full)) {
      opts.onDetectedMp3?.();
      yield { kind: 'mp3', data: full, contentType: 'audio/mpeg' };
      return;
    }
    sniffed = true;
    const out = emitRaw(full);
    if (out) {
      yieldedAny = true;
      yield { kind: 'pcm', data: out };
    }
  }

  if (collectedMp3) {
    const mp3 = Buffer.concat(collectedMp3);
    if (mp3.length === 0) throw new Error('TTS returned empty audio buffer');
    opts.onDetectedMp3?.();
    yield { kind: 'mp3', data: mp3, contentType: 'audio/mpeg' };
    return;
  }

  if (!sniffed && sniffBuf.length > 0) {
    if (!isExplicitRawPcm && !isRiffWavePrefix(sniffBuf) && isMp3MagicPrefix(sniffBuf)) {
      opts.onDetectedMp3?.();
      yield { kind: 'mp3', data: sniffBuf, contentType: 'audio/mpeg' };
      return;
    }
    const out = emitRaw(sniffBuf);
    if (out) {
      yieldedAny = true;
      yield { kind: 'pcm', data: out };
    }
  }

  const tailIn = decoder.finish();
  if (!resampler && decoder.format) {
    resampler = new PcmResampler(decoder.format, VOICE_PCM_OUTPUT_SAMPLE_RATE);
  }
  if (resampler && tailIn.length > 0) {
    const out = resampler.push(tailIn);
    if (out.length > 0) {
      yieldedAny = true;
      yield { kind: 'pcm', data: out };
    }
  }
  if (resampler) {
    const flushed = resampler.flush();
    if (flushed.length > 0) {
      yieldedAny = true;
      yield { kind: 'pcm', data: flushed };
    }
  }

  if (!yieldedAny) {
    throw new Error('TTS returned empty audio buffer');
  }
}

export async function synthesizeSpeechDirect(
  cfg: VoiceFileConfig,
  opts: {
    text: string;
    voice?: string;
    speed?: number;
    signal?: AbortSignal;
    fetchImpl?: FetchLike;
    resolveOAuthToken?: ExternalOAuthResolver;
    dataDir?: string;
  },
): Promise<
  | { ok: true; buffer: Buffer; contentType: string; voice: string; model: string }
  | { ok: false; error: string; status?: number }
> {
  const resolved = await resolveTtsRequestParams(cfg, opts);
  if (!resolved.ok) return resolved;
  const params = resolved.params;

  try {
    const { resp, detail, usedVoice } = await fetchTtsWithSmartFallback(params, 'mp3');
    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status,
        error: detail ? `TTS HTTP ${resp.status}: ${detail}` : `TTS HTTP ${resp.status}`,
      };
    }
    const rawCt = (resp.headers.get('content-type') ?? '').toLowerCase();
    const audioMediaHeader = (resp.headers.get('x-audio-media-type') ?? '').toLowerCase();
    if (rawCt.includes('application/json')) {
      const json = await resp.json().catch(() => null);
      const extracted = extractJsonAudioPayload(json);
      if (extracted?.kind === 'buffer') {
        return {
          ok: true,
          buffer: extracted.buffer,
          contentType: extracted.contentType,
          voice: usedVoice,
          model: params.modelName,
        };
      }
      if (extracted?.kind === 'url') {
        const audioResp = await fetchWithTransientRetry(
          params.fetchFn,
          extracted.url,
          { method: 'GET', signal: params.signal },
          { delaysMs: [350, 1000], signal: params.signal, retryOn5xx: true },
        );
        if (!audioResp.ok) {
          return { ok: false, status: audioResp.status, error: `Failed to download TTS audio URL (HTTP ${audioResp.status})` };
        }
        const dlBuf = Buffer.from(await audioResp.arrayBuffer());
        const dlCt = (audioResp.headers.get('content-type') ?? '').toLowerCase();
        if (dlBuf.length === 0) return { ok: false, error: 'TTS downloaded audio is empty' };
        return {
          ok: true,
          buffer: dlBuf,
          contentType: normalizeAudioMimeType(dlCt, 'audio/mpeg'),
          voice: usedVoice,
          model: params.modelName,
        };
      }
      return { ok: false, error: `TTS returned non-audio JSON response: ${JSON.stringify(json ?? {}).slice(0, 160)}` };
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length === 0) {
      return { ok: false, error: 'TTS returned empty audio buffer' };
    }
    if (rawCt.includes('text/')) {
      return { ok: false, error: `TTS returned non-audio response (${rawCt}): ${buf.toString('utf8').slice(0, 160)}` };
    }
    const effectiveCt = audioMediaHeader || rawCt;
    const contentType = normalizeAudioMimeType(effectiveCt, 'audio/mpeg');
    return { ok: true, buffer: buf, contentType, voice: usedVoice, model: params.modelName };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function* synthesizeSpeechStreamDirect(
  cfg: VoiceFileConfig,
  opts: {
    text: string;
    voice?: string;
    speed?: number;
    signal?: AbortSignal;
    fetchImpl?: FetchLike;
    resolveOAuthToken?: ExternalOAuthResolver;
    dataDir?: string;
  },
): AsyncGenerator<VoiceTtsStreamChunk> {
  const resolved = await resolveTtsRequestParams(cfg, opts);
  if (!resolved.ok) {
    throw new Error(resolved.error);
  }
  const params = resolved.params;
  const formats = getPreferredStreamFormats(params);

  let resp: Response | null = null;
  let chosenFormat: TtsStreamFormat = formats[0]!;
  let lastError = 'TTS failed';
  const fallbackStatuses = params.isOpenRouterTts ? [400, 404, 415, 422] : [400, 415, 422];
  const fallbackSampleRate = params.isOpenRouterFish ? 44_100 : undefined;

  for (let i = 0; i < formats.length; i++) {
    const fmt = formats[i]!;
    chosenFormat = fmt;
    const attempt = await fetchTtsWithSmartFallback(params, fmt);
    resp = attempt.resp;
    if (resp.ok) {
      providerStreamFormatCache.set(params.providerKey, fmt);
      break;
    }

    lastError = attempt.detail ? `TTS HTTP ${resp.status}: ${attempt.detail}` : `TTS HTTP ${resp.status}`;
    const canFallbackFormat =
      i + 1 < formats.length && fallbackStatuses.includes(resp.status) && !params.signal.aborted;
    await resp.body?.cancel().catch(() => {});
    resp = null;
    if (canFallbackFormat) {
      continue;
    }
    throw new Error(lastError);
  }

  if (!resp || !resp.ok) {
    throw new Error(lastError);
  }

  const rawCt = (resp.headers.get('content-type') ?? '').toLowerCase();
  if (rawCt.includes('application/json')) {
    const json = await resp.json().catch(() => null);
    const extracted = extractJsonAudioPayload(json);
    if (extracted?.kind === 'buffer') {
      const fakeResp = new Response(new Uint8Array(extracted.buffer), {
        status: 200,
        headers: { 'Content-Type': extracted.contentType },
      });
      yield* streamTtsResponseToChunks(fakeResp, {
        signal: params.signal,
        fallbackSampleRate,
        onDetectedMp3: () => {
          if (!params.isElevenLabs) providerStreamFormatCache.set(params.providerKey, 'mp3');
        },
      });
      return;
    }
    if (extracted?.kind !== 'url') {
      throw new Error(`TTS returned non-audio JSON response: ${JSON.stringify(json ?? {}).slice(0, 160)}`);
    }
    const audioResp = await fetchWithTransientRetry(
      params.fetchFn,
      extracted.url,
      { method: 'GET', signal: params.signal },
      { delaysMs: [350, 1000], signal: params.signal, retryOn5xx: true },
    );
    if (!audioResp.ok) {
      throw new Error(`Failed to download TTS audio URL (HTTP ${audioResp.status})`);
    }
    yield* streamTtsResponseToChunks(audioResp, {
      signal: params.signal,
      fallbackSampleRate,
      onDetectedMp3: () => {
        if (!params.isElevenLabs) providerStreamFormatCache.set(params.providerKey, 'mp3');
      },
    });
    return;
  }

  yield* streamTtsResponseToChunks(resp, {
    signal: params.signal,
    fallbackSampleRate,
    onDetectedMp3: () => {
      if (!params.isElevenLabs && chosenFormat !== 'mp3') {
        providerStreamFormatCache.set(params.providerKey, 'mp3');
      }
    },
  });
}

export async function* synthesizeSpeechStreamFromConfig(
  dataDir: string,
  opts: {
    text: string;
    voice?: string;
    speed?: number;
    signal?: AbortSignal;
    fetchImpl?: FetchLike;
    onError?: (err: string) => void;
  },
): AsyncGenerator<VoiceTtsStreamChunk> {
  const cfg = readVoiceConfig(dataDir);
  if (!cfg || cfg.tts?.enabled === false) {
    return;
  }
  const candidates: Array<NonNullable<VoiceFileConfig['tts']>> = [];
  if (cfg.tts && cfg.tts.endpoint?.trim()) {
    candidates.push(cfg.tts);
  }
  if (Array.isArray(cfg.ttsFallbacks)) {
    for (const fb of cfg.ttsFallbacks) {
      if (fb && fb.enabled !== false && fb.endpoint?.trim()) {
        candidates.push(fb);
      }
    }
  }
  if (candidates.length === 0) {
    return;
  }

  let lastError = 'TTS failed';
  for (const ttsEntry of candidates) {
    const candidateCfg: VoiceFileConfig = {
      version: cfg.version,
      enabled: cfg.enabled,
      tts: ttsEntry,
      selection: cfg.selection,
    };
    let yieldedAny = false;
    try {
      for await (const chunk of synthesizeSpeechStreamDirect(candidateCfg, { ...opts, dataDir })) {
        yieldedAny = true;
        yield chunk;
      }
      if (yieldedAny) return;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if (opts.signal?.aborted) {
        throw err;
      }
      if (yieldedAny) {
        opts.onError?.(lastError);
        throw err;
      }
    }
  }
  if (!opts.signal?.aborted) {
    opts.onError?.(lastError);
    if (process.env.VITEST !== 'true') {
      // eslint-disable-next-line no-console
      console.error('[rokbot-voice] Streaming TTS failed:', lastError);
    }
  }
  throw new Error(lastError);
}

export async function synthesizeSpeechFromConfigWithResult(
  dataDir: string,
  opts: {
    text: string;
    voice?: string;
    speed?: number;
    signal?: AbortSignal;
    fetchImpl?: FetchLike;
    onError?: (err: string) => void;
  },
): Promise<
  | { ok: true; buffer: Buffer; contentType: string; voice: string; model: string; isFallback: false }
  | { ok: false; configured: boolean; error: string }
> {
  const cfg = readVoiceConfig(dataDir);
  if (!cfg || cfg.tts?.enabled === false) {
    return { ok: false, configured: false, error: 'TTS is not configured or disabled' };
  }
  const candidates: Array<NonNullable<VoiceFileConfig['tts']>> = [];
  if (cfg.tts && cfg.tts.endpoint?.trim()) {
    candidates.push(cfg.tts);
  }
  if (Array.isArray(cfg.ttsFallbacks)) {
    for (const fb of cfg.ttsFallbacks) {
      if (fb && fb.enabled !== false && fb.endpoint?.trim()) {
        candidates.push(fb);
      }
    }
  }
  if (candidates.length === 0) {
    return { ok: false, configured: false, error: 'TTS endpoint is not configured' };
  }
  let lastError = 'TTS failed';
  let lastProviderLabel = '';
  for (const ttsEntry of candidates) {
    lastProviderLabel = ttsEntry.provider || ttsEntry.endpoint || '';
    const candidateCfg: VoiceFileConfig = {
      version: cfg.version,
      enabled: cfg.enabled,
      tts: ttsEntry,
      selection: cfg.selection,
    };
    const result = await synthesizeSpeechDirect(candidateCfg, { ...opts, dataDir });
    if (result.ok) {
      return {
        ok: true,
        buffer: result.buffer,
        contentType: result.contentType,
        voice: result.voice,
        model: result.model,
        isFallback: false,
      };
    }
    lastError = result.error;
    if (opts.signal?.aborted) break;
  }
  if (!opts.signal?.aborted) {
    opts.onError?.(lastError);
    if (process.env.VITEST !== 'true') {
      // eslint-disable-next-line no-console
      console.error('[rokbot-voice] TTS failed:', lastProviderLabel ? `(${lastProviderLabel}) ${lastError}` : lastError);
    }
  }
  return { ok: false, configured: true, error: lastError };
}
