import type { ConnectorToolDef, InstalledConnector } from '@rokbot/protocol';
import { HttpError } from '../../util/http.js';
import { decryptVaultSecret, encryptVaultSecret, type EncryptedSecretBlob } from '../../util/vault-crypto.js';

export interface ExtendedInstalledConnector extends InstalledConnector {
  config: Record<string, unknown>;
  tools: ConnectorToolDef[];
  hasAuthCredentials: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export function safeJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function sealSecretObject(dataDir: string, obj: Record<string, unknown>): string {
  if (Object.keys(obj).length === 0) return '{}';
  const blob = encryptVaultSecret(dataDir, JSON.stringify(obj));
  return JSON.stringify({ __sealedVault: blob });
}

export function unsealSecretObject(dataDir: string, raw: unknown): Record<string, unknown> {
  const parsed = safeJson<Record<string, unknown>>(raw, {});
  const sealed = parsed.__sealedVault as EncryptedSecretBlob | undefined;
  if (sealed && typeof sealed.cipherText === 'string' && typeof sealed.iv === 'string' && typeof sealed.authTag === 'string') {
    try {
      return safeJson<Record<string, unknown>>(decryptVaultSecret(dataDir, sealed), {});
    } catch {
      return {};
    }
  }
  return parsed;
}

export function isHttpMcp(kind: string): boolean {
  return kind === 'mcp-http' || kind === 'mcp-sse' || kind === 'mcp' || kind === 'custom';
}

// Custom headers can contain API keys. Accept legacy config.headers, but only
// persist them alongside the encrypted token, never in listed/exported config.
export function prepareHttpMcpAuth(
  config: Record<string, unknown>,
  input: { headers?: Record<string, string>; config?: Record<string, unknown>; auth?: Record<string, unknown> },
  current: Record<string, unknown> = {},
): Record<string, unknown> {
  const auth = { ...current, ...input.auth };
  const replacement = input.headers ?? input.config?.headers ?? input.auth?.headers;
  const values = replacement ?? config.headers ?? auth.headers;
  delete config.headers;
  if (values !== undefined) {
    if (!values || typeof values !== 'object' || Array.isArray(values) ||
        Object.values(values).some((v) => typeof v !== 'string')) {
      throw new HttpError(400, 'MCP headers must be a JSON object with string values');
    }
    auth.headers = values;
  }
  // All token aliases target Authorization. A replacement must outrank any
  // previously stored alias, while a metadata-only patch preserves credentials.
  const tokenKeys = ['bearerToken', 'accessToken', 'token', 'apiKey'];
  const newToken = tokenKeys.some((key) => Boolean(input.auth?.[key]));
  const isAuthorization = (key: string) => key.toLowerCase() === 'authorization';
  if (newToken || (replacement && Object.keys(replacement).some(isAuthorization))) {
    for (const key of tokenKeys) if (input.auth?.[key] === undefined) delete auth[key];
    if (newToken && values) {
      auth.headers = Object.fromEntries(Object.entries(values).filter(([key]) => !isAuthorization(key)));
    }
  }
  return auth;
}
