/**
 * Agent Notes — example RokBot plugin with a server-side module.
 *
 * Loaded by the Host via `manifest.entry` (dynamic import). No Host code knows
 * about notes: everything (storage + tool handlers + UI action) lives here.
 *
 * Storage: `<dataDir>/plugins/agent-notes/data/notes-<agentId>.json`
 * (one file per bot — notes are private to the bot that created them).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const MAX_TITLE = 200;
const MAX_BODY = 20_000;
const MAX_TAGS = 12;

function dataDirOf(ctx) {
  return path.join(ctx.dataDir, 'data');
}

function notesFile(ctx, agentId) {
  const safe = String(agentId || 'main').replace(/[^a-zA-Z0-9._-]/g, '_');
  return path.join(dataDirOf(ctx), `notes-${safe}.json`);
}

async function readNotes(ctx, agentId) {
  try {
    const raw = await fs.readFile(notesFile(ctx, agentId), 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeNotes(ctx, agentId, notes) {
  const file = notesFile(ctx, agentId);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(notes, null, 2), 'utf8');
}

function parseTags(raw) {
  const list = [];
  const push = (v) => {
    if (typeof v !== 'string') return;
    const t = v.trim().replace(/^#+/, '').slice(0, 40);
    if (t && !list.includes(t)) list.push(t);
  };
  if (Array.isArray(raw)) raw.forEach(push);
  else if (typeof raw === 'string') raw.split(/[,\s]+/).forEach(push);
  return list.slice(0, MAX_TAGS);
}

function toNote(row, withBody = true) {
  return {
    id: row.id,
    title: row.title,
    ...(withBody ? { body: row.body } : { preview: row.body.length > 140 ? `${row.body.slice(0, 140)}…` : row.body }),
    tags: row.tags ?? [],
    pinned: Boolean(row.pinned),
    createdAtMs: row.createdAtMs,
    updatedAtMs: row.updatedAtMs,
  };
}

const ok = (output) => ({ output: { ok: true, ...output }, isError: false });
const fail = (error) => ({ output: { ok: false, error }, isError: true });

async function handleTool(ctx, call, toolName, args) {
  const a = args ?? {};
  const notes = await readNotes(ctx, call.agentId);

  if (toolName === 'plugin_notes_add') {
    const body = typeof a.body === 'string' ? a.body.trim() : '';
    if (!body) return fail('body is required');
    if (body.length > MAX_BODY) return fail(`body is too long (max ${MAX_BODY} chars)`);
    let title = typeof a.title === 'string' ? a.title.trim().slice(0, MAX_TITLE) : '';
    if (!title) title = body.split('\n')[0].trim().slice(0, 80);
    const now = Date.now();
    const note = {
      id: crypto.randomUUID(),
      title,
      body,
      tags: parseTags(a.tags),
      pinned: a.pinned === true,
      createdAtMs: now,
      updatedAtMs: now,
    };
    notes.push(note);
    await writeNotes(ctx, call.agentId, notes);
    return ok({ note: toNote(note), total: notes.length });
  }

  if (toolName === 'plugin_notes_list') {
    const limit = Math.max(1, Math.min(100, Number.isFinite(a.limit) ? Math.floor(a.limit) : 20));
    const tag = typeof a.tag === 'string' ? a.tag.trim().replace(/^#+/, '') : '';
    const sorted = [...notes].sort((x, y) => Number(y.pinned) - Number(x.pinned) || y.updatedAtMs - x.updatedAtMs);
    const filtered = tag ? sorted.filter((n) => (n.tags ?? []).includes(tag)) : sorted;
    const page = filtered.slice(0, limit);
    return ok({ notes: page.map((n) => toNote(n, false)), count: page.length, total: notes.length });
  }

  if (toolName === 'plugin_notes_search') {
    const query = typeof a.query === 'string' ? a.query.trim() : '';
    if (!query) return fail('query is required');
    const q = query.toLowerCase();
    const limit = Math.max(1, Math.min(100, Number.isFinite(a.limit) ? Math.floor(a.limit) : 20));
    const hits = notes
      .filter((n) => n.title.toLowerCase().includes(q) || n.body.toLowerCase().includes(q))
      .sort((x, y) => Number(y.title.toLowerCase().includes(q)) - Number(x.title.toLowerCase().includes(q)) || y.updatedAtMs - x.updatedAtMs)
      .slice(0, limit);
    return ok({ query, notes: hits.map((n) => toNote(n, false)), count: hits.length });
  }

  if (toolName === 'plugin_notes_get') {
    const row = notes.find((n) => n.id === a.id);
    if (!row) return fail('note not found');
    return ok({ note: toNote(row, true) });
  }

  if (toolName === 'plugin_notes_update') {
    const row = notes.find((n) => n.id === a.id);
    if (!row) return fail('note not found');
    if (a.title !== undefined) {
      const t = typeof a.title === 'string' ? a.title.trim().slice(0, MAX_TITLE) : '';
      if (t) row.title = t;
    }
    if (a.body !== undefined) {
      if (typeof a.body !== 'string' || !a.body.trim()) return fail('body must be a non-empty string');
      if (a.body.length > MAX_BODY) return fail(`body is too long (max ${MAX_BODY} chars)`);
      row.body = a.body.trim();
    }
    if (a.tags !== undefined) row.tags = parseTags(a.tags);
    if (a.pinned !== undefined) row.pinned = a.pinned === true;
    row.updatedAtMs = Date.now();
    await writeNotes(ctx, call.agentId, notes);
    return ok({ note: toNote(row, true) });
  }

  if (toolName === 'plugin_notes_delete') {
    const idx = notes.findIndex((n) => n.id === a.id);
    if (idx === -1) return fail('note not found');
    notes.splice(idx, 1);
    await writeNotes(ctx, call.agentId, notes);
    return ok({ deleted: a.id, total: notes.length });
  }

  return fail(`unknown agent-notes tool: ${toolName}`);
}

export default function createPlugin(ctx) {
  return {
    tools: {
      plugin_notes_add: (args, call) => handleTool(ctx, call, 'plugin_notes_add', args),
      plugin_notes_list: (args, call) => handleTool(ctx, call, 'plugin_notes_list', args),
      plugin_notes_search: (args, call) => handleTool(ctx, call, 'plugin_notes_search', args),
      plugin_notes_get: (args, call) => handleTool(ctx, call, 'plugin_notes_get', args),
      plugin_notes_update: (args, call) => handleTool(ctx, call, 'plugin_notes_update', args),
      plugin_notes_delete: (args, call) => handleTool(ctx, call, 'plugin_notes_delete', args),
    },
    actions: {
      // Chat header "Notes" button → markdown widget with this bot's notes.
      'open-notes': async (input) => {
        const notes = await readNotes(ctx, input.agentId ?? 'main');
        if (notes.length === 0) {
          return {
            ok: true,
            widget: {
              type: 'markdown',
              title: { zh: '笔记', en: 'Notes' },
              content: '_Заметок пока нет._ Попросите бота: «запомни …».',
            },
          };
        }
        const sorted = [...notes].sort((x, y) => Number(y.pinned) - Number(x.pinned) || y.updatedAtMs - x.updatedAtMs).slice(0, 50);
        const blocks = sorted.map((n, i) => {
          const tags = n.tags && n.tags.length ? ` · ${n.tags.map((t) => `#${t}`).join(' ')}` : '';
          const date = new Date(n.updatedAtMs).toISOString().slice(0, 10);
          const body = n.body.length > 400 ? `${n.body.slice(0, 400)}…` : n.body;
          return `${n.pinned ? '📌 ' : ''}**${i + 1}. ${n.title}**${tags} · _${date}_\n\n${body}`;
        });
        return {
          ok: true,
          widget: {
            type: 'markdown',
            title: { zh: `笔记 (${sorted.length})`, en: `Notes (${sorted.length})` },
            content: blocks.join('\n\n---\n\n'),
          },
        };
      },
    },
  };
}
