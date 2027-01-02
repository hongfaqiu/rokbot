import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ADMIN_HELP, cliVersion, MAIN_HELP, SUBCOMMAND_HELP, VERSION_HELP } from '../src/main.mjs';

const CLI_BIN = fileURLToPath(new URL('../bin/rokbot.mjs', import.meta.url));

function runCli(args, envOverrides = {}, cwd = undefined) {
  const env = { ...process.env };
  for (const [k, v] of Object.entries(envOverrides)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  const res = spawnSync(process.execPath, [CLI_BIN, ...args], {
    encoding: 'utf8',
    env,
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 15_000,
  });
  return {
    code: res.status ?? 1,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
  };
}

async function getUnusedPort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function createFakeHostSetup(rootDir, version = '0.3.16') {
  const instHome = path.join(rootDir, 'inst');
  const hostRoot = path.join(instHome, 'host');
  const entry = path.join(hostRoot, 'dist', 'cli.standalone.mjs');
  fs.mkdirSync(path.dirname(entry), { recursive: true });
  fs.writeFileSync(path.join(instHome, '.env'), 'ROKBOT_BOX_MODE=host\n', 'utf8');
  fs.writeFileSync(path.join(hostRoot, 'package.json'), JSON.stringify({ name: '@rokbot/host', version }), 'utf8');
  fs.writeFileSync(
    entry,
    "process.stderr.write('ERROR: native host entry must not be invoked for CLI --help\\n'); process.exit(99);\n",
    'utf8',
  );
  return { instHome, entry };
}

test('Issue #840: --version preserves semver script compatibility, supports --json, and rejects extra positionals', () => {
  const ver = cliVersion();
  const plain = runCli(['--version'], { ROKBOT_CLI_OFFLINE: '1' });
  assert.equal(plain.code, 0, plain.stderr);
  assert.equal(plain.stdout.trim(), ver);
  assert.match(plain.stdout.trim(), /^\d+\.\d+\.\d+/);

  const jsonRes = runCli(['--version', '--json'], { ROKBOT_CLI_OFFLINE: '1' });
  assert.equal(jsonRes.code, 0, jsonRes.stderr);
  const parsed = JSON.parse(jsonRes.stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.name, 'rokbot');
  assert.equal(parsed.version, ver);
  assert.equal(parsed.cliVersion, ver);
  assert.equal(parsed.independentVersioning, true);

  const extraRes = runCli(['--version', 'extra'], { ROKBOT_CLI_OFFLINE: '1' });
  assert.equal(extraRes.code, 2);
  assert.match(extraRes.stderr, /多余参数/);
});

test('Issue #840: rokbot version handles --offline and unreachable Host without falsely claiming CLI is latest', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-cli-ver-offline-'));
  try {
    const { instHome } = createFakeHostSetup(tmpRoot, '0.3.16');
    const closedPort = await getUnusedPort();
    const deadOrigin = `http://127.0.0.1:${closedPort}`;

    // 1. Offline flag
    const offRes = runCli(['version', '--offline', '--home', instHome, '--url', deadOrigin], {
      ROKBOT_HOST_BIN: undefined,
    });
    assert.equal(offRes.code, 0, offRes.stderr);
    assert.match(offRes.stdout, new RegExp(`CLI\\s+v${cliVersion().replace(/\./g, '\\.')}`));
    assert.match(offRes.stdout, /离线模式/);
    assert.match(offRes.stdout, /不代表已最新/);
    assert.match(offRes.stdout, /本地已安装 v0\.3\.16/);
    assert.match(offRes.stdout, /独立版本通道/);

    const offJsonRes = runCli(['version', '--offline', '--json', '--home', instHome, '--url', deadOrigin], {
      ROKBOT_HOST_BIN: undefined,
    });
    assert.equal(offJsonRes.code, 0, offJsonRes.stderr);
    const offJson = JSON.parse(offJsonRes.stdout);
    assert.equal(offJson.ok, true);
    assert.equal(offJson.independentVersioning, true);
    assert.equal(offJson.offline, true);
    assert.equal(offJson.cli.currentVersion, cliVersion());
    assert.equal(offJson.cli.latestVersion, null);
    assert.equal(offJson.cli.updateAvailable, null);
    assert.equal(offJson.cli.checkStatus, 'offline');
    assert.equal(offJson.host.reachable, false);
    assert.equal(offJson.host.installedVersion, '0.3.16');
    assert.equal(offJson.box.mode, 'host');

    // 2. Unreachable Host + unreachable npm registry
    const unreachRes = runCli(['version', '--json', '--home', instHome, '--url', deadOrigin], {
      ROKBOT_HOST_BIN: undefined,
      ROKBOT_CLI_OFFLINE: undefined,
      ROKBOT_NPM_REGISTRY_URL: deadOrigin,
    });
    assert.equal(unreachRes.code, 0, unreachRes.stderr);
    const unreachJson = JSON.parse(unreachRes.stdout);
    assert.equal(unreachJson.cli.checkStatus, 'unavailable');
    assert.equal(unreachJson.cli.updateAvailable, null);
    assert.equal(unreachJson.host.reachable, false);
    assert.equal(unreachJson.host.installedVersion, '0.3.16');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

function runCliAsync(args, envOverrides = {}, cwd = undefined) {
  const env = { ...process.env };
  for (const [k, v] of Object.entries(envOverrides)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI_BIN, ...args], {
      env,
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`CLI timed out for args: ${args.join(' ')}`));
    }, 15_000);
    child.stdout.on('data', (c) => { stdout += String(c); });
    child.stderr.on('data', (c) => { stderr += String(c); });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

test('Issue #840: rokbot version, status, doctor, and update summarize independent CLI & Host versions with mock servers', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-cli-ver-online-'));
  const { instHome } = createFakeHostSetup(tmpRoot, '0.3.16');

  let authRequiredForSession = false;
  let hostUpdateAvailable = true;
  let applyHostCalled = false;
  let npmLatestVersion = '9.9.9';
  let npmStatusCode = 200;

  const npmSrv = http.createServer((req, res) => {
    if (req.url === '/rokbot/latest') {
      if (npmStatusCode !== 200) {
        res.writeHead(npmStatusCode);
        res.end('error');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ name: 'rokbot', version: npmLatestVersion }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const hostSrv = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    if (urlPath === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, initialized: true, version: '0.3.16', fullVersion: '0.3.16-native', bootId: 'b1' }));
      return;
    }
    if (urlPath === '/admin/api/status') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, initialized: true, hostVersion: '0.3.16-native', bootId: 'b1' }));
      return;
    }
    if (urlPath === '/admin/api/session') {
      const authed = !authRequiredForSession || req.headers.cookie === 'rokbot_sess=ok';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ authenticated: authed, initialized: true }));
      return;
    }
    if (urlPath === '/admin/api/login' && req.method === 'POST') {
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Set-Cookie': 'rokbot_sess=ok; Path=/; HttpOnly',
      });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (urlPath === '/admin/api/updates/overview') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          bootId: 'b1',
          host: {
            currentVersion: '0.3.16',
            fullVersion: '0.3.16-native',
            latestVersion: hostUpdateAvailable ? '0.3.17' : '0.3.16',
            updateAvailable: hostUpdateAvailable,
          },
          web: {
            currentVersion: '0.3.16',
            latestVersion: '0.3.16',
            updateAvailable: false,
          },
          box: null,
        }),
      );
      return;
    }
    if (urlPath === '/admin/api/updates/apply-host' && req.method === 'POST') {
      applyHostCalled = true;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, previousVersion: '0.3.16', version: '0.3.17', restarting: true }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await Promise.all([
    new Promise((r) => npmSrv.listen(0, '127.0.0.1', r)),
    new Promise((r) => hostSrv.listen(0, '127.0.0.1', r)),
  ]);

  const npmOrigin = `http://127.0.0.1:${npmSrv.address().port}`;
  const hostOrigin = `http://127.0.0.1:${hostSrv.address().port}`;
  const baseEnv = {
    ROKBOT_HOST_BIN: undefined,
    ROKBOT_CLI_OFFLINE: undefined,
    ROKBOT_NPM_REGISTRY_URL: npmOrigin,
    ROKBOT_ADMIN_PASSWORD: 'test-password',
  };

  try {
    // 1. `rokbot version` with unauthenticated Host never prompts and still displays CLI + Host live version
    authRequiredForSession = true;
    const verUnauth = await runCliAsync(['version', '--home', instHome, '--url', hostOrigin], {
      ...baseEnv,
      ROKBOT_ADMIN_PASSWORD: undefined,
    });
    assert.equal(verUnauth.code, 0, verUnauth.stderr);
    assert.match(verUnauth.stdout, new RegExp(`CLI\\s+v${cliVersion().replace(/\./g, '\\.')}`));
    assert.match(verUnauth.stdout, /npm latest: v9\.9\.9 \[可升级/);
    assert.match(verUnauth.stdout, /Host\s+v0\.3\.16-native/);
    assert.match(verUnauth.stdout, /需管理员登录后查看/);

    // 2. `rokbot version --json` with authenticated session returns full component breakdown
    authRequiredForSession = false;
    const verJsonRes = await runCliAsync(['version', '--json', '--home', instHome, '--url', hostOrigin], baseEnv);
    assert.equal(verJsonRes.code, 0, verJsonRes.stderr);
    const verJson = JSON.parse(verJsonRes.stdout);
    assert.equal(verJson.cli.currentVersion, cliVersion());
    assert.equal(verJson.cli.latestVersion, '9.9.9');
    assert.equal(verJson.cli.updateAvailable, true);
    assert.equal(verJson.host.reachable, true);
    assert.equal(verJson.host.version, '0.3.16-native');
    assert.equal(verJson.host.latestVersion, '0.3.17');
    assert.equal(verJson.host.updateAvailable, true);
    assert.equal(verJson.web.version, '0.3.16');
    assert.equal(verJson.web.updateAvailable, false);
    assert.equal(verJson.box.mode, 'host');

    // 3. `rokbot status` & `rokbot status --json` stay backwards compatible while surfacing cliVersion
    const statusText = await runCliAsync(['status', '--home', instHome, '--url', hostOrigin], baseEnv);
    assert.equal(statusText.code, 0, statusText.stderr);
    assert.match(statusText.stdout, new RegExp(`RokBot CLI:\\s+v${cliVersion().replace(/\./g, '\\.')}`));
    assert.match(statusText.stdout, /RokBot Host:\s+ONLINE \(host v0\.3\.16-native\)/);

    const statusJsonRes = await runCliAsync(['status', '--json', '--home', instHome, '--url', hostOrigin], baseEnv);
    assert.equal(statusJsonRes.code, 0, statusJsonRes.stderr);
    const statusJson = JSON.parse(statusJsonRes.stdout);
    assert.equal(statusJson.ok, true);
    assert.equal(statusJson.cliVersion, cliVersion());
    assert.equal(statusJson.hostVersion, '0.3.16-native');
    assert.equal(statusJson.installedHostVersion, '0.3.16');
    assert.equal(typeof statusJson.tailcat.state, 'string');

    // 4. `rokbot doctor --json` includes CLI check
    const docJsonRes = await runCliAsync(['doctor', '--json', '--home', instHome, '--url', hostOrigin], baseEnv);
    assert.equal(docJsonRes.code, 0, docJsonRes.stderr);
    const docJson = JSON.parse(docJsonRes.stdout);
    assert.equal(docJson.checks.cli.ok, true);
    assert.equal(docJson.checks.cli.version, cliVersion());

    // 5. `rokbot update --check` shows CLI, Host, Web UI, Box (never saying Box is latest when null) and update scope
    hostUpdateAvailable = false;
    const updCheck = await runCliAsync(['update', '--check', '--home', instHome, '--url', hostOrigin], baseEnv);
    assert.equal(updCheck.code, 0, updCheck.stderr);
    assert.match(updCheck.stdout, /CLI:\s+v\d+\.\d+\.\d+ → v9\.9\.9 \[可升级/);
    assert.match(updCheck.stdout, /Host:\s+v0\.3\.16 → v0\.3\.16 \[已最新\]/);
    assert.match(updCheck.stdout, /Web UI:\s+v0\.3\.16 → v0\.3\.16 \[已最新\]/);
    assert.match(updCheck.stdout, /Box:\s+- \[未启用或宿主机模式\]/);
    assert.match(updCheck.stdout, /更新范围：.*仅自动更新 Host \/ Box/);

    const updCheckJsonRes = await runCliAsync(['update', '--check', '--json', '--home', instHome, '--url', hostOrigin], baseEnv);
    assert.equal(updCheckJsonRes.code, 0, updCheckJsonRes.stderr);
    const updCheckJson = JSON.parse(updCheckJsonRes.stdout);
    assert.equal(updCheckJson.host.currentVersion, '0.3.16');
    assert.equal(updCheckJson.cli.updateAvailable, true);
    assert.deepEqual(updCheckJson.scope.autoApplicable, ['host', 'box']);
    assert.deepEqual(updCheckJson.scope.manualOnly, ['cli']);

    // 6. `rokbot update --yes` when Host has update & npm registry is down: applies Host, never claims CLI is latest
    hostUpdateAvailable = true;
    npmStatusCode = 503;
    const updApply = await runCliAsync(['update', '--yes', '--home', instHome, '--url', hostOrigin], baseEnv);
    assert.equal(updApply.code, 0, updApply.stderr);
    assert.equal(applyHostCalled, true);
    assert.match(updApply.stdout, /\[update\] Host \/ Box 完成：host/);
    assert.match(updApply.stdout, /不代表已最新/);

    // 7. `rokbot update cli` works offline/without Host and gives upgrade hint
    npmStatusCode = 200;
    npmLatestVersion = '9.9.9';
    const updCli = await runCliAsync(['update', 'cli', '--yes'], baseEnv);
    assert.equal(updCli.code, 0, updCli.stderr);
    assert.match(updCli.stdout, /\[可升级：请运行 npm i -g rokbot@latest 或 npx rokbot@latest\]/);
    assert.match(updCli.stdout, /不支持原地自更新/);

    // 8. `rokbot update` when Host is unreachable returns exit 1 and reports Host unreachable + CLI status
    const closedPort = await getUnusedPort();
    const deadOrigin = `http://127.0.0.1:${closedPort}`;
    const updUnreach = await runCliAsync(['update', '--check', '--json', '--home', instHome, '--url', deadOrigin], baseEnv);
    assert.equal(updUnreach.code, 1);
    const updUnreachJson = JSON.parse(updUnreach.stdout);
    assert.equal(updUnreachJson.ok, false);
    assert.equal(updUnreachJson.hostReachable, false);
    assert.equal(updUnreachJson.cli.latestVersion, '9.9.9');

    // 9. `rokbot update invalid` exits 2
    const updInvalid = await runCliAsync(['update', 'unknown-target'], baseEnv);
    assert.equal(updInvalid.code, 2);
  } finally {
    await Promise.all([
      new Promise((r) => npmSrv.close(r)),
      new Promise((r) => hostSrv.close(r)),
    ]);
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Issue #840: help, subcommand help, and admin --help share unified Chinese format and validate extra args', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-cli-help-840-'));
  const nonExistentHome = path.join(tmpRoot, 'no-such-home');
  try {
    const { instHome } = createFakeHostSetup(tmpRoot, '0.3.16');

    // 1. Main help lists version and accurate --json scope
    const mainHelpRes = runCli(['--help'], { ROKBOT_CLI_OFFLINE: '1' });
    assert.equal(mainHelpRes.code, 0, mainHelpRes.stderr);
    assert.equal(mainHelpRes.stdout.trim(), MAIN_HELP.trim());
    assert.match(mainHelpRes.stdout, /version \[--json\]/);
    assert.match(mainHelpRes.stdout, /部分命令支持：/);
    assert.match(mainHelpRes.stdout, /admin \[status\|setup\|reset\|setup-token\] \[--help\]/);

    // 2. admin --help / -h / help / admin status --help / help admin never invoke Host binary or leak English help
    for (const args of [
      ['admin', '--help', '--home', instHome],
      ['admin', '-h', '--home', instHome],
      ['admin', 'help', '--home', instHome],
      ['admin', 'status', '--help', '--home', instHome],
      ['help', 'admin'],
      ['--help', 'admin'],
      ['admin', '--help', '--home', nonExistentHome],
    ]) {
      const res = runCli(args, { ROKBOT_HOST_BIN: undefined });
      assert.equal(res.code, 0, `failed for ${args.join(' ')}: ${res.stderr}`);
      assert.equal(res.stdout.trim(), ADMIN_HELP.trim());
      assert.doesNotMatch(res.stdout, /rokbot-host/);
      assert.doesNotMatch(res.stdout, /Usage:/);
    }
    assert.equal(fs.existsSync(nonExistentHome), false);

    // 3. Every subcommand in SUBCOMMAND_HELP has unified Chinese structure and no side effects
    for (const [sub, expected] of Object.entries(SUBCOMMAND_HELP)) {
      const res1 = runCli([sub, '--help', '--home', nonExistentHome]);
      assert.equal(res1.code, 0, `${sub} --help failed: ${res1.stderr}`);
      assert.equal(res1.stdout.trim(), expected.trim());
      assert.match(res1.stdout, new RegExp(`^用法：rokbot ${sub === 'tui' || sub === 'gui' ? 'ui\\|tui\\|gui' : sub === 'open' ? 'web\\|open' : sub}`));
      assert.match(res1.stdout, /\n选项：\n/);
      assert.match(res1.stdout, /-h, --help/);

      const res2 = runCli(['help', sub]);
      assert.equal(res2.code, 0, `help ${sub} failed: ${res2.stderr}`);
      assert.equal(res2.stdout.trim(), expected.trim());
    }
    assert.equal(fs.existsSync(nonExistentHome), false);

    // 4. version --help matches VERSION_HELP
    const verHelp = runCli(['version', '--help']);
    assert.equal(verHelp.code, 0);
    assert.equal(verHelp.stdout.trim(), VERSION_HELP.trim());

    // 5. Extra args on --help / help fail with exit code 2, while --home context flag passes
    const helpWithHome = runCli(['--help', '--home', nonExistentHome]);
    assert.equal(helpWithHome.code, 0);
    assert.equal(helpWithHome.stdout.trim(), MAIN_HELP.trim());
    assert.equal(fs.existsSync(nonExistentHome), false);

    for (const badHelpArgs of [
      ['--help', 'extra'],
      ['help', 'extra'],
      ['--help', 'init', 'extra'],
      ['help', 'init', 'extra'],
    ]) {
      const badRes = runCli(badHelpArgs);
      assert.equal(badRes.code, 2, `expected exit 2 for ${badHelpArgs.join(' ')}`);
      assert.match(badRes.stderr, /未知命令或参数|多余参数/);
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
