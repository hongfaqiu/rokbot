import React, { useEffect, useState } from 'react';
import { RokBotSelect } from '@/components/common/RokBotSelect';
import type { LocalToolPermission } from '@rokbot/protocol';
import { bi } from '@/lib/i18n';
import { isAdminAccount, isMemberAccount } from '@/lib/permissions';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';
import { getDesktopBridge, type LocalToolStandingGrant } from '@/transport/desktop-bridge';
import { RokBotSwitch } from '@/components/common/RokBotSwitch';
import { PluginMarketplacePanel } from '@/components/plugins/PluginMarketplacePanel';
import { ConnectorsCenterContent } from '@/components/workspace/ConnectorsModal';

export const AutoReviewSettingsPanel: React.FC = () => {
  const lang = useSessionStore((s) => s.lang);
  const activeAccount = useSessionStore((s) => s.activeAccount);
  const isMember = isMemberAccount(activeAccount);
  const isStrictAdmin = isAdminAccount(activeAccount);
  const hostSettings = useSessionStore((s) => s.hostSettings);
  const updateHostSettings = useSessionStore((s) => s.updateHostSettings);
  const pushToast = useUiStore((s) => s.pushToast);

  const ar = hostSettings.autoReviewInstructions ?? {
    isEnabled: false,
    allowInstructions: [],
    blockInstructions: [],
  };
  const [allowText, setAllowText] = useState(ar.allowInstructions.join('\n'));
  const [blockText, setBlockText] = useState(ar.blockInstructions.join('\n'));
  const [standingGrants, setStandingGrants] = useState<LocalToolStandingGrant[]>([]);
  const bridge = getDesktopBridge();

  useEffect(() => {
    const loader = bridge?.exec?.listStandingGrants ?? bridge?.listStandingGrants;
    if (!loader) return;
    void loader().then((list) => setStandingGrants(Array.isArray(list) ? list : [])).catch(() => undefined);
  }, [bridge]);

  const handleClearStandingGrants = async () => {
    const clearer = bridge?.exec?.clearLocalToolApprovals ?? bridge?.clearLocalToolApprovals;
    if (!clearer) return;
    await clearer();
    setStandingGrants([]);
    pushToast(bi('已清除本地工具常驻授权', 'Cleared local tool standing grants', lang), 'success');
  };

  const saveRules = async () => {
    try {
      await updateHostSettings({
        autoReviewInstructions: {
          isEnabled: ar.isEnabled,
          allowInstructions: allowText
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean),
          blockInstructions: blockText
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean),
        },
      });
      pushToast(bi('审查规则已保存', 'Auto-review rules saved', lang), 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Save failed', 'danger');
    }
  };

  return (
    <div data-testid="settings-panel-autoreview" className="space-y-4">
      {!isMember && (
      <>
      <div className="p-4 rounded-[18px] bg-[var(--rok-bg-card)] border border-[var(--rok-border)] space-y-3">
        <div className="flex items-center justify-between" data-setting-item-id="autoreview.enabled">
          <div>
            <div className="text-sm font-semibold">{bi('自动审查', 'Auto review', lang)}</div>
            <div className="text-xs text-[var(--rok-text-muted)]">
              {bi('由模型自动评估高风险工具与 Shell 调用', 'Model-assisted risk review for sensitive actions', lang)}
            </div>
          </div>
          <RokBotSwitch
            checked={ar.isEnabled}
            onChange={(checked) =>
              void updateHostSettings({
                autoReviewInstructions: { ...ar, isEnabled: checked },
              })
            }
          />
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-[var(--rok-border)]" data-setting-item-id="autoreview.local-tool-permission">
          <span className="text-sm font-medium">{bi('本地工具权限', 'Local tool permission', lang)}</span>
          <RokBotSelect
            size="sm"
            value={hostSettings.localToolPermission ?? 'ask'}
            options={[
              { value: 'ask', label: bi('每次询问', 'Ask', lang) },
              { value: 'always', label: bi('始终允许', 'Always', lang) },
              { value: 'never', label: bi('从不允许', 'Never', lang) },
            ]}
            onChange={(val) => {
              const mode = val as LocalToolPermission;
              void updateHostSettings({
                localToolPermission: mode,
              });
            }}
          />
        </div>

        {isStrictAdmin && (
          <div data-setting-item-id="autoreview.high-risk" className="flex items-center justify-between gap-3 pt-2 border-t border-[var(--rok-border)]">
            <div className="min-w-0">
              <div className="text-sm font-medium flex items-center gap-1.5">
                <span>{bi('高危命令二次审批', 'High-risk command approval', lang)}</span>
                <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded-full bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-secondary)]">
                  {bi('仅管理员', 'Admin only', lang)}
                </span>
              </div>
              <div className="text-xs text-[var(--rok-text-muted)]">
                {bi(
                  '拦截 rm -rf、sudo、chmod 777 等高危 Shell 命令；关闭后仅对管理员账号免审，成员仍受保护',
                  'Require approval for rm -rf, sudo, chmod 777, etc. Disabling applies to admin accounts only; members remain protected.',
                  lang,
                )}
              </div>
            </div>
            <RokBotSwitch
              testId="settings-high-risk-approval-switch"
              checked={hostSettings.highRiskCommandApprovalEnabled !== false}
              onChange={(checked) =>
                void updateHostSettings({
                  highRiskCommandApprovalEnabled: checked,
                })
              }
            />
          </div>
        )}
      </div>

      <div data-setting-item-id="autoreview.rules" className="p-4 rounded-[18px] bg-[var(--rok-bg-card)] border border-[var(--rok-border)] space-y-3">
        <div>
          <label className="block text-xs font-bold text-[var(--rok-text-secondary)] uppercase mb-1">
            {bi('自动放行规则（每行一条）', 'Allow rules (one per line)', lang)}
          </label>
          <textarea
            rows={3}
            value={allowText}
            onChange={(e) => setAllowText(e.target.value)}
            placeholder="git status&#10;ls -la"
            className="w-full p-2.5 rounded-xl bg-[var(--rok-bg-surface-2)] text-xs font-mono outline-none"
          />
        </div>
        <div>
          <label className="block text-xs font-bold text-[var(--rok-text-secondary)] uppercase mb-1">
            {bi('自动拦截规则（每行一条）', 'Block rules (one per line)', lang)}
          </label>
          <textarea
            rows={3}
            value={blockText}
            onChange={(e) => setBlockText(e.target.value)}
            placeholder="rm -rf /&#10;git push --force"
            className="w-full p-2.5 rounded-xl bg-[var(--rok-bg-surface-2)] text-xs font-mono outline-none"
          />
        </div>
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => void saveRules()}
            className="h-8 px-4 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-xs font-semibold cursor-pointer"
          >
            {bi('保存规则', 'Save rules', lang)}
          </button>
        </div>
      </div>
      </>
      )}

      {/* Local Standing Grants (Desktop Bridge) */}
      {(bridge?.exec?.listStandingGrants || bridge?.listStandingGrants || standingGrants.length > 0) && (
        <div
          data-testid="settings-standing-grants-card"
          data-setting-item-id="autoreview.standing-grants"
          className="p-4 rounded-[18px] bg-[var(--rok-bg-card)] border border-[var(--rok-border)] space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-sm font-semibold">
                {bi('本地工具常驻授权', 'Local Tool Standing Grants', lang)}
              </div>
              <div className="text-xs text-[var(--rok-text-muted)]">
                {bi('当前桌面端已授予的本地命令与工具常驻放行记录', 'Persisted local execution approvals on this desktop', lang)}
              </div>
            </div>
            <button
              type="button"
              data-testid="settings-clear-grants-btn"
              onClick={() => void handleClearStandingGrants()}
              className="h-7 px-3 rounded-full bg-[var(--rok-danger)]/12 text-[var(--rok-danger)] text-xs font-semibold cursor-pointer"
            >
              {bi('全部撤销', 'Clear All', lang)}
            </button>
          </div>
          {standingGrants.length === 0 ? (
            <div className="text-xs text-[var(--rok-text-muted)]">
              {bi('暂无常驻授权记录', 'No active standing grants', lang)}
            </div>
          ) : (
            <div className="space-y-1.5">
              {standingGrants.map((g) => (
                <div
                  key={g.id}
                  data-testid={`standing-grant-row-${g.id}`}
                  className="px-3 py-2 rounded-[10px] bg-[var(--rok-bg-surface-2)] text-xs flex items-center justify-between gap-2"
                >
                  <span className="font-mono font-semibold truncate">{g.tool}</span>
                  <span className="text-[var(--rok-text-muted)] truncate">
                    {g.scope || g.appName || 'standing'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const PluginsSettingsPanel: React.FC = () => (
  <div
    data-testid="settings-panel-plugins"
    data-setting-item-id="plugins.marketplace"
    className="space-y-4"
  >
    <PluginMarketplacePanel />
  </div>
);

export const ConnectorsSettingsPanel: React.FC = () => (
  <div
    data-testid="settings-panel-connectors"
    data-setting-item-id="connectors.apps"
    className="space-y-4"
  >
    <ConnectorsCenterContent embedded />
  </div>
);
