import os from 'node:os';
import path from 'node:path';
import type { CredentialStore } from '../credential-store.js';
import type { HostBridge } from '../host-bridge.js';
import type { LocalPermissionStore } from '../local-permissions.js';
import { computeLegacyMachineId, LegacyHostComputerBridge } from '../legacy-host-computer.js';
import type { PluginHost } from '../plugin-sdk.js';
import { CUA_TOOL_NAMES } from './helpers.js';
import { CuaDriver } from './driver.js';
import { type CuaHostRelayOptions, type DesktopLocalToolPermission, type HostLocalToolPermissionSettings, isValidLocalToolPermission, FORBIDDEN_MACHINE_KEYS } from './electron-adapter.js';

export function resolveDesktopLocalToolPermission(
  settings: HostLocalToolPermissionSettings | null | undefined,
  candidateMachineIds: readonly (string | undefined | null)[],
): DesktopLocalToolPermission | null {
  if (!settings || typeof settings !== 'object') return null;
  const byMachine =
    settings.localToolPermissionByMachineId &&
    typeof settings.localToolPermissionByMachineId === 'object' &&
    !Array.isArray(settings.localToolPermissionByMachineId)
      ? settings.localToolPermissionByMachineId
      : undefined;
  if (byMachine) {
    for (const rawId of candidateMachineIds) {
      const id = typeof rawId === 'string' ? rawId.trim() : '';
      if (
        id &&
        !FORBIDDEN_MACHINE_KEYS.has(id) &&
        Object.prototype.hasOwnProperty.call(byMachine, id) &&
        isValidLocalToolPermission(byMachine[id])
      ) {
        return byMachine[id];
      }
    }
  }
  return isValidLocalToolPermission(settings.localToolPermission) ? settings.localToolPermission : null;
}

export function shouldSyncLocalToolPermissionFromSse(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return false;
  const obj = payload as {
    localToolPermission?: unknown;
    localToolPermissionByMachineId?: unknown;
    fields?: unknown;
  };
  if (obj.localToolPermission !== undefined || obj.localToolPermissionByMachineId !== undefined) {
    return true;
  }
  if (Array.isArray(obj.fields)) {
    return obj.fields.some(
      (f) => f === 'localToolPermission' || f === 'localToolPermissionByMachineId',
    );
  }
  return false;
}

export class CuaHostRelay {
  private readonly driver: CuaDriver;
  private readonly hostBridge: HostBridge;
  private readonly store: CredentialStore;
  private readonly machineId: string;
  private readonly label: string;
  private readonly basePollMs: number;
  private readonly longPollMs: number;
  private readonly permissionStore?: LocalPermissionStore;
  private readonly pluginHost?: PluginHost;
  private readonly userDataDir?: string;
  private readonly enableLegacyBridge: boolean;
  private readonly onUnauthorized?: (accountId: string) => void;
  private readonly getDesktopMeta?: CuaHostRelayOptions['getDesktopMeta'];
  private readonly onRemoteUpdateCommand?: CuaHostRelayOptions['onRemoteUpdateCommand'];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private registeredAccountId: string | null = null;
  private unsupportedAccountId: string | null = null;
  private legacyBridge: LegacyHostComputerBridge | null = null;
  private legacyAccountId: string | null = null;
  private syncedPermAccountId: string | null = null;
  private permSyncSeq = 0;
  private errorBackoffMs = 0;
  private lastHeartbeatAtMs = 0;
  private lastUpdatePollAtMs = 0;

  constructor(options: CuaHostRelayOptions) {
    this.driver = options.driver;
    this.hostBridge = options.hostBridge;
    this.store = options.store;
    this.machineId = options.machineId;
    this.label = options.label ?? os.hostname() ?? 'RokBot Desktop';
    this.basePollMs = Math.max(100, options.pollIntervalMs ?? 500);
    this.longPollMs =
      typeof options.longPollMs === 'number' && Number.isFinite(options.longPollMs)
        ? Math.max(0, Math.min(25_000, Math.round(options.longPollMs)))
        : 25_000;
    this.permissionStore = options.permissionStore;
    this.pluginHost = options.pluginHost;
    this.userDataDir = options.userDataDir;
    this.enableLegacyBridge = options.enableLegacyBridge !== false;
    this.onUnauthorized = options.onUnauthorized;
    this.getDesktopMeta = options.getDesktopMeta;
    this.onRemoteUpdateCommand = options.onRemoteUpdateCommand;
  }

  getEffectiveMachineId(account?: { id?: string; deviceId?: string } | null): string {
    if (
      account?.deviceId &&
      account.id &&
      (this.legacyAccountId === account.id || this.unsupportedAccountId === account.id)
    ) {
      return computeLegacyMachineId(this.driver.getPlatform(), account.deviceId);
    }
    return this.machineId;
  }

  getCandidateMachineIds(account?: { id?: string; deviceId?: string } | null): string[] {
    const ids: string[] = [];
    const add = (id?: string | null) => {
      const trimmed = typeof id === 'string' ? id.trim() : '';
      if (trimmed && !ids.includes(trimmed)) ids.push(trimmed);
    };
    add(this.getEffectiveMachineId(account));
    add(this.machineId);
    if (account?.deviceId) {
      add(computeLegacyMachineId(this.driver.getPlatform(), account.deviceId));
    }
    return ids;
  }

  refreshLegacyCatalog(): void {
    if (this.legacyBridge) {
      void this.legacyBridge.refreshCatalog().catch(() => undefined);
    }
  }

  private stopLegacyBridge(): void {
    if (this.legacyBridge) {
      this.legacyBridge.stop();
      this.legacyBridge = null;
    }
    this.legacyAccountId = null;
  }

  markPermissionSyncedForAccount(accountId?: string | null): void {
    this.permSyncSeq += 1;
    if (accountId) {
      this.syncedPermAccountId = accountId;
    }
  }

  private syncPermissionFromHost(account: { id: string; deviceId?: string }): void {
    if (!this.permissionStore || this.syncedPermAccountId === account.id) return;
    this.syncedPermAccountId = account.id;
    const seq = ++this.permSyncSeq;
    const candidateIds = this.getCandidateMachineIds(account);
    void this.hostBridge
      .rpc<HostLocalToolPermissionSettings>('getHostSettings', {})
      .then(async (settings) => {
        if (this.permSyncSeq !== seq || this.syncedPermAccountId !== account.id || !this.permissionStore) return;
        const candidate = resolveDesktopLocalToolPermission(settings, candidateIds);
        if (!candidate) return;
        const prev = await this.permissionStore.getPermission();
        if (this.permSyncSeq !== seq || candidate === prev) return;
        await this.permissionStore.setPermission(candidate).catch(() => undefined);
        if ((prev === 'never') !== (candidate === 'never')) {
          void this.registerNow().catch(() => undefined);
          this.refreshLegacyCatalog();
        }
      })
      .catch(() => {
        if (this.permSyncSeq === seq && this.syncedPermAccountId === account.id) {
          this.syncedPermAccountId = null;
        }
      });
  }

  private ensureLegacyBridge(account: { id: string; deviceId?: string }): void {
    if (!this.enableLegacyBridge) return;
    if (this.legacyBridge && this.legacyAccountId === account.id) {
      void this.legacyBridge.refreshCatalog().catch(() => undefined);
      return;
    }
    this.stopLegacyBridge();
    this.legacyAccountId = account.id;
    const bridge = new LegacyHostComputerBridge({
      driver: this.driver,
      hostBridge: this.hostBridge,
      permissionStore: this.permissionStore,
      pluginHost: this.pluginHost,
      userDataDir: this.userDataDir,
      label: this.label,
      platform: this.driver.getPlatform(),
      onUnauthorized: this.onUnauthorized,
    });
    this.legacyBridge = bridge;
    bridge.start();
    this.syncPermissionFromHost(account);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.scheduleNext(150);
  }

  reconnect(): void {
    this.hostBridge.abortRequest?.('cua-pending-poll');
    this.stopLegacyBridge();
    this.registeredAccountId = null;
    this.unsupportedAccountId = null;
    this.syncedPermAccountId = null;
    this.errorBackoffMs = 0;
    this.lastHeartbeatAtMs = 0;
    if (!this.running) {
      this.start();
      return;
    }
    this.scheduleNext(10);
    void this.registerNow().catch(() => undefined);
  }

  stop(): void {
    this.running = false;
    this.hostBridge.abortRequest?.('cua-pending-poll');
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.syncedPermAccountId = null;
    this.stopLegacyBridge();
  }

  async registerNow(): Promise<void> {
    const account = await this.store.getActiveAccount();
    if (!account) {
      this.registeredAccountId = null;
      this.unsupportedAccountId = null;
      this.syncedPermAccountId = null;
      this.stopLegacyBridge();
      return;
    }
    const status = await this.driver.getStatus();
    const meta = this.getDesktopMeta?.();
    const permissionNever = this.permissionStore
      ? (await this.permissionStore.getPermission()) === 'never'
      : false;
    const cuaEnabled = !permissionNever && status.enabled;
    const res = await this.hostBridge.request({
      method: 'POST',
      path: '/local/computers/register',
      body: {
        id: this.machineId,
        machineId: this.machineId,
        label: this.label,
        hostname: os.hostname(),
        platform: status.platform,
        arch: process.arch,
        connected: true,
        cuaEnabled,
        cuaReady: cuaEnabled && !status.emergencyStopped,
        displays: status.displays,
        permissions: status.permissions,
        capabilities: status.capabilities,
        tools: [...CUA_TOOL_NAMES],
        ...(meta
          ? {
              appVersion: meta.appVersion,
              updateChannel: meta.updateChannel,
              updateState: meta.updateState,
              updateProgress: meta.updateProgress,
              latestVersion: meta.latestVersion,
            }
          : {}),
      },
    });
    if (res.status === 404 || res.status === 405 || res.status === 501) {
      // Legacy Host does not expose /local/computers/register; switch to Legacy SSE provider channels.
      this.unsupportedAccountId = account.id;
      this.registeredAccountId = null;
      this.ensureLegacyBridge(account);
      return;
    }
    if (res.status >= 200 && res.status < 300) {
      this.stopLegacyBridge();
      this.unsupportedAccountId = null;
      this.registeredAccountId = account.id;
      this.lastHeartbeatAtMs = Date.now();
      this.syncPermissionFromHost(account);
    }
  }

  async pollOnce(): Promise<number> {
    const account = await this.store.getActiveAccount();
    if (!account) {
      this.registeredAccountId = null;
      this.unsupportedAccountId = null;
      this.syncedPermAccountId = null;
      this.stopLegacyBridge();
      return 0;
    }
    if (this.unsupportedAccountId === account.id) {
      if (this.enableLegacyBridge && (!this.legacyBridge || this.legacyAccountId !== account.id)) {
        this.ensureLegacyBridge(account);
      }
      return 0;
    }
    if (this.registeredAccountId !== account.id) {
      await this.registerNow();
      if (this.unsupportedAccountId === account.id) return 0;
    } else if (Date.now() - this.lastHeartbeatAtMs > 45_000) {
      await this.registerNow().catch(() => undefined);
    }
    if (this.onRemoteUpdateCommand && Date.now() - this.lastUpdatePollAtMs > 8_000) {
      this.lastUpdatePollAtMs = Date.now();
      try {
        const upRes = await this.hostBridge.request({
          method: 'GET',
          path: `/local/updates/computers/${encodeURIComponent(this.machineId)}/pending`,
          responseType: 'json',
        });
        if (upRes.status >= 200 && upRes.status < 300) {
          const cmd = (upRes.body as { command?: Record<string, unknown> | null } | null)?.command;
          if (cmd && typeof cmd === 'object') {
            this.onRemoteUpdateCommand(cmd);
          }
        }
      } catch {
        // Ignore older hosts without remote desktop update endpoint
      }
    }
    if (!this.driver.isEnabled() || this.driver.isEmergencyStopped()) {
      // Still poll when disabled/stopped so urgent Host reset/stop commands arrive.
      const pendingPath = `/local/computers/${encodeURIComponent(this.machineId)}/cua/pending${this.longPollMs > 0 ? `?waitMs=${this.longPollMs}` : ''}`;
      const urgentRes = await this.hostBridge
        .request({
          requestId: 'cua-pending-poll',
          method: 'GET',
          path: pendingPath,
          responseType: 'json',
          longPoll: this.longPollMs > 0,
          timeoutMs: this.longPollMs > 0 ? this.longPollMs + 7_000 : 15_000,
        })
        .catch(() => null);
      if (!urgentRes || urgentRes.status < 200 || urgentRes.status >= 300) return 0;
      const body = urgentRes.body as { commands?: Array<Record<string, unknown>> } | null;
      const cmds = Array.isArray(body?.commands) ? body.commands : [];
      for (const item of cmds) {
        const action = String(item.action ?? item.tool ?? item.command ?? '');
        if (action === 'cua_emergency_stop' || action === 'cua_reset_emergency_stop') {
          const commandId = String(item.requestId ?? item.commandId ?? item.id ?? '');
          const args = item.args && typeof item.args === 'object' ? (item.args as Record<string, unknown>) : {};
          const output = await this.driver.executeCommand(action, args, { allowHostApprovalToken: true }).catch((e) => ({
            ok: false,
            error: e instanceof Error ? e.message : String(e),
          }));
          await this.hostBridge
            .request({
              method: 'POST',
              path: `/local/computers/${encodeURIComponent(this.machineId)}/cua/result`,
              body: { requestId: commandId, commandId, ...output },
            })
            .catch(() => undefined);
        }
      }
      return 0;
    }
    if (this.permissionStore && (await this.permissionStore.getPermission()) === 'never') {
      return 0;
    }

    const pendingPath = `/local/computers/${encodeURIComponent(this.machineId)}/cua/pending${this.longPollMs > 0 ? `?waitMs=${this.longPollMs}` : ''}`;
    const res = await this.hostBridge.request({
      requestId: 'cua-pending-poll',
      method: 'GET',
      path: pendingPath,
      responseType: 'json',
      longPoll: this.longPollMs > 0,
      timeoutMs: this.longPollMs > 0 ? this.longPollMs + 7_000 : 15_000,
    });
    if (res.status === 404 || res.status === 204) {
      return 0;
    }
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Pending CUA poll HTTP ${res.status}`);
    }

    const body = res.body as
      | { commands?: Array<Record<string, unknown>>; command?: Record<string, unknown> }
      | Array<Record<string, unknown>>
      | null;
    const queue: Array<Record<string, unknown>> = Array.isArray(body)
      ? body
      : Array.isArray(body?.commands)
        ? body.commands
        : body?.command
          ? [body.command]
          : [];

    for (const item of queue) {
      const commandId = String(item.requestId ?? item.commandId ?? item.id ?? '');
      const action = String(item.action ?? item.tool ?? item.command ?? '');
      const args =
        item.args && typeof item.args === 'object'
          ? (item.args as Record<string, unknown>)
          : item.input && typeof item.input === 'object'
            ? (item.input as Record<string, unknown>)
            : item;

      const agentId =
        typeof item.agentId === 'string' && item.agentId.trim() ? item.agentId.trim() : undefined;
      const conversationAgentId =
        typeof item.conversationAgentId === 'string' && item.conversationAgentId.trim()
          ? item.conversationAgentId.trim()
          : undefined;

      try {
        const output = await this.driver.executeCommand(action, args, {
          allowHostApprovalToken: true,
          ...(agentId ? { agentId } : {}),
          ...(conversationAgentId ? { conversationAgentId } : {}),
        });
        const { screenshotBase64, dataUrl: _dropDataUrl, ...cleanRest } = output;
        await this.hostBridge.request({
          method: 'POST',
          path: `/local/computers/${encodeURIComponent(this.machineId)}/cua/result`,
          body: {
            requestId: commandId,
            commandId,
            ok: output.ok !== false,
            action: output.action,
            durationMs: output.durationMs,
            ...(typeof screenshotBase64 === 'string' ? { screenshotBase64 } : {}),
            ...(output.mimeType ? { mimeType: output.mimeType } : {}),
            ...(typeof output.width === 'number' ? { width: output.width } : {}),
            ...(typeof output.height === 'number' ? { height: output.height } : {}),
            result: cleanRest,
          },
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        await this.hostBridge
          .request({
            method: 'POST',
            path: `/local/computers/${encodeURIComponent(this.machineId)}/cua/result`,
            body: {
              requestId: commandId,
              commandId,
              ok: false,
              action,
              error: message,
            },
          })
          .catch(() => undefined);
      }
    }

    return queue.length;
  }

  private scheduleNext(delayMs: number): void {
    if (!this.running) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.tick();
    }, delayMs);
  }

  private async tick(): Promise<void> {
    if (!this.running) return;
    const t0 = Date.now();
    try {
      const processed = await this.pollOnce();
      const elapsed = Date.now() - t0;
      this.errorBackoffMs = 0;
      // Instant re-arm after handling commands or after a real server-side long-poll hold.
      const nextDelay =
        processed > 0 || (this.longPollMs > 0 && elapsed >= 250) ? 10 : this.basePollMs;
      this.scheduleNext(nextDelay);
    } catch {
      this.errorBackoffMs =
        this.errorBackoffMs === 0 ? 3000 : Math.min(15_000, this.errorBackoffMs * 2);
      this.scheduleNext(this.errorBackoffMs);
    }
  }
}
