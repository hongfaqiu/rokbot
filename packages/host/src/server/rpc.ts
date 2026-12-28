import type { IncomingMessage } from 'node:http';
import type { AuthContext } from '../auth/service.js';
import type { HostDatabase } from '../storage/db.js';
import { asArgs, forbidden, notFound, type Args } from '../util/http.js';
import {
  HOST_BOOT_ID,
  HOST_ONLY_METHODS,
  HOST_VERSION,
  isSlimAvatars,
  MEMBER_ALLOWED_METHODS,
  readHostPackageVersion,
  type RpcDeps,
} from './rpc/constants.js';
import { dispatchRosterTranscript } from './rpc/dispatch-roster-transcript.js';
import { dispatchRunsCardsAttachments } from './rpc/dispatch-runs-cards-attachments.js';
import { dispatchSettingsBox } from './rpc/dispatch-settings-box.js';
import { dispatchAutomationsVoiceConnectors } from './rpc/dispatch-automations-voice-connectors.js';
import * as rpcSearch from './rpc/search.js';

export { HOST_BOOT_ID, HOST_VERSION, MEMBER_ALLOWED_METHODS, readHostPackageVersion, type RpcDeps };

const DISPATCHERS = [
  dispatchRosterTranscript,
  dispatchRunsCardsAttachments,
  dispatchSettingsBox,
  dispatchAutomationsVoiceConnectors,
];

export class RpcRouter {
  constructor(readonly deps: RpcDeps) {}

  async dispatch(method: string, rawBody: unknown, auth: AuthContext, req: IncomingMessage): Promise<unknown> {
    if (HOST_ONLY_METHODS.has(method)) {
      throw forbidden(`${method}: host-only RPC cannot be called by devices`);
    }
    if (auth.user.role !== 'admin' && !MEMBER_ALLOWED_METHODS.has(method)) {
      this.deps.db.recordSecurityAudit({
        eventType: 'rpc_denied_non_admin',
        actorUserId: auth.user.id,
        actorDeviceId: auth.device?.id ?? null,
        targetId: method,
        outcome: 'denied',
      });
      throw forbidden(`${method}: admin role required`);
    }

    const args = asArgs(rawBody, method);
    const slim = isSlimAvatars(req);

    for (const run of DISPATCHERS) {
      const res = await run(this, method, args, auth, req, slim);
      if (res) return res.value;
    }
    throw notFound(`unknown RPC method: ${method}`);
  }

  internalLocalApplicationRpc(action: string, payload: Record<string, unknown>, auth: AuthContext): unknown { return rpcSearch.internalLocalApplicationRpc(this, action, payload, auth); }

  runSearchMessages(args: Args, method: string, auth: AuthContext, includeAgentItems: boolean, beforeSeq?: number) { return rpcSearch.runSearchMessages(this, args, method, auth, includeAgentItems, beforeSeq); }

  publishTaskUpdate(ownerUserId: string, agentId: string, snapshot: ReturnType<HostDatabase['getAgentProgressSnapshot']>, slim: boolean): void { return rpcSearch.publishTaskUpdate(this, ownerUserId, agentId, snapshot, slim); }
}
