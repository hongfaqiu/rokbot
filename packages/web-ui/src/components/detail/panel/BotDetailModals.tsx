import React from 'react';
import { Loader2, RotateCcw, Upload } from 'lucide-react';
import { BOT_AVATAR_STYLES, type BotAvatarStyleId } from '@rokbot/design-tokens';
import type { AgentSummary } from '@rokbot/protocol';
import { PICKER_AVATAR_SHAPES, resolveAvatarShape } from '@/lib/avatar-shapes';
import { bi } from '@/lib/i18n';
import { api } from '@/transport';
import { RokBotLivingAvatar } from '@/components/common/LivingAvatar';
import { Modal } from '@/components/common/Modal';
import { MarkdownDocumentEditor } from '@/components/common/MarkdownDocumentEditor';
import { RokBotSelect } from '@/components/common/RokBotSelect';
import { SegmentedTabs } from '@/components/common/SegmentedTabs';
import { AvatarPhotoCropperModal } from '../AvatarPhotoCropperModal';
import type { Lang } from '@/lib/i18n';
import type { ToastItem } from '@/stores/ui-store';
import { BOT_VOICE_SPEED_OPTIONS, CANONICAL_AVATAR_SWATCHES, resolveCanonicalStyle, AI_AVATAR_PRESETS, type BotVoiceOption } from './helpers';

export interface BotDetailModalsProps {
  agent: AgentSummary;
  avatarBusy: boolean;
  avatarGenerating: boolean;
  avatarModalOpen: boolean;
  avatarPrompt: string;
  avatarUploading: boolean;
  cropFile: File | null;
  cropInitialSrc: string | null;
  cropperOpen: boolean;
  currentAvatarColor: string;
  currentAvatarShape: string;
  currentAvatarStyle: BotAvatarStyleId;
  currentAvatarVersion: string | number | null | undefined;
  editDesc: string;
  editName: string;
  editNameInputRef: React.RefObject<HTMLInputElement | null>;
  editOpen: boolean;
  editTitle: string;
  editVoiceId: string;
  editVoiceSpeed: number;
  generatedPreview: string | null;
  handleApplyGeneratedAvatar: () => Promise<void>;
  handleClearCustomAvatar: () => Promise<void>;
  handleColorChange: (colorHex: string) => Promise<void>;
  handleGenerateAvatar: () => Promise<void>;
  handleOpenPhotoCropper: (file: File) => void;
  handleSaveCroppedAvatar: (pngBase64: string) => Promise<void>;
  handleSaveProfile: (e: React.FormEvent) => Promise<void>;
  handleShapeChange: (shapeId: string) => Promise<void>;
  handleStyleChange: (styleId: BotAvatarStyleId) => Promise<void>;
  hasCustomAvatarImage: boolean;
  instructionsDraft: string;
  instructionsOpen: boolean;
  instructionsSaving: boolean;
  lang: Lang;
  members: Array<{ [x: string]: unknown; id: string; name: string; title: string; description: string; role: string; createdAtMs: number; updatedAtMs: number; isActive: boolean; isRunning: boolean; isComposingMessage: boolean; lastEntry: { kind: "text"; text: string; } | { kind: "attachment"; count: number; kinds: Array<{ kind: string; count: number; }>; } | null; lastMessageId: string | null; lastMessagePreview: string | null; lastMessagePreviewSource: string | null; lastMessageAuthorId: string | null; newestEntryId: string | null; hasUnread: boolean; unreadCount: number; lastViewedAt: number; lastActivityAt: number; awaitingUserResponse: unknown; notificationsEnabled: boolean; notifyOnUpdatesEnabled: boolean; isHiddenFromSidebar: boolean; origin: string; isGroup: boolean; memberIds: Array<string>; avatarDataUrl?: string | null | undefined; avatarUrl?: string | null | undefined; avatarVersion?: string | number | null | undefined; avatarShape?: string | undefined; avatarColor?: string | undefined; avatarStyle?: string | undefined; createdAt?: number | undefined; updatedAt?: number | undefined; lastMessageAt?: number | null | undefined; pushMessageContent?: { v: 1; predecessorMessageId: string; message: { kind: "send-message"; id: string; message: Record<string, unknown>; author?: { id: string; name: string; kind?: string | undefined; } | undefined; replyTo?: string | undefined; batchId?: string | undefined; timestampMs?: number | undefined; }; } | null | undefined; unreadThreadCount?: number | undefined; snapshotEpoch?: number | undefined; snapshotSeq?: number | undefined; pendingAction?: { kind: "approval" | "question"; since: number; entryId: string | null; } | null | undefined; activeProgress?: unknown; isMain?: boolean | undefined; executionMode?: "inherit" | "adaptive" | "single" | undefined; ownerUserId?: string | undefined; ownerUsername?: string | undefined; ownerDisplayName?: string | undefined; }>;
  pushToast: (message: string, tone?: ToastItem["tone"], opts?: { durationMs?: number; action?: { label: string; onClick: () => void; }; }) => void;
  setAvatarModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setAvatarPrompt: React.Dispatch<React.SetStateAction<string>>;
  setCropFile: React.Dispatch<React.SetStateAction<File | null>>;
  setCropInitialSrc: React.Dispatch<React.SetStateAction<string | null>>;
  setCropperOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setEditDesc: React.Dispatch<React.SetStateAction<string>>;
  setEditName: React.Dispatch<React.SetStateAction<string>>;
  setEditOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setEditTitle: React.Dispatch<React.SetStateAction<string>>;
  setEditVoiceId: React.Dispatch<React.SetStateAction<string>>;
  setEditVoiceSpeed: React.Dispatch<React.SetStateAction<number>>;
  setInstructionsDraft: React.Dispatch<React.SetStateAction<string>>;
  setInstructionsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setInstructionsSaving: React.Dispatch<React.SetStateAction<boolean>>;
  setStudioTab: React.Dispatch<React.SetStateAction<"custom" | "photo" | "ai">>;
  studioTab: "custom" | "photo" | "ai";
  upsertAgent: (agent: AgentSummary) => void;
  voiceOptions: Array<BotVoiceOption>;
}

export const BotDetailModals: React.FC<BotDetailModalsProps> = ({
  agent,
  avatarBusy,
  avatarGenerating,
  avatarModalOpen,
  avatarPrompt,
  avatarUploading,
  cropFile,
  cropInitialSrc,
  cropperOpen,
  currentAvatarColor,
  currentAvatarShape,
  currentAvatarStyle,
  currentAvatarVersion,
  editDesc,
  editName,
  editNameInputRef,
  editOpen,
  editTitle,
  editVoiceId,
  editVoiceSpeed,
  generatedPreview,
  handleApplyGeneratedAvatar,
  handleClearCustomAvatar,
  handleColorChange,
  handleGenerateAvatar,
  handleOpenPhotoCropper,
  handleSaveCroppedAvatar,
  handleSaveProfile,
  handleShapeChange,
  handleStyleChange,
  hasCustomAvatarImage,
  instructionsDraft,
  instructionsOpen,
  instructionsSaving,
  lang,
  members,
  pushToast,
  setAvatarModalOpen,
  setAvatarPrompt,
  setCropFile,
  setCropInitialSrc,
  setCropperOpen,
  setEditDesc,
  setEditName,
  setEditOpen,
  setEditTitle,
  setEditVoiceId,
  setEditVoiceSpeed,
  setInstructionsDraft,
  setInstructionsOpen,
  setInstructionsSaving,
  setStudioTab,
  studioTab,
  upsertAgent,
  voiceOptions,
}) => (
  <>
      {/* Edit Instructions Markdown Modal */}
      <Modal
        open={instructionsOpen}
        onClose={() => !instructionsSaving && setInstructionsOpen(false)}
        title={bi('编辑指令 (Markdown)', 'Edit Instructions (Markdown)', lang)}
        maxWidthClass="max-w-2xl"
      >
        <div className="p-4">
          <MarkdownDocumentEditor
            value={instructionsDraft}
            onChange={setInstructionsDraft}
            savedValue={agent.description ?? ''}
            saving={instructionsSaving}
            rows={12}
            maxLength={8000}
            defaultMode="edit"
            autoFocus
            minHeightClass="min-h-[260px]"
            saveLabel={bi('保存指令', 'Save Instructions', lang)}
            placeholder={bi('使用 Markdown 编写 Bot 的人设、工作规范与约束…', 'Write Bot instructions in Markdown…', lang)}
            onSave={() => {
              setInstructionsSaving(true);
              void api
                .updateAgent(agent.id, { description: instructionsDraft.trim() })
                .then((res) => {
                  const rawAgent = (res as { agent?: typeof agent } | null)?.agent;
                  const nextAgent = rawAgent && typeof rawAgent === 'object' && 'id' in rawAgent
                    ? rawAgent
                    : { ...agent, description: instructionsDraft.trim() };
                  upsertAgent(nextAgent);
                  pushToast(bi('指令已保存', 'Instructions saved', lang), 'success');
                  setInstructionsOpen(false);
                })
                .catch((err) => {
                  pushToast(err instanceof Error ? err.message : bi('保存指令失败', 'Failed to save instructions', lang), 'danger');
                })
                .finally(() => setInstructionsSaving(false));
            }}
          />
        </div>
      </Modal>

      {/* Edit name / title / persona modal (custom RokBotSelect, zero native dropdowns) */}
      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title={bi('编辑资料', 'Edit profile', lang)}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSaveProfile} className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-medium text-[var(--rok-text-secondary)] mb-1.5">
                {bi('名称', 'Name', lang)}
              </label>
              <input
                ref={editNameInputRef}
                type="text"
                autoFocus
                required
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) e.stopPropagation();
                }}
                className="w-full h-10 px-3 rounded-[12px] border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-surface-2)]/75 focus:bg-[var(--rok-bg-card)] focus:border-[var(--rok-text-primary)]/40 text-[13.5px] outline-none transition"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[var(--rok-text-secondary)] mb-1.5">
                {bi('头衔', 'Subtitle', lang)}
              </label>
              <input
                type="text"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                placeholder={bi('可选，显示在名称下方', 'Optional subtitle', lang)}
                className="w-full h-10 px-3 rounded-[12px] border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-surface-2)]/75 focus:bg-[var(--rok-bg-card)] focus:border-[var(--rok-text-primary)]/40 text-[13.5px] outline-none transition"
              />
            </div>
          </div>
          <div>
            <label className="block text-[12px] font-medium text-[var(--rok-text-secondary)] mb-1.5">
              {bi('指令 / 人设 (Markdown)', 'Persona / Instructions (Markdown)', lang)}
            </label>
            <MarkdownDocumentEditor
              value={editDesc}
              onChange={setEditDesc}
              rows={5}
              maxLength={8000}
              showSaveButton={false}
              placeholder={bi('使用 Markdown 编写 Bot 的人设、目标与规则…', 'Write Bot persona & instructions in Markdown…', lang)}
              minHeightClass="min-h-[120px]"
            />
          </div>
          {!agent.isGroup && (
            <div className="p-3.5 rounded-[14px] bg-[var(--rok-bg-paper)] border border-[var(--rok-border-subtle)] grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="edit-profile-voice-select"
                  className="block text-[12px] font-medium text-[var(--rok-text-secondary)] mb-1.5"
                >
                  {bi('语音音色', 'Voice', lang)}
                </label>
                <RokBotSelect
                  id="edit-profile-voice-select"
                  testId="edit-profile-voice-select"
                  value={editVoiceId}
                  onChange={setEditVoiceId}
                  searchable
                  searchPlaceholder={bi('搜索音色…', 'Search voices…', lang)}
                  options={[
                    { value: '', label: bi('跟随全局默认', 'System default', lang) },
                    ...(editVoiceId && !voiceOptions.some((v) => v.id === editVoiceId)
                      ? [{ value: editVoiceId, label: editVoiceId }]
                      : []),
                    ...voiceOptions.map((v) => ({ value: v.id, label: v.name })),
                  ]}
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="edit-profile-speed-select"
                    className="block text-[12px] font-medium text-[var(--rok-text-secondary)]"
                  >
                    {bi('语速', 'Voice Speed', lang)}
                  </label>
                  <span
                    data-testid="edit-profile-speed-value"
                    className="text-[11.5px] font-mono text-[var(--rok-text-muted)] tabular-nums"
                  >
                    {editVoiceSpeed.toFixed(2).replace(/\.00$/, '.0')}x
                  </span>
                </div>
                <RokBotSelect
                  id="edit-profile-speed-select"
                  testId="edit-profile-speed-select"
                  value={String(editVoiceSpeed)}
                  onChange={(v) => setEditVoiceSpeed(Number(v))}
                  searchable={false}
                  options={[
                    ...(!BOT_VOICE_SPEED_OPTIONS.includes(editVoiceSpeed as 1.0)
                      ? [{ value: String(editVoiceSpeed), label: `${editVoiceSpeed}x` }]
                      : []),
                    ...BOT_VOICE_SPEED_OPTIONS.map((sp) => ({ value: String(sp), label: `${sp}x` })),
                  ]}
                />
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setEditOpen(false)}
              className="h-9 px-4 rounded-full bg-[var(--rok-bg-surface-2)] hover:opacity-85 text-[13px] font-medium cursor-pointer transition"
            >
              {bi('取消', 'Cancel', lang)}
            </button>
            <button
              type="submit"
              className="h-9 px-5 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] hover:opacity-90 text-[13px] font-semibold cursor-pointer transition"
            >
              {bi('保存', 'Save', lang)}
            </button>
          </div>
        </form>
      </Modal>

      {/* Full Avatar Studio Modal: Unified 14 Shapes + 12 Swatches + 5 Styles + Upload + AI Generate + Clear */}
      <Modal
        open={avatarModalOpen}
        onClose={() => setAvatarModalOpen(false)}
        title={
          agent.isGroup
            ? bi('群组头像', 'Group Avatar', lang)
            : bi('设置头像', 'Avatar Studio', lang)
        }
        testId="avatar-studio-modal"
      >
        <div className="p-4 space-y-4 max-h-[76vh] overflow-y-auto">
          {/* Live Hero Preview */}
          <div className="flex items-center gap-4 p-3.5 rounded-[18px] bg-[var(--rok-bg-surface-2)]/70 border border-[var(--rok-border-subtle)]">
            <div className="relative shrink-0">
              <RokBotLivingAvatar
                id={agent.id}
                name={agent.name}
                avatarStyle={currentAvatarStyle}
                avatarShape={currentAvatarShape}
                avatarColor={currentAvatarColor}
                avatarUrl={agent.avatarUrl}
                avatarDataUrl={agent.avatarDataUrl}
                avatarVersion={currentAvatarVersion}
                isGroup={agent.isGroup}
                memberAgents={members}
                size={68}
                thinking={avatarBusy}
              />
              {avatarBusy && (
                <span className="absolute inset-0 rounded-full bg-black/40 flex items-center justify-center">
                  <Loader2 className="w-5 h-5 text-white animate-spin" />
                </span>
              )}
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-[14.5px] font-semibold truncate">{agent.name}</div>
              <div className="text-[12px] text-[var(--rok-text-muted)] mt-0.5">
                {hasCustomAvatarImage
                  ? bi('当前使用自定义图片头像', 'Using custom photo avatar', lang)
                  : agent.isGroup
                    ? bi('当前使用群成员拼图头像', 'Using group member mosaic avatar', lang)
                    : bi('当前使用灵动有机轮廓头像', 'Using organic living Bot avatar', lang)}
              </div>
            </div>
            <button
              type="button"
              data-testid="avatar-studio-clear-btn"
              disabled={avatarUploading}
              onClick={() => void handleClearCustomAvatar()}
              title={bi('清除自定义头像并恢复默认', 'Clear custom avatar & restore default', lang)}
              className="h-8 px-3 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)] text-[12px] font-medium flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{bi('重置', 'Reset', lang)}</span>
            </button>
          </div>

          {/* 3-Tab Switcher (Custom / Photo / AI) */}
          {!agent.isGroup && (
            <SegmentedTabs
              testId="avatar-studio-tabs"
              fullWidth
              size="sm"
              value={studioTab}
              onChange={setStudioTab}
              ariaLabel={bi('头像工作室标签', 'Avatar Studio Tabs', lang)}
              items={[
                { id: 'custom', label: bi('灵动定制', 'Custom', lang), testId: 'avatar-studio-tab-custom' },
                { id: 'photo', label: bi('照片裁切', 'Photo', lang), testId: 'avatar-studio-tab-photo' },
                { id: 'ai', label: bi('AI 生成', 'AI Generate', lang), testId: 'avatar-studio-tab-ai' },
              ]}
            />
          )}

          {/* Tab 1: Unified 20 Organic Shapes, 12 Canonical Color Swatches & 5 Styles (Bot only) */}
          {!agent.isGroup && studioTab === 'custom' && (
            <div data-testid="avatar-studio-custom" className="space-y-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[var(--rok-text-secondary)] uppercase">
                  {bi('形状', 'Shape', lang)}
                </span>
                <span className="text-[11px] text-[var(--rok-text-muted)]">
                  {bi('流体光球 · 默认', 'Fluid Orb · Default', lang)}
                </span>
              </div>

              {/* 20 Icon-only Organic Shapes (4x5 grid, mobile-aligned borderless + carved halo ring) */}
              <div data-testid="avatar-studio-shapes-grid" className="grid grid-cols-5 gap-2 justify-items-center py-0.5">
                {PICKER_AVATAR_SHAPES.map((sh) => {
                  const normCur = resolveAvatarShape(currentAvatarShape)?.id ?? 'blob';
                  const selected = normCur === sh.id || (normCur === 'tile' && sh.id === 'square');
                  return (
                    <button
                      key={sh.id}
                      type="button"
                      data-testid={`avatar-studio-shape-${sh.id}`}
                      aria-pressed={selected}
                      aria-label={bi(sh.zh, sh.en, lang)}
                      onClick={() => void handleShapeChange(sh.id)}
                      style={selected ? ({ '--tw-ring-color': currentAvatarColor } as React.CSSProperties) : undefined}
                      className={`w-14 h-14 rounded-full flex items-center justify-center cursor-pointer transition-transform duration-150 hover:scale-105 active:scale-95 ${
                        selected
                          ? 'ring-2 ring-offset-2 ring-offset-[var(--rok-bg-card)]'
                          : ''
                      }`}
                    >
                      <RokBotLivingAvatar
                        id={`studio-shape-${sh.id}`}
                        name={agent.name}
                        avatarStyle={currentAvatarStyle}
                        avatarShape={sh.id}
                        avatarColor={currentAvatarColor}
                        size={40}
                      />
                    </button>
                  );
                })}
              </div>

              {/* 12 Canonical Color Swatches (6x2 grid matching ref-desktop-1.11/05b) */}
              <div
                data-testid="avatar-studio-swatches-grid"
                className="grid grid-cols-6 gap-2.5 justify-items-center pt-1"
              >
                {CANONICAL_AVATAR_SWATCHES.map((c) => {
                  const selected = currentAvatarColor.toLowerCase() === c.toLowerCase();
                  return (
                    <button
                      key={c}
                      type="button"
                      data-testid={`avatar-studio-color-${c.slice(1)}`}
                      aria-pressed={selected}
                      aria-label={c}
                      onClick={() => void handleColorChange(c)}
                      className={`w-7 h-7 rounded-full cursor-pointer transition-transform hover:scale-110 ${
                        selected
                          ? 'ring-2 ring-offset-2 ring-[var(--rok-accent)] ring-offset-[var(--rok-bg-card)]'
                          : ''
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  );
                })}
              </div>

              {/* 5 Living Styles (orb #1 official default) */}
              <div className="flex flex-wrap gap-1.5 pt-1">
                {BOT_AVATAR_STYLES.map((st) => {
                  const selected = currentAvatarStyle === st.id;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      data-testid={`avatar-studio-style-${st.id}`}
                      aria-pressed={selected}
                      onClick={() => void handleStyleChange(st.id)}
                      className={`h-7 px-2.5 rounded-full text-[12px] font-medium border cursor-pointer transition ${
                        selected
                          ? 'bg-[var(--rok-accent)] text-[var(--rok-accent-text)] border-transparent'
                          : 'bg-[var(--rok-bg-surface-2)] border-[var(--rok-border)] hover:border-[var(--rok-text-muted)]'
                      }`}
                    >
                      {bi(st.nameZh, st.nameEn, lang)}
                      {st.id === 'orb' ? bi(' · 默认', ' · Default', lang) : ''}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Tab 2: Upload Local Image -> Interactive Circular Photo Cropper Modal */}
          {(agent.isGroup || studioTab === 'photo') && (
            <div data-testid="avatar-studio-photo" className="space-y-3 pt-1">
              <div className="text-xs font-bold text-[var(--rok-text-secondary)] uppercase">
                {bi('上传本地图片并裁切', 'Upload & Crop Photo', lang)}
              </div>
              <p className="text-xs text-[var(--rok-text-muted)] m-0">
                {bi(
                  '选择图片后可拖动、滚轮/双指缩放与双击 1x/2x 精准裁切为圆形头像（256×256 PNG）。',
                  'Choose an image to open the interactive circular cropper (zoom, pan, double-click 1x/2x, 256×256 PNG).',
                  lang,
                )}
              </p>
              <label className="w-full h-11 px-4 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] hover:opacity-90 flex items-center justify-center gap-2 text-sm font-semibold cursor-pointer transition">
                <Upload className="w-4 h-4" />
                <span>
                  {avatarUploading
                    ? bi('处理中…', 'Uploading…', lang)
                    : bi('选择图片打开裁切器', 'Choose Image & Crop', lang)}
                </span>
                <input
                  data-testid="avatar-studio-upload-input"
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) handleOpenPhotoCropper(f);
                  }}
                />
              </label>
              {hasCustomAvatarImage && (
                <button
                  type="button"
                  data-testid="avatar-studio-recrop-btn"
                  onClick={() => {
                    setCropFile(null);
                    setCropInitialSrc(agent.avatarDataUrl || agent.avatarUrl || null);
                    setCropperOpen(true);
                  }}
                  className="w-full h-9 px-4 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)] text-xs font-semibold cursor-pointer transition"
                >
                  {bi('重新裁切当前照片', 'Re-crop Current Photo', lang)}
                </button>
              )}
            </div>
          )}

          {/* Tab 3: AI Auto-Generate Avatar with 4 Presets (Bot only) */}
          {!agent.isGroup && studioTab === 'ai' && (
            <div
              data-testid="avatar-studio-ai"
              className="space-y-2.5 pt-1"
            >
              <div className="text-xs font-bold text-[var(--rok-text-secondary)] uppercase">
                {bi('AI 自动生成头像', 'AI Avatar Generator', lang)}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {AI_AVATAR_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`avatar-preset-${preset.id}`}
                    onClick={() => setAvatarPrompt(bi(preset.promptZh, preset.promptEn, lang))}
                    className="h-7 px-2.5 rounded-full border border-[var(--rok-border)] bg-[var(--rok-bg-surface-2)]/70 hover:bg-[var(--rok-bg-surface-2)] text-[12px] font-medium cursor-pointer transition"
                  >
                    {bi(preset.zh, preset.en, lang)}
                  </button>
                ))}
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  data-testid="avatar-studio-prompt-input"
                  value={avatarPrompt}
                  onChange={(e) => setAvatarPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    if (e.key === 'Enter' && avatarPrompt.trim() && !avatarGenerating) {
                      e.preventDefault();
                      void handleGenerateAvatar();
                    }
                  }}
                  placeholder={bi('描述头像风格，例如：赛博工程师', 'Describe avatar style…', lang)}
                  className="flex-1 h-10 px-3 rounded-[12px] bg-[var(--rok-bg-surface-2)] text-sm outline-none focus:ring-2 focus:ring-[var(--rok-accent)]"
                />
                <button
                  type="button"
                  data-testid="avatar-studio-generate-btn"
                  disabled={avatarGenerating || !avatarPrompt.trim()}
                  onClick={() => void handleGenerateAvatar()}
                  className="h-10 px-4 rounded-[12px] bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-sm font-semibold cursor-pointer disabled:opacity-50 shrink-0"
                >
                  {avatarGenerating ? '…' : bi('生成', 'Generate', lang)}
                </button>
              </div>

              {generatedPreview && (
                <div className="flex flex-col items-center gap-3 pt-2">
                  <img
                    data-testid="avatar-studio-preview-img"
                    src={generatedPreview}
                    alt="Generated avatar"
                    className="w-32 h-32 rounded-[24px] object-cover border border-[var(--rok-border)] shadow-sm"
                  />
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      data-testid="avatar-studio-ai-crop-btn"
                      onClick={() => {
                        setCropFile(null);
                        setCropInitialSrc(generatedPreview);
                        setCropperOpen(true);
                      }}
                      className="h-9 px-4 rounded-full bg-[var(--rok-bg-surface-2)] text-xs font-semibold cursor-pointer"
                    >
                      {bi('裁切', 'Crop', lang)}
                    </button>
                    <button
                      type="button"
                      data-testid="avatar-studio-apply-btn"
                      disabled={avatarUploading}
                      onClick={() => void handleApplyGeneratedAvatar()}
                      className="h-9 px-5 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {avatarUploading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>{avatarUploading ? bi('应用中…', 'Applying…', lang) : bi('设为头像', 'Use this avatar', lang)}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </Modal>

      <AvatarPhotoCropperModal
        open={cropperOpen}
        file={cropFile}
        initialSrc={cropInitialSrc}
        lang={lang}
        saving={avatarUploading}
        onClose={() => {
          setCropperOpen(false);
          setCropFile(null);
          setCropInitialSrc(null);
        }}
        onSave={handleSaveCroppedAvatar}
      />
  </>
);
