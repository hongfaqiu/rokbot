import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { cliVersion, MAIN_HELP, UPDATE_HELP } from '../src/main.mjs';

const CLI_BIN = fileURLToPath(new URL('../bin/rokbot.mjs', import.meta.url));

function runCliAsync(args, envOverrides = {}) {
  const env = { ...process.env };
  for (const [k, v] of Object.entries(envOverrides)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI_BIN, ...args], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`CLI timed out for args: ${args.join(' ')}`));
    }, 15_000);
    child.stdout.on('data', (c) => {
      stdout += String(c);
    });
    child.stderr.on('data', (c) => {
      stderr += String(c);
    });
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

function createFakeHostSetup(rootDir, version = '0.3.15') {
  const instHome = path.join(rootDir, 'inst');
  const hostRoot = path.join(instHome, 'host');
  const entry = path.join(hostRoot, 'dist', 'cli.standalone.mjs');
  fs.mkdirSync(path.dirname(entry), { recursive: true });
  fs.writeFileSync(path.join(instHome, '.env'), 'ROKBOT_BOX_MODE=host\n', 'utf8');
  fs.writeFileSync(path.join(hostRoot, 'package.json'), JSON.stringify({ name: '@rokbot/host', version }), 'utf8');
  fs.writeFileSync(
    entry,
    "process.stderr.write('ERROR: native host entry must not be invoked\\n'); process.exit(99);\n",
    'utf8',
  );
  return { instHome, entry };
}

test('Issue #844: MAIN_HELP and UPDATE_HELP clarify default check-only mode, --yes, and Host/Box vs CLI scope', async () => {
  const mainHelp = await runCliAsync(['--help'], { ROKBOT_CLI_OFFLINE: '1' });
  assert.equal(mainHelp.code, 0, mainHelp.stderr);
  assert.equal(mainHelp.stdout.trim(), MAIN_HELP.trim());
  assert.match(mainHelp.stdout, /update \[all\|host\|box\|cli\] \[--yes\]\s+默认仅检查；加 --yes 自动更新 Host \/ Box（CLI 需 npm 手动更新）/);

  const updateHelp = await runCliAsync(['update', '--help'], { ROKBOT_CLI_OFFLINE: '1' });
  assert.equal(updateHelp.code, 0, updateHelp.stderr);
  assert.equal(updateHelp.stdout.trim(), UPDATE_HELP.trim());
  assert.match(updateHelp.stdout, /默认仅检查可用更新/);
  assert.match(updateHelp.stdout, /-y, --yes\s+确认执行 Host \/ Box 自动更新（CLI 需通过 npm 手动升级）/);
});

test('Issue #844: rokbot update check-only guidance handles all targets, no updates, CLI-only, --check, and --json', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-cli-upd-844-'));
  const { instHome } = createFakeHostSetup(tmpRoot, '0.3.15');

  let npmLatest = cliVersion();
  let overviewState = {
    hostUpdate: false,
    hostNotes: '',
    box: null,
  };
  let applyHostCalls = 0;
  let applyBoxCalls = 0;

  const npmSrv = http.createServer((req, res) => {
    if (req.url === '/rokbot/latest') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ name: 'rokbot', version: npmLatest }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const hostSrv = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    if (urlPath === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, initialized: true, version: '0.3.15', fullVersion: '0.3.15-native', bootId: 'b1' }));
      return;
    }
    if (urlPath === '/admin/api/session') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ authenticated: true, initialized: true }));
      return;
    }
    if (urlPath === '/admin/api/updates/overview') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          bootId: 'b1',
          host: {
            currentVersion: '0.3.15',
            fullVersion: '0.3.15-native',
            latestVersion: overviewState.hostUpdate ? '0.3.16' : '0.3.15',
            updateAvailable: overviewState.hostUpdate,
            releaseNotes: overviewState.hostNotes || undefined,
          },
          web: {
            currentVersion: '0.3.15',
            latestVersion: overviewState.hostUpdate ? '0.3.16' : '0.3.15',
            updateAvailable: overviewState.hostUpdate,
          },
          box: overviewState.box,
        }),
      );
      return;
    }
    if (urlPath === '/admin/api/updates/apply-host' && req.method === 'POST') {
      applyHostCalls += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (urlPath === '/admin/api/updates/apply-box' && req.method === 'POST') {
      applyBoxCalls += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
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
    // 1. Default `rokbot update` (target all) when Host update is available + releaseNotes:
    //    prints releaseNotes, then ends with unapplied notice + `rokbot update --yes`.
    overviewState = {
      hostUpdate: true,
      hostNotes: '### Host (`v0.3.16`)\n- fix something',
      box: null,
    };
    const allHostRes = await runCliAsync(['update', '--home', instHome, '--url', hostOrigin], baseEnv);
    assert.equal(allHostRes.code, 0, allHostRes.stderr);
    assert.match(allHostRes.stdout, /更新范围：rokbot update --yes 仅自动更新 Host \/ Box（默认不带 --yes 仅检查）/);
    assert.match(allHostRes.stdout, /### Host \(`v0\.3\.16`\)/);
    assert.match(
      allHostRes.stdout.trimEnd(),
      /\[update\] 以上仅为检查结果，尚未执行升级；如需应用 Host 更新，请运行：rokbot update --yes$/,
    );

    // 2. Explicit `rokbot update all` when Host & Box (canAutoApply) both have updates
    overviewState = {
      hostUpdate: true,
      hostNotes: '',
      box: { currentImage: 'ghcr.io/rokbot/box:0.3.15', updateAvailable: true, canAutoApply: true, updateReason: 'new digest' },
    };
    const allBothRes = await runCliAsync(['update', 'all', '--home', instHome, '--url', hostOrigin], baseEnv);
    assert.equal(allBothRes.code, 0, allBothRes.stderr);
    assert.match(
      allBothRes.stdout.trimEnd(),
      /\[update\] 以上仅为检查结果，尚未执行升级；如需应用 Host \/ Box 更新，请运行：rokbot update --yes$/,
    );

    // 3. Target `host`: only suggests `rokbot update host --yes` when Host has update
    const hostTargetRes = await runCliAsync(['update', 'host', '--home', instHome, '--url', hostOrigin], baseEnv);
    assert.equal(hostTargetRes.code, 0, hostTargetRes.stderr);
    assert.match(
      hostTargetRes.stdout.trimEnd(),
      /\[update\] 以上仅为检查结果，尚未执行升级；如需应用 Host 更新，请运行：rokbot update host --yes$/,
    );

    // 4. Target `box`: only suggests `rokbot update box --yes` when Box has auto-applicable update
    const boxTargetRes = await runCliAsync(['update', 'box', '--home', instHome, '--url', hostOrigin], baseEnv);
    assert.equal(boxTargetRes.code, 0, boxTargetRes.stderr);
    assert.match(
      boxTargetRes.stdout.trimEnd(),
      /\[update\] 以上仅为检查结果，尚未执行升级；如需应用 Box 更新，请运行：rokbot update box --yes$/,
    );

    // 5. Target `host` when only Box has update: no `--yes` guidance
    overviewState = {
      hostUpdate: false,
      hostNotes: '',
      box: { currentImage: 'ghcr.io/rokbot/box:0.3.15', updateAvailable: true, canAutoApply: true, updateReason: 'new digest' },
    };
    const hostNoUpdRes = await runCliAsync(['update', 'host', '--home', instHome, '--url', hostOrigin], baseEnv);
    assert.equal(hostNoUpdRes.code, 0, hostNoUpdRes.stderr);
    assert.doesNotMatch(hostNoUpdRes.stdout, /以上仅为检查结果/);
    assert.doesNotMatch(hostNoUpdRes.stdout, /请运行：rokbot update/);

    // 6. Target `all` when only Box has auto-applicable update
    const allBoxOnlyRes = await runCliAsync(['update', '--home', instHome, '--url', hostOrigin], baseEnv);
    assert.equal(allBoxOnlyRes.code, 0, allBoxOnlyRes.stderr);
    assert.match(
      allBoxOnlyRes.stdout.trimEnd(),
      /\[update\] 以上仅为检查结果，尚未执行升级；如需应用 Box 更新，请运行：rokbot update --yes$/,
    );

    // 7. Box updateAvailable=true but canAutoApply=false: not auto-applicable -> no `--yes` guidance
    overviewState = {
      hostUpdate: false,
      hostNotes: '',
      box: { currentImage: 'ghcr.io/rokbot/box:0.3.15', updateAvailable: true, canAutoApply: false, updateReason: 'new digest' },
    };
    for (const targetArgs of [['update'], ['update', 'box']]) {
      const boxManualRes = await runCliAsync([...targetArgs, '--home', instHome, '--url', hostOrigin], baseEnv);
      assert.equal(boxManualRes.code, 0, boxManualRes.stderr);
      assert.doesNotMatch(boxManualRes.stdout, /以上仅为检查结果/);
      assert.doesNotMatch(boxManualRes.stdout, /请运行：rokbot update/);
    }

    // 8. No updates at all (`all`, `host`, `box`): clean output, no `--yes` guidance
    overviewState = {
      hostUpdate: false,
      hostNotes: '',
      box: { currentImage: 'ghcr.io/rokbot/box:0.3.15', updateAvailable: false },
    };
    for (const targetArgs of [['update'], ['update', 'host'], ['update', 'box']]) {
      const noUpdRes = await runCliAsync([...targetArgs, '--home', instHome, '--url', hostOrigin], baseEnv);
      assert.equal(noUpdRes.code, 0, noUpdRes.stderr);
      assert.doesNotMatch(noUpdRes.stdout, /以上仅为检查结果/);
      assert.doesNotMatch(noUpdRes.stdout, /请运行：rokbot update/);
    }

    // 9. CLI-only update available:
    //    - `rokbot update` prints CLI manual hint on CLI line, no `--yes` guidance
    //    - `rokbot update cli` / `--check` / `--json` work without contacting Host
    npmLatest = '9.9.9';
    const cliOnlyAllRes = await runCliAsync(['update', '--home', instHome, '--url', hostOrigin], baseEnv);
    assert.equal(cliOnlyAllRes.code, 0, cliOnlyAllRes.stderr);
    assert.match(cliOnlyAllRes.stdout, /CLI:\s+v\d+\.\d+\.\d+ → v9\.9\.9 \[可升级：请运行 npm i -g rokbot@latest 或 npx rokbot@latest\]/);
    assert.doesNotMatch(cliOnlyAllRes.stdout, /以上仅为检查结果/);
    assert.doesNotMatch(cliOnlyAllRes.stdout, /请运行：rokbot update/);

    const deadPort = await getUnusedPort();
    const deadOrigin = `http://127.0.0.1:${deadPort}`;
    const cliOnlyTargetRes = await runCliAsync(['update', 'cli', '--home', instHome, '--url', deadOrigin], baseEnv);
    assert.equal(cliOnlyTargetRes.code, 0, cliOnlyTargetRes.stderr);
    assert.match(cliOnlyTargetRes.stdout, /\[可升级：请运行 npm i -g rokbot@latest 或 npx rokbot@latest\]/);
    assert.match(cliOnlyTargetRes.stdout, /更新范围：rokbot update --yes 仅自动更新 Host \/ Box/);
    assert.doesNotMatch(cliOnlyTargetRes.stdout, /rokbot update cli --yes/);

    const cliCheckRes = await runCliAsync(['update', 'cli', '--check', '--home', instHome, '--url', deadOrigin], baseEnv);
    assert.equal(cliCheckRes.code, 0, cliCheckRes.stderr);
    assert.doesNotMatch(cliCheckRes.stdout, /以上仅为检查结果/);

    const cliJsonRes = await runCliAsync(['update', 'cli', '--json', '--home', instHome, '--url', deadOrigin], baseEnv);
    assert.equal(cliJsonRes.code, 0, cliJsonRes.stderr);
    const cliJson = JSON.parse(cliJsonRes.stdout);
    assert.equal(cliJson.ok, true);
    assert.equal(cliJson.target, 'cli');
    assert.equal(cliJson.offline, false);
    assert.equal(cliJson.cli.updateAvailable, true);
    assert.deepEqual(cliJson.scope.autoApplicable, ['host', 'box']);
    assert.deepEqual(cliJson.scope.manualOnly, ['cli']);

    // 10. `--check` stays quiet even when Host & Box updates are available (including `--check --yes`)
    overviewState = {
      hostUpdate: true,
      hostNotes: '### Host (`v0.3.16`)\n- fix something',
      box: { currentImage: 'ghcr.io/rokbot/box:0.3.15', updateAvailable: true, canAutoApply: true, updateReason: 'new digest' },
    };
    for (const checkArgs of [
      ['update', '--check'],
      ['update', 'host', '--check'],
      ['update', 'box', '--check'],
      ['update', '--check', '--yes'],
    ]) {
      const checkRes = await runCliAsync([...checkArgs, '--home', instHome, '--url', hostOrigin], baseEnv);
      assert.equal(checkRes.code, 0, checkRes.stderr);
      assert.doesNotMatch(checkRes.stdout, /以上仅为检查结果/);
      assert.doesNotMatch(checkRes.stdout, /请运行：rokbot update/);
    }

    // 11. `--json` preserves JSON contract without extra prose lines
    for (const [targetArg, expectedTarget] of [
      [[], 'all'],
      [['host'], 'host'],
      [['box'], 'box'],
      [['--check'], 'all'],
    ]) {
      const jsonRes = await runCliAsync(['update', ...targetArg, '--json', '--home', instHome, '--url', hostOrigin], baseEnv);
      assert.equal(jsonRes.code, 0, jsonRes.stderr);
      const parsed = JSON.parse(jsonRes.stdout);
      assert.equal(parsed.ok, true);
      assert.equal(parsed.target, expectedTarget);
      assert.equal(parsed.host.updateAvailable, true);
      assert.equal(parsed.box.updateAvailable, true);
      assert.equal(parsed.cli.latestVersion, '9.9.9');
      assert.deepEqual(parsed.scope.autoApplicable, ['host', 'box']);
      assert.deepEqual(parsed.scope.manualOnly, ['cli']);
    }

    // 12. Never actually applied any update during all check/default runs above
    assert.equal(applyHostCalls, 0);
    assert.equal(applyBoxCalls, 0);

    // 13. Unreachable Host exit code remains 1
    const unreachRes = await runCliAsync(['update', '--home', instHome, '--url', deadOrigin], baseEnv);
    assert.equal(unreachRes.code, 1);
    assert.match(unreachRes.stderr, /Host 不可达/);
  } finally {
    await Promise.all([
      new Promise((r) => npmSrv.close(r)),
      new Promise((r) => hostSrv.close(r)),
    ]);
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
