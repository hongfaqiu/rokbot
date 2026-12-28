import fs from 'node:fs';
import path from 'node:path';
import { isSubPathOrSame, resolveLongestExistingRealPath } from '../../box/host-local-box.js';
import { normalizeAvatarStyle, type AgentRecord } from '../../storage/db.js';
import { uuid } from '../../util/ids.js';
import { BackgroundJobManager, formatCompactWorkerWakeupDetail, formatSemanticToolStep, IdleCompactionScheduler, SubagentRuntime, summarizeTaskIntent } from '../engine/index.js';
import { hasMicroCompactableBloat, microCompactTranscript } from '../engine/micro-compaction.js';
import { evaluateProactiveDecisionGate } from '../proactive.js';
import { stripThinkTagBlocks } from '../providers/think-tag-filter.js';
import { ToolRunner } from '../tools.js';
import { BackgroundWorkWatchdog, describeInterruptedWork } from '../turn-continuity.js';
import type { AgentKernel } from '../kernel.js';
import { KERNEL_ORGANIC_SHAPES, KERNEL_ORGANIC_COLORS, kernelNameHash } from './helpers.js';

export function createKernelIdleCompaction(k: AgentKernel): IdleCompactionScheduler {
  const idleTtlEnvRaw = Number(process.env.ROKBOT_IDLE_COMPACTION_TTL_MS ?? '');
  const idleTtlOverrideMs =
    Number.isFinite(idleTtlEnvRaw) && idleTtlEnvRaw > 0 ? Math.max(1_000, Math.floor(idleTtlEnvRaw)) : null;
  const idlePollEnvRaw = Number(process.env.ROKBOT_IDLE_COMPACTION_POLL_MS ?? '');
  const idlePollOverrideMs =
    Number.isFinite(idlePollEnvRaw) && idlePollEnvRaw > 0 ? Math.max(250, Math.floor(idlePollEnvRaw)) : null;
  return new IdleCompactionScheduler(
      {
        isRunning: (agentId) => k.activeAborts.has(agentId) || k.queues.has(agentId),
        getContextWindowTokens: (agentId) =>
          k.router.resolveCandidates(agentId)[0]?.contextWindowTokens ?? 128_000,
        getMinIdleMs: (agentId) => {
          if (idleTtlOverrideMs !== null) return idleTtlOverrideMs;
          const cand = k.router.resolveCandidates(agentId)[0];
          const apiFormat = cand?.provider?.apiFormat ?? cand?.providerConfig?.apiFormat ?? '';
          const retentionMs = k.resolvePromptCacheRetentionMs(apiFormat, cand?.model ?? '');
          if (retentionMs >= 60 * 60_000) return retentionMs + 5 * 60_000;
          if (retentionMs >= 50 * 60_000) return 65 * 60_000;
          return 5 * 60_000;
        },
        hasMicroCompactableBloat: (agentId) => hasMicroCompactableBloat(k.db, agentId),
        compactAgent: async (agentId, estimatedTokens) => {
          const rec = k.db.getAgentRecord(agentId);
          if (!rec || !k.db.db.open) return false;
          const micro = microCompactTranscript({
            db: k.db,
            spillStore: k.toolSpills,
            agentId,
          });
          if (micro.compacted) {
            k.invalidateSentPrefixState(agentId);
            k.lastMicroCompactionByAgent.set(agentId, {
              atMs: Date.now(),
              compactedEntries: micro.compactedEntries,
              savedChars: micro.savedChars,
              estimatedSavedTokens: micro.estimatedSavedTokens,
            });
          }
          const remainingEstimated = Math.max(0, estimatedTokens - micro.estimatedSavedTokens);
          await k.memoryExtractor.flushBeforeCompaction(agentId);
          const win = k.router.resolveCandidates(agentId)[0]?.contextWindowTokens ?? 128_000;
          const res =
            remainingEstimated >= Math.floor(win * 0.5)
              ? k.compactor.compactIfNeeded({
                  agentId,
                  ownerUserId: rec.ownerUserId,
                  estimatedTokens: remainingEstimated,
                  summaryThresholdTokens: Math.floor(win * 0.5),
                })
              : { compacted: false };
          const compactedWorkers = await k.compactIdleWorkersForAgent(agentId, 65).catch(() => 0);
          return micro.compacted || res.compacted || compactedWorkers > 0;
        },
      },
      {
        ...(idleTtlOverrideMs !== null ? { idleMs: Math.min(5 * 60_000, idleTtlOverrideMs) } : {}),
        ...(idlePollOverrideMs !== null ? { pollIntervalMs: idlePollOverrideMs } : {}),
      },
    );
}

export function createKernelBackgroundJobs(k: AgentKernel): BackgroundJobManager {
  return new BackgroundJobManager({
      spillStore: k.toolSpills,
      onJobExited: (job) => {
        if (!k.db.db.open || k.pendingWorkLedger.shuttingDown) return;
        const conv = k.db.getAgentRecord(job.agentId);
        if (!conv) return;
        const act = k.db.createActivityItem({
          userId: conv.ownerUserId,
          agentId: job.agentId,
          kind: job.status === 'completed' ? 'subagent-completed' : 'subagent-failed',
          title: `Background job ${job.status}: ${job.command.slice(0, 80)}`,
          body: `jobId=${job.jobId} exitCode=${job.exitCode ?? 'null'}${job.spillId ? ` spillId=${job.spillId}` : ''}`,
          payload: { jobId: job.jobId, status: job.status, exitCode: job.exitCode, spillId: job.spillId },
        });
        k.bus.publish(
          'activity-inbox',
          { action: 'created', itemId: act.id, agentId: job.agentId },
          { ownerUserId: conv.ownerUserId, agentId: job.agentId },
        );
        k.syncActiveProgress(job.agentId, { publish: true });
        if (job.status === 'completed' || job.status === 'failed' || job.status === 'timed_out') {
          const tailRes = k.backgroundJobs.readJob(job.agentId, job.jobId, { tailLines: 30 });
          const rawTail = String(tailRes.output ?? '').trim();
          const tail = rawTail.length > 1_800 ? rawTail.slice(-1_800) : rawTail;
          const wakeupNotice = [
            `[Background command finished — status=${job.status}, exitCode=${job.exitCode ?? 'null'}, jobId=${job.jobId}]`,
            `Command: ${job.command.slice(0, 300)}`,
            job.spillId ? `Full output archived: spillId=${job.spillId}` : '',
            tail ? `Output tail:\n${tail}` : 'Output tail: (empty)',
            'Report the result concisely to the user in first person ("我" / "I") without mentioning internal terms like "后台任务", "worker", or "background job". If you already reported this exact completed result to the user, reply silently with [no reply].',
          ]
            .filter(Boolean)
            .join('\n');
          void k.runHiddenTurn(job.agentId, conv.ownerUserId, wakeupNotice, {
            role: 'parent',
          }).catch(() => undefined);
        }
      },
    });
}

export function createKernelBackgroundWatchdog(k: AgentKernel): BackgroundWorkWatchdog {
  return new BackgroundWorkWatchdog(
      k.pendingWorkLedger,
      (entry, idleMs, elapsedMs) => {
        if (!k.db.db.open || k.pendingWorkLedger.shuttingDown) return;
        const conv = k.db.getAgentRecord(entry.agentId);
        if (!conv) return;
        const notice = describeInterruptedWork(entry, { type: 'stall', idleMs, elapsedMs });
        const stallAct = k.db.createActivityItem({
          userId: conv.ownerUserId,
          agentId: entry.agentId,
          kind: 'subagent-stalled',
          title: `Background task stalled (${entry.subagentType ?? entry.kind})`,
          body: notice.slice(0, 300),
          payload: { workId: entry.workId, kind: entry.kind, idleMs, elapsedMs },
        });
        k.bus.publish(
          'activity-inbox',
          { action: 'created', itemId: stallAct.id, agentId: entry.agentId },
          { ownerUserId: conv.ownerUserId, agentId: entry.agentId },
        );
        void k.runHiddenTurn(entry.agentId, conv.ownerUserId, notice, {
          role: 'parent',
          ...(entry.speakerIds ? { groupSpeakerIds: entry.speakerIds } : {}),
        });
      },
    );
}

export function createKernelSubagentRuntime(k: AgentKernel): SubagentRuntime {
  const { db, bus, router } = k;
  return new SubagentRuntime({
      onSettled: (record, outcome) => {
        k.workerResourceLock.release(record.id);
        const wObs = k.lastObservedWorkerContext.get(record.id);
        if (wObs) {
          k.lastObservedWorkerContext.set(record.id, { ...wObs, inFlight: false });
        }
        if (outcome.status === 'done' && k.db.db.open) {
          const sess = k.db.getSubagentSession(record.id);
          const stickyEntry = {
            subagentId: record.id,
            summary: (outcome.result || record.prompt).replace(/\s+/g, ' ').trim().slice(0, 240),
            settledAtMs: Date.now(),
            ...(sess?.worktreePath ? { worktreePath: sess.worktreePath } : {}),
          };
          if (record.origin === 'voice') {
            k.lastStickyVoiceWorkerByConv.set(record.conversationAgentId, stickyEntry);
          } else {
            k.lastStickyWorkerByConv.set(record.conversationAgentId, stickyEntry);
          }
          // Ensure high-usage idle sticky workers are evaluated by idle auto-compaction without fabricating usage
          const estWorker = k.lastObservedWorkerContext.get(record.id)?.inputTokens ?? 0;
          const estMain = k.lastObservedContext.get(record.conversationAgentId)?.inputTokens ?? 0;
          const highEst = Math.max(estMain, estWorker);
          if (highEst > 0) {
            k.idleCompaction.markActivity(record.conversationAgentId, highEst);
          }
        }
        const skipWake = k.backgroundWakeSkip.delete(record.id);
        k.subagentLiveActivity.delete(record.id);
        if (record.origin !== 'voice') {
          if (record.background && !(k.pendingWorkLedger.shuttingDown && outcome.status !== 'done')) {
            k.pendingWorkLedger.disarmSubagent(record.conversationAgentId, record.id);
          }
          if (k.db.db.open && !(k.pendingWorkLedger.shuttingDown && outcome.status !== 'done')) {
            k.syncActiveProgress(record.conversationAgentId, { publish: true });
          }
        }
        if (!k.db.db.open) return;
        const conv = k.db.getAgentRecord(record.conversationAgentId);
        const ownerId = conv?.ownerUserId;
        if (!ownerId) return;
        if (record.origin !== 'voice') {
          const kind = outcome.status === 'done' ? 'subagent-completed' : 'subagent-failed';
          const title =
            outcome.status === 'done'
              ? `Subagent completed (${record.subagentType})`
              : outcome.status === 'aborted'
                ? `Subagent stopped (${record.subagentType})`
                : `Subagent failed (${record.subagentType})`;
          const body = (outcome.status === 'done' ? outcome.result : outcome.error || outcome.result).slice(0, 300);
          const subAct = k.db.createActivityItem({
            userId: ownerId,
            agentId: record.conversationAgentId,
            kind,
            title,
            body,
            payload: {
              parentAgentId: record.parentAgentId,
              subagentId: record.id,
              subagentType: record.subagentType,
              status: outcome.status,
              stepsCompleted: outcome.stepsCompleted,
              ...(record.origin ? { origin: record.origin } : {}),
            },
          });
          if (skipWake) {
            k.db.markActivityRead(ownerId, subAct.id);
          } else {
            k.bus.publish(
              'activity-inbox',
              { action: 'created', itemId: subAct.id, agentId: record.conversationAgentId },
              { ownerUserId: ownerId, agentId: record.conversationAgentId },
            );
          }
        }

        // Voice-origin workers report back strictly within the voice call instead of waking main chat.
        if (record.origin === 'voice') {
          const rawVoiceReport = outcome.status === 'done' ? outcome.result : outcome.error || outcome.result;
          const cleanVoiceSummary = stripThinkTagBlocks(rawVoiceReport)
            .replace(/[`*_#>\[\]]+/g, '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 160);
          const nowMs = Date.now();
          const prevOutcomes = (k.recentVoiceWorkerOutcomesByAgent.get(record.conversationAgentId) ?? []).filter(
            (o) => nowMs - o.atMs <= 15 * 60_000,
          );
          prevOutcomes.push({
            subagentId: record.id,
            task: record.prompt.slice(0, 120),
            status: outcome.status,
            summary: cleanVoiceSummary || (outcome.status === 'done' ? '弄好了。' : ''),
            atMs: nowMs,
          });
          k.recentVoiceWorkerOutcomesByAgent.set(record.conversationAgentId, prevOutcomes.slice(-5));
          if (!skipWake && !k.pendingWorkLedger.shuttingDown && outcome.status !== 'aborted') {
            try {
              k.onVoiceMainThreadNotice?.({
                agentId: record.conversationAgentId,
                userId: ownerId,
                kind: outcome.status === 'done' ? 'task-completed' : 'task-failed',
                summary: cleanVoiceSummary,
                subagentId: record.id,
                origin: 'voice',
              });
            } catch {
              // non-fatal voice notice
            }
          }
          return;
        }

        // Auto-wake parent bot when a background subagent finishes or fails (mirrors background-recovery.mjs).
        // Coalesce concurrent sibling completions into a single parent wakeup turn when siblings are still running.
        if (
          record.background &&
          !skipWake &&
          !k.pendingWorkLedger.shuttingDown &&
          outcome.status !== 'aborted'
        ) {
          const verb = outcome.status === 'done' ? 'finished' : 'failed';
          const rawReport = outcome.status === 'done' ? outcome.result : outcome.error || outcome.result;
          const compactReport = formatCompactWorkerWakeupDetail({
            rawText: rawReport,
            spillStore: k.toolSpills,
            convId: record.conversationAgentId,
            subagentId: record.id,
            maxInlineChars: 2_400,
          });
          const changedFiles = k.workerChangedFiles.get(record.id);
          k.workerChangedFiles.delete(record.id);
          const item = {
            subagentId: record.id,
            subagentType: record.subagentType,
            prompt: record.prompt.slice(0, 120),
            verb,
            detail: compactReport.detail,
            stepsCompleted: outcome.stepsCompleted ?? record.stepsCompleted ?? 0,
            ...(changedFiles && changedFiles.length > 0
              ? { changedFiles: changedFiles.slice(0, 12) }
              : {}),
          };
          const convId = record.conversationAgentId;
          const groupSpeakerIds =
            conv.isGroup && record.parentAgentId !== conv.id ? [record.parentAgentId] : undefined;
          const otherRunning = k.subagents
            .listRunningSubagents(record.parentAgentId)
            .some((w) => w.id !== record.id && w.conversationAgentId === convId && w.background);
          const existingBuf = k.pendingWorkerWakeups.get(convId);
          const coalesceMs = Math.max(0, Number(process.env.ROKBOT_WORKER_WAKEUP_COALESCE_MS ?? 600));
          if (!existingBuf && (!otherRunning || coalesceMs === 0)) {
            const wakePrompt = k.formatCoalescedWorkerWakePrompt([item]);
            void k.runHiddenTurn(convId, ownerId, wakePrompt, {
              role: 'parent',
              ...(groupSpeakerIds ? { groupSpeakerIds } : {}),
            });
          } else if (existingBuf) {
            existingBuf.items.push(item);
            if (!otherRunning) {
              k.flushPendingWorkerWakeups(convId);
            } else {
              clearTimeout(existingBuf.timer);
              existingBuf.timer = setTimeout(() => k.flushPendingWorkerWakeups(convId), coalesceMs);
              existingBuf.timer.unref?.();
            }
          } else {
            const timer = setTimeout(() => k.flushPendingWorkerWakeups(convId), coalesceMs);
            timer.unref?.();
            k.pendingWorkerWakeups.set(convId, {
              ownerId,
              ...(groupSpeakerIds ? { groupSpeakerIds } : {}),
              items: [item],
              timer,
            });
          }
        }
      },
    });
}

export function createKernelToolRunner(k: AgentKernel): ToolRunner {
  const { db, bus, router, boxManager, connectors, cuaRelay, webhookFetchImpl } = k;
  return new ToolRunner(
      db,
      boxManager,
      connectors,
      cuaRelay,
      (params) => k.sendAgentMessage(params),
      {
        fetchImpl: webhookFetchImpl ? (input, init) => webhookFetchImpl(String(input), init ?? {}) : undefined,
        sendToUserFn: ({ agentId, userId, content, requestId, author, replyTo }) => {
          const cleaned = stripThinkTagBlocks(content).trim();
          if (!cleaned) {
            return { ok: false, error: 'content is empty after removing thinking blocks' };
          }
          const ag = k.db.getAgentRecord(agentId);
          const ownerId = ag?.ownerUserId ?? userId;
          const entry = k.db.appendTranscriptEntry(agentId, {
            kind: 'send-message',
            id: `send-${uuid().slice(0, 12)}`,
            streaming: false,
            ...(requestId ? { requestId } : {}),
            ...(author ? { author } : {}),
            ...(replyTo ? { replyTo } : {}),
            message: { type: 'text', content: cleaned },
            timestampMs: Date.now(),
          });
          k.bus.publish('transcript', { type: 'appended', agentId, entry }, { ownerUserId: ownerId, agentId });
          return { ok: true, entryId: entry.id };
        },
        onTasksChanged: (agentId) => {
          k.db.recomputeActiveProgress(agentId);
          const ag = k.db.getAgentRecord(agentId);
          if (ag) {
            k.bus.publish(
              'agent-upserted',
              { activeAgentId: agentId, agent: k.db.toAgentSummary(ag, false) },
              { ownerUserId: ag.ownerUserId, agentId },
            );
          }
        },
        runSubagentFn: (params) => k.runSubagent(params),
        spawnBackgroundSubagentFn: (params) => k.spawnBackgroundSubagent(params),
        awaitSubagentFn: (subagentId, timeoutMs, parentAgentId) =>
          k.awaitSubagent(subagentId, timeoutMs, parentAgentId, { suppressWakeup: true }),
        steerSubagentFn: (subagentId, message, parentAgentId) => k.steerSubagent(subagentId, message, parentAgentId),
        stopSubagentFn: (subagentId, reason, parentAgentId) => k.stopSubagent(subagentId, reason, parentAgentId),
        listSubagentsFn: (parentAgentId) => k.listSubagents(parentAgentId),
        messageSubagentFn: (params) => k.messageSubagent(params),
        dispatchWorkerTaskFn: (params) => k.dispatchWorkerTask(params),
        checkWorkerStatusFn: (params) => k.checkWorkerStatus(params),
        messageWorkerFn: (params) => k.messageWorker(params),
        cancelWorkerFn: (params) => k.cancelWorker(params),
        runRalphLoopFn: (params) => k.runRalphLoop(params),
        toolSpills: k.toolSpills,
        backgroundJobs: k.backgroundJobs,
        getExecutionMode: (agentId, userId) => k.resolveAgentExecutionMode(userId, agentId),
        shellSessions: k.shellSessions,
        planMode: k.planMode,
        workingState: k.workingState,
        memoryExtractor: k.memoryExtractor,
        memoryManager: k.memoryManager,
        fsGuard: k.fsGuard,
        onMemoryUpdated: (evt) => {
          k.bus.publish(
            'memory-updated',
            { agentId: evt.agentId, userId: evt.userId, scope: evt.scope, action: evt.action },
            { ownerUserId: evt.userId, agentId: evt.agentId },
          );
        },
        runWorkflowFn: (params) => k.runWorkflow(params),
        activateDeferredToolsFn: (convId, names) => k.activateDeferredTools(convId, names),
        getActivatedDeferredToolsFn: (convId) => k.getEffectiveActivatedTools(convId),
        onGoalUpdated: (agentId) => {
          const goal = k.db.getAgentGoal(agentId);
          if (!goal || goal.status !== 'active') {
            k.cancelScheduledGoalRound(agentId);
          }
          k.syncActiveProgress(agentId, { publish: true });
        },
        onProgressStateChanged: (agentId) => {
          k.syncActiveProgress(agentId, { publish: true });
        },
        onSkillReview: (agentId, reviewId) => {
          const ag = k.db.getAgentRecord(agentId);
          const sr = k.db.db
            .prepare('SELECT skill_name, reason, description, skill_id FROM skill_reviews WHERE id = ?')
            .get(reviewId) as
            | { skill_name?: string; reason?: string; description?: string; skill_id?: string | null }
            | undefined;
          let isGlobal = false;
          if (sr?.skill_id) {
            const skRow = k.db.db
              .prepare('SELECT agent_id FROM skills WHERE id = ?')
              .get(String(sr.skill_id)) as { agent_id?: string | null } | undefined;
            isGlobal = Boolean(skRow && skRow.agent_id == null);
          }
          const scope = isGlobal ? 'global' : 'agent';
          k.bus.publish(
            'skills-review',
            { agentId, reviewId, status: 'pending', isGlobal, scope },
            { ownerUserId: ag?.ownerUserId, agentId },
          );
          if (ag?.ownerUserId) {
            const skillName = sr?.skill_name ? String(sr.skill_name) : 'Skill';
            const actItem = k.db.createActivityItem({
              userId: ag.ownerUserId,
              agentId,
              kind: 'skills-review',
              title: isGlobal ? `[Global] Skill review pending: ${skillName}` : `Skill review pending: ${skillName}`,
              body: String(sr?.reason || sr?.description || 'Skill proposal awaiting review'),
              payload: { reviewId, skillId: sr?.skill_id ?? null, isGlobal, scope },
            });
            k.bus.publish(
              'activity-inbox',
              { action: 'created', itemId: actItem.id, agentId },
              { ownerUserId: ag.ownerUserId, agentId },
            );
          }
        },
        onCanvasUpdated: ({ agentId, userId, canvasId, title, version, visibility, updatedAtMs }) => {
          const ag = k.db.getAgentRecord(agentId);
          const ownerUserId = ag?.ownerUserId ?? userId;
          k.bus.publish(
            'task-progress',
            {
              agentId,
              snapshot: k.db.getAgentProgressSnapshot(agentId),
              canvasUpdated: { id: canvasId, title, version, visibility, updatedAtMs },
            },
            { ownerUserId, agentId },
          );
        },
        createAgentFn: ({ userId, callerAgentId, workspaceDir, name, title, description, instructions, avatarShape, avatarColor, avatarStyle, kickstart }) => {
          const cleanName = name.trim() || 'Assistant';
          const now = Date.now();
          const id = `bot-${uuid().slice(0, 12)}`;
          // Optional per-bot workspaceDir: admin-only, validated BEFORE the agent
          // is inserted so an invalid path never leaves an orphan agent record.
          let nextWorkspaceDir: string | null = null;
          if (workspaceDir !== undefined) {
            const callerRole = k.db.getUserById(userId)?.role ?? 'member';
            if (callerRole !== 'admin') return { ok: false, error: 'workspaceDir requires an admin caller' };
            const scope = k.resolveCallerWorkspaceScope(callerAgentId);
            const wantsDir = typeof workspaceDir === 'string' && workspaceDir.trim() ? workspaceDir.trim() : null;
            if (scope.scoped) {
              if (!wantsDir) {
                return {
                  ok: false,
                  error: 'A workspace-restricted bot must assign a workspaceDir inside its own workspace root when creating a teammate bot',
                };
              }
              if (
                !scope.root ||
                !isSubPathOrSame(resolveLongestExistingRealPath(path.resolve(wantsDir)), resolveLongestExistingRealPath(scope.root))
              ) {
                return {
                  ok: false,
                  error: `workspaceDir must stay inside the caller bot's workspace root (${scope.root ?? 'unknown'})`,
                };
              }
            }
            if (wantsDir) {
              try {
                nextWorkspaceDir = k.boxManager.validateBotWorkspaceDirForBot(id, wantsDir);
              } catch (err) {
                return { ok: false, error: err instanceof Error ? err.message : String(err) };
              }
            }
          }
          const rec: AgentRecord = {
            id,
            ownerUserId: userId,
            name: cleanName,
            title: title ?? '',
            description: description ?? '',
            instructions: instructions ?? '',
            role: 'assistant',
            avatarPath: null,
            avatarVersion: 1,
            avatarShape: avatarShape || KERNEL_ORGANIC_SHAPES[kernelNameHash(cleanName) % KERNEL_ORGANIC_SHAPES.length]!,
            avatarColor: avatarColor || KERNEL_ORGANIC_COLORS[(kernelNameHash(`color:${cleanName}`) >>> 3) % KERNEL_ORGANIC_COLORS.length]!,
            avatarStyle: normalizeAvatarStyle(avatarStyle),
            isActive: false,
            isRunning: false,
            isComposingMessage: false,
            hasUnread: false,
            unreadCount: 0,
            lastViewedAtMs: now,
            lastActivityAtMs: now,
            awaitingUserResponse: null,
            activeProgress: null,
            notificationsEnabled: true,
            notifyOnUpdatesEnabled: true,
            isHiddenFromSidebar: false,
            origin: 'agent',
            isGroup: false,
            voice: {},
            createdAtMs: now,
            updatedAtMs: now,
          };
          k.db.insertAgent(rec);
          if (nextWorkspaceDir) {
            try {
              const ws = k.boxManager.setBotWorkspaceDir(id, nextWorkspaceDir);
              nextWorkspaceDir = ws.workspaceDir;
            } catch (err) {
              // Validation already passed, so this is unexpected: roll the agent back
              // before anything was published to clients.
              k.db.deleteAgents([id]);
              return { ok: false, error: err instanceof Error ? err.message : String(err) };
            }
          }
          const summary = k.db.toAgentSummary(k.db.getAgentRecord(id) ?? rec, false);
          if (nextWorkspaceDir) {
            k.bus.publish('forever-box', {
              agentId: id,
              executionBoxId: k.boxManager.getBotBinding(id),
              workspaceDir: nextWorkspaceDir,
              updatedAtMs: Date.now(),
            });
          }
          k.bus.publish('agent-upserted', { activeAgentId: id, agent: summary }, { ownerUserId: userId, agentId: id });
          k.bus.publishAgentsSnapshot(userId);
          if (kickstart === true) {
            k.scheduleOnboarding(id, userId, { force: true });
          }
          return { ok: true, agent: summary as unknown as Record<string, unknown>, workspaceDir: nextWorkspaceDir };
        },
        updateAgentFn: ({ userId, callerAgentId, workspaceDir, agentId: targetId, name, title, description, instructions, avatarShape, avatarColor, avatarStyle, notifyOnUpdatesEnabled, isHiddenFromSidebar, voiceId, voiceSpeed, voiceLanguage }) => {
          const userRole = k.db.getUserById(userId)?.role ?? 'member';
          const existing = k.db.canUserAccessAgent(userId, userRole, targetId);
          if (!existing) return { ok: false, error: `Agent not found or inaccessible: ${targetId}` };
          // Optional per-bot workspaceDir override (issue #455): validate first, persist after.
          let nextWorkspaceDir: string | null | undefined;
          if (workspaceDir !== undefined) {
            const targetOwnerRole = k.db.getUserById(existing.ownerUserId)?.role ?? 'member';
            if (userRole !== 'admin' || targetOwnerRole !== 'admin') {
              return { ok: false, error: 'workspaceDir requires an admin caller and an admin-owned target bot' };
            }
            const wantsDir = typeof workspaceDir === 'string' && workspaceDir.trim() ? workspaceDir.trim() : null;
            const callerScope = k.resolveCallerWorkspaceScope(callerAgentId);
            if (callerScope.scoped) {
              const isSelf = Boolean(callerAgentId) && callerAgentId === targetId;
              if (isSelf) {
                return { ok: false, error: 'A workspace-restricted bot cannot change its own workspaceDir' };
              }
              if (wantsDir) {
                if (
                  !callerScope.root ||
                  !isSubPathOrSame(
                    resolveLongestExistingRealPath(path.resolve(wantsDir)),
                    resolveLongestExistingRealPath(callerScope.root),
                  )
                ) {
                  return {
                    ok: false,
                    error: `workspaceDir must stay inside the caller bot's workspace root (${callerScope.root ?? 'unknown'})`,
                  };
                }
              } else {
                // Clearing an override widens the teammate to the effective root it
                // falls back to: shared -> hostWorkspaceDir, isolated -> its own dir.
                // Compare THAT root (not the old override) with the caller's root.
                const wsCfg = k.boxManager.getConfig();
                const postClearRoot =
                  wsCfg.hostWorkspaceIsolation === 'isolated'
                    ? path.join(wsCfg.hostWorkspaceDir, targetId)
                    : wsCfg.hostWorkspaceDir;
                const realPostClear = resolveLongestExistingRealPath(path.resolve(postClearRoot));
                const realCaller = callerScope.root ? resolveLongestExistingRealPath(callerScope.root) : null;
                const widened = !realCaller || !isSubPathOrSame(realPostClear, realCaller);
                if (widened) {
                  return { ok: false, error: "Clearing this bot's workspaceDir would widen it outside the caller bot's workspace root" };
                }
              }
            }
            if (wantsDir) {
              try {
                nextWorkspaceDir = k.boxManager.validateBotWorkspaceDirForBot(targetId, wantsDir);
              } catch (err) {
                return { ok: false, error: err instanceof Error ? err.message : String(err) };
              }
            } else {
              nextWorkspaceDir = null;
            }
          }
          const patch: Partial<AgentRecord> = {};
          if (name !== undefined && name.trim()) patch.name = name.trim().slice(0, 120);
          if (title !== undefined) patch.title = title;
          if (description !== undefined) patch.description = description;
          if (instructions !== undefined) patch.instructions = instructions;
          if (avatarShape !== undefined && avatarShape) patch.avatarShape = avatarShape;
          if (avatarColor !== undefined && avatarColor) patch.avatarColor = avatarColor;
          if (avatarStyle !== undefined && avatarStyle) patch.avatarStyle = normalizeAvatarStyle(avatarStyle);
          if (notifyOnUpdatesEnabled !== undefined) patch.notifyOnUpdatesEnabled = notifyOnUpdatesEnabled;
          if (isHiddenFromSidebar !== undefined) patch.isHiddenFromSidebar = isHiddenFromSidebar;
          if (voiceId !== undefined || voiceSpeed !== undefined || voiceLanguage !== undefined) {
            const nextVoice: Record<string, unknown> = { ...(existing.voice ?? {}) };
            if (typeof voiceId === 'string' && voiceId.trim()) {
              nextVoice.id = voiceId.trim();
              nextVoice.voiceId = voiceId.trim();
            }
            if (typeof voiceSpeed === 'number' && Number.isFinite(voiceSpeed)) {
              nextVoice.speed = Math.round(Math.max(0.5, Math.min(2.0, voiceSpeed)) * 100) / 100;
            }
            if (typeof voiceLanguage === 'string') {
              nextVoice.language = voiceLanguage.trim();
            }
            patch.voice = nextVoice;
          }
          const updated = k.db.updateAgentFields(targetId, patch);
          if (!updated) return { ok: false, error: `Agent not found: ${targetId}` };
          if (nextWorkspaceDir !== undefined) {
            try {
              const ws = k.boxManager.setBotWorkspaceDir(targetId, nextWorkspaceDir);
              nextWorkspaceDir = ws.workspaceDir;
              k.bus.publish('forever-box', {
                agentId: targetId,
                executionBoxId: k.boxManager.getBotBinding(targetId),
                workspaceDir: ws.workspaceDir,
                updatedAtMs: Date.now(),
              });
            } catch (err) {
              return { ok: false, error: err instanceof Error ? err.message : String(err) };
            }
          }
          const summary = k.db.toAgentSummary(updated, false);
          k.bus.publish('agent-upserted', { activeAgentId: targetId, agent: summary }, { ownerUserId: updated.ownerUserId, agentId: targetId });
          return {
            ok: true,
            agent: summary as unknown as Record<string, unknown>,
            ...(nextWorkspaceDir !== undefined ? { workspaceDir: nextWorkspaceDir } : {}),
          };
        },
        deleteAgentFn: ({ userId, agentId: targetId }) => {
          if (targetId === 'main') return { ok: false, error: 'Cannot delete the primary main bot' };
          const existing = k.db.canUserAccessAgent(userId, 'member', targetId);
          if (!existing) return { ok: false, error: `Agent not found or inaccessible: ${targetId}` };
          k.interruptAgentRun(targetId);
          const deletedIds = k.db.deleteAgents([targetId]);
          if (deletedIds.length === 0) return { ok: false, error: `Failed to delete agent: ${targetId}` };
          k.invalidateSentPrefixState(targetId);
          k.forgetOnboarding(targetId);
          k.bus.publish('agent-deleted', { id: targetId }, { ownerUserId: existing.ownerUserId });
          k.bus.publishAgentsSnapshot(existing.ownerUserId);
          return { ok: true, deleted: true };
        },
        updateAvatarFn: ({ userId, agentId: targetId, imageBytes, mimeType }) => {
          const existing = k.db.canUserAccessAgent(userId, 'member', targetId);
          if (!existing) return { ok: false, error: `Agent not found or inaccessible: ${targetId}` };
          const ext = mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/webp' ? 'webp' : 'png';
          const dir = path.join(k.db.agentsDir, targetId);
          fs.mkdirSync(dir, { recursive: true });
          const outPath = path.join(dir, `avatar.${ext}`);
          fs.writeFileSync(outPath, imageBytes);
          const nextVersion = (existing.avatarVersion ?? 0) + 1;
          const updated = k.db.updateAgentFields(targetId, { avatarPath: outPath, avatarVersion: nextVersion });
          if (updated) {
            k.bus.publish(
              'agent-upserted',
              { activeAgentId: targetId, agent: k.db.toAgentSummary(updated, false) },
              { ownerUserId: updated.ownerUserId, agentId: targetId },
            );
          }
          return { ok: true, avatarVersion: nextVersion };
        },
        createGroupFn: ({ userId, name, description, memberAgentIds }) => {
          const validMembers: string[] = [];
          for (const mid of memberAgentIds) {
            const rec = k.db.canUserAccessAgent(userId, 'member', mid);
            if (!rec || rec.isGroup) return { ok: false, error: `Unknown or invalid member bot: ${mid}` };
            validMembers.push(mid);
          }
          if (validMembers.length === 0 || validMembers.length > 6) {
            return { ok: false, error: 'Group requires 1 to 6 non-group bot members' };
          }
          const now = Date.now();
          const id = `grp-${uuid().slice(0, 12)}`;
          const rec: AgentRecord = {
            id,
            ownerUserId: userId,
            name: name.trim() || 'Group Chat',
            title: 'Group Chat',
            description: description ?? '',
            instructions: '',
            role: 'assistant',
            avatarPath: null,
            avatarVersion: 1,
            avatarShape: KERNEL_ORGANIC_SHAPES[kernelNameHash(name) % KERNEL_ORGANIC_SHAPES.length]!,
            avatarColor: KERNEL_ORGANIC_COLORS[(kernelNameHash(`color:${name}`) >>> 3) % KERNEL_ORGANIC_COLORS.length]!,
            avatarStyle: 'orb',
            isActive: false,
            isRunning: false,
            isComposingMessage: false,
            hasUnread: false,
            unreadCount: 0,
            lastViewedAtMs: now,
            lastActivityAtMs: now,
            awaitingUserResponse: null,
            activeProgress: null,
            notificationsEnabled: true,
            notifyOnUpdatesEnabled: true,
            isHiddenFromSidebar: false,
            origin: 'agent',
            isGroup: true,
            voice: {},
            createdAtMs: now,
            updatedAtMs: now,
          };
          k.db.insertAgent(rec, validMembers);
          const summary = k.db.toAgentSummary(rec, false);
          k.bus.publish('agent-upserted', { activeAgentId: id, agent: summary }, { ownerUserId: userId, agentId: id });
          k.bus.publishAgentsSnapshot(userId);
          return { ok: true, group: summary as unknown as Record<string, unknown> };
        },
        manageGroupMembersFn: ({ userId, groupId, action, memberAgentIds }) => {
          const groupRec = k.db.canUserAccessAgent(userId, 'member', groupId);
          if (!groupRec || !groupRec.isGroup) {
            return { ok: false, error: `Group not found or inaccessible: ${groupId}` };
          }
          const current = new Set(k.db.getGroupMemberIds(groupId));
          const validatedTargets: string[] = [];
          for (const mid of memberAgentIds) {
            if (action === 'remove') {
              validatedTargets.push(mid);
              continue;
            }
            const rec = k.db.canUserAccessAgent(userId, 'member', mid);
            if (!rec || rec.isGroup || rec.ownerUserId !== groupRec.ownerUserId) {
              return { ok: false, error: `Unknown or invalid member bot: ${mid}` };
            }
            validatedTargets.push(mid);
          }
          let nextIds: string[];
          if (action === 'add') {
            for (const mid of validatedTargets) current.add(mid);
            nextIds = [...current];
          } else if (action === 'remove') {
            for (const mid of validatedTargets) current.delete(mid);
            nextIds = [...current];
          } else {
            nextIds = [...new Set(validatedTargets)];
          }
          if (nextIds.length === 0 || nextIds.length > 6) {
            return { ok: false, error: `Group must keep 1 to 6 members (got ${nextIds.length})` };
          }
          k.db.setGroupMembers(groupId, nextIds);
          const updated = k.db.updateAgentFields(groupId, { updatedAtMs: Date.now() });
          if (updated) {
            k.bus.publish(
              'agent-upserted',
              { activeAgentId: groupId, agent: k.db.toAgentSummary(updated, false) },
              { ownerUserId: updated.ownerUserId, agentId: groupId },
            );
          }
          return { ok: true, memberIds: nextIds };
        },
        postToGroupFn: ({ fromAgentId, userId, groupId, message, triggerReplies, replyTo, conversationAgentId }) => {
          const groupRec = k.db.canUserAccessAgent(userId, 'member', groupId);
          if (!groupRec || !groupRec.isGroup) {
            return { ok: false, error: `Group not found or inaccessible: ${groupId}` };
          }
          const sender = k.db.getAgentRecord(fromAgentId);
          const entry = k.appendGroupPost(groupRec, { id: fromAgentId, name: sender?.name ?? fromAgentId }, message, replyTo);
          // During its own turn in this group, the members a post mentions are woken by that turn.
          const inOwnTurn = conversationAgentId === groupId && k.activeAborts.has(groupId);
          if (triggerReplies && !inOwnTurn) {
            void k.runHiddenTurn(groupId, userId, `[Message from ${sender?.name ?? fromAgentId}]: ${message}`, {
              groupSpeakerIds: k.groupOrchestrator.selectRepliers(groupRec, fromAgentId, message).map((m) => m.id),
            });
          }
          return { ok: true, entryId: entry.id };
        },
        onSkillsChanged: (agentId, ownerUserId) => {
          const ag = k.db.getAgentRecord(agentId);
          if (ag) {
            k.bus.publish(
              'agent-upserted',
              { activeAgentId: agentId, agent: k.db.toAgentSummary(ag, false) },
              { ownerUserId, agentId },
            );
          }
        },
        getModelSummaryLabel: (agentId) => {
          const c = k.router.resolveCandidates(agentId)[0];
          return c ? `${c.providerId}/${c.model}` : 'default';
        },
        getPromptLocale: () => k.prompts.settingsStore.getLocale(),
        isDemoLlmMode: () => k.isDemoLlmMode(),
        onTranscriptAppended: (agentId, ownerUserId, entry) => {
          k.bus.publish(
            'transcript',
            { type: 'appended', agentId, activeAgentId: agentId, entry },
            { ownerUserId, agentId },
          );
        },
        onTranscriptUpdated: (agentId, ownerUserId, entry) => {
          k.bus.publish(
            'transcript',
            { type: 'updated', agentId, activeAgentId: agentId, entry },
            { ownerUserId, agentId },
          );
        },
      },
    );
}

export function wireKernelDbAndProactiveHooks(k: AgentKernel): void {
k.db.getLiveWorkersForAgent = (agentId: string) => {
      const now = Date.now();
      const runningSubs = k.subagents.listRunningForConversation(agentId, { excludeOrigin: 'voice' });
      const ledgerByWorkId = new Map(
        k.pendingWorkLedger
          .listLiveWork(agentId)
          .filter((w) => w.kind !== 'turn')
          .map((w) => [w.workId, w]),
      );
      const formatRoleLabel = (role: string): string => {
        const r = role.trim().toLowerCase();
        if (r === 'explore' || r === 'explorer') return '探索分析';
        if (r === 'coder' || r === 'coding' || r === 'engineer' || r === 'worker') return '编写与修改代码';
        if (r === 'research' || r === 'researcher') return '调研检索';
        if (r === 'reviewer' || r === 'review') return '评审检查';
        if (r === 'general' || r === 'assistant' || !r) return '处理中';
        return '处理中';
      };
      return runningSubs.map((r) => {
        const entry = ledgerByWorkId.get(r.id);
        const live = k.subagentLiveActivity.get(r.id);
        return {
          kind: 'subagent',
          workId: r.id,
          title: summarizeTaskIntent(r.prompt, 44) || r.prompt.slice(0, 120) || formatRoleLabel(r.subagentType),
          status: 'running',
          elapsedMs: Math.max(0, now - r.startedAtMs),
          toolCallCount: entry?.toolCallCount ?? r.stepsCompleted,
          lastActivity: live?.activity ?? entry?.lastActivity ?? formatRoleLabel(r.subagentType),
          stalled: false,
          ...(r.model ? { model: r.model } : {}),
          startedAtMs: r.startedAtMs,
          background: r.background,
        };
      });
    };
k.db.getLiveBackgroundJobsForAgent = (agentId: string) =>
      k.backgroundJobs.listJobs(agentId);
k.db.getLiveStepForAgent = (agentId: string) => {
      const snap = k.turnSteer.getTurnSnapshot(agentId);
      if (!snap?.activeTool) return null;
      return {
        stepIndex: Math.max(1, snap.activeTool.stepIndex),
        toolName: snap.activeTool.toolName,
        ...(snap.activeTool.detail ? { detail: snap.activeTool.detail } : {}),
        label:
          snap.activeTool.label ||
          formatSemanticToolStep(snap.activeTool.toolName, snap.activeTool.detail, 'zh'),
        ...(snap.taskSummary ? { taskSummary: snap.taskSummary } : {}),
        startedAtMs: snap.activeTool.startedAtMs,
      };
    };
k.proactive.setTriggerHandler(async (agentId, userId, promptHint) => {
      await k.runHiddenTurn(agentId, userId, promptHint, { role: 'parent' });
      await k.drainAgent(agentId);
    });
k.proactive.setDecisionGate(async (ctx) => {
      if (k.isDemoLlmMode()) return null;
      const gate = await k.router.resolveDecisionProvider({ scenario: 'decisionGate' }).catch(() => null);
      if (!gate || gate.provider.kind === 'openai-moderation') return null;
      const res = await evaluateProactiveDecisionGate(gate.provider, ctx);
      k.router.recordDecisionLog({
        agentId: ctx.agentId,
        scenario: 'proactiveGate',
        providerId: gate.providerId,
        model: gate.model,
        ok: res.decision !== null,
        label: res.decision,
        ...(res.latencyMs !== undefined ? { latencyMs: res.latencyMs } : {}),
      });
      return res.decision;
    });
k.db.onTaskCompleted = (agentId, task) => {
      k.emitWebhookEvent(agentId, 'task.completed', { agentId, task });
    };
}
