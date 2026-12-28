import React, { useEffect, useState } from 'react';
import { RokBotSelect } from '@/components/common/RokBotSelect';
import { ChevronDown, Plug } from 'lucide-react';
import { type BotToolPermissions, type InstalledConnector, type ToolPermissionLevel } from '@rokbot/protocol';
import { bi } from '@/lib/i18n';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';
import { detailCacheKeys, fetchWithSwr, getBotDetailCacheValue, setBotDetailCache } from '@/lib/bot-detail-cache';
import { api } from '@/transport';

const CUA_TOOLS: ReadonlyArray<{ id: string; zh: string; en: string; mutating?: boolean }> = [
  { id: 'computer_observe', zh: '屏幕观测与 UI 树', en: 'Observe & UI Tree' },
  { id: 'computer_zoom', zh: '区域放大检查', en: 'Zoom Region' },
  { id: 'computer_act', zh: '执行/批量动作', en: 'Act / Batch Actions', mutating: true },
  { id: 'computer_window', zh: '窗口、应用与剪贴板', en: 'Windows, Apps & Clipboard', mutating: true },
  { id: 'computer_displays', zh: '查询显示器拓扑', en: 'List Displays' },
  { id: 'computer_permissions', zh: '查询系统权限', en: 'Check Permissions' },
];

export const BotToolsSubTab: React.FC<{ agentId: string }> = ({ agentId }) => {
  const lang = useSessionStore((s) => s.lang);
  const openConnectors = useUiStore((s) => s.openConnectors);
  const pushToast = useUiStore((s) => s.pushToast);

  const [botPerms, setBotPerms] = useState<BotToolPermissions | null>(
    () => getBotDetailCacheValue<BotToolPermissions>(detailCacheKeys.toolPerms(agentId)) ?? null,
  );
  const [connectors, setConnectors] = useState<InstalledConnector[]>(
    () => getBotDetailCacheValue<InstalledConnector[]>(detailCacheKeys.connectors()) ?? [],
  );
  const [expandedConnectors, setExpandedConnectors] = useState<Record<string, boolean>>({
    computer: true,
    'cua-driver': true,
  });

  useEffect(() => {
    const permsKey = detailCacheKeys.toolPerms(agentId);
    const cachedPerms = getBotDetailCacheValue<BotToolPermissions>(permsKey);
    if (cachedPerms) setBotPerms(cachedPerms);
    void fetchWithSwr(permsKey, () => api.getBotToolPermissions(agentId))
      .then(setBotPerms)
      .catch(() => {
        if (!cachedPerms) {
          setBotPerms({ agentId, defaultLevel: 'ask', tools: {}, connectors: {} });
        }
      });

    const connKey = detailCacheKeys.connectors();
    const cachedConns = getBotDetailCacheValue<InstalledConnector[]>(connKey);
    if (cachedConns) setConnectors(cachedConns);
    void fetchWithSwr(connKey, () => api.listConnectors())
      .then(setConnectors)
      .catch(() => {
        if (!cachedConns) setConnectors([]);
      });
  }, [agentId]);

  const persistPerms = async (
    next: BotToolPermissions,
    patch: {
      defaultLevel?: ToolPermissionLevel;
      connectors?: Record<string, ToolPermissionLevel | 'inherit'>;
      tools?: Record<string, ToolPermissionLevel | 'inherit'>;
    },
  ) => {
    setBotPerms(next);
    setBotDetailCache(detailCacheKeys.toolPerms(agentId), next);
    try {
      const saved = await api.updateBotToolPermissions(agentId, patch);
      if (saved) {
        setBotPerms(saved);
        setBotDetailCache(detailCacheKeys.toolPerms(agentId), saved);
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('权限保存失败', 'Failed to save permissions', lang), 'danger');
    }
  };

  const handleConnectorLevel = (cid: string, lvl: ToolPermissionLevel) => {
    if (!botPerms) return;
    const isCua = cid === 'computer' || cid === 'cua-driver';
    const nextConnectors: Record<string, ToolPermissionLevel> = {
      ...botPerms.connectors,
      [cid]: lvl,
    };
    const connectorsPatch: Record<string, ToolPermissionLevel | 'inherit'> = {
      [cid]: lvl,
    };
    if (cid === 'computer') {
      delete nextConnectors['cua-driver'];
      connectorsPatch['cua-driver'] = 'inherit';
    }
    const nextTools: Record<string, ToolPermissionLevel> = { ...(botPerms.tools ?? {}) };
    const toolsPatch: Record<string, ToolPermissionLevel | 'inherit'> = {};
    const childKeys = isCua
      ? [...CUA_TOOLS.map((t) => t.id), 'computer_driver']
      : Object.keys(botPerms.tools ?? {}).filter(
          (k) => k.startsWith(`${cid}:`) || k.startsWith(`${cid}__`) || k.startsWith(`conn_${cid}__`),
        );
    for (const k of childKeys) {
      if (k in nextTools) {
        delete nextTools[k];
        toolsPatch[k] = 'inherit';
      }
    }
    void persistPerms(
      { ...botPerms, connectors: nextConnectors, tools: nextTools },
      {
        connectors: connectorsPatch,
        ...(Object.keys(toolsPatch).length > 0 ? { tools: toolsPatch } : {}),
      },
    );
  };

  const handleToolOverride = (toolId: string, rawVal: string) => {
    if (!botPerms) return;
    const nextTools = { ...(botPerms.tools ?? {}) };
    const patchVal: ToolPermissionLevel | 'inherit' =
      rawVal === 'inherit' ? 'inherit' : (rawVal as ToolPermissionLevel);
    if (rawVal === 'inherit') {
      delete nextTools[toolId];
    } else {
      nextTools[toolId] = rawVal as ToolPermissionLevel;
    }
    void persistPerms(
      { ...botPerms, tools: nextTools },
      { tools: { [toolId]: patchVal } },
    );
  };

  const connectorIds = ['computer', ...connectors.map((c) => c.id).filter((id) => id !== 'computer' && id !== 'cua-driver')];

  return (
    <div data-testid="detail-tools-tab" className="space-y-3">
      <div className="p-3.5 rounded-[16px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] flex items-center justify-between gap-2">
        <div>
          <div className="text-[13.5px] font-semibold">
            {bi('连接器与内置电脑控制', 'Connectors & Computer Control', lang)}
          </div>
          <div className="text-[11.5px] text-[var(--rok-text-muted)]">
            {bi('管理应用授权与原生桌面操控权限', 'Manage apps & native desktop control', lang)}
          </div>
        </div>
        <button
          type="button"
          data-testid="detail-open-connectors-btn"
          onClick={() => openConnectors('permissions')}
          className="h-8 px-3 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-xs font-semibold flex items-center gap-1 cursor-pointer shrink-0"
        >
          <Plug className="w-3.5 h-3.5" />
          <span>{bi('管理应用', 'Manage', lang)}</span>
        </button>
      </div>

      {botPerms && (
        <div className="p-3.5 rounded-[16px] bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase text-[var(--rok-text-secondary)]">
              {bi('工具执行权限策略', 'Tool Permission Matrix', lang)}
            </span>
            <RokBotSelect
              size="pill"
              testId="bot-tools-default-level"
              value={botPerms.defaultLevel}
              options={[
                { value: 'allow', label: bi('默认允许', 'Default: Allow', lang) },
                { value: 'ask', label: bi('默认询问', 'Default: Ask', lang) },
                { value: 'deny', label: bi('默认拒绝', 'Default: Deny', lang) },
              ]}
              onChange={(val) =>
                void persistPerms(
                  { ...botPerms, defaultLevel: val as ToolPermissionLevel },
                  { defaultLevel: val as ToolPermissionLevel },
                )
              }
              className="rounded-lg"
            />
          </div>

          <div className="divide-y divide-[var(--rok-border-subtle)]">
            {connectorIds.map((cid) => {
              const isCua = cid === 'computer' || cid === 'cua-driver';
              const lvl = isCua
                ? (botPerms.connectors['computer'] ?? botPerms.connectors['cua-driver'] ?? botPerms.defaultLevel)
                : (botPerms.connectors[cid] ?? botPerms.defaultLevel);
              const connObj = connectors.find((c) => c.id === cid);
              const friendlyName = isCua
                ? bi('内置电脑控制 (Native CUA)', 'Native Computer Control (CUA)', lang)
                : connObj?.name || cid;
              const extraTools = Object.keys(botPerms.tools ?? {}).filter(
                (t) => !isCua && t.startsWith(`${cid}:`),
              );
              const hasSubTools = isCua || extraTools.length > 0;
              const expanded = Boolean(expandedConnectors[cid]);

              return (
                <div key={cid} className="py-2.5 first:pt-0 last:pb-0 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={!hasSubTools}
                      onClick={() =>
                        setExpandedConnectors((prev) => ({ ...prev, [cid]: !prev[cid] }))
                      }
                      className="flex items-center gap-1.5 min-w-0 text-left cursor-pointer disabled:cursor-default"
                    >
                      {hasSubTools && (
                        <ChevronDown
                          className={`w-3.5 h-3.5 text-[var(--rok-text-muted)] shrink-0 transition-transform ${
                            expanded ? '' : '-rotate-90'
                          }`}
                        />
                      )}
                      <span className="text-[12.5px] font-semibold text-[var(--rok-text-primary)] truncate">
                        {friendlyName}
                      </span>
                    </button>
                    <div
                      data-testid={`bot-connector-perm-${cid}`}
                      aria-label={friendlyName}
                      className="inline-flex p-0.5 rounded-[9px] bg-[var(--rok-bg-surface-2)] shrink-0"
                    >
                      {(['allow', 'ask', 'deny'] as const).map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => handleConnectorLevel(cid, opt)}
                          className={`h-6 px-2 rounded-[7px] text-[10.5px] font-semibold cursor-pointer transition ${
                            lvl === opt
                              ? 'bg-[var(--rok-bg-card)] text-[var(--rok-text-primary)] shadow-xs'
                              : 'text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)]'
                          }`}
                        >
                          {opt === 'allow' ? bi('允许', 'Allow', lang) : opt === 'ask' ? bi('询问', 'Ask', lang) : bi('拒绝', 'Deny', lang)}
                        </button>
                      ))}
                    </div>
                  </div>

                  {hasSubTools && expanded && (
                    <div
                      data-testid={`bot-tool-overrides-${cid}`}
                      className="pl-4 space-y-1.5 pt-1 border-l border-[var(--rok-border-subtle)] ml-1.5"
                    >
                      {isCua &&
                        CUA_TOOLS.map((tool) => {
                          const override = botPerms.tools?.[tool.id];
                          return (
                            <div
                              key={tool.id}
                              className="flex items-center justify-between gap-2 text-[11.5px]"
                            >
                              <div className="min-w-0">
                                <span className="font-mono text-[var(--rok-text-primary)] truncate block">
                                  {tool.id}
                                </span>
                                <span className="text-[10.5px] text-[var(--rok-text-muted)]">
                                  {bi(tool.zh, tool.en, lang)}
                                  {tool.mutating
                                    ? ` · ${bi('变更操作', 'Mutating', lang)}`
                                    : ` · ${bi('只读', 'Read-only', lang)}`}
                                </span>
                              </div>
                              <RokBotSelect
                                size="pill"
                                testId={`bot-tool-perm-${tool.id}`}
                                value={override ?? 'inherit'}
                                options={[
                                  { value: 'inherit', label: bi('跟随连接器', 'Inherit', lang) },
                                  { value: 'allow', label: bi('允许', 'Allow', lang) },
                                  { value: 'ask', label: bi('询问', 'Ask', lang) },
                                  { value: 'deny', label: bi('拒绝', 'Deny', lang) },
                                ]}
                                onChange={(val) => handleToolOverride(tool.id, val)}
                                className="h-6 rounded-md text-[11px] shrink-0"
                              />
                            </div>
                          );
                        })}

                      {!isCua &&
                        extraTools.map((toolId) => (
                          <div
                            key={toolId}
                            className="flex items-center justify-between gap-2 text-[11.5px]"
                          >
                            <span className="font-mono truncate">{toolId}</span>
                            <RokBotSelect
                              size="pill"
                              testId={`bot-tool-perm-${toolId}`}
                              value={botPerms.tools?.[toolId] ?? 'inherit'}
                              options={[
                                { value: 'inherit', label: bi('跟随连接器', 'Inherit', lang) },
                                { value: 'allow', label: bi('允许', 'Allow', lang) },
                                { value: 'ask', label: bi('询问', 'Ask', lang) },
                                { value: 'deny', label: bi('拒绝', 'Deny', lang) },
                              ]}
                              onChange={(val) => handleToolOverride(toolId, val)}
                              className="h-6 rounded-md text-[11px] shrink-0"
                            />
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
