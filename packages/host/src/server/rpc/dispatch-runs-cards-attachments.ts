import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage } from 'node:http';
import type { TolerantTranscriptEntry } from '@rokbot/protocol';
import type { AuthContext } from '../../auth/service.js';
import type { AgentRecord } from '../../storage/db.js';
import { badRequest, forbidden, notFound, optBool, optNum, optStr, str, strArray } from '../../util/http.js';
import { uuid } from '../../util/ids.js';
import { upsertVaultSecret } from '../r24-routes.js';
import type { RpcRouter } from '../rpc.js';

export async function dispatchRunsCardsAttachments(
  r: RpcRouter,
  method: string,
  args: Record<string, unknown>,
  auth: AuthContext,
  req: IncomingMessage,
  slim: boolean,
): Promise<{ handled: true; value: unknown } | null> {
  switch (method) {
case 'sendPrompt': {
        const agentId = str(args, 'agentId', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, agentId);
        const clientNonce = str(args, 'clientNonce', method, { min: 1 });
        const prompt = optStr(args, 'prompt', method) ?? '';
        const attachmentPaths = args.attachmentPaths !== undefined ? strArray(args, 'attachmentPaths', method) : undefined;
        const attachmentNames = args.attachmentNames !== undefined ? strArray(args, 'attachmentNames', method) : undefined;
        const replyTo = optStr(args, 'replyTo', method);
        const directAddressedAcceptance = optBool(args, 'directAddressedAcceptance', method);
        const res = r.deps.kernel.sendPrompt({
          agentId,
          userId: auth.user.id,
          clientNonce,
          prompt,
          attachmentPaths,
          attachmentNames,
          replyTo,
          directAddressedAcceptance,
        });
        if (prompt.trim().length > 0 || (attachmentPaths?.length ?? 0) > 0) {
          r.deps.db.setJsonScope(`draft:${auth.user.id}:${agentId}`, {
            agentId,
            text: '',
            replyTo: null,
            updatedAtMs: Date.now(),
          });
        }
        return { handled: true, value: res };
      }

case 'promptAcceptanceStatus': {
        const agentId = optStr(args, 'agentId', method);
        if (agentId) r.deps.auth.assertAgentAccess(auth, agentId);
        const clientNonce = str(args, 'clientNonce', method, { min: 1 });
        const nonceRow = r.deps.db.db
          .prepare('SELECT agent_id, user_id FROM send_nonces WHERE client_nonce = ?')
          .get(clientNonce) as { agent_id?: string; user_id?: string } | undefined;
        if (!nonceRow || nonceRow.user_id !== auth.user.id) {
          throw notFound(`unknown clientNonce: ${clientNonce}`);
        }
        if (agentId && nonceRow.agent_id !== agentId) {
          throw notFound(`unknown clientNonce: ${clientNonce}`);
        }
        if (nonceRow.agent_id) {
          r.deps.auth.assertAgentAccess(auth, nonceRow.agent_id);
        }
        const st = r.deps.kernel.getPromptAcceptanceStatus(clientNonce);
        if (!st) throw notFound(`unknown clientNonce: ${clientNonce}`);
        return { handled: true, value: st };
      }

case 'interruptAgentRun': {
        const id = str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        return { handled: true, value: r.deps.kernel.interruptAgentRun(id) };
      }

case 'getSessionProjection': {
        const agentId = optStr(args, 'agentId', method) ?? optStr(args, 'id', method);
        if (!agentId) throw badRequest(`${method}: args.agentId: must be non-empty string`);
        r.deps.auth.assertAgentAccess(auth, agentId);
        return { handled: true, value: { ok: true, projection: r.deps.kernel.getSessionProjection(agentId) } };
      }

case 'cancelActiveTool': {
        const agentId = optStr(args, 'agentId', method) ?? optStr(args, 'id', method);
        if (!agentId) throw badRequest(`${method}: args.agentId: must be non-empty string`);
        r.deps.auth.assertAgentAccess(auth, agentId);
        return { handled: true, value: r.deps.kernel.cancelActiveTool(agentId) };
      }

case 'stopBackgroundJob': {
        const agentId = optStr(args, 'agentId', method) ?? optStr(args, 'id', method);
        const jobId = str(args, 'jobId', method, { min: 1 });
        if (!agentId) throw badRequest(`${method}: args.agentId: must be non-empty string`);
        r.deps.auth.assertAgentAccess(auth, agentId);
        return { handled: true, value: r.deps.kernel.stopBackgroundJob(agentId, jobId) };
      }

case 'resolvePlanMode': {
        const agentId = optStr(args, 'agentId', method) ?? optStr(args, 'id', method);
        if (!agentId) throw badRequest(`${method}: args.agentId: must be non-empty string`);
        r.deps.auth.assertAgentAccess(auth, agentId);
        const rawDecision = str(args, 'decision', method, { min: 1 });
        const decision =
          rawDecision === 'approve' || rawDecision === 'reject' || rawDecision === 'exit'
            ? rawDecision
            : null;
        if (!decision) {
          throw badRequest(`${method}: args.decision: must be approve, reject, or exit`);
        }
        const feedback = optStr(args, 'feedback', method) ?? '';
        return { handled: true, value: await r.deps.kernel.resolvePlanDecision(agentId, auth.user.id, decision, feedback) };
      }

case 'controlAgentGoal': {
        const agentId = optStr(args, 'agentId', method) ?? optStr(args, 'id', method);
        if (!agentId) throw badRequest(`${method}: args.agentId: must be non-empty string`);
        r.deps.auth.assertAgentAccess(auth, agentId);
        const rawAction = str(args, 'action', method, { min: 1 });
        const action =
          rawAction === 'pause' || rawAction === 'resume' || rawAction === 'clear'
            ? rawAction
            : null;
        if (!action) {
          throw badRequest(`${method}: args.action: must be pause, resume, or clear`);
        }
        return { handled: true, value: r.deps.kernel.controlGoal(agentId, action) };
      }

case 'kickstartAgent': {
        const id = optStr(args, 'id', method) ?? optStr(args, 'agentId', method);
        if (!id) throw badRequest(`${method}: args.id: must be non-empty string`);
        r.deps.auth.assertAgentAccess(auth, id);
        return { handled: true, value: r.deps.kernel.scheduleOnboarding(id, auth.user.id, { force: true }) };
      }

case 'startFreshConversation': {
        const id = str(args, 'id', method, { min: 1 });
        const rec = r.deps.auth.assertAgentAccess(auth, id);
        r.deps.kernel.interruptAgentRun(id);
        r.deps.db.clearTranscript(id);
        r.deps.kernel.invalidateSentPrefixState(id);
        r.deps.db.updateAgentFields(id, { awaitingUserResponse: null, hasUnread: false, unreadCount: 0 });
        const readAct = r.deps.db.markAgentActivityRead(auth.user.id, id, { includeApprovals: true });
        if (readAct > 0) {
          r.deps.bus.publish(
            'activity-inbox',
            { action: 'updated', agentId: id },
            { ownerUserId: auth.user.id, agentId: id },
          );
        }
        r.deps.bus.publish('transcript', { type: 'snapshot', activeAgentId: id, entries: [] }, { ownerUserId: rec.ownerUserId, agentId: id });
        r.deps.bus.publish('agent-upserted', { activeAgentId: id, agent: r.deps.db.toAgentSummary(r.deps.db.getAgentRecord(id)!, slim) }, { ownerUserId: rec.ownerUserId, agentId: id });
        return { handled: true, value: null };
      }

case 'rollBackConversation': {
        const id = str(args, 'id', method, { min: 1 });
        const toEntryId = str(args, 'toEntryId', method, { min: 1 });
        const rollbackFiles = args.rollbackFiles !== false;
        const rec = r.deps.auth.assertAgentAccess(auth, id);
        r.deps.kernel.interruptAgentRun(id);
        const { ok, branchedIds } = r.deps.db.markBranchedAfterReturningIds(id, toEntryId);
        if (!ok) throw notFound(`entry not found: ${toEntryId}`);
        let fileRollback: { restored: string[]; removed: string[]; errors: Array<{ path: string; error: string }> } | undefined;
        if (rollbackFiles && branchedIds.length > 0) {
          const requestIds = [
            ...new Set(
              branchedIds
                .map((eid) => (r.deps.db.getTranscriptEntry(id, eid) as { requestId?: string } | null)?.requestId)
                .filter((rid): rid is string => typeof rid === 'string' && rid.length > 0),
            ),
          ];
          if (requestIds.length > 0) {
            fileRollback = await r.deps.kernel.rollbackFilesForRequests(id, auth.user.id, requestIds);
          }
        }
        r.deps.kernel.invalidateSentPrefixState(id);
        r.deps.db.expirePendingApprovalsForEntries(id, branchedIds);
        r.deps.db.updateAgentFields(id, { awaitingUserResponse: null });
        const readAct = r.deps.db.markAgentActivityRead(auth.user.id, id);
        if (readAct > 0) {
          r.deps.bus.publish(
            'activity-inbox',
            { action: 'updated', agentId: id },
            { ownerUserId: auth.user.id, agentId: id },
          );
        }
        const updatedRec = r.deps.db.recomputeLastActivityAt(id) ?? r.deps.db.getAgentRecord(id)!;
        const entries = r.deps.db.getTranscriptTail(id, undefined, 500).entries;
        r.deps.bus.publish('transcript', { type: 'snapshot', activeAgentId: id, entries }, { ownerUserId: rec.ownerUserId, agentId: id });
        r.deps.bus.publish(
          'agent-upserted',
          { activeAgentId: id, agent: r.deps.db.toAgentSummary(updatedRec, slim) },
          { ownerUserId: updatedRec.ownerUserId, agentId: id },
        );
        return { handled: true, value: { ok: true, id, toEntryId, branchedIds, ...(fileRollback ? { fileRollback } : {}) } };
      }

case 'editMessage': {
        const agentId = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        const entryId = str(args, 'entryId', method, { min: 1 });
        const rawContent = str(args, 'content', method);
        const content = rawContent.trim();
        if (!content || Buffer.byteLength(content, 'utf8') > 256 * 1024) {
          throw badRequest(`${method}: args.content: must be non-empty string (<= 256 KB)`);
        }
        const rerun = optBool(args, 'rerun', method) !== false;
        const rec = r.deps.auth.assertAgentAccess(auth, agentId);
        const entry = r.deps.db.getTranscriptEntry(agentId, entryId);
        if (!entry) throw notFound(`entry not found: ${entryId}`);
        const isEditableUserEntry =
          (entry.kind === 'message' && (entry as { role?: string }).role === 'user') ||
          entry.kind === 'user-attachment';
        if (!isEditableUserEntry) {
          throw badRequest(`${method}: only user messages can be edited`);
        }
        if ((entry as { branched?: boolean }).branched) {
          throw badRequest(`${method}: cannot edit a branched message`);
        }
        r.deps.kernel.interruptAgentRun(agentId);
        const prevContent = String(
          (entry as { content?: string; caption?: string }).content ??
            (entry as { caption?: string }).caption ??
            '',
        );
        const existingOriginal = (entry as { originalContent?: string }).originalContent;
        const updatedEntry = r.deps.db.updateTranscriptEntry(agentId, {
          ...entry,
          content,
          ...(entry.kind === 'user-attachment' ? { caption: content } : {}),
          editedAtMs: Date.now(),
          ...(existingOriginal === undefined ? { originalContent: prevContent } : {}),
        } as TolerantTranscriptEntry);
        r.deps.kernel.invalidateSentPrefixState(agentId);

        let branchedIds: string[] = [];
        r.deps.bus.publish(
          'transcript',
          { type: 'updated', agentId, activeAgentId: agentId, entry: updatedEntry },
          { ownerUserId: rec.ownerUserId, agentId },
        );
        if (rerun) {
          const editedSeq = typeof updatedEntry.seq === 'number' ? updatedEntry.seq : 0;
          let seq = editedSeq;
          const batchId = (updatedEntry as { batchId?: string }).batchId;
          const clientNonce = (updatedEntry as { clientNonce?: string }).clientNonce;
          if (batchId || clientNonce) {
            const active = r.deps.db.getTranscriptTail(agentId, undefined, 2000).entries.filter(
              (e) => !(e as { branched?: boolean }).branched,
            );
            const pos = active.findIndex((e) => e.id === updatedEntry.id);
            if (pos !== -1) {
              let j = pos;
              while (j + 1 < active.length) {
                const next = active[j + 1]!;
                const nextIsUser =
                  (next.kind === 'message' && (next as { role?: string }).role === 'user') ||
                  next.kind === 'user-attachment';
                const nextBatch = (next as { batchId?: string }).batchId;
                const nextNonce = (next as { clientNonce?: string }).clientNonce;
                const sameBatch =
                  nextIsUser &&
                  ((batchId && nextBatch === batchId) || (clientNonce && nextNonce === clientNonce));
                if (!sameBatch) break;
                j += 1;
              }
              seq = typeof active[j]!.seq === 'number' ? active[j]!.seq! : seq;
            }
          }
          branchedIds = r.deps.db.markBranchedFromSeq(agentId, seq + 1, editedSeq);
          r.deps.db.expirePendingApprovalsForEntries(agentId, branchedIds);
          r.deps.db.updateAgentFields(agentId, { awaitingUserResponse: null });
          if (branchedIds.length > 0) {
            r.deps.bus.publish(
              'transcript',
              { type: 'removed', agentId, entryIds: branchedIds },
              { ownerUserId: rec.ownerUserId, agentId },
            );
          }
          r.deps.kernel.runFollowUpTurn(agentId, auth.user.id, content);
        }
        return { handled: true, value: { ok: true, agentId, entry: updatedEntry, rerun, branchedIds } };
      }

case 'regenerateMessage': {
        const agentId = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        const entryId = optStr(args, 'entryId', method);
        const rec = r.deps.auth.assertAgentAccess(auth, agentId);
        r.deps.kernel.interruptAgentRun(agentId);

        const all = r.deps.db.getTranscriptTail(agentId, undefined, 2000).entries.filter(
          (e) => !(e as { branched?: boolean }).branched,
        );

        const isUserTurnEntry = (e: TolerantTranscriptEntry): boolean =>
          (e.kind === 'message' && (e as { role?: string }).role === 'user') ||
          e.kind === 'user-attachment';

        let targetUser: TolerantTranscriptEntry | null = null;
        let targetIdx = -1;
        let cutSeq = 0;
        let regeneratedFromId: string | undefined;

        if (entryId) {
          const idx = all.findIndex((e) => e.id === entryId);
          if (idx === -1) throw notFound(`entry not found: ${entryId}`);
          const target = all[idx]!;
          if (isUserTurnEntry(target)) {
            targetUser = target;
            targetIdx = idx;
          } else {
            regeneratedFromId = target.id;
            for (let i = idx - 1; i >= 0; i--) {
              const cand = all[i]!;
              if (isUserTurnEntry(cand)) {
                targetUser = cand;
                targetIdx = i;
                break;
              }
            }
          }
        } else {
          for (let i = all.length - 1; i >= 0; i--) {
            const cand = all[i]!;
            if (isUserTurnEntry(cand)) {
              targetUser = cand;
              targetIdx = i;
              break;
            }
          }
        }

        if (!targetUser || targetIdx === -1) {
          throw badRequest(`${method}: no user message found to regenerate from`);
        }

        const targetBatchId = (targetUser as { batchId?: string }).batchId;
        const targetClientNonce = (targetUser as { clientNonce?: string }).clientNonce;
        let firstBatchIdx = targetIdx;
        if (targetBatchId || targetClientNonce) {
          while (firstBatchIdx - 1 >= 0) {
            const cand = all[firstBatchIdx - 1]!;
            if (!isUserTurnEntry(cand)) break;
            const candBatchId = (cand as { batchId?: string }).batchId;
            const candClientNonce = (cand as { clientNonce?: string }).clientNonce;
            const sameBatch =
              (targetBatchId && candBatchId === targetBatchId) ||
              (targetClientNonce && candClientNonce === targetClientNonce);
            if (!sameBatch) break;
            firstBatchIdx -= 1;
          }
        }
        let lastBatchIdx = targetIdx;
        if (targetBatchId || targetClientNonce) {
          while (lastBatchIdx + 1 < all.length) {
            const cand = all[lastBatchIdx + 1]!;
            if (!isUserTurnEntry(cand)) break;
            const candBatchId = (cand as { batchId?: string }).batchId;
            const candClientNonce = (cand as { clientNonce?: string }).clientNonce;
            const sameBatch =
              (targetBatchId && candBatchId === targetBatchId) ||
              (targetClientNonce && candClientNonce === targetClientNonce);
            if (!sameBatch) break;
            lastBatchIdx += 1;
          }
        }
        cutSeq = (all[lastBatchIdx]!.seq ?? 0) + 1;

        if (!regeneratedFromId) {
          const nextAssistant = all
            .slice(lastBatchIdx + 1)
            .find((e) => e.kind === 'send-message' || (e.kind === 'message' && (e as { role?: string }).role === 'assistant'));
          regeneratedFromId = nextAssistant?.id ?? (entryId || undefined);
        }

        let promptText = '';
        for (let k = firstBatchIdx; k <= lastBatchIdx; k++) {
          const item = all[k] as { content?: string; caption?: string };
          const text = String(item.content ?? item.caption ?? '').trim();
          if (text) {
            promptText = text;
            if (all[k]!.kind === 'message') break;
          }
        }
        if (!promptText) {
          for (let k = firstBatchIdx; k <= lastBatchIdx; k++) {
            const fallbackAtt = all[k] as {
              caption?: string;
              fileName?: string;
              file_name?: string;
              name?: string;
            };
            const fb = String(
              fallbackAtt.caption ??
                fallbackAtt.fileName ??
                fallbackAtt.file_name ??
                fallbackAtt.name ??
                '',
            ).trim();
            if (fb) {
              promptText = fb;
              break;
            }
          }
        }
        if (!promptText) {
          promptText = '[Attachment]';
        }
        const branchedIds = r.deps.db.markBranchedFromSeq(agentId, cutSeq);
        r.deps.kernel.invalidateSentPrefixState(agentId);
        r.deps.db.expirePendingApprovalsForEntries(agentId, branchedIds);
        r.deps.db.updateAgentFields(agentId, { awaitingUserResponse: null });
        if (branchedIds.length > 0) {
          r.deps.bus.publish(
            'transcript',
            { type: 'removed', agentId, entryIds: branchedIds },
            { ownerUserId: rec.ownerUserId, agentId },
          );
        }
        r.deps.kernel.runFollowUpTurn(agentId, auth.user.id, promptText, {
          regeneratedFromEntryId: regeneratedFromId ?? branchedIds[0],
        });
        return { handled: true, value: { ok: true, accepted: true, agentId, branchedIds } };
      }

case 'branchConversation': {
        const id = optStr(args, 'id', method) ?? str(args, 'agentId', method, { min: 1 });
        const toEntryId = str(args, 'toEntryId', method, { min: 1 });
        const src = r.deps.auth.assertAgentAccess(auth, id);
        const target = r.deps.db.getTranscriptEntry(id, toEntryId);
        if (!target || typeof target.seq !== 'number') {
          throw notFound(`entry not found: ${toEntryId}`);
        }
        const rawName = optStr(args, 'name', method)?.trim();
        const name = rawName && rawName.length > 0 ? rawName.slice(0, 120) : `${src.name} (Branch)`;
        const now = Date.now();
        const newId = `bot-${uuid().slice(0, 12)}`;
        const memberIds = src.isGroup ? r.deps.db.getGroupMemberIds(src.id) : [];
        const clonedRec: AgentRecord = {
          id: newId,
          ownerUserId: auth.user.id,
          name,
          title: src.title,
          description: src.description,
          instructions: src.instructions,
          role: src.role,
          avatarPath: null,
          avatarVersion: 1,
          avatarShape: src.avatarShape,
          avatarColor: src.avatarColor,
          avatarStyle: src.avatarStyle,
          isActive: false,
          isRunning: false,
          isComposingMessage: false,
          hasUnread: false,
          unreadCount: 0,
          lastViewedAtMs: now,
          lastActivityAtMs: now,
          awaitingUserResponse: null,
          activeProgress: null,
          notificationsEnabled: src.notificationsEnabled,
          notifyOnUpdatesEnabled: src.notifyOnUpdatesEnabled,
          isHiddenFromSidebar: false,
          origin: 'user',
          isGroup: src.isGroup,
          voice: { ...src.voice },
          createdAtMs: now,
          updatedAtMs: now,
        };
        r.deps.db.insertAgent(clonedRec, memberIds);

        const srcRows = r.deps.db.db
          .prepare(
            'SELECT payload_json FROM transcript_entries WHERE agent_id = ? AND branched = 0 AND seq <= ? ORDER BY seq ASC',
          )
          .all(id, target.seq) as { payload_json: string }[];
        const branchedFrom = { agentId: id, entryId: toEntryId };
        const copiedEntries: TolerantTranscriptEntry[] = [];
        for (const row of srcRows) {
          const parsed = JSON.parse(row.payload_json) as Record<string, unknown>;
          const copied = r.deps.db.appendTranscriptEntry(newId, {
            ...parsed,
            id: `${String(parsed.id ?? uuid())}-br`,
            seq: undefined,
            branchedFrom,
          } as unknown as TolerantTranscriptEntry);
          copiedEntries.push(copied);
        }
        const finalRec = r.deps.db.recomputeLastActivityAt(newId) ?? r.deps.db.getAgentRecord(newId)!;
        const summary = r.deps.db.toAgentSummary(finalRec, slim);
        r.deps.bus.publish(
          'agent-upserted',
          { activeAgentId: newId, agent: summary },
          { ownerUserId: auth.user.id, agentId: newId },
        );
        return { handled: true, value: { ok: true, agent: summary, transcript: copiedEntries, branchedFrom } };
      }

case 'sendDraft':

case 'discardDraft': {
        const agentId = str(args, 'agentId', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, agentId);
        r.deps.db.setJsonScope(`draft:${auth.user.id}:${agentId}`, {
          agentId,
          text: '',
          replyTo: null,
          updatedAtMs: Date.now(),
        });
        return { handled: true, value: null };
      }

case 'setDraft': {
        const agentId = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, agentId);
        const text = optStr(args, 'text', method) ?? '';
        if (Buffer.byteLength(text, 'utf8') > 64 * 1024) {
          throw badRequest(`${method}: draft text exceeds 64 KB`);
        }
        let replyTo: string | null = null;
        if (args.replyTo !== undefined && args.replyTo !== null) {
          if (typeof args.replyTo !== 'string') {
            throw badRequest(`${method}: replyTo must be a string or null`);
          }
          const trimmed = args.replyTo.trim();
          replyTo = trimmed ? trimmed.slice(0, 256) : null;
        }
        const draft = { agentId, text, replyTo, updatedAtMs: Date.now() };
        r.deps.db.setJsonScope(`draft:${auth.user.id}:${agentId}`, draft);
        return { handled: true, value: { ok: true, draft } };
      }

case 'getDraft': {
        const agentId = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, agentId);
        const draft = r.deps.db.getJsonScope<{ text?: string; replyTo?: string | null; updatedAtMs?: number }>(
          `draft:${auth.user.id}:${agentId}`,
          { text: '', replyTo: null, updatedAtMs: 0 },
        );
        return { handled: true, value: {
          ok: true,
          agentId,
          text: draft.text ?? '',
          replyTo: draft.replyTo ?? null,
          updatedAtMs: draft.updatedAtMs ?? 0,
        } };
      }

case 'setAgentInstructions': {
        const id = optStr(args, 'id', method) ?? str(args, 'agentId', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const instructions = optStr(args, 'instructions', method) ?? '';
        const updated = r.deps.db.updateAgentFields(id, { instructions })!;
        return { handled: true, value: { ok: true, agent: r.deps.db.toAgentSummary(updated, slim) } };
      }

case 'reactToMessage': {
        const agentId = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        const entryId = optStr(args, 'entryId', method) ?? str(args, 'messageId', method, { min: 1 });
        const emoji = optStr(args, 'emoji', method) ?? str(args, 'reaction', method, { min: 1, max: 32 });
        if (emoji.length < 1 || emoji.length > 32) throw badRequest(`${method}: args.emoji: invalid`);
        const action = optStr(args, 'action', method) ?? 'toggle';
        if (!['toggle', 'add', 'remove'].includes(action)) {
          throw badRequest(`${method}: args.action: must be toggle|add|remove`);
        }
        const rec = r.deps.auth.assertAgentAccess(auth, agentId);
        const entry = r.deps.db.getTranscriptEntry(agentId, entryId);
        if (!entry) throw notFound(`entry not found: ${entryId}`);
        const reactions: Record<string, string[]> = {};
        const prev = (entry as { reactions?: unknown }).reactions;
        if (prev && typeof prev === 'object') {
          for (const [k, v] of Object.entries(prev as Record<string, unknown>)) {
            if (Array.isArray(v)) reactions[k] = [...new Set(v.filter((x): x is string => typeof x === 'string'))];
          }
        }
        const users = reactions[emoji] ?? [];
        const has = users.includes(auth.user.id);
        const reacted = action === 'toggle' ? !has : action === 'add';
        const next = users.filter((u) => u !== auth.user.id);
        if (reacted) next.push(auth.user.id);
        if (next.length > 0) reactions[emoji] = next;
        else delete reactions[emoji];
        const updated = r.deps.db.updateTranscriptEntry(agentId, { ...entry, reactions } as TolerantTranscriptEntry);
        r.deps.bus.publish(
          'transcript',
          { type: 'updated', agentId, activeAgentId: agentId, entry: updated },
          { ownerUserId: rec.ownerUserId, agentId },
        );
        return { handled: true, value: {
          ok: true,
          agentId,
          entryId,
          emoji,
          reacted,
          reactions: (updated as { reactions?: Record<string, string[]> }).reactions ?? {},
        } };
      }

case 'voteFeedback': {
        const agentId = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        const entryId = optStr(args, 'entryId', method) ?? str(args, 'messageId', method, { min: 1 });
        const vote = args.vote;
        if (vote !== null && vote !== 'up' && vote !== 'down') {
          throw badRequest(`${method}: args.vote: must be 'up'|'down'|null`);
        }
        const rec = r.deps.auth.assertAgentAccess(auth, agentId);
        const entry = r.deps.db.getTranscriptEntry(agentId, entryId);
        if (!entry) throw notFound(`entry not found: ${entryId}`);
        const current = (entry as { feedback?: 'up' | 'down' | null }).feedback ?? null;
        const nextVote: 'up' | 'down' | null = vote === current ? null : vote;
        const updated = r.deps.db.updateTranscriptEntry(agentId, { ...entry, feedback: nextVote } as TolerantTranscriptEntry);
        r.deps.bus.publish(
          'transcript',
          { type: 'updated', agentId, activeAgentId: agentId, entry: updated },
          { ownerUserId: rec.ownerUserId, agentId },
        );
        return { handled: true, value: { ok: true, agentId, entryId, vote: nextVote } };
      }

case 'resolveAutoReviewApproval': {
        const agentId = str(args, 'agentId', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, agentId);
        const entryId = str(args, 'entryId', method, { min: 1 });
        const rawVal =
          typeof args.decision === 'string' && args.decision.trim()
            ? args.decision.trim()
            : typeof args.resolution === 'string' && args.resolution.trim()
              ? args.resolution.trim()
              : '';
        const decision =
          rawVal === 'approved' || rawVal === 'allowed' || rawVal === 'allow-once' || rawVal === 'allow'
            ? 'allow'
            : rawVal === 'denied' || rawVal === 'skipped' || rawVal === 'never' || rawVal === 'deny'
              ? 'deny'
              : rawVal === 'always' || rawVal === 'always_this_bot' || rawVal === 'always_all_team_bots'
                ? 'always'
                : '';
        if (!decision) {
          throw badRequest(`${method}: args.decision: must be allow|deny|always`);
        }
        await r.deps.kernel.resolveApproval({ agentId, entryId, decision });
        return { handled: true, value: null };
      }

case 'resolveLocalToolPermission':

case 'resolveConnectorGrant':

case 'resolveVirtualCardApproval':

case 'resolveCredentialRequest': {
        const agentId = str(args, 'agentId', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, agentId);
        const entryId = str(args, 'entryId', method, { min: 1 });
        const rawVal =
          typeof args.decision === 'string' && args.decision.trim()
            ? args.decision.trim()
            : typeof args.resolution === 'string' && args.resolution.trim()
              ? args.resolution.trim()
              : '';
        const decision =
          rawVal === 'allow-once' || rawVal === 'approved' || rawVal === 'allowed'
            ? 'allow-once'
            : rawVal === 'allow'
              ? 'allow'
              : rawVal === 'denied' || rawVal === 'skipped' || rawVal === 'never' || rawVal === 'deny'
                ? 'deny'
                : rawVal === 'always' || rawVal === 'always_this_bot' || rawVal === 'always_all_team_bots'
                  ? 'always'
                  : '';
        if (!decision) {
          throw badRequest(`${method}: args.decision: must be allow-once|deny|always`);
        }
        await r.deps.kernel.resolveApproval({
          agentId,
          entryId,
          decision,
        });
        return { handled: true, value: null };
      }

case 'resolveApproval': {
        const agentId = str(args, 'agentId', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, agentId);
        const entryId = str(args, 'entryId', method, { min: 1 });
        const decision = str(args, 'decision', method, { min: 1 });
        if (!['allow', 'allow-once', 'deny', 'always'].includes(decision)) {
          throw badRequest(`${method}: args.decision: must be allow|allow-once|deny|always`);
        }
        await r.deps.kernel.resolveApproval({
          agentId,
          entryId,
          decision: decision as 'allow' | 'allow-once' | 'deny' | 'always',
        });
        return { handled: true, value: null };
      }

case 'submitUserForm':

case 'submitForm': {
        const agentId = str(args, 'agentId', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, agentId);
        const entryId = str(args, 'entryId', method, { min: 1 });
        const values =
          args.values && typeof args.values === 'object' && !Array.isArray(args.values)
            ? (args.values as Record<string, unknown>)
            : {};
        r.deps.kernel.submitUserForm(agentId, entryId, values);
        return { handled: true, value: null };
      }

case 'dismissUserForm': {
        const agentId = str(args, 'agentId', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, agentId);
        const entryId = str(args, 'entryId', method, { min: 1 });
        r.deps.kernel.dismissUserForm(agentId, entryId);
        return { handled: true, value: null };
      }

case 'respondToWidget': {
        const agentId = str(args, 'agentId', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, agentId);
        const entryId = str(args, 'entryId', method, { min: 1 });
        r.deps.kernel.respondToWidget(agentId, entryId, args.value ?? null);
        return { handled: true, value: null };
      }

case 'dismissWidget': {
        const agentId = str(args, 'agentId', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, agentId);
        const entryId = str(args, 'entryId', method, { min: 1 });
        r.deps.kernel.dismissWidget(agentId, entryId);
        return { handled: true, value: null };
      }

case 'getPendingForms':

case 'getPendingWidgets': {
        const agentId = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, agentId);
        const targetKind = method === 'getPendingForms' ? 'user-form' : 'widget';
        const tail = r.deps.db.getTranscriptTail(agentId, undefined, 200).entries;
        const pending = tail.filter((e) => {
          if (e.kind !== 'send-message') return false;
          const sm = e as {
            message?: { type?: string };
            formResolution?: unknown;
            respondedValue?: unknown;
            widgetDismissed?: boolean;
          };
          return (
            sm.message?.type === targetKind &&
            sm.formResolution == null &&
            sm.respondedValue == null &&
            !sm.widgetDismissed
          );
        });
        return { handled: true, value: { ok: true, items: pending } };
      }

case 'submitSecret':

case 'storeSecret': {
        const agentId = optStr(args, 'agentId', method);
        if (agentId) r.deps.auth.assertAgentAccess(auth, agentId);
        const entryId = optStr(args, 'entryId', method);
        const value = str(args, 'value', method);
        const secretName = optStr(args, 'name', method) ?? (entryId ? `credential-${entryId.slice(0, 8)}` : 'credential');
        upsertVaultSecret(r.deps.db, {
          userId: auth.user.id,
          name: secretName,
          value,
          scope: agentId ? 'agent' : 'global',
          agentId: agentId ?? null,
          envVarName: optStr(args, 'envVarName', method) ?? null,
        });
        if (agentId && entryId) {
          const entry = r.deps.db.getTranscriptEntry(agentId, entryId);
          if (!entry || entry.kind !== 'send-message') throw notFound(`entry not found: ${entryId}`);
          const updated = r.deps.db.updateTranscriptEntry(agentId, {
            ...entry,
            credentialResolution: { status: 'submitted', hasValue: value.length > 0, submittedAtMs: Date.now() },
          });
          r.deps.bus.publish('transcript', { type: 'updated', agentId, entry: updated }, { ownerUserId: auth.user.id, agentId });
        }
        return { handled: true, value: null };
      }

case 'uploadAttachmentChunk': {
        const agentId = str(args, 'agentId', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, agentId);
        const uploadId = str(args, 'uploadId', method, { min: 1 });
        const filename = str(args, 'filename', method, { min: 1 });
        const offset = optNum(args, 'offset', method);
        const totalSize = optNum(args, 'totalSize', method);
        const bytesBase64 = str(args, 'bytesBase64', method);
        if (offset === undefined) throw badRequest(`${method}: args.offset: must be number`);
        if (totalSize === undefined) throw badRequest(`${method}: args.totalSize: must be number`);
        return { handled: true, value: r.deps.attachments.uploadChunk({
          agentId,
          userId: auth.user.id,
          uploadId,
          filename,
          offset,
          totalSize,
          bytesBase64,
        }) };
      }

case 'uploadAttachment': {
        const agentId = str(args, 'agentId', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, agentId);
        const filename = str(args, 'filename', method, { min: 1 });
        const bytesBase64 = str(args, 'bytesBase64', method);
        return { handled: true, value: r.deps.attachments.uploadSingle(agentId, auth.user.id, filename, bytesBase64) };
      }

case 'readAttachmentChunk': {
        const agentId = str(args, 'agentId', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, agentId);
        const filePath = str(args, 'path', method, { min: 1 });
        const offset = optNum(args, 'offset', method) ?? 0;
        const length = optNum(args, 'length', method) ?? 65536;
        return { handled: true, value: r.deps.attachments.readChunk(agentId, filePath, offset, length) };
      }

case 'readAttachmentImage': {
        const filePath = str(args, 'path', method, { min: 1 });
        const cleaned = filePath.startsWith('file://') ? filePath.slice(7) : filePath;
        const explicitAgentId = optStr(args, 'agentId', method);
        const absCleaned = path.isAbsolute(cleaned)
          ? path.resolve(cleaned)
          : path.resolve(r.deps.db.agentsDir, cleaned);
        const realAgentsDir = fs.existsSync(r.deps.db.agentsDir)
          ? fs.realpathSync(r.deps.db.agentsDir)
          : path.resolve(r.deps.db.agentsDir);
        const relLogical = path.relative(r.deps.db.agentsDir, absCleaned);
        const relReal = path.relative(realAgentsDir, absCleaned);
        const pickedRel =
          relLogical && !relLogical.startsWith('..') && !path.isAbsolute(relLogical)
            ? relLogical
            : relReal && !relReal.startsWith('..') && !path.isAbsolute(relReal)
              ? relReal
              : '';
        const inferredAgentId = explicitAgentId ?? (pickedRel ? pickedRel.split(path.sep)[0] : undefined);
        if (!inferredAgentId) {
          throw forbidden('readAttachmentImage: cannot infer target agent');
        }
        r.deps.auth.assertAgentAccess(auth, inferredAgentId);
        const targetPath =
          !explicitAgentId && !path.isAbsolute(cleaned) && !filePath.startsWith('file://')
            ? absCleaned
            : filePath;
        return { handled: true, value: r.deps.attachments.readImageDataUrl(targetPath, false, inferredAgentId) };
      }

case 'readAttachmentText': {
        const agentId = str(args, 'agentId', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, agentId);
        const filePath = str(args, 'path', method, { min: 1 });
        const maxBytes = optNum(args, 'maxBytes', method) ?? 256 * 1024;
        return { handled: true, value: r.deps.attachments.readText(agentId, filePath, maxBytes) };
      }
    default:
      return null;
  }
}
