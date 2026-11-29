#!/usr/bin/env node
// Offline Hermes bytecode (HBC v98) index generator and lookup CLI.
//
// Reads a bundle (raw assets/index.android.bundle or a .xapk) and writes two
// deterministic, machine-readable products:
//
//   functions.json   function index: every function's name, offset, size,
//                    parameter count and register layout, the per-name index
//                    (sizes seen, sites) and the semantic sites each body uses
//                    (property reads, string loads, object literals, globals).
//   anchors.json     semantic anchor table: for each rule in hbc-anchors.mjs
//                    (the anchors the shipped byte patches depend on) where the
//                    function is in THIS bundle and, when the pinned size no
//                    longer matches, what moved (expected/actual size, old/new
//                    offset) instead of a bare "skipped".
//
// Both are read-only products. Nothing is written back to the bundle, so the
// 20-byte SHA-1 footer is untouched by design; no hermes-dec / hbctool output
// is needed at run time either (the opcode table is the repo's own
// ios/tools/hbc98/opcodes-v98.json).
//
//   node android/patchers/hbc-bundle-index.mjs build <bundle|.xapk> -o <dir>
//   node android/patchers/hbc-bundle-index.mjs fn <bundle|indexdir> SettingsSheet
//   node android/patchers/hbc-bundle-index.mjs diff <oldDir|old.json> <newDir|new.json>
//   node android/patchers/hbc-bundle-index.mjs anchors <indexdir>
//
// Regenerate once per App version (~1.5 s for 1.27 on an M-series Mac);
// afterwards lookups are instant.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  GLOBAL_KEY_PREFIX, loadOpcodes, nameKind, analyzeBundle, readFunction, readFullHeader, readHeader, readLayout,
  readSmallHeader, disassembleFunction, NAME_COMPILER, NAME_EMPTY, NAME_SOURCE,
} from './hbc-bundle.mjs';
import {
  PATCH_ANCHOR_RULES, RULES_FORMAT, SIZE_LABELS, analyzeIndexView, checkAnchors, checkStringWindow, describeRule, hex,
  normalizeRule,
} from './hbc-anchors.mjs';

export { analyzeIndexView, checkAnchors, describeRule };

export const FUNCTIONS_FORMAT = 'rokbot-hbc-function-index/v1';
export const ANCHORS_FORMAT = 'rokbot-hbc-anchor-table/v1';

/** Site kinds written to functions.json (symbolic; closures are raw offsets). */
export const SITE_KINDS = new Set(['id', 'string', 'literal']);

// ---------------------------------------------------------------------------
// Input: a raw bundle or an .xapk (zip whose base APK holds the bundle)
// ---------------------------------------------------------------------------

const ZIP_MAGIC = 0x04034b50;

async function loadBundle(file) {
  const fd = fs.openSync(file, 'r');
  const head = Buffer.alloc(4);
  try { fs.readSync(fd, head, 0, 4, 0); } finally { fs.closeSync(fd); }
  if (head.readUInt32LE(0) === ZIP_MAGIC) {
    const { readZip, entryBytes } = await import('./signing.mjs');
    const xapk = readZip(fs.readFileSync(file));
    const base = xapk.entries.find(e => /^[^/]+\.apk$/.test(e.name) && !/^config\./.test(e.name)) ||
      xapk.entries.find(e => /^[^/]+\.apk$/.test(e.name));
    if (!base) throw new Error(`${file}: no base APK entry`);
    const apk = readZip(entryBytes(base));
    const bundle = apk.entries.find(e => e.name === 'assets/index.android.bundle');
    if (!bundle) throw new Error(`${file}: ${base.name} has no assets/index.android.bundle`);
    return { buffer: entryBytes(bundle), container: path.basename(file), apk: base.name };
  }
  return { buffer: fs.readFileSync(file), container: path.basename(file), apk: null };
}

// ---------------------------------------------------------------------------
// Deterministic JSON (sorted keys, stable array order)
// ---------------------------------------------------------------------------

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

const toJson = obj => `${JSON.stringify(JSON.parse(stable(obj)), null, 2)}\n`;

// ---------------------------------------------------------------------------
// function index
// ---------------------------------------------------------------------------

/**
 * Builds functions.json from an analyzeBundle() result.
 * Sites are grouped per function and per global key: property reads ('id'),
 * string loads ('string'), object literals ('literal', key = joined shape keys)
 * and global reads ('global', key = <GLOBAL_KEY_PREFIX><name>).
 */
export function buildFunctionIndex(buffer, analysis, meta = {}) {
  const { header, layout, funcs, byName, sites, stats } = analysis;
  const nameIndex = [...byName.entries()]
    .map(([name, ids]) => ({
      name, kind: nameKind(name), count: ids.length, first: ids[0], tiers: [...new Set(ids.map(i => funcs[i].nameFrom))].sort(),
      sizes: [...new Set(ids.map(i => funcs[i].size))].sort((a, b) => a - b),
      offsets: ids.map(i => funcs[i].offset),
    }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const functions = funcs.map(f => ({
    index: f.index, name: f.name, nameFrom: f.nameFrom, nameId: f.nameIdSmall, nameIdFull: f.nameIdFull,
    offset: f.offset, end: f.offset + f.size, size: f.size, params: f.params, regs: f.regs,
    nonPtrRegs: f.nonPtrRegs, frame: f.frame, overflowed: f.overflowed, decodes: f.decodes,
  }));
  // { fnIndex: { id|string|literal|global: { name: [pc…] } } }. Closure sites are
  // intra-bundle callee offsets (kept in memory only, see analyzeBundle).
  const sitesByFn = Object.create(null);
  const keys = [...sites.keys()].filter(k => k.codePointAt(0) !== 1).sort();
  for (const key of keys) {
    for (const s of sites.get(key)) {
      if (!SITE_KINDS.has(s.kind)) continue;
      const k = String(s.fn);
      if (!(k in sitesByFn)) sitesByFn[k] = Object.create(null);
      const reg = sitesByFn[k];
      if (!(s.kind in reg)) reg[s.kind] = Object.create(null); // null prototype: "hasOwnProperty" is a property name
      const byName = reg[s.kind];
      const name = s.kind === 'literal' ? key.replace(/^#keys:/, '') : key;
      if (!(name in byName)) byName[name] = [];
      byName[name].push(s.pc);
    }
  }
  for (const reg of Object.values(sitesByFn)) {
    for (const byName of Object.values(reg)) for (const pcs of Object.values(byName)) pcs.sort((a, b) => a - b);
  }
  return {
    format: FUNCTIONS_FORMAT,
    generatedBy: 'android/patchers/hbc-bundle-index.mjs',
    bundle: {
      container: meta.container || null,
      apk: meta.apk || null,
      bytes: buffer.length,
      sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
      sourceHash: header.sourceHash,
      version: header.version,
      functionCount: header.functionCount,
      stringCount: header.stringCount,
      debugInfoOffset: header.debugInfoOffset,
      functionSourceCount: header.functionSourceCount,
    },
    layout: {
      fhOff: layout.fhOff, stOff: layout.stOff, ovOff: layout.ovOff, ssOff: layout.ssOff, lvOff: layout.lvOff,
      okOff: layout.okOff, shOff: layout.shOff, fsOff: layout.fsOff, codeStart: layout.codeStart, codeEnd: layout.codeEnd,
    },
    stats,
    names: nameIndex,
    functions,
    sites: sitesByFn,
  };
}

/** Builds anchors.json: every rule checked against the index, plus a summary. */
export function buildAnchorTable(view, { rules = PATCH_ANCHOR_RULES, generatedAt = null, bundle = null } = {}) {
  const { rules: results, summary } = checkAnchors(view, rules);
  return { format: ANCHORS_FORMAT, generatedAt, bundle, summary, sizeLabels: SIZE_LABELS, rules: results };
}

// ---------------------------------------------------------------------------
// build
// ---------------------------------------------------------------------------

export async function generateIndex(input, outDir, { rules = PATCH_ANCHOR_RULES, quiet = false, log = console.log } = {}) {
  const t0 = Date.now();
  const { buffer, container, apk } = await loadBundle(input);
  const tLoad = Date.now();
  const analysis = analyzeBundle(buffer, { closures: false });
  const tAnalyze = Date.now();
  const fnIndex = buildFunctionIndex(buffer, analysis, { container, apk });
  const tIndex = Date.now();
  const view = analyzeIndexView(analysis);
  const anchors = buildAnchorTable(view, { rules, bundle: fnIndex.bundle });
  // String-storage checks depend on absolute offsets, so they are reported (not
  // stored) to keep anchors.json stable when the bundle itself is unchanged.
  const windows = {};
  for (const r of rules.map(normalizeRule)) {
    const w = checkStringWindow(r.stringWindow, { buffer, header: analysis.header, layout: analysis.layout });
    if (w) windows[r.id] = w;
  }
  const tAnchors = Date.now();
  fs.mkdirSync(outDir, { recursive: true });
  const fnPath = path.join(outDir, 'functions.json');
  const anPath = path.join(outDir, 'anchors.json');
  fs.writeFileSync(fnPath, toJson(fnIndex));
  fs.writeFileSync(anPath, toJson(anchors));
  const size = p => fs.statSync(p).size;
  const timings = { loadMs: tLoad - t0, analyzeMs: tAnalyze - tLoad, indexMs: tIndex - tAnalyze, anchorsMs: tAnchors - tIndex, totalMs: tAnchors - t0 };
  if (!quiet) {
    log(`${container}${apk ? ` (${apk})` : ''}: ${fnIndex.bundle.bytes} bytes, sha256 ${fnIndex.bundle.sha256.slice(0, 12)}…, ${analysis.header.functionCount} functions, ${analysis.header.stringCount} strings`);
    log(`  ${fnPath} ${(size(fnPath) / 1e6).toFixed(2)} MB, ${anPath} ${(size(anPath) / 1e3).toFixed(1)} kB`);
    log(`  timings: ${Object.entries(timings).map(([k, v]) => `${k} ${v}ms`).join(', ')}`);
    for (const r of anchors.rules) log(`  ${describeRule(r)}`);
    for (const [id, w] of Object.entries(windows)) {
      log(`  string-window ${id}: ${w.status} — "${w.text}" inside "${w.host}" at ${w.textOffset === null ? '?' : hex(w.textOffset)} (limit ${hex(w.limit)})${w.status === 'out-of-range' ? ' → the rebrand will skip this bundle' : ''}`);
    }
  }
  return { fnIndex, anchors, windows, timings, files: { functions: fnPath, anchors: anPath } };
}

// ---------------------------------------------------------------------------
// Lookups and diffs over a written index
// ---------------------------------------------------------------------------

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function loadIndexArg(arg) {
  const file = fs.statSync(arg).isDirectory() ? path.join(arg, 'functions.json') : arg;
  return readJson(file);
}

export function findFunction(index, name) {
  const hits = index.names.find(n => n.name === name);
  if (!hits) return null;
  return { ...hits, entries: index.functions.filter(f => f.name === name) };
}

/** Files and body candidates that differ between two indexes of the same app. */
export function diffIndexes(oldIndex, newIndex) {
  const map = idx => {
    const m = new Map();
    for (const f of idx.functions) {
      if (!f.name) continue;
      if (!m.has(f.name)) m.set(f.name, []);
      m.get(f.name).push(f);
    }
    return m;
  };
  const a = map(oldIndex);
  const b = map(newIndex);
  const names = [...new Set([...a.keys(), ...b.keys()])].sort();
  const changed = [];
  const added = [];
  const removed = [];
  for (const name of names) {
    const oldFns = a.get(name) || [];
    const newFns = b.get(name) || [];
    if (!oldFns.length) { added.push({ name, sizes: newFns.map(f => f.size), offsets: newFns.map(f => hex(f.offset)) }); continue; }
    if (!newFns.length) { removed.push({ name, sizes: oldFns.map(f => f.size), offsets: oldFns.map(f => hex(f.offset)) }); continue; }
    // Every body counts (twins share offset and size, and gzip changes which
    // twins Hermes merges), so a moved or resized body always shows up.
    const sig = fns => fns.map(f => `${f.size}@${f.offset}`).sort().join(',');
    const oldSig = sig(oldFns);
    const newSig = sig(newFns);
    if (oldSig !== newSig) {
      const sameShape = oldFns.length === newFns.length && oldFns.map(f => f.size).sort().join() === newFns.map(f => f.size).sort().join();
      changed.push({
        name, count: [oldFns.length, newFns.length], sameShape,
        old: oldFns.map(f => ({ size: f.size, offset: hex(f.offset) })),
        new: newFns.map(f => ({ size: f.size, offset: hex(f.offset) })),
        message: sameShape
          ? `${name}: ${oldFns.length} function(s), same size, moved ${oldFns.map((f, i) => `${hex(f.offset)}->${hex(newFns[i] && newFns[i].offset)}`).join(' ')}`
          : `${name}: size ${oldFns.map(f => f.size).join('/')} -> ${newFns.map(f => f.size).join('/')}; offset ${oldFns.map(f => hex(f.offset)).join('/')} -> ${newFns.map(f => hex(f.offset)).join('/')}`,
      });
    }
  }
  return {
    old: { sha256: oldIndex.bundle && oldIndex.bundle.sha256, functions: oldIndex.bundle && oldIndex.bundle.functionCount },
    new: { sha256: newIndex.bundle && newIndex.bundle.sha256, functions: newIndex.bundle && newIndex.bundle.functionCount },
    summary: { changed: changed.length, added: added.length, removed: removed.length },
    changed, added, removed,
  };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const USAGE = `usage:
  node hbc-bundle-index.mjs build <bundle|.xapk> -o <dir> [--rules rules.json] [-q]
  node hbc-bundle-index.mjs fn <indexdir|functions.json> <name>
  node hbc-bundle-index.mjs anchors <indexdir>
  node hbc-bundle-index.mjs diff <old indexdir|functions.json> <new indexdir|functions.json>
  node hbc-bundle-index.mjs check <bundle|.xapk> [--rules rules.json]

--rules FILE  anchor rules to check instead of the built-in PATCH_ANCHOR_RULES`;

function parseArgs(argv) {
  const opts = { cmd: argv[0], input: null, out: null, rules: null, quiet: false, ins: false, rest: [] };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-o' || a === '--out') opts.out = argv[++i];
    else if (a === '--rules') opts.rules = argv[++i];
    else if (a === '-q' || a === '--quiet') opts.quiet = true;
    else if (a === '-h' || a === '--help') opts.help = true;
    else if (!opts.input) opts.input = a;
    else opts.rest.push(a);
  }
  return opts;
}

async function main(argv) {
  const opts = parseArgs(argv);
  if (opts.help || !opts.cmd) { console.log(USAGE); process.exit(opts.help ? 0 : 2); }
  if (opts.cmd === 'build') {
    if (!opts.input) { console.log(USAGE); process.exit(2); }
    const out = opts.out || path.join(path.dirname(path.resolve(opts.input)), `${path.basename(opts.input).replace(/\.(xapk|apk|bundle)$/, '')}-hbc-index`);
    const rules = opts.rules ? (r => (Array.isArray(r) ? r : r.rules))(readJson(opts.rules)) : PATCH_ANCHOR_RULES;
    await generateIndex(opts.input, out, { rules, quiet: opts.quiet });
    return;
  }
  if (opts.cmd === 'fn') {
    const index = loadIndexArg(opts.input);
    const name = opts.rest[0];
    const found = findFunction(index, name);
    if (!found) { console.log(`${name}: not in index`); process.exit(1); }
    console.log(`${name}: ${found.count} function(s), kinds ${found.kind}, sizes ${found.sizes.join('/')}`);
    for (const f of found.entries) {
      console.log(`  #${f.index} @${hex(f.offset)} size ${f.size} params ${f.params} regs ${f.regs}+${f.nonPtrRegs} frame ${f.frame}${f.overflowed ? ' (overflowed header)' : ''}`);
      const sites = index.sites[String(f.index)] || {};
      for (const [kind, byName] of Object.entries(sites)) {
        for (const [key, pcs] of Object.entries(byName)) console.log(`    ${kind === 'string' ? 'str-id' : kind} ${key}: ${pcs.map(p => hex(p)).join(' ')}`);
      }
    }
    return;
  }
  if (opts.cmd === 'anchors') {
    const dir = fs.statSync(opts.input).isDirectory() ? opts.input : path.dirname(opts.input);
    const anchors = readJson(path.join(dir, 'anchors.json'));
    console.log(`${anchors.bundle ? `${anchors.bundle.container || ''} ${anchors.bundle.sha256 || ''}` : ''} ${JSON.stringify(anchors.summary)}`);
    for (const r of anchors.rules) console.log(`  ${describeRule(r)}`);
    return;
  }
  if (opts.cmd === 'check') {
    // One-off check without writing an index (about the same cost as "build").
    const { explainBundleAnchors } = await import('./hermes.mjs');
    const { buffer } = await loadBundle(opts.input);
    const rules = opts.rules ? (r => (Array.isArray(r) ? r : r.rules))(readJson(opts.rules)) : PATCH_ANCHOR_RULES;
    const report = opts.rules ? checkAnchors(analyzeIndexView(analyzeBundle(buffer, { closures: false })), rules) : explainBundleAnchors(buffer);
    if (report.error) { console.error(report.error); process.exit(1); }
    console.log(JSON.stringify(report.summary));
    for (const r of report.rules) console.log(`  ${(r.status || '').padEnd(14)} ${r.message || describeRule(r)}`);
    process.exit(report.summary && report.summary.resolved === report.summary.total ? 0 : 3);
  }
  if (opts.cmd === 'diff') {
    const d = diffIndexes(loadIndexArg(opts.input), loadIndexArg(opts.rest[0]));
    console.log(`${JSON.stringify(d.summary)}  ${d.old.functions} -> ${d.new.functions} functions`);
    for (const c of d.changed) console.log(`  changed ${c.message}`);
    for (const c of d.added.slice(0, 50)) console.log(`  added   ${c.name} (${c.sizes.join('/')}) @${c.offsets.join(' ')}`);
    for (const c of d.removed.slice(0, 50)) console.log(`  removed ${c.name} (${c.sizes.join('/')}) @${c.offsets.join(' ')}`);
    return;
  }
  console.log(USAGE);
  process.exit(2);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(err => { console.error(err.stack || err.message || String(err)); process.exit(1); });
}

export { loadOpcodes, readFunction, readFullHeader, readHeader, readLayout, readSmallHeader, disassembleFunction, GLOBAL_KEY_PREFIX, NAME_COMPILER, NAME_EMPTY, NAME_SOURCE, RULES_FORMAT };
