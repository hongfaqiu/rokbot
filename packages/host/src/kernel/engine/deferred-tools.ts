import type { ToolSpec } from '../providers/types.js';

/**
 * Deferred tool registry & keyword-based ToolSearch for keeping default tool schemas compact
 * while preserving full per-agent permission checks and KV-cache append-only stability.
 */
export const CORE_ALWAYS_ON_TOOLS: ReadonlySet<string> = new Set([
  // Core communication & UI
  'SendToUser',
  'ReactToMessage',
  'emit_widget',
  'emit_user_form',
  'send_file',
  'box_send_file',
  'SendVoiceNote',
  'GenerateImage',
  'render_card',
  'render_pdf',
  // Memory & tasks
  'RecallMemory',
  'UpdateMemory',
  'ListTrackedTasks',
  'CreateTrackedTasks',
  'UpdateTrackedTasks',
  // Web & search
  'WebSearch',
  'WebFetch',
  // Box / local execution & surgical editing
  'box_exec',
  'await_shell',
  'box_read_file',
  'box_write_file',
  'box_edit_file',
  'box_list_files',
  'box_mkdir',
  'box_glob',
  'box_grep',
  'box_screenshot',
  'box_gui_action',
  'box_request_takeover',
  'box_browser_navigate',
  'box_browser_snapshot',
  // Computer use (native)
  'computer_observe',
  'computer_act',
  'computer_zoom',
  'computer_window',
  'computer_driver',
  'computer_displays',
  'computer_permissions',
  // Oasis zero-screenshot browser
  'oasis_browse',
  'oasis_act',
  'oasis_print_pdf',
  'oasis_render_png',
  // Subagents & multi-agent coordination
  'Task',
  'spawn_subagent',
  'message_subagent',
  'await_subagent',
  'steer_subagent',
  'stop_subagent',
  'list_subagents',
  'TeamTasks',
  // Long-horizon autonomy & harness meta-tools
  'ToolSearch',
  'ReadSpilledOutput',
  'ManageGoal',
  'RunRalphLoop',
  'ManagePlan',
  'ListBackgroundJobs',
  'ReadBackgroundJob',
  'StopBackgroundJob',
  'load_skill',
  'ListAttachments',
  'ListNotes',
  'ReadNote',
  'WriteNote',
  'SearchNotes',
  // Demo compatibility
  'demo_calculator',
  'generate_demo_image',
]);

export interface DeferredToolCatalogEntry {
  name: string;
  summary: string;
}

export interface PartitionedToolsResult {
  activeTools: ToolSpec[];
  deferredTools: ToolSpec[];
  deferredCatalog: DeferredToolCatalogEntry[];
  deferredActive: boolean;
}

function summarizeDescription(raw: string): string {
  const cleaned = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  const firstSentence = cleaned.split(/(?<=[.!?。！？])\s+/)[0] ?? cleaned;
  return firstSentence.length > 96 ? `${firstSentence.slice(0, 95)}…` : firstSentence;
}

export function partitionDeferredTools(
  allTools: ToolSpec[],
  activatedNames: ReadonlySet<string>,
  opts: { enabled?: boolean; threshold?: number } = {},
): PartitionedToolsResult {
  const threshold = opts.threshold ?? 45;
  const envEnabled = process.env.ROKBOT_DEFERRED_TOOLS !== '0';
  const enabled = opts.enabled ?? envEnabled;
  if (!enabled || allTools.length <= threshold) {
    return {
      activeTools: [...allTools].sort((a, b) => a.name.localeCompare(b.name)),
      deferredTools: [],
      deferredCatalog: [],
      deferredActive: false,
    };
  }

  const activeTools: ToolSpec[] = [];
  const deferredTools: ToolSpec[] = [];
  for (const tool of allTools) {
    if (CORE_ALWAYS_ON_TOOLS.has(tool.name) || activatedNames.has(tool.name)) {
      activeTools.push(tool);
    } else {
      deferredTools.push(tool);
    }
  }
  activeTools.sort((a, b) => a.name.localeCompare(b.name));
  deferredTools.sort((a, b) => a.name.localeCompare(b.name));
  const deferredCatalog = deferredTools.map((t) => ({
    name: t.name,
    summary: summarizeDescription(t.description),
  }));
  return {
    activeTools,
    deferredTools,
    deferredCatalog,
    deferredActive: deferredTools.length > 0,
  };
}

export function formatDeferredToolCatalog(catalog: readonly DeferredToolCatalogEntry[]): string {
  if (catalog.length === 0) return '';
  const lines = [
    '## Additional tools (load on demand via `ToolSearch`)',
    'To keep context compact, the following permitted tools have deferred schemas. Call `ToolSearch({ query: "..." })` or `ToolSearch({ names: ["ToolName"] })` to inspect and activate their full parameter schemas before calling them:',
  ];
  for (const entry of catalog) {
    lines.push(entry.summary ? `- \`${entry.name}\`: ${entry.summary}` : `- \`${entry.name}\``);
  }
  return lines.join('\n');
}

export function searchDeferredTools(
  allTools: readonly ToolSpec[],
  params: { query?: string; names?: string[]; limit?: number },
): ToolSpec[] {
  const limit = Math.max(1, Math.min(25, Math.floor(params.limit ?? 10)));
  const byName = new Map(allTools.map((t) => [t.name, t]));
  const picked: ToolSpec[] = [];
  const seen = new Set<string>();

  if (Array.isArray(params.names) && params.names.length > 0) {
    const lowerMap = new Map(allTools.map((t) => [t.name.toLowerCase(), t]));
    for (const rawName of params.names) {
      const name = String(rawName ?? '').trim();
      if (!name) continue;
      const found = byName.get(name) ?? lowerMap.get(name.toLowerCase());
      if (found && !seen.has(found.name)) {
        seen.add(found.name);
        picked.push(found);
      }
    }
    if (picked.length >= limit || !params.query?.trim()) {
      return picked.slice(0, limit);
    }
  }

  const query = String(params.query ?? '').trim().toLowerCase();
  if (!query) {
    return picked.length > 0
      ? picked.slice(0, limit)
      : [...allTools].sort((a, b) => a.name.localeCompare(b.name)).slice(0, limit);
  }

  const tokens = query.split(/[\s,._:/-]+/).filter((t) => t.length > 0);
  const scored: Array<{ tool: ToolSpec; score: number }> = [];
  for (const tool of allTools) {
    if (seen.has(tool.name)) continue;
    const nameLower = tool.name.toLowerCase();
    const descLower = (tool.description ?? '').toLowerCase();
    const props = (tool.parameters as { properties?: Record<string, unknown> } | undefined)?.properties;
    const propKeys = props && typeof props === 'object' ? Object.keys(props).join(' ').toLowerCase() : '';

    let score = 0;
    if (nameLower === query) score += 100;
    else if (nameLower.includes(query)) score += 40;
    if (descLower.includes(query)) score += 20;
    for (const tok of tokens) {
      if (nameLower.includes(tok)) score += 12;
      if (descLower.includes(tok)) score += 5;
      if (propKeys.includes(tok)) score += 3;
    }
    if (score > 0) scored.push({ tool, score });
  }
  scored.sort((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name));
  for (const item of scored) {
    if (picked.length >= limit) break;
    picked.push(item.tool);
  }
  return picked;
}
