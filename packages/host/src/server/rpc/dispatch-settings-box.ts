import type { IncomingMessage } from 'node:http';
import type { AuthContext } from '../../auth/service.js';
import type { TeachAnnotationStroke, TeachCursorMeta, TeachFrameTrigger } from '../../kernel/teach.js';
import { transcribeAudio } from '../external-services.js';
import { badRequest, notFound, optBool, optNum, optStr, str } from '../../util/http.js';
import { uuid } from '../../util/ids.js';
import type { RpcRouter } from '../rpc.js';
import { HOST_VERSION, HOST_CAPABILITIES } from './constants.js';

export async function dispatchSettingsBox(
  r: RpcRouter,
  method: string,
  args: Record<string, unknown>,
  auth: AuthContext,
  req: IncomingMessage,
  slim: boolean,
): Promise<{ handled: true; value: unknown } | null> {
  switch (method) {
case 'getHostSettings': {
        return { handled: true, value: r.deps.db.getHostSettings(auth.user.id) };
      }

case 'setHostSettings': {
        const { settings, fields, userScopedOnly } = r.deps.db.setHostSettings(auth.user.id, auth.user.role, args);
        if (fields.length > 0) {
          r.deps.bus.publish(
            'host-settings',
            { fields },
            { ownerUserId: userScopedOnly ? auth.user.id : auth.user.role === 'admin' ? undefined : auth.user.id },
          );
        }
        return { handled: true, value: settings };
      }

case 'getHostStatus':

case 'getHostCapabilities': {
        const agents = r.deps.db.listAgentRecordsForUser(auth.user.id, auth.user.role);
        return { handled: true, value: {
          hostVersion: HOST_VERSION,
          latestHostVersion: HOST_VERSION,
          hostUpdateAvailable: false,
          isBusy: agents.some((a) => a.isRunning),
          capabilities: HOST_CAPABILITIES,
        } };
      }

case 'setWindowFocused': {
        return { handled: true, value: null };
      }

case 'getTrays': {
        return { handled: true, value: r.deps.db.listTrays(auth.user.id) };
      }

case 'dismissTray': {
        const id = optStr(args, 'id', method) ?? str(args, 'trayId', method, { min: 1 });
        r.deps.db.dismissTray(auth.user.id, id);
        r.deps.bus.publish('tray', { trays: r.deps.db.listTrays(auth.user.id) }, { ownerUserId: auth.user.id });
        return { handled: true, value: null };
      }

case 'clearTrays': {
        r.deps.db.clearTrays(auth.user.id);
        r.deps.bus.publish('tray', { trays: [] }, { ownerUserId: auth.user.id });
        return { handled: true, value: null };
      }

case 'getAsyncTasks': {
        const id = optStr(args, 'id', method);
        if (id) r.deps.auth.assertAgentAccess(auth, id);
        return { handled: true, value: [] };
      }

case 'getForeverBoxStatus': {
        const id = optStr(args, 'id', method) ?? optStr(args, 'agentId', method);
        if (!id) throw badRequest(`${method}: args.id: must be string`);
        r.deps.auth.assertAgentAccess(auth, id);
        return { handled: true, value: r.deps.boxManager.getStatus(id, { userId: auth.user.id, deviceId: auth.device?.id }) };
      }

case 'ensureForeverBox': {
        const id = optStr(args, 'id', method) ?? optStr(args, 'agentId', method);
        if (!id) throw badRequest(`${method}: args.id: must be string`);
        r.deps.auth.assertAgentAccess(auth, id);
        const st = await r.deps.boxManager.ensureBox(id, { userId: auth.user.id, deviceId: auth.device?.id });
        r.deps.bus.publish('forever-box', st, { ownerUserId: auth.user.id, agentId: id });
        return { handled: true, value: st };
      }

case 'handBackForeverBox': {
        const id = optStr(args, 'id', method) ?? optStr(args, 'agentId', method);
        if (!id) throw badRequest(`${method}: args.id: must be string`);
        r.deps.auth.assertAgentAccess(auth, id);
        r.deps.boxManager.setHandoff(id, null);
        r.deps.boxManager.setScreenSeat(id, 'agent');
        r.deps.db.updateAgentFields(id, { awaitingUserResponse: null });
        r.deps.bus.publish('forever-box', { agentId: id, handoff: null, screenSeat: 'agent' }, { ownerUserId: auth.user.id, agentId: id });
        const resumeMessage = optStr(args, 'message', method);
        if (resumeMessage && resumeMessage.trim()) {
          r.deps.kernel.sendPrompt({
            agentId: id,
            userId: auth.user.id,
            clientNonce: uuid(),
            prompt: resumeMessage.trim(),
            recordHabit: false,
          });
        }
        return { handled: true, value: { ok: true, agentId: id, screenSeat: 'agent' } };
      }

case 'setScreenSeat': {
        const id = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const rawSeat = optStr(args, 'seat', method) ?? optStr(args, 'mode', method) ?? 'agent';
        const seat = rawSeat === 'user' || rawSeat === 'shared' ? rawSeat : 'agent';
        r.deps.boxManager.setScreenSeat(id, seat);
        r.deps.bus.publish('forever-box', { agentId: id, screenSeat: seat }, { ownerUserId: auth.user.id, agentId: id });
        return { handled: true, value: { ok: true, agentId: id, screenSeat: seat } };
      }

case 'getScreenSeat': {
        const id = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        return { handled: true, value: { ok: true, agentId: id, screenSeat: r.deps.boxManager.getScreenSeat(id) } };
      }

case 'startTeachRecording': {
        const id = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        if (!r.deps.teach) throw notFound('teach recording service unavailable');
        return { handled: true, value: r.deps.teach.startRecording(id, auth.user.id, { title: optStr(args, 'title', method) }) };
      }

case 'recordTeachEvent': {
        const id = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        if (!r.deps.teach) throw notFound('teach recording service unavailable');
        const kindRaw = optStr(args, 'kind', method) ?? 'note';
        const kind = (['click', 'double_click', 'type', 'key', 'scroll', 'navigate', 'note'].includes(kindRaw)
          ? kindRaw
          : 'note') as 'click' | 'double_click' | 'type' | 'key' | 'scroll' | 'navigate' | 'note';
        return { handled: true, value: {
          ok: true,
          event: r.deps.teach.recordEvent(id, {
            kind,
            x: optNum(args, 'x', method),
            y: optNum(args, 'y', method),
            text: optStr(args, 'text', method),
            key: optStr(args, 'key', method),
            url: optStr(args, 'url', method),
            selector: optStr(args, 'selector', method),
            label: optStr(args, 'label', method),
          }),
        } };
      }

case 'recordTeachFrame': {
        const id = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        if (!r.deps.teach) throw notFound('teach recording service unavailable');
        const imageBase64 = optStr(args, 'imageBase64', method) ?? optStr(args, 'image', method);
        if (!imageBase64) throw badRequest('imageBase64 is required');
        return { handled: true, value: r.deps.teach.recordFrame(id, {
          imageBase64,
          mimeType: optStr(args, 'mimeType', method),
          trigger: optStr(args, 'trigger', method) as TeachFrameTrigger | undefined,
          note: optStr(args, 'note', method),
          cursor: args.cursor && typeof args.cursor === 'object' ? (args.cursor as TeachCursorMeta) : undefined,
          annotations: Array.isArray(args.annotations)
            ? (args.annotations as TeachAnnotationStroke[])
            : undefined,
          caption: optStr(args, 'caption', method),
          capturedAtMs: optNum(args, 'capturedAtMs', method),
        }) };
      }

case 'recordTeachNarration': {
        const id = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        if (!r.deps.teach) throw notFound('teach recording service unavailable');
        let text = optStr(args, 'text', method)?.trim() ?? '';
        const audioBase64 = optStr(args, 'audioBase64', method);
        if (!text && audioBase64) {
          const cleanB64 = audioBase64.replace(/^data:[^;]+;base64,/i, '').trim();
          const buf = Buffer.from(cleanB64, 'base64');
          if (buf.length > 0) {
            const stt = await transcribeAudio(r.deps.db.dataDir, {
              audio: buf,
              mimeType: optStr(args, 'mimeType', method) ?? 'audio/webm',
              filename: 'teach-narration.webm',
              language: optStr(args, 'language', method),
            });
            text = stt?.text?.trim() ?? '';
          }
        }
        const segment = r.deps.teach.recordNarration(id, {
          text,
          timestampMs: optNum(args, 'timestampMs', method),
        });
        return { handled: true, value: { ok: true, text, segment } };
      }

case 'cancelTeachRecording': {
        const id = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        if (!r.deps.teach) throw notFound('teach recording service unavailable');
        return { handled: true, value: r.deps.teach.cancelRecording(id, auth.user.id) };
      }

case 'stopTeachRecording': {
        const id = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        if (!r.deps.teach) throw notFound('teach recording service unavailable');
        const shouldSynthesize = optBool(args, 'synthesize', method) === true;
        if (shouldSynthesize) {
          return { handled: true, value: await r.deps.teach.synthesizeMultimodalSkill(
            id,
            auth.user.id,
            (input) => r.deps.kernel.synthesizeTeachSkill(id, auth.user.id, input),
            { saveSkill: optBool(args, 'saveSkill', method) === true },
          ) };
        }
        return { handled: true, value: r.deps.teach.stopRecording(id, auth.user.id, {
          saveSkill: optBool(args, 'saveSkill', method),
        }) };
      }

case 'confirmTeachSkillDraft': {
        const id = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        if (!r.deps.teach) throw notFound('teach recording service unavailable');
        return { handled: true, value: r.deps.teach.confirmSkillDraft(id, auth.user.id, {
          title: optStr(args, 'title', method),
          description: optStr(args, 'description', method),
          content: optStr(args, 'content', method),
        }) };
      }

case 'discardTeachSkillDraft': {
        const id = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        if (!r.deps.teach) throw notFound('teach recording service unavailable');
        return { handled: true, value: r.deps.teach.discardSkillDraft(id, auth.user.id) };
      }

case 'getTeachRecordingStatus': {
        const id = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        if (!r.deps.teach) throw notFound('teach recording service unavailable');
        return { handled: true, value: r.deps.teach.getStatus(id) };
      }

case 'getBoxRuntimeInfo': {
        const id = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const st = await r.deps.boxManager.getStatus(id);
        return { handled: true, value: {
          ok: true,
          agentId: id,
          state: st.state,
          screenSeat: r.deps.boxManager.getScreenSeat(id),
          hostVersion: st.hostVersion,
          windows: st.windows,
        } };
      }

case 'listBoxWindows': {
        const id = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const client = await r.deps.boxManager.ensureClientForAgent(id, auth.user.id);
        if (client) {
          try {
            const winRes = await client.listWindows();
            if (Array.isArray(winRes.windows)) {
              return { handled: true, value: { ok: true, agentId: id, windows: winRes.windows } };
            }
          } catch {
            // fall through to status summary
          }
        }
        const st = await r.deps.boxManager.getStatus(id);
        return { handled: true, value: { ok: true, agentId: id, windows: st.windows } };
      }

case 'focusBoxWindow': {
        const id = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const windowId = optStr(args, 'windowId', method) ?? String(optNum(args, 'windowIndex', method) ?? 1);
        const client = await r.deps.boxManager.ensureClientForAgent(id, auth.user.id);
        let focused = false;
        if (client) {
          try {
            const res = await client.focusWindow(windowId);
            focused = res.ok !== false;
          } catch {
            focused = false;
          }
        }
        return { handled: true, value: { ok: true, agentId: id, focusedWindowId: windowId, focused } };
      }

case 'resizeBoxViewport': {
        const id = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        const width = Math.max(320, Math.min(3840, optNum(args, 'width', method) ?? 1280));
        const height = Math.max(240, Math.min(2160, optNum(args, 'height', method) ?? 800));
        const client = await r.deps.boxManager.ensureClientForAgent(id, auth.user.id);
        let applied = false;
        if (client) {
          try {
            const info = await client.screenInfo();
            const disp = typeof info?.display === 'string' && info.display.trim() ? info.display.trim() : ':1';
            const execRes = await client.exec({
              cmd: ['sh', '-c', `xrandr --fb ${width}x${height} >/dev/null 2>&1 || true`],
              env: { DISPLAY: disp },
            });
            applied = execRes.exitCode === 0;
          } catch {
            applied = false;
          }
        }
        return { handled: true, value: { ok: true, agentId: id, width, height, applied } };
      }

case 'resetForeverBox': {
        const id = optStr(args, 'agentId', method) ?? str(args, 'id', method, { min: 1 });
        r.deps.auth.assertAgentAccess(auth, id);
        r.deps.boxManager.setHandoff(id, null);
        r.deps.boxManager.setScreenSeat(id, 'agent');
        const st = await r.deps.boxManager.ensureBox(id);
        return { handled: true, value: { ok: true, status: st } };
      }
    default:
      return null;
  }
}
