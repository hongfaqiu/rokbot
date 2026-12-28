import path from 'node:path';
import type { TolerantTranscriptEntry } from '@rokbot/protocol';
import type { AgentRecord } from '../../storage/db.js';
import { HttpError } from '../../util/http.js';
import { uuid } from '../../util/ids.js';
import type { AutoReviewAppliedRule } from '../auto-review.js';
import { buildPendingToolBatch, parseParkedBatch, serializeParkedBatch, type ParkedToolBatch } from '../engine/index.js';
import type { PromptRole } from '../prompt-assembler.js';
import type { ToolCall } from '../providers/types.js';
import { formatFormSubmissionPrompt, formatWidgetSelectionPrompt } from '../widget-selection.js';
import { APPROVAL_CARD_TTL_MS, type ToolExecutionResult } from '../tools.js';
import type { AgentKernel } from '../kernel.js';

export function latestPendingApprovalEntryId(k: AgentKernel, agentId: string): string | null {
  if (!k.db.db.open) return null;
  const row = k.db.db
    .prepare(
      "SELECT entry_id FROM approvals WHERE agent_id = ? AND status = 'pending' ORDER BY created_at_ms DESC LIMIT 1",
    )
    .get(agentId) as { entry_id?: string } | undefined;
  return typeof row?.entry_id === 'string' && row.entry_id ? row.entry_id : null;
}

export function reconcileAwaitingApprovalFlag(k: AgentKernel, agentId: string): AgentRecord | null {
  const agent = k.db.getAgentRecord(agentId);
  if (!agent) return null;
  const pendingEntryId = k.latestPendingApprovalEntryId(agentId);
  const current = (agent.awaitingUserResponse ?? null) as { kind?: string; entryId?: string } | null;
  if (pendingEntryId) {
    if (current?.kind === 'approval' && current.entryId === pendingEntryId) return agent;
    return k.db.updateAgentFields(agentId, {
      awaitingUserResponse: { kind: 'approval', entryId: pendingEntryId },
    });
  }
  if (current?.kind === 'approval') {
    return k.db.updateAgentFields(agentId, { awaitingUserResponse: null });
  }
  return agent;
}

export function emitApprovalRequest(k: AgentKernel, params: {
    conv: AgentRecord;
    speaker: AgentRecord;
    userId: string;
    requestId: string;
    journalTurnId: string;
    tc: ToolCall;
    review: {
      approvalType: string;
      actionSignature: string;
      reason?: string;
      blockedEffect?: string;
      actionDescription?: string;
      proposedAllowRule?: string;
      proposedAllowRuleReplaces?: string;
      appliedRules?: AutoReviewAppliedRule[];
    };
    cardId?: string;
    now?: number;
    expiresAtMs?: number;
    author?: { id: string; name: string; kind: 'agent' };
    regeneratedFromEntryId?: string;
    parkedBatch?: ParkedToolBatch | null;
    subagentApproval?: { subagentId: string; subagentType: PromptRole; background: boolean };
    suppressVoiceNotice?: boolean;
  }): { cardId: string; approvalTargetId: string; expiresAtMs: number } {
  const { conv, speaker, tc, review } = params;
  const containerKey =
    review.approvalType === 'local-tool-permission' || review.approvalType === 'connector-grant'
      ? 'ask'
      : 'approval';
  // In group chats, route approval cards to the member's 1:1 DM (never let group approve risky actions)
  const routeToMemberDm = Boolean(conv.isGroup && speaker.id !== conv.id);
  const approvalTargetId = routeToMemberDm ? speaker.id : conv.id;
  const approvalTargetRec = routeToMemberDm
    ? (k.db.getAgentRecord(speaker.id) ?? conv)
    : conv;
  const now = params.now ?? Date.now();
  const cardId = params.cardId ?? `apr-${uuid().slice(0, 12)}`;
  const expiresAtMs = params.expiresAtMs ?? now + APPROVAL_CARD_TTL_MS;
  const reason = review.reason ?? String(tc.arguments.reason ?? '');
  const rawSubtitle = String(tc.arguments.subtitle ?? 'Requires approval');
  const scopedSubtitle = routeToMemberDm ? `[群聊「${conv.name}」] ${rawSubtitle}` : rawSubtitle;

  const cardEntry = k.db.appendTranscriptEntry(approvalTargetId, {
    kind: 'send-message',
    id: cardId,
    streaming: false,
    requestId: params.requestId,
    ...(params.regeneratedFromEntryId && !routeToMemberDm
      ? { regeneratedFromEntryId: params.regeneratedFromEntryId }
      : {}),
    ...(params.author && !routeToMemberDm ? { author: params.author } : {}),
    message: {
      type: review.approvalType,
      title: String(tc.arguments.title ?? `Approve ${tc.name}`),
      [containerKey]: {
        requestId: tc.id,
        toolName: String(tc.arguments.toolName ?? tc.name),
        title: String(tc.arguments.title ?? `Approve ${tc.name}`),
        subtitle: scopedSubtitle,
        command: String(tc.arguments.command ?? JSON.stringify(tc.arguments)),
        reason,
        status: 'pending',
        expiresAtMs,
        ...(routeToMemberDm ? { groupRoomId: conv.id, groupRoomName: conv.name } : {}),
        ...(review.blockedEffect ? { blockedEffect: review.blockedEffect } : {}),
        ...(review.actionDescription ? { actionDescription: review.actionDescription } : {}),
        ...(review.proposedAllowRule ? { proposedAllowRule: review.proposedAllowRule } : {}),
        ...(review.proposedAllowRuleReplaces
          ? { proposedAllowRuleReplaces: review.proposedAllowRuleReplaces }
          : {}),
        ...(review.appliedRules && review.appliedRules.length > 0
          ? { appliedRules: review.appliedRules }
          : {}),
      },
    },
    timestampMs: now,
  });
  const parkedBatch = params.parkedBatch ?? null;
  if (parkedBatch) {
    k.pendingBatches.park(approvalTargetId, cardId, parkedBatch);
  }
  k.db.db
    .prepare(
      `INSERT INTO approvals (id, agent_id, entry_id, approval_type, tool_name, action_signature, tool_args_json, status, expires_at_ms, created_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    )
    .run(
      uuid(),
      approvalTargetId,
      cardId,
      review.approvalType,
      tc.name,
      review.actionSignature,
      JSON.stringify({
        toolCallId: tc.id,
        toolName: tc.name,
        arguments: tc.arguments,
        requestId: params.requestId,
        journalTurnId: params.journalTurnId,
        userId: params.userId,
        speakerId: speaker.id,
        ...(routeToMemberDm ? { groupRoomId: conv.id, groupRoomName: conv.name } : {}),
        ...(parkedBatch ? { parkedBatch: serializeParkedBatch(parkedBatch) } : {}),
        ...(params.subagentApproval ? { subagentApproval: params.subagentApproval } : {}),
      }),
      expiresAtMs,
      now,
    );
  // Keep an existing pointer when another approval card of this target is still pending.
  const targetBeforeFlag = k.db.getAgentRecord(approvalTargetId);
  const waitingOn = (targetBeforeFlag?.awaitingUserResponse ?? null) as
    | { kind?: string; entryId?: string }
    | null;
  // A new approval card intentionally takes over awaitingUserResponse even when the parent is
  // waiting on a widget/user-form; only keep the pointer when it targets another pending approval card.
  const pointsToOtherPendingCard =
    waitingOn?.kind === 'approval' &&
    typeof waitingOn.entryId === 'string' &&
    waitingOn.entryId !== cardId &&
    Boolean(
      k.db.db
        .prepare("SELECT 1 AS one FROM approvals WHERE agent_id = ? AND entry_id = ? AND status = 'pending'")
        .get(approvalTargetId, waitingOn.entryId),
    );
  if (!pointsToOtherPendingCard) {
    k.db.updateAgentFields(approvalTargetId, {
      awaitingUserResponse: { kind: 'approval', entryId: cardId },
    });
  }
  k.approvalExpiry.schedule(approvalTargetId, cardId, expiresAtMs);
  k.bus.publish(
    'transcript',
    { type: 'appended', agentId: approvalTargetId, entry: cardEntry },
    { ownerUserId: approvalTargetRec.ownerUserId, agentId: approvalTargetId },
  );
  if (routeToMemberDm) {
    const noticeEntry = k.db.appendTranscriptEntry(conv.id, {
      kind: 'send-message',
      id: `apr-notice-${uuid().slice(0, 10)}`,
      streaming: false,
      requestId: params.requestId,
      ...(params.author ? { author: params.author } : {}),
      message: {
        type: 'text',
        content: '需要先获得你的批准才能继续（审批卡片已发送到我的 1:1 私聊窗口，批准后我会自动回到本群继续）。',
      },
      timestampMs: Date.now(),
    });
    k.bus.publish(
      'transcript',
      { type: 'appended', agentId: conv.id, entry: noticeEntry },
      { ownerUserId: conv.ownerUserId, agentId: conv.id },
    );
  }
  k.syncActiveProgress(approvalTargetId, { publish: true });
  k.emitWebhookEvent(approvalTargetId, 'approval.requested', {
    agentId: approvalTargetId,
    entryId: cardId,
    requestId: params.requestId,
    approvalType: review.approvalType,
    toolName: tc.name,
    reason,
    expiresAtMs,
    timestampMs: now,
    ...(routeToMemberDm ? { groupRoomId: conv.id, groupRoomName: conv.name } : {}),
  });
  const aprAct = k.db.createActivityItem({
    userId: approvalTargetRec.ownerUserId,
    agentId: approvalTargetId,
    kind: 'approval-needed',
    title: String(tc.arguments.title ?? `Approval needed: ${tc.name}`),
    body: reason || tc.name,
    payload: {
      entryId: cardId,
      requestId: params.requestId,
      approvalType: review.approvalType,
      toolName: tc.name,
      ...(routeToMemberDm ? { groupRoomId: conv.id } : {}),
    },
  });
  k.bus.publish(
    'activity-inbox',
    { action: 'created', itemId: aprAct.id, agentId: approvalTargetId },
    { ownerUserId: approvalTargetRec.ownerUserId, agentId: approvalTargetId },
  );
  const aprNotifId = uuid();
  const aprCreatedAt = new Date(now).toISOString();
  const aprTitle = String(tc.arguments.title ?? `${approvalTargetRec.name}: Approval needed`);
  const aprBody = reason || tc.name;
  const aprDeepLink = `rokbot-local://agent/${approvalTargetId}`;
  const hostNotifSettingsAppr = k.db.getHostSettings(approvalTargetRec.ownerUserId) as {
    notifications?: { isEnabled?: boolean };
  };
  if (hostNotifSettingsAppr?.notifications?.isEnabled !== false && approvalTargetRec.notifyOnUpdatesEnabled) {
    k.db.db
      .prepare(
        `INSERT INTO notifications (id, user_id, agent_id, type, title, body, deep_link, created_at_iso, created_at_ms)
         VALUES (?, ?, ?, 'attention', ?, ?, ?, ?, ?)`,
      )
      .run(
        aprNotifId,
        approvalTargetRec.ownerUserId,
        approvalTargetId,
        aprTitle,
        aprBody,
        aprDeepLink,
        aprCreatedAt,
        now,
      );
    k.bus.publishNotification(approvalTargetRec.ownerUserId, {
      id: aprNotifId,
      type: 'attention',
      agentId: approvalTargetId,
      title: aprTitle,
      body: aprBody,
      createdAt: aprCreatedAt,
      deepLink: aprDeepLink,
    });
    void k.push
      ?.dispatchToUserDevices(approvalTargetRec.ownerUserId, {
        title: aprTitle,
        body: aprBody,
        agentId: approvalTargetId,
        deepLink: aprDeepLink,
        notificationId: aprNotifId,
        type: 'attention',
        priority: 'high',
      })
      .catch(() => {});
  }
  if (!params.suppressVoiceNotice) {
    const voiceDispatchEntry =
      k.voiceDispatchedAgents.get(approvalTargetId) ?? k.voiceDispatchedAgents.get(conv.id);
    if (voiceDispatchEntry && Date.now() - voiceDispatchEntry.atMs <= 15 * 60_000) {
      try {
        k.onVoiceMainThreadNotice?.({
          agentId: approvalTargetId,
          userId: approvalTargetRec.ownerUserId,
          kind: 'approval-needed',
          summary: (rawSubtitle || tc.name).slice(0, 160),
        });
      } catch {
        // non-fatal voice notice
      }
    }
  }
  return { cardId, approvalTargetId, expiresAtMs };
}

export function subagentApprovalWaiterKey(k: AgentKernel, agentId: string, entryId: string): string {
  return `${agentId}\u0000${entryId}`;
}

export function cancelPendingSubagentApproval(k: AgentKernel, approvalTargetId: string, entryId: string, reason: string): void {
  const key = k.subagentApprovalWaiterKey(approvalTargetId, entryId);
  // `resolveApproval` claims the row and releases the waiter synchronously with no await in
  // between, so any waiter still present here has not been settled and must be released even if
  // the DB is closed or the row was already claimed externally (otherwise the worker hangs).
  const releaseWaiter = () => {
    const waiter = k.pendingSubagentApprovals.get(key);
    if (waiter) {
      k.pendingSubagentApprovals.delete(key);
      waiter.resolve('abort');
    }
  };
  if (!k.db.db.open) {
    releaseWaiter();
    return;
  }
  const now = Date.now();
  const claim = k.db.db
    .prepare(
      "UPDATE approvals SET status = 'expired', decision = 'expire', resolved_at_ms = ? WHERE agent_id = ? AND entry_id = ? AND status = 'pending'",
    )
    .run(now, approvalTargetId, entryId);
  if (claim.changes === 0) {
    releaseWaiter();
    return;
  }
  releaseWaiter();
  k.approvalExpiry.forget(approvalTargetId, entryId);
  const entry = k.db.getTranscriptEntry(approvalTargetId, entryId);
  if (entry && entry.kind === 'send-message') {
    const msg = ((entry as { message?: Record<string, unknown> }).message ?? {}) as Record<string, unknown>;
    const msgType = String(msg.type ?? 'auto-review-approval');
    const containerKey =
      msgType === 'local-tool-permission' || msgType === 'connector-grant'
        ? 'ask'
        : msgType === 'x-money-challenge'
          ? 'challenge'
          : msgType === 'credential-request'
            ? 'credentialRequest'
            : 'approval';
    const box = ((msg[containerKey] as Record<string, unknown> | undefined) ?? {}) as Record<string, unknown>;
    const existingReason = String(box.reason ?? '').trim();
    const nextMsg = {
      ...msg,
      [containerKey]: {
        ...box,
        status: 'expired',
        decisionAtMs: now,
        reason: existingReason ? `${existingReason} — ${reason}` : reason,
      },
    };
    const updated = k.db.updateTranscriptEntry(approvalTargetId, { ...entry, message: nextMsg });
    const agent = k.db.getAgentRecord(approvalTargetId);
    k.bus.publish(
      'transcript',
      { type: 'updated', agentId: approvalTargetId, entry: updated },
      { ownerUserId: agent?.ownerUserId, agentId: approvalTargetId },
    );
  }
  const reconciled = k.reconcileAwaitingApprovalFlag(approvalTargetId);
  const ownerId = reconciled?.ownerUserId ?? k.db.getAgentRecord(approvalTargetId)?.ownerUserId;
  if (ownerId) {
    const resolvedCount = k.db.resolveApprovalActivityItems(ownerId, approvalTargetId, entryId, 'expired');
    if (resolvedCount > 0) {
      k.bus.publish(
        'activity-inbox',
        { action: 'resolved', agentId: approvalTargetId, entryId },
        { ownerUserId: ownerId, agentId: approvalTargetId },
      );
    }
  }
  k.syncActiveProgress(approvalTargetId, { publish: true });
}

export async function resolveApproval(k: AgentKernel, params: {
    agentId: string;
    entryId: string;
    /**
     * `expire` is the Host's own sweeper settling a card whose lifetime ran out. The RPC keeps
     * accepting the four user decisions only.
     */
    decision: 'allow' | 'allow-once' | 'deny' | 'always' | 'expire';
  }): Promise<void> {
  const entry = k.db.getTranscriptEntry(params.agentId, params.entryId);
  if (!entry || entry.kind !== 'send-message') {
    throw new HttpError(404, `approval entry not found: ${params.entryId}`);
  }
  const msg = ((entry as { message?: Record<string, unknown> }).message ?? {}) as Record<string, unknown>;
  const msgType = String(msg.type ?? 'auto-review-approval');
  const containerKey =
    msgType === 'local-tool-permission' || msgType === 'connector-grant'
      ? 'ask'
      : msgType === 'x-money-challenge'
        ? 'challenge'
        : msgType === 'credential-request'
          ? 'credentialRequest'
          : 'approval';
  const box = ((msg[containerKey] as Record<string, unknown> | undefined) ?? {}) as Record<string, unknown>;
  if (box.status && box.status !== 'pending') {
    return;
  }
  const expiresAtMs = typeof box.expiresAtMs === 'number' ? box.expiresAtMs : undefined;
  const now = Date.now();
  if (params.decision === 'expire' && (expiresAtMs === undefined || now < expiresAtMs)) {
    return;
  }

  const expired = params.decision === 'expire' || (expiresAtMs !== undefined && now >= expiresAtMs);
  const status = expired
    ? 'expired'
    : params.decision === 'deny'
      ? 'denied'
      : params.decision === 'always'
        ? 'always-allowed'
        : 'approved';

  const aprRow = k.db.db
    .prepare('SELECT action_signature, tool_name, tool_args_json, status FROM approvals WHERE agent_id = ? AND entry_id = ?')
    .get(params.agentId, params.entryId) as
    | { action_signature?: string; tool_name?: string; tool_args_json?: string; status?: string }
    | undefined;
  if (aprRow && aprRow.status && aprRow.status !== 'pending') {
    return;
  }

  let stored: {
    toolCallId?: string;
    toolName?: string;
    arguments?: Record<string, unknown>;
    requestId?: string;
    journalTurnId?: string;
    userId?: string;
    speakerId?: string;
    groupRoomId?: string;
    groupRoomName?: string;
    parkedBatch?: unknown;
    subagentApproval?: { subagentId?: string; subagentType?: string; background?: boolean } | true;
    workerApproval?: boolean;
  } | null = null;
  if (aprRow?.tool_args_json) {
    try {
      stored = JSON.parse(aprRow.tool_args_json) as {
        toolCallId?: string;
        toolName?: string;
        arguments?: Record<string, unknown>;
        requestId?: string;
        journalTurnId?: string;
        userId?: string;
        speakerId?: string;
        groupRoomId?: string;
        groupRoomName?: string;
        parkedBatch?: unknown;
        subagentApproval?: { subagentId?: string; subagentType?: string; background?: boolean } | true;
        workerApproval?: boolean;
      };
    } catch {
      stored = null;
    }
  }
  // Subagent approval cards are settled by waking the suspended worker (if this Host still has it),
  // or by safely closing the card when the worker is gone (e.g. after a Host restart). Neither path
  // executes the tool inside resolveApproval nor wakes a follow-up parent turn, so resolve the
  // final status before any DB/transcript/activity-inbox write happens exactly once.
  const waiterKey = k.subagentApprovalWaiterKey(params.agentId, params.entryId);
  const subWaiter = k.pendingSubagentApprovals.get(waiterKey);
  const isSubagentApproval = Boolean(stored?.subagentApproval || stored?.workerApproval);
  const isOrphanSubagentAllow = isSubagentApproval && !subWaiter && !expired && params.decision !== 'deny';
  const effectiveStatus = isOrphanSubagentAllow ? 'expired' : status;
  const effectiveDecision = isOrphanSubagentAllow ? 'expire' : params.decision;
  const orphanReason = 'Subagent session ended before approval was resolved';

  if (aprRow) {
    const claim = k.db.db
      .prepare("UPDATE approvals SET status = ?, decision = ?, resolved_at_ms = ? WHERE agent_id = ? AND entry_id = ? AND status = 'pending'")
      .run(effectiveStatus, effectiveDecision, now, params.agentId, params.entryId);
    if (claim.changes === 0) return;
    if (effectiveStatus === 'always-allowed') {
      const sig = aprRow.action_signature ?? `${String(box.toolName ?? 'box_exec')}:${String(box.command ?? '')}`;
      k.tools.recordAlwaysAllow(params.agentId, params.entryId, msgType, sig);
    }
  } else if (effectiveStatus === 'always-allowed') {
    const sig = `${String(box.toolName ?? 'box_exec')}:${String(box.command ?? '')}`;
    k.tools.recordAlwaysAllow(params.agentId, params.entryId, msgType, sig);
  }

  const updatedMsg = {
    ...msg,
    [containerKey]: {
      ...box,
      status: effectiveStatus,
      decisionAtMs: now,
      ...(isOrphanSubagentAllow
        ? {
            reason: `${String(box.reason ?? '').trim() ? `${String(box.reason)} — ` : ''}${orphanReason}`,
          }
        : {}),
    },
  };
  const updated = k.db.updateTranscriptEntry(params.agentId, {
    ...entry,
    message: updatedMsg,
  });
  k.approvalExpiry.forget(params.agentId, params.entryId);

  const prevAgent = k.db.getAgentRecord(params.agentId);
  // Backfill the flag to another still-pending approval card, or clear it after the last one.
  const agent = k.reconcileAwaitingApprovalFlag(params.agentId) ?? prevAgent;
  k.bus.publish(
    'transcript',
    { type: 'updated', agentId: params.agentId, entry: updated },
    { ownerUserId: agent?.ownerUserId, agentId: params.agentId },
  );
  const resolvedOwnerId = agent?.ownerUserId ?? prevAgent?.ownerUserId;
  if (resolvedOwnerId) {
    const resolvedActCount = k.db.resolveApprovalActivityItems(
      resolvedOwnerId,
      params.agentId,
      params.entryId,
      effectiveStatus,
    );
    if (resolvedActCount > 0) {
      k.bus.publish(
        'activity-inbox',
        { action: 'resolved', agentId: params.agentId, entryId: params.entryId },
        { ownerUserId: resolvedOwnerId, agentId: params.agentId },
      );
    }
  }

  if (subWaiter || isSubagentApproval) {
    if (subWaiter) {
      k.pendingSubagentApprovals.delete(waiterKey);
      subWaiter.resolve(expired ? 'expire' : params.decision);
    }
    k.syncActiveProgress(params.agentId, { publish: true });
    return;
  }
  k.syncActiveProgress(params.agentId, { publish: true });

  const realToolName = stored?.toolName ?? aprRow?.tool_name ?? (typeof box.toolName === 'string' ? box.toolName : undefined);
  const tcId = stored?.toolCallId ?? `tc-${uuid().slice(0, 8)}`;
  const tcArgs = stored?.arguments ?? {};
  const reqId = stored?.requestId ?? `req-${uuid().slice(0, 12)}`;
  const journalTurnId = stored?.journalTurnId ?? reqId;
  const userId = stored?.userId ?? agent?.ownerUserId ?? prevAgent?.ownerUserId ?? '';
  const speakerId = stored?.speakerId ?? params.agentId;
  const parkedBatch: ParkedToolBatch | null =
    k.pendingBatches.consume(params.agentId, params.entryId) ?? parseParkedBatch(stored?.parkedBatch);

  let shouldResumeTurn = false;
  let approvedToolSummary = '';

  if (!expired && (params.decision === 'allow' || params.decision === 'allow-once' || params.decision === 'always') && agent) {
    if (realToolName && realToolName !== 'request_approval') {
      const tcEntry = k.db.appendTranscriptEntry(params.agentId, {
        kind: 'tool-call',
        id: `tc-${uuid().slice(0, 12)}`,
        toolCallId: tcId,
        name: realToolName,
        input: tcArgs,
        status: 'running',
        requestId: reqId,
        timestampMs: Date.now(),
      });
      k.bus.publish('transcript', { type: 'appended', agentId: params.agentId, entry: tcEntry }, { ownerUserId: agent.ownerUserId, agentId: params.agentId });

      let execRes: ToolExecutionResult;
      try {
        const jRes = await k.toolJournal.run<ToolExecutionResult>({
          conversationId: params.agentId,
          turnId: journalTurnId,
          toolCallId: tcId,
          toolName: realToolName,
          args: tcArgs,
          execute: () =>
            k.tools.execute(speakerId, userId, realToolName, tcArgs, {
              conversationAgentId: params.agentId,
              requestId: reqId,
              hostApproved: true,
            }),
        });
        execRes =
          jRes.status === 'unknown'
            ? {
                output: {
                  error: jRes.value.message,
                  executionStatus: 'unknown',
                  automaticReplayBlocked: true,
                },
                isError: true,
              }
            : jRes.value;
      } catch (err) {
        execRes = {
          output: { error: err instanceof Error ? err.message : String(err) },
          isError: true,
        };
      }
      try {
        const rawOut = typeof execRes.output === 'string' ? execRes.output : JSON.stringify(execRes.output ?? {});
        approvedToolSummary = rawOut.length > 1500 ? `${rawOut.slice(0, 1500)}...[truncated]` : rawOut;
      } catch {
        approvedToolSummary = '';
      }

      const tcDone = k.db.updateTranscriptEntry(params.agentId, {
        ...tcEntry,
        status: execRes.isError ? 'error' : 'done',
      });
      k.bus.publish('transcript', { type: 'updated', agentId: params.agentId, entry: tcDone }, { ownerUserId: agent.ownerUserId, agentId: params.agentId });

      const trEntry = k.db.appendTranscriptEntry(params.agentId, {
        kind: 'tool-result',
        id: `tr-${uuid().slice(0, 12)}`,
        toolCallId: tcId,
        output: execRes.output as Record<string, unknown>,
        isError: Boolean(execRes.isError),
        requestId: reqId,
        timestampMs: Date.now(),
      });
      k.bus.publish('transcript', { type: 'appended', agentId: params.agentId, entry: trEntry }, { ownerUserId: agent.ownerUserId, agentId: params.agentId });

      await k.publishToolArtifacts(params.agentId, agent.ownerUserId, reqId, execRes);
    } else {
      const actionName = String(box.toolName ?? 'box_exec');
      const tcEntry = k.db.appendTranscriptEntry(params.agentId, {
        kind: 'tool-call',
        id: `tc-${uuid().slice(0, 12)}`,
        toolCallId: tcId,
        name: actionName,
        input: { command: box.command },
        status: 'done',
        requestId: reqId,
        timestampMs: Date.now(),
      });
      k.bus.publish('transcript', { type: 'appended', agentId: params.agentId, entry: tcEntry }, { ownerUserId: agent.ownerUserId, agentId: params.agentId });
      const trEntry = k.db.appendTranscriptEntry(params.agentId, {
        kind: 'tool-result',
        id: `tr-${uuid().slice(0, 12)}`,
        toolCallId: tcId,
        output: { approved: true, decision: params.decision, command: box.command ?? null },
        isError: false,
        requestId: reqId,
        timestampMs: Date.now(),
      });
      k.bus.publish('transcript', { type: 'appended', agentId: params.agentId, entry: trEntry }, { ownerUserId: agent.ownerUserId, agentId: params.agentId });
    }
    shouldResumeTurn = true;
  } else if (!expired && params.decision === 'deny' && agent) {
    const deniedToolName = realToolName || String(box.toolName ?? 'tool');
    const tcEntry = k.db.appendTranscriptEntry(params.agentId, {
      kind: 'tool-call',
      id: `tc-${uuid().slice(0, 12)}`,
      toolCallId: tcId,
      name: deniedToolName,
      input: tcArgs,
      status: 'error',
      requestId: reqId,
      timestampMs: Date.now(),
    });
    k.bus.publish('transcript', { type: 'appended', agentId: params.agentId, entry: tcEntry }, { ownerUserId: agent.ownerUserId, agentId: params.agentId });
    const trEntry = k.db.appendTranscriptEntry(params.agentId, {
      kind: 'tool-result',
      id: `tr-${uuid().slice(0, 12)}`,
      toolCallId: tcId,
      output: { error: 'User denied approval', denied: true, decision: 'deny' },
      isError: true,
      requestId: reqId,
      timestampMs: Date.now(),
    });
    k.bus.publish('transcript', { type: 'appended', agentId: params.agentId, entry: trEntry }, { ownerUserId: agent.ownerUserId, agentId: params.agentId });
    shouldResumeTurn = true;
  }

  if (
    agent &&
    shouldResumeTurn &&
    !expired &&
    params.decision !== 'deny' &&
    parkedBatch &&
    parkedBatch.remainingCalls.length > 0
  ) {
    // Execute any remaining sibling tool calls from the paused assistant turn in strict order.
    for (let idx = 0; idx < parkedBatch.remainingCalls.length; idx++) {
      const sibling = parkedBatch.remainingCalls[idx]!;
      const siblingReview = k.tools.checkAutoReview(
        parkedBatch.speakerId,
        parkedBatch.userId,
        sibling.outerToolName,
        sibling.arguments,
        parkedBatch.requestId,
      );
      if (siblingReview.blocked) {
        const tcEntry = k.db.appendTranscriptEntry(params.agentId, {
          kind: 'tool-call',
          id: `tc-${uuid().slice(0, 12)}`,
          toolCallId: sibling.toolCallId,
          name: sibling.outerToolName,
          input: sibling.arguments,
          status: 'error',
          requestId: parkedBatch.requestId,
          timestampMs: Date.now(),
        });
        const trEntry = k.db.appendTranscriptEntry(params.agentId, {
          kind: 'tool-result',
          id: `tr-${uuid().slice(0, 12)}`,
          toolCallId: sibling.toolCallId,
          output: { error: siblingReview.reason ?? 'Blocked' },
          isError: true,
          requestId: parkedBatch.requestId,
          timestampMs: Date.now(),
        });
        k.bus.publish('transcript', { type: 'appended', agentId: params.agentId, entry: tcEntry }, { ownerUserId: agent.ownerUserId, agentId: params.agentId });
        k.bus.publish('transcript', { type: 'appended', agentId: params.agentId, entry: trEntry }, { ownerUserId: agent.ownerUserId, agentId: params.agentId });
        continue;
      }
      if (siblingReview.required) {
        const nextNow = Date.now();
        const nextExpiresAtMs = nextNow + APPROVAL_CARD_TTL_MS;
        const nextCardId = `apr-${uuid().slice(0, 12)}`;
        const nextType = siblingReview.approvalType;
        const nextKey = nextType === 'local-tool-permission' || nextType === 'connector-grant' ? 'ask' : 'approval';
        const rest = parkedBatch.remainingCalls.slice(idx + 1).map((c) => ({
          id: c.toolCallId,
          name: c.outerToolName,
          arguments: c.arguments,
        }));
        const nextParked =
          rest.length > 0
            ? buildPendingToolBatch({
                requestId: parkedBatch.requestId,
                speakerId: parkedBatch.speakerId,
                userId: parkedBatch.userId,
                pausedToolCallId: sibling.toolCallId,
                remainingToolCalls: rest,
                startIndex: sibling.index + 1,
              })
            : null;
        if (nextParked) {
          k.pendingBatches.park(params.agentId, nextCardId, nextParked);
        }
        const nextCardEntry = k.db.appendTranscriptEntry(params.agentId, {
          kind: 'send-message',
          id: nextCardId,
          streaming: false,
          requestId: parkedBatch.requestId,
          message: {
            type: nextType,
            title: String(sibling.arguments.title ?? `Approve ${sibling.outerToolName}`),
            [nextKey]: {
              requestId: sibling.toolCallId,
              toolName: String(sibling.arguments.toolName ?? sibling.outerToolName),
              title: String(sibling.arguments.title ?? `Approve ${sibling.outerToolName}`),
              subtitle: String(sibling.arguments.subtitle ?? 'Requires approval'),
              command: String(sibling.arguments.command ?? JSON.stringify(sibling.arguments)),
              reason: siblingReview.reason ?? String(sibling.arguments.reason ?? ''),
              status: 'pending',
              expiresAtMs: nextExpiresAtMs,
            },
          },
          timestampMs: nextNow,
        });
        k.db.db
          .prepare(
            `INSERT INTO approvals (id, agent_id, entry_id, approval_type, tool_name, action_signature, tool_args_json, status, expires_at_ms, created_at_ms)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
          )
          .run(
            uuid(),
            params.agentId,
            nextCardId,
            nextType,
            sibling.outerToolName,
            siblingReview.actionSignature,
            JSON.stringify({
              toolCallId: sibling.toolCallId,
              toolName: sibling.outerToolName,
              arguments: sibling.arguments,
              requestId: parkedBatch.requestId,
              userId: parkedBatch.userId,
              speakerId: parkedBatch.speakerId,
              ...(stored?.groupRoomId ? { groupRoomId: stored.groupRoomId, groupRoomName: stored.groupRoomName } : {}),
              ...(nextParked ? { parkedBatch: serializeParkedBatch(nextParked) } : {}),
            }),
            nextExpiresAtMs,
            nextNow,
          );
        k.db.updateAgentFields(params.agentId, {
          awaitingUserResponse: { kind: 'approval', entryId: nextCardId },
        });
        k.approvalExpiry.schedule(params.agentId, nextCardId, nextExpiresAtMs);
        k.bus.publish('transcript', { type: 'appended', agentId: params.agentId, entry: nextCardEntry }, { ownerUserId: agent.ownerUserId, agentId: params.agentId });
        shouldResumeTurn = false;
        break;
      }

      const tcEntry = k.db.appendTranscriptEntry(params.agentId, {
        kind: 'tool-call',
        id: `tc-${uuid().slice(0, 12)}`,
        toolCallId: sibling.toolCallId,
        name: sibling.outerToolName,
        input: sibling.arguments,
        status: 'running',
        requestId: parkedBatch.requestId,
        timestampMs: Date.now(),
      });
      k.bus.publish('transcript', { type: 'appended', agentId: params.agentId, entry: tcEntry }, { ownerUserId: agent.ownerUserId, agentId: params.agentId });
      let execRes: ToolExecutionResult;
      try {
        execRes = await k.tools.execute(
          parkedBatch.speakerId,
          parkedBatch.userId,
          sibling.outerToolName,
          sibling.arguments,
          {
            conversationAgentId: params.agentId,
            requestId: parkedBatch.requestId,
            hostApproved: true,
          },
        );
      } catch (err) {
        execRes = {
          output: { error: err instanceof Error ? err.message : String(err) },
          isError: true,
        };
      }
      const tcDone = k.db.updateTranscriptEntry(params.agentId, {
        ...tcEntry,
        status: execRes.isError ? 'error' : 'done',
      });
      k.bus.publish('transcript', { type: 'updated', agentId: params.agentId, entry: tcDone }, { ownerUserId: agent.ownerUserId, agentId: params.agentId });
      const trEntry = k.db.appendTranscriptEntry(params.agentId, {
        kind: 'tool-result',
        id: `tr-${uuid().slice(0, 12)}`,
        toolCallId: sibling.toolCallId,
        output: execRes.output as Record<string, unknown>,
        isError: Boolean(execRes.isError),
        requestId: parkedBatch.requestId,
        timestampMs: Date.now(),
      });
      k.bus.publish('transcript', { type: 'appended', agentId: params.agentId, entry: trEntry }, { ownerUserId: agent.ownerUserId, agentId: params.agentId });
      await k.publishToolArtifacts(params.agentId, agent.ownerUserId, parkedBatch.requestId, execRes);
    }
  }

  if (agent) {
    const latestAgent = k.db.getAgentRecord(params.agentId) ?? agent;
    k.bus.publish(
      'agent-upserted',
      { activeAgentId: params.agentId, agent: k.db.toAgentSummary(latestAgent, false) },
      { ownerUserId: latestAgent.ownerUserId, agentId: params.agentId },
    );
    if (shouldResumeTurn) {
      const originGroupId = stored?.groupRoomId;
      const originGroup = originGroupId ? k.db.getAgentRecord(originGroupId) : null;
      const memberRec = k.db.getAgentRecord(speakerId);
      // The group has its own queue: a busy 1:1 chat does not hold the work back.
      if (originGroup && originGroup.isGroup && memberRec) {
        const decisionLabel = params.decision === 'deny' ? 'denied' : 'approved';
        const outClause = approvedToolSummary ? `\n\nTool output summary:\n${approvedToolSummary}` : '';
        const resumeHint = `[Group room resume after 1:1 approval] Your pending action (${realToolName ?? 'tool'}) was ${decisionLabel} by the user in your 1:1 DM.${outClause}\n\nContinue and post the outcome directly in this group chat "${originGroup.name}".`;
        void k.runHiddenTurn(originGroup.id, userId, resumeHint, { role: 'parent', groupSpeakerIds: [speakerId] });
      } else {
        k.runFollowUpTurn(params.agentId, userId, '');
      }
    }
  }
}

export function resumeAfterCard(k: AgentKernel, agent: AgentRecord, card: TolerantTranscriptEntry, promptText: string): void {
  const authorId = (card as { author?: { id?: string } }).author?.id;
  const sm = card as { message?: { widget?: { groupRoomId?: string }; form?: { groupRoomId?: string } } };
  const originGroupId = sm.message?.widget?.groupRoomId ?? sm.message?.form?.groupRoomId;
  if (originGroupId && !agent.isGroup) {
    k.runFollowUpTurn(originGroupId, agent.ownerUserId, promptText, { groupSpeakerIds: [agent.id] });
    return;
  }
  if (agent.isGroup && authorId) {
    k.runFollowUpTurn(agent.id, agent.ownerUserId, promptText, { groupSpeakerIds: [authorId] });
  } else if (!k.activeAborts.has(agent.id) && !k.queues.has(agent.id)) {
    k.runFollowUpTurn(agent.id, agent.ownerUserId, promptText);
  }
}

export function submitUserForm(k: AgentKernel, agentId: string, entryId: string, values: Record<string, unknown>): void {
  const entry = k.db.getTranscriptEntry(agentId, entryId);
  if (!entry || entry.kind !== 'send-message') throw new HttpError(404, `form entry not found: ${entryId}`);
  const prevResolution = (entry as { formResolution?: { status?: string } | null }).formResolution;
  const wasDismissed =
    prevResolution?.status === 'dismissed' || Boolean((entry as { widgetDismissed?: boolean }).widgetDismissed);
  const prevRespondedVal = (entry as { respondedValue?: unknown }).respondedValue;
  const wasResponded = prevResolution != null || (prevRespondedVal !== null && prevRespondedVal !== undefined);
  const updated = k.db.updateTranscriptEntry(agentId, {
    ...entry,
    formResolution: { status: 'submitted', values, submittedAtMs: Date.now() },
  });
  k.pendingBatches.consume(agentId, entryId);
  const pendingApprovalEntryId = k.latestPendingApprovalEntryId(agentId);
  const agent = k.db.updateAgentFields(agentId, {
    awaitingUserResponse: pendingApprovalEntryId
      ? { kind: 'approval', entryId: pendingApprovalEntryId }
      : null,
  });
  k.bus.publish('transcript', { type: 'updated', agentId, entry: updated }, { ownerUserId: agent?.ownerUserId, agentId });
  if (agent) {
    k.bus.publish('agent-upserted', { activeAgentId: agentId, agent: k.db.toAgentSummary(agent, false) }, { ownerUserId: agent.ownerUserId, agentId });
    const mcpAskId = (entry as { message?: { mcpAskId?: unknown } }).message?.mcpAskId;
    if (typeof mcpAskId === 'string' && mcpAskId.trim()) {
      if (!wasDismissed && !wasResponded) {
        k.onMcpQuestionResolution?.(mcpAskId.trim(), { status: 'answered', values });
      }
      return;
    }
    if (!wasDismissed && !wasResponded) {
      const sm = entry as { message?: { form?: Record<string, unknown>; widget?: Record<string, unknown> } };
      const card = sm.message?.form ?? sm.message?.widget ?? (sm.message as Record<string, unknown> | undefined);
      k.resumeAfterCard(agent, entry, formatFormSubmissionPrompt(card, values));
    }
  }
}

export function dismissUserForm(k: AgentKernel, agentId: string, entryId: string): void {
  const entry = k.db.getTranscriptEntry(agentId, entryId);
  if (!entry || entry.kind !== 'send-message') throw new HttpError(404, `form entry not found: ${entryId}`);
  const prevResolution = (entry as { formResolution?: { status?: string } | null }).formResolution;
  const wasDismissed =
    prevResolution?.status === 'dismissed' || Boolean((entry as { widgetDismissed?: boolean }).widgetDismissed);
  const prevRespondedVal = (entry as { respondedValue?: unknown }).respondedValue;
  const wasResponded = prevResolution != null || (prevRespondedVal !== null && prevRespondedVal !== undefined);
  const prevAgent = k.db.getAgentRecord(agentId);
  const awaitingEntryId = (prevAgent?.awaitingUserResponse as { entryId?: string } | null)?.entryId;

  const updated = k.db.updateTranscriptEntry(agentId, {
    ...entry,
    formResolution: { status: 'dismissed', dismissedAtMs: Date.now() },
  });
  k.pendingBatches.consume(agentId, entryId);
  const pendingApprovalEntryId = k.latestPendingApprovalEntryId(agentId);
  const agent = k.db.updateAgentFields(agentId, {
    awaitingUserResponse: pendingApprovalEntryId
      ? { kind: 'approval', entryId: pendingApprovalEntryId }
      : null,
  });
  k.bus.publish('transcript', { type: 'updated', agentId, entry: updated }, { ownerUserId: agent?.ownerUserId, agentId });
  if (agent) {
    k.bus.publish('agent-upserted', { activeAgentId: agentId, agent: k.db.toAgentSummary(agent, false) }, { ownerUserId: agent.ownerUserId, agentId });
    const mcpAskId = (entry as { message?: { mcpAskId?: unknown } }).message?.mcpAskId;
    if (typeof mcpAskId === 'string' && mcpAskId.trim()) {
      if (!wasDismissed && !wasResponded) {
        k.onMcpQuestionResolution?.(mcpAskId.trim(), { status: 'dismissed' });
      }
      return;
    }
    if (!wasDismissed && !wasResponded && awaitingEntryId === entryId) {
      k.resumeAfterCard(agent, entry, '[User dismissed selection card]');
    }
  }
}

export function respondToWidget(k: AgentKernel, agentId: string, entryId: string, value: unknown): void {
  const entry = k.db.getTranscriptEntry(agentId, entryId);
  if (!entry || entry.kind !== 'send-message') throw new HttpError(404, `widget entry not found: ${entryId}`);
  const wasDismissed = Boolean((entry as { widgetDismissed?: boolean }).widgetDismissed);
  const prevVal = (entry as { respondedValue?: unknown }).respondedValue;
  const wasResponded = prevVal !== null && prevVal !== undefined;
  const updated = k.db.updateTranscriptEntry(agentId, {
    ...entry,
    respondedValue: value,
  });
  k.pendingBatches.consume(agentId, entryId);
  const pendingApprovalEntryId = k.latestPendingApprovalEntryId(agentId);
  const agent = k.db.updateAgentFields(agentId, {
    awaitingUserResponse: pendingApprovalEntryId
      ? { kind: 'approval', entryId: pendingApprovalEntryId }
      : null,
  });
  k.bus.publish('transcript', { type: 'updated', agentId, entry: updated }, { ownerUserId: agent?.ownerUserId, agentId });
  if (agent) {
    k.bus.publish('agent-upserted', { activeAgentId: agentId, agent: k.db.toAgentSummary(agent, false) }, { ownerUserId: agent.ownerUserId, agentId });
    if (
      !wasDismissed &&
      !wasResponded &&
      value !== null &&
      value !== undefined
    ) {
      const sm = entry as { message?: { widget?: Record<string, unknown>; form?: Record<string, unknown> } };
      const card = sm.message?.widget ?? sm.message?.form ?? (sm.message as Record<string, unknown> | undefined);
      k.resumeAfterCard(agent, entry, formatWidgetSelectionPrompt(card, value));
    }
  }
}

export function dismissWidget(k: AgentKernel, agentId: string, entryId: string): void {
  const entry = k.db.getTranscriptEntry(agentId, entryId);
  if (!entry || entry.kind !== 'send-message') throw new HttpError(404, `widget entry not found: ${entryId}`);
  const wasDismissed = Boolean((entry as { widgetDismissed?: boolean }).widgetDismissed);
  const prevVal = (entry as { respondedValue?: unknown }).respondedValue;
  const wasResponded = prevVal !== null && prevVal !== undefined;
  const prevAgent = k.db.getAgentRecord(agentId);
  const awaitingEntryId = (prevAgent?.awaitingUserResponse as { entryId?: string } | null)?.entryId;

  const updated = k.db.updateTranscriptEntry(agentId, {
    ...entry,
    widgetDismissed: true,
  });
  k.pendingBatches.consume(agentId, entryId);
  const pendingApprovalEntryId = k.latestPendingApprovalEntryId(agentId);
  const agent = k.db.updateAgentFields(agentId, {
    awaitingUserResponse: pendingApprovalEntryId
      ? { kind: 'approval', entryId: pendingApprovalEntryId }
      : null,
  });
  k.bus.publish('transcript', { type: 'updated', agentId, entry: updated }, { ownerUserId: agent?.ownerUserId, agentId });
  if (agent) {
    k.bus.publish('agent-upserted', { activeAgentId: agentId, agent: k.db.toAgentSummary(agent, false) }, { ownerUserId: agent.ownerUserId, agentId });
    const mcpAskId = (entry as { message?: { mcpAskId?: unknown } }).message?.mcpAskId;
    if (typeof mcpAskId === 'string' && mcpAskId.trim()) {
      if (!wasDismissed && !wasResponded) {
        k.onMcpQuestionResolution?.(mcpAskId.trim(), { status: 'dismissed' });
      }
      return;
    }
    if (!wasDismissed && !wasResponded && awaitingEntryId === entryId) {
      k.resumeAfterCard(agent, entry, '[User dismissed selection card]');
    }
  }
}
