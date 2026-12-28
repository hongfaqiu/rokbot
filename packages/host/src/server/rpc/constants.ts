import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage } from 'node:http';
import type { TolerantTranscriptEntry } from '@rokbot/protocol';
import type { AuthContext, AuthService } from '../../auth/service.js';
import type { BoxManager } from '../../box/client.js';
import type { ConnectorsManager } from '../../connectors/manager.js';
import type { EventBus } from '../../events/bus.js';
import type { CuaRelay } from '../../kernel/cua-relay.js';
import type { AgentKernel } from '../../kernel/kernel.js';
import type { ModelRouter } from '../../kernel/router.js';
import type { TeachRecordingService } from '../../kernel/teach.js';
import type { AutomationScheduler } from '../../kernel/scheduler.js';
import type { HostDatabase } from '../../storage/db.js';
import { uuid } from '../../util/ids.js';
import type { HotReloadResult, HotReloadScope } from '../app.js';
import type { AttachmentService } from '../attachments.js';
import type { VoiceGateway } from '../voice.js';

export const ORGANIC_SHAPES = ['blob', 'cloud', 'hex', 'heart', 'star', 'tile'] as const;

export const ORGANIC_COLORS = ['#3B82F6', '#8B5CF6', '#EC4899', '#F59E0B', '#10B981', '#06B6D4', '#EF4444'] as const;

export function nameHash(name: string): number {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function organicShapeFor(name: string): string {
  return ORGANIC_SHAPES[nameHash(name) % ORGANIC_SHAPES.length]!;
}

export function organicColorFor(name: string): string {
  // Different mix so shape and color are not locked to each other.
  return ORGANIC_COLORS[(nameHash(`color:${name}`) >>> 3) % ORGANIC_COLORS.length]!;
}

export function readHostPackageVersion(moduleUrl?: string): string {
  const baseUrl = moduleUrl ?? import.meta.url;
  const candidates: (string | URL)[] = moduleUrl
    ? [
        new URL('../package.json', baseUrl),
        new URL('../../package.json', baseUrl),
      ]
    : [
        new URL('../package.json', baseUrl),
        new URL('../../package.json', baseUrl),
        new URL('../../../package.json', baseUrl),
        path.resolve(process.cwd(), 'package.json'),
        path.resolve(process.cwd(), 'packages/host/package.json'),
      ];
  for (const candidate of candidates) {
    try {
      const raw = fs.readFileSync(candidate, 'utf8');
      const parsed = JSON.parse(raw) as { name?: string; version?: string };
      if (
        typeof parsed.version === 'string' &&
        parsed.version.trim() &&
        (!parsed.name || parsed.name === '@rokbot/host' || parsed.name === '@rokbot/host-native')
      ) {
        return parsed.version.trim();
      }
    } catch {
      // try next candidate
    }
  }
  return moduleUrl ? '0.0.0' : '0.1.13';
}

export const HOST_BOOT_ID = uuid();

export const HOST_VERSION = `${readHostPackageVersion()}-native`;

export const HOST_CAPABILITIES = [
  'orderedReplicasV1',
  'sendAcceptanceV1',
  'windowedTranscript',
];

export const HOST_ONLY_METHODS = new Set([
  'localApplicationRpc',
  'deleteAgent',
  'deliverAgentMessage',
  'importLocalSharedBot',
  'importLocalMigrationBot',
  'importLocalMigrationUserMemory',
  'listSidebarSections',
  'assignAgentToSidebarSection',
]);

export const MEMBER_ALLOWED_METHODS = new Set([
  'listAgents',
  'countAgents',
  'getAgent',
  'createAgent',
  'createAgentFromTemplate',
  'duplicateAgent',
  'updateAgent',
  'agents.setAvatarStyle',
  'setAgentAvatarBytes',
  'deleteAgents',
  'seedConversationName',
  'setAgentUnread',
  'setAgentHiddenFromSidebar',
  'setAgentNotifyOnUpdates',
  'setAgentVoice',
  'markAgentRead',
  'markAgentViewed',
  'markAllAgentsRead',
  'openAgent',
  'searchMessages',
  'searchAgents',
  'searchFiles',
  'searchMedia',
  'searchConversation',
  'createGroup',
  'setGroupMembers',
  'getAgentTranscriptTail',
  'getAgentTranscriptPage',
  'openAgentTail',
  'getAgentTranscript',
  'openAgentWindowed',
  'getAgentTranscriptWindow',
  'getAgentThread',
  'getAgentExchange',
  'getConversationOutline',
  'sendPrompt',
  'promptAcceptanceStatus',
  'interruptAgentRun',
  'kickstartAgent',
  'startFreshConversation',
  'rollBackConversation',
  'editMessage',
  'regenerateMessage',
  'branchConversation',
  'sendDraft',
  'discardDraft',
  'reactToMessage',
  'voteFeedback',
  'resolveAutoReviewApproval',
  'resolveLocalToolPermission',
  'resolveConnectorGrant',
  'resolveVirtualCardApproval',
  'resolveCredentialRequest',
  'resolveApproval',
  'submitUserForm',
  'submitForm',
  'dismissUserForm',
  'respondToWidget',
  'dismissWidget',
  'submitSecret',
  'storeSecret',
  'uploadAttachmentChunk',
  'uploadAttachment',
  'readAttachmentChunk',
  'readAttachmentImage',
  'readAttachmentText',
  'getHostSettings',
  'setHostSettings',
  'getHostStatus',
  'getHostCapabilities',
  'setWindowFocused',
  'getTrays',
  'dismissTray',
  'clearTrays',
  'getAsyncTasks',
  'getForeverBoxStatus',
  'ensureForeverBox',
  'handBackForeverBox',
  'getAgentAutomations',
  'listAllAutomations',
  'createAgentAutomation',
  'updateAgentAutomation',
  'deleteAgentAutomation',
  'setAgentAutomationEnabled',
  'runAgentAutomationNow',
  'runAutomationWebhook',
  'getAutomationWebhookCredential',
  'rotateAutomationWebhookSecret',
  'getAgentWorkflows',
  'createAgentWorkflow',
  'getAgentTodos',
  'getSubagents',
  'stopSubagent',
  'getSessionProjection',
  'cancelActiveTool',
  'stopBackgroundJob',
  'resolvePlanMode',
  'controlAgentGoal',
  'getAgentTasks',
  'createAgentTask',
  'updateAgentTask',
  'deleteAgentTask',
  'markAgentTaskDone',
  'markAgentTaskRead',
  'setAgentTaskPinned',
  'getVoiceCall',
  'recordVoiceCall',
  'setVoiceCallPresence',
  'nudgeVoiceCall',
  'listLibraryPins',
  'setLibraryPin',
  'getDocumentPayload',
  'connectors.list',
  'connectors.catalog',
  'agents.toolPermissions.get',
  'agents.toolPermissions.set',
  'skillsCatalog',
  'getMcpState',
  'listBoxMcpServers',
  'getMcpCatalog',
  'listBotTemplates',
  'getAgentAvatar',
  'getAgentNotificationAvatar',
  'rokbot.context.overview',
  'rokbot.context.inspect',
  'rokbot.context.compact',
  'rokbot.context.slim',
  'rokbot.context.worker.compact',
  'rokbot.context.worker.reset',
  'rokbot.task-progress.list',
  'rokbot.task-progress.get',
  'rokbot.proactive.trigger',
  'getActivityInbox',
  'markActivityRead',
  'markAllActivityInboxRead',
  'resolveActivityItem',
  'setActivityInboxState',
  'setScreenSeat',
  'getScreenSeat',
  'startTeachRecording',
  'stopTeachRecording',
  'getTeachRecordingStatus',
  'recordTeachEvent',
  'recordTeachFrame',
  'recordTeachNarration',
  'cancelTeachRecording',
  'confirmTeachSkillDraft',
  'discardTeachSkillDraft',
  'getBoxRuntimeInfo',
  'listBoxWindows',
  'focusBoxWindow',
  'resizeBoxViewport',
  'resetForeverBox',
  'setAgentInstructions',
  'updateAgentWorkflow',
  'deleteAgentWorkflow',
  'runAgentWorkflow',
  'setDraft',
  'getDraft',
  'getPendingForms',
  'getPendingWidgets',
  'SetRokBotMcpToolPermissions',
  'GetRokBotMcpToolPermissions',
  'setBotModelRoute',
]);

export interface RpcDeps {
  db: HostDatabase;
  auth: AuthService;
  bus: EventBus;
  kernel: AgentKernel;
  router?: ModelRouter;
  hotReloadConfig?: (scope: HotReloadScope, changedAgentId?: string) => HotReloadResult;
  boxManager: BoxManager;
  connectors: ConnectorsManager;
  cuaRelay: CuaRelay;
  attachments: AttachmentService;
  scheduler: AutomationScheduler;
  voice: VoiceGateway;
  teach?: TeachRecordingService;
}

export function isSlimAvatars(req: IncomingMessage): boolean {
  return req.headers['x-sand-slim-avatars'] === '1';
}

export function isMobileClient(req: IncomingMessage, auth: AuthContext): boolean {
  const plat = auth.device?.platform ?? '';
  if (plat === 'ios' || plat === 'android') return true;
  const hdr = String(req.headers['x-rokbot-client'] ?? '').toLowerCase();
  return hdr.includes('ios') || hdr.includes('android');
}

export function buildConversationOutline(entries: TolerantTranscriptEntry[]) {
  const items: { entryId: string; title: string; timestampMs: number }[] = [];
  for (const e of entries) {
    if (e.kind === 'message' && (e as { role?: string }).role === 'user') {
      const content = String((e as { content?: string }).content ?? '').trim();
      if (content && e.id) {
        items.push({ entryId: e.id, title: content.slice(0, 80), timestampMs: e.timestampMs ?? 0 });
      }
    }
  }
  return items;
}
