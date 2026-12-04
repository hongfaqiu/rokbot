import { check, HttpError, RateLimit } from './security.mjs';
import { MAX_VOICE_CONCURRENT, MAX_VOICE_TEXT, VOICE_OUTPUT } from './voice-config.mjs';
import { parseSampleRateHeader, PcmResampler, pcmToInt16LE, pcmWav, WavStreamDecoder } from './voice-audio.mjs';

export const MAX_SYNTHESIS_BYTES = VOICE_OUTPUT.sampleRate * 2 * 300;
const MAX_UPSTREAM_BYTES = MAX_SYNTHESIS_BYTES * 4;
const maxChunkBytes = 24_000;
const ALLOWED_TYPES = new Set([
  'audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave',
  'audio/pcm', 'audio/x-pcm', 'audio/raw', 'application/octet-stream',
]);

function synthesisRequest(text, config, { format = 'wav', nativeSampleRate = false } = {}) {
  const headers = {
    'content-type': 'application/json',
    accept: 'audio/wav, audio/x-wav, audio/wave, audio/pcm, application/octet-stream',
    ...(config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {}),
  };
  if (config.provider === 'fish') {
    return {
      headers: { ...headers, ...(config.model ? { model: config.model } : {}) },
      body: JSON.stringify({
        text,
        format,
        ...(nativeSampleRate ? {} : { sample_rate: VOICE_OUTPUT.sampleRate }),
        latency: config.latency,
        prosody: { speed: config.speed },
        ...(config.referenceId ? { reference_id: config.referenceId } : {}),
      }),
    };
  }
  check(config.provider === 'openai', 503, 'Unknown voice provider');
  check(text.length <= 4096, 413, 'Voice text exceeds the provider limit');
  return {
    headers,
    body: JSON.stringify({ input: text, model: config.model, voice: config.voice, response_format: format, speed: config.speed }),
  };
}

function upstreamError(status) {
  if (status === 402) return new HttpError(502, 'Voice service API credit is insufficient');
  if ([401, 403].includes(status)) return new HttpError(502, 'Voice service rejected the API key');
  if (status === 429) return new HttpError(429, 'Voice service is busy; try again');
  return new HttpError(502, `Voice service returned HTTP ${status}`);
}

async function fetchSynthesisResponse(text, config, { nativeSampleRate, signal }) {
  let response = await fetch(config.endpoint, {
    ...synthesisRequest(text, config, { format: 'wav', nativeSampleRate }),
    method: 'POST', redirect: 'error', signal,
  });
  if (!response.ok && [400, 415, 422].includes(response.status) && !signal.aborted) {
    await response.body?.cancel().catch(() => {});
    response = await fetch(config.endpoint, {
      ...synthesisRequest(text, config, { format: 'pcm', nativeSampleRate }),
      method: 'POST', redirect: 'error', signal,
    });
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw upstreamError(response.status);
  }
  const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  check(!type || ALLOWED_TYPES.has(type), 502, 'Voice service did not return playable audio');
  check(response.body, 502, 'Voice service returned no audio');
  return { response, fallbackSampleRate: parseSampleRateHeader(response.headers) ?? VOICE_OUTPUT.sampleRate };
}

function* yieldAlignedChunks(buffer, signal) {
  for (let offset = 0; offset < buffer.length; offset += maxChunkBytes) {
    signal.throwIfAborted();
    yield buffer.subarray(offset, Math.min(buffer.length, offset + maxChunkBytes));
  }
}

/** Yields 24 kHz mono 16-bit PCM as it arrives, resampling higher-rate WAV/PCM streams on the fly. */
async function* audioChunks(body, { signal, fallbackSampleRate }) {
  const reader = body.getReader();
  const decoder = new WavStreamDecoder({ fallbackSampleRate });
  let resampler = null;
  let upstreamBytes = 0;
  let outputBytes = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) break;
      upstreamBytes += value.byteLength;
      check(upstreamBytes <= MAX_UPSTREAM_BYTES, 502, 'Voice service audio exceeds five minutes');
      const pcmChunk = decoder.push(value);
      if (decoder.format && !resampler) resampler = new PcmResampler(decoder.format, VOICE_OUTPUT.sampleRate);
      if (resampler && pcmChunk.length) {
        const out = resampler.push(pcmChunk);
        if (out.length) {
          outputBytes += out.length;
          check(outputBytes <= MAX_SYNTHESIS_BYTES, 502, 'Voice service audio exceeds five minutes');
          yield* yieldAlignedChunks(out, signal);
        }
      }
    }
    const tailIn = decoder.finish();
    if (!resampler && decoder.format) resampler = new PcmResampler(decoder.format, VOICE_OUTPUT.sampleRate);
    if (resampler && tailIn.length) {
      const out = resampler.push(tailIn);
      if (out.length) {
        outputBytes += out.length;
        check(outputBytes <= MAX_SYNTHESIS_BYTES, 502, 'Voice service audio exceeds five minutes');
        yield* yieldAlignedChunks(out, signal);
      }
    }
    if (resampler) {
      check(resampler.remainder.length === 0, 502, 'Voice service returned incomplete PCM audio');
      const flushed = resampler.flush();
      if (flushed.length) {
        outputBytes += flushed.length;
        check(outputBytes <= MAX_SYNTHESIS_BYTES, 502, 'Voice service audio exceeds five minutes');
        yield* yieldAlignedChunks(flushed, signal);
      }
    }
    check(outputBytes > 0 && outputBytes % 2 === 0, 502, 'Voice service returned incomplete PCM audio');
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function readWavAudio(body, { signal, fallbackSampleRate }) {
  const reader = body.getReader();
  const decoder = new WavStreamDecoder({ fallbackSampleRate });
  const chunks = [];
  let upstreamBytes = 0;
  let pcmBytes = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) break;
      upstreamBytes += value.byteLength;
      check(upstreamBytes <= MAX_UPSTREAM_BYTES, 502, 'Voice service audio exceeds five minutes');
      const decoded = decoder.push(value);
      if (decoded.length) {
        pcmBytes += decoded.length;
        chunks.push(decoded);
      }
    }
    const tail = decoder.finish();
    if (tail.length) {
      pcmBytes += tail.length;
      chunks.push(tail);
    }
    check(decoder.format && pcmBytes > 0, 502, 'Voice service returned no audio');
    const rawPcm = Buffer.concat(chunks);
    const frameBytes = decoder.format.channels * (decoder.format.bitsPerSample / 8);
    check(rawPcm.length % frameBytes === 0, 502, 'Voice service returned incomplete PCM audio');
    const pcm16 = pcmToInt16LE(rawPcm, decoder.format);
    const wav = pcmWav(pcm16, { sampleRate: decoder.format.sampleRate, channels: decoder.format.channels });
    return { wav, sampleRate: decoder.format.sampleRate, channels: decoder.format.channels };
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** HTTP streaming adapter shared by Fish Audio and OpenAI-compatible speech services. */
export class VoiceSynthesis {
  constructor(config) {
    this.config = config;
    this.active = new Set();
    this.limiter = new RateLimit();
    this.closed = false;
  }
  resolve(agent, preference, override) {
    return override
      ? this.config.resolvePreviewConfig(override)
      : this.config.resolveSynthesisConfig(agent, preference);
  }
  async *stream(text, { signal, agent, preference = null, override } = {}) {
    check(!this.closed, 503, 'Voice service is shutting down');
    check(typeof text === 'string' && text.trim().length > 0, 400, 'Voice text is required');
    check(text.length <= MAX_VOICE_TEXT, 413, 'Voice text is too long');
    // Every turn validates the latest Host configuration. When an agent is
    // supplied, the configured deterministic selection applies its voice; a caller's
    // per-call preference (voice-config.mjs callVoicePreference) overrides both.
    const config = this.resolve(agent, preference, override);
    check(this.active.size < MAX_VOICE_CONCURRENT, 429, 'Voice synthesis is busy; try again');
    const abort = new AbortController();
    const timeout = AbortSignal.timeout(config.timeoutMs);
    const combined = AbortSignal.any([abort.signal, timeout, ...(signal ? [signal] : [])]);
    let response;
    this.active.add(abort);
    try {
      combined.throwIfAborted();
      this.limiter.check('synthesis', 120);
      const fetched = await fetchSynthesisResponse(text.trim(), config, { nativeSampleRate: false, signal: combined });
      response = fetched.response;
      yield* audioChunks(response.body, { signal: combined, fallbackSampleRate: fetched.fallbackSampleRate });
    } catch (error) {
      if (timeout.aborted) throw new HttpError(504, 'Voice synthesis timed out');
      if (combined.aborted) throw new HttpError(499, 'Voice synthesis cancelled');
      if (error instanceof HttpError) throw error;
      // Upstream bodies and transport errors can contain text, endpoints or credentials.
      throw new HttpError(502, 'Could not reach the voice service');
    } finally {
      abort.abort();
      await response?.body?.cancel().catch(() => {});
      this.active.delete(abort);
    }
  }
  async synthesizeWav(text, { signal, agent, preference = null, override } = {}) {
    check(!this.closed, 503, 'Voice service is shutting down');
    check(typeof text === 'string' && text.trim().length > 0, 400, 'Voice text is required');
    check(text.length <= MAX_VOICE_TEXT, 413, 'Voice text is too long');
    const config = this.resolve(agent, preference, override);
    check(this.active.size < MAX_VOICE_CONCURRENT, 429, 'Voice synthesis is busy; try again');
    const abort = new AbortController();
    const timeout = AbortSignal.timeout(config.timeoutMs);
    const combined = AbortSignal.any([abort.signal, timeout, ...(signal ? [signal] : [])]);
    let response;
    this.active.add(abort);
    try {
      combined.throwIfAborted();
      this.limiter.check('synthesis', 120);
      const fetched = await fetchSynthesisResponse(text.trim(), config, { nativeSampleRate: true, signal: combined });
      response = fetched.response;
      return await readWavAudio(response.body, { signal: combined, fallbackSampleRate: fetched.fallbackSampleRate });
    } catch (error) {
      if (timeout.aborted) throw new HttpError(504, 'Voice synthesis timed out');
      if (combined.aborted) throw new HttpError(499, 'Voice synthesis cancelled');
      if (error instanceof HttpError) throw error;
      throw new HttpError(502, 'Could not reach the voice service');
    } finally {
      abort.abort();
      await response?.body?.cancel().catch(() => {});
      this.active.delete(abort);
    }
  }
  async close() {
    this.closed = true;
    for (const abort of this.active) abort.abort();
  }
}
