import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { chmod, copyFile, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadManifestSigningKey, signDesktopUpdateManifest } from '../../ci/release-sign.mjs';
import { applyAsarUpdateAndRestart, buildMacAsarStageRoot, canApplyAsarUpdate } from '../clients/desktop/asar-install.mjs';
import {
  buildDarwinSwapScript,
  installMacAppUpdateAndRestart,
  MAC_INSTALL_ERROR_FILENAME,
  readMacAppInfoPlist,
  resolveDarwinAppBundle,
  verifyMacAppBundle,
} from '../clients/desktop/mac-install.mjs';
import { createDesktopUpdater } from '../clients/desktop/updater.mjs';
import { readAsarHeaderInfo } from '../clients/shared/delta.mjs';

const sha256 = buf => createHash('sha256').update(buf).digest('hex');

function createMinimalAsar(contentText) {
  const fileBytes = Buffer.from(contentText, 'utf8');
  const headerJson = JSON.stringify({
    files: {
      'index.js': { size: fileBytes.length, offset: '0' },
    },
  });
  const headerBytes = Buffer.from(headerJson, 'utf8');
  const aligned = Math.ceil(headerBytes.length / 4) * 4;
  const pad = aligned - headerBytes.length;
  const headerSize = 8 + aligned;

  const head = Buffer.alloc(16);
  head.writeUInt32LE(4, 0);
  head.writeUInt32LE(headerSize, 4);
  head.writeUInt32LE(headerSize - 4, 8);
  head.writeInt32LE(headerBytes.length, 12);

  const asarBuffer = Buffer.concat([head, headerBytes, Buffer.alloc(pad), fileBytes]);
  const headerSha256 = sha256(headerBytes);
  return { asarBuffer, headerSha256 };
}

async function createTestAppBundle(appPath, {
  version = '1.0.0',
  bundleId = 'dev.rokbot.local',
  executableName = 'Grok Bot',
  asarText = `console.log("rokbot-${version}");`,
  sign = true,
  corruptIntegrity = false,
} = {}) {
  const macosDir = path.join(appPath, 'Contents', 'MacOS');
  const resourcesDir = path.join(appPath, 'Contents', 'Resources');
  await mkdir(macosDir, { recursive: true });
  await mkdir(resourcesDir, { recursive: true });

  const execPath = path.join(macosDir, executableName);
  await copyFile('/usr/bin/true', execPath);
  await chmod(execPath, 0o755);

  const { asarBuffer, headerSha256 } = createMinimalAsar(asarText);
  const asarPath = path.join(resourcesDir, 'app.asar');
  await writeFile(asarPath, asarBuffer);

  const recordedHash = corruptIntegrity ? '0'.repeat(64) : headerSha256;
  const plistJson = {
    CFBundleDevelopmentRegion: 'en',
    CFBundleExecutable: executableName,
    CFBundleIdentifier: bundleId,
    CFBundleInfoDictionaryVersion: '6.0',
    CFBundleName: 'Grok Bot',
    CFBundlePackageType: 'APPL',
    CFBundleShortVersionString: version,
    CFBundleVersion: version,
    ElectronAsarIntegrity: {
      'Resources/app.asar': {
        algorithm: 'SHA256',
        hash: recordedHash,
      },
    },
  };
  const infoPlistPath = path.join(appPath, 'Contents', 'Info.plist');
  await writeFile(infoPlistPath, JSON.stringify(plistJson, null, 2), 'utf8');
  execFileSync('/usr/bin/plutil', ['-convert', 'xml1', infoPlistPath], { stdio: 'ignore' });

  if (sign) {
    const signPageSize = process.arch === 'arm64' ? ['--pagesize', '16384'] : [];
    execFileSync('/usr/bin/codesign', [
      '--force', '--deep', '--sign', '-', '--options', 'runtime', '--timestamp=none',
      ...signPageSize, appPath,
    ], { stdio: 'ignore' });
  }

  return { appPath, execPath, resourcesDir, asarPath, headerSha256 };
}

async function listAppBundles(dir) {
  const entries = await readdir(dir).catch(() => []);
  return entries.filter(name => name.endsWith('.app'));
}

async function waitUntil(fn, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return true;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  return false;
}

function getXattrList(targetPath) {
  try {
    return execFileSync('/usr/bin/xattr', ['-r', targetPath], { encoding: 'utf8' });
  } catch {
    return '';
  }
}

test('darwin .zip full installer replaces original .app in-place, strips quarantine, preserves signature & ASAR integrity', {
  skip: process.platform !== 'darwin',
}, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rokbot-mac-zip-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const appsDir = path.join(root, 'Applications');
  const updatesDir = path.join(root, 'profile', 'updates');
  const payloadDir = path.join(root, 'payload');
  await mkdir(appsDir, { recursive: true });
  await mkdir(updatesDir, { recursive: true });
  await mkdir(payloadDir, { recursive: true });

  const oldBundle = await createTestAppBundle(path.join(appsDir, 'RokBot.app'), { version: '1.0.0' });
  const newSourceApp = path.join(payloadDir, 'RokBot.app');
  await createTestAppBundle(newSourceApp, { version: '2.0.0', asarText: 'console.log("rokbot-2.0.0");' });

  const zipFile = path.join(updatesDir, 'ready-stable-2.0.0.zip');
  execFileSync('/usr/bin/ditto', ['-ck', '--keepParent', newSourceApp, zipFile], { stdio: 'ignore' });
  execFileSync('/usr/bin/xattr', ['-w', 'com.apple.quarantine', '0081;65550000;Safari;|com.apple.Safari', zipFile], {
    stdio: 'ignore',
  });

  const helper = spawn('/bin/sleep', ['0.3'], { stdio: 'ignore' });
  const errorFile = path.join(updatesDir, MAC_INSTALL_ERROR_FILENAME);
  let beforeQuitCount = 0;
  let quitCount = 0;

  const result = await installMacAppUpdateAndRestart({
    installerFile: zipFile,
    version: '2.0.0',
    resourcesDir: oldBundle.resourcesDir,
    execPath: oldBundle.execPath,
    errorFile,
    pid: helper.pid,
    launchApp: false,
    beforeQuit: async () => { beforeQuitCount += 1; },
    quitApp: () => { quitCount += 1; },
  });

  assert.equal(beforeQuitCount, 1);
  assert.equal(quitCount, 1);

  const finished = await waitUntil(() => !fs.existsSync(result.stageRoot));
  assert.equal(finished, true, 'swap script should clean up stageRoot after completion');

  const updatedInfo = await readMacAppInfoPlist(oldBundle.appPath);
  assert.equal(updatedInfo.CFBundleShortVersionString, '2.0.0');
  const hdr = await readAsarHeaderInfo(path.join(oldBundle.appPath, 'Contents', 'Resources', 'app.asar'));
  assert.equal(updatedInfo.ElectronAsarIntegrity['Resources/app.asar'].hash, hdr.headerSha256);

  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', oldBundle.appPath], { stdio: 'ignore' });
  assert.equal(getXattrList(oldBundle.appPath).includes('com.apple.quarantine'), false);
  assert.equal(fs.existsSync(result.backupApp), false);
  assert.equal(fs.existsSync(errorFile), false);
  assert.deepEqual(await listAppBundles(updatesDir), [], 'updates directory must never retain extracted .app');
});

test('darwin .dmg full installer mounts, extracts, detaches, and replaces original .app in-place', {
  skip: process.platform !== 'darwin',
}, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rokbot-mac-dmg-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const appsDir = path.join(root, 'Applications');
  const updatesDir = path.join(root, 'profile', 'updates');
  const dmgSrcDir = path.join(root, 'dmg-src');
  await mkdir(appsDir, { recursive: true });
  await mkdir(updatesDir, { recursive: true });
  await mkdir(dmgSrcDir, { recursive: true });

  const oldBundle = await createTestAppBundle(path.join(appsDir, 'RokBot.app'), { version: '1.0.0' });
  await createTestAppBundle(path.join(dmgSrcDir, 'RokBot.app'), { version: '2.1.0', asarText: 'console.log("dmg-2.1.0");' });
  await symlink('/Applications', path.join(dmgSrcDir, 'Applications'));

  const dmgFile = path.join(updatesDir, 'ready-stable-2.1.0.dmg');
  execFileSync('/usr/bin/hdiutil', [
    'create', '-volname', 'RokBot-Test-2.1.0', '-srcfolder', dmgSrcDir, '-ov', '-format', 'UDZO', dmgFile,
  ], { stdio: 'ignore' });

  const helper = spawn('/bin/sleep', ['0.3'], { stdio: 'ignore' });
  const result = await installMacAppUpdateAndRestart({
    installerFile: dmgFile,
    version: '2.1.0',
    resourcesDir: oldBundle.resourcesDir,
    execPath: oldBundle.execPath,
    errorFile: path.join(updatesDir, MAC_INSTALL_ERROR_FILENAME),
    pid: helper.pid,
    launchApp: false,
    quitApp: () => {},
  });

  const finished = await waitUntil(() => !fs.existsSync(result.stageRoot));
  assert.equal(finished, true);

  const updatedInfo = await readMacAppInfoPlist(oldBundle.appPath);
  assert.equal(updatedInfo.CFBundleShortVersionString, '2.1.0');
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', oldBundle.appPath], { stdio: 'ignore' });
  assert.deepEqual(await listAppBundles(updatesDir), [], 'updates directory must never retain .app from DMG');
});

test('darwin pre-quit validation rejects /Volumes, /AppTranslocation, read-only dir, bad signature, and ASAR integrity mismatch without quitting', {
  skip: process.platform !== 'darwin',
}, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rokbot-mac-precheck-'));
  const readOnlyParent = path.join(root, 'ReadOnlyApps');
  t.after(async () => {
    await chmod(readOnlyParent, 0o755).catch(() => {});
    await rm(root, { recursive: true, force: true });
  });

  const updatesDir = path.join(root, 'profile', 'updates');
  const payloadDir = path.join(root, 'payload');
  const appsDir = path.join(root, 'Applications');
  await mkdir(updatesDir, { recursive: true });
  await mkdir(payloadDir, { recursive: true });
  await mkdir(appsDir, { recursive: true });
  await mkdir(readOnlyParent, { recursive: true });

  const oldBundle = await createTestAppBundle(path.join(appsDir, 'RokBot.app'), { version: '1.0.0' });
  const roBundle = await createTestAppBundle(path.join(readOnlyParent, 'RokBot.app'), { version: '1.0.0' });

  // Good zip
  const goodApp = path.join(payloadDir, 'good', 'RokBot.app');
  await createTestAppBundle(goodApp, { version: '2.0.0' });
  const goodZip = path.join(updatesDir, 'ready-stable-2.0.0.zip');
  execFileSync('/usr/bin/ditto', ['-ck', '--keepParent', goodApp, goodZip], { stdio: 'ignore' });

  // Unsigned zip
  const unsignedApp = path.join(payloadDir, 'unsigned', 'RokBot.app');
  await createTestAppBundle(unsignedApp, { version: '2.0.0', sign: false });
  const unsignedZip = path.join(updatesDir, 'unsigned.zip');
  execFileSync('/usr/bin/ditto', ['-ck', '--keepParent', unsignedApp, unsignedZip], { stdio: 'ignore' });

  // Integrity-mismatch zip
  const badAsarApp = path.join(payloadDir, 'bad-asar', 'RokBot.app');
  await createTestAppBundle(badAsarApp, { version: '2.0.0', corruptIntegrity: true });
  const badAsarZip = path.join(updatesDir, 'bad-asar.zip');
  execFileSync('/usr/bin/ditto', ['-ck', '--keepParent', badAsarApp, badAsarZip], { stdio: 'ignore' });

  let quitCalled = 0;
  const quitApp = () => { quitCalled += 1; };

  await assert.rejects(
    installMacAppUpdateAndRestart({
      installerFile: goodZip,
      version: '2.0.0',
      resourcesDir: '/Volumes/RokBot/RokBot.app/Contents/Resources',
      execPath: '/Volumes/RokBot/RokBot.app/Contents/MacOS/Grok Bot',
      launchApp: false,
      quitApp,
    }),
    err => err.kind === 'read_only_volume',
  );

  await assert.rejects(
    installMacAppUpdateAndRestart({
      installerFile: goodZip,
      version: '2.0.0',
      resourcesDir: '/private/var/folders/xx/AppTranslocation/ABC/d/RokBot.app/Contents/Resources',
      execPath: '/private/var/folders/xx/AppTranslocation/ABC/d/RokBot.app/Contents/MacOS/Grok Bot',
      launchApp: false,
      quitApp,
    }),
    err => err.kind === 'app_translocated',
  );

  await chmod(readOnlyParent, 0o555);
  await assert.rejects(
    installMacAppUpdateAndRestart({
      installerFile: goodZip,
      version: '2.0.0',
      resourcesDir: roBundle.resourcesDir,
      execPath: roBundle.execPath,
      launchApp: false,
      quitApp,
    }),
    err => err.kind === 'not_writable',
  );
  await chmod(readOnlyParent, 0o755);

  await assert.rejects(
    installMacAppUpdateAndRestart({
      installerFile: unsignedZip,
      version: '2.0.0',
      resourcesDir: oldBundle.resourcesDir,
      execPath: oldBundle.execPath,
      launchApp: false,
      quitApp,
    }),
    err => err.kind === 'installer_signature_invalid',
  );

  await assert.rejects(
    installMacAppUpdateAndRestart({
      installerFile: badAsarZip,
      version: '2.0.0',
      resourcesDir: oldBundle.resourcesDir,
      execPath: oldBundle.execPath,
      launchApp: false,
      quitApp,
    }),
    /ElectronAsarIntegrity/,
  );

  assert.equal(quitCalled, 0);
  assert.equal((await readMacAppInfoPlist(oldBundle.appPath)).CFBundleShortVersionString, '1.0.0');
  assert.deepEqual(await listAppBundles(updatesDir), []);
});

test('darwin post-quit swap failure rolls back original .app cleanly and writes install-error.json', {
  skip: process.platform !== 'darwin',
}, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rokbot-mac-rollback-'));
  const appsDirA = path.join(root, 'AppsA');
  t.after(async () => {
    await chmod(appsDirA, 0o755).catch(() => {});
    await rm(root, { recursive: true, force: true });
  });

  // Case A: mv "$APP" "$BACKUP" fails due to unwritable parent at swap time.
  const updatesDir = path.join(root, 'profile', 'updates');
  await mkdir(appsDirA, { recursive: true });
  await mkdir(updatesDir, { recursive: true });
  const appA = await createTestAppBundle(path.join(appsDirA, 'RokBot.app'), { version: '1.0.0' });
  const stageRootA = path.join(appsDirA, '.rokbot-update-test-a');
  await mkdir(stageRootA, { recursive: true });
  const stagedA = await createTestAppBundle(path.join(stageRootA, 'RokBot.app'), { version: '2.0.0' });
  const scriptA = path.join(root, 'swap-a.sh');
  const errorFileA = path.join(updatesDir, 'error-a.json');
  await writeFile(scriptA, buildDarwinSwapScript({
    pid: process.pid,
    appBundle: appA.appPath,
    stagedApp: stagedA.appPath,
    backupApp: path.join(appsDirA, '.RokBot.app.backup-a'),
    stageRoot: stageRootA,
    errorFile: errorFileA,
    version: '2.0.0',
    launchApp: false,
    waitForPidExit: false,
  }), { mode: 0o755 });

  await chmod(appsDirA, 0o555);
  assert.throws(() => execFileSync('/bin/sh', [scriptA], { stdio: 'ignore' }));
  await chmod(appsDirA, 0o755);

  assert.equal((await readMacAppInfoPlist(appA.appPath)).CFBundleShortVersionString, '1.0.0');
  const parsedErrA = JSON.parse(await readFile(errorFileA, 'utf8'));
  assert.equal(parsedErrA.code, 'backup_move_failed');
  assert.equal(parsedErrA.version, '2.0.0');
  assert.deepEqual(await listAppBundles(updatesDir), []);

  // Case B: mv "$APP" "$BACKUP" succeeds, then mv "$STAGED" "$APP" fails -> backup rolled back to APP.
  const appsDirB = path.join(root, 'AppsB');
  await mkdir(appsDirB, { recursive: true });
  const appB = await createTestAppBundle(path.join(appsDirB, 'RokBot.app'), { version: '1.0.0' });
  const stageRootB = path.join(appsDirB, '.rokbot-update-test-b');
  await mkdir(stageRootB, { recursive: true });
  const missingStagedB = path.join(stageRootB, 'RokBot.app');
  const backupB = path.join(appsDirB, '.RokBot.app.backup-b');
  const scriptB = path.join(stageRootB, 'apply-update.sh');
  const errorFileB = path.join(updatesDir, 'error-b.json');
  await writeFile(scriptB, buildDarwinSwapScript({
    pid: process.pid,
    appBundle: appB.appPath,
    stagedApp: missingStagedB,
    backupApp: backupB,
    stageRoot: stageRootB,
    errorFile: errorFileB,
    version: '2.0.0',
    launchApp: false,
    waitForPidExit: false,
  }), { mode: 0o755 });

  assert.throws(() => execFileSync('/bin/sh', [scriptB], { stdio: 'ignore' }));
  assert.equal((await readMacAppInfoPlist(appB.appPath)).CFBundleShortVersionString, '1.0.0');
  assert.equal(fs.existsSync(backupB), false);
  assert.equal(fs.existsSync(stageRootB), false);
  const parsedErrB = JSON.parse(await readFile(errorFileB, 'utf8'));
  assert.equal(parsedErrB.code, 'swap_rolled_back');
  assert.match(parsedErrB.message, /回滚/);
  assert.deepEqual(await listAppBundles(updatesDir), []);
});

test('updater surfaces error status in UI on pre-quit failure and post-quit install-error.json recovery', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'rokbot-mac-updater-ui-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const key = await loadManifestSigningKey(path.join(dir, 'key.json'));
  const payload = Buffer.from('synthetic-zip-2.0.0');
  const manifest = signDesktopUpdateManifest({
    platform: 'darwin-arm64',
    track: 'stable',
    version: '2.0.0',
    sha256: sha256(payload),
    size: payload.length,
    url: 'https://updates.example/RokBotLocal-2.0.0-arm64.zip',
    publishedAt: '2026-11-28T10:00:00.000Z',
  }, key.privateKey);

  const emittedStatuses = [];
  const createInstance = (onInstallFile = async () => {}) => createDesktopUpdater({
    appVersion: '1.0.0',
    platformId: 'darwin-arm64',
    profileDir: dir,
    retryDelayMs: 5,
    onStatus: snap => emittedStatuses.push(snap),
    onInstallFile,
    config: { updateUrl: 'https://updates.example', updatePublicKey: key.publicKeySpkiBase64 },
    fetchImpl: async url => url.includes('/darwin-arm64.json')
      ? new Response(JSON.stringify(manifest), { status: 200 })
      : new Response(payload, { status: 200, headers: { 'content-length': String(payload.length) } }),
  });

  // 1. Pre-quit handover failure emits UI error state and keeps staged file for retry.
  const first = createInstance(async () => {
    throw Object.assign(new Error('应用目录不可写'), { kind: 'not_writable' });
  });
  await first.check({ download: true });
  await assert.rejects(() => first.quitAndInstall({ expectedVersion: '2.0.0' }), /应用目录不可写/);
  const lastEmitted = emittedStatuses.at(-1);
  assert.equal(lastEmitted.state.type, 'idle');
  assert.equal(lastEmitted.state.lastCheck.result, 'error');
  assert.equal(lastEmitted.state.lastCheck.failure.kind, 'not_writable');
  assert.equal(lastEmitted.state.lastCheck.errorMessage, '应用目录不可写');

  // 2. Post-quit install failure writes install-error.json; next launch consumes it and exposes UI error.
  const updatesDir = path.join(dir, 'updates');
  const second = createInstance(async () => {
    await writeFile(path.join(updatesDir, MAC_INSTALL_ERROR_FILENAME), JSON.stringify({
      version: '2.0.0',
      code: 'swap_rolled_back',
      message: '更新包替换失败，已自动回滚到原版本',
      at: 1700000000000,
    }));
  });
  assert.equal(second.status().state.type, 'ready');
  await second.quitAndInstall({ expectedVersion: '2.0.0' });

  const third = createInstance();
  const thirdStatus = third.status();
  assert.equal(thirdStatus.state.type, 'idle');
  assert.equal(thirdStatus.state.lastCheck.result, 'error');
  assert.equal(thirdStatus.state.lastCheck.failure.kind, 'swap_rolled_back');
  assert.equal(thirdStatus.state.lastCheck.errorMessage, '更新包替换失败，已自动回滚到原版本');
  assert.equal(fs.existsSync(path.join(updatesDir, MAC_INSTALL_ERROR_FILENAME)), false);
  assert.deepEqual(await listAppBundles(updatesDir), []);
});

test('darwin ASAR path guards read-only DMG, AppTranslocation, and unwritable dirs without staging into updates/', {
  skip: process.platform !== 'darwin',
}, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rokbot-mac-asar-guard-'));
  const roDir = path.join(root, 'ReadOnly');
  t.after(async () => {
    await chmod(roDir, 0o755).catch(() => {});
    await rm(root, { recursive: true, force: true });
  });

  await mkdir(roDir, { recursive: true });
  const updatesDir = path.join(root, 'updates');
  await mkdir(updatesDir, { recursive: true });
  const asarFile = path.join(updatesDir, 'asar-stable-2.0.0.asar');
  const { asarBuffer, headerSha256 } = createMinimalAsar('console.log("asar-2.0.0");');
  await writeFile(asarFile, asarBuffer);

  const bundle = await createTestAppBundle(path.join(roDir, 'RokBot.app'), { version: '1.0.0' });
  await chmod(roDir, 0o555);

  assert.equal(await canApplyAsarUpdate({
    resourcesDir: '/Volumes/RokBot/RokBot.app/Contents/Resources',
    execPath: '/Volumes/RokBot/RokBot.app/Contents/MacOS/Grok Bot',
    platform: 'darwin',
  }), false);

  assert.equal(await canApplyAsarUpdate({
    resourcesDir: '/private/var/folders/x/AppTranslocation/123/d/RokBot.app/Contents/Resources',
    execPath: '/private/var/folders/x/AppTranslocation/123/d/RokBot.app/Contents/MacOS/Grok Bot',
    platform: 'darwin',
  }), false);

  assert.equal(await canApplyAsarUpdate({
    resourcesDir: bundle.resourcesDir,
    execPath: bundle.execPath,
    platform: 'darwin',
  }), false);

  let quitCalled = 0;
  await assert.rejects(
    applyAsarUpdateAndRestart({
      asarFile,
      headerSha256,
      version: '2.0.0',
      resourcesDir: '/Volumes/RokBot/RokBot.app/Contents/Resources',
      execPath: '/Volumes/RokBot/RokBot.app/Contents/MacOS/Grok Bot',
      platform: 'darwin',
      quitApp: () => { quitCalled += 1; },
    }),
    err => err.kind === 'read_only_volume',
  );

  await assert.rejects(
    applyAsarUpdateAndRestart({
      asarFile,
      headerSha256,
      version: '2.0.0',
      resourcesDir: bundle.resourcesDir,
      execPath: bundle.execPath,
      platform: 'darwin',
      quitApp: () => { quitCalled += 1; },
    }),
    err => err.kind === 'not_writable',
  );

  assert.equal(quitCalled, 0);
  assert.deepEqual(await listAppBundles(updatesDir), []);
  const res = await resolveDarwinAppBundle({
    resourcesDir: '/Volumes/RokBot/RokBot.app/Contents/Resources',
    execPath: '/Volumes/RokBot/RokBot.app/Contents/MacOS/Grok Bot',
  });
  assert.equal(res.ok, false);
  assert.equal(res.code, 'read_only_volume');
});

// --- Cross-version update: "app.asar ENOENT" must never surface as an integrity error ----------

test('verifyMacAppBundle reports a missing app.asar as installer_missing_asar, not an integrity failure', {
  skip: process.platform !== 'darwin',
}, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rokbot-mac-missing-asar-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  // Staged payload whose Info.plist still declares ElectronAsarIntegrity but whose app.asar is gone
  // (interrupted copy / a concurrent update cleaning the same stage dir).
  const staged = await createTestAppBundle(path.join(root, 'RokBot.app'), { version: '2.0.0', sign: false });
  await rm(staged.asarPath, { force: true });

  let caught = null;
  try {
    await verifyMacAppBundle(staged.appPath, { requireAsarIntegrity: true });
  } catch (err) {
    caught = err;
  }
  assert.ok(caught, 'missing app.asar must be rejected');
  assert.equal(caught.kind, 'installer_missing_asar');
  assert.match(caught.message, /缺少 app\.asar/);
  assert.doesNotMatch(caught.message, /完整性头/);
  assert.doesNotMatch(caught.message, /ENOENT/);
});

test('verifyMacAppBundle reports a corrupt app.asar as installer_signature_invalid without "integrity header" wording', {
  skip: process.platform !== 'darwin',
}, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rokbot-mac-bad-asar-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const staged = await createTestAppBundle(path.join(root, 'RokBot.app'), { version: '2.0.0', sign: false });
  await writeFile(staged.asarPath, Buffer.from('not-an-asar-file-at-all', 'utf8'));

  await assert.rejects(
    verifyMacAppBundle(staged.appPath, { requireAsarIntegrity: true }),
    err => err.kind === 'installer_signature_invalid' && /格式无效/.test(err.message) && !/完整性头/.test(err.message),
  );
});

test('verifyMacAppBundle keeps reporting a genuine ElectronAsarIntegrity mismatch', {
  skip: process.platform !== 'darwin',
}, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rokbot-mac-asar-mismatch-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const staged = await createTestAppBundle(path.join(root, 'RokBot.app'), { version: '2.0.0', sign: false, corruptIntegrity: true });
  await assert.rejects(
    verifyMacAppBundle(staged.appPath, { requireAsarIntegrity: true }),
    err => err.kind === 'installer_signature_invalid' && /不匹配/.test(err.message),
  );
});

test('installMacAppUpdateAndRestart rejects an installer whose payload has no app.asar as installer_missing_asar, pre-quit', {
  skip: process.platform !== 'darwin',
}, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rokbot-mac-zip-missing-asar-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const appsDir = path.join(root, 'Applications');
  const updatesDir = path.join(root, 'profile', 'updates');
  await mkdir(appsDir, { recursive: true });
  await mkdir(updatesDir, { recursive: true });

  const oldBundle = await createTestAppBundle(path.join(appsDir, 'RokBot.app'), { version: '1.3.5' });
  // 1.3.10 payload that is fine except app.asar never made it into the package.
  const newApp = await createTestAppBundle(path.join(root, 'payload', 'RokBot.app'), { version: '1.3.10', sign: false });
  await rm(newApp.asarPath, { force: true });
  const zipFile = path.join(updatesDir, 'ready-stable-1.3.10.zip');
  execFileSync('/usr/bin/ditto', ['-ck', '--keepParent', newApp.appPath, zipFile], { stdio: 'ignore' });

  let quitCalled = 0;
  let caught = null;
  try {
    await installMacAppUpdateAndRestart({
      installerFile: zipFile,
      version: '1.3.10',
      resourcesDir: oldBundle.resourcesDir,
      execPath: oldBundle.execPath,
      launchApp: false,
      quitApp: () => { quitCalled += 1; },
    });
  } catch (err) {
    caught = err;
  }
  assert.ok(caught, 'installer without app.asar must be rejected');
  assert.equal(caught.kind, 'installer_missing_asar', `unexpected: ${caught.kind}: ${caught.message}`);
  assert.match(caught.message, /缺少 app\.asar/);
  assert.doesNotMatch(caught.message, /完整性头/);
  assert.doesNotMatch(caught.message, /ENOENT/);
  assert.equal(quitCalled, 0, 'must fail before quitting the app');
  assert.equal((await readMacAppInfoPlist(oldBundle.appPath)).CFBundleShortVersionString, '1.3.5');
  assert.deepEqual(await listAppBundles(updatesDir), []);
  // No half-built stage dirs left behind.
  const leftovers = (await readdir(appsDir)).filter(name => name.startsWith('.rokbot-update-'));
  assert.deepEqual(leftovers, []);
});

test('darwin ASAR hand-over stage dirs are unique per attempt (same ms, same pid)', () => {
  const parentDir = '/Applications';
  const names = Array.from({ length: 50 }, () => buildMacAsarStageRoot(parentDir, process.pid));
  for (const name of names) {
    assert.equal(path.dirname(name), parentDir);
    assert.match(path.basename(name), /^\.rokbot-asar-update-\d+-\d+-[0-9a-f]{8}$/, `unexpected name: ${name}`);
  }
  assert.equal(new Set(names).size, names.length, 'stage roots must never collide');
});

// --- Concurrent quitAndInstall: second click must be a no-op --------------------------------

function signedUpdater(t, { dir, onInstallFile, appVersion = '1.3.5' }) {
  return loadManifestSigningKey(path.join(dir, 'key.json')).then(key => {
    const payload = Buffer.from('synthetic-installer-1.3.10');
    const manifest = signDesktopUpdateManifest({
      platform: 'darwin-arm64',
      track: 'stable',
      version: '1.3.10',
      sha256: sha256(payload),
      size: payload.length,
      url: 'https://updates.example/RokBotLocal-1.3.10-arm64.zip',
      publishedAt: '2026-11-28T10:00:00.000Z',
    }, key.privateKey);
    return createDesktopUpdater({
      appVersion,
      platformId: 'darwin-arm64',
      profileDir: dir,
      retryDelayMs: 5,
      onStatus: () => {},
      onInstallFile,
      config: { updateUrl: 'https://updates.example', updatePublicKey: key.publicKeySpkiBase64 },
      fetchImpl: async url => url.includes('/darwin-arm64.json')
        ? new Response(JSON.stringify(manifest), { status: 200 })
        : new Response(payload, { status: 200, headers: { 'content-length': String(payload.length) } }),
    });
  });
}

test('quitAndInstall is re-entrancy guarded: a second call while installing returns in_progress and does not install twice', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'rokbot-mac-concurrent-install-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  let installCalls = 0;
  let releaseFirst;
  const firstDone = new Promise(resolve => { releaseFirst = resolve; });
  const updater = await signedUpdater(t, {
    dir,
    onInstallFile: async () => {
      installCalls += 1;
      await firstDone;
    },
  });

  assert.equal((await updater.check({ download: true })).state.type, 'ready');

  const first = updater.quitAndInstall({ expectedVersion: '1.3.10' });
  // Let the first call reach onInstallFile (which is held open).
  await waitUntil(() => installCalls === 1);

  const second = await updater.quitAndInstall({ expectedVersion: '1.3.10' });
  assert.deepEqual(second, { status: 'in_progress' });

  // A third click behaves the same, and nothing throws.
  const third = await updater.quitAndInstall({});
  assert.deepEqual(third, { status: 'in_progress' });

  releaseFirst();
  assert.deepEqual(await first, { status: 'requested' });
  assert.equal(installCalls, 1, 'onInstallFile must run exactly once');

  // Once the first install finished, a later call is allowed again (guard released in finally).
  const again = await updater.quitAndInstall({ expectedVersion: '1.3.10' });
  assert.deepEqual(again, { status: 'requested' });
  assert.equal(installCalls, 2);
});

test('quitAndInstall releases the re-entrancy guard when the hand-over throws', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'rokbot-mac-guard-throw-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  let installCalls = 0;
  const updater = await signedUpdater(t, {
    dir,
    onInstallFile: async () => {
      installCalls += 1;
      throw Object.assign(new Error('应用目录不可写'), { kind: 'not_writable' });
    },
  });
  await updater.check({ download: true });

  await assert.rejects(() => updater.quitAndInstall({ expectedVersion: '1.3.10' }), /应用目录不可写/);
  // Guard must not stay stuck: a retry reaches the installer again instead of returning in_progress.
  await assert.rejects(() => updater.quitAndInstall({ expectedVersion: '1.3.10' }), /应用目录不可写/);
  assert.equal(installCalls, 2);
});

test('installMacAppUpdateAndRestart stage directory names carry a random suffix and are cleaned up on failure', {
  skip: process.platform !== 'darwin',
}, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rokbot-mac-stage-unique-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const appsDir = path.join(root, 'Applications');
  const updatesDir = path.join(root, 'profile', 'updates');
  const payloadRoot = path.join(root, 'payload');
  await mkdir(appsDir, { recursive: true });
  await mkdir(updatesDir, { recursive: true });
  await mkdir(payloadRoot, { recursive: true });

  const bundle = await createTestAppBundle(path.join(appsDir, 'RokBot.app'), { version: '1.0.0' });
  // A correctly signed .app payload, but the zip is written before app.asar exists: the staged
  // copy lacks app.asar, so the run fails at verification -- which is reached only after stageRoot
  // has been created and populated -- and the error path must remove that stageRoot again.
  const brokenApp = path.join(payloadRoot, 'RokBot.app');
  await createTestAppBundle(brokenApp, { version: '9.9.9' });
  const asarPath = path.join(brokenApp, 'Contents', 'Resources', 'app.asar');
  const asarBytes = await readFile(asarPath);
  await rm(asarPath, { force: true });
  const zipFile = path.join(updatesDir, 'ready-stable-9.9.9.zip');
  execFileSync('/usr/bin/ditto', ['-ck', '--keepParent', brokenApp, zipFile], { stdio: 'ignore' });
  await writeFile(asarPath, asarBytes);
  // Poll the parent directory while the async install runs to capture stageRoot names as they appear.
  const seen = [];
  const poll = setInterval(async () => {
    const dirs = (await readdir(appsDir).catch(() => [])).filter(name => name.startsWith('.rokbot-update-'));
    for (const dir of dirs) if (!seen.includes(dir)) seen.push(dir);
  }, 5);

  const attempts = [];
  try {
    for (let i = 0; i < 2; i += 1) {
      attempts.push(await installMacAppUpdateAndRestart({
        installerFile: zipFile,
        version: '9.9.9',
        resourcesDir: bundle.resourcesDir,
        execPath: bundle.execPath,
        launchApp: false,
        quitApp: () => {},
      }).catch(err => err));
    }
  } finally {
    clearInterval(poll);
  }

  for (const err of attempts) {
    assert.ok(err instanceof Error, 'expected the broken payload to be rejected');
    assert.equal(err.kind, 'installer_missing_asar');
  }
  assert.deepEqual((await readdir(appsDir)).filter(name => name.startsWith('.rokbot-update-')), []);
  assert.ok(seen.length >= 2, `expected to observe both stage dirs, saw: ${JSON.stringify(seen)}`);
  for (const name of seen) {
    assert.match(name, /^\.rokbot-update-\d+-\d+-[0-9a-f]{8}$/, `stage root lacks random suffix: ${name}`);
  }
  const suffixes = seen.map(name => name.split('-').at(-1));
  assert.equal(new Set(suffixes).size, suffixes.length, `stage roots must not collide: ${JSON.stringify(seen)}`);
});
