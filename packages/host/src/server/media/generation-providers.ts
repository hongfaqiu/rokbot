import { getMediaProviderDescriptor, MEDIA_PROVIDER_REGISTRY } from './descriptors.js';
import { resolveMediaProviderId } from './endpoints.js';

export function getSupportedImageAdapters(): Set<string> {
  const set = new Set<string>();
  for (const desc of MEDIA_PROVIDER_REGISTRY) {
    if (desc.imageGen?.adapter) set.add(desc.imageGen.adapter);
  }
  return set;
}

export function resolveImageProviderEntry(conn: Record<string, unknown>): {
  providerId: string;
  providerKind: string;
  adapter: string;
  baseUrl: string;
  defaultModel: string;
  extraHeaders?: Record<string, string>;
} {
  const rawEndpoint = typeof conn.endpoint === 'string' ? conn.endpoint.trim() : '';
  const rawBase = typeof conn.baseUrl === 'string' ? conn.baseUrl.trim() : '';
  const explicitProv = typeof conn.provider === 'string' ? conn.provider.trim().toLowerCase() : '';
  const rawProvId = typeof conn.providerId === 'string' ? conn.providerId.trim() : '';
  const rawOAuthId = typeof conn.oauthAccountId === 'string' ? conn.oauthAccountId.trim() : '';
  const rawApiKey = typeof conn.apiKey === 'string' ? conn.apiKey.trim() : '';
  if (
    (explicitProv === 'demo' || !explicitProv) &&
    !rawBase &&
    !rawEndpoint &&
    !rawProvId &&
    !rawOAuthId &&
    !rawApiKey
  ) {
    return {
      providerId: 'demo',
      providerKind: 'demo',
      adapter: 'openai-images',
      baseUrl: '',
      defaultModel: 'gpt-image-1',
    };
  }
  const providerKind = resolveMediaProviderId(
    explicitProv && explicitProv !== 'demo' ? explicitProv : '',
    rawBase || rawEndpoint,
    undefined,
    rawProvId || undefined,
  );
  const desc = getMediaProviderDescriptor(providerKind) ?? getMediaProviderDescriptor('openai')!;
  const imgSpec = desc.imageGen ?? { adapter: 'openai-images', defaultProviderId: 'admin-image-default' };
  const stripRe = imgSpec.stripBaseSuffixPattern
    ? new RegExp(imgSpec.stripBaseSuffixPattern, 'i')
    : /\/(images\/generations|responses)\/?$/i;
  const cleanedRaw = (rawBase || rawEndpoint.replace(/\/(images\/generations|responses)\/?$/i, ''))
    .replace(stripRe, '')
    .replace(/\/+$/, '');
  const baseUrl =
    cleanedRaw ||
    (desc.id === 'openai-codex'
      ? 'https://chatgpt.com/backend-api/codex'
      : desc.placeholderBaseUrl?.imageGen || '');
  return {
    providerId:
      (typeof conn.providerId === 'string' && conn.providerId.trim()) ||
      imgSpec.defaultProviderId ||
      'admin-image-default',
    providerKind: desc.id,
    adapter: imgSpec.adapter,
    baseUrl,
    defaultModel: desc.defaultModels?.imageGen || 'gpt-image-1',
    ...(imgSpec.extraHeaders ? { extraHeaders: imgSpec.extraHeaders } : {}),
  };
}

export function resolveVideoProviderEntry(conn: Record<string, unknown>): {
  providerId: string;
  providerKind: string;
  adapter: string;
  baseUrl: string;
  defaultModel: string;
  extraHeaders?: Record<string, string>;
} {
  const rawEndpoint = typeof conn.endpoint === 'string' ? conn.endpoint.trim() : '';
  const rawBase = typeof conn.baseUrl === 'string' ? conn.baseUrl.trim() : '';
  const explicitProv = typeof conn.provider === 'string' ? conn.provider.trim().toLowerCase() : '';
  const providerKind = resolveMediaProviderId(
    explicitProv,
    rawBase || rawEndpoint,
    undefined,
    typeof conn.providerId === 'string' ? conn.providerId : undefined,
  );
  const desc = getMediaProviderDescriptor(providerKind) ?? getMediaProviderDescriptor('openai')!;
  const vidSpec = desc.videoGen ?? { adapter: 'openai-videos', defaultProviderId: 'admin-video-default' };
  const cleanedRaw = (rawBase || rawEndpoint).replace(/\/videos\/?$/i, '').replace(/\/+$/, '');
  const baseUrl = cleanedRaw || desc.placeholderBaseUrl?.videoGen || '';
  return {
    providerId:
      (typeof conn.providerId === 'string' && conn.providerId.trim()) ||
      vidSpec.defaultProviderId ||
      'admin-video-default',
    providerKind: desc.id,
    adapter: vidSpec.adapter,
    baseUrl,
    defaultModel: desc.defaultModels?.videoGen || 'bytedance/seedance-2.6-flash',
    ...(vidSpec.extraHeaders ? { extraHeaders: vidSpec.extraHeaders } : {}),
  };
}
