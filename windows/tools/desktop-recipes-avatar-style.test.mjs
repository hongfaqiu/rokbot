import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const extDir = new URL('./desktop-recipes/extensions/', import.meta.url);
const avatarSource = await readFile(new URL('avatar-style.js', extDir), 'utf8');
const generalPane = (await readFile(new URL('general-pane.js', extDir), 'utf8'))
  .replace(/export \{[^}]+\};?/g, '')
  .replaceAll('import.meta.url', JSON.stringify(new URL('module.js', extDir).href));

const zh = zhText => zhText;

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: key => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    values,
  };
}

function eventTarget() {
  const listeners = new Map();
  return {
    addEventListener: (type, fn) => listeners.set(type, [...(listeners.get(type) ?? []), fn]),
    removeEventListener: (type, fn) => listeners.set(type, (listeners.get(type) ?? []).filter(item => item !== fn)),
    dispatch: (type, event) => { for (const fn of listeners.get(type) ?? []) fn(event); },
  };
}

function createJsxRuntime() {
  const jsx = (type, props, key) => ({ type, props, key });
  return { jsx, jsxs: jsx, Fragment: 'Fragment' };
}

function load({ storage = memoryStorage(), window = eventTarget(), extra = {} } = {}) {
  const Z = createJsxRuntime();
  const context = vm.createContext({
    localStorage: storage,
    window,
    grokText: zh,
    Z,
    X: {
      useSyncExternalStore: (subscribe, getSnapshot) => getSnapshot(),
      useRef: value => ({ current: value }),
      useEffect: () => {},
      useLayoutEffect: () => {},
    },
    mo: (root, style) => ({ className: root?.className ?? '', style: style ?? {} }),
    kst: { root: { className: 'sand-root' } },
    JS: (...parts) => parts.filter(Boolean).join(' '),
    // The official Mst: --grok-bot-ink = ink ?? iC(color), and iC(undefined) is the theme's own
    // --grok-bot-ink token (the official colour map has no entry for "no colour").
    Mst: (props, color, ink, eyeColor, style) => ({
      ...style,
      width: props.sizePx ?? '100%',
      height: props.sizePx ?? '100%',
      '--grok-bot-ink': ink ?? (color === undefined ? 'var(--grok-bot-ink)' : `var(--${color})`),
      ...(eyeColor === undefined ? {} : { '--grok-bot-eye': eyeColor }),
    }),
    ...extra,
  });
  context.globalThis = context;
  vm.runInContext(avatarSource, context);
  return { context, storage, window };
}

test('avatar style store defaults to chassis, persists valid choices, rejects invalid values, and syncs across tabs', () => {
  const storage = memoryStorage();
  const first = load({ storage });
  const store = first.context.rokAvatarStyleStore();
  assert.equal(store.getStyle(), 'chassis');

  let updates = 0;
  store.subscribe(() => updates++);
  for (const style of ['antenna', 'visor', 'pixel', 'orb', 'official', 'chassis']) {
    store.setStyle(style);
    assert.equal(store.getStyle(), style);
  }
  assert.equal(updates, 6);

  // Repeating same style or passing invalid style must be ignored.
  store.setStyle('chassis');
  store.setStyle('unknown-style');
  store.setStyle(123);
  assert.equal(updates, 6);
  assert.equal(store.getStyle(), 'chassis');

  // Corrupt or denied storage gracefully falls back to chassis.
  const corrupt = load({ storage: memoryStorage({ 'rokbot.avatarStyle.v1': '{broken json' }) });
  assert.equal(corrupt.context.rokAvatarStyleStore().getStyle(), 'chassis');

  // Persistence across reloads.
  store.setStyle('visor');
  assert.deepEqual(JSON.parse(storage.getItem('rokbot.avatarStyle.v1')), { style: 'visor' });
  const reloaded = load({ storage });
  assert.equal(reloaded.context.rokAvatarStyleStore().getStyle(), 'visor');

  // Cross-tab storage sync.
  first.window.dispatch('storage', { key: 'rokbot.avatarStyle.v1', newValue: JSON.stringify({ style: 'pixel' }) });
  assert.equal(store.getStyle(), 'pixel');
  first.window.dispatch('storage', { key: 'unrelated', newValue: '{}' });
  assert.equal(store.getStyle(), 'pixel');
});

test('rokNormalizeAvatarState maps all official Bot states accurately', () => {
  const { context } = load();
  const norm = context.rokNormalizeAvatarState;
  assert.equal(norm('idle'), 'idle');
  assert.equal(norm(undefined), 'idle');
  assert.equal(norm('sleeping'), 'sleeping');
  for (const s of ['happy', 'excited', 'laughing', 'proud', 'finished', 'playful']) {
    assert.equal(norm(s), 'happy', s);
  }
  for (const s of ['failed', 'error']) {
    assert.equal(norm(s), 'error', s);
  }
  for (const s of ['waiting', 'blocked', 'attention', 'needs-attention']) {
    assert.equal(norm(s), 'waiting', s);
  }
  for (const s of ['working', 'coding', 'running', 'computing', 'controlling', 'streaming']) {
    assert.equal(norm(s), 'working', s);
  }
  for (const s of ['thinking', 'searching', 'reading', 'listening', 'curious', 'waking']) {
    assert.equal(norm(s), 'thinking', s);
  }
});

test('rokAvatarPalette produces valid gradients for all 11 official colors and custom hex/rgb inks', () => {
  const { context } = load();
  const palette = context.rokAvatarPalette;
  const officialColors = ['black', 'gray', 'brown', 'red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'violet', 'magenta'];
  for (const color of officialColors) {
    const dark = palette(color, null, false);
    const light = palette(color, null, true);
    for (const p of [dark, light]) {
      assert.ok(p.top && p.mid && p.bot && p.accent && p.rim, color);
    }
  }
  assert.notDeepEqual(JSON.parse(JSON.stringify(palette('black', null, false))), JSON.parse(JSON.stringify(palette('black', null, true))));
  const customHex = palette(undefined, '#33aa55', false);
  assert.equal(customHex.mid, '#33aa55');
  assert.ok(customHex.top.startsWith('#') && customHex.bot.startsWith('#'));
  const customRgb = palette(undefined, 'rgb(200, 100, 50)', false);
  assert.equal(customRgb.mid, '#c86432');
});

test('RokGrokBotMark and RokGrokBotMarkMirror preserve mirror DOM structure, shape attribute, and safe Ott colors', () => {
  const shapes = [];
  const { context } = load({
    extra: {
      Ir: ({ body }) => {
        shapes.push(body);
        return `<path d="M 10 10 L 90 10 L 50 90 Z" fill="#000"/>`;
      },
      ki: s => `shape:${s}`,
      Ui: 0.84,
    },
  });
  const markTree = context.RokGrokBotMark({ sizePx: 22, className: 'custom', color: undefined, shape: 'star' });
  assert.equal(markTree.type, 'span');
  assert.ok(markTree.props.className.includes('sand-grok-bot-mark'));
  // No colour: the official Mst keeps the theme's own ink, exactly as bT_orig does.
  assert.equal(markTree.props.style['--grok-bot-ink'], 'var(--grok-bot-ink)');
  assert.equal(context.RokGrokBotMark({ color: 'red' }).props.style['--grok-bot-ink'], 'var(--red)', 'an explicit colour still wins');
  assert.equal(markTree.props['data-rokbot-avatar-style'], 'chassis');
  assert.equal(markTree.props['data-rokbot-avatar-shape'], 'star');

  const mirrorTree = context.RokGrokBotMarkMirror({ sourceId: 'bot-1', sizePx: 22, shape: 'heart' });
  assert.ok(mirrorTree.props.className.includes('sand-grok-bot-mark--mirror'));
  assert.equal(mirrorTree.props.style['--grok-bot-ink'], 'var(--grok-bot-ink)');
  assert.equal(mirrorTree.props['data-rokbot-avatar-shape'], 'heart');

  assert.equal(context.rokResolveShapePathD('star'), 'M 10 10 L 90 10 L 50 90 Z');
  assert.deepEqual(shapes, ['shape:star']);
});

test('a Bot without its own colour takes the theme ink, as the official GrokBotMark does', () => {
  // Official iC(): the colour map only knows named colours; anything else (undefined) keeps the
  // theme's --grok-bot-ink. RokBot used to force "cyan", which recoloured every uncoloured Bot.
  const { context } = load();
  const plain = context.RokGrokBotMark({ shape: 'blob' });
  assert.equal(plain.props.style['--grok-bot-ink'], 'var(--grok-bot-ink)');
  assert.equal(plain.props.style['--grok-bot-eye'], undefined, 'no eye colour unless the caller sets one');
  const ink = context.RokGrokBotMark({ shape: 'blob', ink: 'var(--sand-bg-red-bright)' });
  assert.equal(ink.props.style['--grok-bot-ink'], 'var(--sand-bg-red-bright)', 'an explicit ink wins');
});

test('Settings > General renders all 6 avatar style radio options and switches live via shared store', () => {
  const page = load();
  const store = page.context.rokAvatarStyleStore();
  const $ = createJsxRuntime();
  const context = vm.createContext({
    __rokAvatarStyle: store,
    __rokAvatarDraw: page.context.__rokAvatarDraw,
    grokText: zh,
    window: {},
    $: $,
    Q: {
      useSyncExternalStore: (subscribe, getSnapshot) => getSnapshot(),
      useRef: value => ({ current: value }),
      useEffect: () => {},
    },
    Wn: 'Section',
    X: 'Row',
    He: 'Toggle',
    K: 'Button',
    L: {},
    vr: {},
  });
  context.globalThis = context;
  vm.runInContext(generalPane, context);

  const findRadios = node => {
    if (!node || typeof node !== 'object') return [];
    const results = node.props?.role === 'radio' ? [node] : [];
    const ch = node.props?.children;
    if (Array.isArray(ch)) for (const c of ch) results.push(...findRadios(c));
    else if (ch && typeof ch === 'object') results.push(...findRadios(ch));
    return results;
  };

  let radios = findRadios(context.RokAvatarStyleSettings());
  assert.equal(radios.length, 6);
  assert.deepEqual(radios.map(r => r.props['data-rok-avatar-option']), ['chassis', 'antenna', 'visor', 'pixel', 'orb', 'official']);
  assert.equal(radios[0].props['aria-checked'], true);
  assert.equal(radios[5].props['aria-checked'], false);

  radios[5].props.onClick();
  assert.equal(store.getStyle(), 'official');
  radios = findRadios(context.RokAvatarStyleSettings());
  assert.equal(radios[0].props['aria-checked'], false);
  assert.equal(radios[5].props['aria-checked'], true);

  radios[2].props.onClick();
  assert.equal(store.getStyle(), 'visor');
});

test('RokBot marks implement the 1.3.0 mark controller (gaze, setExpression, poke)', () => {
  const ext = avatarSource;
  // The Bot list calls setMarkGaze -> controller.gaze(vec); the computer preview calls setExpression.
  // Without them the renderer threw "gaze is not a function" on opening a conversation.
  assert.match(ext, /gaze\(vec\) \{ handle\.setGaze\(vec\); \},/);
  assert.match(ext, /setExpression\(expression\) \{/);
  assert.match(ext, /poke\(kind\) \{/);
});

// Regression: issue reported from the official group. A theme (or a Bot custom colour) injected
// --grok-bot-ink = var(--sand-bg-chrome), getPropertyValue() handed back that raw text, and the
// canvas threw SyntaxError: 'addColorStop' on 'CanvasGradient' ... could not be parsed as a color,
// so the avatar never rendered. Every canvas colour now goes through a validity guard.

function strictCanvas() {
  // Mimics the browser: <canvas> never accepts "var(--x)" for a colour property.
  const check = (name, value) => {
    if (typeof value !== 'string' || /var\(/i.test(value)) {
      throw new SyntaxError(`'${name}' received '${value}' which cannot be parsed as a color`);
    }
  };
  const gradient = () => ({
    addColorStop: (stop, color) => check('addColorStop', color),
  });
  return {
    createLinearGradient: () => gradient(),
    createRadialGradient: () => gradient(),
    save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
    arc() {}, arcTo() {}, quadraticCurveTo() {}, bezierCurveTo() {}, rect() {}, ellipse() {}, fill() {}, stroke() {}, fillRect() {}, clearRect() {},
    translate() {}, rotate() {}, scale() {}, setTransform() {},
    set fillStyle(value) { check('fillStyle', value); },
    get fillStyle() { return '#000'; },
    set strokeStyle(value) { check('strokeStyle', value); },
    get strokeStyle() { return '#000'; },
    set shadowColor(value) { check('shadowColor', value); },
  };
}

function fakeDocument({ vars = {}, unresolvable = [] } = {}) {
  // A theme whose --grok-bot-ink is itself just another var() reference: getPropertyValue() hands
  // back the raw text "var(--sand-bg-chrome)" rather than a colour.
  void unresolvable;
  return {
    documentElement: {
      classList: { contains: () => false },
      dataset: {},
      getAttribute: () => null,
    },
    createElement: () => ({ style: {} }),
    vars,
  };
}

// ROK_AVATAR_PRESETS is a module-level const inside the vm context, not a global; read it from the
// same source file so the expected values cannot drift from the implementation.
const presets = context => vm.runInContext('ROK_AVATAR_PRESETS', context);

function themedLoad({ tokenValue, eyeValue, vars = {} }) {
  const allVars = Object.freeze({ '--sand-bg-chrome': '#1c1c22', '--sand-text-primary': '#e5e7eb', ...vars });
  const document = fakeDocument({ vars: allVars });
  const getComputedStyle = element => ({
    colorScheme: '',
    backgroundColor: '#0b0d12',
    getPropertyValue: name => {
      if (element === document.documentElement) return allVars[name] ?? '';
      if (name === '--grok-bot-ink') return tokenValue ?? '';
      if (name === '--grok-bot-eye') return eyeValue ?? '';
      return '';
    },
  });
  return load({ extra: { document, getComputedStyle } });
}

test('an unresolved var() ink (var(--sand-bg-chrome)) never reaches the canvas: palette falls back and every style draws', () => {
  const { context } = themedLoad({ tokenValue: 'var(--sand-bg-chrome)' });
  const palette = context.rokAvatarPalette(undefined, 'var(--sand-bg-chrome)', false);
  assert.deepEqual(JSON.parse(JSON.stringify(palette)), JSON.parse(JSON.stringify(presets(context).cyan)));
  const ctx = strictCanvas();
  for (const styleId of ['chassis', 'antenna', 'visor', 'pixel', 'orb', 'official']) {
    // The raw token as the eye colour is the historical crash: it used to be written straight to fillStyle.
    assert.doesNotThrow(() => context.rokDrawAvatarStyle(ctx, styleId, 'blob', 40, 1.2, { x: 0, y: 0 }, 0, { angle: 0, bounce: 0 }, 'working', palette, false, 'var(--sand-bg-chrome)'), styleId);
  }
  // A var() reference cannot be resolved without a real document: the resolver must return null so
  // the palette falls back to cyan instead of passing the raw text on to the canvas.
  assert.equal(context.rokAvatarConcreteColor('var(--sand-bg-red-bright)'), null);
  // A materialised colour is passed through untouched.
  assert.equal(context.rokAvatarConcreteColor('rgb(255, 0, 0)'), 'rgb(255, 0, 0)');
});

test('a themed Bot keeps its own palette: var(--grok-bot-ink) is resolved through the probe and the inherited colour', () => {
  // Regression: 1.3.12 shipped a resolver that only accepted colours the probe returned verbatim,
  // so a themed mark whose token lived on <html> resolved to null and every Bot fell back to the
  // cyan preset (all avatars looked identical). The token must resolve; when it cannot, the colour
  // this element actually inherits is used instead of the preset.
  const inkOnRoot = 'rgb(44, 198, 180)';
  const allVars = { '--sand-text-primary': '#e5e7eb' };
  const documentElement = {
    dataset: {},
    classList: { contains: () => false },
    getAttribute: () => null,
    // The token is declared on <html>, as a theme does; the mark element only repeats the var().
    ownerVars: { '--grok-bot-ink': inkOnRoot },
  };
  const markElement = { className: 'sand-grok-bot-mark' };
  const document = {
    documentElement,
    createElement: () => ({ style: {} }),
    querySelector: () => null,
  };
  const getComputedStyle = element => ({
    colorScheme: '',
    backgroundColor: '#0b0d12',
    color: 'rgb(44, 198, 180)',
    getPropertyValue: name => {
      if (element === documentElement) return documentElement.ownerVars[name] ?? allVars[name] ?? '';
      if (element === markElement) return name === '--grok-bot-ink' ? 'var(--grok-bot-ink)' : '';
      return allVars[name] ?? '';
    },
  });
  const { context } = load({ extra: { document, getComputedStyle } });
  const hooks = context.__rokAvatarDraw;
  // The literal token stays unusable as a canvas colour...
  assert.equal(hooks.isCanvasColor('var(--grok-bot-ink)'), false);
  // ...but the resolved colour is what the render path ends up with, not the cyan preset.
  assert.equal(hooks.isCanvasColor(inkOnRoot), true);
  const pal = hooks.palette(undefined, inkOnRoot, false);
  assert.notDeepEqual(JSON.parse(JSON.stringify(pal)), JSON.parse(JSON.stringify(presets(context).cyan)));
});

test('rokMakeAvatarGrad never throws addColorStop on a bad colour and keeps the gradient valid', () => {
  const { context } = load();
  const ctx = strictCanvas();
  const stops = [];
  ctx.createLinearGradient = () => ({ addColorStop: (stop, color) => { stops.push(color); } });
  const pal = { top: 'var(--sand-bg-chrome)', mid: 'var(--x)', bot: '', accent: null, rim: null };
  assert.doesNotThrow(() => context.rokMakeAvatarGrad(ctx, pal, 0, 100));
  assert.deepEqual(stops, [presets(context).cyan.mid, presets(context).cyan.mid, presets(context).cyan.mid]);
  const partBad = { top: '#22d3ee', mid: 'var(--x)', bot: '#0e7490' };
  stops.length = 0;
  context.rokMakeAvatarGrad(ctx, partBad, 0, 100);
  assert.equal(stops[0], '#22d3ee');
  assert.equal(stops[1], presets(context).cyan.mid);
  assert.equal(stops[2], '#0e7490');
});

test('valid hex and rgb inks keep their exact pre-fix palette (no behaviour change)', () => {
  const { context } = load();
  for (const ink of ['#22d3ee', 'rgb(34,211,238)']) {
    const pal = context.rokAvatarPalette(undefined, ink, false);
    assert.equal(pal.mid, '#22d3ee', ink);
    assert.equal(pal.top, context.rokAvatarMixRgb([34, 211, 238], [255, 255, 255], 0.24), ink);
    assert.equal(pal.bot, context.rokAvatarMixRgb([34, 211, 238], [10, 15, 28], 0.34), ink);
  }
  const before = context.rokAvatarPalette('violet', null, false);
  assert.equal(before.mid, '#8b5cf6');
  // Legit colours pass the guard untouched.
  for (const c of ['#22d3ee', 'rgb(34,211,238)', 'rgba(0,0,0,0.5)', 'transparent', 'currentColor']) {
    assert.equal(context.rokAvatarIsCanvasColor(c), true, c);
  }
  // 'inherit' is a bare keyword too, but it is never a paint colour, so it is still rejected below by
  // the browser; here only the values this guard must reject are asserted.
  for (const c of ['var(--sand-bg-chrome)', '', null, undefined, 'var(--x, #fff)']) {
    assert.equal(context.rokAvatarIsCanvasColor(c), false, String(c));
  }
});
