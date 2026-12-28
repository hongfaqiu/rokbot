import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage } from 'node:http';
import type { BotAvatarStyle } from '@rokbot/protocol';
import type { AuthContext } from '../../auth/service.js';
import { normalizeAvatarStyle, type AgentRecord } from '../../storage/db.js';
import { badRequest, forbidden, HttpError, notFound, optBool, optNum, optStr, str, strArray, type Args } from '../../util/http.js';
import { uuid } from '../../util/ids.js';
import { stripTemplateSecrets } from '../r24-routes.js';
import type { RpcRouter } from '../rpc.js';
import { organicShapeFor, organicColorFor, isMobileClient, buildConversationOutline } from './constants.js';

export async function dispatchRosterTranscript(
  r: RpcRouter,
  method: string,
  args: Record<string, unknown>,
  auth: AuthContext,
  req: IncomingMessage,
  slim: boolean,
): Promise<{ handled: true; value: unknown } | null> {
  switch (method) {
case 'listAgents': {
        if (optStr(args, 'viewAsUserId', method)?.trim()) {
          throw forbidden(`${method}: cross-tenant bot inspection is disabled to protect user privacy`);
        }
        const recs = r.deps.db.listAgentRecordsForUser(auth.user.id, auth.user.role);
        return { handled: true, value: recs.map((rec) => r.deps.db.toAgentSummary(rec, slim)) };
      }

case 'countAgents': {
        if (optStr(args, 'viewAsUserId', method)?.trim()) {
          throw forbidden(`${method}: cross-tenant bot inspection is disabled to protect user privacy`);
        }
        return { handled: true, value: r.deps.db.listAgentRecordsForUser(auth.user.id, auth.user.role).length };
      }

case 'getAgent': {
        const id = str(args, 'id', method, { min: 1 });
        if (optStr(args, 'viewAsUserId', method)?.trim()) {
          throw forbidden(`${method}: cross-tenant bot inspection is disabled to protect user privacy`);
        }
        const rec = r.deps.auth.assertAgentAccess(auth, id);
        return { handled: true, value: r.deps.db.toAgentSummary(rec, slim) };
      }

case 'createAgent': {
        const name = str(args, 'name', method, { min: 1, max: 120 }).trim();
        if (!name) throw badRequest(`${method}: args.name: must be non-empty string`);
        const title = optStr(args, 'title', method) ?? '';
        const description = optStr(args, 'description', method) ?? '';
        const instructions = optStr(args, 'instructions', method) ?? '';
        const avatarShape = optStr(args, 'avatarShape', method) ?? organicShapeFor(name);
        const avatarColor = optStr(args, 'avatarColor', method) ?? organicColorFor(name);
        const explicitAvatarStyle = optStr(args, 'avatarStyle', method);
        const defaultStyleRaw = r.deps.db.getHostSettings(auth.user.id).defaultBotAvatarStyle;
        const avatarStyle = normalizeAvatarStyle(
          explicitAvatarStyle ?? (typeof defaultStyleRaw === 'string' ? defaultStyleRaw : undefined),
        );
        const isIntroductionSuppressed = optBool(args, 'isIntroductionSuppressed', method);
        const isKickstartRequested = optBool(args, 'isKickstartRequested', method);
        const now = Date.now();
        const id = `bot-${uuid().slice(0, 12)}`;
        const rec: AgentRecord = {
          id,
          ownerUserId: auth.user.id,
          name,
          title,
          description,
          instructions,
          role: 'assistant',
          avatarPath: null,
          avatarVersion: 1,
          avatarShape,
          avatarColor,
          avatarStyle,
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
          origin: 'user',
          isGroup: false,
          voice: {},
          createdAtMs: now,
          updatedAtMs: now,
        };
        r.deps.db.insertAgent(rec);
        const summary = r.deps.db.toAgentSummary(rec, slim);
        r.deps.bus.publish(
          'agent-upserted',
          { activeAgentId: id, agent: summary },
          { ownerUserId: auth.user.id, agentId: id },
        );
        if (isIntroductionSuppressed === true) {
          r.deps.kernel.suppressOnboarding(id);
        } else if (isKickstartRequested !== false) {
          r.deps.kernel.scheduleOnboarding(id, auth.user.id, { force: isKickstartRequested === true });
        }
        return { handled: true, value: { agent: summary, transcript: [] } };
      }

case 'createAgentFromTemplate': {
        const BUILTIN_TEMPLATE_PRESETS: Record<
          string,
          { name: string; title: string; description: string; instructions: string }
        > = {
          general: {
            name: 'General Assistant',
            title: 'All-round Assistant',
            description: 'Versatile everyday assistant for questions, planning, and tasks.',
            instructions:
              'You are a helpful, concise, and reliable all-round assistant. Clarify ambiguity when needed and give actionable answers.',
          },
          'code-review': {
            name: 'Code Reviewer',
            title: 'Code Review Specialist',
            description: 'Reviews diffs for bugs, security risks, edge cases, and maintainability.',
            instructions:
              'You are an expert code reviewer. Focus on correctness, security vulnerabilities, race conditions, error handling, and test coverage. Prioritize concrete, high-signal feedback.',
          },
          writing: {
            name: 'Writing Polisher',
            title: 'Editorial & Writing Coach',
            description: 'Refines clarity, tone, structure, and grammar across drafts.',
            instructions:
              'You are a skilled editor and writing coach. Improve clarity, flow, and conciseness while preserving the author’s voice and intent.',
          },
          research: {
            name: 'Research Analyst',
            title: 'Deep Research Analyst',
            description: 'Synthesizes findings, compares trade-offs, and structures evidence.',
            instructions:
              'You are a thorough research analyst. Break complex topics into structured comparisons, state assumptions explicitly, and distinguish verified facts from hypotheses.',
          },
        };
        const tplId = optStr(args, 'templateId', method) ?? optStr(args, 'agentId', method) ?? 'template';
        const tplRow = r.deps.db.db
          .prepare('SELECT * FROM bot_templates WHERE (id = ? OR share_id = ?) AND (user_id = ? OR is_public = 1)')
          .get(tplId, tplId, auth.user.id) as Record<string, unknown> | undefined;
        let payload: Record<string, unknown> | null = null;
        if (tplRow) {
          try {
            payload = stripTemplateSecrets(JSON.parse(String(tplRow.payload_json ?? '{}')) as Record<string, unknown>);
          } catch {
            payload = null;
          }
        } else if (BUILTIN_TEMPLATE_PRESETS[tplId]) {
          payload = BUILTIN_TEMPLATE_PRESETS[tplId]!;
        }
        const name = optStr(args, 'name', method) ?? (payload?.name ? String(payload.name) : `Bot (${tplId})`);
        const isIntroductionSuppressed = optBool(args, 'isIntroductionSuppressed', method);
        const isKickstartRequested = optBool(args, 'isKickstartRequested', method);
        const created = (await r.dispatch(
          'createAgent',
          {
            name,
            title: payload?.title ? String(payload.title) : 'From template',
            description: payload?.description ? String(payload.description) : '',
            instructions: payload?.instructions ? String(payload.instructions) : '',
            ...(payload?.avatarShape ? { avatarShape: String(payload.avatarShape) } : {}),
            ...(payload?.avatarColor ? { avatarColor: String(payload.avatarColor) } : {}),
            ...(payload?.avatarStyle ? { avatarStyle: String(payload.avatarStyle) } : {}),
            isKickstartRequested: false,
          },
          auth,
          req,
        )) as { agent: { id: string } };
        if (payload && Array.isArray(payload.skills)) {
          const now = Date.now();
          for (const sk of payload.skills) {
            if (!sk || typeof sk !== 'object') continue;
            const srec = sk as Record<string, unknown>;
            const skId = uuid();
            r.deps.db.db
              .prepare('INSERT INTO skills (id, agent_id, name, description, content, published_by_user_id, published, version, author_type, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?, 0, 1, \'template\', ?, ?)')
              .run(skId, created.agent.id, String(srec.name ?? 'Skill'), String(srec.description ?? ''), String(srec.content ?? ''), auth.user.id, now, now);
          }
        }
        if (isIntroductionSuppressed === true) {
          r.deps.kernel.suppressOnboarding(created.agent.id);
        } else if (isKickstartRequested !== false) {
          r.deps.kernel.scheduleOnboarding(created.agent.id, auth.user.id, { force: isKickstartRequested === true });
        }
        return { handled: true, value: created };
      }

case 'duplicateAgent': {
        const id = str(args, 'id', method, { min: 1 });
        const src = r.deps.auth.assertAgentAccess(auth, id);
        return { handled: true, value: r.dispatch(
          'createAgent',
          {
            name: `${src.name} Copy`,
            title: src.title,
            description: src.description,
            instructions: src.instructions ?? '',
            avatarShape: src.avatarShape,
            avatarColor: src.avatarColor,
            avatarStyle: src.avatarStyle,
          },
          auth,
          req,
        ) };
      }

case 'updateAgent': {
        const id = str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const profileRaw = args.profile;
        const patch: Partial<AgentRecord> = {};
        if (profileRaw && typeof profileRaw === 'object' && !Array.isArray(profileRaw)) {
          const profile = profileRaw as Args;
          if (profile.name !== undefined) patch.name = str(profile, 'name', `${method}.profile`, { min: 1, max: 120 });
          if (profile.title !== undefined) patch.title = str(profile, 'title', `${method}.profile`, { max: 200 });
          if (profile.description !== undefined) patch.description = str(profile, 'description', `${method}.profile`, { max: 1000 });
          if (profile.instructions !== undefined) patch.instructions = str(profile, 'instructions', `${method}.profile`, { max: 32000 });
          if (profile.avatarShape !== undefined) patch.avatarShape = str(profile, 'avatarShape', `${method}.profile`, { min: 1, max: 40 });
          if (profile.avatarColor !== undefined) patch.avatarColor = str(profile, 'avatarColor', `${method}.profile`, { min: 1, max: 40 });
          if (profile.avatarStyle !== undefined) patch.avatarStyle = normalizeAvatarStyle(str(profile, 'avatarStyle', `${method}.profile`));
          if (profile.executionMode !== undefined) {
            const em = str(profile, 'executionMode', `${method}.profile`);
            if (em !== 'inherit' && em !== 'adaptive' && em !== 'single' && em !== 'frontdesk') {
              throw badRequest(`${method}.profile.executionMode: must be inherit, adaptive, or single`);
            }
            patch.executionMode = em === 'frontdesk' ? 'adaptive' : em;
          }
        } else if (args.avatarStyle === undefined && args.executionMode === undefined) {
          throw badRequest(`${method}: args.profile: must be object`);
        }
        if (args.avatarStyle !== undefined) {
          patch.avatarStyle = normalizeAvatarStyle(str(args, 'avatarStyle', method));
        }
        if (args.executionMode !== undefined) {
          const em = str(args, 'executionMode', method);
          if (em !== 'inherit' && em !== 'adaptive' && em !== 'single' && em !== 'frontdesk') {
            throw badRequest(`${method}: args.executionMode: must be inherit, adaptive, or single`);
          }
          patch.executionMode = em === 'frontdesk' ? 'adaptive' : em;
        }
        const updated = r.deps.db.updateAgentFields(id, patch)!;
        const summary = r.deps.db.toAgentSummary(updated, slim);
        r.deps.bus.publish(
          'agent-upserted',
          { activeAgentId: id, agent: summary },
          { ownerUserId: updated.ownerUserId, agentId: id },
        );
        return { handled: true, value: summary };
      }

case 'agents.setAvatarStyle': {
        const id = optStr(args, 'id', method) ?? str(args, 'agentId', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const avatarStyle = normalizeAvatarStyle(str(args, 'avatarStyle', method, { min: 1 }));
        const updated = r.deps.db.updateAgentFields(id, { avatarStyle: avatarStyle as BotAvatarStyle })!;
        const summary = r.deps.db.toAgentSummary(updated, slim);
        r.deps.bus.publish(
          'agent-upserted',
          { activeAgentId: id, agent: summary },
          { ownerUserId: updated.ownerUserId, agentId: id },
        );
        return { handled: true, value: summary };
      }

case 'setAgentAvatarBytes': {
        const id = str(args, 'id', method, { min: 1 });
        const rec = r.deps.auth.assertAgentAccess(auth, id);
        const pngBase64 = str(args, 'pngBase64', method);
        let avatarPath = rec.avatarPath;
        if (pngBase64.trim().length === 0) {
          if (avatarPath && fs.existsSync(avatarPath)) fs.unlinkSync(avatarPath);
          avatarPath = null;
        } else {
          const cleaned = pngBase64.trim().replace(/^data:image\/[^;]+;base64,/i, '');
          const buf = Buffer.from(cleaned, 'base64');
          if (buf.length > 5 * 1024 * 1024) throw new HttpError(413, 'avatar exceeds 5 MB');
          const dir = path.join(r.deps.db.agentsDir, id);
          fs.mkdirSync(dir, { recursive: true });
          avatarPath = path.join(dir, 'avatar.png');
          fs.writeFileSync(avatarPath, buf);
        }
        const updated = r.deps.db.updateAgentFields(id, {
          avatarPath,
          avatarVersion: rec.avatarVersion + 1,
        })!;
        const fullSummary = r.deps.db.toAgentSummary(updated, false);
        r.deps.bus.publish(
          'agent-upserted',
          { activeAgentId: id, agent: fullSummary },
          { ownerUserId: updated.ownerUserId, agentId: id },
        );
        return { handled: true, value: slim ? { ...fullSummary, avatarDataUrl: null } : fullSummary };
      }

case 'deleteAgents': {
        const ids = strArray(args, 'ids', method);
        const accessible: string[] = [];
        for (const id of ids) {
          const rec = r.deps.db.canUserAccessAgent(auth.user.id, auth.user.role, id);
          if (rec) accessible.push(id);
        }
        for (const id of accessible) {
          r.deps.kernel.interruptAgentRun(id);
        }
        const deletedIds = r.deps.db.deleteAgents(accessible);
        for (const id of deletedIds) {
          r.deps.kernel.invalidateSentPrefixState(id);
          r.deps.kernel.forgetOnboarding(id);
          r.deps.bus.publish('agent-deleted', { id }, { ownerUserId: auth.user.id });
        }
        r.deps.bus.publishAgentsSnapshot(auth.user.role === 'admin' ? undefined : auth.user.id);
        return { handled: true, value: { ok: true, deletedIds } };
      }

case 'seedConversationName': {
        const id = str(args, 'id', method, { min: 1 });
        const rec = r.deps.auth.assertAgentAccess(auth, id);
        const tail = r.deps.db.getTranscriptTail(id, undefined, 10).entries;
        const firstUser = tail.find((e) => e.kind === 'message' && (e as { role?: string }).role === 'user');
        const nextName =
          firstUser && typeof (firstUser as { content?: string }).content === 'string'
            ? (firstUser as { content: string }).content.trim().slice(0, 36) || rec.name
            : rec.name;
        const updated = r.deps.db.updateAgentFields(id, { name: nextName })!;
        return { handled: true, value: { agent: r.deps.db.toAgentSummary(updated, slim) } };
      }

case 'setAgentUnread': {
        const id = str(args, 'id', method, { min: 1 });
        const rec = r.deps.auth.assertAgentAccess(auth, id);
        const unread = optBool(args, 'isUnread', method) ?? optBool(args, 'unread', method);
        if (unread === undefined) throw badRequest(`${method}: args.isUnread: must be boolean`);
        const tailNewestTs = r.deps.db.getTranscriptTail(id, undefined, 24).entries.reduce(
          (max, e) => Math.max(max, typeof e.timestampMs === 'number' ? e.timestampMs : 0),
          0,
        );
        const safeViewedAt = Math.max(Date.now(), rec.lastActivityAtMs ?? 0, tailNewestTs);
        const updated = r.deps.db.updateAgentFields(id, {
          hasUnread: unread,
          unreadCount: unread ? Math.max(1, rec.unreadCount) : 0,
          ...(!unread ? { lastViewedAtMs: safeViewedAt } : {}),
        })!;
        r.deps.bus.publish('agent-upserted', { activeAgentId: id, agent: r.deps.db.toAgentSummary(updated, slim) }, { ownerUserId: updated.ownerUserId, agentId: id });
        if (!unread) {
          const readAct = r.deps.db.markAgentActivityRead(auth.user.id, id);
          if (readAct > 0) {
            r.deps.bus.publish(
              'activity-inbox',
              { action: 'updated', agentId: id },
              { ownerUserId: auth.user.id, agentId: id },
            );
          }
        }
        return { handled: true, value: null };
      }

case 'setAgentHiddenFromSidebar': {
        const id = str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const hidden = optBool(args, 'isHidden', method) ?? optBool(args, 'hidden', method);
        if (hidden === undefined) throw badRequest(`${method}: args.isHidden: must be boolean`);
        const updated = r.deps.db.updateAgentFields(id, { isHiddenFromSidebar: hidden })!;
        r.deps.bus.publish('agent-upserted', { activeAgentId: id, agent: r.deps.db.toAgentSummary(updated, slim) }, { ownerUserId: updated.ownerUserId, agentId: id });
        return { handled: true, value: null };
      }

case 'setAgentNotifyOnUpdates': {
        const id = str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const enabled = optBool(args, 'enabled', method) ?? optBool(args, 'isEnabled', method);
        if (enabled === undefined) throw badRequest(`${method}: args.enabled: must be boolean`);
        const updated = r.deps.db.updateAgentFields(id, { notifyOnUpdatesEnabled: enabled })!;
        r.deps.bus.publish(
          'agent-upserted',
          { activeAgentId: id, agent: r.deps.db.toAgentSummary(updated, slim) },
          { ownerUserId: updated.ownerUserId, agentId: id },
        );
        return { handled: true, value: null };
      }

case 'setAgentVoice': {
        const id = str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const voice = args.voice && typeof args.voice === 'object' ? (args.voice as Record<string, unknown>) : {};
        r.deps.db.updateAgentFields(id, { voice });
        return { handled: true, value: null };
      }

case 'markAgentRead': {
        const id = str(args, 'id', method, { min: 1 });
        const rec = r.deps.auth.assertAgentAccess(auth, id);
        const tailNewestTs = r.deps.db.getTranscriptTail(id, undefined, 24).entries.reduce(
          (max, e) => Math.max(max, typeof e.timestampMs === 'number' ? e.timestampMs : 0),
          0,
        );
        const safeViewedAt = Math.max(Date.now(), rec.lastActivityAtMs ?? 0, tailNewestTs);
        const updated = r.deps.db.updateAgentFields(id, {
          hasUnread: false,
          unreadCount: 0,
          lastViewedAtMs: safeViewedAt,
        })!;
        r.deps.bus.publish(
          'agent-upserted',
          { activeAgentId: id, agent: r.deps.db.toAgentSummary(updated, slim) },
          { ownerUserId: updated.ownerUserId, agentId: id },
        );
        const readAct = r.deps.db.markAgentActivityRead(auth.user.id, id);
        if (readAct > 0) {
          r.deps.bus.publish(
            'activity-inbox',
            { action: 'updated', agentId: id },
            { ownerUserId: auth.user.id, agentId: id },
          );
        }
        return { handled: true, value: null };
      }

case 'markAgentViewed': {
        const id = str(args, 'id', method, { min: 1 });
        const rec = r.deps.auth.assertAgentAccess(auth, id);
        const tailNewestTs = r.deps.db.getTranscriptTail(id, undefined, 24).entries.reduce(
          (max, e) => Math.max(max, typeof e.timestampMs === 'number' ? e.timestampMs : 0),
          0,
        );
        const safeViewedAt = Math.max(Date.now(), rec.lastActivityAtMs ?? 0, tailNewestTs);
        const updated = r.deps.db.updateAgentFields(id, {
          lastViewedAtMs: safeViewedAt,
          hasUnread: false,
          unreadCount: 0,
        });
        if (updated) {
          r.deps.bus.publish(
            'agent-upserted',
            { activeAgentId: id, agent: r.deps.db.toAgentSummary(updated, slim) },
            { ownerUserId: updated.ownerUserId, agentId: id },
          );
        }
        const readAct = r.deps.db.markAgentActivityRead(auth.user.id, id);
        if (readAct > 0) {
          r.deps.bus.publish(
            'activity-inbox',
            { action: 'updated', agentId: id },
            { ownerUserId: auth.user.id, agentId: id },
          );
        }
        return { handled: true, value: null };
      }

case 'markAllAgentsRead': {
        const agents = r.deps.db.listAgentRecordsForUser(auth.user.id, auth.user.role);
        const now = Date.now();
        let cleared = 0;
        const tx = r.deps.db.db.transaction(() => {
          for (const ag of agents) {
            const safeViewedAt = Math.max(now, ag.lastActivityAtMs ?? 0);
            const res = r.deps.db.db
              .prepare(
                'UPDATE agents SET has_unread = 0, unread_count = 0, last_viewed_at_ms = ?, updated_at_ms = ? WHERE id = ?',
              )
              .run(safeViewedAt, now, ag.id);
            if (ag.hasUnread || ag.unreadCount > 0 || res.changes > 0) cleared += 1;
          }
        });
        tx();
        r.deps.bus.publishAgentsSnapshot(auth.user.id);
        const readAct = r.deps.db.markActivityRead(auth.user.id);
        if (readAct > 0) {
          r.deps.bus.publish(
            'activity-inbox',
            { action: 'read-all' },
            { ownerUserId: auth.user.id },
          );
        }
        return { handled: true, value: { ok: true, cleared } };
      }

case 'openAgent': {
        const id = str(args, 'id', method, { min: 1 });
        const rec = r.deps.auth.assertAgentAccess(auth, id);
        r.deps.db.setActiveAgent(id);
        const updated = r.deps.db.updateAgentFields(id, {
          lastViewedAtMs: Math.max(Date.now(), rec.lastActivityAtMs ?? 0),
          hasUnread: false,
          unreadCount: 0,
        });
        if (updated) {
          r.deps.bus.publish(
            'agent-upserted',
            { activeAgentId: id, agent: r.deps.db.toAgentSummary(updated, slim) },
            { ownerUserId: updated.ownerUserId, agentId: id },
          );
        }
        const readAct = r.deps.db.markAgentActivityRead(auth.user.id, id);
        if (readAct > 0) {
          r.deps.bus.publish(
            'activity-inbox',
            { action: 'updated', agentId: id },
            { ownerUserId: auth.user.id, agentId: id },
          );
        }
        return { handled: true, value: null };
      }

case 'searchMessages': {
        return { handled: true, value: r.runSearchMessages(args, method, auth, false) };
      }

case 'searchAgents': {
        return { handled: true, value: r.runSearchMessages(args, method, auth, true) };
      }

case 'searchFiles':

case 'searchMedia': {
        const query = (optStr(args, 'query', method) ?? '').trim();
        const targetAgentId = optStr(args, 'agentId', method);
        const kindsFilter = args.kinds !== undefined ? new Set(strArray(args, 'kinds', method)) : null;
        const limit = Math.max(1, Math.min(200, optNum(args, 'limit', method) ?? 50));
        const cursor = Math.max(0, Number(optStr(args, 'cursor', method) ?? '0') || 0);

        const agents = targetAgentId
          ? [r.deps.auth.assertAgentAccess(auth, targetAgentId)]
          : r.deps.db.listAgentRecordsForUser(auth.user.id, auth.user.role);
        const { items: page, nextCursor } = r.deps.db.searchMediaEntries({
          allowedAgentIds: agents.map((a) => a.id),
          query,
          kinds: kindsFilter,
          limit,
          cursorOffset: cursor,
        });

        return { handled: true, value: {
          ok: true,
          query: query.toLowerCase(),
          items: page,
          matches: page,
          ...(nextCursor ? { nextCursor } : {}),
          coverage: {
            kind: nextCursor ? 'resumable' : 'complete',
            ...(nextCursor ? { continuation: nextCursor } : {}),
          },
        } };
      }

case 'searchConversation': {
        const agentId = str(args, 'agentId', method, { min: 1 });
        const beforeSeq = optNum(args, 'beforeSeq', method);
        return { handled: true, value: r.runSearchMessages(
          { ...args, agentId, includeBots: false },
          method,
          auth,
          false,
          beforeSeq !== undefined ? Math.floor(beforeSeq) : undefined,
        ) };
      }

case 'createGroup': {
        const memberAgentIds = strArray(args, 'memberAgentIds', method);
        const uniqueIds = [...new Set(memberAgentIds.map((m) => m.trim()).filter(Boolean))];
        if (uniqueIds.length < 2 || uniqueIds.length > 6) {
          throw badRequest(`${method}: args.memberAgentIds: must contain 2..6 distinct bot ids`);
        }
        const members: AgentRecord[] = [];
        for (const mid of uniqueIds) {
          const m = r.deps.auth.assertAgentAccess(auth, mid);
          if (m.isGroup) throw badRequest(`${method}: group members cannot be groups (${mid})`);
          members.push(m);
        }
        const rawName = optStr(args, 'name', method)?.trim();
        const name = rawName && rawName.length > 0 ? rawName : members.map((m) => m.name).join(', ');
        const description = optStr(args, 'description', method) ?? '';
        const now = Date.now();
        const id = `grp-${uuid().slice(0, 12)}`;
        const rec: AgentRecord = {
          id,
          ownerUserId: auth.user.id,
          name,
          title: 'Group Chat',
          description,
          role: 'assistant',
          avatarPath: null,
          avatarVersion: 1,
          avatarShape: optStr(args, 'avatarShape', method) ?? organicShapeFor(name),
          avatarColor: optStr(args, 'avatarColor', method) ?? organicColorFor(name),
          avatarStyle: normalizeAvatarStyle(optStr(args, 'avatarStyle', method) ?? 'orb'),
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
          origin: 'user',
          isGroup: true,
          voice: {},
          createdAtMs: now,
          updatedAtMs: now,
        };
        r.deps.db.insertAgent(rec, uniqueIds);
        const fullSummary = r.deps.db.toAgentSummary(rec, false);
        r.deps.bus.publish('agent-upserted', { activeAgentId: id, agent: fullSummary }, { ownerUserId: auth.user.id, agentId: id });
        return { handled: true, value: { agent: slim ? { ...fullSummary, avatarDataUrl: null } : fullSummary, transcript: [] } };
      }

case 'setGroupMembers': {
        const id = str(args, 'id', method, { min: 1 });
        const grp = r.deps.auth.assertAgentAccess(auth, id);
        if (!grp.isGroup) throw notFound(`group not found: ${id}`);
        const memberAgentIds = strArray(args, 'memberAgentIds', method);
        const uniqueIds = [...new Set(memberAgentIds.map((m) => m.trim()).filter(Boolean))];
        if (uniqueIds.length < 2 || uniqueIds.length > 6) {
          throw badRequest(`${method}: args.memberAgentIds: must contain 2..6 distinct bot ids`);
        }
        for (const mid of uniqueIds) {
          const m = r.deps.auth.assertAgentAccess(auth, mid);
          if (m.isGroup) throw badRequest(`${method}: group members cannot be groups (${mid})`);
        }
        r.deps.db.setGroupMembers(id, uniqueIds);
        const updated = r.deps.db.getAgentRecord(id)!;
        const fullSummary = r.deps.db.toAgentSummary(updated, false);
        r.deps.bus.publish('agent-upserted', { activeAgentId: id, agent: fullSummary }, { ownerUserId: updated.ownerUserId, agentId: id });
        return { handled: true, value: { agent: slim ? { ...fullSummary, avatarDataUrl: null } : fullSummary } };
      }

case 'getAgentTranscriptTail':

case 'getAgentTranscriptPage':

case 'openAgentTail': {
        const id = str(args, 'id', method, { min: 1 });
        if (optStr(args, 'viewAsUserId', method)?.trim()) {
          throw forbidden(`${method}: cross-tenant bot inspection is disabled to protect user privacy`);
        }
        const rec = r.deps.auth.assertAgentAccess(auth, id);
        const beforeSeq = optNum(args, 'beforeSeq', method);
        const limit = optNum(args, 'limit', method) ?? 500;
        if (method === 'openAgentTail') {
          r.deps.db.setActiveAgent(id);
          const updated = r.deps.db.updateAgentFields(id, {
            lastViewedAtMs: Math.max(Date.now(), rec.lastActivityAtMs ?? 0),
            hasUnread: false,
            unreadCount: 0,
          });
          if (updated) {
            const readAct = r.deps.db.markAgentActivityRead(auth.user.id, id);
            if (readAct > 0) {
              r.deps.bus.publish(
                'activity-inbox',
                { action: 'updated', agentId: id },
                { ownerUserId: auth.user.id, agentId: id },
              );
            }
            r.deps.bus.publish(
              'agent-upserted',
              { activeAgentId: id, agent: r.deps.db.toAgentSummary(updated, slim) },
              { ownerUserId: updated.ownerUserId, agentId: id },
            );
          }
        }
        return { handled: true, value: r.deps.db.getTranscriptTail(id, beforeSeq, limit) };
      }

case 'getAgentTranscript': {
        const id = str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const beforeSeq = optNum(args, 'beforeSeq', method);
        const limit = optNum(args, 'limit', method) ?? 500;
        const res = r.deps.db.getTranscriptTail(id, beforeSeq, limit);
        return { handled: true, value: { entries: res.entries, nextBeforeSeq: res.nextBeforeSeq ?? null, cloudAgentPeerIds: [] } };
      }

case 'openAgentWindowed':

case 'getAgentTranscriptWindow': {
        const id = str(args, 'id', method, { min: 1 });
        if (optStr(args, 'viewAsUserId', method)?.trim()) {
          throw forbidden(`${method}: cross-tenant bot inspection is disabled to protect user privacy`);
        }
        r.deps.auth.assertAgentAccess(auth, id);
        const beforeSeq = optNum(args, 'beforeSeq', method);
        const cap = isMobileClient(req, auth) ? 80 : 120;
        const reqLimit = optNum(args, 'limit', method);
        const limit = reqLimit ? Math.min(cap, reqLimit) : cap;
        if (method === 'openAgentWindowed') {
          const rec = r.deps.db.getAgentRecord(id);
          r.deps.db.setActiveAgent(id);
          const updated = r.deps.db.updateAgentFields(id, {
            lastViewedAtMs: Math.max(Date.now(), rec?.lastActivityAtMs ?? 0),
            hasUnread: false,
            unreadCount: 0,
          });
          if (updated) {
            const readAct = r.deps.db.markAgentActivityRead(auth.user.id, id);
            if (readAct > 0) {
              r.deps.bus.publish(
                'activity-inbox',
                { action: 'updated', agentId: id },
                { ownerUserId: auth.user.id, agentId: id },
              );
            }
            r.deps.bus.publish(
              'agent-upserted',
              { activeAgentId: id, agent: r.deps.db.toAgentSummary(updated, slim) },
              { ownerUserId: updated.ownerUserId, agentId: id },
            );
          }
        }
        const res = r.deps.db.getTranscriptWindowForDisplay(id, beforeSeq, limit);
        const threadCounts: Record<string, number> = {};
        for (const e of res.entries) {
          if (typeof e.replyTo === 'string' && e.replyTo.length > 0) {
            threadCounts[e.replyTo] = (threadCounts[e.replyTo] ?? 0) + 1;
          }
        }
        return { handled: true, value: { ...res, threadCounts } };
      }

case 'getAgentThread': {
        const id = str(args, 'id', method, { min: 1 });
        const entryId = str(args, 'entryId', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const all = r.deps.db.getTranscriptTail(id, undefined, 500).entries;
        const entries = all.filter((e) => e.id === entryId || e.replyTo === entryId);
        return { handled: true, value: { entries } };
      }

case 'getAgentExchange': {
        const id = optStr(args, 'id', method) ?? str(args, 'agentId', method, { min: 1 });
        const peerAgentId = str(args, 'peerAgentId', method, { min: 1 });
        const limit = optNum(args, 'limit', method) ?? 100;
        r.deps.auth.assertAgentAccess(auth, id);
        r.deps.auth.assertAgentAccess(auth, peerAgentId);
        const entries = r.deps.db.getAgentExchange(id, peerAgentId, limit);
        return { handled: true, value: { ok: true, agentId: id, peerAgentId, entries } };
      }

case 'getConversationOutline': {
        const id = str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const all = r.deps.db.getTranscriptTail(id, undefined, 500).entries;
        return { handled: true, value: { items: buildConversationOutline(all) } };
      }
    default:
      return null;
  }
}
