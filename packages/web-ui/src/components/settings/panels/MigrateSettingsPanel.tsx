import React, { useEffect, useState } from 'react';
import { RokBotCheckbox } from '@/components/common/RokBotCheckbox';
import { DatabaseBackup, Loader2, Trash2, Upload } from 'lucide-react';
import { copyTextToClipboard } from '@/lib/clipboard';
import { bi } from '@/lib/i18n';
import { useSessionStore } from '@/stores/session-store';
import { useRosterStore } from '@/stores/roster-store';
import { useUiStore } from '@/stores/ui-store';
import { api } from '@/transport';

export const MigrateSettingsPanel: React.FC = () => {
  const lang = useSessionStore((s) => s.lang);
  const loadAgents = useRosterStore((s) => s.loadAgents);
  const pushToast = useUiStore((s) => s.pushToast);

  type MigratePackageSummary = {
    id: string;
    source?: string;
    label?: string;
    createdAt?: number;
    status?: string;
    counts?: Record<string, number>;
    warnings?: string[];
  };
  type MigrateTokenSummary = {
    id: string;
    label?: string;
    expiresAt?: number | string;
    inboxUrl?: string;
    url?: string;
    prompt?: string;
    token?: string;
  };
  type MigratePreviewBot = {
    key?: string;
    id?: string;
    name?: string;
    counts?: Record<string, number>;
  };

  const [packages, setPackages] = useState<MigratePackageSummary[]>([]);
  const [tokens, setTokens] = useState<MigrateTokenSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [creatingToken, setCreatingToken] = useState(false);
  const [latestToken, setLatestToken] = useState<MigrateTokenSummary | null>(null);
  const [previewPkgId, setPreviewPkgId] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<{
    bots?: MigratePreviewBot[];
    counts?: Record<string, number>;
    warnings?: string[];
  } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [conflictPolicy, setConflictPolicy] = useState<'skip' | 'overwrite' | 'copy'>('skip');
  const [importOpts, setImportOpts] = useState({
    memory: true,
    skills: true,
    routines: true,
    chat: true,
    avatar: true,
    userMemory: true,
  });

  const refreshMigrate = async () => {
    setLoading(true);
    try {
      const data = await api.getMigrateInfo();
      const pkgs = Array.isArray((data as { packages?: unknown[] })?.packages)
        ? ((data as { packages: MigratePackageSummary[] }).packages ?? [])
        : [];
      const toks = Array.isArray((data as { tokens?: unknown[] })?.tokens)
        ? ((data as { tokens: MigrateTokenSummary[] }).tokens ?? [])
        : [];
      setPackages(pkgs);
      setTokens(toks);
    } catch {
      setPackages([]);
      setTokens([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refreshMigrate();
  }, []);

  const copyText = (text: string, label: string) => {
    void copyTextToClipboard(text)
      .then(() => pushToast(bi(`已复制${label}`, `Copied ${label}`, lang), 'success'))
      .catch(() => pushToast(bi('复制失败', 'Copy failed', lang), 'danger'));
  };

  const handleOpenPreview = async (pkgId: string) => {
    if (previewPkgId === pkgId) {
      setPreviewPkgId(null);
      setPreviewData(null);
      return;
    }
    setPreviewPkgId(pkgId);
    setPreviewLoading(true);
    try {
      const data = await api.previewMigratePackage(pkgId);
      setPreviewData(data as { bots?: MigratePreviewBot[]; counts?: Record<string, number>; warnings?: string[] });
    } catch (err) {
      setPreviewData(null);
      pushToast(err instanceof Error ? err.message : bi('读取迁移包失败', 'Failed to preview package', lang), 'danger');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleConfirmImport = async (pkgId: string) => {
    setImporting(true);
    try {
      const botsMap: Record<string, unknown> = {};
      for (const b of previewData?.bots ?? []) {
        const key = b.key || b.id;
        if (key) {
          botsMap[key] = {
            include: true,
            conflict: conflictPolicy,
            memory: importOpts.memory,
            skills: importOpts.skills,
            routines: importOpts.routines,
            chat: importOpts.chat,
            avatar: importOpts.avatar,
          };
        }
      }
      await api.importMigratePackage(pkgId, {
        conflict: conflictPolicy,
        userMemory: importOpts.userMemory,
        skills: [],
        bots: botsMap,
      });
      pushToast(bi('导入完成，Bot 列表已刷新', 'Import complete — Bots refreshed', lang), 'success');
      setPreviewPkgId(null);
      setPreviewData(null);
      void refreshMigrate();
      void loadAgents();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('导入失败', 'Import failed', lang), 'danger');
    } finally {
      setImporting(false);
    }
  };

  const handleUpload = async (file: File) => {
    setUploading(true);
    try {
      await api.uploadMigratePackage(file);
      pushToast(bi('迁移包已上传，请预览后导入', 'Package uploaded — review and import', lang), 'success');
      await refreshMigrate();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('上传失败', 'Upload failed', lang), 'danger');
    } finally {
      setUploading(false);
    }
  };

  const handleCreateToken = async () => {
    setCreatingToken(true);
    try {
      const created = (await api.createMigrateToken({ label: 'Grok Bot 迁移' })) as MigrateTokenSummary;
      setLatestToken(created);
      pushToast(bi('迁移口令已生成', 'Migration token created', lang), 'success');
      void refreshMigrate();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : bi('创建口令失败', 'Failed to create token', lang), 'danger');
    } finally {
      setCreatingToken(false);
    }
  };

  const handleRevokeToken = async (id: string) => {
    try {
      await api.deleteMigrateToken(id);
      if (latestToken?.id === id) setLatestToken(null);
      pushToast(bi('已吊销迁移口令', 'Token revoked', lang), 'success');
      void refreshMigrate();
    } catch {
      pushToast(bi('吊销失败', 'Revoke failed', lang), 'danger');
    }
  };

  const countChips = (counts?: Record<string, number>) => {
    if (!counts) return [];
    const pairs: Array<[string, number | undefined]> = [
      [bi('个 Bot', 'Bots', lang), counts.bots],
      [bi('条消息', 'messages', lang), counts.chatMessages],
      [bi('个例程', 'routines', lang), counts.detectedRoutines ?? counts.routines],
      [bi('个群组', 'groups', lang), counts.groups],
      [bi('个头像', 'avatars', lang), counts.avatars],
      [bi('条记忆', 'memories', lang), counts.memory],
      [bi('个技能', 'skills', lang), counts.skills],
    ];
    return pairs.filter(([, v]) => typeof v === 'number' && v > 0) as Array<[string, number]>;
  };

  return (
    <div data-testid="settings-panel-migrate" className="space-y-4">
      {/* Section 1: Import from Grok Bot */}
      <div data-setting-item-id="migrate.import" className="p-4 rounded-[18px] bg-[var(--rok-bg-card)] border border-[var(--rok-border)] space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[14px] font-semibold flex items-center gap-1.5">
              <DatabaseBackup className="w-4 h-4" />
              <span>{bi('从 Grok Bot 导入', 'Import from Grok Bot', lang)}</span>
            </div>
            <p className="text-[12px] text-[var(--rok-text-muted)] mt-1">
              {bi(
                '直接导入本机检测到的 Grok Bot 数据目录，或上传导出的迁移包 (.zip / .json)。',
                'Import detected local Grok Bot data or upload an exported package (.zip / .json).',
                lang,
              )}
            </p>
          </div>
          <label className="h-8 px-3.5 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-surface-2)] hover:opacity-85 text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition">
            <Upload className="w-3.5 h-3.5" />
            <span>{uploading ? bi('上传中…', 'Uploading…', lang) : bi('上传迁移包', 'Upload', lang)}</span>
            <input
              type="file"
              accept=".zip,.json,application/zip,application/json"
              className="hidden"
              disabled={uploading}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void handleUpload(f);
              }}
            />
          </label>
        </div>

        {loading ? (
          <div className="py-5 text-center text-xs text-[var(--rok-text-muted)] inline-flex items-center justify-center gap-2 w-full">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>{bi('正在扫描可用迁移包…', 'Scanning packages…', lang)}</span>
          </div>
        ) : packages.length === 0 ? (
          <div className="p-3.5 rounded-[12px] bg-[var(--rok-bg-surface-2)]/55 text-[12px] text-[var(--rok-text-muted)]">
            {bi(
              '暂未检测到待导入的 Grok Bot 迁移包。你可以点击右上角「上传迁移包」，或使用下方一次性口令从 Grok Bot 推送数据。',
              'No Grok Bot packages detected yet. Upload an export file or generate a one-time token below.',
              lang,
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            {packages.map((pkg) => {
              const isImported = pkg.status === 'imported';
              const isOpen = previewPkgId === pkg.id;
              const chips = countChips(pkg.counts);
              return (
                <div
                  key={pkg.id}
                  data-testid={`migrate-pkg-${pkg.id}`}
                  className="p-3.5 rounded-[14px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[13.5px] font-semibold truncate">
                          {pkg.label || bi('Grok Bot 迁移包', 'Grok Bot Package', lang)}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold ${
                            isImported
                              ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                              : 'bg-amber-500/12 text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {isImported ? bi('已导入', 'Imported', lang) : bi('待导入', 'Pending', lang)}
                        </span>
                      </div>
                      {pkg.createdAt && (
                        <div className="text-[11px] text-[var(--rok-text-muted)] mt-0.5">
                          {new Date(pkg.createdAt).toLocaleString()}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {!isImported && (
                        <button
                          type="button"
                          onClick={() => void handleOpenPreview(pkg.id)}
                          className="h-8 px-3.5 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-[12px] font-semibold cursor-pointer"
                        >
                          {isOpen ? bi('收起', 'Hide', lang) : bi('预览并导入', 'Review & Import', lang)}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          void api
                            .discardMigratePackage(pkg.id)
                            .then(() => {
                              pushToast(bi('已移除迁移包', 'Package removed', lang), 'success');
                              void refreshMigrate();
                            })
                            .catch(() => pushToast(bi('移除失败', 'Failed to remove', lang), 'danger'))
                        }
                        className="h-8 px-2.5 rounded-full border border-[var(--rok-border)] text-[12px] text-[var(--rok-text-muted)] hover:text-[var(--rok-danger)] cursor-pointer"
                        title={bi('移除', 'Remove', lang)}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {chips.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {chips.map(([unit, num]) => (
                        <span
                          key={unit}
                          className="px-2 py-0.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[11.5px] font-medium text-[var(--rok-text-secondary)] tabular-nums"
                        >
                          {num} {unit}
                        </span>
                      ))}
                    </div>
                  )}

                  {isOpen && (
                    <div className="pt-2.5 border-t border-[var(--rok-border-subtle)] space-y-3">
                      {previewLoading ? (
                        <div className="text-xs text-[var(--rok-text-muted)] flex items-center gap-1.5">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>{bi('正在解析内容…', 'Loading preview…', lang)}</span>
                        </div>
                      ) : (
                        <>
                          <div className="flex flex-wrap items-center gap-2 text-[12px]">
                            <span className="text-[var(--rok-text-secondary)] font-medium">
                              {bi('同名冲突处理：', 'On conflict:', lang)}
                            </span>
                            {(
                              [
                                { id: 'skip', zh: '跳过同名', en: 'Skip' },
                                { id: 'overwrite', zh: '覆盖更新', en: 'Overwrite' },
                                { id: 'copy', zh: '保留副本', en: 'Keep both' },
                              ] as const
                            ).map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => setConflictPolicy(opt.id)}
                                className={`h-7 px-3 rounded-full text-[11.5px] font-medium border cursor-pointer transition ${
                                  conflictPolicy === opt.id
                                    ? 'bg-[var(--rok-accent)] text-[var(--rok-accent-text)] border-transparent'
                                    : 'bg-[var(--rok-bg-card)] border-[var(--rok-border)] text-[var(--rok-text-secondary)]'
                                }`}
                              >
                                {bi(opt.zh, opt.en, lang)}
                              </button>
                            ))}
                          </div>
                          <div className="flex flex-wrap gap-x-4 gap-y-2 text-[12px]">
                            {(
                              [
                                ['chat', '聊天记录', 'Chats'],
                                ['memory', 'Bot 记忆', 'Memory'],
                                ['userMemory', '共享记忆', 'Shared Memory'],
                                ['routines', '例行任务', 'Routines'],
                                ['skills', '技能', 'Skills'],
                                ['avatar', '头像', 'Avatars'],
                              ] as const
                            ).map(([k, zh, en]) => (
                              <label key={k} className="inline-flex items-center gap-1.5 cursor-pointer">
                                <RokBotCheckbox
                                  checked={importOpts[k]}
                                  onChange={(checked) =>
                                    setImportOpts((prev) => ({ ...prev, [k]: checked }))
                                  }
                                />
                                <span>{bi(zh, en, lang)}</span>
                              </label>
                            ))}
                          </div>
                          <div className="flex justify-end">
                            <button
                              type="button"
                              disabled={importing}
                              onClick={() => void handleConfirmImport(pkg.id)}
                              className="h-8.5 px-4 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                              {importing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                              <span>{importing ? bi('导入中…', 'Importing…', lang) : bi('确认导入到 RokBot', 'Confirm Import', lang)}</span>
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Section 2: One-time migration token */}
      <div className="p-4 rounded-[18px] bg-[var(--rok-bg-card)] border border-[var(--rok-border)] space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-[14px] font-semibold">
              {bi('跨机迁移口令', 'One-Time Migration Token', lang)}
            </div>
            <p className="text-[12px] text-[var(--rok-text-muted)] mt-0.5">
              {bi(
                '生成一次性上传口令，发送给其他设备上的 Grok Bot 即可自动推送迁移包。',
                'Generate a one-time token for Grok Bot on another machine to push a migration package here.',
                lang,
              )}
            </p>
          </div>
          <button
            type="button"
            disabled={creatingToken}
            onClick={() => void handleCreateToken()}
            className="h-8 px-4 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-xs font-semibold cursor-pointer shrink-0 disabled:opacity-50"
          >
            {creatingToken ? bi('生成中…', 'Creating…', lang) : bi('创建迁移口令', 'Create token', lang)}
          </button>
        </div>

        {latestToken && (
          <div className="p-3.5 rounded-[14px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] space-y-2.5 text-[12px]">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[var(--rok-text-primary)]">
                {bi('最新迁移口令已就绪', 'New migration token ready', lang)}
              </span>
              {latestToken.id && (
                <button
                  type="button"
                  onClick={() => void handleRevokeToken(latestToken.id)}
                  className="text-[var(--rok-danger)] text-[11.5px] font-medium cursor-pointer"
                >
                  {bi('吊销', 'Revoke', lang)}
                </button>
              )}
            </div>
            {(latestToken.inboxUrl || latestToken.url) && (
              <div className="flex items-center justify-between gap-2 p-2 rounded-[10px] bg-[var(--rok-bg-surface-2)]">
                <span className="font-mono text-[11.5px] truncate">{latestToken.inboxUrl || latestToken.url}</span>
                <button
                  type="button"
                  onClick={() => copyText(latestToken.inboxUrl || latestToken.url || '', bi('上传地址', 'upload URL', lang))}
                  className="h-6 px-2.5 rounded-full bg-[var(--rok-bg-card)] border border-[var(--rok-border)] text-[11px] font-medium cursor-pointer shrink-0"
                >
                  {bi('复制', 'Copy', lang)}
                </button>
              </div>
            )}
            {latestToken.prompt && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11.5px] text-[var(--rok-text-muted)]">
                  <span>{bi('发送给 Grok Bot 的导出指令', 'Prompt for Grok Bot', lang)}</span>
                  <button
                    type="button"
                    onClick={() => copyText(latestToken.prompt || '', bi('导出指令', 'prompt', lang))}
                    className="text-[var(--rok-text-primary)] font-medium cursor-pointer"
                  >
                    {bi('复制指令', 'Copy prompt', lang)}
                  </button>
                </div>
                <div className="p-2.5 rounded-[10px] bg-[var(--rok-bg-surface-2)] text-[11.5px] leading-relaxed max-h-28 overflow-y-auto whitespace-pre-wrap">
                  {latestToken.prompt}
                </div>
              </div>
            )}
          </div>
        )}

        {tokens.length > 0 && (
          <div className="space-y-1.5 pt-1">
            {tokens.map((tok) => (
              <div
                key={tok.id}
                className="px-3 py-2 rounded-[10px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] flex items-center justify-between gap-2 text-[12px]"
              >
                <div className="min-w-0 truncate">
                  <span className="font-medium">{tok.label || tok.id}</span>
                  {tok.expiresAt && (
                    <span className="ml-2 text-[11px] text-[var(--rok-text-muted)]">
                      {bi('有效期至 ', 'Expires ', lang)}
                      {new Date(tok.expiresAt).toLocaleString()}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void handleRevokeToken(tok.id)}
                  className="text-[11.5px] text-[var(--rok-danger)] hover:underline cursor-pointer shrink-0"
                >
                  {bi('吊销', 'Revoke', lang)}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
