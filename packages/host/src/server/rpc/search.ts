import fs from 'node:fs';
import type { AuthContext } from '../../auth/service.js';
import type { HostDatabase } from '../../storage/db.js';
import { badRequest, forbidden, optBool, optNum, optStr, type Args } from '../../util/http.js';
import { AGENT_ID_RE } from '../../util/ids.js';
import type { RpcRouter } from '../rpc.js';

export function internalLocalApplicationRpc(r: RpcRouter, action: string, payload: Record<string, unknown>, auth: AuthContext): unknown {
  switch (action) {
    case 'rokbot.context.overview': {
      const agents = r.deps.db.listAgentRecordsForUser(auth.user.id, auth.user.role);
      return {
        ok: true,
        items: agents.map((a) => r.deps.kernel.inspectContext(a.id, false)),
      };
    }
    case 'rokbot.context.inspect': {
      const agentId = String(payload.agentId ?? '');
      if (!AGENT_ID_RE.test(agentId)) throw badRequest('invalid agentId');
      r.deps.auth.assertAgentAccess(auth, agentId);
      return r.deps.kernel.inspectContext(
        agentId,
        Boolean(payload.includeItems),
        typeof payload.category === 'string' ? payload.category : 'all',
        typeof payload.workerId === 'string' && payload.workerId.trim()
          ? { workerId: payload.workerId.trim() }
          : undefined,
      );
    }
    case 'rokbot.context.compact': {
      const agentId = String(payload.agentId ?? '');
      r.deps.auth.assertAgentAccess(auth, agentId);
      const rawScope = typeof payload.scope === 'string' ? payload.scope : 'main';
      const scope = rawScope === 'workers' || rawScope === 'all' ? rawScope : 'main';
      return r.deps.kernel.compactScopedContext(agentId, scope, {
        force: payload.force !== false,
        ...(typeof payload.resetIdleWorkers === 'boolean' ? { resetIdleWorkers: payload.resetIdleWorkers } : {}),
      });
    }
    case 'rokbot.context.slim': {
      const agentId = String(payload.agentId ?? '');
      r.deps.auth.assertAgentAccess(auth, agentId);
      return r.deps.kernel.slimLegacyContext(agentId, {
        ...(typeof payload.keepRecentMessages === 'number'
          ? { keepRecentMessages: payload.keepRecentMessages }
          : {}),
        ...(typeof payload.archiveToSubagentHistory === 'boolean'
          ? { archiveToSubagentHistory: payload.archiveToSubagentHistory }
          : {}),
      });
    }
    case 'rokbot.context.worker.compact': {
      const agentId = String(payload.agentId ?? '');
      const subagentId = String(payload.subagentId ?? '');
      if (!subagentId) throw badRequest('subagentId required');
      r.deps.auth.assertAgentAccess(auth, agentId);
      return r.deps.kernel.compactWorkerContext(agentId, subagentId);
    }
    case 'rokbot.context.worker.reset': {
      const agentId = String(payload.agentId ?? '');
      const subagentId = typeof payload.subagentId === 'string' && payload.subagentId.trim()
        ? payload.subagentId.trim()
        : undefined;
      r.deps.auth.assertAgentAccess(auth, agentId);
      return r.deps.kernel.resetWorkerContext(agentId, subagentId);
    }
    case 'rokbot.task-progress.list': {
      return {
        ok: true,
        items: r.deps.db.getTasksOverview(auth.user.id, auth.user.role),
      };
    }
    case 'rokbot.task-progress.get': {
      const agentId = String(payload.agentId ?? '');
      r.deps.auth.assertAgentAccess(auth, agentId);
      return { ok: true, snapshot: r.deps.db.getAgentProgressSnapshot(agentId) };
    }
    case 'rokbot.proactive.trigger': {
      const agentId = String(payload.agentId ?? '');
      r.deps.auth.assertAgentAccess(auth, agentId);
      const resolvedPrompt =
        (typeof payload.promptHint === 'string' && payload.promptHint.trim()) ||
        (typeof payload.hint === 'string' && payload.hint.trim()) ||
        (typeof payload.prompt === 'string' && payload.prompt.trim()) ||
        'Proactive check-in';
      void r.deps.kernel.runHiddenTurn(agentId, auth.user.id, resolvedPrompt, { role: 'parent' });
      return { ok: true, triggered: true };
    }
    default:
      return { ok: true, action };
  }
}

export function runSearchMessages(r: RpcRouter, args: Args, method: string, auth: AuthContext, includeAgentItems: boolean, beforeSeq?: number) {
  const query = (optStr(args, 'query', method) ?? '').trim();
  const agentId = optStr(args, 'agentId', method);
  const limit = Math.max(1, Math.min(200, optNum(args, 'limit', method) ?? 50));
  const cursorOffset = Math.max(0, Number(optStr(args, 'cursor', method) ?? '0') || 0);
  const includeBots = optBool(args, 'includeBots', method) ?? !agentId;

  if (!query) {
    return {
      ok: true,
      query: '',
      bots: [],
      matches: [],
      items: [],
      isComplete: true,
      coverage: { kind: 'complete' as const },
    };
  }

  if (optStr(args, 'viewAsUserId', method)?.trim()) {
    throw forbidden(`${method}: cross-tenant bot inspection is disabled to protect user privacy`);
  }
  const agents = agentId
    ? [r.deps.auth.assertAgentAccess(auth, agentId)]
    : r.deps.db.listAgentRecordsForUser(auth.user.id, auth.user.role);

  const lowerQ = query.toLowerCase();
  const bots = includeBots
    ? agents
        .filter(
          (ag) =>
            ag.name.toLowerCase().includes(lowerQ) ||
            ag.title.toLowerCase().includes(lowerQ) ||
            ag.description.toLowerCase().includes(lowerQ),
        )
        .map((ag) => ({
          agentId: ag.id,
          name: ag.name,
          title: ag.title,
          description: ag.description,
          avatarUrl:
            ag.avatarPath && fs.existsSync(ag.avatarPath)
              ? `/avatars/${encodeURIComponent(ag.id)}?v=${ag.avatarVersion}&sig=${r.deps.db.signAvatarUrl(ag.id, ag.avatarVersion)}`
              : null,
          avatarShape: ag.avatarShape,
          avatarColor: ag.avatarColor,
          avatarStyle: ag.avatarStyle ?? 'orb',
          isGroup: ag.isGroup,
          updatedAtMs: ag.updatedAtMs,
        }))
    : [];

  const { matches, nextCursor, scannedUntilMs, isComplete, nextBeforeSeq } = r.deps.db.searchTranscriptEntries({
    agents,
    query,
    limit,
    cursorOffset,
    beforeSeq,
    singleAgentId: agentId,
  });

  const botHits = includeAgentItems
    ? bots.map((b) => ({
        kind: 'agent' as const,
        agentId: b.agentId,
        agentName: b.name,
        snippet: b.name,
        timestamp: b.updatedAtMs,
        timestampMs: b.updatedAtMs,
      }))
    : [];

  const items = includeAgentItems ? [...botHits, ...matches].slice(0, limit) : matches;

  return {
    ok: true,
    query,
    bots,
    matches,
    items,
    isComplete,
    ...(nextBeforeSeq !== undefined ? { nextBeforeSeq } : {}),
    ...(nextCursor ? { nextCursor } : {}),
    coverage: {
      kind: nextCursor ? ('resumable' as const) : ('complete' as const),
      ...(scannedUntilMs !== undefined ? { scannedUntilMs } : {}),
      ...(nextCursor ? { continuation: nextCursor } : {}),
    },
  };
}

export function publishTaskUpdate(r: RpcRouter, ownerUserId: string, agentId: string, snapshot: ReturnType<HostDatabase['getAgentProgressSnapshot']>, slim: boolean): void {
  r.deps.bus.publish('task-progress', { agentId, snapshot }, { ownerUserId, agentId });
  r.deps.bus.publish('todos', { agentId, items: snapshot?.tasks ?? [] }, { ownerUserId, agentId });
  const updated = r.deps.db.getAgentRecord(agentId);
  if (updated) {
    r.deps.bus.publish(
      'agent-upserted',
      { activeAgentId: agentId, agent: r.deps.db.toAgentSummary(updated, slim) },
      { ownerUserId: updated.ownerUserId, agentId },
    );
  }
}
