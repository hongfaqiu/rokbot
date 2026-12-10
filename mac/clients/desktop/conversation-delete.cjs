// Conversation deletion (long-press single delete + long-press multi-select batch delete)
// shared by the desktop apps (macOS, Windows, Linux) and the Web client (desktop & mobile).
// Pure helpers have no DOM dependency and are exported for unit tests.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root && typeof root === 'object') root.RokBotConversationDelete = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const STYLE_ID = 'rokbot-conv-delete-style';
  const LONG_PRESS_ATTR = 'data-rokbot-conv-longpress';
  const SELECT_MODE_CLASS = 'rokbot-conv-select-mode';
  const LONG_PRESS_MS = 450;
  const MOVE_CANCEL_PX = 10;
  const MAX_BATCH = 1000;

  const ICON_TRASH = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" '
    + 'stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>'
    + '<path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>'
    + '<path d="M10 11v6"/><path d="M14 11v6"/></svg>';

  const ICON_MULTI = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" '
    + 'stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<rect x="3" y="5" width="6" height="6" rx="1.5"/><path d="M4.5 8l1.2 1.2 2.3-2.3"/>'
    + '<path d="M13 8h8"/><rect x="3" y="13" width="6" height="6" rx="1.5"/><path d="M13 16h8"/></svg>';

  const ICON_MORE = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" '
    + 'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/><circle cx="5" cy="12" r="1.4"/></svg>';

  const ICON_CHECK = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" '
    + 'stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

  const STRINGS = {
    zh: {
      deleteConv: '删除对话',
      multiSelect: '多选删除',
      moreOptions: '更多操作',
      cancel: '取消',
      selectAll: '全选',
      deselectAll: '取消全选',
      selectedCount: n => `已选 ${n} 项`,
      deleteCount: n => (n > 0 ? `删除 (${n})` : '删除'),
      confirmSingleTitle: name => `删除“${name}”？`,
      confirmMultiTitle: n => `删除已选的 ${n} 个对话？`,
      andMore: n => `等共 ${n} 个对话`,
      confirmBody: '该对话及其聊天记录将被永久删除，此操作无法撤销。',
      confirmDelete: '删除',
      deleting: '正在删除…',
      deletedToast: n => (n === 1 ? '已删除对话' : `已删除 ${n} 个对话`),
      partialToast: (deleted, refused) => `已删除 ${deleted} 个对话，${refused} 个未能删除`,
      deleteFailed: '删除失败，请稍后重试。',
      unnamed: '未命名对话',
    },
    en: {
      deleteConv: 'Delete conversation',
      multiSelect: 'Select to delete',
      moreOptions: 'More options',
      cancel: 'Cancel',
      selectAll: 'Select all',
      deselectAll: 'Deselect all',
      selectedCount: n => `${n} selected`,
      deleteCount: n => (n > 0 ? `Delete (${n})` : 'Delete'),
      confirmSingleTitle: name => `Delete “${name}”?`,
      confirmMultiTitle: n => `Delete ${n} conversations?`,
      andMore: n => `and ${n} more`,
      confirmBody: 'Conversations and their chat history will be permanently deleted. This cannot be undone.',
      confirmDelete: 'Delete',
      deleting: 'Deleting…',
      deletedToast: n => (n === 1 ? 'Conversation deleted' : `Deleted ${n} conversations`),
      partialToast: (deleted, refused) => `Deleted ${deleted}; ${refused} could not be deleted`,
      deleteFailed: 'Could not delete. Please try again.',
      unnamed: 'Untitled conversation',
    },
  };

  function isZhLocale(locale) {
    const raw = String(locale || (typeof document !== 'undefined' ? document.documentElement?.lang : '') || '').toLowerCase();
    return raw.startsWith('zh');
  }

  function stringsFor(locale) {
    return isZhLocale(locale) ? STRINGS.zh : STRINGS.en;
  }

  function normalizeIds(rawIds) {
    if (!Array.isArray(rawIds)) return [];
    const seen = new Set();
    const out = [];
    for (const item of rawIds) {
      if (typeof item !== 'string') continue;
      const trimmed = item.trim();
      if (!trimmed || trimmed.length > 128 || seen.has(trimmed)) continue;
      seen.add(trimmed);
      out.push(trimmed);
      if (out.length >= MAX_BATCH) break;
    }
    return out;
  }

  function extractRowInfo(row, fallbackName = '') {
    if (!row) return null;
    const rawId = row.dataset?.agentId ?? row.getAttribute?.('data-agent-id') ?? '';
    const id = typeof rawId === 'string' ? rawId.trim() : '';
    if (!id) return null;
    const nameEl = row.querySelector?.('.sand-agent-item__name, .sand-agent-item__caption');
    const rawName = (nameEl?.textContent || row.getAttribute?.('aria-label') || row.textContent || fallbackName || '').trim();
    const name = rawName.replace(/\s+/g, ' ').trim();
    return { id, name };
  }

  function computeRangeSelection(orderedIds, anchorId, targetId, currentSelected, selectValue) {
    const next = new Set(currentSelected || []);
    if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
      if (targetId) {
        if (selectValue) next.add(targetId);
        else next.delete(targetId);
      }
      return next;
    }
    const a = orderedIds.indexOf(anchorId);
    const b = orderedIds.indexOf(targetId);
    if (a < 0 || b < 0) {
      if (targetId) {
        if (selectValue) next.add(targetId);
        else next.delete(targetId);
      }
      return next;
    }
    const start = Math.min(a, b);
    const end = Math.max(a, b);
    for (let i = start; i <= end; i += 1) {
      const id = orderedIds[i];
      if (!id) continue;
      if (selectValue) next.add(id);
      else next.delete(id);
    }
    return next;
  }

  function buildConfirmCopy(items, locale) {
    const s = stringsFor(locale);
    const list = (Array.isArray(items) ? items : []).filter(Boolean);
    if (list.length <= 1) {
      const name = (list[0]?.name || '').trim() || s.unnamed;
      return {
        title: s.confirmSingleTitle(name),
        previewNames: [],
        extraText: '',
        body: s.confirmBody,
        confirmLabel: s.confirmDelete,
      };
    }
    const maxPreview = 5;
    const previewNames = list.slice(0, maxPreview).map(item => (item.name || '').trim() || s.unnamed);
    const remaining = list.length - previewNames.length;
    return {
      title: s.confirmMultiTitle(list.length),
      previewNames,
      extraText: remaining > 0 ? s.andMore(list.length) : '',
      body: s.confirmBody,
      confirmLabel: s.confirmDelete,
    };
  }

  function ensureStyle(doc) {
    if (!doc || !doc.head || doc.getElementById?.(STYLE_ID)) return;
    const style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      .sand-agents-sidebar .sand-agent-item {
        -webkit-touch-callout: none;
        user-select: none;
      }
      html.${SELECT_MODE_CLASS} .sand-agents-sidebar {
        display: flex !important;
        flex-direction: column !important;
      }
      .rokbot-conv-check {
        display: none;
        flex: 0 0 auto;
        width: 20px;
        height: 20px;
        border-radius: 999px;
        border: 1.75px solid var(--sand-text-secondary, rgba(113, 113, 122, 0.55));
        background: transparent;
        color: #ffffff;
        align-items: center;
        justify-content: center;
        margin-right: 10px;
        box-sizing: border-box;
        transition: background-color 140ms ease, border-color 140ms ease, transform 120ms ease;
      }
      .rokbot-conv-check svg {
        opacity: 0;
        transform: scale(0.75);
        transition: opacity 120ms ease, transform 120ms ease;
      }
      html.${SELECT_MODE_CLASS} .sand-agents-sidebar .sand-agent-item .rokbot-conv-check {
        display: inline-flex;
      }
      .sand-pinned-grid .sand-agent-item {
        position: relative;
      }
      html.${SELECT_MODE_CLASS} .sand-pinned-grid .sand-agent-item .rokbot-conv-check {
        position: absolute;
        top: 6px;
        right: 6px;
        margin-right: 0;
        z-index: 3;
        background: var(--sand-surface-primary, rgba(255, 255, 255, 0.92));
      }
      html.${SELECT_MODE_CLASS} .sand-agents-sidebar .sand-agent-item[data-rokbot-conv-selected="true"] .rokbot-conv-check {
        background: #e5484d;
        border-color: #e5484d;
      }
      html.${SELECT_MODE_CLASS} .sand-agents-sidebar .sand-agent-item[data-rokbot-conv-selected="true"] .rokbot-conv-check svg {
        opacity: 1;
        transform: scale(1);
      }
      html.${SELECT_MODE_CLASS} .sand-agents-sidebar .sand-agent-item[data-rokbot-conv-selected="true"] {
        background: color-mix(in srgb, #e5484d 10%, transparent) !important;
      }
      .rokbot-conv-bar {
        position: sticky;
        bottom: 0;
        z-index: 40;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 10px 12px calc(10px + env(safe-area-inset-bottom, 0px));
        background: var(--sand-surface-primary, #ffffff);
        border-top: 1px solid var(--sand-border-subtle, rgba(0, 0, 0, 0.08));
        box-shadow: 0 -6px 20px rgba(0, 0, 0, 0.08);
        color: var(--sand-text-primary, #18181b);
        font-size: 13px;
      }
      .rokbot-conv-bar__meta {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
      }
      .rokbot-conv-bar__count {
        font-weight: 600;
        white-space: nowrap;
      }
      .rokbot-conv-bar__actions {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
      }
      .rokbot-conv-bar__btn {
        appearance: none;
        border: 1px solid var(--sand-border-subtle, rgba(0, 0, 0, 0.12));
        background: transparent;
        color: var(--sand-text-primary, #18181b);
        border-radius: 999px;
        padding: 6px 11px;
        font-size: 12.5px;
        font-weight: 500;
        cursor: pointer;
        white-space: nowrap;
      }
      .rokbot-conv-bar__btn:hover {
        background: var(--sand-surface-hover, rgba(0, 0, 0, 0.05));
      }
      .rokbot-conv-bar__btn--danger {
        background: #e5484d;
        border-color: #e5484d;
        color: #ffffff;
        font-weight: 600;
      }
      .rokbot-conv-bar__btn--danger:hover:not(:disabled) {
        background: #dc3b42;
      }
      .rokbot-conv-bar__btn:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }
      .rokbot-conv-menu-backdrop {
        position: fixed;
        inset: 0;
        z-index: 2147483100;
        background: transparent;
      }
      .rokbot-conv-menu-backdrop[data-sheet="true"] {
        background: rgba(0, 0, 0, 0.42);
        display: flex;
        align-items: flex-end;
        justify-content: center;
      }
      .rokbot-conv-menu {
        position: fixed;
        min-width: 210px;
        max-width: min(300px, calc(100vw - 24px));
        background: var(--sand-surface-elevated, var(--sand-surface-primary, #ffffff));
        color: var(--sand-text-primary, #18181b);
        border: 1px solid var(--sand-border-subtle, rgba(0, 0, 0, 0.1));
        border-radius: 14px;
        box-shadow: 0 12px 36px rgba(0, 0, 0, 0.22);
        padding: 6px;
        box-sizing: border-box;
      }
      .rokbot-conv-menu-backdrop[data-sheet="true"] .rokbot-conv-menu {
        position: relative;
        width: 100%;
        max-width: 480px;
        border-radius: 20px 20px 0 0;
        padding: 10px 14px calc(16px + env(safe-area-inset-bottom, 0px));
        border-left: none;
        border-right: none;
        border-bottom: none;
      }
      .rokbot-conv-menu__handle {
        width: 36px;
        height: 4px;
        border-radius: 999px;
        background: var(--sand-border-subtle, rgba(128, 128, 128, 0.35));
        margin: 2px auto 10px;
      }
      .rokbot-conv-menu__title {
        font-size: 12px;
        font-weight: 600;
        color: var(--sand-text-secondary, #71717a);
        padding: 6px 10px 6px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .rokbot-conv-menu__item {
        width: 100%;
        display: flex;
        align-items: center;
        gap: 10px;
        appearance: none;
        border: none;
        background: transparent;
        color: inherit;
        font-size: 14px;
        font-weight: 500;
        text-align: left;
        padding: 10px 10px;
        border-radius: 10px;
        cursor: pointer;
      }
      .rokbot-conv-menu__item:hover {
        background: var(--sand-surface-hover, rgba(128, 128, 128, 0.12));
      }
      .rokbot-conv-menu__item--danger {
        color: #e5484d;
      }
      .rokbot-conv-menu__item--cancel {
        justify-content: center;
        margin-top: 6px;
        border-top: 1px solid var(--sand-border-subtle, rgba(128, 128, 128, 0.16));
        border-radius: 0;
        padding-top: 12px;
        font-weight: 600;
      }
      .rokbot-conv-modal-backdrop {
        position: fixed;
        inset: 0;
        z-index: 2147483200;
        background: rgba(0, 0, 0, 0.48);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 20px;
      }
      .rokbot-conv-modal {
        width: 100%;
        max-width: 380px;
        background: var(--sand-surface-elevated, var(--sand-surface-primary, #ffffff));
        color: var(--sand-text-primary, #18181b);
        border: 1px solid var(--sand-border-subtle, rgba(0, 0, 0, 0.1));
        border-radius: 18px;
        padding: 20px;
        box-shadow: 0 20px 50px rgba(0, 0, 0, 0.28);
        box-sizing: border-box;
      }
      .rokbot-conv-modal__title {
        margin: 0 0 8px;
        font-size: 17px;
        font-weight: 650;
        line-height: 1.35;
      }
      .rokbot-conv-modal__list {
        margin: 8px 0;
        padding: 8px 10px;
        border-radius: 10px;
        background: var(--sand-surface-hover, rgba(128, 128, 128, 0.1));
        font-size: 13px;
        line-height: 1.45;
        max-height: 132px;
        overflow-y: auto;
      }
      .rokbot-conv-modal__list div {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .rokbot-conv-modal__body {
        margin: 0 0 14px;
        font-size: 13.5px;
        line-height: 1.5;
        color: var(--sand-text-secondary, #71717a);
      }
      .rokbot-conv-modal__error {
        margin: 0 0 12px;
        font-size: 13px;
        color: #e5484d;
      }
      .rokbot-conv-modal__actions {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
      }
      .rokbot-conv-modal__btn {
        appearance: none;
        border: 1px solid var(--sand-border-subtle, rgba(128, 128, 128, 0.24));
        background: transparent;
        color: inherit;
        border-radius: 10px;
        padding: 8px 15px;
        font-size: 14px;
        font-weight: 500;
        cursor: pointer;
      }
      .rokbot-conv-modal__btn--danger {
        background: #e5484d;
        border-color: #e5484d;
        color: #ffffff;
        font-weight: 600;
      }
      .rokbot-conv-modal__btn:disabled {
        opacity: 0.55;
        cursor: not-allowed;
      }
      .rokbot-conv-toast {
        position: fixed;
        left: 50%;
        bottom: calc(28px + env(safe-area-inset-bottom, 0px));
        transform: translateX(-50%);
        z-index: 2147483300;
        background: rgba(24, 24, 27, 0.92);
        color: #ffffff;
        padding: 9px 16px;
        border-radius: 999px;
        font-size: 13.5px;
        font-weight: 500;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.24);
        pointer-events: none;
      }
      @media (prefers-color-scheme: dark) {
        .rokbot-conv-bar {
          background: var(--sand-surface-primary, #18181b);
          border-top-color: var(--sand-border-subtle, rgba(255, 255, 255, 0.1));
          color: var(--sand-text-primary, #f4f4f5);
        }
        .rokbot-conv-bar__btn, .rokbot-conv-modal__btn {
          border-color: var(--sand-border-subtle, rgba(255, 255, 255, 0.16));
          color: var(--sand-text-primary, #f4f4f5);
        }
        .rokbot-conv-menu, .rokbot-conv-modal {
          background: var(--sand-surface-elevated, #222226);
          border-color: var(--sand-border-subtle, rgba(255, 255, 255, 0.12));
          color: var(--sand-text-primary, #f4f4f5);
        }
      }
      [data-theme="dark"] .rokbot-conv-bar,
      .dark .rokbot-conv-bar {
        background: var(--sand-surface-primary, #18181b);
        border-top-color: var(--sand-border-subtle, rgba(255, 255, 255, 0.1));
        color: var(--sand-text-primary, #f4f4f5);
      }
      [data-theme="dark"] .rokbot-conv-bar__btn,
      [data-theme="dark"] .rokbot-conv-modal__btn,
      .dark .rokbot-conv-bar__btn,
      .dark .rokbot-conv-modal__btn {
        border-color: var(--sand-border-subtle, rgba(255, 255, 255, 0.16));
        color: var(--sand-text-primary, #f4f4f5);
      }
      [data-theme="dark"] .rokbot-conv-menu,
      [data-theme="dark"] .rokbot-conv-modal,
      .dark .rokbot-conv-menu,
      .dark .rokbot-conv-modal {
        background: var(--sand-surface-elevated, #222226);
        border-color: var(--sand-border-subtle, rgba(255, 255, 255, 0.12));
        color: var(--sand-text-primary, #f4f4f5);
      }
      [data-rokbot-conv-menu-sep="1"] {
        height: 1px;
        margin: 4px 6px;
        background: var(--sand-border-subtle, rgba(128, 128, 128, 0.2));
      }
      [data-rokbot-conv-menu-item="1"] {
        display: flex;
        align-items: center;
        gap: 8px;
        width: 100%;
        padding: 7px 10px;
        border: none;
        border-radius: 7px;
        background: transparent;
        color: inherit;
        font-size: 13px;
        text-align: left;
        cursor: pointer;
      }
      [data-rokbot-conv-menu-item="1"]:hover {
        background: var(--sand-surface-hover, rgba(128, 128, 128, 0.14));
      }
      [data-rokbot-conv-menu-item="1"][data-danger="true"] {
        color: #e5484d;
      }
    `;
    doc.head.appendChild(style);
  }

  function installConversationDelete({
    document: doc,
    window: win,
    locale,
    deleteAgents,
    onDeleted,
  } = {}) {
    if (!doc || !win) return null;
    if (win.__rokbotConversationDeleteInstalled) {
      return win.__rokbotConversationDelete || null;
    }
    win.__rokbotConversationDeleteInstalled = true;
    ensureStyle(doc);

    let selectMode = false;
    let selectedIds = new Set();
    const selectedNames = new Map();
    let lastToggledId = null;
    let suppressClickUntil = 0;
    let longPressTimer = 0;
    let longPressResetTimer = 0;
    let activePointer = null;
    let menuBackdrop = null;
    let modalBackdrop = null;
    let barEl = null;
    let toastEl = null;
    let toastTimer = 0;
    let sidebarObserver = null;
    let menuObserver = null;
    let menuObserverTimer = 0;
    const syntheticEvents = typeof WeakSet === 'function' ? new WeakSet() : null;

    const getLocale = () => locale || doc.documentElement?.lang || '';
    const isPhoneLayout = () => Boolean(
      doc.documentElement?.classList?.contains('rokbot-phone')
      || (typeof win.innerWidth === 'number' && win.innerWidth > 0 && win.innerWidth <= 640)
    );
    const getSidebar = () => doc.querySelector?.('.sand-agents-sidebar') || null;
    const getSidebarRows = () => {
      const sb = getSidebar();
      return sb ? [...sb.querySelectorAll('.sand-agent-item[data-agent-id]')] : [];
    };

    function showToast(message) {
      if (!message || !doc.body) return;
      if (toastTimer) { win.clearTimeout(toastTimer); toastTimer = 0; }
      toastEl?.remove?.();
      toastEl = doc.createElement('div');
      toastEl.className = 'rokbot-conv-toast';
      toastEl.setAttribute('role', 'status');
      toastEl.textContent = message;
      doc.body.appendChild(toastEl);
      toastTimer = win.setTimeout(() => {
        toastEl?.remove?.();
        toastEl = null;
        toastTimer = 0;
      }, 2600);
    }

    function closeMenu() {
      if (menuBackdrop) {
        menuBackdrop.remove?.();
        menuBackdrop = null;
      }
    }

    function closeModal() {
      if (modalBackdrop) {
        modalBackdrop.remove?.();
        modalBackdrop = null;
      }
    }

    function ensureBar() {
      const sb = getSidebar();
      if (!sb) return null;
      if (barEl && barEl.parentElement === sb) return barEl;
      barEl?.remove?.();
      const s = stringsFor(getLocale());
      barEl = doc.createElement('div');
      barEl.className = 'rokbot-conv-bar';
      barEl.setAttribute('data-rokbot-conv-bar', '1');

      const meta = doc.createElement('div');
      meta.className = 'rokbot-conv-bar__meta';
      const countEl = doc.createElement('span');
      countEl.className = 'rokbot-conv-bar__count';
      meta.appendChild(countEl);

      const actions = doc.createElement('div');
      actions.className = 'rokbot-conv-bar__actions';

      const selectAllBtn = doc.createElement('button');
      selectAllBtn.type = 'button';
      selectAllBtn.className = 'rokbot-conv-bar__btn';
      selectAllBtn.setAttribute('data-conv-bar', 'select-all');
      selectAllBtn.textContent = s.selectAll;
      selectAllBtn.addEventListener('click', () => {
        const rows = getSidebarRows();
        const visibleIds = rows.map(r => extractRowInfo(r)?.id).filter(Boolean);
        const allSelected = visibleIds.length > 0 && visibleIds.every(id => selectedIds.has(id));
        if (allSelected) {
          for (const id of visibleIds) selectedIds.delete(id);
        } else {
          for (const row of rows) {
            const info = extractRowInfo(row);
            if (!info) continue;
            selectedIds.add(info.id);
            if (info.name) selectedNames.set(info.id, info.name);
          }
        }
        syncSidebarRows();
      });

      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'rokbot-conv-bar__btn';
      cancelBtn.setAttribute('data-conv-bar', 'cancel');
      cancelBtn.textContent = s.cancel;
      cancelBtn.addEventListener('click', () => exitSelectMode());

      const deleteBtn = doc.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'rokbot-conv-bar__btn rokbot-conv-bar__btn--danger';
      deleteBtn.setAttribute('data-conv-bar', 'delete');
      deleteBtn.textContent = s.deleteCount(selectedIds.size);
      deleteBtn.addEventListener('click', () => {
        const ids = normalizeIds([...selectedIds]);
        if (!ids.length) return;
        const items = ids.map(id => ({ id, name: selectedNames.get(id) || '' }));
        openConfirmModal(items);
      });

      actions.append(selectAllBtn, cancelBtn, deleteBtn);
      barEl.append(meta, actions);
      sb.appendChild(barEl);
      return barEl;
    }

    function syncSidebarRows() {
      const sb = getSidebar();
      if (!selectMode) {
        doc.documentElement?.classList?.remove?.(SELECT_MODE_CLASS);
        sb?.classList?.remove?.(SELECT_MODE_CLASS);
        barEl?.remove?.();
        barEl = null;
        if (sb) {
          for (const row of sb.querySelectorAll('.sand-agent-item[data-rokbot-conv-selected]')) {
            row.removeAttribute('data-rokbot-conv-selected');
          }
        }
        return;
      }

      doc.documentElement?.classList?.add?.(SELECT_MODE_CLASS);
      sb?.classList?.add?.(SELECT_MODE_CLASS);
      const rows = getSidebarRows();
      const visibleIds = [];
      for (const row of rows) {
        const info = extractRowInfo(row);
        if (!info) continue;
        visibleIds.push(info.id);
        if (info.name) selectedNames.set(info.id, info.name);
        let check = row.querySelector?.('.rokbot-conv-check');
        if (!check) {
          check = doc.createElement('span');
          check.className = 'rokbot-conv-check';
          check.setAttribute('aria-hidden', 'true');
          check.innerHTML = ICON_CHECK;
          if (typeof row.prepend === 'function') row.prepend(check);
          else if (row.firstChild) row.insertBefore(check, row.firstChild);
          else row.appendChild(check);
        }
        const checked = selectedIds.has(info.id);
        row.setAttribute('data-rokbot-conv-selected', checked ? 'true' : 'false');
        row.setAttribute('aria-selected', checked ? 'true' : 'false');
      }

      const bar = ensureBar();
      if (bar) {
        const s = stringsFor(getLocale());
        const countEl = bar.querySelector('.rokbot-conv-bar__count');
        const selectAllBtn = bar.querySelector('[data-conv-bar="select-all"]');
        const deleteBtn = bar.querySelector('[data-conv-bar="delete"]');
        if (countEl) countEl.textContent = s.selectedCount(selectedIds.size);
        const allSelected = visibleIds.length > 0 && visibleIds.every(id => selectedIds.has(id));
        if (selectAllBtn) selectAllBtn.textContent = allSelected ? s.deselectAll : s.selectAll;
        if (deleteBtn) {
          deleteBtn.textContent = s.deleteCount(selectedIds.size);
          deleteBtn.disabled = selectedIds.size === 0;
        }
      }
    }

    function startSidebarObserver() {
      if (sidebarObserver || typeof MutationObserver !== 'function') return;
      const sb = getSidebar();
      if (!sb) return;
      sidebarObserver = new MutationObserver(() => {
        if (selectMode) syncSidebarRows();
      });
      sidebarObserver.observe(sb, { childList: true, subtree: true });
    }

    function stopSidebarObserver() {
      if (sidebarObserver) {
        sidebarObserver.disconnect();
        sidebarObserver = null;
      }
    }

    function enterSelectMode(initialId, initialName) {
      closeMenu();
      suppressClickUntil = 0;
      doc.documentElement?.removeAttribute?.(LONG_PRESS_ATTR);
      selectMode = true;
      selectedIds = new Set();
      if (typeof initialId === 'string' && initialId.trim()) {
        const id = initialId.trim();
        selectedIds.add(id);
        lastToggledId = id;
        if (initialName) selectedNames.set(id, initialName);
      } else {
        lastToggledId = null;
      }
      startSidebarObserver();
      syncSidebarRows();
    }

    function exitSelectMode() {
      if (!selectMode) return;
      selectMode = false;
      selectedIds.clear();
      lastToggledId = null;
      stopSidebarObserver();
      syncSidebarRows();
    }

    function openConfirmModal(items) {
      closeMenu();
      closeModal();
      suppressClickUntil = 0;
      doc.documentElement?.removeAttribute?.(LONG_PRESS_ATTR);
      const s = stringsFor(getLocale());
      const list = (Array.isArray(items) ? items : []).filter(item => item && item.id);
      const ids = normalizeIds(list.map(item => item.id));
      if (!ids.length || !doc.body) return;
      const copy = buildConfirmCopy(list, getLocale());

      modalBackdrop = doc.createElement('div');
      modalBackdrop.className = 'rokbot-conv-modal-backdrop';
      modalBackdrop.addEventListener('click', event => {
        if (event.target === modalBackdrop && !confirmBtn.disabled) closeModal();
      });

      const dialog = doc.createElement('div');
      dialog.className = 'rokbot-conv-modal';
      dialog.setAttribute('role', 'alertdialog');
      dialog.setAttribute('aria-modal', 'true');

      const titleEl = doc.createElement('h3');
      titleEl.className = 'rokbot-conv-modal__title';
      titleEl.textContent = copy.title;
      dialog.appendChild(titleEl);

      if (copy.previewNames.length > 0) {
        const listEl = doc.createElement('div');
        listEl.className = 'rokbot-conv-modal__list';
        for (const name of copy.previewNames) {
          const line = doc.createElement('div');
          line.textContent = `• ${name}`;
          listEl.appendChild(line);
        }
        if (copy.extraText) {
          const more = doc.createElement('div');
          more.textContent = copy.extraText;
          listEl.appendChild(more);
        }
        dialog.appendChild(listEl);
      }

      const bodyEl = doc.createElement('p');
      bodyEl.className = 'rokbot-conv-modal__body';
      bodyEl.textContent = copy.body;
      dialog.appendChild(bodyEl);

      const errorEl = doc.createElement('p');
      errorEl.className = 'rokbot-conv-modal__error';
      errorEl.hidden = true;
      dialog.appendChild(errorEl);

      const actionsEl = doc.createElement('div');
      actionsEl.className = 'rokbot-conv-modal__actions';

      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'rokbot-conv-modal__btn';
      cancelBtn.textContent = s.cancel;
      cancelBtn.addEventListener('click', () => {
        if (!confirmBtn.disabled) closeModal();
      });

      const confirmBtn = doc.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'rokbot-conv-modal__btn rokbot-conv-modal__btn--danger';
      confirmBtn.setAttribute('data-conv-confirm', 'delete');
      confirmBtn.textContent = copy.confirmLabel;
      confirmBtn.addEventListener('click', async () => {
        if (typeof deleteAgents !== 'function') return;
        confirmBtn.disabled = true;
        cancelBtn.disabled = true;
        confirmBtn.textContent = s.deleting;
        errorEl.hidden = true;
        try {
          const res = await deleteAgents(ids);
          const deletedIds = Array.isArray(res?.deletedIds) ? normalizeIds(res.deletedIds) : ids;
          const refusedCount = Array.isArray(res?.refusedIds) ? res.refusedIds.length : 0;
          closeModal();
          exitSelectMode();
          if (typeof onDeleted === 'function') {
            try { onDeleted(deletedIds, res); } catch {}
          }
          if (refusedCount > 0) {
            showToast(s.partialToast(deletedIds.length, refusedCount));
          } else {
            showToast(s.deletedToast(deletedIds.length || ids.length));
          }
        } catch (err) {
          confirmBtn.disabled = false;
          cancelBtn.disabled = false;
          confirmBtn.textContent = copy.confirmLabel;
          errorEl.textContent = (err && typeof err.message === 'string' && err.message.trim()) || s.deleteFailed;
          errorEl.hidden = false;
        }
      });

      actionsEl.append(cancelBtn, confirmBtn);
      dialog.appendChild(actionsEl);
      modalBackdrop.appendChild(dialog);
      doc.body.appendChild(modalBackdrop);
    }

    function openRowMenu({ id, name, row, x = 0, y = 0 } = {}) {
      if (!id || !doc.body) return;
      closeMenu();
      const s = stringsFor(getLocale());
      const sheet = isPhoneLayout();
      if (name) selectedNames.set(id, name);

      menuBackdrop = doc.createElement('div');
      menuBackdrop.className = 'rokbot-conv-menu-backdrop';
      menuBackdrop.setAttribute('data-sheet', sheet ? 'true' : 'false');
      menuBackdrop.addEventListener('click', event => {
        if (event.target === menuBackdrop) closeMenu();
      });

      const menu = doc.createElement('div');
      menu.className = 'rokbot-conv-menu';
      menu.setAttribute('role', 'menu');

      if (sheet) {
        const handle = doc.createElement('div');
        handle.className = 'rokbot-conv-menu__handle';
        menu.appendChild(handle);
      }

      const titleEl = doc.createElement('div');
      titleEl.className = 'rokbot-conv-menu__title';
      titleEl.textContent = name || s.unnamed;
      menu.appendChild(titleEl);

      const mkItem = ({ icon, label, danger = false, action, onClick }) => {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = `rokbot-conv-menu__item${danger ? ' rokbot-conv-menu__item--danger' : ''}`;
        btn.setAttribute('role', 'menuitem');
        btn.setAttribute('data-conv-action', action);
        btn.innerHTML = `${icon}<span></span>`;
        const span = btn.querySelector('span');
        if (span) span.textContent = label;
        btn.addEventListener('click', onClick);
        return btn;
      };

      menu.appendChild(mkItem({
        icon: ICON_TRASH,
        label: s.deleteConv,
        danger: true,
        action: 'delete',
        onClick: () => openConfirmModal([{ id, name }]),
      }));

      menu.appendChild(mkItem({
        icon: ICON_MULTI,
        label: s.multiSelect,
        action: 'multi',
        onClick: () => enterSelectMode(id, name),
      }));

      if (row && typeof win.MouseEvent === 'function') {
        menu.appendChild(mkItem({
          icon: ICON_MORE,
          label: s.moreOptions,
          action: 'more',
          onClick: () => {
            closeMenu();
            const ev = new win.MouseEvent('contextmenu', {
              bubbles: true,
              cancelable: true,
              button: 2,
              buttons: 2,
              clientX: x || 0,
              clientY: y || 0,
              view: win,
            });
            syntheticEvents?.add(ev);
            row.dispatchEvent(ev);
          },
        }));
      }

      if (sheet) {
        const cancelBtn = doc.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'rokbot-conv-menu__item rokbot-conv-menu__item--cancel';
        cancelBtn.textContent = s.cancel;
        cancelBtn.addEventListener('click', () => closeMenu());
        menu.appendChild(cancelBtn);
      }

      menuBackdrop.appendChild(menu);
      doc.body.appendChild(menuBackdrop);

      if (!sheet && menu.style) {
        const vw = Math.max(240, Number(win.innerWidth) || 800);
        const vh = Math.max(240, Number(win.innerHeight) || 600);
        const rect = typeof menu.getBoundingClientRect === 'function' ? menu.getBoundingClientRect() : { width: 220, height: 180 };
        const mw = rect.width || 220;
        const mh = rect.height || 180;
        const left = Math.max(12, Math.min(vw - mw - 12, (Number(x) || 24)));
        const top = Math.max(12, Math.min(vh - mh - 12, (Number(y) || 24)));
        menu.style.left = `${Math.round(left)}px`;
        menu.style.top = `${Math.round(top)}px`;
      }
    }

    function cancelLongPress() {
      if (longPressTimer) {
        win.clearTimeout(longPressTimer);
        longPressTimer = 0;
      }
      activePointer = null;
    }

    function scheduleLongPress({ row, x, y, pointerId = null, source }) {
      const info = extractRowInfo(row);
      if (!info) return;
      cancelLongPress();
      activePointer = { row, x, y, pointerId, source };
      longPressTimer = win.setTimeout(() => {
        longPressTimer = 0;
        const ptr = activePointer;
        activePointer = null;
        if (!ptr || (row.isConnected === false)) return;
        suppressClickUntil = Date.now() + 650;
        doc.documentElement?.setAttribute?.(LONG_PRESS_ATTR, '1');
        if (longPressResetTimer) win.clearTimeout(longPressResetTimer);
        longPressResetTimer = win.setTimeout(() => {
          doc.documentElement?.removeAttribute?.(LONG_PRESS_ATTR);
          longPressResetTimer = 0;
        }, 650);
        try { win.navigator?.vibrate?.(10); } catch {}
        openRowMenu({ id: info.id, name: info.name, row, x: ptr.x, y: ptr.y });
      }, LONG_PRESS_MS);
    }

    function findSidebarRow(target) {
      if (!target || typeof target.closest !== 'function') return null;
      if (target.closest('button, a, input, textarea, [role="menu"], [role="dialog"], [role="alertdialog"], .rokbot-conv-bar, .rokbot-conv-menu, .rokbot-conv-modal')) {
        // Note: `.sand-agent-item` itself might be a `<button>` or `[role="button"]`, so only bail if a *descendant* button inside the row was pressed.
        const row = target.closest('.sand-agents-sidebar .sand-agent-item[data-agent-id]');
        if (!row) return null;
        const interactive = target.closest('button, a, input, textarea');
        if (interactive && interactive !== row && row.contains(interactive)) return null;
        return row;
      }
      return target.closest('.sand-agents-sidebar .sand-agent-item[data-agent-id]');
    }

    function injectIntoOfficialContextMenu(info) {
      if (menuObserver) { menuObserver.disconnect(); menuObserver = null; }
      if (menuObserverTimer) { win.clearTimeout(menuObserverTimer); menuObserverTimer = 0; }
      const s = stringsFor(getLocale());

      const tryInject = () => {
        const popups = [...(doc.querySelectorAll?.('[role="menu"], [data-component="menu-popup"]') || [])]
          .filter(el => !el.classList?.contains('rokbot-conv-menu') && el.isConnected !== false);
        const targetMenu = popups[popups.length - 1];
        if (!targetMenu) return false;
        if (targetMenu.querySelector?.('[data-rokbot-conv-menu-item="1"]')) return true;

        const sep = doc.createElement('div');
        sep.setAttribute('data-rokbot-conv-menu-sep', '1');
        sep.setAttribute('role', 'separator');

        const closeOfficial = () => {
          if (typeof win.KeyboardEvent === 'function') {
            targetMenu.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
          }
          doc.dispatchEvent?.(new (win.KeyboardEvent || win.Event)('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
        };

        const delItem = doc.createElement('button');
        delItem.type = 'button';
        delItem.setAttribute('role', 'menuitem');
        delItem.setAttribute('data-rokbot-conv-menu-item', '1');
        delItem.setAttribute('data-danger', 'true');
        delItem.setAttribute('data-conv-action', 'delete');
        delItem.innerHTML = `${ICON_TRASH}<span></span>`;
        delItem.querySelector('span').textContent = s.deleteConv;
        delItem.addEventListener('click', () => {
          closeOfficial();
          openConfirmModal([{ id: info.id, name: info.name }]);
        });

        const multiItem = doc.createElement('button');
        multiItem.type = 'button';
        multiItem.setAttribute('role', 'menuitem');
        multiItem.setAttribute('data-rokbot-conv-menu-item', '1');
        multiItem.setAttribute('data-conv-action', 'multi');
        multiItem.innerHTML = `${ICON_MULTI}<span></span>`;
        multiItem.querySelector('span').textContent = s.multiSelect;
        multiItem.addEventListener('click', () => {
          closeOfficial();
          enterSelectMode(info.id, info.name);
        });

        targetMenu.append(sep, delItem, multiItem);
        return true;
      };

      if (tryInject()) return;
      if (typeof MutationObserver === 'function' && doc.body) {
        menuObserver = new MutationObserver(() => {
          if (tryInject()) {
            menuObserver.disconnect();
            menuObserver = null;
            if (menuObserverTimer) { win.clearTimeout(menuObserverTimer); menuObserverTimer = 0; }
          }
        });
        menuObserver.observe(doc.body, { childList: true, subtree: true });
        menuObserverTimer = win.setTimeout(() => {
          menuObserver?.disconnect();
          menuObserver = null;
          menuObserverTimer = 0;
        }, 400);
      }
    }

    doc.addEventListener('pointerdown', event => {
      if (selectMode || menuBackdrop || modalBackdrop) return;
      if (event.button != null && event.button !== 0 && event.pointerType !== 'touch') return;
      const row = findSidebarRow(event.target);
      if (!row) return;
      scheduleLongPress({
        row,
        x: Number(event.clientX) || 0,
        y: Number(event.clientY) || 0,
        pointerId: event.pointerId ?? null,
        source: 'pointer',
      });
    }, true);

    doc.addEventListener('pointermove', event => {
      if (!activePointer || activePointer.source !== 'pointer') return;
      if (activePointer.pointerId != null && event.pointerId != null && event.pointerId !== activePointer.pointerId) return;
      const dx = (Number(event.clientX) || 0) - activePointer.x;
      const dy = (Number(event.clientY) || 0) - activePointer.y;
      if (Math.hypot(dx, dy) > MOVE_CANCEL_PX) cancelLongPress();
    }, true);

    doc.addEventListener('pointerup', event => {
      if (activePointer?.source === 'pointer') cancelLongPress();
    }, true);

    doc.addEventListener('pointercancel', () => {
      if (activePointer?.source === 'pointer') cancelLongPress();
    }, true);

    doc.addEventListener('touchstart', event => {
      if (selectMode || menuBackdrop || modalBackdrop) return;
      if (!event.touches || event.touches.length !== 1) { cancelLongPress(); return; }
      if (activePointer?.source === 'pointer') return;
      const row = findSidebarRow(event.target);
      if (!row) return;
      const touch = event.touches[0];
      scheduleLongPress({
        row,
        x: Number(touch.clientX) || 0,
        y: Number(touch.clientY) || 0,
        source: 'touch',
      });
    }, { passive: true, capture: true });

    doc.addEventListener('touchmove', event => {
      if (!activePointer || activePointer.source !== 'touch') return;
      if (!event.touches || event.touches.length !== 1) { cancelLongPress(); return; }
      const touch = event.touches[0];
      const dx = (Number(touch.clientX) || 0) - activePointer.x;
      const dy = (Number(touch.clientY) || 0) - activePointer.y;
      if (Math.hypot(dx, dy) > MOVE_CANCEL_PX) cancelLongPress();
    }, { passive: true, capture: true });

    doc.addEventListener('touchend', () => {
      if (activePointer?.source === 'touch') cancelLongPress();
    }, { passive: true, capture: true });

    doc.addEventListener('touchcancel', () => {
      if (activePointer?.source === 'touch') cancelLongPress();
    }, { passive: true, capture: true });

    doc.addEventListener('scroll', () => cancelLongPress(), { passive: true, capture: true });

    doc.addEventListener('contextmenu', event => {
      if (selectMode || syntheticEvents?.has(event)) return;
      const row = findSidebarRow(event.target);
      if (!row) return;
      const info = extractRowInfo(row);
      if (!info) return;
      injectIntoOfficialContextMenu(info);
    }, true);

    doc.addEventListener('click', event => {
      const target = event.target;
      const row = target && typeof target.closest === 'function'
        ? target.closest('.sand-agents-sidebar .sand-agent-item[data-agent-id]')
        : null;
      if (!row) return;

      if (Date.now() < suppressClickUntil) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation?.();
        return;
      }

      if (!selectMode) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();

      const info = extractRowInfo(row);
      if (!info) return;
      if (info.name) selectedNames.set(info.id, info.name);

      const willSelect = !selectedIds.has(info.id);
      if (event.shiftKey && lastToggledId) {
        const orderedIds = getSidebarRows().map(r => extractRowInfo(r)?.id).filter(Boolean);
        selectedIds = computeRangeSelection(orderedIds, lastToggledId, info.id, selectedIds, willSelect);
      } else if (willSelect) {
        selectedIds.add(info.id);
      } else {
        selectedIds.delete(info.id);
      }
      lastToggledId = info.id;
      syncSidebarRows();
    }, true);

    doc.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      if (modalBackdrop) {
        const confirmBtn = modalBackdrop.querySelector('[data-conv-confirm="delete"]');
        if (!confirmBtn?.disabled) {
          event.preventDefault();
          event.stopPropagation();
          closeModal();
        }
        return;
      }
      if (menuBackdrop) {
        event.preventDefault();
        event.stopPropagation();
        closeMenu();
        return;
      }
      if (selectMode) {
        event.preventDefault();
        event.stopPropagation();
        exitSelectMode();
      }
    }, true);

    const handle = {
      isActive: () => Boolean(modalBackdrop || menuBackdrop || selectMode),
      isSelectMode: () => selectMode,
      selectedIds: () => [...selectedIds],
      enterSelectMode,
      exitSelectMode,
      openRowMenu,
      handleBack: () => {
        if (modalBackdrop) {
          const confirmBtn = modalBackdrop.querySelector('[data-conv-confirm="delete"]');
          if (!confirmBtn?.disabled) closeModal();
          return true;
        }
        if (menuBackdrop) {
          closeMenu();
          return true;
        }
        if (selectMode) {
          exitSelectMode();
          return true;
        }
        return false;
      },
    };
    win.__rokbotConversationDelete = handle;
    return handle;
  }

  return {
    normalizeIds,
    extractRowInfo,
    computeRangeSelection,
    buildConfirmCopy,
    installConversationDelete,
  };
});
