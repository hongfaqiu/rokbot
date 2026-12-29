import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { pluginInstallDir } from '../hot-plug.js';
import type { HostDatabase } from '../../storage/db.js';
import type { InstalledPluginRecord } from '../types.js';

/**
 * Optional server-side module for a plugin.
 *
 * A plugin may ship `<pluginDir>/<manifest.entry>` (e.g. `server/index.mjs`).
 * The module must default-export a factory `(ctx) => PluginServerModule`
 * (or export `PluginServerModule` fields directly). It is loaded lazily from
 * disk with a dynamic `import()` and cached by file mtime — no Host rebuild
 * is required, only a plugin reload/restart.
 *
 * Contract:
 *   export default function createPlugin(ctx) {
 *     return {
 *       tools: { plugin_foo_bar: async (args, call) => ({ output: {...} }) },
 *       actions: { 'open-panel': async (input) => ({ widget: {...} }) },
 *     };
 *   }
 */

export interface PluginServerModuleContext {
  pluginId: string;
  config: Record<string, unknown>;
  /** Absolute path of this plugin's install dir (`<dataDir>/plugins/<id>`). */
  dataDir: string;
  log: (message: string) => void;
}

export interface PluginServerCallContext {
  pluginId: string;
  agentId: string;
  userId: string;
  config: Record<string, unknown>;
  /** Raw better-sqlite3 handle of the Host database (scoped to the plugin's own tables). */
  sqlite: HostDatabase['db'];
}

export interface PluginServerActionInput {
  actionId: string;
  slotId?: string;
  agentId: string;
  userId: string;
  payload: Record<string, unknown>;
  config: Record<string, unknown>;
  sqlite: HostDatabase['db'];
}

export type PluginServerToolHandler = (
  args: Record<string, unknown>,
  ctx: PluginServerCallContext,
) => Promise<unknown> | unknown;

export interface PluginServerModule {
  tools?: Record<string, PluginServerToolHandler>;
  call?: (
    toolName: string,
    args: Record<string, unknown>,
    ctx: PluginServerCallContext,
  ) => Promise<unknown> | unknown;
  actions?: Record<string, (input: PluginServerActionInput) => Promise<unknown> | unknown>;
}

interface CachedModule {
  mtimeMs: number;
  mod: PluginServerModule;
}

const moduleCache = new Map<string, CachedModule>();

/** Test helper: drop cached server modules (so a rewritten file is re-imported). */
export function clearPluginServerModuleCache(): void {
  moduleCache.clear();
}

function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Resolve `manifest.entry` to an absolute file inside the plugin's install dir.
 * Returns null for missing/invalid entries or paths escaping the plugin folder.
 */
export async function resolvePluginEntryFile(dataDir: string, pluginId: string, entry: string): Promise<string | null> {
  const trimmed = String(entry ?? '').trim();
  if (!trimmed || path.isAbsolute(trimmed) || trimmed.includes('\0')) return null;
  if (trimmed.startsWith('/') || trimmed.startsWith('\\') || trimmed.split(/[\\/]+/).includes('..')) return null;
  let dir: string;
  try {
    dir = pluginInstallDir(dataDir, pluginId);
  } catch {
    return null;
  }
  try {
    const realDir = await fs.realpath(dir);
    const candidate = path.resolve(realDir, trimmed);
    if (!isInside(realDir, candidate)) return null;
    const realFile = await fs.realpath(candidate);
    if (!isInside(realDir, realFile)) return null;
    const stat = await fs.stat(realFile);
    if (!stat.isFile()) return null;
    return realFile;
  } catch {
    return null;
  }
}

/**
 * Load (and cache by mtime) the plugin's server module.
 * Returns null when the plugin has no `entry`, the file is missing, or import fails.
 */
export async function loadPluginServerModule(
  plugin: InstalledPluginRecord,
  opts: { dataDir: string; config?: Record<string, unknown> },
): Promise<PluginServerModule | null> {
  const entry = plugin.manifest?.entry;
  if (!entry) return null;
  const file = await resolvePluginEntryFile(opts.dataDir, plugin.id, entry);
  if (!file) return null;

  let mtimeMs: number;
  try {
    mtimeMs = (await fs.stat(file)).mtimeMs;
  } catch {
    return null;
  }

  const cacheKey = `${plugin.id}:${file}`;
  const cached = moduleCache.get(cacheKey);
  if (cached && cached.mtimeMs === mtimeMs) return cached.mod;

  try {
    // Cache-busting query: Node treats `file.mjs?v=<mtime>` as a fresh module URL.
    const url = `${pathToFileURL(file).href}?v=${mtimeMs}`;
    const imported = (await import(/* @vite-ignore */ url)) as { default?: unknown };
    const dir = pluginInstallDir(opts.dataDir, plugin.id);
    const factoryCtx: PluginServerModuleContext = {
      pluginId: plugin.id,
      config: opts.config ?? plugin.config ?? {},
      dataDir: dir,
      log: (message: string) => console.log(`[plugin:${plugin.id}] ${message}`),
    };
    let mod: PluginServerModule;
    if (typeof imported.default === 'function') {
      mod = (await (imported.default as (ctx: PluginServerModuleContext) => PluginServerModule | Promise<PluginServerModule>)(factoryCtx)) ?? {};
    } else if (imported.default && typeof imported.default === 'object') {
      mod = imported.default as PluginServerModule;
    } else {
      mod = imported as unknown as PluginServerModule;
    }
    moduleCache.set(cacheKey, { mtimeMs, mod });
    return mod;
  } catch (err) {
    console.error(`[plugin:${plugin.id}] failed to load server module "${entry}":`, err);
    return null;
  }
}

/** Normalize whatever a plugin handler returned into a ToolExecutionResult. */
export function normalizePluginToolResult(raw: unknown): { output: Record<string, unknown>; isError: boolean } {
  if (raw && typeof raw === 'object' && 'output' in (raw as Record<string, unknown>)) {
    const r = raw as { output?: unknown; isError?: unknown };
    const output =
      r.output && typeof r.output === 'object' ? (r.output as Record<string, unknown>) : { value: r.output };
    return { output, isError: Boolean(r.isError) };
  }
  if (raw && typeof raw === 'object') return { output: raw as Record<string, unknown>, isError: false };
  return { output: { value: raw }, isError: false };
}
