import fs from 'node:fs';
import path from 'node:path';
import { execFileAsync, escapeXml } from './delta.mjs';

export function buildAttachmentDisposition(fileName) {
  const safeName = String(fileName || 'download')
    .replace(/[\r\n"\\]+/g, '_')
    .trim() || 'download';
  return `attachment; filename="${safeName}"`;
}

export function urlBasename(rawUrl) {
  if (!rawUrl) return '';
  try {
    return path.basename(new URL(rawUrl).pathname);
  } catch {
    return path.basename(String(rawUrl).split('?')[0]);
  }
}

export function shouldSkipQueuedKey(key, { uploadLatestCopies = false } = {}) {
  return Boolean(!uploadLatestCopies && String(key || '').startsWith('latest/'));
}

export function isImmutableArtifactUpload(upload) {
  return Boolean(
    upload &&
      (String(upload.key || '').startsWith('releases/') || String(upload.key || '').startsWith('box/')) &&
      String(upload.cacheControl || '').includes('immutable'),
  );
}

export async function remoteObjectMatchesSize(domain, key, expectedSize) {
  try {
    const res = await fetch(`${domain}/${key}`, {
      method: 'HEAD',
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return false;
    const rawLen = res.headers.get('content-length');
    if (rawLen === null || rawLen === '') return false;
    const remoteSize = Number(rawLen);
    return Number.isFinite(remoteSize) && remoteSize === expectedSize;
  } catch {
    return false;
  }
}

export async function r2GetJsonAsync(bucket, key) {
  try {
    const { stdout } = await execFileAsync(
      'wrangler',
      ['r2', 'object', 'get', `${bucket}/${key}`, '--pipe', '--remote'],
      { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 },
    );
    const parsed = JSON.parse(stdout);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export async function fetchExistingManifest(url) {
  try {
    const sep = url.includes('?') ? '&' : '?';
    const res = await fetch(`${url}${sep}t=${Date.now()}`, {
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'RokBot-Updater/1.0',
      },
    });
    if (!res.ok) return null;
    const json = await res.json();
    return json && typeof json === 'object' ? json : null;
  } catch {
    return null;
  }
}

export async function runWithConcurrency(items, concurrency, worker) {
  const limit = Math.max(1, Math.min(12, Math.floor(Number(concurrency) || 6)));
  const results = new Array(items.length);
  let nextIdx = 0;
  let firstError = null;
  const runWorker = async () => {
    while (nextIdx < items.length && !firstError) {
      const idx = nextIdx++;
      try {
        results[idx] = await worker(items[idx], idx);
      } catch (err) {
        if (!firstError) firstError = err;
        throw err;
      }
    }
  };
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => runWorker());
  await Promise.all(workers);
  return results;
}

export function manifestTimestampMs(manifest) {
  if (!manifest || typeof manifest !== 'object') return -1;
  const raw = manifest.publishedAt || manifest.pubDate || '';
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

export function mergeNewerManifest(remoteManifest, localStateManifest) {
  const hasRemote = remoteManifest && typeof remoteManifest === 'object';
  const hasLocal = localStateManifest && typeof localStateManifest === 'object';
  if (!hasRemote && !hasLocal) return null;
  if (!hasRemote) return localStateManifest;
  if (!hasLocal) return remoteManifest;
  const remoteTs = manifestTimestampMs(remoteManifest);
  const localTs = manifestTimestampMs(localStateManifest);
  return localTs > remoteTs ? localStateManifest : remoteManifest;
}

export function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === 'EPERM';
  }
}

export async function withManifestLock(lockDir, fn, opts = {}) {
  const retryMs = opts.retryMs ?? 200;
  const staleMs = opts.staleMs ?? 180_000;
  const timeoutMs = opts.timeoutMs ?? 240_000;
  const ownerFile = path.join(lockDir, 'owner.json');
  const start = Date.now();
  let acquired = false;
  while (!acquired) {
    try {
      fs.mkdirSync(lockDir);
      fs.writeFileSync(ownerFile, JSON.stringify({ pid: process.pid, createdAt: Date.now() }));
      acquired = true;
    } catch (err) {
      if (!err || err.code !== 'EEXIST') throw err;
      try {
        const stat = fs.statSync(lockDir);
        let ownerPid = 0;
        let createdAt = stat.mtimeMs;
        if (fs.existsSync(ownerFile)) {
          const owner = JSON.parse(fs.readFileSync(ownerFile, 'utf8'));
          ownerPid = Number(owner?.pid) || 0;
          createdAt = Number(owner?.createdAt) || createdAt;
        }
        if (Date.now() - createdAt > staleMs && !isPidAlive(ownerPid)) {
          fs.rmSync(lockDir, { recursive: true, force: true });
          continue;
        }
      } catch {
        // Race while lock is being released; retry cleanly.
      }
      if (Date.now() - start > timeoutMs) {
        throw new Error(`Timed out waiting for manifest lock: ${lockDir}`);
      }
      await new Promise((resolve) => setTimeout(resolve, retryMs));
    }
  }
  try {
    return await fn();
  } finally {
    fs.rmSync(lockDir, { recursive: true, force: true });
  }
}

export function readLocalPublishState(statePath) {
  try {
    if (!fs.existsSync(statePath)) return {};
    const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function writeLocalPublishStateAtomic(statePath, state) {
  const tmpPath = `${statePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2) + '\n');
  fs.renameSync(tmpPath, statePath);
}

export function renderOtaManifestPlist({ ipaUrl, bundleId, versionName, title = 'RokBot' }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>items</key>
  <array>
    <dict>
      <key>assets</key>
      <array>
        <dict>
          <key>kind</key>
          <string>software-package</string>
          <key>url</key>
          <string>${escapeXml(ipaUrl)}</string>
        </dict>
      </array>
      <key>metadata</key>
      <dict>
        <key>bundle-identifier</key>
        <string>${escapeXml(bundleId)}</string>
        <key>bundle-version</key>
        <string>${escapeXml(versionName)}</string>
        <key>kind</key>
        <string>software</string>
        <key>title</key>
        <string>${escapeXml(title)}</string>
      </dict>
    </dict>
  </array>
</dict>
</plist>
`;
}

export function parseArgs(argv) {
  const args = {
    apk: '',
    baselines: [],
    baselineDir: '',
    maxBaselines: 5,
    macDmg: '',
    macZip: '',
    macVersion: '',
    macNotarized: false,
    macTeamId: '33R6USA42W',
    macBaselines: [],
    winExe: '',
    winPortable: '',
    winZip: '',
    winVersion: '',
    winBaselines: [],
    linuxAppImage: '',
    linuxDeb: '',
    linuxArm64AppImage: '',
    linuxArm64Deb: '',
    linuxVersion: '',
    linuxBaselines: [],
    iosIpa: '',
    iosVersion: '',
    iosBuild: 0,
    iosBundleId: '',
    iosTeamId: '33R6USA42W',
    iosProvisioned: null,
    iosBaselines: [],
    webDist: '',
    webVersion: '',
    hostDir: '',
    hostTar: '',
    hostVersion: '',
    hostWebDist: '',
    packageHostTar: '',
    hostOnline: true,
    boxImage: '',
    boxDigest: '',
    boxVersion: '',
    boxTar: '',
    assetsDir: '',
    skipSiteAssets: false,
    uploadLatestCopies: false,
    skipExisting: true,
    concurrency: 6,
    bucket: 'rokbot-updates',
    domain: 'https://updates.rokbot.cosfoc.com',
    channel: 'update',
    notes: '',
    notesFile: '',
    notesZh: '',
    notesZhFile: '',
    notesEn: '',
    notesEnFile: '',
    notesLocalesFile: '',
    platforms: [],
    updateNotesOnly: false,
    stageDir: '',
    dryRun: false,
    deployCdn: false,
    notifyHost: '',
    hostToken: '',
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`Missing value for ${k}`);
      return v;
    };
    switch (k) {
      case '--apk':
        args.apk = next();
        break;
      case '--baselines':
        args.baselines = next().split(',').map((s) => s.trim()).filter(Boolean);
        break;
      case '--baseline-dir':
        args.baselineDir = next();
        break;
      case '--max-baselines':
        args.maxBaselines = Math.max(0, Number(next()) || 0);
        break;
      case '--mac-dmg':
        args.macDmg = next();
        break;
      case '--mac-zip':
        args.macZip = next();
        break;
      case '--mac-version':
      case '--desktop-version':
        args.macVersion = next();
        break;
      case '--mac-notarized':
        args.macNotarized = true;
        break;
      case '--mac-team-id':
        args.macTeamId = next();
        break;
      case '--mac-baselines':
        args.macBaselines = next().split(',').map((s) => s.trim()).filter(Boolean);
        break;
      case '--win-exe':
        args.winExe = next();
        break;
      case '--win-portable':
        args.winPortable = next();
        break;
      case '--win-zip':
        args.winZip = next();
        break;
      case '--win-version':
        args.winVersion = next();
        break;
      case '--win-baselines':
        args.winBaselines = next().split(',').map((s) => s.trim()).filter(Boolean);
        break;
      case '--linux-appimage':
        args.linuxAppImage = next();
        break;
      case '--linux-deb':
        args.linuxDeb = next();
        break;
      case '--linux-arm64-appimage':
        args.linuxArm64AppImage = next();
        break;
      case '--linux-arm64-deb':
        args.linuxArm64Deb = next();
        break;
      case '--linux-version':
        args.linuxVersion = next();
        break;
      case '--linux-baselines':
        args.linuxBaselines = next().split(',').map((s) => s.trim()).filter(Boolean);
        break;
      case '--host-online':
        args.hostOnline = true;
        break;
      case '--host-offline':
        args.hostOnline = false;
        break;
      case '--ios-ipa':
        args.iosIpa = next();
        break;
      case '--ios-version':
        args.iosVersion = next();
        break;
      case '--ios-build':
        args.iosBuild = Number(next()) || 0;
        break;
      case '--ios-bundle-id':
        args.iosBundleId = next();
        break;
      case '--ios-team-id':
        args.iosTeamId = next();
        break;
      case '--ios-provisioned':
        args.iosProvisioned = next() === '1';
        break;
      case '--ios-baselines':
        args.iosBaselines = next().split(',').map((s) => s.trim()).filter(Boolean);
        break;
      case '--web-dist':
        args.webDist = next();
        break;
      case '--web-version':
        args.webVersion = next();
        break;
      case '--host-dir':
        args.hostDir = next();
        break;
      case '--host-tar':
        args.hostTar = next();
        break;
      case '--host-version':
        args.hostVersion = next();
        break;
      case '--host-web-dist':
        args.hostWebDist = next();
        break;
      case '--package-host-tar':
        args.packageHostTar = next();
        break;
      case '--box-image':
        args.boxImage = next();
        break;
      case '--box-digest':
        args.boxDigest = next();
        break;
      case '--box-version':
        args.boxVersion = next();
        break;
      case '--box-tar':
        args.boxTar = next();
        break;
      case '--assets-dir':
        args.assetsDir = next();
        break;
      case '--skip-site-assets':
        args.skipSiteAssets = true;
        break;
      case '--upload-latest-copies':
        args.uploadLatestCopies = true;
        break;
      case '--skip-latest-copies':
        args.uploadLatestCopies = false;
        break;
      case '--skip-existing':
        args.skipExisting = true;
        break;
      case '--force-upload':
      case '--no-skip-existing':
        args.skipExisting = false;
        break;
      case '--concurrency':
        args.concurrency = Math.max(1, Math.min(12, Math.floor(Number(next()) || 6)));
        break;
      case '--bucket':
        args.bucket = next();
        break;
      case '--domain':
        args.domain = next().replace(/\/+$/, '');
        break;
      case '--channel': {
        const raw = next();
        args.channel = raw === 'beta' ? 'beta' : raw === 'stable' ? 'stable' : 'update';
        break;
      }
      case '--notes':
        args.notes = next();
        break;
      case '--notes-file':
        args.notesFile = next();
        break;
      case '--notes-zh':
        args.notesZh = next();
        break;
      case '--notes-zh-file':
        args.notesZhFile = next();
        break;
      case '--notes-en':
        args.notesEn = next();
        break;
      case '--notes-en-file':
        args.notesEnFile = next();
        break;
      case '--notes-locales-file':
        args.notesLocalesFile = next();
        break;
      case '--platforms':
        args.platforms = next().split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
        break;
      case '--update-notes-only':
        args.updateNotesOnly = true;
        break;
      case '--stage-dir':
        args.stageDir = next();
        break;
      case '--dry-run':
        args.dryRun = true;
        break;
      case '--deploy-cdn':
        args.deployCdn = true;
        break;
      case '--notify-host':
        args.notifyHost = next().replace(/\/+$/, '');
        break;
      case '--host-token':
        args.hostToken = next();
        break;
      case '--help':
      case '-h':
        console.log('Usage: node scripts/publish-cf-release.mjs [--apk ...] [--mac-dmg ... --mac-zip ...] [--ios-ipa ...] [--web-dist ...] [--dry-run]');
        process.exit(0);
      default:
        throw new Error(`Unknown flag: ${k}`);
    }
  }
  return args;
}
