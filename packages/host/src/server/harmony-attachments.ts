import path from 'node:path';
import type { BoxManager } from '../box/client.js';
import type { HostDatabase } from '../storage/db.js';
import { HttpError, notFound } from '../util/http.js';
import { mimeForFilename } from './attachments.js';

export async function harmonyWorkspaceChunk(
  error: unknown, db: HostDatabase, box: BoxManager,
  agentId: string, ownerId: string, source: string, offset: number, length: number,
) {
  if (!(error instanceof HttpError) || ![400, 403, 404].includes(error.status)) throw error;
  const file = source.replace(/^file:\/\//, '');
  if (!file.startsWith('/workspace/') || file.length > 4096 ||
      /[\\\x00-\x1f]/.test(file) || file.split('/').some((part) => part === '..' || part === '.')) throw error;
  // A shared Box can serve several Bots. Only published attachment paths from this Bot qualify.
  const attached = db.db.prepare(`
    SELECT 1 FROM transcript_entries AS entry, json_tree(entry.payload_json) AS field
    WHERE entry.agent_id = ? AND entry.branched = 0 AND entry.kind IN ('send-message', 'agent-message')
      AND field.key IN ('path', 'sourcePath', 'source_path', 'file_path') AND field.value IN (?, ?)
    LIMIT 1
  `).get(agentId, file, 'file://' + file);
  if (!attached) throw notFound('workspace attachment not found');
  const client = box.getClientForAgent(agentId, ownerId);
  if (!client) throw notFound('Box unavailable');
  const safeOffset = Math.max(0, Math.floor(offset));
  const safeLength = Math.max(1, Math.min(1024 * 1024, Math.floor(length)));
  const result = await client.readFileChunk(file, safeOffset, safeLength);
  const resolvedName = path.posix.basename(file);
  return { bytesBase64: result.data, totalSize: result.size, mime: mimeForFilename(resolvedName), resolvedName };
}
