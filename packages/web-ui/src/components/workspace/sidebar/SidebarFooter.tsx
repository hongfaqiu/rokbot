import React from 'react';
import type { Lang } from '@/lib/i18n';
import type { AppRoute, AppUpdateNotice, ConnectorsTab, SettingsAnchor, WorkbenchTabParams } from '@/stores/ui-store';
import type { CuaDriverSnapshot } from '@/transport/desktop-bridge';
import type { PluginWorkbenchTabItem, TransportAccount } from '@/transport';
import { ArrowDownToLine, Check, LayoutGrid, LogOut, Settings, Sparkles, Terminal, UserPlus } from 'lucide-react';
import { getDesktopBridge } from '@/transport/desktop-bridge';
import { bi } from '@/lib/i18n';

export interface SidebarFooterProps {
  accountMenuOpen: boolean;
  accounts: Array<TransportAccount>;
  activeAccount: TransportAccount | null;
  appUpdateNotice: AppUpdateNotice | null;
  closeWorkbench: () => void;
  cuaStatus: CuaDriverSnapshot | null;
  handleQuickSwitchAccount: (accountId: string) => Promise<void>;
  isAdmin: boolean;
  lang: Lang;
  openConnectors: (tab?: ConnectorsTab) => void;
  openSettings: (section?: SettingsAnchor, highlightItemId?: string | null) => void;
  openWorkbenchTab: (tabId: string, params?: Omit<WorkbenchTabParams, "promptNonce">) => void;
  profile: { displayName?: string; avatarDataUrl?: string | null; };
  setAccountMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setAccountSwitcherOpen: (open: boolean) => void;
  setChangelogOpen: (open: boolean) => void;
  setRoute: (route: AppRoute) => void;
  switchingAccountId: string | null;
  userInitial: string;
  userName: string;
  workbenchTabs: Array<PluginWorkbenchTabItem>;
  workspaceMode: "chat" | "workbench";
}

export const SidebarFooter: React.FC<SidebarFooterProps> = ({
  accountMenuOpen,
  accounts,
  activeAccount,
  appUpdateNotice,
  closeWorkbench,
  cuaStatus,
  handleQuickSwitchAccount,
  isAdmin,
  lang,
  openConnectors,
  openSettings,
  openWorkbenchTab,
  profile,
  setAccountMenuOpen,
  setAccountSwitcherOpen,
  setChangelogOpen,
  setRoute,
  switchingAccountId,
  userInitial,
  userName,
  workbenchTabs,
  workspaceMode,
}) => (
  <>
      {/* Bottom footer: [32px User Avatar + Name -> AccountSwitcher] + [Settings] + [Apps icon] */}
      <div className="h-[52px] px-3 bg-[var(--rok-surface-sidebar)] border-t border-[var(--rok-border-subtle)] flex items-center justify-between gap-2 shrink-0 relative">
        <button
          type="button"
          data-testid="sidebar-settings-btn"
          onClick={() => setAccountMenuOpen((v) => !v)}
          onContextMenu={(e) => {
            e.preventDefault();
            setAccountMenuOpen(true);
          }}
          aria-expanded={accountMenuOpen}
          aria-label={bi('切换账号与个人资料', 'Switch account & profile', lang)}
          title={bi('账号菜单', 'Account menu', lang)}
          className="flex items-center gap-2.5 min-w-0 py-1 px-1 rounded-[10px] hover:bg-[#1c1c1c0a] dark:hover:bg-white/10 transition cursor-pointer"
        >
          <span className="w-8 h-8 rounded-full bg-[var(--rok-bg-card)] border border-[var(--rok-border-subtle)] flex items-center justify-center text-[12px] font-bold text-[var(--rok-text-primary)] shrink-0 overflow-hidden">
            {profile.avatarDataUrl ? (
              <img src={profile.avatarDataUrl} alt={userName} className="w-full h-full object-cover" />
            ) : (
              userInitial
            )}
          </span>
          <span className="text-[13.5px] font-medium text-[var(--rok-text-primary)] truncate">
            {userName}
          </span>
        </button>

        {accountMenuOpen && (
          <>
            <div
              className="fixed inset-0 z-40"
              onClick={() => setAccountMenuOpen(false)}
            />
            <div
              data-testid="sidebar-account-popover"
              className="rok-menu-opaque absolute left-3 bottom-14 z-50 w-56 rounded-[14px] overflow-hidden text-[13px] py-1"
            >
              {appUpdateNotice && !appUpdateNotice.dismissed && (
                <button
                  type="button"
                  data-testid="sidebar-account-update-row"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    openSettings('updates');
                  }}
                  className="mx-1.5 my-1 px-2.5 py-2 w-[calc(100%-12px)] rounded-[10px] bg-[#E8F3FF] dark:bg-[#1084FE]/20 flex items-center justify-between gap-2 text-left cursor-pointer hover:opacity-95 transition"
                >
                  <span className="text-[12.5px] font-semibold text-[#1084FE]">
                    {bi('发现新版本', 'Update available', lang)}
                  </span>
                  <span className="h-6 px-2.5 rounded-full bg-[#1084FE] text-white text-[11px] font-semibold inline-flex items-center shrink-0">
                    {!getDesktopBridge() && appUpdateNotice.platform === 'web'
                      ? bi('更新', 'Update', lang)
                      : bi('安装', 'Install', lang)}
                  </span>
                </button>
              )}

              <button
                type="button"
                data-testid="sidebar-account-changelog-btn"
                onClick={() => {
                  setAccountMenuOpen(false);
                  setChangelogOpen(true);
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--rok-bg-surface-2)] text-left cursor-pointer text-[var(--rok-text-primary)]"
              >
                <Sparkles className="w-4 h-4 text-[var(--rok-text-secondary)]" />
                <span>{bi('更新日志', 'Changelog', lang)}</span>
              </button>

              <button
                type="button"
                data-testid="sidebar-account-settings-btn"
                onClick={() => {
                  setAccountMenuOpen(false);
                  openSettings('account');
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--rok-bg-surface-2)] text-left cursor-pointer text-[var(--rok-text-primary)]"
              >
                <Settings className="w-4 h-4 text-[var(--rok-text-secondary)]" />
                <span>{bi('设置', 'Settings', lang)}</span>
              </button>

              <div className="my-1 border-t border-[var(--rok-border-subtle)]" />

              {accounts.length > 1 && (
                <div className="py-0.5 max-h-40 overflow-y-auto border-b border-[var(--rok-border-subtle)] mb-1">
                  <div className="px-3.5 py-1 text-[10.5px] font-semibold text-[var(--rok-text-muted)]">
                    {bi('切换账号', 'Switch Account', lang)}
                  </div>
                  {accounts.map((acc) => {
                    const isCurrent = acc.id === activeAccount?.id;
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        data-testid={`sidebar-switch-account-${acc.id}`}
                        disabled={switchingAccountId === acc.id}
                        onClick={() => void handleQuickSwitchAccount(acc.id)}
                        className="w-full px-3.5 py-1.5 flex items-center justify-between gap-2 hover:bg-[var(--rok-bg-surface-2)] text-left cursor-pointer"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-[12.5px] font-medium truncate">{acc.label}</div>
                          <div className="text-[11px] text-[var(--rok-text-muted)] truncate">
                            {acc.user?.username ? `@${acc.user.username}` : acc.gatewayUrl}
                          </div>
                        </div>
                        {isCurrent && (
                          <Check className="w-3.5 h-3.5 text-[var(--rok-text-primary)] shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              <button
                type="button"
                data-testid="sidebar-account-add-btn"
                onClick={() => {
                  setAccountMenuOpen(false);
                  setAccountSwitcherOpen(true);
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--rok-bg-surface-2)] text-left cursor-pointer text-[var(--rok-text-primary)]"
              >
                <UserPlus className="w-4 h-4 text-[var(--rok-text-secondary)]" />
                <span>{bi('账户与连接', 'Accounts & Host', lang)}</span>
              </button>

              <button
                type="button"
                data-testid="sidebar-account-logout-btn"
                onClick={() => {
                  setAccountMenuOpen(false);
                  setRoute('login');
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-[var(--rok-bg-surface-2)] text-left cursor-pointer text-[var(--rok-text-secondary)]"
              >
                <LogOut className="w-4 h-4" />
                <span>{bi('退出登录', 'Sign out', lang)}</span>
              </button>
            </div>
          </>
        )}

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            data-testid="sidebar-open-settings-btn"
            onClick={() => openSettings('account')}
            aria-label={bi('设置', 'Settings', lang)}
            title={bi('设置', 'Settings', lang)}
            className="w-8 h-8 rounded-[10px] flex items-center justify-center text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)] hover:bg-[#1c1c1c0d] dark:hover:bg-white/10 transition cursor-pointer shrink-0"
          >
            <Settings className="w-4 h-4" />
          </button>

          {workbenchTabs.length > 0 && (
            <button
              type="button"
              data-testid="sidebar-workbench-btn"
              onClick={() =>
                workspaceMode === 'workbench'
                  ? closeWorkbench()
                  : openWorkbenchTab(workbenchTabs[0]!.id)
              }
              aria-label={bi('工作台', 'Workbench', lang)}
              title={bi('工作台', 'Workbench', lang)}
              className={`w-8 h-8 rounded-[10px] flex items-center justify-center transition cursor-pointer shrink-0 ${
                workspaceMode === 'workbench'
                  ? 'bg-[var(--rok-accent)] text-[var(--rok-accent-text)]'
                  : 'text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)] hover:bg-[#1c1c1c0d] dark:hover:bg-white/10'
              }`}
            >
              <Terminal className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            data-testid="sidebar-connectors-btn"
            onClick={() => openConnectors('catalog')}
            aria-label={bi('连接应用', 'Connectors', lang)}
            title={bi('连接应用', 'Connectors', lang)}
            className="w-8 h-8 rounded-[10px] flex items-center justify-center text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)] hover:bg-[#1c1c1c0d] dark:hover:bg-white/10 transition cursor-pointer relative shrink-0"
          >
            <LayoutGrid className="w-4 h-4" />
            {isAdmin && cuaStatus?.enabled && !cuaStatus.emergencyStopped && (
              <span
                title="CUA Ready"
                className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-[var(--rok-success)]"
              />
            )}
          </button>

          {appUpdateNotice && !appUpdateNotice.dismissed && (
            <button
              type="button"
              data-testid="sidebar-update-download-btn"
              onClick={() => openSettings('updates')}
              aria-label={bi(
                `发现新版本 v${appUpdateNotice.versionName}`,
                `Update v${appUpdateNotice.versionName} available`,
                lang,
              )}
              title={bi(
                `发现新版本 v${appUpdateNotice.versionName} · 点击下载更新`,
                `Update v${appUpdateNotice.versionName} available · Click to update`,
                lang,
              )}
              className="w-7 h-7 rounded-full bg-[#1084FE] hover:bg-[#0B73E0] text-white flex items-center justify-center shadow-sm transition cursor-pointer shrink-0"
            >
              <ArrowDownToLine className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

  </>
);
