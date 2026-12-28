import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Download,
  Pencil,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  AdvisorConfigSchema,
  DEFAULT_ADVISOR_BUTTONS,
  DEFAULT_ADVISOR_STRATEGIES,
  advisorDefaults,
  type AdvisorButton,
  type AdvisorConfig,
  type AdvisorResultViewKind,
  type AdvisorStrategy,
  type ModelRoutingConfig,
  type SuggestionsSettings,
} from '@rokbot/protocol';
import { bi, type Lang } from '@/lib/i18n';
import { RokBotSwitch } from '@/components/common/RokBotSwitch';
import {
  ADVISOR_ICON_PRESETS,
  AdvisorIcon,
  resolveCanonicalIconName,
} from '@/components/chat/AdvisorIcon';
import { api } from '@/transport';

export interface AdvisorSettingsSectionProps {
  settings: SuggestionsSettings | null;
  lang: Lang;
  onSettingsUpdated: (updated: SuggestionsSettings) => void;
  onToast: (message: string, tone?: 'info' | 'success' | 'warning' | 'danger') => void;
}

const TEMPLATE_LABELS: Record<AdvisorResultViewKind, { zh: string; en: string }> = {
  rewrite: { zh: '改写打磨 (rewrite)', en: 'Rewrite' },
  options: { zh: '选项诊断 (options)', en: 'Options' },
  explain: { zh: '结论解释 (explain)', en: 'Explain' },
};

const PLACEMENT_OPTIONS: Array<{ value: 'bar' | 'menu' | 'hidden'; zh: string; en: string }> = [
  { value: 'bar', zh: '工具栏', en: 'Bar' },
  { value: 'menu', zh: '下拉菜单', en: 'Menu' },
  { value: 'hidden', zh: '隐藏', en: 'Hidden' },
];

const DEFAULT_BUTTON_BY_ID = new Map(DEFAULT_ADVISOR_BUTTONS.map((b) => [b.id, b]));
const DEFAULT_STRATEGY_BY_ID = new Map(DEFAULT_ADVISOR_STRATEGIES.map((s) => [s.id, s]));

function normalizeAdvisorFromSettings(settings: SuggestionsSettings | null): AdvisorConfig {
  if (!settings) return advisorDefaults({});
  try {
    return advisorDefaults({
      advisorEnhancedEnabled: settings.advisorEnhancedEnabled === true,
      advisorStrategyStyle: settings.advisorStrategyStyle === 'engineering' ? 'engineering' : 'poteto',
      shortcutClickMode: settings.shortcutClickMode === 'send' ? 'send' : 'insert',
      advisorConfig: settings.advisorConfig as never,
    });
  } catch {
    return advisorDefaults({ advisorEnhancedEnabled: settings.advisorEnhancedEnabled === true });
  }
}

export const AdvisorSettingsSection: React.FC<AdvisorSettingsSectionProps> = ({
  settings,
  lang,
  onSettingsUpdated,
  onToast,
}) => {
  const normalized = useMemo(() => normalizeAdvisorFromSettings(settings), [settings]);
  const advisorEnabled = normalized.advisorEnhancedEnabled;
  const buttons = normalized.advisorConfig.buttons;
  const strategies = normalized.advisorConfig.strategies;
  const shortcutClickMode = normalized.shortcutClickMode;

  const [saving, setSaving] = useState(false);
  const [modelConfig, setModelConfig] = useState<ModelRoutingConfig | null>(null);
  const [canConfigureModel, setCanConfigureModel] = useState(true);
  const [savingModel, setSavingModel] = useState(false);

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editIcon, setEditIcon] = useState('');
  const [editGroup, setEditGroup] = useState('');
  const [editText, setEditText] = useState('');
  const [editPrompt, setEditPrompt] = useState('');
  const [editTemplate, setEditTemplate] = useState<AdvisorResultViewKind>('rewrite');

  // Add new advisor / shortcut forms
  const [addMode, setAddMode] = useState<'none' | 'advisor' | 'shortcut'>('none');
  const [newLabel, setNewLabel] = useState('');
  const [newIcon, setNewIcon] = useState('');
  const [newGroup, setNewGroup] = useState('常用');
  const [newPromptOrText, setNewPromptOrText] = useState('');
  const [newTemplate, setNewTemplate] = useState<AdvisorResultViewKind>('rewrite');
  const [newPlacement, setNewPlacement] = useState<'bar' | 'menu'>('menu');

  // JSON import error banner
  const [importError, setImportError] = useState<string | null>(null);

  useEffect(() => {
    if (!advisorEnabled) return;
    let cancelled = false;
    void api
      .getModelConfig()
      .then((res) => {
        if (cancelled) return;
        setModelConfig(res.config ?? null);
        setCanConfigureModel(res.canConfigureModel !== false);
      })
      .catch(() => {
        if (!cancelled) setCanConfigureModel(false);
      });
    return () => {
      cancelled = true;
    };
  }, [advisorEnabled]);

  const strategyById = useMemo(
    () => new Map(strategies.map((s) => [s.id, s])),
    [strategies],
  );

  const advisorButtons = useMemo(
    () =>
      buttons
        .filter((b) => b.kind === 'advisor')
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    [buttons],
  );

  const shortcutButtons = useMemo(
    () =>
      buttons
        .filter((b) => b.kind === 'shortcut')
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    [buttons],
  );

  const missingBuiltinButtons = useMemo(() => {
    const present = new Set(buttons.map((b) => b.id));
    return DEFAULT_ADVISOR_BUTTONS.filter((b) => !present.has(b.id));
  }, [buttons]);

  const persistAdvisorPatch = useCallback(
    async (patch: {
      advisorEnhancedEnabled?: boolean;
      shortcutClickMode?: 'insert' | 'send';
      advisorStrategyStyle?: 'poteto' | 'engineering';
      advisorConfig?: Partial<AdvisorConfig['advisorConfig']>;
    }) => {
      setSaving(true);
      try {
        const updated = await api.updateSuggestionsSettings(patch as never);
        onSettingsUpdated(updated);
        return updated;
      } catch (err) {
        onToast(err instanceof Error ? err.message : bi('保存失败', 'Save failed', lang), 'danger');
        return null;
      } finally {
        setSaving(false);
      }
    },
    [lang, onSettingsUpdated, onToast],
  );

  const handleToggleEnabled = (checked: boolean) => {
    setImportError(null);
    void persistAdvisorPatch({ advisorEnhancedEnabled: checked });
  };

  const handleShortcutClickMode = (mode: 'insert' | 'send') => {
    void persistAdvisorPatch({ shortcutClickMode: mode });
  };

  const handleModelChange = async (profileId: string) => {
    if (!modelConfig) return;
    setSavingModel(true);
    try {
      const nextSc = { ...(modelConfig.scenarioRoutes ?? {}) };
      if (!profileId) {
        delete nextSc.suggestionsEnhanced;
      } else {
        nextSc.suggestionsEnhanced = { profileId, effort: 'default' };
      }
      const res = await api.updateModelConfig({ ...modelConfig, scenarioRoutes: nextSc });
      setModelConfig(res.config);
      onToast(bi('参谋模型已更新', 'Advisor model updated', lang), 'success');
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : bi('更新参谋模型失败', 'Failed to update advisor model', lang),
        'danger',
      );
    } finally {
      setSavingModel(false);
    }
  };

  const handlePlacementChange = (btnId: string, placement: 'bar' | 'menu' | 'hidden') => {
    const nextButtons = buttons.map((b) => (b.id === btnId ? { ...b, placement } : b));
    void persistAdvisorPatch({
      advisorConfig: { ...normalized.advisorConfig, buttons: nextButtons },
    });
  };

  const handleReorder = (kind: 'advisor' | 'shortcut', btnId: string, direction: 'up' | 'down') => {
    const groupList = kind === 'advisor' ? [...advisorButtons] : [...shortcutButtons];
    const idx = groupList.findIndex((b) => b.id === btnId);
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (idx < 0 || targetIdx < 0 || targetIdx >= groupList.length) return;
    const [moved] = groupList.splice(idx, 1);
    groupList.splice(targetIdx, 0, moved!);
    const newOrderById = new Map(groupList.map((b, i) => [b.id, i]));
    const nextButtons = buttons.map((b) =>
      newOrderById.has(b.id) ? { ...b, order: newOrderById.get(b.id)! } : b,
    );
    void persistAdvisorPatch({
      advisorConfig: { ...normalized.advisorConfig, buttons: nextButtons },
    });
  };

  const startEditing = (btn: AdvisorButton) => {
    setAddMode('none');
    setEditingId(btn.id);
    setEditLabel(btn.label);
    setEditIcon(resolveCanonicalIconName(btn.icon, btn.id) ?? btn.icon ?? '');
    setEditGroup(btn.group ?? '');
    if (btn.kind === 'advisor') {
      const strat = (btn.refId ? strategyById.get(btn.refId) : undefined) ?? strategyById.get(btn.id);
      setEditPrompt(strat?.prompt ?? btn.prompt ?? '');
      setEditTemplate(strat?.resultView ?? 'rewrite');
      setEditText('');
    } else {
      setEditText(btn.text ?? btn.prompt ?? '');
      setEditPrompt('');
    }
  };

  const handleSaveEdit = (btn: AdvisorButton) => {
    const trimmedLabel = editLabel.trim();
    if (!trimmedLabel) {
      onToast(bi('按钮名称不能为空', 'Button label is required', lang), 'warning');
      return;
    }
    if (btn.kind === 'advisor') {
      const trimmedPrompt = editPrompt.trim();
      if (!trimmedPrompt) {
        onToast(bi('参谋提示词不能为空', 'Advisor prompt is required', lang), 'warning');
        return;
      }
      const stratId = btn.refId || btn.id;
      const existingStrat = strategyById.get(stratId);
      const nextStrategies: AdvisorStrategy[] = existingStrat
        ? strategies.map((s) =>
            s.id === stratId
              ? {
                  ...s,
                  name: trimmedLabel,
                  prompt: trimmedPrompt,
                  resultView: editTemplate,
                }
              : s,
          )
        : [
            ...strategies,
            {
              id: stratId,
              name: trimmedLabel,
              prompt: trimmedPrompt,
              inputPolicy: editTemplate === 'rewrite' ? 'draft-required' : 'context-optional-draft',
              resultView: editTemplate,
              version: 1,
              builtin: false,
            },
          ];
      const nextButtons = buttons.map((b) =>
        b.id === btn.id
          ? {
              ...b,
              label: trimmedLabel,
              icon: editIcon.trim() || undefined,
              refId: stratId,
            }
          : b,
      );
      void persistAdvisorPatch({
        advisorConfig: {
          ...normalized.advisorConfig,
          strategies: nextStrategies,
          buttons: nextButtons,
        },
      }).then((ok) => {
        if (ok) setEditingId(null);
      });
    } else {
      const trimmedText = editText.trim();
      if (!trimmedText) {
        onToast(bi('快捷指令文本不能为空', 'Shortcut text is required', lang), 'warning');
        return;
      }
      const nextButtons = buttons.map((b) =>
        b.id === btn.id
          ? {
              ...b,
              label: trimmedLabel,
              icon: editIcon.trim() || undefined,
              group: editGroup.trim() || '常用',
              text: trimmedText,
            }
          : b,
      );
      void persistAdvisorPatch({
        advisorConfig: { ...normalized.advisorConfig, buttons: nextButtons },
      }).then((ok) => {
        if (ok) setEditingId(null);
      });
    }
  };

  const handleRestoreBuiltin = (btn: AdvisorButton) => {
    const defBtn = DEFAULT_BUTTON_BY_ID.get(btn.id);
    if (!defBtn) return;
    const nextButtons = buttons.map((b) => (b.id === btn.id ? { ...defBtn } : b));
    let nextStrategies = strategies;
    if (defBtn.kind === 'advisor' && defBtn.refId) {
      const defStrat = DEFAULT_STRATEGY_BY_ID.get(defBtn.refId);
      if (defStrat) {
        const hasStrat = strategies.some((s) => s.id === defStrat.id);
        nextStrategies = hasStrat
          ? strategies.map((s) => (s.id === defStrat.id ? { ...defStrat } : s))
          : [...strategies, { ...defStrat }];
      }
    }
    if (editingId === btn.id) setEditingId(null);
    void persistAdvisorPatch({
      advisorConfig: {
        ...normalized.advisorConfig,
        strategies: nextStrategies,
        buttons: nextButtons,
      },
    }).then((ok) => {
      if (ok) onToast(bi(`已恢复「${defBtn.label}」默认设置`, `Restored "${defBtn.label}" to default`, lang), 'success');
    });
  };

  const handleRestoreMissingBuiltins = () => {
    if (missingBuiltinButtons.length === 0) return;
    const nextButtons = [...buttons, ...missingBuiltinButtons.map((b) => ({ ...b }))];
    const stratIds = new Set(strategies.map((s) => s.id));
    const missingStrats = DEFAULT_ADVISOR_STRATEGIES.filter((s) => !stratIds.has(s.id)).map((s) => ({ ...s }));
    void persistAdvisorPatch({
      advisorConfig: {
        ...normalized.advisorConfig,
        strategies: [...strategies, ...missingStrats],
        buttons: nextButtons,
      },
    }).then((ok) => {
      if (ok) onToast(bi('已恢复缺失的内置项', 'Restored missing built-in buttons', lang), 'success');
    });
  };

  const handleDeleteButton = (btn: AdvisorButton) => {
    const nextButtons = buttons.filter((b) => b.id !== btn.id);
    let nextStrategies = strategies;
    if (btn.kind === 'advisor' && btn.refId && !btn.builtin) {
      const stillReferenced = nextButtons.some((b) => b.refId === btn.refId);
      if (!stillReferenced) {
        nextStrategies = strategies.filter((s) => s.id !== btn.refId || s.builtin);
      }
    }
    if (editingId === btn.id) setEditingId(null);
    void persistAdvisorPatch({
      advisorConfig: {
        ...normalized.advisorConfig,
        strategies: nextStrategies,
        buttons: nextButtons,
      },
    });
  };

  const openAddForm = (mode: 'advisor' | 'shortcut') => {
    setEditingId(null);
    setAddMode(mode);
    setNewLabel('');
    setNewIcon(mode === 'advisor' ? 'puzzle' : 'zap');
    setNewGroup('常用');
    setNewPromptOrText('');
    setNewTemplate('rewrite');
    setNewPlacement('menu');
  };

  const handleCreateCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const label = newLabel.trim();
    const body = newPromptOrText.trim();
    if (!label || !body) {
      onToast(
        bi('请填写名称和内容', 'Please fill in both label and content', lang),
        'warning',
      );
      return;
    }
    const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    if (addMode === 'advisor') {
      const stratId = `custom-adv-${suffix}`;
      const newStrategy: AdvisorStrategy = {
        id: stratId,
        name: label,
        prompt: body,
        inputPolicy: newTemplate === 'rewrite' ? 'draft-required' : 'context-optional-draft',
        resultView: newTemplate,
        contextMaxMessages: 10,
        contextMaxChars: 4500,
        perMessageMaxChars: 420,
        assistantOnly: false,
        requiresHistory: newTemplate !== 'rewrite',
        version: 1,
        builtin: false,
      };
      const newButton: AdvisorButton = {
        id: `advisor-${stratId}`,
        kind: 'advisor',
        group: '参谋',
        label,
        icon: newIcon.trim() || 'puzzle',
        placement: newPlacement,
        order: advisorButtons.length,
        refId: stratId,
        builtin: false,
        risk: 'low',
        enabled: true,
      };
      void persistAdvisorPatch({
        advisorConfig: {
          ...normalized.advisorConfig,
          strategies: [...strategies, newStrategy],
          buttons: [...buttons, newButton],
        },
      }).then((ok) => {
        if (ok) {
          setAddMode('none');
          onToast(bi(`已新增自定义参谋「${label}」`, `Added advisor "${label}"`, lang), 'success');
        }
      });
    } else if (addMode === 'shortcut') {
      const newButton: AdvisorButton = {
        id: `shortcut-custom-${suffix}`,
        kind: 'shortcut',
        group: newGroup.trim() || '常用',
        label,
        icon: newIcon.trim() || 'zap',
        placement: newPlacement,
        order: shortcutButtons.length,
        text: body,
        builtin: false,
        risk: 'low',
        enabled: true,
      };
      void persistAdvisorPatch({
        advisorConfig: {
          ...normalized.advisorConfig,
          buttons: [...buttons, newButton],
        },
      }).then((ok) => {
        if (ok) {
          setAddMode('none');
          onToast(bi(`已新增快捷指令「${label}」`, `Added shortcut "${label}"`, lang), 'success');
        }
      });
    }
  };

  const handleExportJson = () => {
    const payload: AdvisorConfig = {
      advisorEnhancedEnabled: normalized.advisorEnhancedEnabled,
      advisorStrategyStyle: normalized.advisorStrategyStyle,
      shortcutClickMode: normalized.shortcutClickMode,
      advisorConfig: normalized.advisorConfig,
      agentOverrides: normalized.agentOverrides,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'rokbot-advisor-settings.json';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const handleImportJson = async (file: File) => {
    setImportError(null);
    let rawParsed: unknown;
    try {
      const text = await file.text();
      rawParsed = JSON.parse(text);
    } catch {
      const msg = bi('导入失败：JSON 格式无效，请检查文件内容。', 'Import failed: invalid JSON syntax.', lang);
      setImportError(msg);
      onToast(msg, 'danger');
      return;
    }

    if (!rawParsed || typeof rawParsed !== 'object' || Array.isArray(rawParsed)) {
      const msg = bi('导入失败：JSON 根节点必须是对象。', 'Import failed: JSON root must be an object.', lang);
      setImportError(msg);
      onToast(msg, 'danger');
      return;
    }

    const validated = AdvisorConfigSchema.safeParse(rawParsed);
    if (!validated.success) {
      const issue = validated.error.issues[0];
      const pathStr = issue?.path?.length ? `${issue.path.join('.')}: ` : '';
      const msg = bi(
        `导入失败：配置校验未通过（${pathStr}${issue?.message ?? '格式错误'}）。`,
        `Import failed: schema validation error (${pathStr}${issue?.message ?? 'invalid config'}).`,
        lang,
      );
      setImportError(msg);
      onToast(msg, 'danger');
      return;
    }

    const ok = await persistAdvisorPatch({
      advisorEnhancedEnabled: validated.data.advisorEnhancedEnabled,
      advisorStrategyStyle: validated.data.advisorStrategyStyle,
      shortcutClickMode: validated.data.shortcutClickMode,
      advisorConfig: validated.data.advisorConfig,
    });
    if (ok) {
      setImportError(null);
      onToast(bi('参谋配置导入成功', 'Advisor settings imported', lang), 'success');
    }
  };

  const currentModelProfileId = modelConfig?.scenarioRoutes?.suggestionsEnhanced?.profileId ?? '';
  const providerNameById = useMemo(
    () => new Map((modelConfig?.providers ?? []).map((p) => [p.id, p.name || p.id])),
    [modelConfig],
  );

  const inputClass =
    'w-full h-8 px-2.5 rounded-[10px] border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-card)] text-[12.5px] text-[var(--rok-text-primary)] outline-none focus:border-[var(--rok-border)] transition';
  const textareaClass =
    'w-full px-2.5 py-2 rounded-[10px] border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-card)] text-[12.5px] leading-relaxed text-[var(--rok-text-primary)] outline-none focus:border-[var(--rok-border)] transition';
  const secondaryBtnClass =
    'h-7 px-2.5 rounded-full border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-card)] hover:bg-[var(--rok-bg-surface-2)] text-[11.5px] font-medium text-[var(--rok-text-primary)] inline-flex items-center gap-1 cursor-pointer transition disabled:opacity-45';
  const iconBtnClass =
    'w-7 h-7 rounded-[8px] border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-card)] flex items-center justify-center text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)] hover:bg-[var(--rok-bg-surface-2)] disabled:opacity-35 cursor-pointer transition';

  const renderIconField = (
    value: string,
    onChange: (next: string) => void,
    testId: string,
    kind: 'advisor' | 'shortcut',
    buttonId?: string,
  ) => (
    <div className="space-y-1">
      <span className="text-[11px] font-medium text-[var(--rok-text-secondary)]">
        {bi('图标', 'Icon', lang)}
      </span>
      <div className="flex items-center gap-1.5">
        <span className="w-8 h-8 rounded-[10px] border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-card)] flex items-center justify-center text-[var(--rok-text-secondary)] shrink-0">
          <AdvisorIcon icon={value} buttonId={buttonId} kind={kind} className="w-4 h-4" />
        </span>
        <input
          type="text"
          data-testid={testId}
          list={`advisor-icon-presets-${testId}`}
          value={value}
          maxLength={32}
          placeholder={bi('选择图标名或输入字符', 'Icon name or custom', lang)}
          onChange={(e) => onChange(e.target.value)}
          className={inputClass}
        />
        <datalist id={`advisor-icon-presets-${testId}`}>
          {ADVISOR_ICON_PRESETS.map((p) => (
            <option key={p.name} value={p.name}>
              {bi(p.labelZh, p.labelEn, lang)}
            </option>
          ))}
        </datalist>
      </div>
    </div>
  );

  const renderButtonRow = (btn: AdvisorButton, index: number, total: number) => {
    const isEditing = editingId === btn.id;
    const strat =
      btn.kind === 'advisor'
        ? (btn.refId ? strategyById.get(btn.refId) : undefined) ?? strategyById.get(btn.id)
        : undefined;
    const isBuiltin = btn.builtin === true && DEFAULT_BUTTON_BY_ID.has(btn.id);

    return (
      <div
        key={btn.id}
        data-testid={`advisor-setting-item-${btn.id}`}
        className="py-2.5 first:pt-1 last:pb-1 space-y-2"
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="min-w-0 flex-1 flex items-center gap-1.5">
            <AdvisorIcon
              icon={btn.icon}
              buttonId={btn.id}
              kind={btn.kind}
              className="w-3.5 h-3.5 shrink-0 text-[var(--rok-text-secondary)]"
            />
            <span className="text-[13px] font-medium truncate text-[var(--rok-text-primary)]">
              {btn.label}
            </span>
            {btn.kind === 'advisor' && strat && (
              <span className="text-[10.5px] px-1.5 py-0.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-muted)] shrink-0">
                {strat.resultView}
              </span>
            )}
            {btn.kind === 'shortcut' && btn.group && (
              <span className="text-[10.5px] px-1.5 py-0.5 rounded-full bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-muted)] shrink-0">
                {btn.group}
              </span>
            )}
            {isBuiltin && (
              <span className="text-[10px] px-1.5 py-0.5 rounded-full border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-card)] text-[var(--rok-text-muted)] shrink-0">
                {bi('内置', 'Built-in', lang)}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <select
              data-testid={`advisor-btn-placement-${btn.id}`}
              aria-label={bi(`${btn.label} 显示位置`, `${btn.label} placement`, lang)}
              value={btn.placement}
              disabled={saving}
              onChange={(e) =>
                handlePlacementChange(btn.id, e.target.value as 'bar' | 'menu' | 'hidden')
              }
              className="h-7 px-2 rounded-[8px] border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-card)] text-[11.5px] text-[var(--rok-text-primary)] cursor-pointer outline-none"
            >
              {PLACEMENT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {bi(opt.zh, opt.en, lang)}
                </option>
              ))}
            </select>

            <button
              type="button"
              data-testid={`advisor-btn-up-${btn.id}`}
              title={bi('上移', 'Move up', lang)}
              disabled={saving || index === 0}
              onClick={() => handleReorder(btn.kind, btn.id, 'up')}
              className={iconBtnClass}
            >
              <ArrowUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              data-testid={`advisor-btn-down-${btn.id}`}
              title={bi('下移', 'Move down', lang)}
              disabled={saving || index === total - 1}
              onClick={() => handleReorder(btn.kind, btn.id, 'down')}
              className={iconBtnClass}
            >
              <ArrowDown className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              data-testid={`advisor-btn-edit-${btn.id}`}
              title={bi('编辑', 'Edit', lang)}
              onClick={() => (isEditing ? setEditingId(null) : startEditing(btn))}
              className={iconBtnClass}
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
            {isBuiltin && (
              <button
                type="button"
                data-testid={`advisor-btn-reset-${btn.id}`}
                title={bi('恢复默认', 'Restore default', lang)}
                disabled={saving}
                onClick={() => handleRestoreBuiltin(btn)}
                className="h-7 px-2 rounded-[8px] border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-card)] text-[11px] font-medium text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)] hover:bg-[var(--rok-bg-surface-2)] inline-flex items-center gap-1 cursor-pointer transition"
              >
                <RotateCcw className="w-3 h-3" />
                <span>{bi('恢复默认', 'Reset', lang)}</span>
              </button>
            )}
            <button
              type="button"
              data-testid={`advisor-btn-delete-${btn.id}`}
              title={bi('删除', 'Delete', lang)}
              disabled={saving}
              onClick={() => handleDeleteButton(btn)}
              className="w-7 h-7 rounded-[8px] border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-card)] flex items-center justify-center text-[var(--rok-text-muted)] hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10 cursor-pointer transition"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Preview line */}
        {!isEditing && (
          <div className="text-[11.5px] text-[var(--rok-text-muted)] line-clamp-1 pl-5">
            {btn.kind === 'advisor' ? strat?.prompt || btn.prompt : btn.text || btn.prompt}
          </div>
        )}

        {/* Inline Editor */}
        {isEditing && (
          <div
            data-testid={`advisor-edit-form-${btn.id}`}
            className="rounded-[12px] border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-surface-2)]/65 p-3 space-y-2.5"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="text-[11px] font-medium text-[var(--rok-text-secondary)]">
                  {bi('名称', 'Label', lang)}
                </span>
                <input
                  type="text"
                  data-testid="advisor-edit-label"
                  value={editLabel}
                  maxLength={80}
                  onChange={(e) => setEditLabel(e.target.value)}
                  className={inputClass}
                />
              </label>
              {renderIconField(editIcon, setEditIcon, 'advisor-edit-icon', btn.kind, btn.id)}
            </div>

            {btn.kind === 'advisor' ? (
              <>
                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-[var(--rok-text-secondary)]">
                    {bi('弹层模板', 'Popup template', lang)}
                  </span>
                  <select
                    data-testid="advisor-edit-template"
                    value={editTemplate}
                    onChange={(e) => setEditTemplate(e.target.value as AdvisorResultViewKind)}
                    className={inputClass}
                  >
                    {(['rewrite', 'options', 'explain'] as const).map((tpl) => (
                      <option key={tpl} value={tpl}>
                        {bi(TEMPLATE_LABELS[tpl].zh, TEMPLATE_LABELS[tpl].en, lang)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-[var(--rok-text-secondary)]">
                    {bi('参谋提示词', 'Advisor prompt', lang)}
                  </span>
                  <textarea
                    data-testid="advisor-edit-prompt"
                    rows={3}
                    maxLength={4000}
                    value={editPrompt}
                    onChange={(e) => setEditPrompt(e.target.value)}
                    className={textareaClass}
                  />
                </label>
                <div className="flex items-center gap-1.5 text-[11px] text-[var(--rok-text-muted)]">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-[var(--rok-text-secondary)]" />
                  <span>
                    {bi(
                      '用户提示词会追加在受保护的只读系统层之后，无法覆盖只读/安全规则。',
                      'Appended after the protected read-only system layer; cannot override safety rules.',
                      lang,
                    )}
                  </span>
                </div>
              </>
            ) : (
              <>
                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-[var(--rok-text-secondary)]">
                    {bi('分组', 'Group', lang)}
                  </span>
                  <input
                    type="text"
                    data-testid="advisor-edit-group"
                    value={editGroup}
                    maxLength={64}
                    onChange={(e) => setEditGroup(e.target.value)}
                    className={inputClass}
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-[var(--rok-text-secondary)]">
                    {bi('插入文本', 'Shortcut text', lang)}
                  </span>
                  <textarea
                    data-testid="advisor-edit-text"
                    rows={3}
                    maxLength={2000}
                    value={editText}
                    onChange={(e) => setEditText(e.target.value)}
                    className={textareaClass}
                  />
                </label>
              </>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                data-testid="advisor-edit-cancel"
                onClick={() => setEditingId(null)}
                className={secondaryBtnClass}
              >
                {bi('取消', 'Cancel', lang)}
              </button>
              <button
                type="button"
                data-testid="advisor-edit-save"
                disabled={saving}
                onClick={() => handleSaveEdit(btn)}
                className="h-7 px-3.5 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-[11.5px] font-semibold cursor-pointer hover:opacity-90 disabled:opacity-45"
              >
                {bi('保存', 'Save', lang)}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      data-testid="settings-advisor-card"
      data-setting-item-id="suggestions.advisor"
      className="p-4 rounded-[18px] bg-[var(--rok-bg-card)] border border-[var(--rok-border)] space-y-4"
    >
      {/* Header + Master Toggle */}
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--rok-text-primary)]">
            <Sparkles className="w-4 h-4 text-[var(--rok-text-secondary)] shrink-0" strokeWidth={1.85} />
            <span>{bi('参谋增强模式', 'Prompt Advisor (Enhanced)', lang)}</span>
          </div>
          <div className="text-xs text-[var(--rok-text-muted)] mt-0.5">
            {bi(
              '开启后输入框上方变为单行参谋 + 常用指令工具栏，只读分析上下文，不会自动发送；关闭则保持基础建议模式。',
              'Single-line advisor & shortcuts toolbar above the composer. Read-only context analysis; never auto-sends.',
              lang,
            )}
          </div>
        </div>
        <RokBotSwitch
          testId="advisor-toggle"
          checked={advisorEnabled}
          onChange={handleToggleEnabled}
        />
      </div>

      {/* Collapsible Enhanced Configuration (only shown when ON) */}
      {advisorEnabled && (
        <div
          data-testid="advisor-enhanced-body"
          className="space-y-4 pt-3 border-t border-[var(--rok-border-subtle)]"
        >
          {/* 1. suggestionsEnhanced Model Picker */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[var(--rok-text-primary)]">
                {bi('参谋模型', 'Advisor Model', lang)}
              </div>
              <div className="text-[11.5px] text-[var(--rok-text-muted)]">
                {bi(
                  '只读分析模型（25s 超时），未单独指定时自动回退至建议模型或默认模型。',
                  'Read-only analysis model (25s timeout); falls back to suggestions or default model when unset.',
                  lang,
                )}
              </div>
            </div>
            <select
              data-testid="advisor-model-picker"
              aria-label={bi('选择参谋模型', 'Select advisor model', lang)}
              value={currentModelProfileId}
              disabled={!canConfigureModel || savingModel || !modelConfig}
              onChange={(e) => void handleModelChange(e.target.value)}
              className="h-8 px-2.5 rounded-[10px] border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-surface-2)]/70 text-[12px] text-[var(--rok-text-primary)] sm:min-w-[230px] shrink-0 max-w-full cursor-pointer outline-none disabled:opacity-50"
            >
              <option value="">
                {bi('自动回退（沿用建议/默认）', 'Auto (suggestions / default)', lang)}
              </option>
              {(modelConfig?.profiles ?? []).map((prof) => {
                const provName = providerNameById.get(prof.providerId) ?? prof.providerId;
                return (
                  <option key={prof.id} value={prof.id}>
                    {prof.name ? `${prof.name} (${prof.model})` : `${provName} · ${prof.model}`}
                  </option>
                );
              })}
            </select>
          </div>

          {/* 2. Shortcut Click Mode */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-3 border-t border-[var(--rok-border-subtle)]">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[var(--rok-text-primary)]">
                {bi('常用指令点击行为', 'Shortcut Click Behavior', lang)}
              </div>
              <div className="text-[11.5px] text-[var(--rok-text-muted)]">
                {bi(
                  '默认插入或追加到草稿框，方便组合后人工发送；也可开启旧版「点击直接发送」。',
                  'Defaults to inserting/appending into draft; optional legacy click-to-send mode.',
                  lang,
                )}
              </div>
            </div>
            <div
              data-testid="advisor-shortcut-click-mode"
              className="inline-flex rounded-full border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-surface-2)] p-0.5 shrink-0"
            >
              <button
                type="button"
                data-testid="advisor-click-mode-insert"
                disabled={saving}
                onClick={() => handleShortcutClickMode('insert')}
                className={`h-7 px-3 rounded-full text-[11.5px] font-medium cursor-pointer transition ${
                  shortcutClickMode === 'insert'
                    ? 'bg-[var(--rok-bg-card)] text-[var(--rok-text-primary)] shadow-xs'
                    : 'text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)]'
                }`}
              >
                {bi('插入草稿（默认）', 'Insert draft (default)', lang)}
              </button>
              <button
                type="button"
                data-testid="advisor-click-mode-send"
                disabled={saving}
                onClick={() => handleShortcutClickMode('send')}
                className={`h-7 px-3 rounded-full text-[11.5px] font-medium cursor-pointer transition ${
                  shortcutClickMode === 'send'
                    ? 'bg-[var(--rok-bg-card)] text-[var(--rok-text-primary)] shadow-xs'
                    : 'text-[var(--rok-text-muted)] hover:text-[var(--rok-text-primary)]'
                }`}
              >
                {bi('点击直接发送（旧版）', 'Click sends (legacy)', lang)}
              </button>
            </div>
          </div>

          {/* 3. Button Management Header + Add Actions */}
          <div className="pt-3 border-t border-[var(--rok-border-subtle)] space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <div className="text-[13px] font-semibold text-[var(--rok-text-primary)]">
                  {bi('工具栏按钮管理', 'Toolbar Buttons', lang)}
                </div>
                <div className="text-[11.5px] text-[var(--rok-text-muted)]">
                  {bi(
                    '重命名、编辑提示词/文本、调整顺序、控制显示位置（工具栏 / 菜单 / 隐藏）或恢复内置默认。',
                    'Rename, edit prompt/text, reorder, set placement (bar/menu/hidden), or reset built-ins.',
                    lang,
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  data-testid="advisor-add-advisor-btn"
                  onClick={() => openAddForm('advisor')}
                  className="h-7 px-3 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer hover:opacity-90 transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{bi('新增参谋', 'Add Advisor', lang)}</span>
                </button>
                <button
                  type="button"
                  data-testid="advisor-add-shortcut-btn"
                  onClick={() => openAddForm('shortcut')}
                  className={secondaryBtnClass}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{bi('新增常用指令', 'Add Shortcut', lang)}</span>
                </button>
                {missingBuiltinButtons.length > 0 && (
                  <button
                    type="button"
                    data-testid="advisor-restore-missing-builtins"
                    onClick={handleRestoreMissingBuiltins}
                    className={secondaryBtnClass}
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>{bi('恢复缺失内置项', 'Restore missing built-ins', lang)}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Add Custom Advisor / Shortcut Form (native monochrome surface) */}
            {addMode !== 'none' && (
              <form
                data-testid={
                  addMode === 'advisor' ? 'advisor-add-advisor-form' : 'advisor-add-shortcut-form'
                }
                onSubmit={handleCreateCustom}
                className="rounded-[12px] border border-[var(--rok-border)] bg-[var(--rok-bg-surface-2)]/70 p-3 space-y-2.5"
              >
                <div className="text-[12.5px] font-semibold text-[var(--rok-text-primary)]">
                  {addMode === 'advisor'
                    ? bi('新增自定义参谋', 'New Custom Advisor', lang)
                    : bi('新增常用指令', 'New Custom Shortcut', lang)}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-[var(--rok-text-secondary)]">
                      {bi('名称', 'Label', lang)}
                    </span>
                    <input
                      type="text"
                      data-testid={
                        addMode === 'advisor' ? 'new-advisor-label' : 'new-shortcut-label'
                      }
                      value={newLabel}
                      maxLength={80}
                      placeholder={
                        addMode === 'advisor'
                          ? bi('例如：需求拆解', 'e.g. Spec Breakdown', lang)
                          : bi('例如：先写测试', 'e.g. Write tests first', lang)
                      }
                      onChange={(e) => setNewLabel(e.target.value)}
                      className={inputClass}
                    />
                  </label>
                  {renderIconField(
                    newIcon,
                    setNewIcon,
                    addMode === 'advisor' ? 'new-advisor-icon' : 'new-shortcut-icon',
                    addMode,
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {addMode === 'advisor' ? (
                    <label className="space-y-1">
                      <span className="text-[11px] font-medium text-[var(--rok-text-secondary)]">
                        {bi('选择弹层模板', 'Result template', lang)}
                      </span>
                      <select
                        data-testid="new-advisor-template"
                        value={newTemplate}
                        onChange={(e) => setNewTemplate(e.target.value as AdvisorResultViewKind)}
                        className={inputClass}
                      >
                        {(['rewrite', 'options', 'explain'] as const).map((tpl) => (
                          <option key={tpl} value={tpl}>
                            {bi(TEMPLATE_LABELS[tpl].zh, TEMPLATE_LABELS[tpl].en, lang)}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <label className="space-y-1">
                      <span className="text-[11px] font-medium text-[var(--rok-text-secondary)]">
                        {bi('分组', 'Group', lang)}
                      </span>
                      <input
                        type="text"
                        data-testid="new-shortcut-group"
                        value={newGroup}
                        maxLength={64}
                        onChange={(e) => setNewGroup(e.target.value)}
                        className={inputClass}
                      />
                    </label>
                  )}

                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-[var(--rok-text-secondary)]">
                      {bi('显示位置', 'Placement', lang)}
                    </span>
                    <select
                      data-testid={
                        addMode === 'advisor' ? 'new-advisor-placement' : 'new-shortcut-placement'
                      }
                      value={newPlacement}
                      onChange={(e) => setNewPlacement(e.target.value as 'bar' | 'menu')}
                      className={inputClass}
                    >
                      <option value="bar">{bi('工具栏 (bar)', 'Bar', lang)}</option>
                      <option value="menu">{bi('下拉菜单 (menu)', 'Menu', lang)}</option>
                    </select>
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-[var(--rok-text-secondary)]">
                    {addMode === 'advisor'
                      ? bi('参谋提示词（追加在受保护系统层之后）', 'Advisor prompt', lang)
                      : bi('快捷指令插入文本', 'Shortcut text', lang)}
                  </span>
                  <textarea
                    data-testid={addMode === 'advisor' ? 'new-advisor-prompt' : 'new-shortcut-text'}
                    rows={3}
                    maxLength={addMode === 'advisor' ? 4000 : 2000}
                    value={newPromptOrText}
                    placeholder={
                      addMode === 'advisor'
                        ? bi(
                            '描述这个参谋要帮你做什么分析或改写…',
                            'Describe how this advisor should analyze or rewrite…',
                            lang,
                          )
                        : bi(
                            '点击该常用指令时插入草稿框的文本…',
                            'Text inserted into the draft box on click…',
                            lang,
                          )
                    }
                    onChange={(e) => setNewPromptOrText(e.target.value)}
                    className={textareaClass}
                  />
                </label>

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    data-testid="advisor-add-cancel"
                    onClick={() => setAddMode('none')}
                    className={secondaryBtnClass}
                  >
                    {bi('取消', 'Cancel', lang)}
                  </button>
                  <button
                    type="submit"
                    data-testid={
                      addMode === 'advisor' ? 'new-advisor-submit' : 'new-shortcut-submit'
                    }
                    disabled={saving || !newLabel.trim() || !newPromptOrText.trim()}
                    className="h-7 px-3.5 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] text-[11.5px] font-semibold cursor-pointer hover:opacity-90 disabled:opacity-45"
                  >
                    {bi('添加', 'Create', lang)}
                  </button>
                </div>
              </form>
            )}

            {/* Advisors list */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wide text-[var(--rok-text-muted)]">
                {bi(`参谋按钮 (${advisorButtons.length})`, `Advisors (${advisorButtons.length})`, lang)}
              </div>
              <div
                data-testid="advisor-settings-advisors-list"
                className="divide-y divide-[var(--rok-border-subtle)] rounded-[12px] border border-[var(--rok-border-subtle)] px-3 py-1 bg-[var(--rok-bg-paper)]/60"
              >
                {advisorButtons.map((btn, i) => renderButtonRow(btn, i, advisorButtons.length))}
              </div>
            </div>

            {/* Shortcuts list */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wide text-[var(--rok-text-muted)]">
                {bi(`常用指令 (${shortcutButtons.length})`, `Shortcuts (${shortcutButtons.length})`, lang)}
              </div>
              <div
                data-testid="advisor-settings-shortcuts-list"
                className="divide-y divide-[var(--rok-border-subtle)] rounded-[12px] border border-[var(--rok-border-subtle)] px-3 py-1 bg-[var(--rok-bg-paper)]/60"
              >
                {shortcutButtons.map((btn, i) => renderButtonRow(btn, i, shortcutButtons.length))}
              </div>
            </div>
          </div>

          {/* 4. JSON Export / Import with Schema Validation */}
          <div className="pt-3 border-t border-[var(--rok-border-subtle)] space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <div className="text-[12.5px] font-medium text-[var(--rok-text-primary)]">
                  {bi('配置导入 / 导出（JSON）', 'Export / Import Config (JSON)', lang)}
                </div>
                <div className="text-[11px] text-[var(--rok-text-muted)]">
                  {bi(
                    '导入时将进行完整 Schema 校验，不合法配置不会覆盖当前设置。',
                    'Imports are schema-validated before saving; invalid configs are rejected.',
                    lang,
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="advisor-export"
                  onClick={handleExportJson}
                  className={secondaryBtnClass}
                >
                  <Download className="w-3 h-3" />
                  <span>{bi('导出 JSON', 'Export JSON', lang)}</span>
                </button>
                <label className={secondaryBtnClass}>
                  <Upload className="w-3 h-3" />
                  <span>{bi('导入 JSON', 'Import JSON', lang)}</span>
                  <input
                    type="file"
                    accept="application/json,.json"
                    className="hidden"
                    data-testid="advisor-import"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) void handleImportJson(file);
                    }}
                  />
                </label>
              </div>
            </div>

            {importError && (
              <div
                data-testid="advisor-import-error"
                role="alert"
                className="flex items-start gap-2 rounded-[10px] border border-red-500/35 bg-red-500/10 px-3 py-2 text-[12px] text-red-700 dark:text-red-300"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{importError}</span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
