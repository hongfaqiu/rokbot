import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { REPO_ROOT, BUNDLE_MAGIC, BUNDLE_DELTA_FILE_RATIO, sha256Hex, generateDeltaRaw } from './delta.mjs';

export function extractVersionFromFileName(fileName) {
  const m = /v(\d+\.\d+\.\d+)/i.exec(path.basename(String(fileName || '')));
  return m ? m[1] : '';
}

export function compareSemverDesc(a, b) {
  const parse = (v) =>
    String(v || '')
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    const diff = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function computeBundleFingerprint(appDir) {
  const codeResourcesPath = path.join(appDir, 'Contents', '_CodeSignature', 'CodeResources');
  const infoPlistPath = path.join(appDir, 'Contents', 'Info.plist');
  const codeResBuf = fs.readFileSync(codeResourcesPath);
  const infoPlistBuf = fs.readFileSync(infoPlistPath);
  return crypto
    .createHash('sha256')
    .update(codeResBuf)
    .update(Buffer.from([0x00]))
    .update(infoPlistBuf)
    .digest('hex');
}

export function removeAppleDoubleRecursive(dirPath) {
  if (!fs.existsSync(dirPath)) return;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.name === '__MACOSX' || entry.name.startsWith('._')) {
      fs.rmSync(full, { recursive: true, force: true });
    } else if (entry.isDirectory()) {
      removeAppleDoubleRecursive(full);
    }
  }
}

export function extractMacAppClean(zipPath, destDir) {
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(destDir, { recursive: true });
  execFileSync(
    'unzip',
    ['-q', '-o', path.resolve(zipPath), '-d', destDir, '-x', '__MACOSX/*', '*/._*', '._*'],
    { stdio: 'pipe', maxBuffer: 32 * 1024 * 1024 },
  );
  removeAppleDoubleRecursive(destDir);
  const entries = fs.readdirSync(destDir, { withFileTypes: true });
  const appEntry = entries.find((e) => e.isDirectory() && e.name.endsWith('.app'));
  if (!appEntry) {
    throw new Error(`Could not locate .app bundle after extracting ${zipPath}`);
  }
  return path.join(destDir, appEntry.name);
}

export function walkBundleTree(rootDir) {
  const entries = new Map();
  const walk = (absDir, relDir) => {
    const names = fs.readdirSync(absDir).sort();
    for (const name of names) {
      if (name === '__MACOSX' || name.startsWith('._')) continue;
      const absPath = path.join(absDir, name);
      const relPath = relDir ? `${relDir}/${name}` : name;
      const st = fs.lstatSync(absPath);
      if (st.isSymbolicLink()) {
        entries.set(relPath, { kind: 'symlink', relPath, absPath, target: fs.readlinkSync(absPath) });
      } else if (st.isDirectory()) {
        entries.set(relPath, { kind: 'dir', relPath, absPath, mode: st.mode & 0o7777 });
        walk(absPath, relPath);
      } else if (st.isFile()) {
        entries.set(relPath, { kind: 'file', relPath, absPath, mode: st.mode & 0o7777, size: st.size });
      }
    }
  };
  walk(rootDir, '');
  return entries;
}

export function createRbBundlePatch({
  baseAppDir,
  targetAppDir,
  fromVersion = '',
  toVersion = '',
  outPath = '',
  deltaRatioThreshold = BUNDLE_DELTA_FILE_RATIO,
}) {
  const baseFingerprint = computeBundleFingerprint(baseAppDir);
  const targetFingerprint = computeBundleFingerprint(targetAppDir);
  const baseTree = walkBundleTree(baseAppDir);
  const targetTree = walkBundleTree(targetAppDir);

  const ops = [];
  const payloadChunks = [];
  let payloadOffset = 0;

  const stats = { deleted: 0, symlinks: 0, deltas: 0, replaced: 0, unchanged: 0, deltaBytes: 0, replaceBytes: 0 };

  // 1) Emit deletes for removed entries (files/symlinks first, dirs deepest-first)
  const fileDeletes = [];
  const dirDeletes = [];
  for (const [relPath, baseEntry] of baseTree) {
    const targetEntry = targetTree.get(relPath);
    if (!targetEntry || targetEntry.kind !== baseEntry.kind) {
      if (baseEntry.kind === 'dir') {
        dirDeletes.push(relPath);
      } else {
        fileDeletes.push(relPath);
      }
    }
  }
  fileDeletes.sort();
  dirDeletes.sort((a, b) => b.split('/').length - a.split('/').length || b.localeCompare(a));
  for (const relPath of fileDeletes) {
    ops.push({ op: 'delete', path: relPath });
    stats.deleted++;
  }
  for (const relPath of dirDeletes) {
    ops.push({ op: 'delete', path: relPath });
    stats.deleted++;
  }

  // 2) Emit symlink / delta / replace ops for new or modified target entries
  const targetPaths = Array.from(targetTree.keys()).sort();
  for (const relPath of targetPaths) {
    const targetEntry = targetTree.get(relPath);
    if (targetEntry.kind === 'dir') continue;
    const baseEntry = baseTree.get(relPath);

    if (targetEntry.kind === 'symlink') {
      if (!baseEntry || baseEntry.kind !== 'symlink' || baseEntry.target !== targetEntry.target) {
        ops.push({ op: 'symlink', path: relPath, target: targetEntry.target });
        stats.symlinks++;
      } else {
        stats.unchanged++;
      }
      continue;
    }

    // Regular file
    const targetBuf = fs.readFileSync(targetEntry.absPath);
    if (baseEntry && baseEntry.kind === 'file') {
      const baseBuf = fs.readFileSync(baseEntry.absPath);
      if (baseBuf.length === targetBuf.length && baseBuf.equals(targetBuf) && baseEntry.mode === targetEntry.mode) {
        stats.unchanged++;
        continue;
      }
      const targetSha = sha256Hex(targetBuf);
      const baseSha = sha256Hex(baseBuf);
      if (baseBuf.length !== targetBuf.length || !baseBuf.equals(targetBuf)) {
        if (targetBuf.length >= 128) {
          const rawDelta = generateDeltaRaw(baseBuf, targetBuf);
          if (rawDelta.length < targetBuf.length * deltaRatioThreshold) {
            ops.push({
              op: 'delta',
              path: relPath,
              mode: targetEntry.mode,
              offset: payloadOffset,
              length: rawDelta.length,
              baseSha256: baseSha,
              sha256: targetSha,
            });
            payloadChunks.push(rawDelta);
            payloadOffset += rawDelta.length;
            stats.deltas++;
            stats.deltaBytes += rawDelta.length;
            continue;
          }
        }
      }
      ops.push({
        op: 'replace',
        path: relPath,
        mode: targetEntry.mode,
        offset: payloadOffset,
        length: targetBuf.length,
        sha256: targetSha,
      });
      payloadChunks.push(targetBuf);
      payloadOffset += targetBuf.length;
      stats.replaced++;
      stats.replaceBytes += targetBuf.length;
    } else {
      const targetSha = sha256Hex(targetBuf);
      ops.push({
        op: 'replace',
        path: relPath,
        mode: targetEntry.mode,
        offset: payloadOffset,
        length: targetBuf.length,
        sha256: targetSha,
      });
      payloadChunks.push(targetBuf);
      payloadOffset += targetBuf.length;
      stats.replaced++;
      stats.replaceBytes += targetBuf.length;
    }
  }

  const manifest = {
    format: 'RBBUNDLE1',
    ...(fromVersion ? { fromVersion } : {}),
    ...(toVersion ? { toVersion } : {}),
    baseFingerprint,
    targetFingerprint,
    ops,
  };
  const headerBuf = Buffer.from(JSON.stringify(manifest), 'utf8');
  const lenBuf = Buffer.allocUnsafe(4);
  lenBuf.writeUInt32BE(headerBuf.length, 0);
  const rawBundle = Buffer.concat([BUNDLE_MAGIC, lenBuf, headerBuf, ...payloadChunks]);
  const gzBuf = zlib.gzipSync(rawBundle, { level: 6 });

  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, gzBuf);
  }
  return {
    gzBuf,
    manifest,
    rawSize: rawBundle.length,
    gzSize: gzBuf.length,
    sha256: sha256Hex(gzBuf),
    stats,
  };
}

export function findBuildToolsDir() {
  const roots = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    '/usr/local/lib/android/sdk',
    path.join(os.homedir(), 'Library/Android/sdk'),
    path.join(os.homedir(), 'Android/Sdk'),
  ].filter(Boolean);

  for (const root of roots) {
    const btDir = path.join(root, 'build-tools');
    if (!fs.existsSync(btDir)) continue;
    const versions = fs
      .readdirSync(btDir)
      .filter((name) => /^\d+(\.\d+)*$/.test(name))
      .sort((a, b) => {
        const pa = a.split('.').map(Number);
        const pb = b.split('.').map(Number);
        for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
          const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
          if (diff !== 0) return diff;
        }
        return 0;
      });
    if (versions.length > 0) {
      return path.join(btDir, versions[versions.length - 1]);
    }
  }
  throw new Error('Could not locate Android SDK build-tools (set ANDROID_HOME)');
}

export function inspectApkMetadata(apkPath, buildToolsDir) {
  const aapt2 = path.join(buildToolsDir, process.platform === 'win32' ? 'aapt2.exe' : 'aapt2');
  const apksigner = path.join(buildToolsDir, process.platform === 'win32' ? 'apksigner.bat' : 'apksigner');
  const badging = execFileSync(aapt2, ['dump', 'badging', apkPath], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  const pkgLine = badging.split('\n').find((l) => l.startsWith('package:')) ?? '';
  const packageName = /name='([^']+)'/.exec(pkgLine)?.[1] ?? '';
  const versionCode = Number(/versionCode='([^']+)'/.exec(pkgLine)?.[1] ?? '0');
  const versionName = /versionName='([^']+)'/.exec(pkgLine)?.[1] ?? '';

  const certOut = execFileSync(apksigner, ['verify', '--print-certs', apkPath], {
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
  });
  const certShaRaw = /certificate SHA-256 digest:\s*([0-9a-fA-F:]+)/.exec(certOut)?.[1] ?? '';
  const certificateSha256 = certShaRaw.replace(/[^0-9a-fA-F]/g, '').toLowerCase();

  if (!packageName || !versionCode || !versionName) {
    throw new Error(`Failed to parse APK metadata from ${apkPath}`);
  }
  if (certificateSha256.length !== 64) {
    throw new Error(`Failed to read signing certificate SHA-256 from ${apkPath}`);
  }
  const buf = fs.readFileSync(apkPath);
  return {
    filePath: path.resolve(apkPath),
    fileName: path.basename(apkPath),
    packageName,
    versionCode,
    versionName,
    certificateSha256,
    sha256: sha256Hex(buf),
    size: buf.length,
    mtimeMs: fs.statSync(apkPath).mtimeMs,
    buf,
  };
}

export function inspectIpaMetadata(ipaPath) {
  const entriesOut = execFileSync('unzip', ['-Z1', ipaPath], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  const entries = entriesOut.split(/\r?\n/).filter(Boolean);
  const plistEntry = entries.find((e) => /^Payload\/[^/]+\.app\/Info\.plist$/.test(e));
  if (!plistEntry) {
    throw new Error(`Could not locate Info.plist inside IPA: ${ipaPath}`);
  }
  const hasProfile = entries.some((e) => /^Payload\/[^/]+\.app\/embedded\.mobileprovision$/.test(e));
  const rawPlist = execFileSync('unzip', ['-p', ipaPath, plistEntry], { maxBuffer: 4 * 1024 * 1024 });
  const jsonText =
    process.platform === 'darwin'
      ? execFileSync('plutil', ['-convert', 'json', '-o', '-', '-'], {
          input: rawPlist,
          encoding: 'utf8',
          maxBuffer: 4 * 1024 * 1024,
        })
      : execFileSync(
          'python3',
          ['-c', 'import json, plistlib, sys; print(json.dumps(plistlib.loads(sys.stdin.buffer.read()), default=str))'],
          {
            input: rawPlist,
            encoding: 'utf8',
            maxBuffer: 4 * 1024 * 1024,
          },
        );
  const info = JSON.parse(jsonText);
  const buf = fs.readFileSync(ipaPath);
  return {
    filePath: path.resolve(ipaPath),
    fileName: path.basename(ipaPath),
    bundleId: String(info.CFBundleIdentifier ?? 'dev.rokbot.app'),
    versionName: String(info.CFBundleShortVersionString ?? '0.1.0'),
    versionCode: Number.parseInt(String(info.CFBundleVersion ?? '1'), 10) || 1,
    provisioned: hasProfile,
    sha256: sha256Hex(buf),
    size: buf.length,
    buf,
  };
}

export function readPackageVersion(relPath, fallback = '0.1.0') {
  try {
    const full = path.join(REPO_ROOT, relPath);
    const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
    return typeof parsed.version === 'string' && parsed.version.trim() ? parsed.version.trim() : fallback;
  } catch {
    return fallback;
  }
}
