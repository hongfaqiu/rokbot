#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SCRIPT_DIR, REPO_ROOT, MAX_DELTA_RATIO, sha256Hex, sha256File, formatBytes } from './lib/cf-release/delta.mjs';
import { extractVersionFromFileName, compareSemverDesc, extractMacAppClean, createRbBundlePatch, findBuildToolsDir, inspectApkMetadata, inspectIpaMetadata, readPackageVersion } from './lib/cf-release/bundle-patch.mjs';
import { buildAttachmentDisposition, shouldSkipQueuedKey, isImmutableArtifactUpload, remoteObjectMatchesSize, r2GetJsonAsync, fetchExistingManifest, runWithConcurrency, mergeNewerManifest, withManifestLock, readLocalPublishState, writeLocalPublishStateAtomic, renderOtaManifestPlist, parseArgs } from './lib/cf-release/r2-manifest.mjs';
import { renderHostInstallScript, renderHostOfflineInstallScript, renderLandingHtml } from './lib/cf-release/landing-html.mjs';
import { r2PutAsync, generateAndVerifyDelta, packageStandaloneHostTar, buildLocalizedNotesFields, patchManifestNotes } from './lib/cf-release/r2-helpers.mjs';
export { DELTA_MAGIC, LEGACY_DELTA_MAGIC, BUNDLE_MAGIC, OP_EOF, OP_COPY, OP_INSERT, generateDeltaRaw, generateDelta, applyDeltaRaw, applyDelta } from './lib/cf-release/delta.mjs';
export { computeBundleFingerprint, extractMacAppClean, createRbBundlePatch } from './lib/cf-release/bundle-patch.mjs';
export { buildAttachmentDisposition, shouldSkipQueuedKey, isImmutableArtifactUpload, runWithConcurrency, mergeNewerManifest, withManifestLock, parseArgs } from './lib/cf-release/r2-manifest.mjs';
export { renderLandingHtml } from './lib/cf-release/landing-html.mjs';
export { buildLocalizedNotesFields, patchManifestNotes } from './lib/cf-release/r2-helpers.mjs';

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const publishedAt = new Date().toISOString();
  const rawNotes = args.notesFile
    ? fs.readFileSync(args.notesFile, 'utf8').trim()
    : args.notes.trim();
  const rawNotesZh = args.notesZhFile
    ? fs.readFileSync(args.notesZhFile, 'utf8').trim()
    : args.notesZh.trim();
  const rawNotesEn = args.notesEnFile
    ? fs.readFileSync(args.notesEnFile, 'utf8').trim()
    : args.notesEn.trim();
  const rawNotesByLocale = args.notesLocalesFile
    ? JSON.parse(fs.readFileSync(args.notesLocalesFile, 'utf8'))
    : undefined;
  const localizedNotes = buildLocalizedNotesFields({
    notes: rawNotes,
    notesZh: rawNotesZh,
    notesEn: rawNotesEn,
    notesByLocale: rawNotesByLocale,
  });
  const releaseNotes = localizedNotes.defaultNotes;

  const stageDir = args.stageDir
    ? path.resolve(args.stageDir)
    : fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-cf-release-'));
  const deltaDir = path.join(stageDir, 'deltas');
  fs.mkdirSync(deltaDir, { recursive: true });

  if (args.packageHostTar) {
    try {
      const hostDir = args.hostDir || path.join(REPO_ROOT, 'packages/host');
      const packaged = packageStandaloneHostTar({
        hostDir,
        hostVersion: args.hostVersion,
        hostWebDist: args.hostWebDist,
        stageDir,
        outTarPath: args.packageHostTar,
      });
      const buf = fs.readFileSync(packaged.tarPath);
      console.log(
        `Packaged Host tarball: ${packaged.tarPath} v${packaged.hostVersion} webUi=${packaged.hasWebDist} ${formatBytes(buf.length)} sha256=${sha256Hex(buf)}`,
      );
      return;
    } finally {
      if (!args.stageDir) {
        fs.rmSync(stageDir, { recursive: true, force: true });
      }
    }
  }

  const artifactUploads = [];
  const queuePut = (key, filePath, contentType, cacheControl, contentDisposition = '') => {
    if (shouldSkipQueuedKey(key, args)) {
      return;
    }
    artifactUploads.push({ key, filePath, contentType, cacheControl, contentDisposition });
  };
  const updatedPlatforms = new Set();

  let androidManifest = null;
  let macManifest = null;
  let winManifest = null;
  let linuxManifest = null;
  let iosManifest = null;
  let hostManifest = null;
  let webManifest = null;

  // ---- Android ----
  if (args.apk) {
    updatedPlatforms.add('android');
    const buildToolsDir = findBuildToolsDir();
    const target = inspectApkMetadata(args.apk, buildToolsDir);
    console.log(`Android Target: ${target.fileName} v${target.versionName} (${target.versionCode}) ${formatBytes(target.size)}`);

    const candidatePaths = new Set(args.baselines.map((p) => path.resolve(p)));
    if (args.baselineDir && fs.existsSync(args.baselineDir)) {
      for (const entry of fs.readdirSync(args.baselineDir)) {
        if (/^RokBot-android-v.*-release-signed\.apk$/i.test(entry)) {
          candidatePaths.add(path.resolve(args.baselineDir, entry));
        }
      }
    }
    candidatePaths.delete(target.filePath);

    const inspectedBaselines = [];
    const seenBaseSha = new Set([target.sha256]);
    for (const candPath of candidatePaths) {
      if (!fs.existsSync(candPath)) continue;
      try {
        const meta = inspectApkMetadata(candPath, buildToolsDir);
        if (meta.packageName !== target.packageName) continue;
        if (meta.certificateSha256 !== target.certificateSha256) continue;
        if (meta.versionCode >= target.versionCode) continue;
        if (seenBaseSha.has(meta.sha256)) continue;
        seenBaseSha.add(meta.sha256);
        inspectedBaselines.push(meta);
      } catch (err) {
        console.warn(`  [skip android baseline] ${path.basename(candPath)}: ${err.message}`);
      }
    }
    inspectedBaselines.sort((a, b) => b.versionCode - a.versionCode || b.mtimeMs - a.mtimeMs);
    const selectedBaselines = inspectedBaselines.slice(0, args.maxBaselines);

    const versionPrefix = `releases/android/v${target.versionName}`;
    const apkKey = `${versionPrefix}/${target.fileName}`;
    const latestApkKey = `latest/RokBot-android-latest.apk`;
    const apkUrl = `${args.domain}/${apkKey}`;

    const deltas = [];
    for (const base of selectedBaselines) {
      const shortSha = base.sha256.slice(0, 10);
      const fileName = `from-v${base.versionName}-${base.versionCode}-${shortSha}.rbdelta`;
      const deltaKey = `${versionPrefix}/deltas/${fileName}`;
      const res = generateAndVerifyDelta({
        basePath: base.filePath,
        targetBuf: target.buf,
        targetSha: target.sha256,
        targetSize: target.size,
        outDir: deltaDir,
        fileName,
        deltaKey,
        domain: args.domain,
        metaExtra: {
          fromVersionName: base.versionName,
          fromVersionCode: base.versionCode,
          fromApkSha256: base.sha256,
        },
      });
      if (res) {
        deltas.push(res.entry);
        queuePut(res.upload.key, res.upload.filePath, 'application/octet-stream', 'public, max-age=31536000, immutable');
      }
    }

    androidManifest = {
      ok: true,
      schema: 'rokbot-android-native-update/v1',
      channel: args.channel,
      packageName: target.packageName,
      versionName: target.versionName,
      versionCode: target.versionCode,
      buildId: `cf-${target.versionName}-${target.sha256.slice(0, 8)}`,
      certificateSha256: target.certificateSha256,
      sha256: target.sha256,
      apkSha256: target.sha256,
      size: target.size,
      apkSize: target.size,
      url: apkUrl,
      apkUrl,
      latestUrl: `${args.domain}/${latestApkKey}`,
      ...localizedNotes.fields,
      publishedAt,
      deltas,
    };

    const apkDisposition = buildAttachmentDisposition(target.fileName);
    queuePut(apkKey, target.filePath, 'application/vnd.android.package-archive', 'public, max-age=31536000, immutable', apkDisposition);
    queuePut(latestApkKey, target.filePath, 'application/vnd.android.package-archive', 'public, max-age=300', apkDisposition);
  } else {
    androidManifest = null;
  }

  // ---- macOS Desktop ----
  if (args.macDmg || args.macZip) {
    const macVersion = args.macVersion || readPackageVersion('desktop/package.json', '0.1.2');
    const versionPrefix = `releases/mac/v${macVersion}`;
    let dmgUrl = '';
    let dmgSha256 = '';
    let dmgSize = 0;
    let zipUrl = '';
    let zipSha256 = '';
    let zipSize = 0;
    const deltas = [];

    if (args.macDmg) {
      const dmgBuf = fs.readFileSync(args.macDmg);
      dmgSha256 = sha256Hex(dmgBuf);
      dmgSize = dmgBuf.length;
      const dmgKey = `${versionPrefix}/${path.basename(args.macDmg)}`;
      dmgUrl = `${args.domain}/${dmgKey}`;
      console.log(`macOS DMG: ${path.basename(args.macDmg)} v${macVersion} ${formatBytes(dmgSize)}`);
      const dmgDisposition = buildAttachmentDisposition(path.basename(args.macDmg));
      queuePut(dmgKey, path.resolve(args.macDmg), 'application/x-apple-diskimage', 'public, max-age=31536000, immutable', dmgDisposition);
      queuePut('latest/RokBot-mac-arm64-latest.dmg', path.resolve(args.macDmg), 'application/x-apple-diskimage', 'public, max-age=300', dmgDisposition);
    }

    const bundleDeltas = [];

    if (args.macZip) {
      const zipBuf = fs.readFileSync(args.macZip);
      zipSha256 = sha256Hex(zipBuf);
      zipSize = zipBuf.length;
      const zipKey = `${versionPrefix}/${path.basename(args.macZip)}`;
      zipUrl = `${args.domain}/${zipKey}`;
      console.log(`macOS ZIP: ${path.basename(args.macZip)} v${macVersion} ${formatBytes(zipSize)}`);
      const zipDisposition = buildAttachmentDisposition(path.basename(args.macZip));
      queuePut(zipKey, path.resolve(args.macZip), 'application/zip', 'public, max-age=31536000, immutable', zipDisposition);
      queuePut('latest/RokBot-mac-arm64-latest.zip', path.resolve(args.macZip), 'application/zip', 'public, max-age=300', zipDisposition);

      const macBaselinePaths = new Set(args.macBaselines.map((p) => path.resolve(p)));
      if (args.baselineDir && fs.existsSync(args.baselineDir)) {
        for (const entry of fs.readdirSync(args.baselineDir)) {
          if (/^RokBot-mac-arm64.*-signed\.zip$/i.test(entry)) {
            macBaselinePaths.add(path.resolve(args.baselineDir, entry));
          }
        }
      }
      macBaselinePaths.delete(path.resolve(args.macZip));
      const seenMacSha = new Set([zipSha256]);
      const macBaselineCandidates = [];
      for (const basePath of macBaselinePaths) {
        if (!fs.existsSync(basePath)) continue;
        const baseSha = sha256File(basePath);
        if (seenMacSha.has(baseSha)) continue;
        seenMacSha.add(baseSha);
        const fromVersion = extractVersionFromFileName(basePath);
        if (fromVersion && compareSemverDesc(fromVersion, macVersion) <= 0) continue;
        macBaselineCandidates.push({ basePath, baseSha, fromVersion });
      }
      macBaselineCandidates.sort((a, b) => compareSemverDesc(a.fromVersion, b.fromVersion) || b.basePath.localeCompare(a.basePath));
      const selectedMacBaselines = macBaselineCandidates.slice(0, args.maxBaselines);

      // Extract target macOS .app once cleanly (skipping __MACOSX/ and ._* AppleDouble) for RBBUNDLE1 patches
      let targetAppDir = '';
      const bundleTmpRoot = selectedMacBaselines.length > 0
        ? fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-bundle-diff-'))
        : '';
      if (bundleTmpRoot) {
        try {
          targetAppDir = extractMacAppClean(args.macZip, path.join(bundleTmpRoot, 'target'));
        } catch (err) {
          console.warn(`  [bundle-delta disabled] failed extracting target zip: ${err?.message ?? err}`);
        }
      }

      try {
        for (const { basePath, baseSha, fromVersion } of selectedMacBaselines) {
          const shortSha = baseSha.slice(0, 10);
          const fileName = `from-mac-${shortSha}.rbdelta`;
          const deltaKey = `${versionPrefix}/deltas/${fileName}`;
          const res = generateAndVerifyDelta({
            basePath,
            targetBuf: zipBuf,
            targetSha: zipSha256,
            targetSize: zipSize,
            outDir: deltaDir,
            fileName,
            deltaKey,
            domain: args.domain,
            metaExtra: { fromFile: path.basename(basePath), ...(fromVersion ? { fromVersion } : {}) },
          });
          if (res) {
            deltas.push(res.entry);
            queuePut(res.upload.key, res.upload.filePath, 'application/octet-stream', 'public, max-age=31536000, immutable');
          }

          if (targetAppDir) {
            const baseExtractDir = path.join(bundleTmpRoot, `base-${shortSha}`);
            try {
              const t0 = Date.now();
              const baseAppDir = extractMacAppClean(basePath, baseExtractDir);
              const bundleFileName = `from-bundle-${fromVersion ? `v${fromVersion}-` : ''}${shortSha}.rbbundle.gz`;
              const bundleKey = `${versionPrefix}/deltas/${bundleFileName}`;
              const bundleOutPath = path.join(deltaDir, bundleFileName);
              const patch = createRbBundlePatch({
                baseAppDir,
                targetAppDir,
                fromVersion,
                toVersion: macVersion,
                outPath: bundleOutPath,
              });
              const ratio = patch.gzSize / zipSize;
              if (ratio < MAX_DELTA_RATIO) {
                console.log(
                  `  [bundle-delta ok] ${path.basename(basePath)}: ${formatBytes(patch.gzSize)} (raw ${formatBytes(patch.rawSize)}, saved ${((1 - ratio) * 100).toFixed(1)}%, ${patch.stats.deltas} delta/${patch.stats.replaced} replace/${patch.stats.deleted} del, ${Date.now() - t0}ms)`,
                );
                bundleDeltas.push({
                  format: 'RBBUNDLE1',
                  ...(fromVersion ? { fromVersion } : {}),
                  baseFingerprint: patch.manifest.baseFingerprint,
                  targetFingerprint: patch.manifest.targetFingerprint,
                  url: `${args.domain}/${bundleKey}`,
                  sha256: patch.sha256,
                  size: patch.gzSize,
                });
                queuePut(bundleKey, bundleOutPath, 'application/gzip', 'public, max-age=31536000, immutable');
              } else {
                fs.rmSync(bundleOutPath, { force: true });
                console.log(
                  `  [bundle-delta skipped] ${path.basename(basePath)}: ${formatBytes(patch.gzSize)} (${(ratio * 100).toFixed(1)}%)`,
                );
              }
            } catch (bundleErr) {
              console.warn(`  [bundle-delta skip] ${path.basename(basePath)}: ${bundleErr?.message ?? bundleErr}`);
            } finally {
              fs.rmSync(baseExtractDir, { recursive: true, force: true });
            }
          }
        }
      } finally {
        if (bundleTmpRoot) {
          fs.rmSync(bundleTmpRoot, { recursive: true, force: true });
        }
      }
    }

    macManifest = {
      ok: true,
      platform: 'mac',
      arch: 'arm64',
      version: macVersion,
      versionName: macVersion,
      teamId: args.macTeamId,
      notarized: args.macNotarized,
      sha256: zipSha256 || dmgSha256,
      size: zipSize || dmgSize,
      dmgSha256,
      dmgSize,
      zipUrl: zipUrl || undefined,
      dmgUrl: dmgUrl || undefined,
      url: dmgUrl || zipUrl || `${args.domain}/`,
      downloadUrl: dmgUrl || zipUrl || `${args.domain}/`,
      latestDmgUrl: args.macDmg ? `${args.domain}/latest/RokBot-mac-arm64-latest.dmg` : undefined,
      latestZipUrl: args.macZip ? `${args.domain}/latest/RokBot-mac-arm64-latest.zip` : undefined,
      notes: releaseNotes,
      ...localizedNotes.fields,
      pubDate: publishedAt,
      publishedAt,
      track: args.channel,
      deltas,
      bundleDeltas,
    };
  } else {
    macManifest = null;
  }

  // ---- iOS Native ----
  if (args.iosIpa) {
    const ipaMeta = inspectIpaMetadata(args.iosIpa);
    const versionName = args.iosVersion || ipaMeta.versionName;
    const versionCode = args.iosBuild || ipaMeta.versionCode;
    const bundleId = args.iosBundleId || ipaMeta.bundleId;
    const provisioned = args.iosProvisioned !== null ? args.iosProvisioned : ipaMeta.provisioned;
    console.log(
      `iOS Target: ${ipaMeta.fileName} v${versionName} (${versionCode}) bundle=${bundleId} provisioned=${provisioned} ${formatBytes(ipaMeta.size)}`,
    );

    const versionPrefix = `releases/ios/v${versionName}`;
    const ipaKey = `${versionPrefix}/${ipaMeta.fileName}`;
    const latestIpaKey = 'latest/RokBot-ios-latest.ipa';
    const ipaUrl = `${args.domain}/${ipaKey}`;
    const otaManifestKey = 'ios/manifest.plist';
    const otaManifestUrl = `${args.domain}/${otaManifestKey}`;
    const itmsServicesUrl = `itms-services://?action=download-manifest&url=${encodeURIComponent(otaManifestUrl)}`;

    const deltas = [];
    const iosBaselinePaths = new Set(args.iosBaselines.map((p) => path.resolve(p)));
    if (args.baselineDir && fs.existsSync(args.baselineDir)) {
      for (const entry of fs.readdirSync(args.baselineDir)) {
        if (/^RokBot-ios-.*\.ipa$/i.test(entry)) {
          iosBaselinePaths.add(path.resolve(args.baselineDir, entry));
        }
      }
    }
    iosBaselinePaths.delete(ipaMeta.filePath);
    const seenIosSha = new Set([ipaMeta.sha256]);
    for (const basePath of iosBaselinePaths) {
      if (!fs.existsSync(basePath)) continue;
      const baseSha = sha256File(basePath);
      if (seenIosSha.has(baseSha)) continue;
      seenIosSha.add(baseSha);
      let baseVer = '';
      let baseBuild = 0;
      try {
        const bMeta = inspectIpaMetadata(basePath);
        baseVer = bMeta.versionName;
        baseBuild = bMeta.versionCode;
      } catch {
        // ignore optional metadata read
      }
      const shortSha = baseSha.slice(0, 10);
      const fileName = `from-ios-${baseVer || 'old'}-${shortSha}.rbdelta`;
      const deltaKey = `${versionPrefix}/deltas/${fileName}`;
      const res = generateAndVerifyDelta({
        basePath,
        targetBuf: ipaMeta.buf,
        targetSha: ipaMeta.sha256,
        targetSize: ipaMeta.size,
        outDir: deltaDir,
        fileName,
        deltaKey,
        domain: args.domain,
        metaExtra: {
          fromVersionName: baseVer || undefined,
          fromVersionCode: baseBuild || undefined,
          fromApkSha256: baseSha,
        },
      });
      if (res) {
        deltas.push(res.entry);
        queuePut(res.upload.key, res.upload.filePath, 'application/octet-stream', 'public, max-age=31536000, immutable');
      }
    }

    const plistPath = path.join(stageDir, 'manifest.plist');
    fs.writeFileSync(plistPath, renderOtaManifestPlist({ ipaUrl, bundleId, versionName }));

    const ipaDisposition = buildAttachmentDisposition(ipaMeta.fileName);
    queuePut(ipaKey, ipaMeta.filePath, 'application/octet-stream', 'public, max-age=31536000, immutable', ipaDisposition);
    queuePut(latestIpaKey, ipaMeta.filePath, 'application/octet-stream', 'public, max-age=300', ipaDisposition);
    queuePut(otaManifestKey, plistPath, 'application/xml; charset=utf-8', 'public, max-age=60, must-revalidate');

    iosManifest = {
      ok: true,
      schema: 'rokbot-ios-native-update/v1',
      platform: 'ios',
      channel: args.channel,
      bundleId,
      version: versionName,
      versionName,
      versionCode,
      teamId: args.iosTeamId,
      provisioned,
      sha256: ipaMeta.sha256,
      size: ipaMeta.size,
      ipaUrl,
      latestUrl: `${args.domain}/${latestIpaKey}`,
      otaManifestUrl,
      itmsServicesUrl,
      url: ipaUrl,
      downloadUrl: ipaUrl,
      ...localizedNotes.fields,
      notes: releaseNotes,
      pubDate: publishedAt,
      publishedAt,
      track: args.channel,
      deltas,
    };
  } else {
    iosManifest = null;
  }

  // ---- Web UI Bundle ----
  if (args.webDist && fs.existsSync(args.webDist)) {
    const webVersion = args.webVersion || readPackageVersion('packages/web-ui/package.json', '0.1.2');
    const tarName = `rokbot-web-v${webVersion}.tar.gz`;
    const tarPath = path.join(stageDir, tarName);
    execFileSync('tar', ['-czf', tarPath, '-C', path.resolve(args.webDist), '.']);
    const tarBuf = fs.readFileSync(tarPath);
    const tarSha = sha256Hex(tarBuf);
    const tarKey = `releases/web/v${webVersion}/${tarName}`;
    const latestTarKey = 'latest/rokbot-web-latest.tar.gz';
    const tarUrl = `${args.domain}/${tarKey}`;
    console.log(`Web Bundle: ${tarName} v${webVersion} ${formatBytes(tarBuf.length)}`);

    const tarDisposition = buildAttachmentDisposition(tarName);
    queuePut(tarKey, tarPath, 'application/gzip', 'public, max-age=31536000, immutable', tarDisposition);
    queuePut(latestTarKey, tarPath, 'application/gzip', 'public, max-age=300', tarDisposition);

    webManifest = {
      ok: true,
      platform: 'web',
      version: webVersion,
      versionName: webVersion,
      sha256: tarSha,
      size: tarBuf.length,
      url: tarUrl,
      downloadUrl: tarUrl,
      latestUrl: `${args.domain}/${latestTarKey}`,
      notes: releaseNotes,
      ...localizedNotes.fields,
      pubDate: publishedAt,
      publishedAt,
      track: args.channel,
    };
  } else {
    webManifest = null;
  }

  const desktopVer = macManifest?.version || readPackageVersion('desktop/package.json', '0.1.2');

  // ---- Windows Desktop ----
  if (args.winExe || args.winPortable || args.winZip) {
    const winVersion = args.winVersion || desktopVer;
    const versionPrefix = `releases/win/v${winVersion}`;
    let exeUrl = '';
    let exeSha256 = '';
    let exeSize = 0;
    let portableUrl = '';
    let zipUrl = '';
    let zipSha256 = '';
    let zipSize = 0;
    const deltas = [];

    if (args.winExe && fs.existsSync(args.winExe)) {
      const exeName = path.basename(args.winExe);
      const exeKey = `${versionPrefix}/${exeName}`;
      const latestExeKey = 'latest/RokBot-win-x64-latest-setup.exe';
      const exeBuf = fs.readFileSync(args.winExe);
      exeSha256 = sha256Hex(exeBuf);
      exeSize = exeBuf.length;
      exeUrl = `${args.domain}/${exeKey}`;
      console.log(`Windows EXE: ${exeName} v${winVersion} ${formatBytes(exeSize)}`);
      const exeDisposition = buildAttachmentDisposition(exeName);
      queuePut(exeKey, args.winExe, 'application/octet-stream', 'public, max-age=31536000, immutable', exeDisposition);
      queuePut(latestExeKey, args.winExe, 'application/octet-stream', 'public, max-age=300', exeDisposition);
    }

    if (args.winPortable && fs.existsSync(args.winPortable)) {
      const portName = path.basename(args.winPortable);
      const portKey = `${versionPrefix}/${portName}`;
      const latestPortKey = 'latest/RokBot-win-x64-latest-portable.exe';
      portableUrl = `${args.domain}/${portKey}`;
      console.log(`Windows Portable: ${portName} v${winVersion} ${formatBytes(fs.statSync(args.winPortable).size)}`);
      const portDisposition = buildAttachmentDisposition(portName);
      queuePut(portKey, args.winPortable, 'application/octet-stream', 'public, max-age=31536000, immutable', portDisposition);
      queuePut(latestPortKey, args.winPortable, 'application/octet-stream', 'public, max-age=300', portDisposition);
    }

    if (args.winZip && fs.existsSync(args.winZip)) {
      const zipName = path.basename(args.winZip);
      const zipKey = `${versionPrefix}/${zipName}`;
      const latestZipKey = 'latest/RokBot-win-x64-latest.zip';
      const zipBuf = fs.readFileSync(args.winZip);
      zipSha256 = sha256Hex(zipBuf);
      zipSize = zipBuf.length;
      zipUrl = `${args.domain}/${zipKey}`;
      console.log(`Windows ZIP: ${zipName} v${winVersion} ${formatBytes(zipSize)}`);
      const zipDisposition = buildAttachmentDisposition(zipName);
      queuePut(zipKey, args.winZip, 'application/zip', 'public, max-age=31536000, immutable', zipDisposition);
      queuePut(latestZipKey, args.winZip, 'application/zip', 'public, max-age=300', zipDisposition);

      const winBaselinePaths = new Set(args.winBaselines.map((p) => path.resolve(p)));
      if (args.baselineDir && fs.existsSync(args.baselineDir)) {
        for (const entry of fs.readdirSync(args.baselineDir)) {
          if (/^RokBot-win-x64.*\.zip$/i.test(entry)) {
            winBaselinePaths.add(path.resolve(args.baselineDir, entry));
          }
        }
      }
      winBaselinePaths.delete(path.resolve(args.winZip));
      const seenWinSha = new Set([zipSha256]);
      const winBaselineCandidates = [];
      for (const basePath of winBaselinePaths) {
        if (!fs.existsSync(basePath)) continue;
        const baseSha = sha256File(basePath);
        if (seenWinSha.has(baseSha)) continue;
        seenWinSha.add(baseSha);
        const fromVersion = extractVersionFromFileName(basePath);
        if (fromVersion && compareSemverDesc(fromVersion, winVersion) <= 0) continue;
        winBaselineCandidates.push({ basePath, baseSha, fromVersion });
      }
      winBaselineCandidates.sort((a, b) => compareSemverDesc(a.fromVersion, b.fromVersion) || b.basePath.localeCompare(a.basePath));
      const selectedWinBaselines = winBaselineCandidates.slice(0, args.maxBaselines);
      for (const { basePath, baseSha, fromVersion } of selectedWinBaselines) {
        const shortSha = baseSha.slice(0, 10);
        const fileName = `from-win-${shortSha}.rbdelta`;
        const deltaKey = `${versionPrefix}/deltas/${fileName}`;
        const res = generateAndVerifyDelta({
          basePath,
          targetBuf: zipBuf,
          targetSha: zipSha256,
          targetSize: zipSize,
          outDir: deltaDir,
          fileName,
          deltaKey,
          domain: args.domain,
          metaExtra: { fromFile: path.basename(basePath), ...(fromVersion ? { fromVersion } : {}) },
        });
        if (res) {
          deltas.push(res.entry);
          queuePut(res.upload.key, res.upload.filePath, 'application/octet-stream', 'public, max-age=31536000, immutable');
        }
      }
    }

    let asarManifest = undefined;
    if (args.winZip && fs.existsSync(args.winZip)) {
      try {
        const desktopPkg = JSON.parse(
          fs.readFileSync(path.join(REPO_ROOT, 'desktop', 'package.json'), 'utf8'),
        );
        const electronVersion = String(desktopPkg?.devDependencies?.electron ?? '').replace(/^[\^~]/, '') || undefined;
        const asarBuf = execFileSync('unzip', ['-p', path.resolve(args.winZip), 'resources/app.asar'], {
          maxBuffer: 128 * 1024 * 1024,
        });
        const asarSha256 = sha256Hex(asarBuf);
        const asarSize = asarBuf.length;
        const asarGzBuf = zlib.gzipSync(asarBuf, { level: 9 });
        const asarGzSha256 = sha256Hex(asarGzBuf);
        const asarGzSize = asarGzBuf.length;
        const asarGzFile = path.join(stageDir, `win-v${winVersion}-app.asar.gz`);
        fs.writeFileSync(asarGzFile, asarGzBuf);
        const asarGzKey = `${versionPrefix}/app.asar.gz`;
        const asarGzUrl = `${args.domain}/${asarGzKey}`;
        queuePut(asarGzKey, asarGzFile, 'application/gzip', 'public, max-age=31536000, immutable');
        console.log(`Windows app.asar: ${formatBytes(asarSize)} (gz ${formatBytes(asarGzSize)})`);

        const asarDeltas = [];
        const asarBaselinePaths = new Set(args.winBaselines.map((p) => path.resolve(p)));
        if (args.baselineDir && fs.existsSync(args.baselineDir)) {
          for (const entry of fs.readdirSync(args.baselineDir)) {
            if (/^RokBot-win-x64.*\.zip$/i.test(entry)) {
              asarBaselinePaths.add(path.resolve(args.baselineDir, entry));
            }
          }
        }
        asarBaselinePaths.delete(path.resolve(args.winZip));
        const asarCandidates = [];
        for (const baseZip of asarBaselinePaths) {
          if (!fs.existsSync(baseZip)) continue;
          const fromVersion = extractVersionFromFileName(baseZip);
          if (fromVersion && compareSemverDesc(fromVersion, winVersion) <= 0) continue;
          asarCandidates.push({ baseZip, fromVersion });
        }
        asarCandidates.sort((a, b) => compareSemverDesc(a.fromVersion, b.fromVersion) || b.baseZip.localeCompare(a.baseZip));
        const selectedAsarBaselines = asarCandidates.slice(0, args.maxBaselines);
        const seenAsarSha = new Set([asarSha256]);
        for (const { baseZip } of selectedAsarBaselines) {
          if (!fs.existsSync(baseZip)) continue;
          try {
            const baseAsarBuf = execFileSync('unzip', ['-p', baseZip, 'resources/app.asar'], {
              maxBuffer: 128 * 1024 * 1024,
            });
            const baseAsarSha = sha256Hex(baseAsarBuf);
            if (seenAsarSha.has(baseAsarSha)) continue;
            seenAsarSha.add(baseAsarSha);
            const tmpBaseAsar = path.join(deltaDir, `base-asar-${baseAsarSha.slice(0, 10)}.asar`);
            fs.writeFileSync(tmpBaseAsar, baseAsarBuf);
            const shortSha = baseAsarSha.slice(0, 10);
            const fileName = `from-asar-${shortSha}.rbdelta`;
            const deltaKey = `${versionPrefix}/deltas/${fileName}`;
            const res = generateAndVerifyDelta({
              basePath: tmpBaseAsar,
              targetBuf: asarBuf,
              targetSha: asarSha256,
              targetSize: asarSize,
              outDir: deltaDir,
              fileName,
              deltaKey,
              domain: args.domain,
              metaExtra: { fromFile: `${path.basename(baseZip)}#resources/app.asar` },
            });
            fs.rmSync(tmpBaseAsar, { force: true });
            if (res) {
              asarDeltas.push(res.entry);
              queuePut(res.upload.key, res.upload.filePath, 'application/octet-stream', 'public, max-age=31536000, immutable');
            }
          } catch (asarBaseErr) {
            console.warn(`  [asar delta skip] ${path.basename(baseZip)}: ${asarBaseErr?.message ?? asarBaseErr}`);
          }
        }

        asarManifest = {
          electronVersion,
          sha256: asarSha256,
          size: asarSize,
          gzUrl: asarGzUrl,
          gzSha256: asarGzSha256,
          gzSize: asarGzSize,
          deltas: asarDeltas,
        };
      } catch (asarErr) {
        console.warn(`  [asar bundle skipped] ${asarErr?.message ?? asarErr}`);
      }
    }

    winManifest = {
      ok: true,
      platform: 'win',
      arch: 'x64',
      version: winVersion,
      versionName: winVersion,
      sha256: zipSha256 || exeSha256,
      size: zipSize || exeSize,
      exeSha256: exeSha256 || undefined,
      exeSize: exeSize || undefined,
      exeUrl: exeUrl || undefined,
      installerUrl: exeUrl || undefined,
      portableUrl: portableUrl || undefined,
      zipUrl: zipUrl || undefined,
      url: exeUrl || zipUrl || portableUrl || `${args.domain}/`,
      downloadUrl: exeUrl || zipUrl || portableUrl || `${args.domain}/`,
      latestExeUrl: exeUrl ? `${args.domain}/latest/RokBot-win-x64-latest-setup.exe` : undefined,
      latestZipUrl: zipUrl ? `${args.domain}/latest/RokBot-win-x64-latest.zip` : undefined,
      notes: releaseNotes,
      ...localizedNotes.fields,
      pubDate: publishedAt,
      publishedAt,
      track: args.channel,
      deltas,
      ...(asarManifest ? { asar: asarManifest } : {}),
    };
  } else {
    winManifest = null;
  }

  // ---- Linux Desktop ----
  if (args.linuxAppImage || args.linuxDeb || args.linuxArm64AppImage || args.linuxArm64Deb) {
    const linuxVersion = args.linuxVersion || desktopVer;
    const versionPrefix = `releases/linux/v${linuxVersion}`;
    let appImageUrl = '';
    let appImageSha256 = '';
    let appImageSize = 0;
    let debUrl = '';
    let debSha256 = '';
    let debSize = 0;
    let latestAppImageUrl = '';
    let latestDebUrl = '';
    let arm64Info = undefined;
    const deltas = [];

    if (args.linuxAppImage && fs.existsSync(args.linuxAppImage)) {
      const filePath = path.resolve(args.linuxAppImage);
      const fileName = path.basename(filePath);
      const fileKey = `${versionPrefix}/${fileName}`;
      const latestKey = 'latest/RokBot-linux-x64-latest.AppImage';
      const fileBuf = fs.readFileSync(filePath);
      appImageSha256 = sha256Hex(fileBuf);
      appImageSize = fileBuf.length;
      appImageUrl = `${args.domain}/${fileKey}`;
      latestAppImageUrl = `${args.domain}/${latestKey}`;
      console.log(`Linux x64 AppImage: ${fileName} v${linuxVersion} ${formatBytes(appImageSize)}`);
      const disp = buildAttachmentDisposition(fileName);
      queuePut(fileKey, filePath, 'application/octet-stream', 'public, max-age=31536000, immutable', disp);
      queuePut(latestKey, filePath, 'application/octet-stream', 'public, max-age=300', disp);

      const baselinePaths = new Set(args.linuxBaselines.map((p) => path.resolve(p)));
      if (args.baselineDir && fs.existsSync(args.baselineDir)) {
        for (const entry of fs.readdirSync(args.baselineDir)) {
          if (/^RokBot-linux-x64-v.*\.AppImage$/i.test(entry)) {
            baselinePaths.add(path.resolve(args.baselineDir, entry));
          }
        }
      }
      baselinePaths.delete(filePath);
      const seenSha = new Set([appImageSha256]);
      const candidates = [];
      for (const basePath of baselinePaths) {
        if (!fs.existsSync(basePath)) continue;
        const baseSha = sha256File(basePath);
        if (seenSha.has(baseSha)) continue;
        seenSha.add(baseSha);
        const fromVersion = extractVersionFromFileName(basePath);
        if (fromVersion && compareSemverDesc(fromVersion, linuxVersion) <= 0) continue;
        candidates.push({ basePath, baseSha, fromVersion });
      }
      candidates.sort((a, b) => compareSemverDesc(a.fromVersion, b.fromVersion) || b.basePath.localeCompare(a.basePath));
      for (const { basePath, baseSha, fromVersion } of candidates.slice(0, args.maxBaselines)) {
        const shortSha = baseSha.slice(0, 10);
        const deltaFileName = `from-linux-${shortSha}.rbdelta`;
        const deltaKey = `${versionPrefix}/deltas/${deltaFileName}`;
        const res = generateAndVerifyDelta({
          basePath,
          targetBuf: fileBuf,
          targetSha: appImageSha256,
          targetSize: appImageSize,
          outDir: deltaDir,
          fileName: deltaFileName,
          deltaKey,
          domain: args.domain,
          metaExtra: { fromFile: path.basename(basePath), ...(fromVersion ? { fromVersion } : {}) },
        });
        if (res) {
          deltas.push(res.entry);
          queuePut(res.upload.key, res.upload.filePath, 'application/octet-stream', 'public, max-age=31536000, immutable');
        }
      }
    }

    if (args.linuxDeb && fs.existsSync(args.linuxDeb)) {
      const filePath = path.resolve(args.linuxDeb);
      const fileName = path.basename(filePath);
      const fileKey = `${versionPrefix}/${fileName}`;
      const latestKey = 'latest/RokBot-linux-x64-latest.deb';
      const fileBuf = fs.readFileSync(filePath);
      debSha256 = sha256Hex(fileBuf);
      debSize = fileBuf.length;
      debUrl = `${args.domain}/${fileKey}`;
      latestDebUrl = `${args.domain}/${latestKey}`;
      console.log(`Linux x64 DEB: ${fileName} v${linuxVersion} ${formatBytes(debSize)}`);
      const disp = buildAttachmentDisposition(fileName);
      queuePut(fileKey, filePath, 'application/vnd.debian.binary-package', 'public, max-age=31536000, immutable', disp);
      queuePut(latestKey, filePath, 'application/vnd.debian.binary-package', 'public, max-age=300', disp);
    }

    let arm64AppImageUrl = '';
    let arm64AppImageSha256 = '';
    let arm64AppImageSize = 0;
    let arm64LatestAppImageUrl = '';
    let arm64DebUrl = '';
    let arm64DebSha256 = '';
    let arm64DebSize = 0;
    let arm64LatestDebUrl = '';

    if (args.linuxArm64AppImage && fs.existsSync(args.linuxArm64AppImage)) {
      const filePath = path.resolve(args.linuxArm64AppImage);
      const fileName = path.basename(filePath);
      const fileKey = `${versionPrefix}/${fileName}`;
      const latestKey = 'latest/RokBot-linux-arm64-latest.AppImage';
      const fileBuf = fs.readFileSync(filePath);
      arm64AppImageSha256 = sha256Hex(fileBuf);
      arm64AppImageSize = fileBuf.length;
      arm64AppImageUrl = `${args.domain}/${fileKey}`;
      arm64LatestAppImageUrl = `${args.domain}/${latestKey}`;
      console.log(`Linux arm64 AppImage: ${fileName} v${linuxVersion} ${formatBytes(arm64AppImageSize)}`);
      const disp = buildAttachmentDisposition(fileName);
      queuePut(fileKey, filePath, 'application/octet-stream', 'public, max-age=31536000, immutable', disp);
      queuePut(latestKey, filePath, 'application/octet-stream', 'public, max-age=300', disp);
    }

    if (args.linuxArm64Deb && fs.existsSync(args.linuxArm64Deb)) {
      const filePath = path.resolve(args.linuxArm64Deb);
      const fileName = path.basename(filePath);
      const fileKey = `${versionPrefix}/${fileName}`;
      const latestKey = 'latest/RokBot-linux-arm64-latest.deb';
      const fileBuf = fs.readFileSync(filePath);
      arm64DebSha256 = sha256Hex(fileBuf);
      arm64DebSize = fileBuf.length;
      arm64DebUrl = `${args.domain}/${fileKey}`;
      arm64LatestDebUrl = `${args.domain}/${latestKey}`;
      console.log(`Linux arm64 DEB: ${fileName} v${linuxVersion} ${formatBytes(arm64DebSize)}`);
      const disp = buildAttachmentDisposition(fileName);
      queuePut(fileKey, filePath, 'application/vnd.debian.binary-package', 'public, max-age=31536000, immutable', disp);
      queuePut(latestKey, filePath, 'application/vnd.debian.binary-package', 'public, max-age=300', disp);
    }

    if (arm64AppImageUrl || arm64DebUrl) {
      arm64Info = {
        appImageUrl: arm64AppImageUrl || undefined,
        appImageSha256: arm64AppImageSha256 || undefined,
        appImageSize: arm64AppImageSize || undefined,
        debUrl: arm64DebUrl || undefined,
        debSha256: arm64DebSha256 || undefined,
        debSize: arm64DebSize || undefined,
        latestAppImageUrl: arm64LatestAppImageUrl || undefined,
        latestDebUrl: arm64LatestDebUrl || undefined,
      };
    }

    linuxManifest = {
      ok: true,
      platform: 'linux',
      arch: 'x64',
      version: linuxVersion,
      versionName: linuxVersion,
      sha256: appImageSha256 || debSha256 || arm64AppImageSha256 || arm64DebSha256,
      size: appImageSize || debSize || arm64AppImageSize || arm64DebSize,
      appImageUrl: appImageUrl || undefined,
      appImageSha256: appImageSha256 || undefined,
      appImageSize: appImageSize || undefined,
      debUrl: debUrl || undefined,
      debSha256: debSha256 || undefined,
      debSize: debSize || undefined,
      latestAppImageUrl: latestAppImageUrl || undefined,
      latestDebUrl: latestDebUrl || undefined,
      ...(arm64Info ? { arm64: arm64Info } : {}),
      url: appImageUrl || debUrl || arm64AppImageUrl || arm64DebUrl || `${args.domain}/`,
      downloadUrl: appImageUrl || debUrl || arm64AppImageUrl || arm64DebUrl || `${args.domain}/`,
      notes: releaseNotes,
      ...localizedNotes.fields,
      pubDate: publishedAt,
      publishedAt,
      track: args.channel,
      deltas,
    };
  } else {
    linuxManifest = null;
  }

  // ---- Host Server Bundle ----
  if (!args.hostOnline) {
    const offlineMessage = '请使用旧版 Host，新版 Host 还在开发中，已从更新页面暂时下线。';
    const installScriptKey = 'install-host.sh';
    const installScriptPath = path.join(stageDir, installScriptKey);
    fs.writeFileSync(installScriptPath, renderHostOfflineInstallScript(), { mode: 0o755 });
    queuePut(installScriptKey, installScriptPath, 'text/plain; charset=utf-8', 'public, max-age=60, must-revalidate');
    console.log('Host Server: offline (in_development) — published notice manifest and disabled install-host.sh');
    hostManifest = {
      ok: true,
      disabled: true,
      status: 'in_development',
      platform: 'host',
      message: offlineMessage,
      notes: offlineMessage,
      releaseNotes: offlineMessage,
      pubDate: publishedAt,
      publishedAt,
      track: args.channel,
    };
  } else if (args.hostTar && fs.existsSync(args.hostTar)) {
    const hostVersion = args.hostVersion || readPackageVersion('packages/host/package.json', '0.1.2');
    const tarPath = path.resolve(args.hostTar);
    const tarName = path.basename(tarPath);
    const tarBuf = fs.readFileSync(tarPath);
    const tarSha = sha256Hex(tarBuf);
    const tarKey = `releases/host/v${hostVersion}/${tarName}`;
    const latestTarKey = 'latest/rokbot-host-latest.tar.gz';
    const tarUrl = `${args.domain}/${tarKey}`;
    const installScriptKey = 'install-host.sh';
    const installScriptPath = path.join(stageDir, installScriptKey);
    fs.writeFileSync(installScriptPath, renderHostInstallScript({ domain: args.domain, versionName: hostVersion }), { mode: 0o755 });
    console.log(`Host Bundle (tar): ${tarName} v${hostVersion} ${formatBytes(tarBuf.length)}`);

    const tarDisposition = buildAttachmentDisposition(tarName);
    queuePut(tarKey, tarPath, 'application/gzip', 'public, max-age=31536000, immutable', tarDisposition);
    queuePut(latestTarKey, tarPath, 'application/gzip', 'public, max-age=300', tarDisposition);
    queuePut(installScriptKey, installScriptPath, 'text/plain; charset=utf-8', 'public, max-age=300');

    hostManifest = {
      ok: true,
      schema: 'rokbot-host-native-update/v1',
      platform: 'host',
      runtime: 'node>=22',
      version: hostVersion,
      versionName: hostVersion,
      sha256: tarSha,
      size: tarBuf.length,
      url: tarUrl,
      downloadUrl: tarUrl,
      latestUrl: `${args.domain}/${latestTarKey}`,
      installScriptUrl: `${args.domain}/${installScriptKey}`,
      includesWebUi: true,
      notes: releaseNotes,
      ...localizedNotes.fields,
      pubDate: publishedAt,
      publishedAt,
      track: args.channel,
    };
  } else if (args.hostDir && fs.existsSync(args.hostDir)) {
    const { hostVersion, tarName, tarPath, hasWebDist } = packageStandaloneHostTar({
      hostDir: args.hostDir,
      hostVersion: args.hostVersion,
      hostWebDist: args.hostWebDist,
      stageDir,
    });
    const localDistDir = path.join(REPO_ROOT, 'dist');
    if (fs.existsSync(localDistDir)) {
      fs.copyFileSync(tarPath, path.join(localDistDir, tarName));
    }

    const tarBuf = fs.readFileSync(tarPath);
    const tarSha = sha256Hex(tarBuf);
    const tarKey = `releases/host/v${hostVersion}/${tarName}`;
    const latestTarKey = 'latest/rokbot-host-latest.tar.gz';
    const tarUrl = `${args.domain}/${tarKey}`;
    const installScriptKey = 'install-host.sh';
    const installScriptPath = path.join(stageDir, installScriptKey);
    fs.writeFileSync(installScriptPath, renderHostInstallScript({ domain: args.domain, versionName: hostVersion }), { mode: 0o755 });
    console.log(`Host Bundle: ${tarName} v${hostVersion} webUi=${hasWebDist} ${formatBytes(tarBuf.length)}`);

    const tarDisposition = buildAttachmentDisposition(tarName);
    queuePut(tarKey, tarPath, 'application/gzip', 'public, max-age=31536000, immutable', tarDisposition);
    queuePut(latestTarKey, tarPath, 'application/gzip', 'public, max-age=300', tarDisposition);
    queuePut(installScriptKey, installScriptPath, 'text/plain; charset=utf-8', 'public, max-age=300');

    hostManifest = {
      ok: true,
      schema: 'rokbot-host-native-update/v1',
      platform: 'host',
      runtime: 'node>=22',
      version: hostVersion,
      versionName: hostVersion,
      sha256: tarSha,
      size: tarBuf.length,
      url: tarUrl,
      downloadUrl: tarUrl,
      latestUrl: `${args.domain}/${latestTarKey}`,
      installScriptUrl: `${args.domain}/${installScriptKey}`,
      includesWebUi: hasWebDist,
      notes: releaseNotes,
      ...localizedNotes.fields,
      pubDate: publishedAt,
      publishedAt,
      track: args.channel,
    };
  } else {
    hostManifest = null;
  }

  let boxManifest = null;
  if (args.boxImage || args.boxDigest || args.boxVersion || (args.boxTar && fs.existsSync(args.boxTar))) {
    let boxTarUrl = null;
    let boxTarSha = null;
    let boxTarSize = null;
    const boxVer = args.boxVersion || args.hostVersion || args.version || '0.1.0';
    if (args.boxTar && fs.existsSync(args.boxTar)) {
      const boxTarPath = path.resolve(args.boxTar);
      const boxTarBuf = fs.readFileSync(boxTarPath);
      boxTarSha = sha256Hex(boxTarBuf);
      boxTarSize = boxTarBuf.length;
      const boxTarName = `rokbot-box-v${boxVer}.tar.gz`;
      const boxTarKey = `box/${boxVer}/${boxTarName}`;
      boxTarUrl = `${args.domain}/${boxTarKey}`;
      queuePut(boxTarKey, boxTarPath, 'application/gzip', 'public, max-age=31536000, immutable', buildAttachmentDisposition(boxTarName));
    }
    boxManifest = {
      ok: true,
      schema: 'rokbot-box-update/v1',
      platform: 'box',
      version: boxVer,
      versionName: boxVer,
      ...(args.boxImage ? { image: args.boxImage } : {}),
      ...(args.boxDigest ? { imageDigest: args.boxDigest } : {}),
      ...(boxTarUrl ? { url: boxTarUrl, downloadUrl: boxTarUrl } : {}),
      ...(boxTarSha ? { sha256: boxTarSha } : {}),
      ...(boxTarSize !== null ? { size: boxTarSize } : {}),
      notes: releaseNotes,
      ...localizedNotes.fields,
      pubDate: publishedAt,
      publishedAt,
      track: args.channel,
    };
  }

  // Track explicitly updated platforms beyond android (already added above).
  if (macManifest) updatedPlatforms.add('mac');
  if (iosManifest) updatedPlatforms.add('ios');
  if (webManifest) updatedPlatforms.add('web');
  if (winManifest) updatedPlatforms.add('win');
  if (linuxManifest) updatedPlatforms.add('linux');
  if (hostManifest) updatedPlatforms.add('host');
  if (boxManifest) updatedPlatforms.add('box');

  // ---- Site Media Assets ----
  const resolvedAssetsDir = args.assetsDir ? path.resolve(args.assetsDir) : path.join(SCRIPT_DIR, 'site-assets');
  let hasSiteAssets = false;
  const assetHashes = {};
  if (fs.existsSync(resolvedAssetsDir)) {
    const assetFiles = fs.readdirSync(resolvedAssetsDir).filter((f) => /\.(png|webp|svg|jpg|jpeg)$/i.test(f));
    if (assetFiles.length > 0) {
      hasSiteAssets = true;
      for (const file of assetFiles) {
        const fullPath = path.join(resolvedAssetsDir, file);
        assetHashes[file] = sha256File(fullPath).slice(0, 8);
        if (!args.skipSiteAssets) {
          const ext = path.extname(file).toLowerCase();
          const mime =
            ext === '.png' ? 'image/png'
              : ext === '.webp' ? 'image/webp'
                : ext === '.svg' ? 'image/svg+xml'
                  : 'image/jpeg';
          queuePut(`assets/site/${file}`, fullPath, mime, 'public, max-age=604800');
        }
      }
      if (args.skipSiteAssets) {
        console.log(`Site Assets: skipped upload (--skip-site-assets), kept ${assetFiles.length} asset hash(es)`);
      } else {
        console.log(`Site Assets: queued ${assetFiles.length} image(s) from ${resolvedAssetsDir}`);
      }
    }
  }

  const writeJson = (name, obj) => {
    const p = path.join(stageDir, name);
    fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n');
    return p;
  };

  const buildPlatformManifestUploads = (manifests, platformsToWrite) => {
    const manifestUploads = [];
    const queueManifestPut = (key, filePath, contentType, cacheControl) => {
      manifestUploads.push({ key, filePath, contentType, cacheControl, contentDisposition: '' });
    };
    const keyMap = {
      android: ['android.json', 'local/updates/android.json', 'updates/android.json'],
      ios: ['ios.json', 'local/updates/ios.json', 'updates/ios.json'],
      mac: ['mac.json', 'local/updates/mac.json', 'updates/mac.json'],
      web: ['web.json', 'local/updates/web.json'],
      win: ['win.json', 'local/updates/win.json', 'updates/win.json'],
      host: ['host.json', 'local/updates/host.json', 'updates/host.json'],
      linux: ['linux.json', 'local/updates/linux.json', 'updates/linux.json'],
      box: ['box.json', 'local/updates/box.json', 'updates/box.json'],
    };
    for (const plat of platformsToWrite) {
      const m = manifests[plat];
      if (!m) continue;
      const p = writeJson(`${plat}.json`, m);
      for (const k of keyMap[plat]) {
        queueManifestPut(k, p, 'application/json; charset=utf-8', 'public, max-age=60, must-revalidate');
      }
    }
    const releasesIndex = {
      ok: true,
      updatedAt: publishedAt,
      domain: args.domain,
      channel: args.channel,
      android: manifests.android,
      ios: manifests.ios,
      mac: manifests.mac,
      win: manifests.win,
      host: manifests.host,
      linux: manifests.linux,
      web: manifests.web,
      ...(manifests.box ? { box: manifests.box } : {}),
    };
    queueManifestPut(
      'releases.json',
      writeJson('releases.json', releasesIndex),
      'application/json; charset=utf-8',
      'public, max-age=60, must-revalidate',
    );
    const effectiveReleaseNotes =
      localizedNotes.landingNotes ||
      manifests.linux?.releaseNotesZh ||
      manifests.android?.releaseNotesZh ||
      (!manifests.host?.disabled ? manifests.host?.releaseNotesZh : '') ||
      manifests.mac?.releaseNotesZh ||
      manifests.ios?.releaseNotesZh ||
      manifests.linux?.releaseNotes ||
      manifests.android?.releaseNotes ||
      (!manifests.host?.disabled ? manifests.host?.releaseNotes : '') ||
      manifests.mac?.releaseNotes ||
      manifests.ios?.releaseNotes ||
      '';
    const indexHtmlPath = path.join(stageDir, 'index.html');
    fs.writeFileSync(
      indexHtmlPath,
      renderLandingHtml({
        domain: args.domain,
        publishedAt,
        channel: args.channel,
        releaseNotes: effectiveReleaseNotes,
        android: manifests.android,
        mac: manifests.mac,
        win: manifests.win,
        linux: manifests.linux,
        ios: manifests.ios,
        host: manifests.host,
        web: manifests.web,
        hasSiteAssets,
        assetHashes,
      }),
    );
    queueManifestPut('index.html', indexHtmlPath, 'text/html; charset=utf-8', 'public, max-age=60, must-revalidate');
    return manifestUploads;
  };

  const makeStubManifest = (platform) => ({
    ok: true,
    platform,
    version: desktopVer,
    versionName: desktopVer,
    notes: releaseNotes,
    ...localizedNotes.fields,
    url: `${args.domain}/`,
    downloadUrl: `${args.domain}/`,
    pubDate: publishedAt,
    publishedAt,
    track: args.channel,
  });

  if (args.updateNotesOnly) {
    if (!localizedNotes.defaultNotes && !localizedNotes.fields.releaseNotesZh && !localizedNotes.fields.releaseNotesEn) {
      throw new Error('--update-notes-only requires at least one of --notes/--notes-file/--notes-zh/--notes-zh-file/--notes-en/--notes-en-file/--notes-locales-file');
    }
    const allPlats = ['android', 'mac', 'ios', 'web', 'win', 'linux', 'host', 'box'];
    const targetPlats =
      args.platforms.length > 0
        ? new Set(allPlats.filter((p) => args.platforms.includes(p)))
        : new Set(allPlats);
    const lockDir = path.join(os.tmpdir(), `rokbot-cf-publish-${args.bucket}.lock`);
    const statePath = path.join(os.tmpdir(), `rokbot-cf-publish-state-${args.bucket}-${args.channel}.json`);
    const applyPatch = async () => {
      const localState = args.dryRun ? {} : readLocalPublishState(statePath);
      const patched = {};
      const patchedPlatforms = [];
      await Promise.all(
        allPlats.map(async (plat) => {
          const remote = await fetchExistingManifest(`${args.domain}/${plat}.json`);
          const base = mergeNewerManifest(remote, localState[plat]);
          if (!base) {
            patched[plat] = null;
            return;
          }
          if (!targetPlats.has(plat)) {
            patched[plat] = base;
            return;
          }
          const updated = patchManifestNotes(base, localizedNotes, {
            includeLegacyNotesField: plat !== 'android',
          });
          if (updated) {
            patched[plat] = updated;
            patchedPlatforms.push(plat);
          } else {
            patched[plat] = base;
          }
        }),
      );
      if (patchedPlatforms.length === 0) {
        throw new Error('No live platform manifests found to update.');
      }
      const manifestUploads = buildPlatformManifestUploads(patched, patchedPlatforms);
      if (args.dryRun) {
        console.log(`[update-notes-only dry-run] Patched [${patchedPlatforms.join(', ')}], staged ${manifestUploads.length} manifest/index object(s) in ${stageDir}.`);
        return;
      }
      console.log(
        `[update-notes-only] Committing ${manifestUploads.length} manifest/index object(s) for [${patchedPlatforms.join(', ')}] with concurrency=${args.concurrency}...`,
      );
      await runWithConcurrency(manifestUploads, args.concurrency, (u) =>
        r2PutAsync(args.bucket, u.key, u.filePath, u.contentType, u.cacheControl, u.contentDisposition),
      );
      writeLocalPublishStateAtomic(statePath, patched);
    };
    if (args.dryRun) {
      await applyPatch();
      return;
    }
    await withManifestLock(lockDir, applyPatch);
    if (args.notifyHost) {
      const headers = { 'Content-Type': 'application/json' };
      if (args.hostToken) headers.Authorization = `Bearer ${args.hostToken}`;
      const resp = await fetch(`${args.notifyHost}/local/updates/sync`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          notify: false,
          platforms: ['android', 'ios', 'mac', 'win', 'linux', 'host', 'web'],
        }),
      });
      console.log(`[notify host] HTTP ${resp.status} ${await resp.text()}`);
    }
    console.log(`\nRelease notes refreshed on ${args.domain}/`);
    if (!args.stageDir) {
      fs.rmSync(stageDir, { recursive: true, force: true });
    }
    return;
  }

  if (args.dryRun) {
    const allPlats = ['android', 'mac', 'ios', 'web', 'win', 'linux', 'host', 'box'];
    const current = {
      android: androidManifest,
      mac: macManifest,
      ios: iosManifest,
      web: webManifest,
      win: winManifest,
      linux: linuxManifest,
      host: hostManifest,
      box: boxManifest,
    };
    await Promise.all(
      allPlats
        .filter((plat) => !current[plat])
        .map(async (plat) => {
          const remote = await fetchExistingManifest(`${args.domain}/${plat}.json`);
          current[plat] = remote || (plat === 'win' || plat === 'linux' ? makeStubManifest(plat) : null);
        }),
    );
    const manifestUploads = buildPlatformManifestUploads(current, allPlats);
    console.log(`Staged ${artifactUploads.length + manifestUploads.length} object(s) in ${stageDir}.`);
    console.log('[dry-run] Skipping R2 uploads.');
    return;
  }

  // Phase 1: Lock-free parallel artifact uploads (binaries, deltas, optional latest/*, OTA plist, site assets).
  console.log(`[phase 1] Uploading ${artifactUploads.length} artifact(s) with concurrency=${args.concurrency}...`);
  await runWithConcurrency(artifactUploads, args.concurrency, async (u) => {
    if (args.skipExisting && isImmutableArtifactUpload(u)) {
      const localSize = fs.statSync(u.filePath).size;
      if (await remoteObjectMatchesSize(args.domain, u.key, localSize)) {
        console.log(`[r2 skip existing] ${args.bucket}/${u.key} (${formatBytes(localSize)})`);
        return;
      }
    }
    await r2PutAsync(args.bucket, u.key, u.filePath, u.contentType, u.cacheControl, u.contentDisposition);
  });

  // Phase 2: Locked manifest merge & parallel commit (CDN-cache-proof local sidecar state).
  const lockDir = path.join(os.tmpdir(), `rokbot-cf-publish-${args.bucket}.lock`);
  const statePath = path.join(os.tmpdir(), `rokbot-cf-publish-state-${args.bucket}-${args.channel}.json`);
  const allPlats = ['android', 'mac', 'ios', 'web', 'win', 'linux', 'host', 'box'];
  await withManifestLock(lockDir, async () => {
    const localState = readLocalPublishState(statePath);
    const merged = {
      android: androidManifest,
      mac: macManifest,
      ios: iosManifest,
      web: webManifest,
      win: winManifest,
      linux: linuxManifest,
      host: hostManifest,
      box: boxManifest,
    };
    await Promise.all(
      allPlats
        .filter((plat) => !updatedPlatforms.has(plat))
        .map(async (plat) => {
          const remote =
            (await r2GetJsonAsync(args.bucket, `${plat}.json`)) ||
            (await fetchExistingManifest(`${args.domain}/${plat}.json`));
          merged[plat] =
            mergeNewerManifest(remote, localState[plat]) ||
            (plat === 'win' || plat === 'linux' ? makeStubManifest(plat) : null);
        }),
    );
    const platformsToWrite = Array.from(updatedPlatforms);
    const manifestUploads = buildPlatformManifestUploads(merged, platformsToWrite);
    console.log(
      `[phase 2] Committing ${manifestUploads.length} manifest/index object(s) for [${platformsToWrite.join(', ')}] with concurrency=${args.concurrency}...`,
    );
    await runWithConcurrency(manifestUploads, args.concurrency, (u) =>
      r2PutAsync(args.bucket, u.key, u.filePath, u.contentType, u.cacheControl, u.contentDisposition),
    );
    writeLocalPublishStateAtomic(statePath, merged);
  });

  if (args.deployCdn) {
    const cdnDir = path.join(REPO_ROOT, 'cloudflare/updates-cdn');
    console.log(`[cdn deploy] Deploying Cloudflare CDN Worker from ${cdnDir} ...`);
    execFileSync('wrangler', ['deploy'], { cwd: cdnDir, stdio: 'inherit', timeout: 120_000 });
  }

  if (args.notifyHost) {
    const headers = { 'Content-Type': 'application/json' };
    if (args.hostToken) headers.Authorization = `Bearer ${args.hostToken}`;
    const resp = await fetch(`${args.notifyHost}/local/updates/sync`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        notify: true,
        platforms: args.hostOnline
          ? ['android', 'ios', 'mac', 'win', 'linux', 'host', 'web']
          : ['android', 'ios', 'mac', 'win', 'linux', 'web'],
      }),
    });
    console.log(`[notify host] HTTP ${resp.status} ${await resp.text()}`);
  }

  console.log(`\nMulti-platform release published to ${args.domain}/`);
  if (!args.stageDir) {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  main().catch((err) => {
    console.error('publish-cf-release failed:', err);
    process.exit(1);
  });
}
