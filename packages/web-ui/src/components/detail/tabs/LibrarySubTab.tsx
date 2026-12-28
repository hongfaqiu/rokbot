import React, { useCallback, useEffect, useState } from 'react';
import { RokBotSelect } from '@/components/common/RokBotSelect';
import { Download, Eye, Loader2, Trash2, Upload } from 'lucide-react';
import { type LibraryFile, type LibraryLink, type LibraryPage, type LibraryUnifiedItem } from '@rokbot/protocol';
import { bi, formatBytes } from '@/lib/i18n';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';
import { detailCacheKeys, getBotDetailCacheValue, setBotDetailCache, type LibraryCachePayload } from '@/lib/bot-detail-cache';
import { api } from '@/transport';
import { AudioNowPlayingModal, DocumentPreviewModal, resolveFileVisual } from '@/components/chat/AttachmentPreview';

function bytesToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

export const LibrarySubTab: React.FC<{ agentId: string }> = ({ agentId }) => {
  const lang = useSessionStore((s) => s.lang);
  const pushToast = useUiStore((s) => s.pushToast);
  const openLightbox = useUiStore((s) => s.openLightbox);
  const openStageItem = useUiStore((s) => s.openStageItem);
  const [kindTab, setKindTab] = useState<'all' | 'file' | 'doc' | 'canvas' | 'link' | 'page'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<'newest' | 'name' | 'size'>('newest');
  const libCacheKey = detailCacheKeys.library(agentId, kindTab, sortMode);
  const initialLib = getBotDetailCacheValue<
    LibraryCachePayload<LibraryFile, LibraryUnifiedItem, LibraryLink, LibraryPage>
  >(libCacheKey);
  const [files, setFiles] = useState<LibraryFile[]>(() => initialLib?.files ?? []);
  const [totalBytes, setTotalBytes] = useState(() => initialLib?.totalBytes ?? 0);
  const [canEdit, setCanEdit] = useState(() => initialLib?.canEdit ?? true);
  const [unifiedItems, setUnifiedItems] = useState<LibraryUnifiedItem[]>(
    () => initialLib?.unifiedItems ?? [],
  );
  const [links, setLinks] = useState<LibraryLink[]>(() => initialLib?.links ?? []);
  const [pages, setPages] = useState<LibraryPage[]>(() => initialLib?.pages ?? []);
  const [newLinkUrl, setNewLinkUrl] = useState('');
  const [newLinkTitle, setNewLinkTitle] = useState('');
  const [showNewLinkForm, setShowNewLinkForm] = useState(false);
  const [newPageTitle, setNewPageTitle] = useState('');
  const [newPageContent, setNewPageContent] = useState('');
  const [showNewPageForm, setShowNewPageForm] = useState(false);
  const [audioPreview, setAudioPreview] = useState<{ file: LibraryFile; src: string } | null>(null);
  const [docPreview, setDocPreview] = useState<LibraryFile | null>(null);
  const [openingName, setOpeningName] = useState<string | null>(null);

  const load = useCallback(() => {
    const key = detailCacheKeys.library(agentId, kindTab, sortMode);
    const cacheable = searchQuery.trim() === '';
    const cached = cacheable
      ? getBotDetailCacheValue<
          LibraryCachePayload<LibraryFile, LibraryUnifiedItem, LibraryLink, LibraryPage>
        >(key)
      : undefined;
    if (cached) {
      setFiles(cached.files);
      setTotalBytes(cached.totalBytes);
      setCanEdit(cached.canEdit);
      setUnifiedItems(cached.unifiedItems);
      setLinks(cached.links);
      setPages(cached.pages);
    }

    const patchCache = (
      partial: Partial<
        LibraryCachePayload<LibraryFile, LibraryUnifiedItem, LibraryLink, LibraryPage>
      >,
    ) => {
      if (!cacheable) return;
      const cur =
        getBotDetailCacheValue<
          LibraryCachePayload<LibraryFile, LibraryUnifiedItem, LibraryLink, LibraryPage>
        >(key) ?? {
          files: [],
          totalBytes: 0,
          canEdit: true,
          unifiedItems: [],
          links: [],
          pages: [],
        };
      setBotDetailCache(key, { ...cur, ...partial });
    };

    void api
      .listLibraryFiles(agentId)
      .then((res) => {
        const nextFiles = res.files ?? [];
        const nextBytes = res.totalBytes ?? 0;
        const nextEdit = res.canEdit ?? true;
        setFiles(nextFiles);
        setTotalBytes(nextBytes);
        setCanEdit(nextEdit);
        patchCache({ files: nextFiles, totalBytes: nextBytes, canEdit: nextEdit });
      })
      .catch(() => {
        if (!cached) setFiles([]);
      });

    if (typeof api.listUnifiedLibrary === 'function') {
      void api
        .listUnifiedLibrary({
          agentId,
          ...(kindTab !== 'all' ? { kind: kindTab } : {}),
          ...(searchQuery.trim() ? { q: searchQuery.trim() } : {}),
          sort: sortMode,
        })
        .then((res) => {
          const items = Array.isArray(res?.items) ? res.items : [];
          setUnifiedItems(items);
          patchCache({ unifiedItems: items });
        })
        .catch(() => {
          if (!cached) setUnifiedItems([]);
        });
    }
    if ((kindTab === 'all' || kindTab === 'link') && typeof api.listLibraryLinks === 'function') {
      void api
        .listLibraryLinks({ agentId })
        .then((res) => {
          const nextLinks = Array.isArray(res?.links) ? res.links : [];
          setLinks(nextLinks);
          patchCache({ links: nextLinks });
        })
        .catch(() => {
          if (!cached) setLinks([]);
        });
    }
    if ((kindTab === 'all' || kindTab === 'page') && typeof api.listLibraryPages === 'function') {
      void api
        .listLibraryPages({ agentId })
        .then((res) => {
          const nextPages = Array.isArray(res?.pages) ? res.pages : [];
          setPages(nextPages);
          patchCache({ pages: nextPages });
        })
        .catch(() => {
          if (!cached) setPages([]);
        });
    }
  }, [agentId, kindTab, searchQuery, sortMode]);

  useEffect(() => {
    load();
  }, [load]);

  const handleUpload = async (fileList: FileList | null) => {
    if (!fileList?.length) return;
    for (const file of Array.from(fileList)) {
      try {
        const base64 = bytesToBase64(await file.arrayBuffer());
        await api.uploadLibraryFile({
          agentId,
          fileName: file.name,
          contentType: file.type || 'application/octet-stream',
          base64,
        });
        load();
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Upload failed', 'danger');
      }
    }
  };

  const handleDownload = async (f: LibraryFile) => {
    try {
      const b64 = await api.downloadLibraryFileBase64(agentId, f.name);
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      await api.transport.saveFile(f.name, bytes, f.contentType);
    } catch {
      pushToast(bi('下载失败', 'Download failed', lang), 'danger');
    }
  };

  const handlePreviewFile = async (f: LibraryFile) => {
    const visual = resolveFileVisual(f.name, f.contentType);
    if (visual.category === 'image') {
      setOpeningName(f.name);
      try {
        const b64 = await api.downloadLibraryFileBase64(agentId, f.name);
        const mime = f.contentType || 'image/png';
        openLightbox([{ id: `lib-${f.name}`, name: f.name, src: `data:${mime};base64,${b64}` }], 0);
      } catch {
        pushToast(bi('图片加载失败', 'Image preview failed', lang), 'danger');
      } finally {
        setOpeningName(null);
      }
      return;
    }
    if (visual.category === 'audio') {
      setOpeningName(f.name);
      try {
        const b64 = await api.downloadLibraryFileBase64(agentId, f.name);
        const mime = f.contentType || 'audio/mpeg';
        setAudioPreview({ file: f, src: `data:${mime};base64,${b64}` });
      } catch {
        pushToast(bi('音频加载失败', 'Audio preview failed', lang), 'danger');
      } finally {
        setOpeningName(null);
      }
      return;
    }
    setDocPreview(f);
  };

  const handleCreateLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLinkUrl.trim()) return;
    try {
      await api.createLibraryLink({
        agentId,
        url: newLinkUrl.trim(),
        ...(newLinkTitle.trim() ? { title: newLinkTitle.trim() } : {}),
      });
      setNewLinkUrl('');
      setNewLinkTitle('');
      setShowNewLinkForm(false);
      load();
      pushToast(bi('已保存链接到资料库', 'Link saved to library', lang), 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Save link failed', 'danger');
    }
  };

  const handleCreatePage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPageTitle.trim()) return;
    try {
      await api.createLibraryPage({
        agentId,
        title: newPageTitle.trim(),
        content: newPageContent,
      });
      setNewPageTitle('');
      setNewPageContent('');
      setShowNewPageForm(false);
      load();
      pushToast(bi('已创建知识页面', 'Library page created', lang), 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Create page failed', 'danger');
    }
  };

  const filteredFiles = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = q ? files.filter((f) => f.name.toLowerCase().includes(q)) : [...files];
    if (sortMode === 'name') list.sort((a, b) => a.name.localeCompare(b.name));
    else if (sortMode === 'size') list.sort((a, b) => b.sizeBytes - a.sizeBytes);
    else list.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    return list;
  }, [files, searchQuery, sortMode]);

  return (
    <div data-testid="detail-library-tab" className="space-y-3">
      {/* Unified Library Hub Kind Tabs + Search + Sort */}
      <div className="flex items-center gap-1 flex-wrap">
        {(['all', 'file', 'doc', 'canvas', 'link', 'page'] as const).map((k) => (
          <button
            key={k}
            type="button"
            data-testid={`library-kind-tab-${k}`}
            onClick={() => setKindTab(k)}
            className={`h-7 px-2.5 rounded-full text-[11.5px] font-medium cursor-pointer ${
              kindTab === k
                ? 'bg-[var(--rok-accent)] text-[var(--rok-accent-text)]'
                : 'bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-secondary)]'
            }`}
          >
            {k === 'all'
              ? bi('全部', 'All', lang)
              : k === 'file'
                ? bi('文件', 'Files', lang)
                : k === 'doc'
                  ? bi('文档', 'Docs', lang)
                  : k === 'canvas'
                    ? bi('画布', 'Canvas', lang)
                    : k === 'link'
                      ? bi('链接', 'Links', lang)
                      : bi('页面', 'Pages', lang)}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-1.5">
        <input
          type="text"
          data-testid="library-search-input"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={bi('搜索资料库…', 'Search library…', lang)}
          className="flex-1 min-w-0 h-8 px-3 rounded-full bg-[var(--rok-bg-surface-2)] text-[12px] outline-none"
        />
        <RokBotSelect
          size="pill"
          testId="library-sort-select"
          value={sortMode}
          options={[
            { value: 'newest', label: bi('最新', 'Newest', lang) },
            { value: 'name', label: bi('名称', 'Name', lang) },
            { value: 'size', label: bi('大小', 'Size', lang) },
          ]}
          onChange={(val) => setSortMode(val as 'newest' | 'name' | 'size')}
          className="h-8"
        />
      </div>

      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-[12px] text-[var(--rok-text-muted)]">
          {bi(`共 ${files.length} 个文件 · ${formatBytes(totalBytes)}`, `${files.length} files · ${formatBytes(totalBytes)}`, lang)}
        </span>
        {canEdit && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              data-testid="library-add-link-btn"
              onClick={() => setShowNewLinkForm((v) => !v)}
              className="h-7 px-2.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[11px] font-medium cursor-pointer"
            >
              + {bi('链接', 'Link', lang)}
            </button>
            <button
              type="button"
              data-testid="library-add-page-btn"
              onClick={() => setShowNewPageForm((v) => !v)}
              className="h-7 px-2.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[11px] font-medium cursor-pointer"
            >
              + {bi('页面', 'Page', lang)}
            </button>
            <label className="h-7 px-2.5 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-[11px] font-semibold flex items-center gap-1 cursor-pointer">
              <Upload className="w-3 h-3" />
              <span>{bi('上传', 'Upload', lang)}</span>
              <input
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  void handleUpload(e.target.files);
                  e.target.value = '';
                }}
              />
            </label>
          </div>
        )}
      </div>

      {showNewLinkForm && (
        <form
          data-testid="library-new-link-form"
          onSubmit={handleCreateLink}
          className="p-2.5 rounded-[12px] bg-[var(--rok-bg-surface-2)]/70 space-y-2"
        >
          <input
            type="url"
            required
            data-testid="library-link-url-input"
            value={newLinkUrl}
            onChange={(e) => setNewLinkUrl(e.target.value)}
            placeholder="https://example.com"
            className="w-full h-8 px-2.5 rounded-lg bg-[var(--rok-bg-card)] text-[12px] outline-none"
          />
          <input
            type="text"
            data-testid="library-link-title-input"
            value={newLinkTitle}
            onChange={(e) => setNewLinkTitle(e.target.value)}
            placeholder={bi('标题（可选）', 'Title (optional)', lang)}
            className="w-full h-8 px-2.5 rounded-lg bg-[var(--rok-bg-card)] text-[12px] outline-none"
          />
          <div className="flex justify-end gap-1.5">
            <button type="submit" data-testid="library-link-submit-btn" className="h-7 px-3 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-[11px] font-semibold cursor-pointer">
              {bi('保存链接', 'Save Link', lang)}
            </button>
          </div>
        </form>
      )}

      {showNewPageForm && (
        <form
          data-testid="library-new-page-form"
          onSubmit={handleCreatePage}
          className="p-2.5 rounded-[12px] bg-[var(--rok-bg-surface-2)]/70 space-y-2"
        >
          <input
            type="text"
            required
            data-testid="library-page-title-input"
            value={newPageTitle}
            onChange={(e) => setNewPageTitle(e.target.value)}
            placeholder={bi('页面标题', 'Page title', lang)}
            className="w-full h-8 px-2.5 rounded-lg bg-[var(--rok-bg-card)] text-[12px] outline-none"
          />
          <textarea
            rows={3}
            data-testid="library-page-content-input"
            value={newPageContent}
            onChange={(e) => setNewPageContent(e.target.value)}
            placeholder={bi('Markdown 内容…', 'Markdown content…', lang)}
            className="w-full p-2 rounded-lg bg-[var(--rok-bg-card)] text-[12px] outline-none"
          />
          <div className="flex justify-end gap-1.5">
            <button type="submit" data-testid="library-page-submit-btn" className="h-7 px-3 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-[11px] font-semibold cursor-pointer">
              {bi('保存页面', 'Save Page', lang)}
            </button>
          </div>
        </form>
      )}

      {(kindTab === 'all' || kindTab === 'link') && links.length > 0 && (
        <div data-testid="library-links-list" className="space-y-1.5">
          {links.map((lk) => (
            <div
              key={lk.id}
              data-testid={`library-link-row-${lk.id}`}
              className="px-3 py-2 rounded-[12px] border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-card)] flex items-center justify-between gap-2"
            >
              <a
                href={lk.url}
                target="_blank"
                rel="noopener noreferrer"
                className="min-w-0 flex-1 text-[12.5px] font-medium text-[var(--rok-text-primary)] truncate"
              >
                {lk.title || lk.url}
              </a>
              <button
                type="button"
                data-testid={`library-link-delete-${lk.id}`}
                onClick={() => void api.deleteLibraryLink(lk.id).then(load)}
                className="w-6 h-6 rounded-full hover:bg-[var(--rok-danger)]/10 text-[var(--rok-danger)] flex items-center justify-center cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {(kindTab === 'all' || kindTab === 'page') && pages.length > 0 && (
        <div data-testid="library-pages-list" className="space-y-1.5">
          {pages.map((pg) => (
            <div
              key={pg.id}
              data-testid={`library-page-row-${pg.id}`}
              className="px-3 py-2 rounded-[12px] border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-card)] flex items-center justify-between gap-2"
            >
              <button
                type="button"
                onClick={() =>
                  openStageItem({
                    id: `page-${pg.id}`,
                    kind: 'markdown',
                    title: pg.title,
                    content: pg.content,
                    agentId,
                  })
                }
                className="min-w-0 flex-1 text-left text-[12.5px] font-medium truncate cursor-pointer"
              >
                {pg.title}
              </button>
              <button
                type="button"
                data-testid={`library-page-delete-${pg.id}`}
                onClick={() => void api.deleteLibraryPage(pg.id).then(load)}
                className="w-6 h-6 rounded-full hover:bg-[var(--rok-danger)]/10 text-[var(--rok-danger)] flex items-center justify-center cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {kindTab !== 'all' && kindTab !== 'file' && kindTab !== 'link' && kindTab !== 'page' && (
        <div data-testid="library-unified-list" className="space-y-1.5">
          {unifiedItems.length === 0 ? (
            <div className="py-6 text-center text-[12.5px] text-[var(--rok-text-muted)]">
              {bi('暂无该类型内容', 'No items for this category', lang)}
            </div>
          ) : (
            unifiedItems.map((it) => (
              <button
                key={it.id}
                type="button"
                data-testid={`library-unified-row-${it.id}`}
                onClick={() =>
                  openStageItem({
                    id: it.id,
                    kind: it.kind === 'canvas' ? 'canvas' : 'markdown',
                    title: it.title,
                    subtitle: it.subtitle,
                    url: it.url ?? undefined,
                    agentId,
                  })
                }
                className="w-full text-left px-3 py-2 rounded-[12px] border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-card)] text-[12.5px] font-medium truncate cursor-pointer"
              >
                {it.title}
              </button>
            ))
          )}
        </div>
      )}

      {(kindTab === 'all' || kindTab === 'file') && (
        filteredFiles.length === 0 ? (
        <div className="py-6 text-center text-[13px] text-[var(--rok-text-muted)]">
          {bi('资料库暂无文件', 'Library is empty', lang)}
        </div>
      ) : (
        <div className="divide-y divide-[var(--rok-border-subtle)] border border-[var(--rok-border-subtle)] rounded-[14px] bg-[var(--rok-bg-card)] overflow-hidden">
          {filteredFiles.map((f) => {
            const visual = resolveFileVisual(f.name, f.contentType);
            const Icon = visual.Icon;
            const isOpening = openingName === f.name;
            return (
              <div
                key={f.name}
                data-testid={`library-file-row-${f.name}`}
                className="px-3 py-2.5 flex items-center justify-between gap-2 hover:bg-[var(--rok-bg-surface-2)]/40 transition"
              >
                <button
                  type="button"
                  data-testid={`library-file-open-${f.name}`}
                  onClick={() => void handlePreviewFile(f)}
                  className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                >
                  <span
                    style={{
                      backgroundColor: `color-mix(in srgb, ${visual.color} 14%, transparent)`,
                      color: visual.color,
                    }}
                    className="w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0"
                  >
                    {isOpening ? <Loader2 className="w-4 h-4 animate-spin" /> : <Icon className="w-4 h-4" />}
                  </span>
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-medium truncate">{f.name}</div>
                    <div className="text-[11.5px] text-[var(--rok-text-muted)]">
                      {formatBytes(f.sizeBytes)}
                    </div>
                  </div>
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    data-testid={`library-file-preview-${f.name}`}
                    onClick={() => void handlePreviewFile(f)}
                    aria-label={bi('预览', 'Preview', lang)}
                    className="w-7 h-7 rounded-full hover:bg-[var(--rok-bg-surface-2)] flex items-center justify-center cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    data-testid={`library-file-download-${f.name}`}
                    onClick={() => void handleDownload(f)}
                    aria-label={bi('下载', 'Download', lang)}
                    className="w-7 h-7 rounded-full hover:bg-[var(--rok-bg-surface-2)] flex items-center justify-center cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                  {canEdit && (
                    <button
                      type="button"
                      data-testid={`library-file-delete-${f.name}`}
                      onClick={() => void api.deleteLibraryFile(agentId, f.name).then(load)}
                      aria-label={bi('删除', 'Delete', lang)}
                      className="w-7 h-7 rounded-full hover:bg-[var(--rok-danger)]/10 text-[var(--rok-danger)] flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ))}

      {audioPreview && (
        <AudioNowPlayingModal
          open
          onClose={() => setAudioPreview(null)}
          src={audioPreview.src}
          name={audioPreview.file.name}
          lang={lang}
          onDownload={() => void handleDownload(audioPreview.file)}
        />
      )}

      {docPreview && (
        <DocumentPreviewModal
          open
          onClose={() => setDocPreview(null)}
          agentId={agentId}
          name={docPreview.name}
          mimeType={docPreview.contentType}
          streamUrl={api.transport.assetUrl(
            `/local/files/content?agentId=${encodeURIComponent(agentId)}&name=${encodeURIComponent(docPreview.name)}`,
          )}
          loadBase64={() => api.downloadLibraryFileBase64(agentId, docPreview.name)}
          lang={lang}
          onDownload={() => void handleDownload(docPreview)}
        />
      )}
    </div>
  );
};
