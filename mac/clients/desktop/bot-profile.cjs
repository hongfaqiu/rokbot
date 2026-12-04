// Bot details page for the Web client and the desktop apps (macOS, Windows, Linux).
//
// On a phone the conversation header opens the Bot details hub (web/client/layout.js, shown as
// `.rokbot-bot-profile` inside `.sand-info-pane`). On a desktop, clicking the Bot name in the
// conversation header (`.sand-chat-header__identity`) opens this matching Bot details page inside
// `.sand-info-pane__inner`, presenting the Android Bot profile fields from existing interfaces:
//   - avatar, name, intro (getAgent / DOM header)
//   - model route & effort (GET /local/model -> botRoutes + defaultRoute)
//   - usage summary (GET /local/usage -> today / 7d tokens & requests)
//   - quick actions (Routines, Library, Computer, Notifications toggle, Bot Settings, Edit)
//
// Clicking a quick action steps aside so the official subpage inside `.sand-info-pane` is shown
// with full native behaviour; clicking Back returns to the Bot details page or closes the pane.
// Pure helpers (modelSummary, usageSummary, formatCount) have no DOM dependency.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root && typeof root === 'object') root.RokBotBotProfile = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const BODY_ATTR = 'data-rokbot-bot-details';
  const ROOT_CLASS = 'rokbot-bot-details';
  const OPEN_CLASS = 'rokbot-bot-details-open';
  const STYLE_ID = 'rokbot-bot-details-style';
  const PHONE_SPLIT_QUERY = '(min-width: 600px)';

  const SVG = (body, { size = 18, width = 1.8 } = {}) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" `
    + `stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  const ICON = {
    back: SVG('<path d="M15 5l-7 7 7 7"/>', { size: 20, width: 2 }),
    edit: SVG('<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/>', { size: 15 }),
    routines: SVG('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
    library: SVG('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
    computer: SVG('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>'),
    notify: SVG('<path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>'),
    model: SVG('<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>'),
    usage: SVG('<path d="M4 19V5"/><path d="M4 19h16"/><path d="M8 15l4-4 3 3 5-6"/>'),
    settings: SVG('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>'),
    chevron: SVG('<path d="M9 6l6 6-6 6"/>', { size: 16, width: 2 }),
  };

  const STRINGS = {
    zh: {
      back: '返回', details: 'Bot 详情', edit: '编辑', intro: '简介', model: '模型',
      usage: '用量', today: '今日', week: '近 7 天', month: '近 30 天', requests: n => `${n} 次请求`,
      tokens: n => `${formatCount(n)} tokens`, idle: '空闲', actions: '快捷操作', routines: '定时任务',
      library: '资料库', computer: '电脑', notify: '通知', settings: 'Bot 设置', share: '分享 Bot',
      noIntro: '还没有简介，点编辑补充这个 Bot 的用途。', notRouted: '跟随默认模型',
      notRoutedWith: name => `跟随默认模型（${name}）`, statusTitle: '模型与状态',
      noUsage: '暂无用量记录', loading: '加载中…', activeCount: n => `${n} 已开启`,
      notifyCaption: 'Bot 完成任务或需要你处理时通知你',
      tasksProactiveTitle: '任务进度与主动互动',
      viewTasks: '查看任务进度',
      tasksCount: n => (n > 0 ? `${n} 个进行中` : '暂无进行中'),
      proactivePersona: '人设适配',
      proactiveMode: '主动模式',
      proactiveStyle: '互动风格',
      proactiveHint: '主动互动提示（可选）',
      proactiveSave: '保存',
      proactiveSaving: '保存中…',
      proactiveTest: '立即测试互动',
      proactiveTesting: '测试中…',
      proactiveSaved: '已保存',
      proactiveSent: '已触发主动消息',
      proactiveSilent: '评估后保持静默',
      proactiveSuperseded: '触发被新消息打断',
      proactiveInFlight: '当前正在执行，请稍后再试',
      proactiveUnsupported: '当前 Host 暂不支持主动互动',
      proactiveFailed: msg => (msg ? `失败：${msg}` : '请求失败，请稍后重试'),
      modeInherit: '跟随默认',
      modeFull: '完整主动互动',
      modeTaskOnly: '仅任务节点汇报',
      modeOff: '关闭',
      styleAuto: '跟随人设自动适配',
      styleExecutive: '执行助理',
      styleCompanion: '温暖伙伴',
      styleCoach: '督促教练',
      styleResearcher: '情报研究',
      styleConcise: '极简克制',
      proactiveQuietHours: '免打扰时段',
      quietInherit: range => (range ? `跟随全局（${range}）` : '跟随全局（已关闭）'),
      quietCustom: '自定义时段',
      quietOff: '不免打扰（全天）',
      quietStart: '开始',
      quietEnd: '结束',
    },
    en: {
      back: 'Back', details: 'Bot details', edit: 'Edit', intro: 'About', model: 'Model',
      usage: 'Usage', today: 'Today', week: '7 days', month: '30 days', requests: n => `${n} requests`,
      tokens: n => `${formatCount(n)} tokens`, idle: 'Idle', actions: 'Quick actions', routines: 'Routines',
      library: 'Library', computer: 'Computer', notify: 'Notifications', settings: 'Bot settings', share: 'Share Bot',
      noIntro: 'No description yet. Use Edit to describe what this Bot is for.', notRouted: 'Follows default model',
      notRoutedWith: name => `Follows default (${name})`, statusTitle: 'Model & status',
      noUsage: 'No usage recorded yet', loading: 'Loading…', activeCount: n => `${n} active`,
      notifyCaption: 'Notify when this Bot finishes a task or needs your input',
      tasksProactiveTitle: 'Tasks & Proactive',
      viewTasks: 'View task progress',
      tasksCount: n => (n > 0 ? `${n} active` : 'None active'),
      proactivePersona: 'Persona style',
      proactiveMode: 'Mode',
      proactiveStyle: 'Interaction style',
      proactiveHint: 'Custom proactive hint (optional)',
      proactiveSave: 'Save',
      proactiveSaving: 'Saving…',
      proactiveTest: 'Test check-in',
      proactiveTesting: 'Testing…',
      proactiveSaved: 'Saved',
      proactiveSent: 'Check-in sent',
      proactiveSilent: 'Stayed silent',
      proactiveSuperseded: 'Superseded by active turn',
      proactiveInFlight: 'Busy right now, try again shortly',
      proactiveUnsupported: 'Not supported by this Host',
      proactiveFailed: msg => (msg ? `Failed: ${msg}` : 'Request failed'),
      modeInherit: 'Inherit default',
      modeFull: 'Full proactive',
      modeTaskOnly: 'Task milestones only',
      modeOff: 'Off',
      styleAuto: 'Auto-adapt from persona',
      styleExecutive: 'Executive Assistant',
      styleCompanion: 'Warm Companion',
      styleCoach: 'Accountability Coach',
      styleResearcher: 'Research Analyst',
      styleConcise: 'Minimal & Quiet',
      proactiveQuietHours: 'Quiet hours',
      quietInherit: range => (range ? `Follow global (${range})` : 'Follow global (off)'),
      quietCustom: 'Custom hours',
      quietOff: 'No quiet hours (24/7)',
      quietStart: 'Start',
      quietEnd: 'End',
    },
  };

  function strings(lang) { return /^zh\b/i.test(String(lang || '')) ? STRINGS.zh : STRINGS.en; }

  function formatCount(n) {
    const value = Number(n);
    if (!Number.isFinite(value)) return '0';
    if (value >= 1e6) return `${(value / 1e6).toFixed(value >= 1e7 ? 0 : 1)}M`;
    if (value >= 1e3) return `${(value / 1e3).toFixed(value >= 1e4 ? 0 : 1)}k`;
    return String(Math.round(value));
  }

  /** "Claude Opus · high": the profile's name (its model id when unnamed) and effort for a routed Bot. */
  function modelSummary(config, botId) {
    const fallback = { routed: false, name: '', effort: '', text: '' };
    if (!config || typeof config !== 'object') return fallback;
    const route = botId && config.botRoutes && typeof config.botRoutes === 'object' ? config.botRoutes[botId] : null;
    if (!route || typeof route !== 'object') return fallback;
    const profiles = Array.isArray(config.profiles) ? config.profiles : [];
    const profile = profiles.find(item => item && item.id === route.profileId) || null;
    const name = profile ? (profile.name || profile.model || route.profileId || '') : (route.profileId || '');
    const effort = typeof route.effort === 'string' && route.effort && route.effort !== 'default' ? route.effort : '';
    return { routed: true, name: String(name || ''), effort, text: [name, effort].filter(Boolean).join(' · ') };
  }

  function defaultModelName(config) {
    if (!config || typeof config !== 'object') return '';
    const profiles = Array.isArray(config.profiles) ? config.profiles : [];
    const defRoute = config.defaultRoute && typeof config.defaultRoute === 'object' ? config.defaultRoute : null;
    if (defRoute?.profileId) {
      const profile = profiles.find(item => item && item.id === defRoute.profileId) || null;
      return String(profile?.name || profile?.model || defRoute.profileId || '').trim();
    }
    if (typeof config.model === 'string' && config.model.trim()) return config.model.trim();
    return '';
  }

  /** The Host's GET /local/usage answer, reduced to what the page shows. */
  function usageSummary(usage) {
    const empty = { ok: false, today: null, requests: null, text: '' };
    if (!usage || usage.ok !== true) return empty;
    const periods = Array.isArray(usage.periods) ? usage.periods : [];
    const today = periods.find(period => period && period.id === 'today') || null;
    const todayTotal = Number.isFinite(today?.total) ? today.total : Number.isFinite(usage.total) ? usage.total : null;
    const requests = Number.isFinite(today?.requests) ? today.requests
      : Number.isFinite(usage.requests) ? usage.requests : null;
    return { ok: true, today: todayTotal, requests, text: '' };
  }

  function weekUsageTotal(usage) {
    if (!usage || usage.ok !== true || !Array.isArray(usage.periods)) return null;
    const week = usage.periods.find(period => period && period.id === '7d') || null;
    return Number.isFinite(week?.total) ? week.total : null;
  }

  function installBotProfile({
    document: doc = globalThis.document,
    window: win = globalThis.window,
    locale: initialLocale = '',
    getViewingAgentId,
    getAgent,
    getAutomations,
    setNotify,
    usage,
    modelConfig,
    openSettings,
    getTaskProgress,
    getProactiveSettings,
    saveProactiveSettings,
    triggerProactive,
    openTaskDrawer,
    onTaskProgress,
    onAutomations,
  } = {}) {
    if (!doc || !win) return { open() { return false; }, close() {}, setLocale() {}, get isOpen() { return false; }, get botId() { return ''; }, destroy() {} };

    let locale = initialLocale;
    const countCurrentTasks = snap => {
      if (!snap || typeof snap !== 'object') return 0;
      const tasks = Array.isArray(snap.tasks) ? snap.tasks : [];
      const workers = Array.isArray(snap.workers) ? snap.workers : [];
      const isRunning = snap.isRunning === true;
      const filterFn = globalThis.RokBotTasksProactive?.filterCurrentTasks;
      if (typeof filterFn === 'function') {
        return filterFn(tasks, { isRunning, workers }).length;
      }
      const nowMs = Date.now();
      const hasWorker = workers.some(w => w && w.status === 'running');
      return tasks.filter(t => {
        if (!t || t.status === 'done' || t.status === 'canceled') return false;
        const stamp = Number(t.updatedAtMs || t.createdAtMs || 0);
        if (stamp > 0) {
          const age = nowMs - stamp;
          if (age > 24 * 60 * 60 * 1000) return false;
          if (t.status === 'in_progress' && !isRunning && !hasWorker && age > 6 * 60 * 60 * 1000) return false;
        }
        return true;
      }).length;
    };
    const usageOf = () => (usage || globalThis.RokBotBotProfileDeps?.usage)?.() ?? Promise.resolve(null);
    const modelOf = () => (modelConfig || globalThis.RokBotBotProfileDeps?.modelConfig)?.() ?? Promise.resolve(null);
    const agentOf = id => {
      const fn = getAgent || (win.__rokbotProfile ?? globalThis.__rokbotProfile)?.getAgent;
      return fn ? fn(id) : Promise.resolve(null);
    };
    const automationsOf = id => {
      const fn = getAutomations || (win.__rokbotProfile ?? globalThis.__rokbotProfile)?.getAutomations;
      return fn ? fn(id) : Promise.resolve(null);
    };
    const notifySet = (id, next) => {
      const fn = setNotify || (win.__rokbotProfile ?? globalThis.__rokbotProfile)?.setNotify;
      return fn ? fn(id, next) : Promise.resolve(null);
    };

    let state = null;
    let root = null;
    let subpageActive = false;
    let observer = null;
    let loadSeq = 0;

    const t = () => strings(locale || doc.documentElement?.lang);
    const query = () => win.matchMedia?.(PHONE_SPLIT_QUERY);
    const isWide = () => Boolean(query()?.matches);
    const identity = () => doc.querySelector('.sand-chat-header__identity');

    function botId() {
      const tracked = typeof getViewingAgentId === 'function' ? getViewingAgentId() : '';
      if (typeof tracked === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(tracked)) return tracked;
      const selected = doc.querySelector('.sand-agents-sidebar .sand-agent-item[aria-current="page"]');
      if (selected?.dataset?.agentId) return selected.dataset.agentId;
      const currentId = selected?.getAttribute?.('data-agent-id');
      if (currentId) return currentId;
      for (const el of doc.querySelectorAll('[data-agent-id]')) {
        const value = el.getAttribute('data-agent-id');
        if (value && !el.closest('.sand-agents-sidebar [role="menu"]')) return value;
      }
      return '';
    }

    function botName(id) {
      const selected = doc.querySelector('.sand-agents-sidebar .sand-agent-item[aria-current="page"]');
      const fromSidebar = selected?.querySelector('[class*="name"], [class*="title"]')?.textContent?.trim();
      const fromHeader = doc.querySelector('.sand-chat-header__title, .sand-chat-header__name, .sand-chat-header__identity [class*="name"]')?.textContent?.trim();
      const fromAttr = identity()?.getAttribute('aria-label')?.replace(/^(打开|查看|Open|View)\s*/i, '').trim();
      return fromHeader || fromSidebar || fromAttr || (id ? id : 'Bot');
    }

    // The conversation header draws the Bot mark (the official still <img>, or an inline <svg>) at
    // about 22 px inside a sized `display: contents` wrapper. The details page shows the very same
    // mark in a 72 px well, so the clone is re-sized instead of stripped: an <img> without its inline
    // width/height (or its intrinsic size) collapses to 0x0 in the well and the empty grey well is
    // all that is left on screen.
    const HEADER_MARK = ['.sand-chat-header__avatar > *', '.sand-chat-header__avatar', '.sand-chat-header__identity > span:first-child'];
    const MARK_MEDIA = 'img, svg, canvas, video, picture';

    function headerMark() {
      for (const selector of HEADER_MARK) {
        const found = doc.querySelector(selector);
        if (found) return found;
      }
      return null;
    }

    // A mark whose picture cannot load (a data URL the renderer refuses, a stale blob URL, a
    // broken file) falls back to the Bot's initial, so the well is never an empty grey square.
    function fallbackMark(name) {
      if (!doc.createElement) return null;
      const fallback = doc.createElement('span');
      fallback.className = 'rokbot-bot-details__avatar-fallback';
      fallback.textContent = String(name || 'Bot').trim().slice(0, 1).toUpperCase() || 'B';
      return fallback;
    }

    function copyCanvasBitmaps(source, cloned) {
      const collect = node => [
        ...(node?.tagName?.toLowerCase() === 'canvas' ? [node] : []),
        ...(node?.querySelectorAll?.('canvas') ?? []),
      ];
      const srcList = collect(source);
      const dstList = collect(cloned);
      const count = Math.min(srcList.length, dstList.length);
      for (let i = 0; i < count; i += 1) {
        const src = srcList[i];
        const dst = dstList[i];
        if (!src || !dst || !(src.width > 0) || !(src.height > 0)) continue;
        try {
          dst.width = src.width;
          dst.height = src.height;
          const ctx = dst.getContext?.('2d');
          if (ctx?.drawImage) ctx.drawImage(src, 0, 0);
        } catch {}
      }
    }

    function markSignature(mark, botId) {
      if (!mark) return '';
      const styleAttr = mark.getAttribute?.('data-rokbot-avatar-style') || '';
      const shapeAttr = mark.getAttribute?.('data-rokbot-avatar-shape') || '';
      const inlineStyle = mark.getAttribute?.('style') || '';
      const img = mark.tagName?.toLowerCase() === 'img' ? mark : mark.querySelector?.('img');
      const imgSrc = img?.getAttribute?.('src')?.slice(0, 120) || '';
      const canvas = mark.tagName?.toLowerCase() === 'canvas' ? mark : mark.querySelector?.('canvas');
      const canvasSize = canvas ? `${canvas.width}x${canvas.height}` : '';
      return `${botId || ''}|${mark.tagName || ''}|${styleAttr}|${shapeAttr}|${inlineStyle}|${imgSrc}|${canvasSize}|${(mark.outerHTML || mark.textContent || '').slice(0, 120)}`;
    }

    function fillSlot(mark, name, slot = null) {
      const clone = mark.cloneNode ? mark.cloneNode(true) : null;
      if (!clone) return mark;
      // cloneNode(true) leaves every cloned <canvas> with an empty transparent bitmap; copy the
      // rendered pixels synchronously so custom-style avatars never appear as a grey empty box.
      copyCanvasBitmaps(mark, clone);
      const pictures = [...(clone.matches?.(MARK_MEDIA) ? [clone] : []), ...(clone.querySelectorAll?.(MARK_MEDIA) ?? [])];
      const fill = [clone, ...pictures];
      for (const el of fill) {
        if (!el?.style) continue;
        el.style.width = '100%';
        el.style.height = '100%';
        el.style.display = 'block';
        if (el.tagName?.toLowerCase() === 'img') el.style.objectFit = 'contain';
      }
      // The copy is not in the document yet while the page fills the well, so the fallback goes
      // through the well itself, once.
      let replaced = false;
      const fallback = () => {
        if (replaced) return;
        replaced = true;
        const next = fallbackMark(name);
        if (next && slot?.replaceChildren) slot.replaceChildren(next);
        else if (next && clone.replaceWith) clone.replaceWith(next);
      };
      for (const el of pictures) {
        if (el.tagName?.toLowerCase() !== 'img') continue;
        if (el.complete === true && el.naturalWidth === 0 && el.getAttribute?.('src')) fallback();
        el.addEventListener?.('error', fallback, { once: true });
      }
      return clone;
    }

    function introOf(agent) {
      const value = agent?.description ?? agent?.intro ?? agent?.about ?? '';
      return typeof value === 'string' ? value.trim() : '';
    }

    async function load() {
      const id = state?.botId;
      const seq = ++loadSeq;
      const [agentRes, automationRes, usageRes, modelRes, taskRes, proactiveRes] = await Promise.allSettled([
        id ? agentOf(id) : Promise.resolve(null),
        id ? automationsOf(id) : Promise.resolve(null),
        usageOf(),
        modelOf(),
        id && typeof getTaskProgress === 'function' ? getTaskProgress(id) : Promise.resolve(null),
        typeof getProactiveSettings === 'function' ? getProactiveSettings() : Promise.resolve(null),
      ]);
      if (!state || seq !== loadSeq || state.botId !== id) return;
      const agent = agentRes.status === 'fulfilled' ? (agentRes.value?.agent ?? agentRes.value) : null;
      if (agent && typeof agent === 'object') {
        if (typeof agent.name === 'string' && agent.name.trim()) state.name = agent.name.trim();
        const desc = introOf(agent);
        const title = typeof agent.title === 'string' ? agent.title.trim() : '';
        state.intro = desc || title || state.intro;
        if (typeof agent.notifyOnUpdatesEnabled === 'boolean') state.notify = agent.notifyOnUpdatesEnabled;
        if (typeof agent.createdAt === 'string') state.createdAt = agent.createdAt;
      }
      const automations = automationRes.status === 'fulfilled' ? automationRes.value : null;
      const list = Array.isArray(automations?.automations) ? automations.automations
        : Array.isArray(automations) ? automations : null;
      if (list) state.routines = list.filter(item => item && item.isEnabled !== false && item.enabled !== false && item.paused !== true).length;
      if (usageRes.status === 'fulfilled') {
        state.usage = usageSummary(usageRes.value);
        state.weekUsage = weekUsageTotal(usageRes.value);
      }
      if (modelRes.status === 'fulfilled') {
        const cfg = modelRes.value?.config ?? modelRes.value;
        state.model = modelSummary(cfg, id);
        state.defaultModel = defaultModelName(cfg);
      }
      if (taskRes.status === 'fulfilled' && taskRes.value?.snapshot) {
        state.openTasks = countCurrentTasks(taskRes.value.snapshot);
      }
      if (proactiveRes.status === 'fulfilled' && proactiveRes.value) {
        state.proactiveAll = proactiveRes.value.settings ?? null;
        state.proactiveBot = (proactiveRes.value.bots ?? []).find(b => b?.agentId === id) ?? null;
      }
      state.loaded = true;
      render();
    }

    function setOverlayVisible(visible) {
      if (root) root.hidden = !visible;
      doc.documentElement.classList.toggle(OPEN_CLASS, Boolean(visible && state));
    }

    function bindControls() {
      if (!root) return;
      root.querySelector('.rokbot-bot-details__back')?.addEventListener('click', close);
      for (const button of root.querySelectorAll('[data-bot-action]')) {
        button?.addEventListener('click', () => run(button.getAttribute('data-bot-action')));
      }
      const modeEl = root.querySelector('[data-bot-proactive="mode"]');
      const styleEl = root.querySelector('[data-bot-proactive="style"]');
      const quietModeEl = root.querySelector('[data-bot-proactive="quietMode"]');
      const quietTimesEl = root.querySelector('[data-bot-proactive="quietTimes"]');
      const quietStartEl = root.querySelector('[data-bot-proactive="quietStart"]');
      const quietEndEl = root.querySelector('[data-bot-proactive="quietEnd"]');
      const hintEl = root.querySelector('[data-bot-proactive="hint"]');
      for (const el of [modeEl, styleEl, quietModeEl, quietStartEl, quietEndEl, hintEl]) {
        el?.addEventListener('input', () => { el.dataset.dirty = '1'; });
        el?.addEventListener('change', () => { el.dataset.dirty = '1'; });
      }
      quietModeEl?.addEventListener('change', () => {
        if (quietTimesEl) quietTimesEl.hidden = quietModeEl.value !== 'custom';
      });
      const saveBtn = root.querySelector('[data-bot-proactive="save"]');
      saveBtn?.addEventListener('click', () => {
        const s = t();
        const id = state?.botId || botId();
        if (!id || typeof saveProactiveSettings !== 'function') {
          setText('[data-bot-proactive="status"]', s.proactiveUnsupported);
          return;
        }
        if (saveBtn.disabled) return;
        saveBtn.disabled = true;
        const current = state.proactiveAll ?? { defaults: {}, bots: {} };
        const nextBots = { ...(current.bots ?? {}) };
        const defQ = current.defaults?.quietHours ?? { start: '22:30', end: '08:00' };
        const qMode = quietModeEl?.value || 'inherit';
        const botEntry = {
          ...(nextBots[id] ?? {}),
          mode: modeEl?.value || 'inherit',
          styleOverride: styleEl?.value || 'auto',
          customHint: String(hintEl?.value || '').trim(),
        };
        if (qMode === 'inherit') {
          delete botEntry.quietHours;
        } else {
          botEntry.quietHours = {
            enabled: qMode !== 'off',
            start: quietStartEl?.value || defQ.start || '22:30',
            end: quietEndEl?.value || defQ.end || '08:00',
          };
        }
        nextBots[id] = botEntry;
        setText('[data-bot-proactive="status"]', s.proactiveSaving);
        void Promise.resolve(saveProactiveSettings({ defaults: current.defaults, bots: nextBots })).then((res) => {
          if (res?.ok === false) {
            setText('[data-bot-proactive="status"]', s.proactiveFailed(res.reason || res.error || ''));
            return;
          }
          if (res?.settings) state.proactiveAll = res.settings;
          const updatedBot = (res?.bots ?? []).find(b => b?.agentId === id);
          if (updatedBot) state.proactiveBot = updatedBot;
          for (const el of [modeEl, styleEl, quietModeEl, quietStartEl, quietEndEl, hintEl]) {
            if (el) el.dataset.dirty = '';
          }
          setText('[data-bot-proactive="status"]', s.proactiveSaved);
          render();
        }).catch((err) => {
          const msg = String(err?.message || '');
          const unsupported = err?.httpStatus === 404 || /404|not found/i.test(msg);
          setText('[data-bot-proactive="status"]', unsupported ? s.proactiveUnsupported : s.proactiveFailed(msg));
        }).finally(() => {
          saveBtn.disabled = false;
        });
      });
      const testBtn = root.querySelector('[data-bot-proactive="test"]');
      testBtn?.addEventListener('click', () => {
        const s = t();
        const id = state?.botId || botId();
        if (!id || typeof triggerProactive !== 'function') {
          setText('[data-bot-proactive="status"]', s.proactiveUnsupported);
          return;
        }
        if (testBtn.disabled) return;
        testBtn.disabled = true;
        setText('[data-bot-proactive="status"]', s.proactiveTesting);
        void Promise.resolve(triggerProactive(id, { promptHint: String(hintEl?.value || '').trim() })).then((res) => {
          if (res?.ok === false) {
            const reason = String(res.reason || res.error || '');
            const text = reason === 'in_flight'
              ? s.proactiveInFlight
              : (reason === 'unavailable' || reason === 'wake-unavailable' || reason === 'wake_unavailable')
                ? s.proactiveUnsupported
                : s.proactiveFailed(reason);
            setText('[data-bot-proactive="status"]', text);
            return;
          }
          if (res?.decision === 'sent') {
            setText('[data-bot-proactive="status"]', res.preview ? `${s.proactiveSent}：${res.preview}` : s.proactiveSent);
          } else if (res?.decision === 'superseded') {
            setText('[data-bot-proactive="status"]', s.proactiveSuperseded);
          } else {
            setText('[data-bot-proactive="status"]', s.proactiveSilent);
          }
        }).catch((err) => {
          const msg = String(err?.message || '');
          const unsupported = err?.httpStatus === 404 || /404|not found/i.test(msg);
          setText('[data-bot-proactive="status"]', unsupported ? s.proactiveUnsupported : s.proactiveFailed(msg));
        }).finally(() => {
          testBtn.disabled = false;
        });
      });
      const toggle = root.querySelector('[data-bot-toggle="notify"]');
      toggle?.addEventListener('click', () => {
        const next = toggle.getAttribute('aria-checked') !== 'true';
        toggle.setAttribute('aria-checked', String(next));
        if (state) state.notify = next;
        const id = state?.botId;
        if (id) {
          Promise.resolve(notifySet(id, next)).catch(() => {
            if (state && state.botId === id) {
              state.notify = !next;
              toggle.setAttribute('aria-checked', String(!next));
            }
          });
        }
      });
    }

    function mount() {
      const pane = doc.querySelector('.sand-info-pane[data-open="true"]');
      const inner = pane?.querySelector('.sand-info-pane__inner');
      if (!inner) return false;
      ensureStyle(doc);
      if (root && root.parentElement === inner) {
        setOverlayVisible(true);
        return true;
      }
      root?.remove();
      root = doc.createElement('div');
      root.className = ROOT_CLASS;
      root.setAttribute(BODY_ATTR, '1');
      root.innerHTML = template();
      inner.appendChild(root);
      bindControls();
      setOverlayVisible(true);
      return true;
    }

    function open() {
      if (!isWide() || !identity()) return false;
      subpageActive = false;
      const currentId = botId();
      if (state && state.botId === currentId && doc.querySelector(`.${ROOT_CLASS}`)) {
        setOverlayVisible(true);
        render();
        void load();
        return true;
      }
      state = {
        botId: currentId,
        name: '',
        intro: '',
        model: null,
        defaultModel: '',
        usage: null,
        weekUsage: null,
        routines: null,
        notify: true,
        loaded: false,
      };
      const mounted = mount();
      if (!mounted) {
        state = null;
        return false;
      }
      render();
      void load();
      return true;
    }

    function unmount() {
      loadSeq += 1;
      subpageActive = false;
      root?.remove();
      root = null;
      state = null;
      doc.documentElement.classList.remove(OPEN_CLASS);
    }

    function close() {
      const pane = doc.querySelector('.sand-info-pane[data-open="true"]');
      unmount();
      if (pane) {
        const closeBtn = [...pane.querySelectorAll('.sand-info-pane__actions button')].pop();
        if (closeBtn) closeBtn.click();
        else pane.querySelector('.sand-info-pane__back button')?.click();
      }
    }

    function template() {
      const s = t();
      return `
        <div class="rokbot-bot-details__topbar">
          <button type="button" class="rokbot-bot-details__icon-btn rokbot-bot-details__back" aria-label="${s.back}">${ICON.back}</button>
          <span class="rokbot-bot-details__topbar-title">${s.details}</span>
        </div>
        <div class="rokbot-bot-details__scroll">
          <div class="rokbot-bot-details__hero">
            <div class="rokbot-bot-details__avatar"></div>
            <h2 class="rokbot-bot-details__name"></h2>
            <button type="button" class="rokbot-bot-details__edit" data-bot-action="edit">${ICON.edit}<span>${s.edit}</span></button>
          </div>
          <div class="rokbot-bot-details__section">
            <h3 class="rokbot-bot-details__heading">${s.intro}</h3>
            <p class="rokbot-bot-details__intro"></p>
          </div>
          <div class="rokbot-bot-details__section">
            <h3 class="rokbot-bot-details__heading">${s.statusTitle}</h3>
            <div class="rokbot-bot-details__facts">
              <button type="button" class="rokbot-bot-details__fact rokbot-bot-details__fact--interactive" data-bot-fact="model" data-bot-action="model">
                <span class="rokbot-bot-details__fact-icon">${ICON.model}</span>
                <span class="rokbot-bot-details__fact-body"><span class="rokbot-bot-details__fact-label">${s.model}</span><span class="rokbot-bot-details__fact-value"></span></span>${ICON.chevron}
              </button>
              <button type="button" class="rokbot-bot-details__fact rokbot-bot-details__fact--interactive" data-bot-fact="usage" data-bot-action="usage">
                <span class="rokbot-bot-details__fact-icon">${ICON.usage}</span>
                <span class="rokbot-bot-details__fact-body"><span class="rokbot-bot-details__fact-label">${s.usage}</span><span class="rokbot-bot-details__fact-value"></span></span>${ICON.chevron}
              </button>
            </div>
          </div>
          <div class="rokbot-bot-details__section">
            <h3 class="rokbot-bot-details__heading">${s.tasksProactiveTitle}</h3>
            <div class="rokbot-bot-details__card">
              <button type="button" class="rokbot-bot-details__row" data-bot-action="tasks">
                <span class="rokbot-bot-details__row-icon">${ICON.routines}</span>
                <span class="rokbot-bot-details__row-label">${s.viewTasks}</span>
                <span class="rokbot-bot-details__row-meta" data-bot-meta="tasks"></span>${ICON.chevron}
              </button>
              <div class="rokbot-bot-details__proactive-box">
                <div class="rokbot-bot-details__proactive-head">
                  <div class="rokbot-bot-details__proactive-persona">
                    <span>${s.proactivePersona}</span>
                    <span class="rokbot-bot-details__proactive-pill" data-bot-proactive="persona">—</span>
                  </div>
                  <div class="rokbot-bot-details__proactive-tone" data-bot-proactive="tone"></div>
                </div>
                <div class="rokbot-bot-details__proactive-rows">
                  <label class="rokbot-bot-details__proactive-row">
                    <span>${s.proactiveMode}</span>
                    <select data-bot-proactive="mode">
                      <option value="inherit">${s.modeInherit}</option>
                      <option value="full">${s.modeFull}</option>
                      <option value="task_only">${s.modeTaskOnly}</option>
                      <option value="off">${s.modeOff}</option>
                    </select>
                  </label>
                  <label class="rokbot-bot-details__proactive-row">
                    <span>${s.proactiveStyle}</span>
                    <select data-bot-proactive="style">
                      <option value="auto">${s.styleAuto}</option>
                      <option value="executive">${s.styleExecutive}</option>
                      <option value="companion">${s.styleCompanion}</option>
                      <option value="coach">${s.styleCoach}</option>
                      <option value="researcher">${s.styleResearcher}</option>
                      <option value="concise">${s.styleConcise}</option>
                    </select>
                  </label>
                  <label class="rokbot-bot-details__proactive-row">
                    <span>${s.proactiveQuietHours}</span>
                    <select data-bot-proactive="quietMode">
                      <option value="inherit">${s.quietInherit('')}</option>
                      <option value="custom">${s.quietCustom}</option>
                      <option value="off">${s.quietOff}</option>
                    </select>
                  </label>
                  <div class="rokbot-bot-details__proactive-quiet-times" data-bot-proactive="quietTimes" hidden>
                    <label><span>${s.quietStart}</span><input type="time" data-bot-proactive="quietStart" value="22:30" /></label>
                    <label><span>${s.quietEnd}</span><input type="time" data-bot-proactive="quietEnd" value="08:00" /></label>
                  </div>
                </div>
                <input type="text" class="rokbot-bot-details__proactive-hint" data-bot-proactive="hint" placeholder="${s.proactiveHint}" maxlength="500" />
                <div class="rokbot-bot-details__proactive-actions">
                  <button type="button" class="rokbot-bot-details__pill-btn" data-bot-proactive="test">${s.proactiveTest}</button>
                  <button type="button" class="rokbot-bot-details__pill-btn rokbot-bot-details__pill-btn--primary" data-bot-proactive="save">${s.proactiveSave}</button>
                  <span class="rokbot-bot-details__proactive-status" data-bot-proactive="status"></span>
                </div>
              </div>
            </div>
          </div>
          <div class="rokbot-bot-details__section">
            <h3 class="rokbot-bot-details__heading">${s.actions}</h3>
            <div class="rokbot-bot-details__card">
              <button type="button" class="rokbot-bot-details__row" data-bot-action="routines">
                <span class="rokbot-bot-details__row-icon">${ICON.routines}</span>
                <span class="rokbot-bot-details__row-label">${s.routines}</span>
                <span class="rokbot-bot-details__row-meta" data-bot-meta="routines"></span>${ICON.chevron}
              </button>
              <button type="button" class="rokbot-bot-details__row" data-bot-action="library">
                <span class="rokbot-bot-details__row-icon">${ICON.library}</span>
                <span class="rokbot-bot-details__row-label">${s.library}</span>${ICON.chevron}
              </button>
              <button type="button" class="rokbot-bot-details__row" data-bot-action="computer">
                <span class="rokbot-bot-details__row-icon">${ICON.computer}</span>
                <span class="rokbot-bot-details__row-label">${s.computer}</span>
                <span class="rokbot-bot-details__row-meta" data-bot-meta="computer"></span>${ICON.chevron}
              </button>
              <div class="rokbot-bot-details__row" role="group">
                <span class="rokbot-bot-details__row-icon">${ICON.notify}</span>
                <span class="rokbot-bot-details__row-label">${s.notify}</span>
                <button type="button" role="switch" aria-checked="true" class="rokbot-bot-details__switch" data-bot-toggle="notify"><span></span></button>
              </div>
            </div>
            <p class="rokbot-bot-details__caption">${s.notifyCaption}</p>
            <div class="rokbot-bot-details__card">
              <button type="button" class="rokbot-bot-details__row" data-bot-action="settings">
                <span class="rokbot-bot-details__row-icon">${ICON.settings}</span>
                <span class="rokbot-bot-details__row-label">${s.settings}</span>${ICON.chevron}
              </button>
            </div>
          </div>
        </div>`;
    }

    function setText(selector, text) {
      const el = root?.querySelector(selector);
      if (!el) return;
      if (el.textContent !== text) el.textContent = text;
      if (selector === '[data-bot-proactive="status"]') el.title = String(text || '');
    }

    function render() {
      if (!root || !state) return;
      const s = t();
      const avatarSlot = root.querySelector('.rokbot-bot-details__avatar');
      if (avatarSlot) {
        const mark = headerMark();
        const key = markSignature(mark, state.botId);
        if (avatarSlot.dataset.key !== key) {
          avatarSlot.dataset.key = key;
          if (mark && avatarSlot.replaceChildren) {
            avatarSlot.replaceChildren(fillSlot(mark, state.name || botName(state.botId), avatarSlot));
          } else if (avatarSlot.replaceChildren) {
            avatarSlot.replaceChildren(fallbackMark(state.name || botName(state.botId)));
          }
        }
      }
      setText('.rokbot-bot-details__name', state.name || botName(state.botId));

      const intro = state.intro || '';
      const introEl = root.querySelector('.rokbot-bot-details__intro');
      if (introEl) {
        introEl.textContent = intro || s.noIntro;
        introEl.dataset.empty = intro ? 'false' : 'true';
      }

      const model = state.model;
      const modelText = !state.loaded
        ? s.loading
        : model?.routed
          ? model.text
          : state.defaultModel ? s.notRoutedWith(state.defaultModel) : s.notRouted;
      setText('[data-bot-fact="model"] .rokbot-bot-details__fact-value', modelText);

      const usageVal = state.usage;
      let usageText = s.loading;
      if (state.loaded) {
        if (usageVal?.ok && usageVal.today !== null) {
          const parts = [`${s.today} ${s.tokens(usageVal.today)}`];
          if (usageVal.requests !== null) parts.push(s.requests(usageVal.requests));
          if (state.weekUsage !== null && state.weekUsage > usageVal.today) parts.push(`${s.week} ${s.tokens(state.weekUsage)}`);
          usageText = parts.join(' · ');
        } else {
          usageText = s.noUsage;
        }
      }
      setText('[data-bot-fact="usage"] .rokbot-bot-details__fact-value', usageText);

      setText('[data-bot-meta="routines"]', typeof state.routines === 'number' ? s.activeCount(state.routines) : '');
      setText('[data-bot-meta="tasks"]', typeof state.openTasks === 'number' ? s.tasksCount(state.openTasks) : '');
      const computerStatus = doc.querySelector('.sand-computer-card__status')?.textContent?.trim() || s.idle;
      setText('[data-bot-meta="computer"]', computerStatus);
      root.querySelector('[data-bot-toggle="notify"]')?.setAttribute('aria-checked', String(state.notify !== false));

      const botCfg = state.proactiveAll?.bots?.[state.botId] ?? {};
      const defQuiet = state.proactiveAll?.defaults?.quietHours ?? { enabled: true, start: '22:30', end: '08:00' };
      const defRange = defQuiet.enabled === false ? '' : `${defQuiet.start || '22:30'}–${defQuiet.end || '08:00'}`;
      const persona = state.proactiveBot?.persona ?? {};
      const isZh = /^zh\b/i.test(String(locale || doc.documentElement?.lang || ''));
      setText('[data-bot-proactive="persona"]', (isZh ? persona.labelZh : persona.labelEn) || '—');
      setText('[data-bot-proactive="tone"]', (isZh ? persona.toneZh : persona.toneEn) || '');
      const modeEl = root.querySelector('[data-bot-proactive="mode"]');
      if (modeEl && modeEl.dataset.dirty !== '1') modeEl.value = botCfg.mode || 'inherit';
      const styleEl = root.querySelector('[data-bot-proactive="style"]');
      if (styleEl && styleEl.dataset.dirty !== '1') styleEl.value = botCfg.styleOverride || 'auto';
      const quietModeEl = root.querySelector('[data-bot-proactive="quietMode"]');
      const quietTimesEl = root.querySelector('[data-bot-proactive="quietTimes"]');
      const quietStartEl = root.querySelector('[data-bot-proactive="quietStart"]');
      const quietEndEl = root.querySelector('[data-bot-proactive="quietEnd"]');
      if (quietModeEl) {
        const inheritOpt = quietModeEl.querySelector?.('option[value="inherit"]');
        if (inheritOpt) inheritOpt.textContent = s.quietInherit(defRange);
        if (quietModeEl.dataset.dirty !== '1') {
          const bq = botCfg.quietHours;
          quietModeEl.value = !bq ? 'inherit' : (bq.enabled === false ? 'off' : 'custom');
        }
      }
      if (quietStartEl && quietStartEl.dataset.dirty !== '1') {
        quietStartEl.value = botCfg.quietHours?.start || defQuiet.start || '22:30';
      }
      if (quietEndEl && quietEndEl.dataset.dirty !== '1') {
        quietEndEl.value = botCfg.quietHours?.end || defQuiet.end || '08:00';
      }
      if (quietTimesEl && quietModeEl) {
        quietTimesEl.hidden = quietModeEl.value !== 'custom';
      }
      const hintEl = root.querySelector('[data-bot-proactive="hint"]');
      if (hintEl && hintEl.dataset.dirty !== '1') hintEl.value = botCfg.customHint || '';
      root.dataset.botId = state.botId || '';
    }

    function run(action) {
      if (action === 'tasks') {
        const id = state?.botId || '';
        close();
        if (typeof openTaskDrawer === 'function') openTaskDrawer(id);
        return;
      }
      if (action === 'model' || action === 'usage') {
        const target = {
          group: 'models',
          section: action,
          agentId: state?.botId || '',
          agentName: state?.name || botName(state?.botId),
          ...(action === 'usage' ? { range: 'today' } : {}),
        };
        win.__rokbotPendingSettingsTarget = target;
        try {
          const ev = typeof win.CustomEvent === 'function'
            ? new win.CustomEvent('rokbot-local:open-settings-target', { detail: target })
            : new Event('rokbot-local:open-settings-target');
          win.dispatchEvent?.(ev);
        } catch {}
        if (typeof openSettings === 'function') {
          openSettings(target);
        } else if (!doc.querySelector('.sand-settings-layout') && typeof win.KeyboardEvent === 'function') {
          const isMac = /mac/i.test(String(win.navigator?.platform || ''));
          win.dispatchEvent?.(new win.KeyboardEvent('keydown', {
            key: ',',
            code: 'Comma',
            metaKey: isMac,
            ctrlKey: !isMac,
            bubbles: true,
            cancelable: true,
          }));
        }
        return;
      }

      const pane = doc.querySelector('.sand-info-pane[data-open="true"]');
      if (!pane) return;
      const clickByText = pattern => [...pane.querySelectorAll('button, [role="button"]')]
        .find(btn => !btn.closest(`.${ROOT_CLASS}`) && pattern.test(btn.textContent || ''));

      // Step aside so the official subpage inside `.sand-info-pane` is visible and interactive.
      subpageActive = true;
      setOverlayVisible(false);

      if (action === 'settings' || action === 'edit') {
        const row = pane.querySelector('[data-info-row="settings"]');
        if (row) row.click();
        else clickByText(/settings|设置|設定/i)?.click();
        if (action === 'edit') {
          const input = () => pane.querySelector('.sand-info-pane__section-content input');
          const started = win.performance?.now?.() ?? 0;
          const step = () => {
            const field = input();
            if (field) { field.focus?.(); field.select?.(); return; }
            if ((win.performance?.now?.() ?? 0) - started < 1200) win.requestAnimationFrame?.(step);
          };
          win.requestAnimationFrame?.(step);
        }
        return;
      }
      if (action === 'library') {
        const direct = clickByText(/library files|shared files|资料库/i);
        if (direct) { direct.click(); return; }
        const row = pane.querySelector('[data-info-row="settings"]');
        if (row) {
          row.click();
          const started = win.performance?.now?.() ?? 0;
          const step = () => {
            const btn = clickByText(/library files|shared files|资料库/i);
            if (btn) { btn.click(); return; }
            if ((win.performance?.now?.() ?? 0) - started < 1200) win.requestAnimationFrame?.(step);
          };
          win.requestAnimationFrame?.(step);
        }
        return;
      }
      if (action === 'routines' || action === 'computer') {
        const back = pane.querySelector('.sand-info-pane__back button');
        if (back) back.click();
      }
    }

    // Header click: let React open `.sand-info-pane` (or toggle it closed), then mount Bot details.
    const onHeaderClick = event => {
      if (!event.target || typeof event.target.closest !== 'function') return;
      // Returning from an official subpage via `.sand-info-pane__back` restores Bot details.
      if (subpageActive && state && event.target.closest('.sand-info-pane__back button')) {
        win.requestAnimationFrame?.(() => {
          if (state && doc.querySelector('.sand-info-pane[data-open="true"]')) {
            subpageActive = false;
            setOverlayVisible(true);
            render();
          }
        });
        return;
      }
      if (!event.target.closest('.sand-chat-header__identity')) return;
      if (!isWide()) return;
      const wasOpen = Boolean(state && !subpageActive && doc.querySelector('.sand-info-pane[data-open="true"]'));
      let attempts = 0;
      const tryMount = () => {
        const pane = doc.querySelector('.sand-info-pane[data-open="true"]');
        if (wasOpen && !pane) { unmount(); return; }
        if (pane?.querySelector('.sand-info-pane__inner')) { open(); return; }
        if (++attempts < 24) win.requestAnimationFrame?.(tryMount);
      };
      win.requestAnimationFrame?.(tryMount);
    };
    doc.addEventListener('click', onHeaderClick, true);

    const onKeyDown = event => {
      if (event.key === 'Escape' && state) close();
    };
    win.addEventListener('keydown', onKeyDown);

    const onModelUpdated = () => {
      if (state) void load();
    };
    win.addEventListener?.('rokbot-local:model-config-updated', onModelUpdated);

    const taskSub = typeof onTaskProgress === 'function'
      ? onTaskProgress(payload => {
        if (!state || !payload?.agentId || payload.agentId !== state.botId) return;
        if (payload.snapshot) state.openTasks = countCurrentTasks(payload.snapshot);
        render();
      })
      : null;

    const autoSub = typeof onAutomations === 'function'
      ? onAutomations(payload => {
        if (!state || !payload?.agentId || payload.agentId !== state.botId) return;
        const list = Array.isArray(payload.automations) ? payload.automations : null;
        if (list) {
          state.routines = list.filter(item => item && item.isEnabled !== false && item.enabled !== false && item.paused !== true).length;
          render();
        }
      })
      : null;

    // Keep state in sync if React closes `.sand-info-pane` externally or switches Bots.
    if (typeof win.MutationObserver === 'function' || typeof globalThis.MutationObserver === 'function') {
      const MO = win.MutationObserver || globalThis.MutationObserver;
      observer = new MO(() => {
        if (!state) return;
        const pane = doc.querySelector('.sand-info-pane[data-open="true"]');
        if (!pane) { unmount(); return; }
        const currentId = botId();
        if (currentId && state.botId && currentId !== state.botId) {
          state.botId = currentId;
          state.name = '';
          state.intro = '';
          state.loaded = false;
          render();
          void load();
        }
      });
      if (doc.documentElement) {
        try { observer.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-open', 'aria-current'] }); } catch {}
      }
    }

    return {
      open,
      close,
      setLocale(next) {
        if (typeof next !== 'string' || next === locale) return;
        locale = next;
        if (root && state) {
          root.innerHTML = template();
          bindControls();
          render();
        }
      },
      get isOpen() { return Boolean(state); },
      get botId() { return state?.botId || ''; },
      destroy() {
        observer?.disconnect();
        observer = null;
        doc.removeEventListener('click', onHeaderClick, true);
        win.removeEventListener('keydown', onKeyDown);
        win.removeEventListener?.('rokbot-local:model-config-updated', onModelUpdated);
        try { taskSub?.(); } catch {}
        try { autoSub?.(); } catch {}
        unmount();
      },
    };
  }

  const STYLE = `
html.${OPEN_CLASS} .sand-info-pane[data-open="true"] > .sand-info-pane__inner {
  position: relative !important;
}
html.${OPEN_CLASS} .sand-info-pane[data-open="true"] > .sand-info-pane__inner > :not(.${ROOT_CLASS}) {
  visibility: hidden !important;
  pointer-events: none !important;
}
.${ROOT_CLASS} {
  position: absolute;
  inset: 0;
  z-index: 12;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background: var(--cursor-bg-elevated, var(--sand-bg-primary, #1c1c1e));
  color: var(--cursor-text-primary, var(--sand-text-primary, inherit));
}
html[data-theme*="light"] .${ROOT_CLASS},
html.light .${ROOT_CLASS} {
  background: var(--cursor-bg-elevated, var(--sand-bg-primary, #ffffff));
}
@media (prefers-color-scheme: light) {
  html:not([data-theme*="dark"]):not(.dark) .${ROOT_CLASS} {
    background: var(--cursor-bg-elevated, var(--sand-bg-primary, #ffffff));
  }
}
.${ROOT_CLASS}[hidden] {
  display: none !important;
}
.${ROOT_CLASS}__topbar { display: flex; align-items: center; gap: 8px; flex: none; padding: 10px 14px 6px; }
.${ROOT_CLASS}__topbar-title { font-size: 13px; font-weight: 500; opacity: 0.7; }
.${ROOT_CLASS}__icon-btn { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; border: 0; border-radius: 8px; background: transparent; color: inherit; cursor: pointer; }
.${ROOT_CLASS}__icon-btn:hover { background: color-mix(in srgb, currentColor 8%, transparent); }
.${ROOT_CLASS}__scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 0 16px 28px; }
.${ROOT_CLASS}__hero { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 12px 0 18px; text-align: center; }
.${ROOT_CLASS}__avatar { display: flex; align-items: center; justify-content: center; width: 72px; height: 72px; border-radius: 20px; overflow: hidden; background: color-mix(in srgb, currentColor 8%, transparent); }
.${ROOT_CLASS}__avatar > *, .${ROOT_CLASS}__avatar img, .${ROOT_CLASS}__avatar svg, .${ROOT_CLASS}__avatar canvas { width: 100%; height: 100%; display: block; }
.${ROOT_CLASS}__avatar img, .${ROOT_CLASS}__avatar canvas { object-fit: contain; }
.${ROOT_CLASS}__avatar-fallback { display: flex; align-items: center; justify-content: center; width: 100%; height: 100%; font-size: 28px; font-weight: 600; opacity: 0.72; }
.${ROOT_CLASS}__name { margin: 0; font-size: 20px; line-height: 26px; font-weight: 600; }
.${ROOT_CLASS}__edit { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px; border: 1px solid color-mix(in srgb, currentColor 16%, transparent); border-radius: 15px; background: transparent; color: inherit; font-family: inherit; font-size: 13px; cursor: pointer; }
.${ROOT_CLASS}__edit:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
.${ROOT_CLASS}__section { display: flex; flex-direction: column; gap: 8px; padding-top: 14px; }
.${ROOT_CLASS}__heading { margin: 0; padding: 0 4px; font-size: 12px; font-weight: 600; letter-spacing: 0.02em; opacity: 0.6; }
.${ROOT_CLASS}__intro { margin: 0; padding: 12px 14px; font-size: 13px; line-height: 20px; border-radius: 12px; background: color-mix(in srgb, currentColor 4%, transparent); white-space: pre-wrap; }
.${ROOT_CLASS}__intro[data-empty="true"] { opacity: 0.6; }
.${ROOT_CLASS}__facts { display: flex; flex-direction: column; border-radius: 12px; background: color-mix(in srgb, currentColor 4%, transparent); overflow: hidden; }
.${ROOT_CLASS}__fact { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 52px; padding: 8px 14px; border: 0; background: transparent; color: inherit; font-family: inherit; text-align: left; }
button.${ROOT_CLASS}__fact { cursor: pointer; }
button.${ROOT_CLASS}__fact:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
.${ROOT_CLASS}__fact + .${ROOT_CLASS}__fact { border-top: 1px solid color-mix(in srgb, currentColor 8%, transparent); }
.${ROOT_CLASS}__fact-icon, .${ROOT_CLASS}__row-icon { display: inline-flex; flex: none; opacity: 0.7; }
.${ROOT_CLASS}__fact-body { display: flex; flex-direction: column; gap: 2px; flex: 1 1 auto; min-width: 0; }
.${ROOT_CLASS}__fact-label { font-size: 11px; opacity: 0.6; }
.${ROOT_CLASS}__fact-value { font-size: 13px; overflow-wrap: anywhere; }
.${ROOT_CLASS}__card { display: flex; flex-direction: column; border-radius: 12px; background: color-mix(in srgb, currentColor 4%, transparent); overflow: hidden; }
.${ROOT_CLASS}__row { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 48px; padding: 8px 14px; border: 0; background: transparent; color: inherit; font-family: inherit; font-size: 14px; text-align: left; }
button.${ROOT_CLASS}__row { cursor: pointer; }
button.${ROOT_CLASS}__row:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
.${ROOT_CLASS}__row + .${ROOT_CLASS}__row { border-top: 1px solid color-mix(in srgb, currentColor 8%, transparent); }
.${ROOT_CLASS}__row-label { flex: 1 1 auto; min-width: 0; }
.${ROOT_CLASS}__row-meta { flex: none; font-size: 12px; opacity: 0.6; }
.${ROOT_CLASS}__caption { margin: 0 4px 2px; font-size: 12px; line-height: 17px; opacity: 0.55; }
.${ROOT_CLASS}__switch { position: relative; flex: none; width: 32px; height: 20px; margin-left: auto; border: 0; border-radius: 10px; background: color-mix(in srgb, currentColor 20%, transparent); cursor: pointer; transition: background 120ms ease; }
.${ROOT_CLASS}__switch > span { position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgb(0 0 0 / 0.3); transition: transform 120ms ease; }
.${ROOT_CLASS}__switch[aria-checked="true"] { background: var(--sand-bg-accent-primary, #1680f3); }
.${ROOT_CLASS}__switch[aria-checked="true"] > span { transform: translateX(12px); }
.${ROOT_CLASS}__proactive-box { display: flex; flex-direction: column; gap: 10px; padding: 12px 14px 14px; border-top: 0.5px solid var(--sand-border-tertiary-translucent, color-mix(in srgb, currentColor 10%, transparent)); }
.${ROOT_CLASS}__proactive-head { display: flex; flex-direction: column; gap: 3px; }
.${ROOT_CLASS}__proactive-persona { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 13px; }
.${ROOT_CLASS}__proactive-pill { padding: 2px 8px; border-radius: 9999px; background: var(--sand-bg-secondary, color-mix(in srgb, currentColor 7%, transparent)); font-size: 11.5px; font-weight: 500; }
.${ROOT_CLASS}__proactive-tone { font-size: 12px; color: var(--sand-text-secondary, color-mix(in srgb, currentColor 65%, transparent)); line-height: 1.4; }
.${ROOT_CLASS}__proactive-rows { display: flex; flex-direction: column; gap: 8px; }
.${ROOT_CLASS}__proactive-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 13px; }
.${ROOT_CLASS}__proactive-row > span { flex: none; color: var(--sand-text-primary, inherit); }
.${ROOT_CLASS}__proactive-row select {
  appearance: none; -webkit-appearance: none; flex: 1 1 auto; min-width: 0; max-width: 176px; height: 30px;
  padding: 0 26px 0 10px; border-radius: 8px;
  border: 0.5px solid var(--sand-border-secondary-translucent, color-mix(in srgb, currentColor 16%, transparent));
  background-color: var(--sand-bg-secondary, color-mix(in srgb, currentColor 5%, transparent));
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='13' height='13' viewBox='0 0 24 24' fill='none' stroke='%23888890' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
  background-repeat: no-repeat; background-position: right 8px center; background-size: 13px 13px;
  color: inherit; font-size: 12px; font-family: inherit; box-sizing: border-box; cursor: pointer;
}
.${ROOT_CLASS}__proactive-quiet-times { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.${ROOT_CLASS}__proactive-quiet-times[hidden] { display: none !important; }
.${ROOT_CLASS}__proactive-quiet-times label { display: flex; flex-direction: column; gap: 4px; font-size: 11px; color: var(--sand-text-secondary, color-mix(in srgb, currentColor 65%, transparent)); }
.${ROOT_CLASS}__proactive-quiet-times input[type="time"],
.${ROOT_CLASS}__proactive-hint {
  width: 100%; height: 30px; padding: 0 10px; border-radius: 8px;
  border: 0.5px solid var(--sand-border-secondary-translucent, color-mix(in srgb, currentColor 16%, transparent));
  background: var(--sand-bg-secondary, color-mix(in srgb, currentColor 5%, transparent));
  color: inherit; font-size: 12px; font-family: inherit; font-variant-numeric: tabular-nums; box-sizing: border-box;
}
.${ROOT_CLASS}__proactive-row select option { background: var(--sand-bg-elevated, #1c1c1e); color: var(--sand-text-primary, #f5f5f7); }
html[data-theme*="light"] .${ROOT_CLASS}__proactive-row select option,
html.light .${ROOT_CLASS}__proactive-row select option { background: var(--sand-bg-elevated, #ffffff); color: var(--sand-text-primary, #141414); }
@media (prefers-color-scheme: light) {
  html:not([data-theme*="dark"]):not(.dark) .${ROOT_CLASS}__proactive-row select option { background: var(--sand-bg-elevated, #ffffff); color: var(--sand-text-primary, #141414); }
}
.${ROOT_CLASS}__proactive-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.${ROOT_CLASS}__pill-btn { font-family: inherit; height: 30px; padding: 0 13px; border-radius: 9999px; border: 0; background: var(--sand-bg-secondary, color-mix(in srgb, currentColor 8%, transparent)); box-shadow: inset 0 0 0 0.5px var(--sand-border-quaternary-translucent, color-mix(in srgb, currentColor 14%, transparent)); color: inherit; font-size: 12.5px; font-weight: 500; cursor: pointer; transition: background-color 140ms ease; }
.${ROOT_CLASS}__pill-btn:hover:not(:disabled) { background: var(--sand-bg-secondary-hover, color-mix(in srgb, currentColor 13%, transparent)); }
.${ROOT_CLASS}__pill-btn--primary { background: var(--sand-bg-primary, #18181b); box-shadow: none; color: var(--sand-text-inverted, #ffffff); font-weight: 500; }
.${ROOT_CLASS}__pill-btn--primary:hover:not(:disabled) { background: var(--sand-bg-primary-hover, #333336); }
.${ROOT_CLASS}__pill-btn:disabled { opacity: 0.55; cursor: default; }
.${ROOT_CLASS}__proactive-status { font-size: 11.5px; opacity: 0.78; flex: 1 1 100%; min-width: 0; line-height: 1.4; white-space: normal; word-break: break-word; }
.${ROOT_CLASS} button:focus-visible,
.${ROOT_CLASS} select:focus-visible,
.${ROOT_CLASS} input:focus-visible { outline: 2px solid var(--sand-border-focus-primary, #1e86fc); outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) {
  .${ROOT_CLASS}__switch, .${ROOT_CLASS}__switch > span { transition: none; }
}
`;

  function ensureStyle(doc) {
    if (doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = STYLE;
    (doc.head || doc.documentElement).appendChild(style);
  }

  return {
    STRINGS,
    PHONE_SPLIT_QUERY,
    modelSummary,
    usageSummary,
    formatCount,
    installBotProfile,
  };
});
