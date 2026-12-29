import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { DEFAULT_NATIVE_PORT, DEFAULT_UPDATES_URL, localOriginFromEnv, readInstanceEnv } from './state.mjs';
import { capture, commandExists, ensurePrivateDir, expandHome, fail, writePrivateFile } from './util.mjs';

export function pidFile(home) {
  return path.join(home, 'host.pid');
}

export function logFile(home) {
  return path.join(home, 'logs', 'host.log');
}

export function readPid(home) {
  const file = pidFile(home);
  if (!fs.existsSync(file)) return null;
  const raw = fs.readFileSync(file, 'utf8').trim();
  if (!/^\d+$/.test(raw)) return null;
  const pid = Number.parseInt(raw, 10);
  return pid > 0 ? pid : null;
}

export function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

export function findNativeHostEntry(home, state = {}, env = process.env) {
  const candidates = [];
  if (env.ROKBOT_HOST_BIN?.trim()) candidates.push({ entry: path.resolve(env.ROKBOT_HOST_BIN.trim()), source: 'env:ROKBOT_HOST_BIN' });
  if (state?.hostEntry) candidates.push({ entry: path.resolve(state.hostEntry), source: 'state' });
  candidates.push(
    { entry: path.join(home, 'data', 'host-dist-active', 'dist', 'cli.standalone.mjs'), source: 'self-updated' },
    { entry: path.join(home, 'host', 'dist', 'cli.standalone.mjs'), source: 'instance' },
    { entry: path.join(home, 'host', 'cli.standalone.mjs'), source: 'instance' },
    { entry: path.resolve(process.cwd(), 'packages', 'host', 'dist', 'cli.standalone.mjs'), source: 'cwd' },
  );
  for (const c of candidates) {
    if (c.entry && fs.existsSync(c.entry)) return c;
  }
  return null;
}

function parseOctal(buf) {
  const str = buf.toString('ascii').replace(/\0.*$/, '').trim();
  return str ? Number.parseInt(str, 8) || 0 : 0;
}

function extractTarGzSafe(tarGzBuf, destDir) {
  const tar = zlib.gunzipSync(tarGzBuf, { maxOutputLength: 256 * 1024 * 1024 });
  fs.mkdirSync(destDir, { recursive: true });
  const root = path.resolve(destDir);
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const hdr = tar.subarray(offset, offset + 512);
    offset += 512;
    if (hdr.every((b) => b === 0)) break;
    const name = hdr.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const prefix = hdr.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
    const size = parseOctal(hdr.subarray(124, 136));
    const typeFlag = hdr[156] === 0 ? '0' : String.fromCharCode(hdr[156]);
    const body = tar.subarray(offset, offset + size);
    offset += Math.ceil(size / 512) * 512;
    const rel = (prefix ? `${prefix}/${name}` : name).replace(/\\/g, '/').replace(/^\.\//, '');
    if (!rel || rel === '.' || rel.startsWith('/') || rel.split('/').includes('..')) continue;
    const full = path.resolve(root, rel);
    if (!full.startsWith(root + path.sep)) continue;
    if (typeFlag === '5') {
      fs.mkdirSync(full, { recursive: true });
    } else if (typeFlag === '0') {
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, body);
    }
  }
}

export async function downloadHostBundle(home, { updatesUrl = DEFAULT_UPDATES_URL, onProgress } = {}) {
  const base = updatesUrl.replace(/\/+$/, '');
  onProgress?.(`读取清单 ${base}/host.json ...`);
  const mfRes = await fetch(`${base}/host.json`, { signal: AbortSignal.timeout(15_000) });
  if (!mfRes.ok) fail(`无法获取 Host 清单（HTTP ${mfRes.status}）：${base}/host.json`);
  const manifest = await mfRes.json();
  const version = String(manifest.version || manifest.versionName || '').trim();
  const downloadUrl = String(manifest.downloadUrl || manifest.url || '').trim();
  const expectedSha = String(manifest.sha256 || '').trim().toLowerCase();
  if (!version || !downloadUrl) fail('Host 清单缺少 version 或 downloadUrl');

  onProgress?.(`下载 RokBot Host v${version} ...`);
  const tarRes = await fetch(downloadUrl, { signal: AbortSignal.timeout(120_000) });
  if (!tarRes.ok) fail(`下载 Host 安装包失败（HTTP ${tarRes.status}）`);
  const buf = Buffer.from(await tarRes.arrayBuffer());
  const actualSha = crypto.createHash('sha256').update(buf).digest('hex');
  if (/^[a-f0-9]{64}$/.test(expectedSha) && actualSha !== expectedSha) {
    fail(`Host 安装包 SHA-256 校验失败（期望 ${expectedSha.slice(0, 12)}…，实际 ${actualSha.slice(0, 12)}…）`);
  }

  const hostDir = path.join(home, 'host');
  const tmpDir = path.join(home, `.host-dl-${Date.now()}`);
  const keptModulesDir = path.join(home, `.host-modules-${Date.now()}`);
  try {
    extractTarGzSafe(buf, tmpDir);
    const srcRoot = fs.existsSync(path.join(tmpDir, 'dist', 'cli.standalone.mjs'))
      ? tmpDir
      : fs
          .readdirSync(tmpDir, { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => path.join(tmpDir, d.name))
          .find((p) => fs.existsSync(path.join(p, 'dist', 'cli.standalone.mjs')));
    if (!srcRoot) fail('下载的安装包中缺少 dist/cli.standalone.mjs');
    // 重装 host 目录时保留已装好的 node_modules（tarball 不含依赖），依赖声明未变才复用。
    const prevDepsSig = readDepsSignature(path.join(hostDir, 'package.json'));
    let keptModules = false;
    try {
      if (fs.existsSync(path.join(hostDir, 'node_modules'))) {
        fs.renameSync(path.join(hostDir, 'node_modules'), keptModulesDir);
        keptModules = true;
      }
    } catch {
      keptModules = false;
    }
    fs.rmSync(hostDir, { recursive: true, force: true });
    fs.mkdirSync(hostDir, { recursive: true });
    fs.cpSync(srcRoot, hostDir, { recursive: true });
    if (keptModules) {
      const nextDepsSig = readDepsSignature(path.join(hostDir, 'package.json'));
      if (nextDepsSig && nextDepsSig === prevDepsSig) {
        try {
          fs.renameSync(keptModulesDir, path.join(hostDir, 'node_modules'));
        } catch {
          // 保留失败就重新安装
        }
      }
    }
    writePrivateFile(
      path.join(hostDir, '.rokbot-installed.json'),
      JSON.stringify({ version, sha256: actualSha, downloadUrl, installedAt: new Date().toISOString() }, null, 2),
    );
    const entry = path.join(hostDir, 'dist', 'cli.standalone.mjs');
    return { version, entry, sha256: actualSha, size: buf.length };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(keptModulesDir, { recursive: true, force: true });
  }
}

function readDepsSignature(pkgPath) {
  try {
    if (!fs.existsSync(pkgPath)) return '';
    const raw = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return JSON.stringify(raw.dependencies ?? {});
  } catch {
    return '';
  }
}

export async function waitForHealth(origin, { timeoutMs = 25_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(2_000) });
      if (res.ok) {
        const body = await res.json().catch(() => ({}));
        if (body?.ok) return body;
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return null;
}

/** 原生 Host 安装包的根目录：`<host>/dist/cli.standalone.mjs` → `<host>`。 */
export function nativeHostRootDir(entry) {
  const dir = path.dirname(path.resolve(entry));
  return path.basename(dir) === 'dist' ? path.dirname(dir) : dir;
}

const NATIVE_HOST_RUNTIME_DEPS = ['better-sqlite3'];

export function nativeHostDepsMissing(entry) {
  const root = nativeHostRootDir(entry);
  return NATIVE_HOST_RUNTIME_DEPS.some((name) => !fs.existsSync(path.join(root, 'node_modules', name, 'package.json')));
}

/**
 * 云端 Host 独立包（tarball）里不含 node_modules，依赖需要单独安装。
 * `host/start.sh` 会在首次启动时执行 `npm install --omit=dev`，但 CLI 直接 spawn
 * `dist/cli.standalone.mjs`，从不经过 start.sh，所以这里补上同样的引导逻辑。
 *
 * npm 优先取与 `process.execPath` 同目录的那一个，并把该目录前置到 PATH：npm 的
 * shebang 是 `#!/usr/bin/env node`，多版本 Node 或非登录 shell 下若沿用了 PATH 里
 * 另一个版本的 node，better-sqlite3 等原生扩展会按错的 ABI 安装/编译（ERR_DLOPEN_FAILED）。
 */
export function ensureNativeHostDeps(entry, { onProgress } = {}) {
  const root = nativeHostRootDir(entry);
  if (!fs.existsSync(path.join(root, 'package.json'))) return false;
  if (!nativeHostDepsMissing(entry)) return false;
  const execDir = path.dirname(process.execPath);
  const npmName = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const siblingNpm = path.join(execDir, npmName);
  const npmBin = fs.existsSync(siblingNpm) ? siblingNpm : commandExists(npmName) ? npmName : null;
  if (!npmBin) {
    fail(
      `Host 运行时依赖尚未安装（缺少 ${path.join(root, 'node_modules')}），且找不到 npm。` +
        `请先安装 Node.js（含 npm），或在 ${root} 手动执行 \`npm install --omit=dev\` 后重试。`,
    );
  }
  onProgress?.('安装 Host 运行时依赖（npm install --omit=dev）...');
  const env = { ...process.env, PATH: `${execDir}${path.delimiter}${process.env.PATH || ''}` };
  const res = capture(npmBin, ['install', '--omit=dev', '--no-audit', '--no-fund'], {
    cwd: root,
    timeout: 10 * 60_000,
    env,
  });
  if (res.status !== 0) {
    const tail = (res.stderr || res.stdout || '').trim().split(/\r?\n/).slice(-5).join('\n');
    fail(`安装 Host 运行时依赖失败（在 ${root} 执行 npm install --omit=dev）：${tail || `exit ${res.status}`}`);
  }
  return true;
}

export async function startNativeHost(home, state = {}, { wait = true, onProgress } = {}) {
  const found = findNativeHostEntry(home, state);
  if (!found) {
    fail('找不到原生 Host 入口。请运行 `rokbot init --download-host` 下载，或设置 ROKBOT_HOST_BIN。');
  }
  const env = readInstanceEnv(home);
  const origin = localOriginFromEnv(env, state);
  const existingPid = readPid(home);
  if (existingPid && isPidAlive(existingPid)) {
    const health = await waitForHealth(origin, { timeoutMs: 2_000 });
    return { alreadyRunning: true, pid: existingPid, entry: found.entry, origin, health };
  }

  ensureNativeHostDeps(found.entry, { onProgress });

  const dataDir = env.ROKBOT_DATA_DIR ? path.resolve(home, env.ROKBOT_DATA_DIR) : path.join(home, 'data');
  const logsDir = ensurePrivateDir(path.join(home, 'logs'));
  ensurePrivateDir(dataDir);
  const logPath = path.join(logsDir, 'host.log');
  const logFd = fs.openSync(logPath, 'a', 0o600);

  const host = (env.ROKBOT_LISTEN_ADDRESS || env.HOST || '127.0.0.1').replace(/^\[|\]$/g, '');
  const port = String(env.ROKBOT_PUBLIC_PORT || env.PORT || state?.port || DEFAULT_NATIVE_PORT);
  const boxMode = env.ROKBOT_BOX_MODE || state?.boxMode || 'host';
  const webDist = path.join(path.dirname(found.entry), '..', 'web-dist');

  const args = [found.entry, '--host', host, '--port', port, '--data', dataDir, '--box-mode', boxMode];
  if (fs.existsSync(path.join(webDist, 'index.html'))) {
    args.push('--web-dist', webDist);
  }
  const child = spawn(process.execPath, args, {
    cwd: home,
    detached: true,
    stdio: ['ignore', logFd, logFd],
    env: {
      ...process.env,
      ...env,
      ROKBOT_DATA_DIR: dataDir,
      ROKBOT_BOX_MODE: boxMode,
    },
  });
  fs.closeSync(logFd);
  if (!child.pid) fail('启动原生 Host 失败：未获得 PID');
  writePrivateFile(pidFile(home), `${child.pid}\n`);
  child.unref();

  const health = wait ? await waitForHealth(origin, { timeoutMs: 25_000 }) : null;
  if (wait && !health) {
    fail(`原生 Host 启动超时（${origin}）。请查看日志：${logPath}`);
  }
  return { alreadyRunning: false, pid: child.pid, entry: found.entry, origin, logPath, health };
}

export async function stopNativeHost(home, { timeoutMs = 10_000 } = {}) {
  const pid = readPid(home);
  if (!pid || !isPidAlive(pid)) {
    fs.rmSync(pidFile(home), { force: true });
    return { stopped: false, pid: pid ?? null, reason: 'not-running' };
  }
  try {
    process.kill(pid, 'SIGTERM');
  } catch (err) {
    if (err?.code === 'ESRCH') {
      fs.rmSync(pidFile(home), { force: true });
      return { stopped: true, pid };
    }
    throw err;
  }
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && isPidAlive(pid)) {
    await new Promise((r) => setTimeout(r, 150));
  }
  fs.rmSync(pidFile(home), { force: true });
  return { stopped: !isPidAlive(pid), pid };
}

export function runNativeHostSubcommand(home, state = {}, subArgs = [], { input, timeout = 60_000 } = {}) {
  const found = findNativeHostEntry(home, state);
  if (!found) fail('找不到原生 Host 入口，请设置 ROKBOT_HOST_BIN 或先运行 `rokbot init --download-host`。');
  ensureNativeHostDeps(found.entry);
  const instEnv = readInstanceEnv(home);
  const dataDir = instEnv.ROKBOT_DATA_DIR
    ? path.resolve(home, expandHome(instEnv.ROKBOT_DATA_DIR))
    : path.join(home, 'data');
  return capture(process.execPath, [found.entry, ...subArgs], {
    input,
    timeout,
    ...(fs.existsSync(home) ? { cwd: home } : {}),
    env: {
      ...process.env,
      ...instEnv,
      ROKBOT_DATA_DIR: dataDir,
    },
  });
}

export async function tailFile(filePath, { tail = 100, follow = false, signal } = {}) {
  if (!fs.existsSync(filePath)) fail(`找不到日志文件：${filePath}`);
  const text = await fsp.readFile(filePath, 'utf8');
  let offset = Buffer.byteLength(text, 'utf8');
  const lines = text.split('\n');
  if (lines.length && lines.at(-1) === '') lines.pop();
  const slice = tail === 'all' ? lines : lines.slice(-Math.max(1, Number(tail) || 100));
  if (slice.length) process.stdout.write(`${slice.join('\n')}\n`);
  if (!follow) return;

  await new Promise((resolve) => {
    let closed = false;
    const stop = () => {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      process.off('SIGINT', stop);
      resolve();
    };
    process.once('SIGINT', stop);
    if (signal) {
      if (signal.aborted) return stop();
      signal.addEventListener('abort', stop, { once: true });
    }
    const timer = setInterval(async () => {
      if (closed) return;
      try {
        const size = fs.statSync(filePath).size;
        if (size < offset) offset = 0;
        if (size > offset) {
          const fh = await fsp.open(filePath, 'r');
          try {
            const buf = Buffer.alloc(size - offset);
            const { bytesRead } = await fh.read(buf, 0, buf.length, offset);
            offset += bytesRead;
            if (bytesRead > 0) process.stdout.write(buf.subarray(0, bytesRead));
          } finally {
            await fh.close();
          }
        }
      } catch {
        // ignore rotation race
      }
    }, 400);
  });
}

export function dockerComposeUp(home, { build = false } = {}) {
  const args = ['compose', 'up', '-d', ...(build ? ['--build'] : [])];
  const dockerBin = process.env.ROKBOT_DOCKER_BIN?.trim() || 'docker';
  return capture(dockerBin, args, { cwd: home, timeout: 10 * 60_000 });
}

export function dockerComposeDown(home, { remove = false } = {}) {
  const args = remove ? ['compose', 'down'] : ['compose', 'stop'];
  const dockerBin = process.env.ROKBOT_DOCKER_BIN?.trim() || 'docker';
  return capture(dockerBin, args, { cwd: home, timeout: 120_000 });
}
