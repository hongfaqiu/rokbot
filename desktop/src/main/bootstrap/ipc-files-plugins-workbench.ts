import { app, BrowserWindow, dialog, nativeTheme, screen, shell } from 'electron';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { IPC } from '../../shared/ipc-channels.js';
import { pickAvailableBatchPath, sanitizeBatchFileName } from '../batch-save.js';
import { probeCodexCli } from '../codex-bridge.js';
import { CodingWorkbenchService } from '../coding-workbench/index.js';
import { DesktopCodingWorkbenchRemoteService } from '../coding-workbench/remote-server.js';
import { showProgrammaticContextMenu } from '../context-menu.js';
import { CUA_PLUGIN_ID } from '../cua-driver.js';
import { detectLocalMcpClients, installLocalMcpClient, uninstallLocalMcpClient } from '../mcp-installer.js';
import { IPC_ARG_SCHEMAS } from '../ipc-security.js';
import { executeLocalCommand } from '../local-exec.js';
import type { DesktopMainRuntime } from './runtime.js';

export async function registerFilesPluginsWorkbenchIpc(rt: DesktopMainRuntime): Promise<void> {
  rt.secureIpc.handle(IPC.WINDOW_HIDE_SPOTLIGHT, () => rt.hideSpotlight());

  rt.secureIpc.handleValidated(
      IPC.WINDOW_SHOW_CONTEXT_MENU,
      IPC_ARG_SCHEMAS[IPC.WINDOW_SHOW_CONTEXT_MENU],
      (event, req) =>
        showProgrammaticContextMenu(event.sender, req, {
          getActiveAgentId: () => rt.currentViewingAgentId,
          getLanguage: () => rt.currentLanguage,
          onOpenPopout: (agentId) => {
            void rt.openPopoutWindow(agentId).catch(() => undefined);
          },
          allowInspect: !app.isPackaged || process.env.ROKBOT_ENABLE_INSPECT === '1',
        }),
    );

  rt.secureIpc.handleValidated(IPC.FILES_SAVE, IPC_ARG_SCHEMAS[IPC.FILES_SAVE], async (event, req) => {
      const win = BrowserWindow.fromWebContents(event.sender) ?? rt.mainWindow;
      if (!win || win.isDestroyed()) return null;
      const result = await dialog.showSaveDialog(win, {
        defaultPath: req.defaultName,
        filters: req.filters,
      });
      if (result.canceled || !result.filePath) return null;
      await fs.writeFile(result.filePath, Buffer.from(req.dataBase64, 'base64'));
      rt.recordDownloadedPath(result.filePath);
      return result.filePath;
    });

  rt.secureIpc.handleValidated(IPC.FILES_SAVE_BATCH, IPC_ARG_SCHEMAS[IPC.FILES_SAVE_BATCH], async (event, req) => {
      const win = BrowserWindow.fromWebContents(event.sender) ?? rt.mainWindow;
      if (!win || win.isDestroyed()) return null;
      const result = await dialog.showOpenDialog(win, {
        properties: ['openDirectory', 'createDirectory'],
      });
      if (result.canceled || result.filePaths.length === 0) return null;
      const chosenDir = result.filePaths[0]!;
      await fs.mkdir(chosenDir, { recursive: true });
      const usedNames = new Set<string>();
      const savedPaths: string[] = [];
      for (let i = 0; i < req.files.length; i += 1) {
        const item = req.files[i]!;
        const safeName = sanitizeBatchFileName(item.defaultName, usedNames, i);
        const outPath = await pickAvailableBatchPath(chosenDir, safeName);
        await fs.writeFile(outPath, Buffer.from(item.dataBase64, 'base64'));
        rt.recordDownloadedPath(outPath);
        savedPaths.push(outPath);
      }
      return { dirPath: chosenDir, savedPaths, count: savedPaths.length };
    });

  rt.secureIpc.handleValidated(
      IPC.FILES_SHOW_IN_FOLDER,
      IPC_ARG_SCHEMAS[IPC.FILES_SHOW_IN_FOLDER],
      (_event, filePath) => {
        const abs = path.resolve(filePath);
        if (!rt.recentDownloadedPaths.has(abs)) return false;
        shell.showItemInFolder(abs);
        return true;
      },
    );

  rt.secureIpc.handleValidated(
      IPC.FILES_OPEN_PATH,
      IPC_ARG_SCHEMAS[IPC.FILES_OPEN_PATH],
      async (_event, filePath) => {
        const abs = path.resolve(filePath);
        if (!rt.recentDownloadedPaths.has(abs)) return false;
        const err = await shell.openPath(abs);
        return !err;
      },
    );

  rt.secureIpc.handleValidated(IPC.EXEC_RUN, IPC_ARG_SCHEMAS[IPC.EXEC_RUN], (_event, req) =>
      executeLocalCommand(req, { userDataDir: rt.userDataDir, permissionStore: rt.localPermissions }),
    );

  rt.secureIpc.handle(IPC.LOCAL_TOOL_GET_PERMISSION, () => rt.localPermissions.getPermission());

  rt.secureIpc.handleValidated(
      IPC.LOCAL_TOOL_SET_PERMISSION,
      IPC_ARG_SCHEMAS[IPC.LOCAL_TOOL_SET_PERMISSION],
      async (_event, mode) => {
        const prev = await rt.localPermissions.getPermission();
        const activeAccount = await rt.credentialStore.getActiveAccount();
        rt.hostSettingsPermSyncSeq += 1;
        rt.cuaRelay.markPermissionSyncedForAccount(activeAccount?.id);
        const next = await rt.localPermissions.setPermission(mode);
        if (activeAccount) {
          try {
            await rt.hostBridge.rpc('setHostSettings', {
              localToolPermission: next,
              localToolPermissionMachineId: rt.cuaRelay.getEffectiveMachineId(activeAccount),
            });
          } catch (err) {
            await rt.localPermissions.setPermission(prev).catch(() => undefined);
            throw err;
          }
          void rt.cuaRelay.registerNow().catch(() => undefined);
          rt.cuaRelay.refreshLegacyCatalog();
          rt.cuaRelay.start();
        }
        return next;
      },
    );

  rt.secureIpc.handleValidated(
      IPC.LOCAL_TOOL_RECORD_APPROVAL,
      IPC_ARG_SCHEMAS[IPC.LOCAL_TOOL_RECORD_APPROVAL],
      (_event, input) => rt.localPermissions.recordApproval(input),
    );

  rt.secureIpc.handle(IPC.LOCAL_TOOL_CLEAR_APPROVALS, () => rt.localPermissions.clearApprovals());

  rt.secureIpc.handle(IPC.LOCAL_TOOL_LIST_STANDING_GRANTS, () => rt.localPermissions.listStandingGrants());

  rt.secureIpc.handle(IPC.PLUGINS_LIST, () => rt.pluginHost.listPublic());

  rt.secureIpc.handleValidatedTuple(
      IPC.PLUGINS_CALL_TOOL,
      IPC_ARG_SCHEMAS[IPC.PLUGINS_CALL_TOOL],
      (_event, pluginId, tool, input) => {
        if (pluginId === CUA_PLUGIN_ID) {
          return rt.cuaDriver.executeCommand(tool, (input && typeof input === 'object' ? input : {}) as Record<string, unknown>);
        }
        return rt.pluginHost.callTool(pluginId, tool, input);
      },
    );

  rt.secureIpc.handleValidatedTuple(
      IPC.PLUGINS_RUN_ACTION,
      IPC_ARG_SCHEMAS[IPC.PLUGINS_RUN_ACTION],
      (_event, pluginId, actionId, payload) => {
        if (pluginId === CUA_PLUGIN_ID) {
          if (actionId === 'emergency-stop') return rt.cuaDriver.emergencyStop('plugin-action');
          if (actionId === 'reset-emergency-stop') return rt.cuaDriver.resetEmergencyStop();
          if (actionId === 'toggle') {
            const next = Boolean((payload as { enabled?: boolean } | undefined)?.enabled);
            return rt.cuaDriver.setEnabled(next);
          }
          return rt.cuaDriver.getStatus();
        }
        return rt.pluginHost.runAction(pluginId, actionId, payload);
      },
    );

  rt.secureIpc.handle(IPC.CUA_STATUS, () => rt.cuaDriver.getStatus());

  rt.secureIpc.handleValidated(IPC.CUA_SET_ENABLED, IPC_ARG_SCHEMAS[IPC.CUA_SET_ENABLED], async (_event, enabled) => {
      const snap = await rt.cuaDriver.setEnabled(enabled);
      void rt.cuaRelay.registerNow().catch(() => undefined);
      rt.cuaRelay.refreshLegacyCatalog();
      return snap;
    });

  rt.secureIpc.handle(IPC.CUA_DISPLAYS, () => rt.cuaDriver.getDisplays());

  rt.secureIpc.handle(IPC.CUA_PERMISSIONS, () => rt.cuaDriver.getPermissions());

  rt.secureIpc.handleValidated(
      IPC.CUA_OPEN_PERMISSION_SETTINGS,
      IPC_ARG_SCHEMAS[IPC.CUA_OPEN_PERMISSION_SETTINGS],
      (_event, kind) => rt.cuaDriver.openPermissionSettings(kind),
    );

  rt.secureIpc.handleValidatedTuple(
      IPC.CUA_EXECUTE,
      IPC_ARG_SCHEMAS[IPC.CUA_EXECUTE],
      (_event, actionOrTool, args) => rt.cuaDriver.executeCommand(actionOrTool, args ?? {}),
    );

  rt.secureIpc.handleValidated(IPC.CUA_SCREENSHOT, IPC_ARG_SCHEMAS[IPC.CUA_SCREENSHOT], (_event, opts) =>
      rt.cuaDriver.executeCommand('cua_screenshot', opts ?? {}, { silent: true }),
    );

  rt.secureIpc.handleValidated(IPC.CUA_UI_TREE, IPC_ARG_SCHEMAS[IPC.CUA_UI_TREE], (_event, opts) =>
      rt.cuaDriver.executeCommand('cua_ui_tree', opts ?? {}, { silent: true }),
    );

  rt.secureIpc.handle(IPC.CUA_ACTION_LOG, () => rt.cuaDriver.getActionLog());

  rt.secureIpc.handleValidated(IPC.CUA_EMERGENCY_STOP, IPC_ARG_SCHEMAS[IPC.CUA_EMERGENCY_STOP], (_event, reason) =>
      rt.cuaDriver.emergencyStop(reason),
    );

  rt.secureIpc.handle(IPC.CUA_RESET_EMERGENCY_STOP, () => rt.cuaDriver.resetEmergencyStop());

  rt.secureIpc.handle(IPC.CODEX_STATUS, () => probeCodexCli());

  const codingWorkbench = new CodingWorkbenchService(
      app.getPath('userData'),
      (event) => {
        rt.broadcastToAllRenderers(IPC.WORKBENCH_EVENT, event);
      },
      {
        getMcpInjectionConfig: async () => {
          const creds = await rt.credentialStore.getCredentials();
          if (!creds?.account?.gatewayUrl || !creds.token) return null;
          return {
            url: `${creds.account.gatewayUrl.replace(/\/+$/, '')}/mcp`,
            token: creds.token,
            name: 'rokbot',
          };
        },
        onLifecycleEvent: (ev) => {
          rt.workbenchRemoteServiceRef?.notifyLifecycleEvent(ev);
        },
      },
    );

  const workbenchRemoteService = new DesktopCodingWorkbenchRemoteService({
      machineId: rt.clientDeviceId,
      label: os.hostname(),
      preferredPort: 18998,
      service: codingWorkbench,
      pickDirectory: async () => {
        const res = await dialog.showOpenDialog({
          properties: ['openDirectory'],
          title: '选择项目文件夹',
        });
        if (res.canceled || !res.filePaths[0]) return null;
        return res.filePaths[0];
      },
      getAccount: async () => {
        const creds = await rt.credentialStore.getCredentials();
        if (!creds) return null;
        return { id: creds.account.id, gatewayUrl: creds.account.gatewayUrl, token: creds.token };
      },
      getTailcatBaseUrl: () => rt.tailcat.getLocalBaseUrl(),
    });

  rt.workbenchRemoteServiceRef = workbenchRemoteService;

  rt.secureIpc.handle(IPC.WORKBENCH_SNAPSHOT, () => codingWorkbench.getSnapshot());

  rt.secureIpc.handleValidated(IPC.WORKBENCH_DETECT_ENGINES, IPC_ARG_SCHEMAS[IPC.WORKBENCH_DETECT_ENGINES], (_e, force) =>
      codingWorkbench.detectEngines(Boolean(force)),
    );

  rt.secureIpc.handle(IPC.WORKBENCH_PICK_PROJECT, async () => {
      const res = await dialog.showOpenDialog({
        properties: ['openDirectory'],
        title: '选择项目文件夹',
      });
      if (res.canceled || !res.filePaths[0]) return null;
      return codingWorkbench.addProject(res.filePaths[0]);
    });

  rt.secureIpc.handleValidated(IPC.WORKBENCH_ADD_PROJECT, IPC_ARG_SCHEMAS[IPC.WORKBENCH_ADD_PROJECT], (_e, dirPath) =>
      codingWorkbench.addProject(dirPath),
    );

  rt.secureIpc.handleValidated(IPC.WORKBENCH_REMOVE_PROJECT, IPC_ARG_SCHEMAS[IPC.WORKBENCH_REMOVE_PROJECT], (_e, projectId) =>
      codingWorkbench.removeProject(projectId),
    );

  rt.secureIpc.handleValidated(IPC.WORKBENCH_CREATE_THREAD, IPC_ARG_SCHEMAS[IPC.WORKBENCH_CREATE_THREAD], (_e, input) =>
      codingWorkbench.createThread(input),
    );

  rt.secureIpc.handleValidated(IPC.WORKBENCH_DELETE_THREAD, IPC_ARG_SCHEMAS[IPC.WORKBENCH_DELETE_THREAD], (_e, threadId) =>
      codingWorkbench.deleteThread(threadId),
    );

  rt.secureIpc.handleValidated(IPC.WORKBENCH_SEND_TURN, IPC_ARG_SCHEMAS[IPC.WORKBENCH_SEND_TURN], (_e, input) =>
      codingWorkbench.sendTurn(input),
    );

  rt.secureIpc.handleValidated(IPC.WORKBENCH_INTERRUPT, IPC_ARG_SCHEMAS[IPC.WORKBENCH_INTERRUPT], (_e, threadId) =>
      codingWorkbench.interruptThread(threadId),
    );

  rt.secureIpc.handleValidated(
      IPC.WORKBENCH_RESOLVE_APPROVAL,
      IPC_ARG_SCHEMAS[IPC.WORKBENCH_RESOLVE_APPROVAL],
      (_e, payload) => codingWorkbench.resolveApproval(payload.approvalId, payload.decision),
    );

  rt.secureIpc.handleValidated(IPC.WORKBENCH_GET_DIFF, IPC_ARG_SCHEMAS[IPC.WORKBENCH_GET_DIFF], (_e, threadId) =>
      codingWorkbench.getDiff(threadId),
    );

  rt.secureIpc.handleValidated(IPC.WORKBENCH_DISCARD_FILE, IPC_ARG_SCHEMAS[IPC.WORKBENCH_DISCARD_FILE], (_e, payload) =>
      codingWorkbench.discardFile(payload.threadId, payload.filePath),
    );

  rt.secureIpc.handleValidated(IPC.WORKBENCH_COMMIT, IPC_ARG_SCHEMAS[IPC.WORKBENCH_COMMIT], (_e, payload) =>
      codingWorkbench.commit(payload.threadId, payload.message),
    );

  rt.secureIpc.handleValidated(IPC.WORKBENCH_RUN_COMMAND, IPC_ARG_SCHEMAS[IPC.WORKBENCH_RUN_COMMAND], (_e, payload) =>
      codingWorkbench.runCommand(payload.threadId, payload.command),
    );

  app.once('before-quit', () => {
      void workbenchRemoteService.stop().catch(() => undefined);
      codingWorkbench.dispose();
    });

  rt.secureIpc.handle(IPC.TAILCAT_STATUS, () => rt.tailcat.getStatus());

  rt.secureIpc.handleValidated(
      IPC.TAILCAT_SET_ENABLED,
      IPC_ARG_SCHEMAS[IPC.TAILCAT_SET_ENABLED],
      async (_event, enabled: boolean) => {
        await rt.runtimeSettingsStore.setTailcatEnabled(enabled);
        const next = await rt.tailcat.setEnabled(enabled);
        if (enabled) {
          await rt.refreshTailcatLinkFromHost({ force: true, minIntervalMs: 0 }).catch(() => undefined);
          const active = await rt.credentialStore.getActiveAccount();
          await rt.tailcat.syncAccount(active).catch(() => undefined);
        }
        rt.hostBridge.restartStreams();
        rt.cuaRelay.reconnect();
        return rt.tailcat.getStatus() ?? next;
      },
    );

  rt.secureIpc.handle(IPC.MCP_BRIDGE_DETECT, () => detectLocalMcpClients());

  rt.secureIpc.handleValidated(IPC.MCP_BRIDGE_INSTALL, IPC_ARG_SCHEMAS[IPC.MCP_BRIDGE_INSTALL], (_e, payload) => {
      const res = installLocalMcpClient({
        toolId: payload.toolId,
        mcpUrl: payload.mcpUrl,
        token: payload.token,
        mode: payload.mode,
      });
      return { ...res, clients: detectLocalMcpClients() };
    });

  rt.secureIpc.handleValidated(IPC.MCP_BRIDGE_UNINSTALL, IPC_ARG_SCHEMAS[IPC.MCP_BRIDGE_UNINSTALL], (_e, payload) => {
      const res = uninstallLocalMcpClient(payload.toolId);
      return { ...res, clients: detectLocalMcpClients() };
    });

  rt.tailcat.setOnReady(() => {
      rt.hostBridge.restartStreams();
      rt.cuaRelay.reconnect();
      rt.agyRemoteService.reconnect();
      rt.workbenchRemoteServiceRef?.reconnect();
    });

  rt.tailcat.setOnUnhealthy(() => {
      void rt.refreshTailcatLinkFromHost({ force: true, minIntervalMs: 15_000 });
    });

  await rt.pluginHost.reload();

  await rt.tailcat.start();

  void rt.credentialStore
      .getActiveAccount()
      .then(async (active) => {
        await rt.tailcat.syncAccount(active);
        if (active && active.preferTailcat !== false) {
          void rt.refreshTailcatLinkFromHost({ force: true, minIntervalMs: 0 });
        }
      })
      .catch(() => undefined);

  const savedThemeSource = rt.runtimeSettingsStore.getThemeSource();

  if (savedThemeSource) {
      nativeTheme.themeSource = savedThemeSource;
    }

  const displays = screen.getAllDisplays().map((d) => d.workArea);

  rt.bounds = await rt.windowStateStore.load(displays);
}
