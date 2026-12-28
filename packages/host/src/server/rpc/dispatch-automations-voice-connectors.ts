import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { EffortLevelSchema, RouteFallbackSchema, type EffortLevel, type ModelRoute, type RouteFallback } from '@rokbot/protocol';
import type { AuthContext } from '../../auth/service.js';
import type { ConnectorsManager } from '../../connectors/manager.js';
import { isValidCron } from '../../kernel/scheduler.js';
import { badRequest, forbidden, notFound, optBool, optNum, optStr, str, type Args } from '../../util/http.js';
import { uuid } from '../../util/ids.js';
import type { RpcRouter } from '../rpc.js';

export async function dispatchAutomationsVoiceConnectors(
  r: RpcRouter,
  method: string,
  args: Record<string, unknown>,
  auth: AuthContext,
  req: IncomingMessage,
  slim: boolean,
): Promise<{ handled: true; value: unknown } | null> {
  switch (method) {
case 'getAgentAutomations': {
        const id = str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        return { handled: true, value: r.deps.scheduler.listForAgent(id) };
      }

case 'listAllAutomations': {
        return { handled: true, value: r.deps.scheduler.listAll(auth.user.id) };
      }

case 'createAgentAutomation': {
        const id = str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const hasNested = Boolean(args.automation && typeof args.automation === 'object' && !Array.isArray(args.automation));
        const auto = hasNested ? (args.automation as Args) : args;
        const scope = hasNested ? `${method}.automation` : method;
        const rawSchedule = auto.schedule && typeof auto.schedule === 'object' && !Array.isArray(auto.schedule)
          ? (auto.schedule as Args)
          : undefined;
        const rawTrigger =
          optStr(auto, 'triggerType', scope) ??
          (rawSchedule ? optStr(rawSchedule, 'kind', `${scope}.schedule`) : undefined);
        if (rawTrigger !== undefined && rawTrigger !== 'cron' && rawTrigger !== 'webhook' && rawTrigger !== 'event' && rawTrigger !== 'manual') {
          throw badRequest(`${scope}.triggerType: must be cron|webhook|event|manual`);
        }
        const triggerType = (rawTrigger ?? 'cron') as 'cron' | 'webhook' | 'event' | 'manual';
        const name = str(auto, 'name', scope, { min: 1 });
        const timeZone = optStr(auto, 'timeZone', scope) ?? (rawSchedule ? optStr(rawSchedule, 'timeZone', `${scope}.schedule`) : undefined);
        const cron =
          triggerType !== 'cron'
            ? ''
            : (optStr(auto, 'cron', scope) ??
                (rawSchedule ? optStr(rawSchedule, 'cron', `${scope}.schedule`) : undefined) ??
                '').trim();
        if (triggerType === 'cron' && (!cron || !isValidCron(cron))) {
          throw badRequest(`${method}: invalid cron expression`);
        }
        const prompt = str(auto, 'prompt', scope, { min: 1 });
        const enabled = optBool(auto, 'enabled', scope);
        return { handled: true, value: r.deps.scheduler.createAutomation(id, {
          name,
          triggerType,
          cron,
          timeZone,
          ...(auto.scheduleMeta && typeof auto.scheduleMeta === 'object' && !Array.isArray(auto.scheduleMeta)
            ? { scheduleMeta: auto.scheduleMeta as Record<string, unknown> }
            : {}),
          triggerPresentation: optStr(auto, 'triggerPresentation', scope),
          triggerDescription: optStr(auto, 'triggerDescription', scope),
          ...(auto.eventTrigger && typeof auto.eventTrigger === 'object' && !Array.isArray(auto.eventTrigger)
            ? { eventTrigger: auto.eventTrigger as Record<string, unknown> }
            : {}),
          deliveryTarget: optStr(auto, 'deliveryTarget', scope),
          prompt,
          enabled,
        }) };
      }

case 'updateAgentAutomation': {
        const id = str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const hasNested = Boolean(args.automation && typeof args.automation === 'object' && !Array.isArray(args.automation));
        const auto = hasNested ? (args.automation as Args) : args;
        const scope = hasNested ? `${method}.automation` : method;
        const automationId = hasNested
          ? (optStr(auto, 'id', scope) ?? optStr(args, 'automationId', method))
          : optStr(args, 'automationId', method);
        if (!automationId) throw badRequest(`${method}: missing automation id`);
        const rawSchedule = auto.schedule && typeof auto.schedule === 'object' && !Array.isArray(auto.schedule)
          ? (auto.schedule as Args)
          : undefined;
        const rawTrigger =
          optStr(auto, 'triggerType', scope) ??
          (rawSchedule ? optStr(rawSchedule, 'kind', `${scope}.schedule`) : undefined);
        if (rawTrigger !== undefined && rawTrigger !== 'cron' && rawTrigger !== 'webhook' && rawTrigger !== 'event' && rawTrigger !== 'manual') {
          throw badRequest(`${scope}.triggerType: must be cron|webhook|event|manual`);
        }
        const triggerType = rawTrigger as 'cron' | 'webhook' | 'event' | 'manual' | undefined;
        const timeZone = optStr(auto, 'timeZone', scope) ?? (rawSchedule ? optStr(rawSchedule, 'timeZone', `${scope}.schedule`) : undefined);
        const cron =
          optStr(auto, 'cron', scope) ??
          (rawSchedule ? optStr(rawSchedule, 'cron', `${scope}.schedule`) : undefined);
        if ((triggerType === undefined || triggerType === 'cron') && cron !== undefined && cron.trim().length > 0 && !isValidCron(cron)) {
          throw badRequest(`${method}: invalid cron expression`);
        }
        const updated = r.deps.scheduler.updateAutomation(id, automationId, {
          name: optStr(auto, 'name', scope),
          triggerType,
          cron,
          timeZone,
          ...(auto.scheduleMeta && typeof auto.scheduleMeta === 'object' && !Array.isArray(auto.scheduleMeta)
            ? { scheduleMeta: auto.scheduleMeta as Record<string, unknown> }
            : {}),
          triggerPresentation: optStr(auto, 'triggerPresentation', scope),
          triggerDescription: optStr(auto, 'triggerDescription', scope),
          ...(auto.eventTrigger && typeof auto.eventTrigger === 'object' && !Array.isArray(auto.eventTrigger)
            ? { eventTrigger: auto.eventTrigger as Record<string, unknown> }
            : {}),
          deliveryTarget: optStr(auto, 'deliveryTarget', scope),
          prompt: optStr(auto, 'prompt', scope),
          enabled: optBool(auto, 'enabled', scope),
        });
        if (!updated) throw notFound(`automation not found: ${automationId}`);
        return { handled: true, value: updated };
      }

case 'deleteAgentAutomation': {
        const id = str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const automationId = str(args, 'automationId', method, { min: 1 });
        r.deps.scheduler.deleteAutomation(id, automationId);
        return { handled: true, value: null };
      }

case 'setAgentAutomationEnabled': {
        const id = str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const automationId = str(args, 'automationId', method, { min: 1 });
        const enabled = optBool(args, 'enabled', method);
        if (enabled === undefined) throw badRequest(`${method}: args.enabled: must be boolean`);
        r.deps.scheduler.updateAutomation(id, automationId, { enabled });
        return { handled: true, value: null };
      }

case 'runAgentAutomationNow':

case 'runAutomationWebhook': {
        const id = str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const automationId = str(args, 'automationId', method, { min: 1 });
        const triggerLabel = optStr(args, 'triggerLabel', method);
        const ok = await r.deps.scheduler.triggerNow(id, automationId, undefined, triggerLabel);
        if (!ok) throw notFound(`automation not found: ${automationId}`);
        return { handled: true, value: null };
      }

case 'getAutomationWebhookCredential': {
        const id = str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const automationId = str(args, 'automationId', method, { min: 1 });
        const cred = r.deps.scheduler.getWebhookCredential(id, automationId);
        if (!cred) throw notFound(`webhook not found for automation: ${automationId}`);
        return { handled: true, value: cred };
      }

case 'rotateAutomationWebhookSecret': {
        const id = str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const automationId = str(args, 'automationId', method, { min: 1 });
        const cred = r.deps.scheduler.rotateWebhookSecret(id, automationId);
        if (!cred) throw notFound(`webhook not found for automation: ${automationId}`);
        return { handled: true, value: cred };
      }

case 'getAgentWorkflows': {
        const id = str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const rows =
          auth.user.role === 'admin'
            ? (r.deps.db.db
                .prepare('SELECT id, name, published_by_user_id FROM skills WHERE agent_id = ? OR agent_id IS NULL')
                .all(id) as Record<string, unknown>[])
            : (r.deps.db.db
                .prepare(
                  'SELECT id, name, published_by_user_id FROM skills WHERE agent_id = ? OR (agent_id IS NULL AND (published = 1 OR published_by_user_id = ?))',
                )
                .all(id, auth.user.id) as Record<string, unknown>[]);
        return { handled: true, value: rows.map((r) => ({
          id: String(r.id),
          name: String(r.name),
          publishedByCurrentUser: r.published_by_user_id === auth.user.id,
        })) };
      }

case 'createAgentWorkflow': {
        const id = str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const name = optStr(args, 'name', method) ?? 'Workflow';
        const content = optStr(args, 'content', method) ?? '';
        const wfId = uuid();
        const now = Date.now();
        r.deps.db.db
          .prepare(
            'INSERT INTO skills (id, agent_id, name, description, content, published_by_user_id, published, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)',
          )
          .run(wfId, id, name, '', content, auth.user.id, now, now);
        r.deps.bus.publish('workflows', { agentId: id }, { ownerUserId: auth.user.id, agentId: id });
        return { handled: true, value: { id: wfId, name, publishedByCurrentUser: true } };
      }

case 'updateAgentWorkflow': {
        const id = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const wfId = optStr(args, 'workflowId', method) ?? str(args, 'wfId', method, { min: 1 });
        const cur = r.deps.db.db.prepare('SELECT id, agent_id, name, description, content FROM skills WHERE id = ?').get(wfId) as
          | Record<string, unknown>
          | undefined;
        if (!cur) throw notFound(`workflow not found: ${wfId}`);
        if (cur.agent_id) {
          if (String(cur.agent_id) !== id) {
            r.deps.auth.assertAgentAccess(auth, String(cur.agent_id));
          }
        } else if (auth.user.role !== 'admin') {
          throw forbidden('admin role required to update global workflow');
        }
        const name = optStr(args, 'name', method) ?? String(cur.name);
        const content = optStr(args, 'content', method) ?? String(cur.content ?? '');
        const description = optStr(args, 'description', method) ?? String(cur.description ?? '');
        r.deps.db.db
          .prepare('UPDATE skills SET name = ?, description = ?, content = ?, updated_at_ms = ? WHERE id = ?')
          .run(name, description, content, Date.now(), wfId);
        r.deps.bus.publish('workflows', { agentId: id }, { ownerUserId: auth.user.id, agentId: id });
        return { handled: true, value: { ok: true, id: wfId, name, description } };
      }

case 'deleteAgentWorkflow': {
        const id = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const wfId = optStr(args, 'workflowId', method) ?? str(args, 'wfId', method, { min: 1 });
        const cur = r.deps.db.db.prepare('SELECT id, agent_id FROM skills WHERE id = ?').get(wfId) as
          | { id: string; agent_id: string | null }
          | undefined;
        if (!cur) throw notFound(`workflow not found: ${wfId}`);
        if (cur.agent_id) {
          if (cur.agent_id !== id) {
            r.deps.auth.assertAgentAccess(auth, cur.agent_id);
          }
        } else if (auth.user.role !== 'admin') {
          throw forbidden('admin role required to delete global workflow');
        }
        r.deps.db.db.prepare('DELETE FROM skills WHERE id = ?').run(wfId);
        r.deps.bus.publish('workflows', { agentId: id }, { ownerUserId: auth.user.id, agentId: id });
        return { handled: true, value: { ok: true, id: wfId } };
      }

case 'runAgentWorkflow': {
        const id = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const wfId = optStr(args, 'workflowId', method) ?? str(args, 'wfId', method, { min: 1 });
        const wf = r.deps.db.db.prepare('SELECT id, agent_id, name, content, published FROM skills WHERE id = ?').get(wfId) as
          | { id: string; agent_id: string | null; name: string; content: string; published: number }
          | undefined;
        if (!wf) throw notFound(`workflow not found: ${wfId}`);
        if (wf.agent_id && wf.agent_id !== id && !wf.published) {
          r.deps.auth.assertAgentAccess(auth, wf.agent_id);
        } else if (!wf.agent_id && !wf.published && auth.user.role !== 'admin') {
          throw forbidden('access denied to unpublished global workflow');
        }
        const inputText = optStr(args, 'input', method) ?? '';
        const prompt = `Execute workflow "${wf.name}":\n\n${wf.content}${inputText ? `\n\nInput:\n${inputText}` : ''}`;
        return { handled: true, value: r.deps.kernel.sendPrompt({
          agentId: id,
          userId: auth.user.id,
          clientNonce: uuid(),
          prompt,
          recordHabit: false,
        }) };
      }

case 'SetRokBotMcpToolPermissions': {
        const agentId = optStr(args, 'agentId', method) ?? optStr(args, 'id', method) ?? 'main';
        r.deps.auth.assertAgentAccess(auth, agentId);
        const permissions = r.deps.connectors.setBotToolPermissions(
          agentId,
          args as Parameters<ConnectorsManager['setBotToolPermissions']>[1],
        );
        return { handled: true, value: { ok: true, permissions } };
      }

case 'GetRokBotMcpToolPermissions': {
        const agentId = optStr(args, 'agentId', method) ?? optStr(args, 'id', method) ?? 'main';
        r.deps.auth.assertAgentAccess(auth, agentId);
        const permissions = r.deps.connectors.getBotToolPermissions(agentId);
        return { handled: true, value: { ok: true, permissions } };
      }

case 'getAgentTodos': {
        const id = str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const rows = r.deps.db.db
          .prepare("SELECT id, title, done FROM agent_tasks WHERE agent_id = ? AND kind = 'todo' ORDER BY created_at_ms ASC")
          .all(id) as Record<string, unknown>[];
        return { handled: true, value: { items: rows.map((r) => ({ id: String(r.id), text: String(r.title), done: Boolean(r.done) })) } };
      }

case 'getSubagents': {
        const id = str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        return { handled: true, value: { items: r.deps.kernel.listSubagents(id) } };
      }

case 'stopSubagent': {
        const agentId = optStr(args, 'agentId', method) ?? optStr(args, 'id', method);
        const subagentId = str(args, 'subagentId', method, { min: 1 });
        if (!agentId) throw badRequest(`${method}: args.agentId: must be non-empty string`);
        r.deps.auth.assertAgentAccess(auth, agentId);
        const reason = optStr(args, 'reason', method) ?? 'Stopped by user';
        const stopped = r.deps.kernel.stopSubagent(subagentId, reason, agentId);
        return { handled: true, value: { ok: true, stopped } };
      }

case 'getAgentTasks': {
        const agentId = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, agentId);
        return { handled: true, value: {
          items: r.deps.db.listAgentTasks(agentId),
        } };
      }

case 'createAgentTask': {
        const agentId = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        const rec = r.deps.auth.assertAgentAccess(auth, agentId);
        const snapshot = r.deps.db.mutateAgentTask(agentId, {
          op: 'create',
          key: optStr(args, 'key', method),
          title: str(args, 'title', method, { min: 1 }),
          status: optStr(args, 'status', method),
          notes: optStr(args, 'notes', method),
          done: optBool(args, 'done', method),
          pinned: optBool(args, 'pinned', method),
        });
        r.publishTaskUpdate(rec.ownerUserId, agentId, snapshot, slim);
        return { handled: true, value: { ok: true, snapshot, items: snapshot.tasks } };
      }

case 'updateAgentTask': {
        const agentId = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        const rec = r.deps.auth.assertAgentAccess(auth, agentId);
        const snapshot = r.deps.db.mutateAgentTask(agentId, {
          op: 'update',
          id: optStr(args, 'taskId', method) ?? optStr(args, 'id', method),
          key: optStr(args, 'key', method),
          title: optStr(args, 'title', method),
          status: optStr(args, 'status', method),
          notes: optStr(args, 'notes', method),
          done: optBool(args, 'done', method),
          read: optBool(args, 'read', method),
          pinned: optBool(args, 'pinned', method),
        });
        r.publishTaskUpdate(rec.ownerUserId, agentId, snapshot, slim);
        return { handled: true, value: { ok: true, snapshot, items: snapshot.tasks } };
      }

case 'deleteAgentTask': {
        const agentId = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        const rec = r.deps.auth.assertAgentAccess(auth, agentId);
        const snapshot = r.deps.db.mutateAgentTask(agentId, {
          op: 'delete',
          id: optStr(args, 'taskId', method),
          key: optStr(args, 'key', method),
        });
        r.publishTaskUpdate(rec.ownerUserId, agentId, snapshot, slim);
        return { handled: true, value: { ok: true, snapshot, items: snapshot.tasks } };
      }

case 'markAgentTaskDone':

case 'markAgentTaskRead':

case 'setAgentTaskPinned': {
        const agentId = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        const rec = r.deps.auth.assertAgentAccess(auth, agentId);
        const taskId = optStr(args, 'taskId', method);
        const taskKey = optStr(args, 'key', method);
        if (taskId || taskKey) {
          const snapshot =
            method === 'markAgentTaskDone'
              ? r.deps.db.mutateAgentTask(agentId, {
                  op: 'mark_done',
                  id: taskId,
                  key: taskKey,
                  done: optBool(args, 'done', method) ?? true,
                })
              : method === 'markAgentTaskRead'
                ? r.deps.db.mutateAgentTask(agentId, {
                    op: 'mark_read',
                    id: taskId,
                    key: taskKey,
                    read: optBool(args, 'read', method) ?? true,
                  })
                : r.deps.db.mutateAgentTask(agentId, {
                    op: 'update',
                    id: taskId,
                    key: taskKey,
                    pinned: optBool(args, 'pinned', method) ?? true,
                  });
          r.publishTaskUpdate(rec.ownerUserId, agentId, snapshot, slim);
        }
        return { handled: true, value: null };
      }

case 'getActivityInbox': {
        const status = optStr(args, 'status', method);
        const unreadOnly = optBool(args, 'unreadOnly', method);
        const agentId = optStr(args, 'agentId', method);
        if (agentId) {
          r.deps.auth.assertAgentAccess(auth, agentId);
        }
        const limit = optNum(args, 'limit', method);
        const items = r.deps.db.listActivityInbox(auth.user.id, { status, unreadOnly, agentId, limit });
        const unreadCount = r.deps.db.listActivityInbox(auth.user.id, { status: 'unread', limit: 200 }).length;
        return { handled: true, value: { ok: true, items, unreadCount } };
      }

case 'markActivityRead': {
        const itemId = optStr(args, 'id', method) ?? optStr(args, 'itemId', method);
        const updated = r.deps.db.markActivityRead(auth.user.id, itemId);
        if (updated > 0) {
          r.deps.bus.publish(
            'activity-inbox',
            { action: itemId ? 'updated' : 'read-all', ...(itemId ? { itemId } : {}) },
            { ownerUserId: auth.user.id },
          );
        }
        return { handled: true, value: { ok: true, updated } };
      }

case 'markAllActivityInboxRead': {
        const updated = r.deps.db.markActivityRead(auth.user.id);
        if (updated > 0) {
          r.deps.bus.publish(
            'activity-inbox',
            { action: 'read-all' },
            { ownerUserId: auth.user.id },
          );
        }
        return { handled: true, value: { ok: true, updated } };
      }

case 'resolveActivityItem': {
        const itemId = optStr(args, 'id', method) ?? str(args, 'itemId', method, { min: 1 });
        const resolution = optStr(args, 'resolution', method);
        const resolved = r.deps.db.resolveActivityItem(auth.user.id, itemId, resolution);
        if (resolved) {
          r.deps.bus.publish(
            'activity-inbox',
            { action: 'updated', itemId },
            { ownerUserId: auth.user.id },
          );
        }
        return { handled: true, value: { ok: resolved, resolved } };
      }

case 'setActivityInboxState': {
        const itemId = optStr(args, 'id', method) ?? str(args, 'itemId', method, { min: 1 });
        const rawState = optStr(args, 'state', method) ?? optStr(args, 'status', method);
        if (rawState !== 'unread' && rawState !== 'read' && rawState !== 'resolved') {
          throw badRequest(`${method}: state must be unread|read|resolved`);
        }
        const resolution = optStr(args, 'resolution', method);
        const item = r.deps.db.setActivityItemState(auth.user.id, itemId, rawState, resolution);
        if (!item) {
          throw notFound(`activity item not found: ${itemId}`);
        }
        r.deps.bus.publish(
          'activity-inbox',
          { action: 'updated', itemId: item.id, agentId: item.agentId },
          { ownerUserId: auth.user.id, ...(item.agentId ? { agentId: item.agentId } : {}) },
        );
        return { handled: true, value: { ok: true, item } };
      }

case 'getVoiceCall': {
        const id = optStr(args, 'id', method) ?? str(args, 'agentId', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        return { handled: true, value: r.deps.voice.getCallForAgent(id) };
      }

case 'recordVoiceCall': {
        const recordObj = args.record && typeof args.record === 'object' ? (args.record as Args) : args;
        const nestedCall = recordObj.call && typeof recordObj.call === 'object' ? (recordObj.call as Args) : undefined;
        const agentId = optStr(recordObj, 'agentId', method) ?? optStr(recordObj, 'id', method) ?? optStr(args, 'id', method);
        if (!agentId) throw badRequest(`${method}: args.agentId: must be string`);
        r.deps.auth.assertAgentAccess(auth, agentId);
        const callId =
          optStr(recordObj, 'callId', method) ??
          (nestedCall ? optStr(nestedCall, 'callId', method) : undefined) ??
          optStr(args, 'callId', method) ??
          optStr(recordObj, 'sessionId', method);
        const startedAtMs =
          optNum(recordObj, 'startedAtMs', method) ??
          (nestedCall ? optNum(nestedCall, 'startedAtMs', method) : undefined);
        const endedAtMs =
          optNum(recordObj, 'endedAtMs', method) ??
          (nestedCall ? optNum(nestedCall, 'endedAtMs', method) : undefined);
        const durationMs =
          optNum(recordObj, 'durationMs', method) ??
          (nestedCall ? optNum(nestedCall, 'durationMs', method) : undefined);
        const rawTurns = Array.isArray(recordObj.turns)
          ? recordObj.turns
          : Array.isArray(nestedCall?.turns)
            ? nestedCall.turns
            : [];
        const turns = rawTurns
          .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
          .map((t) => ({
            speaker: (t.speaker === 'user' || t.role === 'user' ? 'user' : 'assistant') as 'user' | 'assistant',
            text: String(t.text ?? t.content ?? ''),
            timestampMs:
              typeof t.timestampMs === 'number'
                ? t.timestampMs
                : typeof t.atMs === 'number'
                  ? t.atMs
                  : Date.now(),
            hasCachedAudio: Boolean(t.hasCachedAudio),
          }));
        const summary =
          optStr(recordObj, 'summary', method) ??
          optStr(recordObj, 'description', method) ??
          (nestedCall ? optStr(nestedCall, 'summary', method) ?? optStr(nestedCall, 'description', method) : undefined);
        const ending =
          optStr(recordObj, 'ending', method) ??
          (nestedCall ? optStr(nestedCall, 'ending', method) : undefined);
        return { handled: true, value: r.deps.voice.recordVoiceCall({
          agentId,
          userId: auth.user.id,
          callId,
          startedAtMs,
          endedAtMs,
          durationMs,
          turns,
          summary,
          ending,
          audioBase64: optStr(recordObj, 'audioBase64', method),
          dedupeWindowMs: 10_000,
        }) };
      }

case 'setVoiceCallPresence':

case 'nudgeVoiceCall': {
        const id = optStr(args, 'id', method) ?? (args.record && typeof args.record === 'object' ? optStr(args.record as Args, 'agentId', method) : undefined);
        if (id) r.deps.auth.assertAgentAccess(auth, id);
        return { handled: true, value: null };
      }

case 'listLibraryPins': {
        const agentId = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, agentId);
        return { handled: true, value: { ok: true, pins: r.deps.db.listLibraryPins(agentId) } };
      }

case 'setLibraryPin': {
        const agentId = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, agentId);
        const targetKind = str(args, 'targetKind', method, { min: 1 });
        if (!['file', 'doc', 'canvas', 'message', 'link'].includes(targetKind)) {
          throw badRequest(`${method}: invalid targetKind`);
        }
        const targetId = str(args, 'targetId', method, { min: 1 });
        const pinned = optBool(args, 'pinned', method) ?? true;
        const result = r.deps.db.setLibraryPin({
          agentId,
          userId: auth.user.id,
          targetKind: targetKind as 'file' | 'doc' | 'canvas' | 'message' | 'link',
          targetId,
          pinned,
          title: optStr(args, 'title', method),
          subtitle: optStr(args, 'subtitle', method),
          metadata: args.metadata && typeof args.metadata === 'object' && !Array.isArray(args.metadata)
            ? (args.metadata as Record<string, unknown>)
            : undefined,
        });
        return { handled: true, value: { ok: true, ...result } };
      }

case 'getDocumentPayload': {
        const docId = optStr(args, 'docId', method) ?? str(args, 'id', method, { min: 1 });
        const doc = r.deps.db.getLibraryDoc(docId);
        if (!doc) throw notFound(`document not found: ${docId}`);
        r.deps.auth.assertAgentAccess(auth, doc.agentId);
        return { handled: true, value: { ok: true, doc } };
      }

case 'connectors.list': {
        return { handled: true, value: {
          ok: true,
          connectors: r.deps.connectors.listInstalled(),
          catalog: r.deps.connectors.listCatalog(),
        } };
      }

case 'connectors.catalog': {
        return { handled: true, value: {
          ok: true,
          items: r.deps.connectors.listCatalog(
            optStr(args, 'category', method),
            optStr(args, 'query', method),
          ),
        } };
      }

case 'connectors.install': {
        return { handled: true, value: {
          ok: true,
          connector: r.deps.connectors.installConnector(
            args as Parameters<ConnectorsManager['installConnector']>[0],
          ),
        } };
      }

case 'connectors.update': {
        const id = str(args, 'id', method, { min: 1 });
        return { handled: true, value: {
          ok: true,
          connector: r.deps.connectors.updateConnector(
            id,
            args as Parameters<ConnectorsManager['updateConnector']>[1],
          ),
        } };
      }

case 'connectors.delete': {
        const id = str(args, 'id', method, { min: 1 });
        const deleted = r.deps.connectors.deleteConnector(id);
        if (!deleted) throw notFound(`connector not found: ${id}`);
        return { handled: true, value: { ok: true, id } };
      }

case 'connectors.test': {
        const id = str(args, 'id', method, { min: 1 });
        return { handled: true, value: await r.deps.connectors.testConnector(id) };
      }

case 'connectors.accounts.add': {
        const connectorId = str(args, 'connectorId', method, { min: 1 });
        return { handled: true, value: {
          ok: true,
          account: r.deps.connectors.addAccount(
            connectorId,
            args as Parameters<ConnectorsManager['addAccount']>[1],
          ),
        } };
      }

case 'connectors.accounts.rename': {
        const connectorId = str(args, 'connectorId', method, { min: 1 });
        const accountId = str(args, 'accountId', method, { min: 1 });
        const label = str(args, 'label', method, { min: 1 });
        return { handled: true, value: {
          ok: true,
          account: r.deps.connectors.renameAccount(connectorId, accountId, label),
        } };
      }

case 'connectors.accounts.remove': {
        const connectorId = str(args, 'connectorId', method, { min: 1 });
        const accountId = str(args, 'accountId', method, { min: 1 });
        r.deps.connectors.removeAccount(connectorId, accountId);
        return { handled: true, value: { ok: true } };
      }

case 'connectors.import': {
        return { handled: true, value: r.deps.connectors.importPackage(args.package ?? args) };
      }

case 'connectors.export': {
        return { handled: true, value: r.deps.connectors.exportPackage(optStr(args, 'id', method)) };
      }

case 'agents.toolPermissions.get': {
        const agentId = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, agentId);
        return { handled: true, value: r.deps.connectors.getBotToolPermissions(agentId) };
      }

case 'agents.toolPermissions.set': {
        const agentId = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, agentId);
        return { handled: true, value: r.deps.connectors.setBotToolPermissions(
          agentId,
          args as Parameters<ConnectorsManager['setBotToolPermissions']>[1],
        ) };
      }

case 'setBotModelRoute': {
        const agentId = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        const rec = r.deps.auth.assertAgentAccess(auth, agentId);
        if (rec.isGroup) {
          throw badRequest("Group chats inherit the speaking bot's model route");
        }
        if (!('profileId' in args)) {
          throw badRequest(`${method}: profileId is required (string or null)`);
        }
        const profileId =
          args.profileId === null
            ? null
            : typeof args.profileId === 'string'
              ? args.profileId.trim()
              : undefined;
        if (profileId === undefined || profileId === '') {
          throw badRequest(`${method}: profileId must be a non-empty string or null`);
        }
        let effort: EffortLevel = 'default';
        if (args.effort !== undefined) {
          const parsedEffort = EffortLevelSchema.safeParse(args.effort);
          if (!parsedEffort.success) {
            throw badRequest(`${method}: invalid effort level`);
          }
          effort = parsedEffort.data;
        }
        let fallbacks: RouteFallback[] = [];
        if (args.fallbacks !== undefined) {
          if (!Array.isArray(args.fallbacks) || args.fallbacks.length > 12) {
            throw badRequest(`${method}: fallbacks must be an array of at most 12 items`);
          }
          fallbacks = args.fallbacks.map((fb) => {
            const parsedFb = RouteFallbackSchema.safeParse(fb);
            if (!parsedFb.success) throw badRequest(`${method}: invalid fallback route entry`);
            return parsedFb.data;
          });
        }
        const wasBusy = r.deps.kernel.isAgentBusy(agentId);
        const mutated = r.deps.db.mutateModelConfig<ModelRoute | null>((cfg) => {
          if (profileId !== null && !cfg.profiles.some((p) => p.id === profileId)) {
            throw badRequest(`unknown profileId: ${profileId}`);
          }
          if (auth.user.role !== 'admin') {
            const quota = r.deps.db.getUserQuota(auth.user.id);
            if (!quota.enabled) {
              throw forbidden('account model usage is disabled by administrator');
            }
            const checkProfileAllowed = (pid: string) => {
              const prof = cfg.profiles.find((p) => p.id === pid);
              if (!prof) return;
              if (quota.allowedProfileIds && quota.allowedProfileIds.length > 0 && !quota.allowedProfileIds.includes(pid)) {
                throw forbidden(`model profile "${pid}" is not permitted for this account`);
              }
              if (
                quota.allowedProviderIds &&
                quota.allowedProviderIds.length > 0 &&
                !quota.allowedProviderIds.includes(prof.providerId)
              ) {
                throw forbidden(`model provider "${prof.providerId}" is not permitted for this account`);
              }
            };
            if (profileId !== null) checkProfileAllowed(profileId);
            for (const fb of fallbacks) checkProfileAllowed(fb.profileId);
          }
          for (const fb of fallbacks) {
            if (!cfg.profiles.some((p) => p.id === fb.profileId)) {
              throw badRequest(`unknown fallback profileId: ${fb.profileId}`);
            }
          }
          cfg.botRoutes = cfg.botRoutes ?? {};
          if (profileId === null) {
            delete cfg.botRoutes[agentId];
            return { config: cfg, result: null };
          }
          const prevRoute = cfg.botRoutes[agentId];
          const nextRoute: ModelRoute = {
            profileId,
            effort: args.effort !== undefined ? effort : prevRoute?.effort ?? 'default',
            fallbacks: args.fallbacks !== undefined ? fallbacks : prevRoute?.fallbacks ?? [],
          };
          cfg.botRoutes[agentId] = nextRoute;
          return { config: cfg, result: nextRoute };
        });
        const revision = String(mutated.revision);
        if (!wasBusy) {
          r.deps.hotReloadConfig?.('models', agentId);
          r.deps.bus.publish(
            'agent-upserted',
            { activeAgentId: agentId, agent: r.deps.db.toAgentSummary(rec, false) },
            { ownerUserId: rec.ownerUserId, agentId },
          );
          return { handled: true, value: { ok: true, agentId, applied: 'immediate', wasBusy: false, route: mutated.result, revision } };
        }
        r.deps.bus.publish('model-config', {
          revision,
          updatedAt: mutated.updatedAt,
          changedAgentId: agentId,
          scope: 'models',
        });
        return { handled: true, value: { ok: true, agentId, applied: 'next_turn', wasBusy: true, route: mutated.result, revision } };
      }

default: {
        // Fallback for remaining open/admin RPC methods declared in Appendix A
        if (method === 'updateForeverBox' || method === 'updateHostNow') {
          return { handled: true, value: null };
        }
        if (method === 'publishSkill' || method === 'resyncPublishedSkill' || method === 'unpublishSkill') {
          const wfId = str(args, 'workflowId', method, { min: 1 });
          const cur = r.deps.db.db.prepare('SELECT id, agent_id FROM skills WHERE id = ?').get(wfId) as
            | { id: string; agent_id: string | null }
            | undefined;
          if (!cur) throw notFound(`skill not found: ${wfId}`);
          if (cur.agent_id) {
            r.deps.auth.assertAgentAccess(auth, cur.agent_id);
          } else if (auth.user.role !== 'admin') {
            throw forbidden('admin role required to publish/unpublish global skill');
          }
          const pub = method === 'unpublishSkill' ? 0 : 1;
          r.deps.db.db.prepare('UPDATE skills SET published = ?, updated_at_ms = ? WHERE id = ?').run(pub, Date.now(), wfId);
          return { handled: true, value: { ok: true } };
        }
        if (method === 'skillsCatalog') {
          const rows =
            auth.user.role === 'admin'
              ? r.deps.db.db.prepare('SELECT id, name, description, published FROM skills').all()
              : r.deps.db.db
                  .prepare(
                    `SELECT s.id, s.name, s.description, s.published
                     FROM skills s
                     LEFT JOIN agents a ON a.id = s.agent_id
                     WHERE s.published = 1 OR a.owner_user_id = ?`,
                  )
                  .all(auth.user.id);
          return { handled: true, value: { items: rows } };
        }
        if (method === 'getMcpState' || method === 'listBoxMcpServers') {
          return { handled: true, value: { servers: r.deps.connectors.listInstalled() } };
        }
        if (method === 'getMcpCatalog') {
          return { handled: true, value: { items: r.deps.connectors.listCatalog() } };
        }
        if (method === 'installMcpEntry') {
          return { handled: true, value: { connector: r.deps.connectors.installConnector(args as Parameters<ConnectorsManager['installConnector']>[0]) } };
        }
        if (method === 'removeMcpServer') {
          const id = optStr(args, 'id', method) ?? str(args, 'serverId', method, { min: 1 });
          r.deps.connectors.deleteConnector(id);
          return { handled: true, value: { ok: true } };
        }
        if (method === 'toggleMcpToolDisabled') {
          const serverId = str(args, 'serverId', method, { min: 1 });
          const toolName = str(args, 'toolName', method, { min: 1 });
          const disabled = optBool(args, 'disabled', method) ?? true;
          return { handled: true, value: r.deps.connectors.toggleToolDisabled(serverId, toolName, disabled) };
        }
        if (method === 'listBotTemplates') {
          const rows = r.deps.db.db
            .prepare('SELECT id, share_id, name, title, description, payload_json, is_public, created_at_ms, updated_at_ms FROM bot_templates WHERE user_id = ? OR is_public = 1 ORDER BY updated_at_ms DESC')
            .all(auth.user.id) as Record<string, unknown>[];
          return { handled: true, value: {
            templates: rows.map((r) => ({
              id: String(r.id),
              ...(r.share_id ? { shareId: String(r.share_id) } : {}),
              name: String(r.name),
              title: String(r.title ?? ''),
              description: String(r.description ?? ''),
              public: Boolean(r.is_public),
              createdAtMs: Number(r.created_at_ms),
              updatedAtMs: Number(r.updated_at_ms),
            })),
          } };
        }
        if (method === 'getAgentAvatar' || method === 'getAgentNotificationAvatar') {
          const id = str(args, 'id', method, { min: 1 });
          const rec = r.deps.auth.assertAgentAccess(auth, id);
          if (rec.avatarPath && fs.existsSync(rec.avatarPath)) {
            return { handled: true, value: { dataUrl: `data:image/png;base64,${fs.readFileSync(rec.avatarPath).toString('base64')}` } };
          }
          return { handled: true, value: { dataUrl: null } };
        }
        throw notFound(`unknown RPC method: ${method}`);
      }

  }
}
