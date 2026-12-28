import React, { useEffect, useState } from 'react';
import { RokBotSelect } from '@/components/common/RokBotSelect';
import { TimezonePicker } from '@/components/settings/TimezonePicker';
import { RokBotCheckbox } from '@/components/common/RokBotCheckbox';
import { Camera, Check, ExternalLink, Eye, EyeOff, KeyRound, Loader2, LogOut, Trash2, Upload } from 'lucide-react';
import { bi } from '@/lib/i18n';
import { isMemberAccount } from '@/lib/permissions';
import { useRosterStore } from '@/stores/roster-store';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';
import { api } from '@/transport';
import { getDesktopBridge, openHostAdminUrl, type DesktopRuntimePreferences } from '@/transport/desktop-bridge';
import { Avatar } from '@/components/common/Avatar';
import { Modal } from '@/components/common/Modal';
import { RokBotSwitch } from '@/components/common/RokBotSwitch';

async function fileToResizedPngDataUrl(file: File, targetSize = 256): Promise<string> {
  const readRaw = () =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ''));
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

  if (
    typeof document === 'undefined' ||
    typeof Image === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return readRaw();
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      const timer = setTimeout(() => reject(new Error('decode-timeout')), 2000);
      el.onload = () => {
        clearTimeout(timer);
        resolve(el);
      };
      el.onerror = () => {
        clearTimeout(timer);
        reject(new Error('decode-error'));
      };
      el.src = objectUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) return readRaw();
    const iw = img.naturalWidth || img.width || targetSize;
    const ih = img.naturalHeight || img.height || targetSize;
    const scale = Math.max(targetSize / iw, targetSize / ih);
    const sw = targetSize / scale;
    const sh = targetSize / scale;
    const sx = (iw - sw) / 2;
    const sy = (ih - sh) / 2;
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetSize, targetSize);
    return canvas.toDataURL('image/png');
  } catch {
    return readRaw();
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export const AccountSettingsPanel: React.FC = () => {
  const lang = useSessionStore((s) => s.lang);
  const profile = useSessionStore((s) => s.profile);
  const accounts = useSessionStore((s) => s.accounts);
  const activeAccount = useSessionStore((s) => s.activeAccount);
  const routeType = useSessionStore((s) => s.routeType);
  const hostSettings = useSessionStore((s) => s.hostSettings);
  const updateHostSettings = useSessionStore((s) => s.updateHostSettings);
  const pair = useSessionStore((s) => s.pair);
  const switchAccount = useSessionStore((s) => s.switchAccount);
  const removeAccount = useSessionStore((s) => s.removeAccount);
  const logout = useSessionStore((s) => s.logout);
  const refreshHostContext = useSessionStore((s) => s.refreshHostContext);
  const agents = useRosterStore((s) => s.agents);
  const closeSettings = useUiStore((s) => s.closeSettings);
  const setAccountSwitcherOpen = useUiStore((s) => s.setAccountSwitcherOpen);
  const pushToast = useUiStore((s) => s.pushToast);

  const [displayName, setDisplayName] = useState(profile.displayName ?? '');
  const [avatarModalOpen, setAvatarModalOpen] = useState(false);
  const [accountManageOpen, setAccountManageOpen] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);

  const [pwModalOpen, setPwModalOpen] = useState(false);
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [showCurPw, setShowCurPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [revokeOtherDevices, setRevokeOtherDevices] = useState(false);

  const bridge = getDesktopBridge();
  const [runtimePrefs, setRuntimePrefs] = useState<DesktopRuntimePreferences>(() => ({
    spellCheckEnabled: bridge?.bootSnapshot?.preferences?.runtime?.spellCheckEnabled ?? true,
    hardwareAccelerationEnabled:
      bridge?.bootSnapshot?.preferences?.runtime?.hardwareAccelerationEnabled ?? true,
    openAtLogin: bridge?.bootSnapshot?.preferences?.openAtLogin ?? false,
    restartRequired: false,
  }));
  const [mainBotId, setMainBotId] = useState<string>(hostSettings.mainAgentId ?? '');

  useEffect(() => {
    setMainBotId(hostSettings.mainAgentId ?? '');
  }, [hostSettings.mainAgentId]);

  useEffect(() => {
    if (!bridge) return;
    void Promise.all([
      bridge.app.getRuntimePreferences?.().catch(() => null),
      bridge.app.getOpenAtLogin?.().catch(() => null),
    ]).then(([rt, login]) => {
      setRuntimePrefs((prev) => ({
        ...prev,
        ...(rt ?? {}),
        ...(typeof login === 'boolean' ? { openAtLogin: login } : {}),
      }));
    });
  }, [bridge]);
  const [pwBusy, setPwBusy] = useState(false);

  const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false);
  const [removeAccountTarget, setRemoveAccountTarget] = useState<{ id: string; label: string } | null>(null);

  const [addAccountOpen, setAddAccountOpen] = useState(false);
  const [addHostUrl, setAddHostUrl] = useState(
    activeAccount?.gatewayUrl ||
      (typeof window !== 'undefined' && window.location.protocol.startsWith('http')
        ? window.location.origin
        : 'http://192.168.31.169:18990'),
  );
  const [addUsername, setAddUsername] = useState('');
  const [addPassword, setAddPassword] = useState('');
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  useEffect(() => {
    setDisplayName(profile.displayName ?? '');
  }, [profile.displayName]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const trimmed = displayName.trim();
      await api.updateProfile({
        displayName: trimmed,
        avatarDataUrl: profile.avatarDataUrl ?? null,
      });
      useSessionStore.setState((s) => ({
        profile: { ...s.profile, displayName: trimmed },
      }));
      await refreshHostContext();
      pushToast(bi('个人资料已保存', 'Profile saved', lang), 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed', 'danger');
    }
  };

  const handleUploadUserAvatar = async (file: File) => {
    setAvatarBusy(true);
    try {
      const dataUrl = await fileToResizedPngDataUrl(file, 256);
      useSessionStore.setState((s) => ({
        profile: { ...s.profile, avatarDataUrl: dataUrl },
      }));
      await api.updateProfile({
        displayName: displayName.trim() || profile.displayName || '',
        avatarDataUrl: dataUrl,
      });
      await refreshHostContext();
      setAvatarModalOpen(false);
      pushToast(bi('个人头像已更新', 'Profile photo updated', lang), 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('上传失败', 'Upload failed', lang), 'danger');
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleRemoveUserAvatar = async () => {
    setAvatarBusy(true);
    try {
      useSessionStore.setState((s) => ({
        profile: { ...s.profile, avatarDataUrl: null },
      }));
      await api.updateProfile({
        displayName: displayName.trim() || profile.displayName || '',
        avatarDataUrl: null,
      });
      await refreshHostContext();
      setAvatarModalOpen(false);
      pushToast(bi('个人头像已移除', 'Profile photo removed', lang), 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('移除失败', 'Remove failed', lang), 'danger');
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!curPw || !newPw) return;
    if (confirmPw && confirmPw !== newPw) {
      pushToast(bi('两次输入的新密码不一致', 'New passwords do not match', lang), 'warning');
      return;
    }
    setPwBusy(true);
    try {
      const res = await api.changePassword(curPw, newPw, revokeOtherDevices);
      setCurPw('');
      setNewPw('');
      setConfirmPw('');
      setShowCurPw(false);
      setShowNewPw(false);
      setShowConfirmPw(false);
      setRevokeOtherDevices(false);
      setPwModalOpen(false);
      const revoked = (res as { revokedDevicesCount?: number } | undefined)?.revokedDevicesCount ?? 0;
      pushToast(
        revoked > 0
          ? bi(`密码已更新（已注销其他 ${revoked} 台设备）`, `Password updated (${revoked} other devices revoked)`, lang)
          : bi('密码已更新', 'Password updated', lang),
        'success',
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed', 'danger');
    } finally {
      setPwBusy(false);
    }
  };

  const handleAddAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedUrl = addHostUrl.trim();
    if (!trimmedUrl || !addPassword) return;
    setAddBusy(true);
    setAddError(null);
    try {
      await pair({
        gatewayUrl: trimmedUrl,
        password: addPassword,
        ...(addUsername.trim() ? { username: addUsername.trim() } : {}),
      });
      setAddUsername('');
      setAddPassword('');
      setAddAccountOpen(false);
      void Promise.all([refreshHostContext(), useRosterStore.getState().loadAgents()]);
      pushToast(bi('已添加并切换到新账号', 'Added & switched to account', lang), 'success');
    } catch (err) {
      setAddError(err instanceof Error ? err.message : bi('登录失败', 'Sign in failed', lang));
    } finally {
      setAddBusy(false);
    }
  };

  const autoTz = !hostSettings.userTimeZoneOverride;
  const localTz =
    typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC';

  return (
    <div data-testid="settings-panel-account" className="space-y-5">
      {/* 1. 账户 (Account card matching orig-rokbot-desktop-settings.png) */}
      <section className="space-y-2" data-setting-item-id="account.profile">
        <div className="text-[12px] font-medium text-[var(--rok-text-muted)]">
          {bi('账户', 'Account', lang)}
        </div>
        <div className="p-4 rounded-[16px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <button
              type="button"
              data-testid="account-avatar-edit-btn"
              data-setting-item-id="account.avatar"
              onClick={() => setAvatarModalOpen(true)}
              aria-label={bi('更换个人头像', 'Change profile photo', lang)}
              title={bi('点击更换或移除个人头像', 'Click to upload or remove photo', lang)}
              className="relative group shrink-0 rounded-full cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--rok-accent)]"
            >
              <Avatar
                id={activeAccount?.deviceId ?? 'user'}
                name={profile.displayName || activeAccount?.label || 'RokBot'}
                avatarDataUrl={profile.avatarDataUrl}
                size={48}
              />
              {avatarBusy && (
                <span className="absolute inset-0 rounded-full bg-black/45 flex items-center justify-center">
                  <Loader2 className="w-4 h-4 text-white animate-spin" />
                </span>
              )}
              <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-[var(--rok-bg-card)] border border-[var(--rok-border)] shadow-xs flex items-center justify-center text-[var(--rok-text-primary)] opacity-0 group-hover:opacity-100 transition-opacity">
                <Camera className="w-2.5 h-2.5" />
              </span>
            </button>

            <div className="min-w-0">
              <div className="text-[15px] font-semibold text-[var(--rok-text-primary)] truncate">
                {profile.displayName || activeAccount?.user?.displayName || activeAccount?.label || 'RokBot User'}
              </div>
              <div className="flex items-center gap-1.5 text-[12px] text-[var(--rok-text-muted)] mt-0.5 flex-wrap">
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--rok-success)] shrink-0" />
                <span>{bi('已连接', 'Connected', lang)}</span>
                <span>·</span>
                <span className="truncate max-w-[160px]">
                  {activeAccount?.label || 'RokBot Host'}
                </span>
                {activeAccount?.user?.role && (
                  <span className="text-[10.5px] px-1.5 py-0.5 rounded-full border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-card)] text-[var(--rok-text-secondary)] font-medium shrink-0">
                    {activeAccount.user.role === 'admin'
                      ? bi('管理员', 'Admin', lang)
                      : bi('成员', 'Member', lang)}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              data-testid="settings-switch-account-btn"
              data-setting-item-id="account.switch"
              onClick={() => {
                closeSettings();
                setAccountSwitcherOpen(true);
              }}
              className="h-8 px-3.5 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)] text-[12.5px] font-medium cursor-pointer transition"
            >
              {bi('切换账号', 'Switch Account', lang)}
            </button>
            <button
              type="button"
              data-testid="account-manage-btn"
              data-setting-item-id="account.password"
              onClick={() => setAccountManageOpen(true)}
              className="h-8 px-3.5 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)] text-[12.5px] font-medium cursor-pointer transition"
            >
              {bi('账户与资料', 'Profile & Host', lang)}
            </button>
            <button
              type="button"
              data-testid="settings-logout-btn"
              data-setting-item-id="account.logout"
              onClick={() => setSignOutConfirmOpen(true)}
              className="h-8 px-3.5 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)] text-[12.5px] font-medium cursor-pointer transition"
            >
              {bi('退出登录', 'Sign out', lang)}
            </button>
          </div>
        </div>
      </section>

      {/* 1.5 桌面启动 (Prominent Open at Login card for Desktop clients) */}
      {bridge && (
        <section className="space-y-2" data-testid="settings-desktop-startup-section" data-setting-item-id="account.open-at-login">
          <div className="text-[12px] font-medium text-[var(--rok-text-muted)]">
            {bi('桌面启动', 'Desktop Startup', lang)}
          </div>
          <div className="p-4 rounded-[16px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-[13.5px] font-semibold text-[var(--rok-text-primary)]">
                {bi('开机自动启动', 'Launch at Login', lang)}
              </div>
              <div className="text-[12px] text-[var(--rok-text-muted)] mt-0.5">
                {bi(
                  '系统登录后自动启动 RokBot，并在后台保持连接与消息提醒',
                  'Launch RokBot automatically when you sign in to stay connected in the background',
                  lang,
                )}
              </div>
            </div>
            <RokBotSwitch
              testId="settings-open-at-login-switch"
              checked={Boolean(runtimePrefs.openAtLogin)}
              onChange={(checked) => {
                setRuntimePrefs((p) => ({ ...p, openAtLogin: checked }));
                void bridge.app.setOpenAtLogin?.(checked).then((res) => {
                  const finalVal = typeof res === 'boolean' ? res : checked;
                  setRuntimePrefs((p) => ({ ...p, openAtLogin: finalVal }));
                  pushToast(
                    finalVal
                      ? bi('已开启开机自启', 'Launch at login enabled', lang)
                      : bi('已关闭开机自启', 'Launch at login disabled', lang),
                    'success',
                  );
                }).catch(() => {
                  setRuntimePrefs((p) => ({ ...p, openAtLogin: !checked }));
                  pushToast(bi('设置开机自启失败', 'Failed to update launch at login', lang), 'danger');
                });
              }}
            />
          </div>
        </section>
      )}

      {/* 2. 常规与时区 (General & Timezone) */}
      <section className="space-y-2">
        <div className="text-[12px] font-medium text-[var(--rok-text-muted)]">
          {bi('常规与时区', 'General & Timezone', lang)}
        </div>
        <div className="p-4 rounded-[16px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] space-y-3.5">
          <div className="space-y-2" data-setting-item-id="account.timezone">
            <div className="flex items-center justify-between">
              <span className="text-[13.5px] font-medium">
                {bi('自动设置时区', 'Set time zone automatically', lang)}
              </span>
              <RokBotSwitch
                checked={autoTz}
                onChange={(checked) =>
                  void updateHostSettings({
                    userTimeZoneOverride: !checked,
                    userTimeZone: localTz,
                  })
                }
              />
            </div>
            <TimezonePicker
              disabled={autoTz}
              lang={lang}
              value={hostSettings.userTimeZone || localTz}
              onChange={(val) =>
                void updateHostSettings({
                  userTimeZoneOverride: true,
                  userTimeZone: val,
                })
              }
            />
          </div>

          <div className="pt-3 border-t border-[var(--rok-border-subtle)] flex items-center justify-between gap-2" data-setting-item-id="account.main-bot">
            <div>
              <div className="text-[13.5px] font-medium">{bi('主要 Bot (Main Bot)', 'Main Bot', lang)}</div>
              <div className="text-[11.5px] text-[var(--rok-text-muted)]">
                {bi('在侧边栏以星标置顶标识默认主要助手', 'Starred primary Bot in sidebar', lang)}
              </div>
            </div>
            <RokBotSelect
              size="sm"
              testId="settings-main-agent-select"
              value={mainBotId}
              options={[
                { value: '', label: bi('无默认主要 Bot', 'None', lang) },
                ...agents.filter((a) => !a.isGroup).map((a) => ({ value: a.id, label: a.name })),
              ]}
              onChange={(val) => {
                const nextId = val || null;
                setMainBotId(nextId ?? '');
                void api.setMainAgent(nextId).then(() => refreshHostContext());
              }}
              className="max-w-[180px]"
            />
          </div>
        </div>
      </section>

      {/* Desktop Runtime & Host Admin */}
      {(bridge || !isMemberAccount(activeAccount)) && (
      <section data-testid="settings-desktop-runtime-section" className="space-y-2">
        <div className="text-[12px] font-medium text-[var(--rok-text-muted)]">
          {bridge
            ? !isMemberAccount(activeAccount)
              ? bi('桌面运行时与主机控制台', 'Desktop Runtime & Host Admin', lang)
              : bi('桌面运行时', 'Desktop Runtime', lang)
            : bi('主机控制台', 'Host Admin', lang)}
        </div>
        <div className="p-4 rounded-[16px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] space-y-3">
          {bridge && (
            <>
              <div className="flex items-center justify-between gap-3" data-setting-item-id="account.hw-accel">
                <div>
                  <div className="text-[13.5px] font-medium">
                    {bi('硬件加速 (GPU)', 'Hardware Acceleration', lang)}
                  </div>
                  <div className="text-[11.5px] text-[var(--rok-text-muted)]">
                    {bi('关闭可排查部分显卡渲染异常（需重启生效）', 'Disable if GPU rendering glitches occur (relaunch required)', lang)}
                  </div>
                </div>
                <RokBotSwitch
                  testId="settings-hw-accel-switch"
                  checked={runtimePrefs.hardwareAccelerationEnabled}
                  onChange={(checked) => {
                    void bridge.app.setHardwareAccelerationEnabled?.(checked).then((next) => {
                      if (next) setRuntimePrefs((p) => ({ ...p, ...next }));
                    });
                  }}
                />
              </div>

              {runtimePrefs.restartRequired && (
                <div
                  data-testid="settings-hw-restart-banner"
                  className="p-2.5 rounded-[12px] bg-amber-500/12 border border-amber-500/30 flex items-center justify-between gap-2 text-xs"
                >
                  <span>{bi('更改硬件加速需要重启桌面应用生效', 'Relaunch required to apply hardware acceleration change', lang)}</span>
                  <button
                    type="button"
                    data-testid="settings-relaunch-btn"
                    onClick={() => void bridge.app.relaunchDesktop?.()}
                    className="h-7 px-3 rounded-full bg-amber-500 text-white font-semibold cursor-pointer"
                  >
                    {bi('立即重启', 'Relaunch', lang)}
                  </button>
                </div>
              )}

              <div className="pt-2.5 border-t border-[var(--rok-border-subtle)] flex items-center justify-between gap-3" data-setting-item-id="account.spellcheck">
                <div className="text-[13.5px] font-medium">
                  {bi('拼写检查', 'Spellcheck', lang)}
                </div>
                <RokBotSwitch
                  testId="settings-spellcheck-switch"
                  checked={runtimePrefs.spellCheckEnabled}
                  onChange={(checked) => {
                    void bridge.app.setSpellCheckEnabled?.(checked).then((next) => {
                      if (next) setRuntimePrefs((p) => ({ ...p, ...next }));
                    });
                  }}
                />
              </div>
            </>
          )}

          {!isMemberAccount(activeAccount) && (
          <div data-setting-item-id="account.host-admin" className={`${bridge ? 'pt-2.5 border-t border-[var(--rok-border-subtle)]' : ''} flex items-center justify-between gap-3`}>
            <div>
              <div className="text-[13.5px] font-medium">
                {bi('Host 管理后台', 'Host Admin Console', lang)}
              </div>
              <div className="text-[11.5px] text-[var(--rok-text-muted)]">
                {bi('在浏览器中安全管理宿主机模型、用户与设备', 'Manage host models, users, and devices securely', lang)}
              </div>
            </div>
            <button
              type="button"
              data-testid="settings-open-host-admin-btn"
              onClick={() => void openHostAdminUrl(activeAccount?.gatewayUrl)}
              className="h-8 px-3.5 rounded-full bg-[var(--rok-bg-surface-2)] hover:bg-[var(--rok-border)] text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <span>{bi('打开 /admin/', 'Open /admin/', lang)}</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
          </div>
          )}
        </div>
      </section>
      )}

      {/* Account & Security Modal */}
      <Modal
        open={accountManageOpen}
        onClose={() => setAccountManageOpen(false)}
        title={bi('账户与安全', 'Account & Security', lang)}
        testId="account-manage-modal"
      >
        <div className="p-4 space-y-4 max-h-[75vh] overflow-y-auto">
          <form onSubmit={handleSaveProfile} className="space-y-2">
            <div className="text-xs font-semibold text-[var(--rok-text-secondary)]">
              {bi('个人资料', 'Profile', lang)}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                autoFocus
                data-testid="account-display-name-input"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) e.preventDefault();
                }}
                placeholder={bi('显示名称', 'Display name', lang)}
                className="flex-1 h-9 px-3 rounded-[10px] bg-[var(--rok-bg-surface-2)] text-sm outline-none"
              />
              <button
                type="submit"
                data-testid="account-save-profile-btn"
                className="h-9 px-4 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-xs font-semibold cursor-pointer"
              >
                {bi('保存', 'Save', lang)}
              </button>
            </div>
          </form>

          <div className="pt-3 border-t border-[var(--rok-border-subtle)] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--rok-text-secondary)]">
                {bi('已登录 Host 账号', 'Host Accounts', lang)} ({accounts.length})
              </span>
            </div>
            <div className="divide-y divide-[var(--rok-border-subtle)]">
              {accounts.map((acc) => {
                const isActive = acc.id === activeAccount?.id;
                return (
                  <div key={acc.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-sm font-medium truncate">{acc.label}</span>
                        {acc.user?.role && (
                          <span className="text-[10.5px] px-1.5 py-0 rounded-full bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-secondary)] shrink-0">
                            {acc.user.role === 'admin'
                              ? bi('管理员', 'Admin', lang)
                              : bi('成员', 'Member', lang)}
                          </span>
                        )}
                        {isActive && routeType && (
                          <span className="text-[10.5px] px-1.5 py-0 rounded-full bg-[var(--rok-success)]/12 text-[var(--rok-success)] shrink-0">
                            {routeType === 'relay' ? 'Relay' : 'Direct'}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[var(--rok-text-muted)] truncate">
                        {acc.user?.username ? `@${acc.user.username} · ` : ''}
                        {acc.gatewayUrl}
                      </div>
                    </div>
                    {isActive ? (
                      <span className="text-xs font-semibold text-[var(--rok-success)] flex items-center gap-1 shrink-0">
                        <Check className="w-3.5 h-3.5" />
                        {bi('当前', 'Active', lang)}
                      </span>
                    ) : (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          data-testid={`account-switch-${acc.id}`}
                          onClick={() =>
                            void switchAccount(acc.id).then(() => {
                              void refreshHostContext();
                              void useRosterStore.getState().loadAgents();
                            })
                          }
                          className="h-7 px-3 rounded-full bg-[var(--rok-bg-surface-2)] text-xs font-semibold cursor-pointer"
                        >
                          {bi('切换', 'Switch', lang)}
                        </button>
                        <button
                          type="button"
                          data-testid={`account-remove-${acc.id}`}
                          onClick={() => setRemoveAccountTarget({ id: acc.id, label: acc.label })}
                          aria-label={bi('移除账号', 'Remove account', lang)}
                          className="h-7 w-7 rounded-full flex items-center justify-center text-[var(--rok-text-muted)] hover:text-[var(--rok-danger)] hover:bg-[var(--rok-danger)]/10 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="pt-3 border-t border-[var(--rok-border-subtle)] flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="account-change-password-btn"
              onClick={() => setPwModalOpen(true)}
              className="h-9 px-4 rounded-full bg-[var(--rok-bg-surface-2)] hover:bg-[var(--rok-border)] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>{bi('修改密码', 'Change Password', lang)}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setAccountManageOpen(false);
                closeSettings();
                void logout(true);
              }}
              className="h-9 px-4 rounded-full bg-[var(--rok-danger)]/10 text-[var(--rok-danger)] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{bi('撤销本设备授权', 'Revoke this device', lang)}</span>
            </button>
          </div>
        </div>
      </Modal>

      {/* User Profile Avatar Upload/Crop/Remove Modal */}
      <Modal
        open={avatarModalOpen}
        onClose={() => setAvatarModalOpen(false)}
        title={bi('个人头像', 'Profile Photo', lang)}
        testId="user-avatar-modal"
      >
        <div className="p-4 space-y-4">
          <div className="flex items-center gap-4 p-3 rounded-[16px] bg-[var(--rok-bg-surface-2)]/70 border border-[var(--rok-border-subtle)]">
            <Avatar
              id={activeAccount?.deviceId ?? 'user'}
              name={profile.displayName || activeAccount?.label || 'RokBot'}
              avatarDataUrl={profile.avatarDataUrl}
              size={64}
            />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold truncate">
                {profile.displayName || activeAccount?.user?.displayName || 'RokBot User'}
              </div>
              <div className="text-xs text-[var(--rok-text-muted)]">
                {bi('自动居中裁切为 256×256 PNG', 'Auto center-cropped to 256×256 PNG', lang)}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <label className="w-full h-10 px-4 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] flex items-center justify-center gap-2 text-sm font-semibold cursor-pointer hover:opacity-90 transition">
              <Upload className="w-4 h-4" />
              <span>
                {avatarBusy
                  ? bi('处理中…', 'Uploading…', lang)
                  : bi('上传新头像 (256×256 PNG)', 'Upload Photo (256×256 PNG)', lang)}
              </span>
              <input
                data-testid="user-avatar-upload-input"
                type="file"
                accept="image/*"
                className="hidden"
                disabled={avatarBusy}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void handleUploadUserAvatar(f);
                }}
              />
            </label>

            {profile.avatarDataUrl && (
              <button
                type="button"
                data-testid="user-avatar-remove-btn"
                disabled={avatarBusy}
                onClick={() => void handleRemoveUserAvatar()}
                className="w-full h-9 px-4 rounded-full bg-[var(--rok-danger)]/10 text-[var(--rok-danger)] text-sm font-semibold cursor-pointer disabled:opacity-50"
              >
                {bi('移除当前头像', 'Remove photo', lang)}
              </button>
            )}
          </div>
        </div>
      </Modal>

      {/* Change Password Modal (POST /local/account/password) */}
      <Modal
        open={pwModalOpen}
        onClose={() => setPwModalOpen(false)}
        title={bi('修改密码', 'Change Password', lang)}
        testId="change-password-modal"
      >
        <form onSubmit={handleChangePassword} className="p-4 space-y-3">
          <div className="relative">
            <input
              type={showCurPw ? 'text' : 'password'}
              autoFocus
              data-testid="change-pw-current-input"
              value={curPw}
              onChange={(e) => setCurPw(e.target.value)}
              placeholder={bi('当前密码', 'Current password', lang)}
              className="w-full h-10 pl-3 pr-10 rounded-[10px] bg-[var(--rok-bg-surface-2)] text-sm outline-none"
            />
            <button
              type="button"
              data-testid="change-pw-current-toggle"
              aria-label={showCurPw ? bi('隐藏当前密码', 'Hide current password', lang) : bi('显示当前密码', 'Show current password', lang)}
              onClick={() => setShowCurPw((v) => !v)}
              className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full flex items-center justify-center text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)] cursor-pointer"
            >
              {showCurPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          <div className="relative">
            <input
              type={showNewPw ? 'text' : 'password'}
              data-testid="change-pw-new-input"
              value={newPw}
              onChange={(e) => setNewPw(e.target.value)}
              placeholder={bi('新密码', 'New password', lang)}
              className="w-full h-10 pl-3 pr-10 rounded-[10px] bg-[var(--rok-bg-surface-2)] text-sm outline-none"
            />
            <button
              type="button"
              data-testid="change-pw-new-toggle"
              aria-label={showNewPw ? bi('隐藏新密码', 'Hide new password', lang) : bi('显示新密码', 'Show new password', lang)}
              onClick={() => setShowNewPw((v) => !v)}
              className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full flex items-center justify-center text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)] cursor-pointer"
            >
              {showNewPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          <div className="relative">
            <input
              type={showConfirmPw ? 'text' : 'password'}
              data-testid="change-pw-confirm-input"
              value={confirmPw}
              onChange={(e) => setConfirmPw(e.target.value)}
              placeholder={bi('确认新密码（可选）', 'Confirm new password', lang)}
              className="w-full h-10 pl-3 pr-10 rounded-[10px] bg-[var(--rok-bg-surface-2)] text-sm outline-none"
            />
            <button
              type="button"
              data-testid="change-pw-confirm-toggle"
              aria-label={showConfirmPw ? bi('隐藏确认密码', 'Hide confirm password', lang) : bi('显示确认密码', 'Show confirm password', lang)}
              onClick={() => setShowConfirmPw((v) => !v)}
              className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full flex items-center justify-center text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)] cursor-pointer"
            >
              {showConfirmPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          <label className="flex items-center justify-between gap-2 px-1 py-1 text-xs text-[var(--rok-text-secondary)] cursor-pointer select-none">
            <span>{bi('同时注销其他已登录设备', 'Revoke other signed-in devices', lang)}</span>
            <RokBotCheckbox
              testId="change-pw-revoke-others-toggle"
              checked={revokeOtherDevices}
              onChange={(checked) => setRevokeOtherDevices(checked)}
            />
          </label>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setPwModalOpen(false)}
              className="h-9 px-4 rounded-full bg-[var(--rok-bg-surface-2)] text-xs font-semibold cursor-pointer"
            >
              {bi('取消', 'Cancel', lang)}
            </button>
            <button
              type="submit"
              data-testid="change-pw-submit-btn"
              disabled={pwBusy || !curPw || !newPw}
              className="h-9 px-4 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-xs font-semibold disabled:opacity-40 cursor-pointer"
            >
              {pwBusy ? bi('更新中…', 'Updating…', lang) : bi('更新密码', 'Update password', lang)}
            </button>
          </div>
        </form>
      </Modal>

      {/* Sign Out Confirmation Modal */}
      <Modal
        open={signOutConfirmOpen}
        onClose={() => setSignOutConfirmOpen(false)}
        title={bi('退出登录', 'Sign Out', lang)}
        maxWidthClass="max-w-sm"
        testId="confirm-signout-modal"
      >
        <div className="p-4 space-y-4">
          <p className="text-sm text-[var(--rok-text-secondary)] m-0">
            {bi(
              '确定要退出当前账号吗？本地未发送草稿将保留，您可以随时重新登录。',
              'Sign out of the current account? You can sign back in anytime.',
              lang,
            )}
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              data-testid="confirm-signout-cancel-btn"
              onClick={() => setSignOutConfirmOpen(false)}
              className="h-9 px-4 rounded-full bg-[var(--rok-bg-surface-2)] text-xs font-semibold cursor-pointer"
            >
              {bi('取消', 'Cancel', lang)}
            </button>
            <button
              type="button"
              data-testid="confirm-signout-confirm-btn"
              onClick={() => {
                setSignOutConfirmOpen(false);
                closeSettings();
                void logout(false);
              }}
              className="h-9 px-4 rounded-full bg-[var(--rok-danger)] text-white text-xs font-semibold cursor-pointer"
            >
              {bi('确认退出', 'Sign Out', lang)}
            </button>
          </div>
        </div>
      </Modal>

      {/* Remove Account Confirmation Modal */}
      <Modal
        open={Boolean(removeAccountTarget)}
        onClose={() => setRemoveAccountTarget(null)}
        title={bi('移除账号', 'Remove Account', lang)}
        maxWidthClass="max-w-sm"
        testId="confirm-remove-account-modal"
      >
        <div className="p-4 space-y-4">
          <p className="text-sm text-[var(--rok-text-secondary)] m-0">
            {bi(
              `确定要从本设备移除账号“${removeAccountTarget?.label ?? ''}”吗？`,
              `Remove account "${removeAccountTarget?.label ?? ''}" from this device?`,
              lang,
            )}
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              data-testid="confirm-remove-account-cancel-btn"
              onClick={() => setRemoveAccountTarget(null)}
              className="h-9 px-4 rounded-full bg-[var(--rok-bg-surface-2)] text-xs font-semibold cursor-pointer"
            >
              {bi('取消', 'Cancel', lang)}
            </button>
            <button
              type="button"
              data-testid="confirm-remove-account-confirm-btn"
              onClick={() => {
                const target = removeAccountTarget;
                setRemoveAccountTarget(null);
                if (target) {
                  void removeAccount(target.id).then(() =>
                    pushToast(bi('已移除账号', 'Account removed', lang), 'info'),
                  );
                }
              }}
              className="h-9 px-4 rounded-full bg-[var(--rok-danger)] text-white text-xs font-semibold cursor-pointer"
            >
              {bi('确认移除', 'Remove', lang)}
            </button>
          </div>
        </div>
      </Modal>

      {/* In-Place Add Another Account Modal */}
      <Modal
        open={addAccountOpen}
        onClose={() => setAddAccountOpen(false)}
        title={bi('登录另一个账号', 'Sign in another account', lang)}
        testId="add-account-modal"
      >
        <form onSubmit={handleAddAccount} className="p-4 space-y-3">
          <div>
            <label className="block text-xs font-semibold text-[var(--rok-text-secondary)] mb-1">
              {bi('Host 地址', 'Host URL', lang)}
            </label>
            <input
              type="url"
              required
              autoFocus
              data-testid="add-account-url-input"
              value={addHostUrl}
              onChange={(e) => setAddHostUrl(e.target.value)}
              placeholder="http://192.168.31.169:18990"
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--rok-bg-surface-2)] text-sm outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[var(--rok-text-secondary)] mb-1">
              {bi('用户名', 'Username', lang)}
            </label>
            <input
              type="text"
              data-testid="add-account-username-input"
              value={addUsername}
              onChange={(e) => setAddUsername(e.target.value)}
              placeholder="admin"
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--rok-bg-surface-2)] text-sm outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[var(--rok-text-secondary)] mb-1">
              {bi('密码', 'Password', lang)}
            </label>
            <input
              type="password"
              required
              data-testid="add-account-password-input"
              value={addPassword}
              onChange={(e) => setAddPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full h-10 px-3 rounded-[10px] bg-[var(--rok-bg-surface-2)] text-sm outline-none"
            />
          </div>
          {addError && (
            <div className="px-3 py-2 rounded-[10px] bg-[var(--rok-danger)]/10 text-xs text-[var(--rok-danger)]">
              {addError}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setAddAccountOpen(false)}
              className="h-9 px-4 rounded-full bg-[var(--rok-bg-surface-2)] text-xs font-semibold cursor-pointer"
            >
              {bi('取消', 'Cancel', lang)}
            </button>
            <button
              type="submit"
              data-testid="add-account-submit-btn"
              disabled={addBusy || !addHostUrl.trim() || !addPassword}
              className="h-9 px-4 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-xs font-semibold disabled:opacity-40 cursor-pointer"
            >
              {addBusy ? bi('登录中…', 'Signing in…', lang) : bi('登录并切换', 'Sign in & switch', lang)}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
