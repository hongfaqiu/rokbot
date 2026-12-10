import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');
const require = createRequire(import.meta.url);
const convDelete = require(path.join(REPO, 'mac/clients/desktop/conversation-delete.cjs'));

function createFakeDom({ innerWidth = 1024, isPhone = false, rows = [] } = {}) {
  const listeners = new Map();
  let timers = [];
  let nextTimerId = 1;

  class FakeClassList {
    constructor(el) {
      this.el = el;
      this.set = new Set();
    }
    add(...names) { names.forEach(n => this.set.add(n)); }
    remove(...names) { names.forEach(n => this.set.delete(n)); }
    contains(n) { return this.set.has(n); }
    toggle(n, force) {
      if (force === undefined) {
        if (this.set.has(n)) { this.set.delete(n); return false; }
        this.set.add(n); return true;
      }
      if (force) this.set.add(n); else this.set.delete(n);
      return Boolean(force);
    }
  }

  class FakeElement {
    constructor(tagName) {
      this.tagName = String(tagName || 'div').toUpperCase();
      this.children = [];
      this.parentElement = null;
      this.attributes = new Map();
      this.dataset = {};
      this.style = {};
      this.classList = new FakeClassList(this);
      this.listeners = new Map();
      this.disabled = false;
      this.hidden = false;
      this.isConnected = true;
      this._textContent = '';
      this._innerHTML = '';
    }
    set className(val) {
      this.classList.set = new Set(String(val || '').split(/\s+/).filter(Boolean));
    }
    get className() {
      return [...this.classList.set].join(' ');
    }
    set id(val) { this.setAttribute('id', val); }
    get id() { return this.getAttribute('id') || ''; }
    set textContent(val) {
      this._textContent = String(val ?? '');
      this.children = [];
    }
    get textContent() {
      if (this.children.length === 0) return this._textContent;
      return this._textContent + this.children.map(c => c.textContent).join(' ');
    }
    set innerHTML(val) {
      this._innerHTML = String(val ?? '');
      if (this._innerHTML.includes('<span></span>')) {
        const span = new FakeElement('span');
        this.children = [span];
      } else {
        this.children = [];
      }
    }
    get innerHTML() { return this._innerHTML; }
    get firstChild() { return this.children[0] || null; }
    setAttribute(name, value) {
      const str = String(value);
      this.attributes.set(name, str);
      if (name.startsWith('data-')) {
        const camel = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        this.dataset[camel] = str;
      }
    }
    getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
    hasAttribute(name) { return this.attributes.has(name); }
    removeAttribute(name) {
      this.attributes.delete(name);
      if (name.startsWith('data-')) {
        const camel = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        delete this.dataset[camel];
      }
    }
    appendChild(child) {
      if (!child) return child;
      child.parentElement = this;
      child.isConnected = true;
      this.children.push(child);
      return child;
    }
    append(...nodes) {
      for (const n of nodes) this.appendChild(n);
    }
    prepend(child) {
      if (!child) return child;
      child.parentElement = this;
      child.isConnected = true;
      this.children.unshift(child);
      return child;
    }
    insertBefore(child, ref) {
      const idx = this.children.indexOf(ref);
      if (idx < 0) return this.appendChild(child);
      child.parentElement = this;
      child.isConnected = true;
      this.children.splice(idx, 0, child);
      return child;
    }
    remove() {
      if (this.parentElement) {
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) this.parentElement.children.splice(idx, 1);
      }
      this.parentElement = null;
      this.isConnected = false;
    }
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentElement;
      }
      return false;
    }
    matchesSelector(sel) {
      for (const part of sel.split(',').map(s => s.trim()).filter(Boolean)) {
        if (matchesCompound(this, part)) return true;
      }
      return false;
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matchesSelector(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const visit = node => {
        for (const child of node.children) {
          if (child.matchesSelector(sel)) out.push(child);
          visit(child);
        }
      };
      visit(this);
      return out;
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatchEvent(ev) {
      ev.target = ev.target || this;
      let cur = this;
      const chain = [];
      while (cur) { chain.unshift(cur); cur = cur.parentElement; }
      for (const node of chain) {
        const docList = node === doc ? (listeners.get(ev.type) || []) : (node.listeners.get(ev.type) || []);
        for (const fn of [...docList]) fn(ev);
      }
      if (chain[0] !== doc) {
        for (const fn of [...(listeners.get(ev.type) || [])]) fn(ev);
      }
      return !ev.defaultPrevented;
    }
    getBoundingClientRect() { return { width: 220, height: 160, left: 0, top: 0 }; }
  }

  function matchesSimple(el, token) {
    let rest = token;
    while (rest.length > 0) {
      if (rest.startsWith('.')) {
        const m = /^\.([A-Za-z0-9_-]+)/.exec(rest);
        if (!m || !el.classList.contains(m[1])) return false;
        rest = rest.slice(m[0].length);
      } else if (rest.startsWith('#')) {
        const m = /^#([A-Za-z0-9_-]+)/.exec(rest);
        if (!m || el.id !== m[1]) return false;
        rest = rest.slice(m[0].length);
      } else if (rest.startsWith('[')) {
        const m = /^\[([^=\]]+)(?:="([^"]*)")?\]/.exec(rest);
        if (!m) return false;
        const val = el.getAttribute(m[1]);
        if (m[2] !== undefined) {
          if (val !== m[2]) return false;
        } else if (val === null) return false;
        rest = rest.slice(m[0].length);
      } else {
        const m = /^([A-Za-z0-9_-]+)/.exec(rest);
        if (!m || el.tagName.toLowerCase() !== m[1].toLowerCase()) return false;
        rest = rest.slice(m[0].length);
      }
    }
    return true;
  }

  function matchesCompound(el, sel) {
    const tokens = sel.trim().split(/\s+/);
    if (!matchesSimple(el, tokens[tokens.length - 1])) return false;
    let cur = el.parentElement;
    for (let i = tokens.length - 2; i >= 0; i -= 1) {
      while (cur && !matchesSimple(cur, tokens[i])) cur = cur.parentElement;
      if (!cur) return false;
      cur = cur.parentElement;
    }
    return true;
  }

  const docEl = new FakeElement('html');
  docEl.lang = 'zh-CN';
  if (isPhone) docEl.classList.add('rokbot-phone');
  const head = new FakeElement('head');
  const body = new FakeElement('body');
  docEl.append(head, body);

  const sidebar = new FakeElement('aside');
  sidebar.className = 'sand-agents-sidebar';
  body.appendChild(sidebar);

  for (const r of rows) {
    const item = new FakeElement('div');
    item.className = 'sand-agent-item';
    item.setAttribute('data-agent-id', r.id);
    const nameEl = new FakeElement('span');
    nameEl.className = 'sand-agent-item__name';
    nameEl.textContent = r.name;
    item.appendChild(nameEl);
    sidebar.appendChild(item);
  }

  const doc = {
    documentElement: docEl,
    head,
    body,
    createElement: tag => new FakeElement(tag),
    getElementById: id => docEl.querySelector(`#${id}`),
    querySelector: sel => docEl.querySelector(sel),
    querySelectorAll: sel => docEl.querySelectorAll(sel),
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent: ev => {
      for (const fn of [...(listeners.get(ev.type) || [])]) fn(ev);
    },
  };

  class FakeEvent {
    constructor(type, init = {}) {
      this.type = type;
      Object.assign(this, init);
      this.defaultPrevented = false;
      this.propagationStopped = false;
      this.immediateStopped = false;
    }
    preventDefault() { this.defaultPrevented = true; }
    stopPropagation() { this.propagationStopped = true; }
    stopImmediatePropagation() { this.immediateStopped = true; }
  }

  const win = {
    innerWidth,
    innerHeight: 840,
    MouseEvent: FakeEvent,
    KeyboardEvent: FakeEvent,
    Event: FakeEvent,
    setTimeout: (fn, ms) => {
      const id = nextTimerId++;
      timers.push({ id, fn, ms, cleared: false });
      return id;
    },
    clearTimeout: id => {
      for (const t of timers) if (t.id === id) t.cleared = true;
    },
    flushTimers: () => {
      const pending = timers.filter(t => !t.cleared);
      timers = [];
      for (const t of pending) t.fn();
    },
  };

  return { doc, win, docEl, body, sidebar, FakeEvent };
}

test('pure helpers normalizeIds, extractRowInfo, computeRangeSelection, buildConfirmCopy', () => {
  assert.deepEqual(convDelete.normalizeIds([' a ', '', 'b', 'a', null, 'c']), ['a', 'b', 'c']);
  assert.deepEqual(
    [...convDelete.computeRangeSelection(['b1', 'b2', 'b3', 'b4'], 'b1', 'b3', new Set(['b1']), true)],
    ['b1', 'b2', 'b3'],
  );
  assert.deepEqual(
    [...convDelete.computeRangeSelection(['b1', 'b2', 'b3', 'b4'], 'b2', 'b3', new Set(['b1', 'b2', 'b3']), false)],
    ['b1'],
  );
  const singleZh = convDelete.buildConfirmCopy([{ id: '1', name: '助手 A' }], 'zh-CN');
  assert.equal(singleZh.title, '删除“助手 A”？');
  const multiEn = convDelete.buildConfirmCopy([
    { id: '1', name: 'A' }, { id: '2', name: 'B' }, { id: '3', name: 'C' },
    { id: '4', name: 'D' }, { id: '5', name: 'E' }, { id: '6', name: 'F' },
  ], 'en-US');
  assert.equal(multiEn.title, 'Delete 6 conversations?');
  assert.equal(multiEn.previewNames.length, 5);
  assert.equal(multiEn.extraText, 'and 6 more');
});

test('long-press opens action menu, suppresses follow-up click, and deletes single conversation', async () => {
  const deletedCalls = [];
  const dom = createFakeDom({
    rows: [
      { id: 'bot-1', name: 'Researcher' },
      { id: 'bot-2', name: 'Coder' },
    ],
  });
  const handle = convDelete.installConversationDelete({
    document: dom.doc,
    window: dom.win,
    locale: 'zh-CN',
    deleteAgents: async ids => {
      deletedCalls.push(ids);
      return { deletedIds: ids };
    },
  });
  assert.ok(handle);

  const row1 = dom.sidebar.querySelector('[data-agent-id="bot-1"]');
  row1.dispatchEvent(new dom.FakeEvent('pointerdown', { button: 0, clientX: 60, clientY: 120, pointerId: 1 }));
  dom.win.flushTimers();

  const menu = dom.body.querySelector('.rokbot-conv-menu');
  assert.ok(menu, 'action menu must open on long-press');
  assert.equal(dom.docEl.hasAttribute('data-rokbot-conv-longpress'), true);

  const clickAfterLongPress = new dom.FakeEvent('click', {});
  row1.dispatchEvent(clickAfterLongPress);
  assert.equal(clickAfterLongPress.defaultPrevented, true, 'click right after long-press must be suppressed');

  menu.querySelector('[data-conv-action="delete"]').dispatchEvent(new dom.FakeEvent('click', {}));
  const confirmBtn = dom.body.querySelector('[data-conv-confirm="delete"]');
  assert.ok(confirmBtn, 'confirmation dialog must appear');
  await confirmBtn.dispatchEvent(new dom.FakeEvent('click', {}));
  await new Promise(r => setTimeout(r, 0));

  assert.deepEqual(deletedCalls, [['bot-1']]);
  assert.equal(dom.body.querySelector('.rokbot-conv-modal-backdrop'), null);
});

test('long-press -> multi-select mode supports toggling, Shift+Click range, Select All, Escape, and batch delete', async () => {
  const deletedCalls = [];
  const dom = createFakeDom({
    innerWidth: 390,
    isPhone: true,
    rows: [
      { id: 'bot-1', name: 'Bot One' },
      { id: 'bot-2', name: 'Bot Two' },
      { id: 'bot-3', name: 'Bot Three' },
    ],
  });
  const handle = convDelete.installConversationDelete({
    document: dom.doc,
    window: dom.win,
    locale: 'zh-CN',
    deleteAgents: async ids => {
      deletedCalls.push(ids);
      return { deletedIds: ids };
    },
  });

  const rows = dom.sidebar.querySelectorAll('.sand-agent-item');
  rows[0].dispatchEvent(new dom.FakeEvent('touchstart', { touches: [{ clientX: 50, clientY: 110 }] }));
  dom.win.flushTimers();

  const backdrop = dom.body.querySelector('.rokbot-conv-menu-backdrop');
  assert.equal(backdrop.getAttribute('data-sheet'), 'true', 'phone layout renders bottom sheet');
  backdrop.querySelector('[data-conv-action="multi"]').dispatchEvent(new dom.FakeEvent('click', {}));

  assert.equal(handle.isSelectMode(), true);
  assert.deepEqual(handle.selectedIds(), ['bot-1']);
  assert.equal(rows[0].getAttribute('data-rokbot-conv-selected'), 'true');

  // Shift+click row 3 selects bot-1..bot-3
  const shiftEv = new dom.FakeEvent('click', { shiftKey: true });
  rows[2].dispatchEvent(shiftEv);
  assert.equal(shiftEv.defaultPrevented, true);
  assert.deepEqual(handle.selectedIds(), ['bot-1', 'bot-2', 'bot-3']);

  // Deselect all then Select all
  dom.sidebar.querySelector('[data-conv-bar="select-all"]').dispatchEvent(new dom.FakeEvent('click', {}));
  assert.deepEqual(handle.selectedIds(), []);
  dom.sidebar.querySelector('[data-conv-bar="select-all"]').dispatchEvent(new dom.FakeEvent('click', {}));
  assert.deepEqual(handle.selectedIds(), ['bot-1', 'bot-2', 'bot-3']);

  // Batch delete
  dom.sidebar.querySelector('[data-conv-bar="delete"]').dispatchEvent(new dom.FakeEvent('click', {}));
  const confirmBtn = dom.body.querySelector('[data-conv-confirm="delete"]');
  assert.ok(confirmBtn);
  await confirmBtn.dispatchEvent(new dom.FakeEvent('click', {}));
  await new Promise(r => setTimeout(r, 0));

  assert.deepEqual(deletedCalls, [['bot-1', 'bot-2', 'bot-3']]);
  assert.equal(handle.isSelectMode(), false);

  // Enter select mode again and test handleBack()
  handle.enterSelectMode('bot-2', 'Bot Two');
  assert.equal(handle.isSelectMode(), true);
  assert.equal(handle.handleBack(), true);
  assert.equal(handle.isSelectMode(), false);
  assert.equal(handle.handleBack(), false);
});

test('desktop main.mjs and preload.cjs wire rokbot-local:delete-agents and conversation-delete-loader.cjs', async () => {
  const mainSrc = await readFile(path.join(REPO, 'mac/clients/desktop/main.mjs'), 'utf8');
  const preloadSrc = await readFile(path.join(REPO, 'mac/clients/desktop/preload.cjs'), 'utf8');
  const loaderSrc = await readFile(path.join(REPO, 'mac/clients/desktop/conversation-delete-loader.cjs'), 'utf8');
  assert.match(mainSrc, /ipcMain\.handle\('rokbot-local:delete-agents'/);
  assert.match(mainSrc, /gateway\.command\('deleteAgents'/);
  assert.ok(preloadSrc.includes("require('./conversation-delete-loader.cjs')"));
  assert.match(preloadSrc, /deleteAgents:\s*ids\s*=>\s*ipcRenderer\.invoke\('rokbot-local:delete-agents',\s*\{\s*ids\s*\}\)/);
  assert.ok(loaderSrc.includes("require('./conversation-delete.cjs')"));
  assert.ok(loaderSrc.includes("ipcRenderer.invoke('rokbot-local:delete-agents', { ids })"));
});
