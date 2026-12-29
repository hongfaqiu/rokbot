import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import {
  downloadHostBundle,
  ensureNativeHostDeps,
  nativeHostDepsMissing,
  nativeHostRootDir,
  startNativeHost,
  stopNativeHost,
} from '../src/lib/host-runtime.mjs';
import { writePrivateFile } from '../src/lib/util.mjs';

function buildTarGz(files) {
  const chunks = [];
  for (const { name, content, mode = 0o644 } of files) {
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const hdr = Buffer.alloc(512, 0);
    hdr.write(name, 0, Math.min(100, Buffer.byteLength(name)), 'utf8');
    hdr.write(mode.toString(8).padStart(7, '0') + '\0', 100, 8, 'ascii');
    hdr.write('0000000\0', 108, 8, 'ascii');
    hdr.write('0000000\0', 116, 8, 'ascii');
    hdr.write(buf.length.toString(8).padStart(11, '0') + '\0', 124, 12, 'ascii');
    hdr.write('00000000000\0', 136, 12, 'ascii');
    hdr.fill(0x20, 148, 156);
    hdr[156] = '0'.charCodeAt(0);
    hdr.write('ustar\0', 257, 6, 'ascii');
    hdr.write('00', 263, 2, 'ascii');
    let chksum = 0;
    for (let i = 0; i < 512; i++) chksum += hdr[i];
    hdr.write(chksum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
    const padLen = (512 - (buf.length % 512)) % 512;
    chunks.push(hdr, buf, Buffer.alloc(padLen, 0));
  }
  chunks.push(Buffer.alloc(1024, 0));
  return zlib.gzipSync(Buffer.concat(chunks));
}

function makeFakeHostFiles(pkgDeps = { 'better-sqlite3': '^13.2.0' }) {
  const pkg = JSON.stringify({ name: '@rokbot/host', version: '0.3.6', type: 'module', dependencies: pkgDeps });
  const hostEntry = `#!/usr/bin/env node
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
if (!fs.existsSync(path.join(root, 'node_modules', 'better-sqlite3', 'package.json'))) {
  console.error('Error [ERR_MODULE_NOT_FOUND]: Cannot find package \\'better-sqlite3\\'');
  process.exit(1);
}
const portArg = process.argv.indexOf('--port');
const port = Number(process.argv[portArg + 1]);
const srv = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, initialized: true, version: '0.3.6' }));
    return;
  }
  res.writeHead(404);
  res.end();
});
srv.listen(port, '127.0.0.1');
process.on('SIGTERM', () => { srv.close(() => process.exit(0)); setTimeout(() => process.exit(0), 500).unref(); });
`;
  return { pkg, hostEntry };
}

function writeFakeNpm(dir, { createDep = true } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const helper = path.join(dir, 'fake-npm.mjs');
  fs.writeFileSync(
    helper,
    `import fs from 'node:fs';
import path from 'node:path';
fs.appendFileSync(${JSON.stringify(path.join(dir, 'npm-calls.log'))}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }) + '\\n');
${createDep ? "fs.mkdirSync(path.join(process.cwd(), 'node_modules', 'better-sqlite3'), { recursive: true });\nfs.writeFileSync(path.join(process.cwd(), 'node_modules', 'better-sqlite3', 'package.json'), '{}');\n" : ''}
`,
    'utf8',
  );
  if (process.platform === 'win32') {
    const cmd = path.join(dir, 'npm.cmd');
    fs.writeFileSync(cmd, `@echo off\r\n"${process.execPath}" "${helper}" %*\r\n`, 'utf8');
    return cmd;
  }
  const sh = path.join(dir, 'npm');
  fs.writeFileSync(sh, `#!/bin/sh\nexec "${process.execPath}" "${helper}" "$@"\n`, { mode: 0o755 });
  fs.chmodSync(sh, 0o755);
  return sh;
}

function readNpmCalls(dir) {
  const log = path.join(dir, 'npm-calls.log');
  if (!fs.existsSync(log)) return [];
  return fs
    .readFileSync(log, 'utf8')
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

test('nativeHostRootDir / nativeHostDepsMissing detect the tarball layout', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-cli-deps-detect-'));
  try {
    const entry = path.join(root, 'host', 'dist', 'cli.standalone.mjs');
    fs.mkdirSync(path.dirname(entry), { recursive: true });
    fs.writeFileSync(entry, '// stub\n');
    assert.equal(nativeHostRootDir(entry), path.join(root, 'host'));
    assert.equal(nativeHostDepsMissing(entry), true);
    fs.mkdirSync(path.join(root, 'host', 'node_modules', 'better-sqlite3'), { recursive: true });
    fs.writeFileSync(path.join(root, 'host', 'node_modules', 'better-sqlite3', 'package.json'), '{}');
    assert.equal(nativeHostDepsMissing(entry), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('ensureNativeHostDeps runs npm install --omit=dev once when node_modules is missing', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-cli-deps-ensure-'));
  const prevPath = process.env.PATH;
  try {
    const hostRoot = path.join(tmpRoot, 'inst', 'host');
    const entry = path.join(hostRoot, 'dist', 'cli.standalone.mjs');
    fs.mkdirSync(path.dirname(entry), { recursive: true });
    fs.writeFileSync(entry, '// stub\n');
    fs.writeFileSync(path.join(hostRoot, 'package.json'), JSON.stringify({ name: '@rokbot/host', dependencies: { 'better-sqlite3': '^13.2.0' } }));

    const fakeBin = path.join(tmpRoot, 'fake-bin');
    writeFakeNpm(fakeBin);
    process.env.PATH = `${fakeBin}${path.delimiter}${prevPath || ''}`;

    const progress = [];
    assert.equal(ensureNativeHostDeps(entry, { onProgress: (m) => progress.push(m) }), true);
    assert.equal(nativeHostDepsMissing(entry), false);
    assert.equal(progress.length, 1);
    const calls = readNpmCalls(fakeBin);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].argv, ['install', '--omit=dev', '--no-audit', '--no-fund']);
    assert.equal(fs.realpathSync(calls[0].cwd), fs.realpathSync(hostRoot));

    // Second call is a no-op once deps are present.
    assert.equal(ensureNativeHostDeps(entry), false);
    assert.equal(readNpmCalls(fakeBin).length, 1);
  } finally {
    process.env.PATH = prevPath;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('ensureNativeHostDeps fails with an actionable error when npm is unavailable', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-cli-deps-nonpm-'));
  const prevPath = process.env.PATH;
  try {
    const hostRoot = path.join(tmpRoot, 'inst', 'host');
    const entry = path.join(hostRoot, 'dist', 'cli.standalone.mjs');
    fs.mkdirSync(path.dirname(entry), { recursive: true });
    fs.writeFileSync(entry, '// stub\n');
    fs.writeFileSync(path.join(hostRoot, 'package.json'), JSON.stringify({ name: '@rokbot/host', dependencies: {} }));
    process.env.PATH = path.join(tmpRoot, 'empty-path');
    fs.mkdirSync(process.env.PATH, { recursive: true });
    assert.throws(() => ensureNativeHostDeps(entry), /找不到 npm/);
  } finally {
    process.env.PATH = prevPath;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('downloadHostBundle keeps node_modules across reinstall when dependencies are unchanged', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-cli-dl-keepmods-'));
  let deps = { 'better-sqlite3': '^13.2.0' };
  let archive = null;
  const srv = http.createServer((req, res) => {
    if (req.url === '/host.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          version: '0.3.6',
          downloadUrl: `http://127.0.0.1:${srv.address().port}/host.tar.gz`,
          sha256: crypto.createHash('sha256').update(archive).digest('hex'),
        }),
      );
      return;
    }
    if (req.url === '/host.tar.gz') {
      res.writeHead(200, { 'Content-Type': 'application/gzip' });
      res.end(archive);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  const rebuild = () => {
    const { pkg, hostEntry } = makeFakeHostFiles(deps);
    archive = buildTarGz([
      { name: 'package.json', content: pkg },
      { name: 'dist/cli.standalone.mjs', content: hostEntry },
    ]);
  };
  rebuild();
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${srv.address().port}`;
  try {
    const home = path.join(tmpRoot, 'inst');
    await downloadHostBundle(home, { updatesUrl: baseUrl });
    const modsMarker = path.join(home, 'host', 'node_modules', 'better-sqlite3', 'package.json');
    fs.mkdirSync(path.dirname(modsMarker), { recursive: true });
    fs.writeFileSync(modsMarker, '{"installed":true}');

    // Same dependencies: node_modules is preserved across the re-extract.
    await downloadHostBundle(home, { updatesUrl: baseUrl });
    assert.equal(fs.existsSync(modsMarker), true);
    assert.equal(fs.readFileSync(modsMarker, 'utf8'), '{"installed":true}');

    // Changed dependencies: node_modules is dropped so it gets reinstalled.
    deps = { 'better-sqlite3': '^13.2.0', ws: '^8.23.2' };
    rebuild();
    await downloadHostBundle(home, { updatesUrl: baseUrl });
    assert.equal(fs.existsSync(modsMarker), false);
  } finally {
    await new Promise((r) => srv.close(r));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('startNativeHost bootstraps missing host dependencies before spawning (fresh native init)', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-cli-start-bootstrap-'));
  const prevPath = process.env.PATH;
  let srv = null;
  try {
    const home = path.join(tmpRoot, 'inst');
    const hostRoot = path.join(home, 'host');
    const entry = path.join(hostRoot, 'dist', 'cli.standalone.mjs');
    fs.mkdirSync(path.dirname(entry), { recursive: true });
    const { pkg, hostEntry } = makeFakeHostFiles();
    fs.writeFileSync(entry, hostEntry);
    fs.writeFileSync(path.join(hostRoot, 'package.json'), pkg);

    const port = await freePort();
    writePrivateFile(
      path.join(home, '.env'),
      `HOST=127.0.0.1\nPORT=${port}\nROKBOT_LISTEN_ADDRESS=127.0.0.1\nROKBOT_PUBLIC_PORT=${port}\nROKBOT_PUBLIC_URL=http://127.0.0.1:${port}\nROKBOT_DATA_DIR=./data\nROKBOT_BOX_MODE=host\n`,
    );

    const fakeBin = path.join(tmpRoot, 'fake-bin');
    writeFakeNpm(fakeBin);
    process.env.PATH = `${fakeBin}${path.delimiter}${prevPath || ''}`;

    const progress = [];
    const r = await startNativeHost(home, { mode: 'native', port }, { onProgress: (m) => progress.push(m) });
    assert.equal(r.alreadyRunning, false);
    assert.equal(r.health?.ok, true);
    assert.equal(nativeHostDepsMissing(entry), false);
    assert.ok(progress.some((m) => /npm install/.test(m)));
    assert.equal(readNpmCalls(fakeBin).length, 1);
    assert.equal(fs.realpathSync(readNpmCalls(fakeBin)[0].cwd), fs.realpathSync(hostRoot));

    const stopped = await stopNativeHost(home);
    assert.equal(stopped.stopped, true);
  } finally {
    process.env.PATH = prevPath;
    if (srv) await new Promise((r) => srv.close(r));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
