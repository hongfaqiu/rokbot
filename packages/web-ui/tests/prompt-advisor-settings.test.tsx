import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ADVISOR_CONFIG,
  DEFAULT_ADVISOR_STRATEGIES,
  type AgentSummary,
  type ModelRoutingConfig,
  type SuggestionsSettings,
} from '@rokbot/protocol';
import { Composer } from '@/components/chat/Composer';
import { SuggestionsSettingsPanel } from '@/components/settings/SettingsPanelsB';
import { useChatStore } from '@/stores/chat-store';
import { useRosterStore } from '@/stores/roster-store';
import { useSessionStore } from '@/stores/session-store';
import { useUiStore } from '@/stores/ui-store';
import { api } from '@/transport';

function makeAgent(id = 'bot-m4', name = 'M4Bot'): AgentSummary {
  return {
    id,
    name,
    title: 'Assistant',
    description: '',
    role: 'assistant',
    createdAtMs: 1000,
    updatedAtMs: 1000,
    isActive: false,
    isRunning: false,
    isComposingMessage: false,
    lastEntry: null,
    lastMessageId: null,
    lastMessagePreview: null,
    lastMessagePreviewSource: null,
    lastMessageAuthorId: null,
    newestEntryId: null,
    hasUnread: false,
    unreadCount: 0,
    lastViewedAt: 0,
    lastActivityAt: 1000,
    awaitingUserResponse: null,
    notificationsEnabled: false,
    notifyOnUpdatesEnabled: true,
    isHiddenFromSidebar: false,
    origin: 'user',
    isGroup: false,
    memberIds: [],
  };
}

function makeSettings(enabled = true): SuggestionsSettings {
  return {
    enabled: true,
    aiEnabled: true,
    completionEnabled: true,
    learningEnabled: true,
    localCompletionEnabled: true,
    quickPhrases: [],
    ...structuredClone(DEFAULT_ADVISOR_CONFIG),
    advisorEnhancedEnabled: enabled,
    updatedAt: null,
  };
}

function makeModelConfig(): ModelRoutingConfig {
  return {
    version: 1,
    providers: [{ id: 'prov-1', name: 'Anthropic', kind: 'anthropic', enabled: true } as never],
    profiles: [
      { id: 'prof-fast', name: 'Fast Side Model', providerId: 'prov-1', model: 'claude-haiku-4-5', enabled: true } as never,
      { id: 'prof-smart', name: 'Smart Advisor', providerId: 'prov-1', model: 'claude-sonnet-4-5', enabled: true } as never,
    ],
    defaultRoute: { profileId: 'prof-fast', effort: 'default' },
    scenarioRoutes: {},
    botRoutes: {},
  } as unknown as ModelRoutingConfig;
}

function makeModelConfigResponse(config: ModelRoutingConfig) {
  return {
    ok: true,
    config: structuredClone(config),
    configured: true,
    needsModel: false,
    canConfigureModel: true,
    reload: { restarted: false },
  } as never;
}

beforeEach(() => {
  localStorage.clear();
  useSessionStore.setState({
    initialized: true,
    authenticated: true,
    hostId: 'host-test',
    lang: 'zh-CN',
    appearance: 'light',
    hostSettings: { pinnedAgentIds: [], sidebarSections: [], notifications: { isEnabled: false } },
  });
  useUiStore.setState({
    searchOpen: false,
    settingsOpen: false,
    connectorsOpen: false,
    newBotOpen: false,
    newGroupOpen: false,
    voiceCallAgentId: null,
    pendingJumpEntryId: null,
    botColorInChatEnabled: true,
    toasts: [],
  });
  useChatStore.setState({
    entriesByAgent: {},
    nextBeforeSeqByAgent: {},
    loadingInitialByAgent: {},
    loadingOlderByAgent: {},
    optimisticByAgent: {},
    draftByAgent: {},
    multiSelectMode: false,
    selectedEntryIds: [],
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('M4 AdvisorSettingsSection', () => {
  it('collapses enhanced config when OFF and expands with model picker and shortcut click mode when ON', async () => {
    let current = makeSettings(false);
    vi.spyOn(api, 'getSuggestionsSettings').mockImplementation(async () => structuredClone(current));
    vi.spyOn(api, 'updateSuggestionsSettings').mockImplementation(async (patch) => {
      current = {
        ...current,
        ...patch,
        advisorConfig: patch.advisorConfig
          ? { ...(current.advisorConfig as Record<string, unknown>), ...(patch.advisorConfig as Record<string, unknown>) }
          : current.advisorConfig,
      };
      return structuredClone(current);
    });
    let modelCfg = makeModelConfig();
    vi.spyOn(api, 'getModelConfig').mockImplementation(async () => makeModelConfigResponse(modelCfg));
    const updateModelSpy = vi.spyOn(api, 'updateModelConfig').mockImplementation(async (next) => {
      modelCfg = structuredClone(next);
      return makeModelConfigResponse(modelCfg);
    });

    render(<SuggestionsSettingsPanel />);
    await waitFor(() => expect(screen.getByTestId('advisor-toggle')).toBeInTheDocument());

    // Enhanced config is collapsed when OFF
    expect(screen.queryByTestId('advisor-enhanced-body')).toBeNull();

    // Toggle ON -> enhanced config expands, hides internal slot name from users
    fireEvent.click(screen.getByTestId('advisor-toggle'));
    await waitFor(() => expect(screen.getByTestId('advisor-enhanced-body')).toBeInTheDocument());
    expect(screen.getByTestId('advisor-enhanced-body').textContent).not.toContain('suggestionsEnhanced');

    // Select suggestionsEnhanced model
    await waitFor(() => {
      const picker = screen.getByTestId('advisor-model-picker') as HTMLSelectElement;
      expect(picker.options.length).toBeGreaterThan(1);
    });
    fireEvent.change(screen.getByTestId('advisor-model-picker'), { target: { value: 'prof-smart' } });
    await waitFor(() => expect(updateModelSpy).toHaveBeenCalled());
    expect(modelCfg.scenarioRoutes?.suggestionsEnhanced?.profileId).toBe('prof-smart');

    // Switch shortcut click mode to legacy click-to-send and back to insert
    fireEvent.click(screen.getByTestId('advisor-click-mode-send'));
    await waitFor(() => expect(current.shortcutClickMode).toBe('send'));
    fireEvent.click(screen.getByTestId('advisor-click-mode-insert'));
    await waitFor(() => expect(current.shortcutClickMode).toBe('insert'));
  });

  it('reorders buttons, changes placement, and reflects changes live in Composer toolbar without reload', async () => {
    const agent = makeAgent();
    useRosterStore.setState({ agents: [agent], selectedAgentId: agent.id });

    let current = makeSettings(true);
    vi.spyOn(api, 'getSuggestionsSettings').mockImplementation(async () => structuredClone(current));
    vi.spyOn(api, 'updateSuggestionsSettings').mockImplementation(async (patch) => {
      current = {
        ...current,
        ...patch,
        advisorConfig: patch.advisorConfig
          ? { ...(current.advisorConfig as Record<string, unknown>), ...(patch.advisorConfig as Record<string, unknown>) }
          : current.advisorConfig,
      };
      return structuredClone(current);
    });
    vi.spyOn(api, 'getModelConfig').mockResolvedValue(makeModelConfigResponse(makeModelConfig()));
    vi.spyOn(api, 'getSuggestions').mockResolvedValue({
      enabled: true,
      aiEnabled: true,
      quickPhrases: [],
      aiSuggestions: [],
      frequentSuggestions: [],
      completionCandidates: [],
      learningEnabled: true,
      localCompletionEnabled: true,
      suggestions: [],
      items: [],
      source: 'model',
      cached: false,
      lang: 'zh-CN',
      agentId: agent.id,
      requestId: 'r1',
      historyId: 'h1',
    });

    render(
      <>
        <SuggestionsSettingsPanel />
        <Composer agent={agent} />
      </>,
    );

    await waitFor(() => expect(screen.getByTestId('advisor-enhanced-body')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('advisor-toolbar')).toBeInTheDocument());

    // Initially Grill Me is in toolbar bar
    expect(screen.getByTestId('shortcut-btn-shortcut-grill-me')).toBeInTheDocument();

    // Change Grill Me placement to hidden -> immediately disappears from Composer toolbar without reload!
    fireEvent.change(screen.getByTestId('advisor-btn-placement-shortcut-grill-me'), {
      target: { value: 'hidden' },
    });
    await waitFor(() => expect(screen.queryByTestId('shortcut-btn-shortcut-grill-me')).toBeNull());

    // Reorder 帮我问 up (swap with 优化提示词)
    fireEvent.click(screen.getByTestId('advisor-btn-up-advisor-stuck'));
    await waitFor(() => {
      const wide = screen.getByTestId('advisor-toolbar-wide');
      const btns = Array.from(wide.querySelectorAll('button')).map((b) => b.textContent);
      expect(btns[0]).toContain('帮我问');
      expect(btns[1]).toContain('优化提示词');
    });
  });

  it('adds and deletes a custom advisor, edits a builtin button, and restores builtin default', async () => {
    let current = makeSettings(true);
    vi.spyOn(api, 'getSuggestionsSettings').mockImplementation(async () => structuredClone(current));
    vi.spyOn(api, 'updateSuggestionsSettings').mockImplementation(async (patch) => {
      current = {
        ...current,
        ...patch,
        advisorConfig: patch.advisorConfig
          ? { ...(current.advisorConfig as Record<string, unknown>), ...(patch.advisorConfig as Record<string, unknown>) }
          : current.advisorConfig,
      };
      return structuredClone(current);
    });
    vi.spyOn(api, 'getModelConfig').mockResolvedValue(makeModelConfigResponse(makeModelConfig()));

    render(<SuggestionsSettingsPanel />);
    await waitFor(() => expect(screen.getByTestId('advisor-enhanced-body')).toBeInTheDocument());

    // 1. Add custom advisor (label + prompt + template)
    fireEvent.click(screen.getByTestId('advisor-add-advisor-btn'));
    expect(screen.getByTestId('advisor-add-advisor-form')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('new-advisor-label'), { target: { value: '需求拆解' } });
    fireEvent.change(screen.getByTestId('new-advisor-template'), { target: { value: 'options' } });
    fireEvent.change(screen.getByTestId('new-advisor-placement'), { target: { value: 'bar' } });
    fireEvent.change(screen.getByTestId('new-advisor-prompt'), {
      target: { value: '把大需求拆成 3 个最小可验证里程碑' },
    });
    fireEvent.click(screen.getByTestId('new-advisor-submit'));

    await waitFor(() => {
      expect(screen.getByTestId('advisor-settings-advisors-list').textContent).toContain('需求拆解');
    });
    const customBtn = (current.advisorConfig as { buttons: Array<{ id: string; label: string; refId?: string }> }).buttons.find(
      (b) => b.label === '需求拆解',
    );
    expect(customBtn).toBeDefined();

    // 2. Delete the custom advisor
    fireEvent.click(screen.getByTestId(`advisor-btn-delete-${customBtn!.id}`));
    await waitFor(() => {
      expect(screen.getByTestId('advisor-settings-advisors-list').textContent).not.toContain('需求拆解');
    });

    // 3. Edit a builtin button (优化提示词 -> 重命名为 深度打磨, 改图标与提示词) and then restore default
    fireEvent.click(screen.getByTestId('advisor-btn-edit-advisor-polish'));
    expect(screen.getByTestId('advisor-edit-form-advisor-polish')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('advisor-edit-label'), { target: { value: '深度打磨' } });
    fireEvent.change(screen.getByTestId('advisor-edit-icon'), { target: { value: 'compass' } });
    fireEvent.change(screen.getByTestId('advisor-edit-prompt'), { target: { value: '自定义提示词内容' } });
    fireEvent.click(screen.getByTestId('advisor-edit-save'));

    await waitFor(() => {
      const item = screen.getByTestId('advisor-setting-item-advisor-polish');
      expect(item.textContent).toContain('深度打磨');
      expect(item.querySelector('[data-advisor-icon="compass"]')).not.toBeNull();
    });

    // Restore default -> restores label (优化提示词), icon (sparkles), and built-in prompt
    fireEvent.click(screen.getByTestId('advisor-btn-reset-advisor-polish'));
    await waitFor(() => {
      const item = screen.getByTestId('advisor-setting-item-advisor-polish');
      expect(item.textContent).toContain('优化提示词');
      expect(item.textContent).not.toContain('深度打磨');
      expect(item.querySelector('[data-advisor-icon="sparkles"]')).not.toBeNull();
    });
    const restoredButtons = (current.advisorConfig as { buttons: Array<{ id: string; label: string; icon?: string }> }).buttons;
    const restoredStrategies = (current.advisorConfig as { strategies: Array<{ id: string; prompt: string }> }).strategies;
    expect(restoredButtons.find((b) => b.id === 'advisor-polish')).toMatchObject({
      label: '优化提示词',
      icon: 'sparkles',
    });
    expect(restoredStrategies.find((s) => s.id === 'polish')?.prompt).toBe(
      DEFAULT_ADVISOR_STRATEGIES.find((s) => s.id === 'polish')?.prompt,
    );
  });

  it('rejects bad JSON and schema-invalid config on import with clear error without overwriting settings', async () => {
    let current = makeSettings(true);
    vi.spyOn(api, 'getSuggestionsSettings').mockImplementation(async () => structuredClone(current));
    const updateSpy = vi.spyOn(api, 'updateSuggestionsSettings').mockImplementation(async (patch) => {
      current = {
        ...current,
        ...patch,
        advisorConfig: patch.advisorConfig
          ? { ...(current.advisorConfig as Record<string, unknown>), ...(patch.advisorConfig as Record<string, unknown>) }
          : current.advisorConfig,
      };
      return structuredClone(current);
    });
    vi.spyOn(api, 'getModelConfig').mockResolvedValue(makeModelConfigResponse(makeModelConfig()));

    render(<SuggestionsSettingsPanel />);
    await waitFor(() => expect(screen.getByTestId('advisor-enhanced-body')).toBeInTheDocument());

    const input = screen.getByTestId('advisor-import') as HTMLInputElement;

    // 1. Malformed JSON syntax
    const badSyntaxFile = new File(['{not valid json'], 'bad.json', { type: 'application/json' });
    Object.defineProperty(badSyntaxFile, 'text', { value: async () => '{not valid json' });
    fireEvent.change(input, { target: { files: [badSyntaxFile] } });
    await waitFor(() => expect(screen.getByTestId('advisor-import-error')).toBeInTheDocument());
    expect(screen.getByTestId('advisor-import-error').textContent).toContain('JSON 格式无效');
    expect(updateSpy).not.toHaveBeenCalled();

    // 2. Schema-invalid JSON (maxContextChars below min 256)
    const badSchemaPayload = JSON.stringify({
      advisorEnhancedEnabled: true,
      advisorConfig: { maxContextChars: 32 },
    });
    const badSchemaFile = new File([badSchemaPayload], 'bad-schema.json', { type: 'application/json' });
    Object.defineProperty(badSchemaFile, 'text', { value: async () => badSchemaPayload });
    fireEvent.change(input, { target: { files: [badSchemaFile] } });
    await waitFor(() =>
      expect(screen.getByTestId('advisor-import-error').textContent).toContain('配置校验未通过'),
    );
    expect(updateSpy).not.toHaveBeenCalled();

    // 3. Valid JSON clears error and saves
    const goodPayload = JSON.stringify({
      ...DEFAULT_ADVISOR_CONFIG,
      advisorEnhancedEnabled: true,
      shortcutClickMode: 'send',
    });
    const goodFile = new File([goodPayload], 'good.json', { type: 'application/json' });
    Object.defineProperty(goodFile, 'text', { value: async () => goodPayload });
    fireEvent.change(input, { target: { files: [goodFile] } });
    await waitFor(() => expect(updateSpy).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByTestId('advisor-import-error')).toBeNull());
    expect(current.shortcutClickMode).toBe('send');
  });
});
