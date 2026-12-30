import path from 'node:path';
import type { TolerantTranscriptEntry } from '@rokbot/protocol';
import type { EventBus } from '../events/bus.js';
import type { BoxManager } from '../box/client.js';
import type { HostDatabase } from '../storage/db.js';
import { uuid } from '../util/ids.js';
import {
  ToolJournalPersistenceError,
  formatSpillText,
  type SpillRecord,
  type ToolJournalRunResult,
  type ToolSpillStore,
} from './engine/index.js';
import { sliceEndUtf16Safe, truncateUtf16Safe } from '../util/text-safe.js';
import type { ToolExecutionResult } from './tools.js';
import { workspaceFileView, workspaceReadSpill, workspaceRows, workspaceSpill, WORKSPACE_PREVIEW_BYTES } from './workspace-tool-output.js';

const LIVE_TOOL_RESULT_MAX_BYTES = 16_384;
/** Command streams repeat heavily and are fully searchable once spilled, so digest them early. */
const COMMAND_TOOL_RESULT_SPILL_BYTES = 8_192;
export const COMMAND_DIAGNOSTIC_MAX_LINES = 20;
/** A clean command run shows its newest lines instead of nothing at all. */
const COMMAND_TAIL_PREVIEW_LINES = 15;
const COMMAND_TAIL_PREVIEW_CHARS = 512;
const DIAGNOSTIC_LINE_CHARS = 200;
const DIAGNOSTIC_LINE_RE = /error|fail|warn/i;

export function isCommandToolName(toolName: string | undefined): boolean {
  return toolName === 'box_exec' || toolName === 'await_shell';
}

function readNumberField(raw: unknown, key: string): number | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const value = (raw as Record<string, unknown>)[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function commandFacts(raw: unknown, rec: SpillRecord): string {
  const exitCode = readNumberField(raw, 'exitCode');
  const durationMs = readNumberField(raw, 'durationMs');
  return [
    rec.toolName,
    exitCode !== undefined ? `exit=${exitCode}` : '',
    durationMs !== undefined ? `${Math.round(durationMs)}ms` : '',
    `${rec.lineCount} lines`,
    `${(rec.byteLength / 1024).toFixed(1)} KB`,
  ].filter(Boolean).join(' · ');
}

/** Outcome-bearing lines of a spilled text, numbered as ReadSpilledOutput offsets. */
export function extractDiagnosticLines(text: string, maxLines = COMMAND_DIAGNOSTIC_MAX_LINES): { shown: string[]; total: number } {
  const shown: string[] = [];
  let total = 0;
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!DIAGNOSTIC_LINE_RE.test(lines[i]!)) continue;
    total += 1;
    if (shown.length < maxLines) shown.push(`L${i + 1}: ${truncateUtf16Safe(lines[i]!.trim(), DIAGNOSTIC_LINE_CHARS)}`);
  }
  return { shown, total };
}

function formatDiagnosticLines(diagnostics: { shown: string[]; total: number }): string {
  if (diagnostics.total === 0) return 'No lines matched error|fail|warn.';
  const count = `showing ${diagnostics.shown.length} of ${diagnostics.total}`;
  return `Lines matching error|fail|warn (${count}):\n${diagnostics.shown.map((line) => `  ${line}`).join('\n')}`;
}

function formatSpillPointer(rec: SpillRecord): string {
  return `Full output: spillId="${rec.spillId}". Call ReadSpilledOutput({ spillId: "${rec.spillId}", offset, limit, grep }) to inspect specific sections.`;
}

/** Newest non-blank lines of a spilled text, oldest first, numbered as ReadSpilledOutput offsets. */
function tailPreviewLines(text: string): string[] {
  const lines = text.split('\n');
  const shown: string[] = [];
  let used = 0;
  for (let i = lines.length - 1; i >= 0 && shown.length < COMMAND_TAIL_PREVIEW_LINES; i--) {
    const line = lines[i]!.trim();
    if (!line) continue;
    const numbered = `L${i + 1}: ${truncateUtf16Safe(line, DIAGNOSTIC_LINE_CHARS)}`;
    if (shown.length > 0 && used + numbered.length + 1 > COMMAND_TAIL_PREVIEW_CHARS) break;
    shown.push(numbered);
    used += numbered.length + 1;
  }
  return shown.reverse();
}

function formatTailPreview(text: string): string {
  const shown = tailPreviewLines(text);
  return `Last ${shown.length} lines:\n${shown.map((line) => `  ${line}`).join('\n')}`;
}

/** Current-turn digest for a spilled command: status, duration, size, diagnostic lines, spill handle. */
function formatCommandDigest(raw: unknown, text: string, rec: SpillRecord): string {
  const diagnostics = extractDiagnosticLines(text);
  // A clean run has no diagnostic lines to quote; inline its tail so reading the outcome
  // does not cost an extra ReadSpilledOutput round-trip.
  const body = diagnostics.total === 0
    ? `${formatDiagnosticLines(diagnostics)}\n${formatTailPreview(text)}`
    : formatDiagnosticLines(diagnostics);
  return `[${commandFacts(raw, rec)}]\n${body}\n${formatSpillPointer(rec)}`;
}

export function capToolResultContent(
  raw: unknown,
  spillOpts?: { spillStore?: ToolSpillStore; agentId?: string; toolName?: string; onSpill?: () => void; replay?: boolean },
): string {
  const rows = workspaceRows(spillOpts?.toolName, raw);
  const view = rows ? { ...rows.header, [rows.field]: rows.rows } : workspaceFileView(spillOpts?.toolName, raw);
  const s = typeof view === 'string' ? view : JSON.stringify(view ?? '');
  const bytes = Buffer.byteLength(s);
  const threshold = rows
    ? WORKSPACE_PREVIEW_BYTES
    : isCommandToolName(spillOpts?.toolName) ? COMMAND_TOOL_RESULT_SPILL_BYTES : LIVE_TOOL_RESULT_MAX_BYTES;
  if (bytes <= threshold) return s;
  if (spillOpts?.spillStore && spillOpts.agentId) {
    try {
      const workspace = rows ? workspaceSpill(rows) : workspaceReadSpill(spillOpts.toolName, raw);
      const text = workspace?.text ?? formatSpillText(raw, s);
      const { spillStore, agentId, toolName = 'tool', replay } = spillOpts;
      const rec = replay ? spillStore.findExisting(agentId, toolName, text) : spillStore.save(agentId, toolName, text);
      if (rec) {
        if (!replay) spillOpts.onSpill?.();
        if (workspace) return workspace.preview(rec.spillId);
        // Command logs often repeat for thousands of lines. Keep the exit/session
        // metadata and final diagnostics inline, with the full log searchable by ID.
        if (isCommandToolName(rec.toolName)) return formatCommandDigest(raw, text, rec);
        return spillStore.formatPreview(text, rec);
      }
    } catch {
      // fall through to inline truncation
    }
  }
  if (bytes <= LIVE_TOOL_RESULT_MAX_BYTES) return s;
  return `${truncateUtf16Safe(s, 12_000)}\n...[truncated at 16 KB]...\n${sliceEndUtf16Safe(s, 4_000)}`;
}

export function journalFailure(err: ToolJournalPersistenceError) {
  return {
    ok: false, error: err.message, code: err.code, phase: err.phase,
    executionStatus: err.executionStatus, automaticReplayBlocked: err.automaticReplayBlocked,
  };
}

/** Preserve the recovery policy in the tool result seen by the model and transcript.
 * Keep storage diagnostics (which can contain SQL or local paths) inside the Host. */
export async function journaledToolResult(
  pending: Promise<ToolJournalRunResult<ToolExecutionResult>>,
  steered?: () => boolean,
): Promise<ToolExecutionResult> {
  try {
    const result = await pending;
    if (result.status !== 'unknown') return result.value;
    if (steered?.()) {
      return {
        output: {
          ok: false, cancelledByUserSteer: true,
          error: 'This tool call was interrupted immediately because the user sent a stop/redirect directive. Read the user message next and adjust your approach.',
        },
        isError: true,
      };
    }
    return {
      output: { error: result.value.message, executionStatus: 'unknown', automaticReplayBlocked: true },
      isError: true,
    };
  } catch (err) {
    if (!(err instanceof ToolJournalPersistenceError)) throw err;
    return { output: journalFailure(err), isError: true };
  }
}

export function interruptedToolReceipt(pivoted = false) {
  return {
    ok: false, interrupted: true, ...(pivoted ? { cancelledByUserSteer: true } : {}),
    error: 'Interrupted. Verify external state before repeating this action.',
  };
}

interface ToolResultPublisherDeps {
  db: HostDatabase;
  bus: EventBus;
  boxManager: BoxManager;
}

/** Publish tool artifacts and interrupted receipts against the active transcript branch. */
export class ToolResultPublisher {
  constructor(private readonly deps: ToolResultPublisherDeps) {}

  /** Rollback keeps the old branch on disk. Cleanup must never upsert it back into view. */
  hasActiveEntry(agentId: string, entryId: string): boolean {
    if (!this.deps.db.db.open) return false;
    const row = this.deps.db.getTranscriptEntry(agentId, entryId);
    return Boolean(row && !(row as { branched?: boolean }).branched);
  }

  closeInterruptedCall(
    agentId: string, ownerUserId: string, requestId: string, toolCallId: string,
    entry: TolerantTranscriptEntry, receipt = interruptedToolReceipt(),
  ): void {
    if (!entry.id || !this.hasActiveEntry(agentId, entry.id)) return;
    const stopped = this.deps.db.updateTranscriptEntry(agentId, { ...entry, status: 'error' });
    const result = this.deps.db.appendTranscriptEntry(agentId, {
      kind: 'tool-result', id: `tr-${uuid().slice(0, 12)}`, toolCallId,
      ...(entry.kind === 'tool-call' && entry.groupSpeakerId ? { groupSpeakerId: entry.groupSpeakerId } : {}),
      output: receipt, isError: true, requestId, timestampMs: Date.now(),
    });
    const scope = { ownerUserId, agentId };
    this.deps.bus.publish('transcript', { type: 'updated', agentId, entry: stopped }, scope);
    this.deps.bus.publish('transcript', { type: 'appended', agentId, entry: result }, scope);
  }

  async publishToolArtifacts(
    agentId: string,
    ownerUserId: string,
    requestId: string,
    execRes: ToolExecutionResult,
    author?: { id: string; name: string; kind: 'agent' },
    signal?: AbortSignal,
  ): Promise<void> {
    if (signal?.aborted) return;
    if (execRes.imageAttachment) {
      const captionText = execRes.imageAttachment.caption?.trim() ?? '';
      const imgEntry = this.deps.db.appendTranscriptEntry(agentId, {
        kind: 'send-message',
        id: `img-${uuid().slice(0, 12)}`,
        streaming: false,
        requestId,
        ...(author ? { author } : {}),
        message: {
          type: 'image',
          content: captionText,
          attachments: [
            {
              kind: 'image',
              path: execRes.imageAttachment.path,
              fileName: execRes.imageAttachment.fileName,
              mimeType: execRes.imageAttachment.mimeType,
              width: execRes.imageAttachment.width,
              height: execRes.imageAttachment.height,
              sizeBytes: execRes.imageAttachment.sizeBytes,
              ...(captionText ? { caption: captionText } : {}),
            },
          ],
        },
        timestampMs: Date.now(),
      });
      this.deps.bus.publish('transcript', { type: 'appended', agentId, entry: imgEntry }, { ownerUserId, agentId });
    }

    if (execRes.fileAttachment) {
      const fileEntry = this.deps.db.appendTranscriptEntry(agentId, {
        kind: 'send-message',
        id: `file-${uuid().slice(0, 12)}`,
        streaming: false,
        requestId,
        ...(author ? { author } : {}),
        message: {
          type: 'file',
          content: execRes.fileAttachment.caption ?? '',
          attachments: [
            {
              kind: 'file',
              path: execRes.fileAttachment.path,
              fileName: execRes.fileAttachment.fileName,
              mimeType: execRes.fileAttachment.mimeType,
              sizeBytes: execRes.fileAttachment.sizeBytes,
            },
          ],
        },
        timestampMs: Date.now(),
      });
      this.deps.bus.publish('transcript', { type: 'appended', agentId, entry: fileEntry }, { ownerUserId, agentId });
    }

    if (execRes.voiceAttachment) {
      const voiceEntry = this.deps.db.appendTranscriptEntry(agentId, {
        kind: 'send-message',
        id: `voice-${uuid().slice(0, 12)}`,
        streaming: false,
        requestId,
        voice_memo: true,
        ...(author ? { author } : {}),
        message: {
          type: 'voice',
          voice_memo: true,
          content: '',
          attachments: [
            {
              kind: 'audio',
              path: execRes.voiceAttachment.path,
              fileName: execRes.voiceAttachment.fileName,
              mimeType: execRes.voiceAttachment.mimeType,
              sizeBytes: execRes.voiceAttachment.sizeBytes,
              durationMs: execRes.voiceAttachment.durationMs,
              transcript: execRes.voiceAttachment.transcript,
              audioStatus: 'ready',
            },
          ],
        },
        timestampMs: Date.now(),
      });
      this.deps.bus.publish('transcript', { type: 'appended', agentId, entry: voiceEntry }, { ownerUserId, agentId });
    }

    if (execRes.videoAttachment) {
      const captionText = execRes.videoAttachment.caption?.trim() ?? '';
      const videoEntry = this.deps.db.appendTranscriptEntry(agentId, {
        kind: 'send-message',
        id: `vid-${uuid().slice(0, 12)}`,
        streaming: false,
        requestId,
        ...(author ? { author } : {}),
        message: {
          type: 'video',
          content: captionText,
          attachments: [
            {
              kind: 'video',
              path: execRes.videoAttachment.path,
              fileName: execRes.videoAttachment.fileName,
              mimeType: execRes.videoAttachment.mimeType,
              sizeBytes: execRes.videoAttachment.sizeBytes,
              ...(captionText ? { caption: captionText } : {}),
            },
          ],
        },
        timestampMs: Date.now(),
      });
      this.deps.bus.publish('transcript', { type: 'appended', agentId, entry: videoEntry }, { ownerUserId, agentId });
    }

    if (execRes.handoffCard) {
      const handoffEntry = this.deps.db.appendTranscriptEntry(agentId, {
        kind: 'handoff',
        id: `hoff-${uuid().slice(0, 12)}`,
        boxId: execRes.handoffCard.boxId,
        target: 'user',
        vncUrl: execRes.handoffCard.vncUrl,
        reason: execRes.handoffCard.reason,
        status: 'active',
        resolved: false,
        requestId,
        ...(author ? { author } : {}),
        timestampMs: Date.now(),
      });
      this.deps.bus.publish('transcript', { type: 'appended', agentId, entry: handoffEntry }, { ownerUserId, agentId });
      const boxStatus = await this.deps.boxManager.getStatus(agentId);
      if (signal?.aborted) return;
      this.deps.bus.publish('forever-box', boxStatus, { ownerUserId, agentId });
    }

    if (execRes.renderedCard) {
      const cardEntry = this.deps.db.appendTranscriptEntry(agentId, {
        kind: 'render-card',
        id: `card-${uuid().slice(0, 12)}`,
        cardType: execRes.renderedCard.cardType,
        ...(execRes.renderedCard.title ? { title: execRes.renderedCard.title } : {}),
        ...(execRes.renderedCard.subtitle ? { subtitle: execRes.renderedCard.subtitle } : {}),
        ...(execRes.renderedCard.summary ? { summary: execRes.renderedCard.summary } : {}),
        data: execRes.renderedCard.data,
        requestId,
        ...(author ? { author } : {}),
        timestampMs: Date.now(),
      });
      this.deps.bus.publish('transcript', { type: 'appended', agentId, entry: cardEntry }, { ownerUserId, agentId });
    }
  }
}
