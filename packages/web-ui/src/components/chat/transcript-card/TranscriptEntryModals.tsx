import React from 'react';
import type { TranscriptEntry } from '@rokbot/protocol';
import type { Lang } from '@/lib/i18n';
import type { ToastItem } from '@/stores/ui-store';
import type { AgentDraft } from '@/storage/local-cache';
import { UserTextWithMentions } from './RichPreviewCards';
import { Copy, Download, Maximize2, Play, Reply, SquareCheck, Volume2 } from 'lucide-react';
import { bi } from '@/lib/i18n';
import { Modal } from '@/components/common/Modal';
import { AudioNowPlayingModal, DocumentPreviewModal } from '../AttachmentPreview';
import { VoiceMemoTranscriptModal, type VoiceMemoTranscriptState } from '../AudioWaveformBubble';
import { MarkdownContent } from '../MarkdownContent';
import { type ExtractedAttachment } from '@/lib/entry-attachments';
import { MediaContextMenu, type MediaContextMenuItem } from '../MediaContextMenu';

export interface TranscriptEntryModalsProps {
  agentId: string;
  audioNowPlayingAtt: { src: string; name: string; path?: string; url?: string; mimeType?: string; durationMs?: number; peaks?: number[]; transcript?: string; } | null;
  confirmDeleteOpen: boolean;
  currentAgentName: string | undefined;
  deleteSingleEntry: (agentId: string, entryId: string) => Promise<void>;
  docPreviewAtt: { name: string; mimeType?: string; path?: string; url?: string; streamUrl?: string; } | null;
  enterMultiSelect: (initialId?: string) => void;
  entry: TranscriptEntry | { [x: string]: unknown; kind: string; id?: string; seq?: number; timestampMs?: number };
  fullscreenReaderOpen: boolean;
  handleCopy: (explicitSelection?: string) => Promise<void>;
  handleDownloadFile: (att: { path?: string; url?: string; name: string; mimeType?: string; }) => Promise<void>;
  handleReadAloud: () => Promise<void>;
  highlightQuery: string;
  isUser: boolean;
  lang: Lang;
  loadVoiceMemoTranscript: (att: ExtractedAttachment) => Promise<void>;
  mediaMenu: { kind: "image" | "video"; x: number; y: number; name: string; src: string; path?: string; url?: string; onOpen: () => void; } | null;
  pushToast: (message: string, tone?: ToastItem["tone"], opts?: { durationMs?: number; action?: { label: string; onClick: () => void; }; }) => void;
  senderLabel: string | undefined;
  setAudioNowPlayingAtt: React.Dispatch<React.SetStateAction<{ src: string; name: string; path?: string; url?: string; mimeType?: string; durationMs?: number; peaks?: number[]; transcript?: string; } | null>>;
  setConfirmDeleteOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setDocPreviewAtt: React.Dispatch<React.SetStateAction<{ name: string; mimeType?: string; path?: string; url?: string; streamUrl?: string; } | null>>;
  setFullscreenReaderOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setMediaMenu: React.Dispatch<React.SetStateAction<{ kind: "image" | "video"; x: number; y: number; name: string; src: string; path?: string; url?: string; onOpen: () => void; } | null>>;
  setQuote: (agentId: string, quote: AgentDraft["quote"] | undefined) => void;
  setTranscriptModal: React.Dispatch<React.SetStateAction<{ open: boolean; state: VoiceMemoTranscriptState; transcript: string; error?: string; att?: { kind: string; path?: string; url?: string; name: string; mimeType?: string; transcript?: string; durationMs?: number; peaks?: number[]; }; }>>;
  textContent: string;
  transcriptModal: { open: boolean; state: VoiceMemoTranscriptState; transcript: string; error?: string; att?: { kind: string; path?: string; url?: string; name: string; mimeType?: string; transcript?: string; durationMs?: number; peaks?: number[]; }; };
}

export const TranscriptEntryModals: React.FC<TranscriptEntryModalsProps> = ({
  agentId,
  audioNowPlayingAtt,
  confirmDeleteOpen,
  currentAgentName,
  deleteSingleEntry,
  docPreviewAtt,
  enterMultiSelect,
  entry,
  fullscreenReaderOpen,
  handleCopy,
  handleDownloadFile,
  handleReadAloud,
  highlightQuery,
  isUser,
  lang,
  loadVoiceMemoTranscript,
  mediaMenu,
  pushToast,
  senderLabel,
  setAudioNowPlayingAtt,
  setConfirmDeleteOpen,
  setDocPreviewAtt,
  setFullscreenReaderOpen,
  setMediaMenu,
  setQuote,
  setTranscriptModal,
  textContent,
  transcriptModal,
}) => (
  <>
      {/* Audio Now Playing Modal */}
      {audioNowPlayingAtt && (
        <AudioNowPlayingModal
          open={Boolean(audioNowPlayingAtt)}
          onClose={() => setAudioNowPlayingAtt(null)}
          src={audioNowPlayingAtt.src}
          name={audioNowPlayingAtt.name}
          durationMs={audioNowPlayingAtt.durationMs}
          peaks={audioNowPlayingAtt.peaks}
          lang={lang}
          onOpenTranscript={() =>
            void loadVoiceMemoTranscript({
              kind: 'audio',
              path: audioNowPlayingAtt.path,
              url: audioNowPlayingAtt.url,
              name: audioNowPlayingAtt.name,
              mimeType: audioNowPlayingAtt.mimeType,
              transcript: audioNowPlayingAtt.transcript,
            })
          }
          onDownload={() =>
            void handleDownloadFile({
              path: audioNowPlayingAtt.path,
              url: audioNowPlayingAtt.url,
              name: audioNowPlayingAtt.name,
              mimeType: audioNowPlayingAtt.mimeType,
            })
          }
        />
      )}

      {/* Unified Document Preview Modal (PDF / HTML / Markdown / CSV / Text) */}
      {docPreviewAtt && (
        <DocumentPreviewModal
          open={Boolean(docPreviewAtt)}
          onClose={() => setDocPreviewAtt(null)}
          agentId={agentId}
          name={docPreviewAtt.name}
          mimeType={docPreviewAtt.mimeType}
          path={docPreviewAtt.path}
          streamUrl={docPreviewAtt.streamUrl}
          lang={lang}
          onDownload={() =>
            void handleDownloadFile({
              path: docPreviewAtt.path,
              url: docPreviewAtt.url,
              name: docPreviewAtt.name,
              mimeType: docPreviewAtt.mimeType,
            })
          }
        />
      )}

      {/* Fullscreen Message Reader Modal */}
      {fullscreenReaderOpen && (
      <Modal
        open={fullscreenReaderOpen}
        onClose={() => setFullscreenReaderOpen(false)}
        title={senderLabel || (isUser ? bi('我的消息', 'My message', lang) : currentAgentName || 'RokBot')}
        maxWidthClass="w-full sm:max-w-[min(92vw,1160px)]"
        testId="message-fullscreen-modal"
      >
        <div className="p-5 space-y-4">
          <div className="max-h-[calc(92vh-156px)] overflow-y-auto select-text">
            {isUser ? (
              <div className="text-[17px] leading-[26px] whitespace-pre-wrap break-words">
                <UserTextWithMentions text={textContent} highlightQuery={highlightQuery} />
              </div>
            ) : (
              <MarkdownContent content={textContent} highlightQuery={highlightQuery} />
            )}
          </div>
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--rok-border-subtle)]">
            <button
              type="button"
              data-testid="fullscreen-reader-speak"
              onClick={() => void handleReadAloud()}
              className="h-9 px-3.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Volume2 className="w-4 h-4" />
              <span>{bi('朗读', 'Read aloud', lang)}</span>
            </button>
            <button
              type="button"
              data-testid="fullscreen-reader-copy"
              onClick={() => void handleCopy()}
              className="h-9 px-4 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Copy className="w-4 h-4" />
              <span>{bi('复制', 'Copy', lang)}</span>
            </button>
          </div>
        </div>
      </Modal>
      )}

      {/* Voice Memo Transcript Modal */}
      {transcriptModal.open && (
        <VoiceMemoTranscriptModal
          open={transcriptModal.open}
          onClose={() => setTranscriptModal((prev) => ({ ...prev, open: false }))}
          state={transcriptModal.state}
          transcript={transcriptModal.transcript}
          error={transcriptModal.error}
          onRetry={
            transcriptModal.att
              ? () => void loadVoiceMemoTranscript(transcriptModal.att!)
              : undefined
          }
          lang={lang}
        />
      )}

      {/* Single-message Delete confirmation */}
      {confirmDeleteOpen && entry.id && (
        <div
          data-testid={`confirm-delete-entry-${entry.id}`}
          className="fixed inset-0 z-[80] bg-black/40 flex items-center justify-center p-4"
          onClick={() => setConfirmDeleteOpen(false)}
        >
          <div
            className="w-full max-w-sm bg-[var(--rok-bg-card)] border border-[var(--rok-border)] rounded-[20px] p-5 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[17px] font-semibold text-[var(--rok-text-primary)]">
              {bi('删除这条消息？', 'Delete this message?', lang)}
            </h3>
            <p className="text-[14px] text-[var(--rok-text-secondary)]">
              {bi(
                '仅从本会话记录中移除，Bot 的记忆不受影响。',
                'This removes the message from this conversation history only.',
                lang,
              )}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                data-testid={`confirm-delete-entry-cancel-${entry.id}`}
                onClick={() => setConfirmDeleteOpen(false)}
                className="h-9 px-4 rounded-full bg-[var(--rok-bg-surface-2)] text-[14px] font-medium cursor-pointer"
              >
                {bi('取消', 'Cancel', lang)}
              </button>
              <button
                type="button"
                data-testid={`confirm-delete-entry-btn-${entry.id}`}
                onClick={() => {
                  setConfirmDeleteOpen(false);
                  void deleteSingleEntry(agentId, entry.id!);
                }}
                className="h-9 px-4 rounded-full bg-[var(--rok-danger)] text-white text-[14px] font-semibold cursor-pointer"
              >
                {bi('删除', 'Delete', lang)}
              </button>
            </div>
          </div>
        </div>
      )}
      {mediaMenu !== null && (
      <MediaContextMenu
        open={mediaMenu !== null}
        x={mediaMenu?.x ?? 0}
        y={mediaMenu?.y ?? 0}
        onClose={() => setMediaMenu(null)}
        testId="chat-media-context-menu"
        items={
          (mediaMenu
            ? [
                {
                  id: 'open',
                  label:
                    mediaMenu.kind === 'video'
                      ? bi('播放视频', 'Play video', lang)
                      : bi('查看大图', 'View image', lang),
                  icon: mediaMenu.kind === 'video' ? <Play className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />,
                  onSelect: mediaMenu.onOpen,
                },
                ...(mediaMenu.kind === 'image'
                  ? [
                      {
                        id: 'copy',
                        label: bi('复制图片', 'Copy image', lang),
                        icon: <Copy className="w-3.5 h-3.5" />,
                        onSelect: () => {
                          void (async () => {
                            try {
                              const resp = await fetch(mediaMenu.src, { credentials: 'include' });
                              if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                              const rawBlob = await resp.blob();
                              let blob = rawBlob;
                              if (rawBlob.type !== 'image/png' && typeof createImageBitmap === 'function') {
                                try {
                                  const bmp = await createImageBitmap(rawBlob);
                                  const c = document.createElement('canvas');
                                  c.width = bmp.width;
                                  c.height = bmp.height;
                                  const ctx = c.getContext('2d');
                                  if (ctx) {
                                    ctx.drawImage(bmp, 0, 0);
                                    bmp.close?.();
                                    const png = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
                                    if (png) blob = png;
                                  }
                                } catch {
                                  // keep rawBlob
                                }
                              }
                              if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
                                await navigator.clipboard.write([
                                  new ClipboardItem({ 'image/png': blob }),
                                ]);
                                pushToast(bi('已复制图片', 'Image copied', lang), 'success');
                              } else {
                                pushToast(
                                  bi(
                                    '当前环境不支持复制图片，请使用 HTTPS 或 localhost 访问',
                                    'Image copy requires HTTPS or localhost',
                                    lang,
                                  ),
                                  'warning',
                                );
                              }
                            } catch {
                              pushToast(bi('复制图片失败', 'Copy image failed', lang), 'warning');
                            }
                          })();
                        },
                      },
                    ]
                  : []),
                {
                  id: 'save',
                  label:
                    mediaMenu.kind === 'video'
                      ? bi('保存视频', 'Save video', lang)
                      : bi('保存图片', 'Save image', lang),
                  icon: <Download className="w-3.5 h-3.5" />,
                  onSelect: () => {
                    void handleDownloadFile({
                      name: mediaMenu.name,
                      path: mediaMenu.path,
                      url: mediaMenu.url || mediaMenu.src,
                    });
                  },
                },
                { id: 'sep-msg', separator: true },
                ...(entry.id
                  ? [
                      {
                        id: 'reply',
                        label: bi('引用此消息', 'Quote message', lang),
                        icon: <Reply className="w-3.5 h-3.5" />,
                        onSelect: () =>
                          setQuote(agentId, {
                            entryId: entry.id!,
                            excerpt: textContent.slice(0, 140) || mediaMenu.name,
                            authorName: senderLabel,
                          }),
                      },
                      {
                        id: 'select',
                        label: bi('多选 / 转发', 'Select / Forward', lang),
                        icon: <SquareCheck className="w-3.5 h-3.5" />,
                        onSelect: () => enterMultiSelect(entry.id!),
                      },
                    ]
                  : []),
              ]
            : []) as MediaContextMenuItem[]
        }
      />
      )}
  </>
);
