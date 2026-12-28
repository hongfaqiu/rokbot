import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { execFileAsync, REPO_ROOT, MAX_DELTA_RATIO, sha256Hex, formatBytes, generateDelta, applyDelta } from './delta.mjs';
import { renderHostStartScript } from './landing-html.mjs';

export async function r2PutAsync(bucket, key, filePath, contentType, cacheControl, contentDisposition = '') {
  const size = fs.statSync(filePath).size;
  const timeoutMs = size > 50 * 1024 * 1024 ? 300_000 : 120_000;
  const maxAttempts = 3;
  const cliArgs = [
    'r2',
    'object',
    'put',
    `${bucket}/${key}`,
    '--file',
    filePath,
    '--remote',
    '--content-type',
    contentType,
    '--cache-control',
    cacheControl,
  ];
  if (contentDisposition) {
    cliArgs.push('--content-disposition', contentDisposition);
  }
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const t0 = Date.now();
    if (attempt > 1) {
      console.log(`[r2 put retry ${attempt}/${maxAttempts}] ${bucket}/${key} (${formatBytes(size)})`);
    } else {
      console.log(`[r2 put] ${bucket}/${key} (${formatBytes(size)})`);
    }
    try {
      await execFileAsync('wrangler', cliArgs, {
        timeout: timeoutMs,
        maxBuffer: 10 * 1024 * 1024,
      });
      console.log(`[r2 put ok] ${bucket}/${key} (${formatBytes(size)}, ${Date.now() - t0}ms)`);
      return;
    } catch (err) {
      if (attempt === maxAttempts) throw err;
      const msg = err?.stderr?.trim() || err?.message || String(err);
      console.warn(`[r2 put] failed for ${key} (${msg.slice(0, 240)}), retrying...`);
    }
  }
}

export function r2Put(bucket, key, filePath, contentType, cacheControl, contentDisposition = '') {
  const size = fs.statSync(filePath).size;
  const timeoutMs = size > 50 * 1024 * 1024 ? 300_000 : 120_000;
  const maxAttempts = 3;
  const cliArgs = [
    'r2',
    'object',
    'put',
    `${bucket}/${key}`,
    '--file',
    filePath,
    '--remote',
    '--content-type',
    contentType,
    '--cache-control',
    cacheControl,
  ];
  if (contentDisposition) {
    cliArgs.push('--content-disposition', contentDisposition);
  }
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    console.log(`[r2 put${attempt > 1 ? ` retry ${attempt}/${maxAttempts}` : ''}] ${bucket}/${key} (${formatBytes(size)})`);
    try {
      execFileSync('wrangler', cliArgs, { stdio: 'inherit', timeout: timeoutMs });
      return;
    } catch (err) {
      if (attempt === maxAttempts) throw err;
      console.warn(`[r2 put] failed for ${key} (${err?.message || err}), retrying...`);
    }
  }
}

export function generateAndVerifyDelta({ basePath, targetBuf, targetSha, targetSize, outDir, fileName, deltaKey, domain, metaExtra }) {
  const baseBuf = fs.readFileSync(basePath);
  const baseSha = sha256Hex(baseBuf);
  if (baseSha === targetSha) return null;
  const t0 = Date.now();
  const deltaBuf = generateDelta(baseBuf, targetBuf);
  const reconstructed = applyDelta(baseBuf, deltaBuf);
  const reconSha = sha256Hex(reconstructed);
  if (reconSha !== targetSha) {
    throw new Error(`Delta verification FAILED for ${path.basename(basePath)}: expected ${targetSha}, got ${reconSha}`);
  }
  const ratio = deltaBuf.length / targetSize;
  if (ratio >= MAX_DELTA_RATIO) {
    console.log(`  [delta skipped] ${path.basename(basePath)}: ${formatBytes(deltaBuf.length)} (${(ratio * 100).toFixed(1)}%)`);
    return null;
  }
  const deltaOutPath = path.join(outDir, fileName);
  fs.writeFileSync(deltaOutPath, deltaBuf);
  console.log(
    `  [delta ok] ${path.basename(basePath)}: ${formatBytes(deltaBuf.length)} (saved ${((1 - ratio) * 100).toFixed(1)}%, verified in ${Date.now() - t0}ms)`,
  );
  return {
    upload: { key: deltaKey, filePath: deltaOutPath },
    entry: {
      format: 'RBDELTA1',
      ...metaExtra,
      fromSha256: baseSha,
      baseSha256: baseSha,
      sha256: sha256Hex(deltaBuf),
      size: deltaBuf.length,
      url: `${domain}/${deltaKey}`,
    },
  };
}

export function packageStandaloneHostTar({ hostDir, hostVersion, hostWebDist, stageDir, outTarPath }) {
  const hostDirAbs = path.resolve(hostDir);
  const pkgPath = path.join(hostDirAbs, 'package.json');
  const hostPkg = fs.existsSync(pkgPath) ? JSON.parse(fs.readFileSync(pkgPath, 'utf8')) : {};
  const resolvedVersion = hostVersion || hostPkg.version || '0.1.2';
  const cliBundleSrc = path.join(hostDirAbs, 'dist/cli.standalone.mjs');
  if (!fs.existsSync(cliBundleSrc)) {
    throw new Error(`Host standalone bundle missing: ${cliBundleSrc} (run pnpm --filter @rokbot/host build first)`);
  }

  const bundleName = `rokbot-host-v${resolvedVersion}`;
  const bundleRoot = path.join(stageDir, bundleName);
  fs.rmSync(bundleRoot, { recursive: true, force: true });
  fs.mkdirSync(path.join(bundleRoot, 'dist'), { recursive: true });
  fs.copyFileSync(cliBundleSrc, path.join(bundleRoot, 'dist/cli.standalone.mjs'));

  const runtimeDeps = {};
  for (const [dep, ver] of Object.entries(hostPkg.dependencies || {})) {
    if (dep === '@rokbot/protocol' || String(ver).startsWith('workspace:')) continue;
    runtimeDeps[dep] = ver;
  }
  const standalonePkg = {
    name: '@rokbot/host',
    version: resolvedVersion,
    private: true,
    type: 'module',
    description: hostPkg.description || 'RokBot standalone Host server',
    engines: { node: '>=22' },
    scripts: { start: 'node dist/cli.standalone.mjs' },
    dependencies: runtimeDeps,
  };
  fs.writeFileSync(path.join(bundleRoot, 'package.json'), JSON.stringify(standalonePkg, null, 2) + '\n');

  const startScriptPath = path.join(bundleRoot, 'start.sh');
  fs.writeFileSync(startScriptPath, renderHostStartScript(), { mode: 0o755 });

  for (const optionalFile of ['README.md', 'Dockerfile']) {
    const src = path.join(hostDirAbs, optionalFile);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(bundleRoot, optionalFile));
  }

  const hostLocalesSrc = path.join(hostDirAbs, 'locales');
  if (fs.existsSync(hostLocalesSrc)) {
    fs.cpSync(hostLocalesSrc, path.join(bundleRoot, 'locales'), { recursive: true });
  }

  const resolvedWebDist = hostWebDist
    ? path.resolve(hostWebDist)
    : path.join(REPO_ROOT, 'packages/web-ui/dist');
  const hasWebDist = fs.existsSync(path.join(resolvedWebDist, 'index.html'));
  if (hasWebDist) {
    fs.cpSync(resolvedWebDist, path.join(bundleRoot, 'web-dist'), { recursive: true });
  }

  const tarName = `${bundleName}.tar.gz`;
  const tarPath = outTarPath ? path.resolve(outTarPath) : path.join(stageDir, tarName);
  fs.mkdirSync(path.dirname(tarPath), { recursive: true });
  execFileSync('tar', ['-czf', tarPath, '-C', stageDir, bundleName]);
  return { hostVersion: resolvedVersion, tarName, tarPath, hasWebDist };
}

export const FORBIDDEN_NOTES_LOCALE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function sanitizeNotesLocaleMap(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    const key = String(k).trim();
    if (!key || key.length > 32 || FORBIDDEN_NOTES_LOCALE_KEYS.has(key)) continue;
    if (typeof v !== 'string') continue;
    const val = v.trim();
    if (!val) continue;
    out[key] = val;
    count += 1;
    if (count >= 40) break;
  }
  return count > 0 ? out : undefined;
}

export function buildLocalizedNotesFields({
  notes = '',
  notesZh = '',
  notesEn = '',
  notesByLocale = undefined,
} = {}) {
  const cleanNotes = typeof notes === 'string' ? notes.trim() : '';
  const cleanZh = typeof notesZh === 'string' ? notesZh.trim() : '';
  const cleanEn = typeof notesEn === 'string' ? notesEn.trim() : '';
  const map = sanitizeNotesLocaleMap(notesByLocale) ? { ...sanitizeNotesLocaleMap(notesByLocale) } : {};

  if (cleanZh && !map['zh-CN'] && !map.zh) {
    map['zh-CN'] = cleanZh;
  }
  if (cleanEn && !map.en) {
    map.en = cleanEn;
  }

  const effectiveZh = cleanZh || map['zh-CN'] || map.zh || '';
  const effectiveEn = cleanEn || map.en || '';
  const defaultNotes = effectiveEn || cleanNotes || effectiveZh || '';
  const landingNotes = effectiveZh || defaultNotes;

  const fields = {
    releaseNotes: defaultNotes,
  };
  if (effectiveZh) fields.releaseNotesZh = effectiveZh;
  if (effectiveEn) fields.releaseNotesEn = effectiveEn;
  if (Object.keys(map).length > 0) fields.releaseNotesByLocale = map;

  return { defaultNotes, landingNotes, fields };
}

export function patchManifestNotes(existingManifest, localizedNotes, { includeLegacyNotesField = true } = {}) {
  if (!existingManifest || typeof existingManifest !== 'object' || Array.isArray(existingManifest)) {
    return null;
  }
  if (existingManifest.disabled === true) {
    return null;
  }
  const next = { ...existingManifest };
  next.releaseNotes = localizedNotes.defaultNotes;
  if (includeLegacyNotesField || Object.prototype.hasOwnProperty.call(existingManifest, 'notes')) {
    next.notes = localizedNotes.defaultNotes;
  }
  if (localizedNotes.fields.releaseNotesZh) {
    next.releaseNotesZh = localizedNotes.fields.releaseNotesZh;
  } else {
    delete next.releaseNotesZh;
  }
  if (localizedNotes.fields.releaseNotesEn) {
    next.releaseNotesEn = localizedNotes.fields.releaseNotesEn;
  } else {
    delete next.releaseNotesEn;
  }
  if (localizedNotes.fields.releaseNotesByLocale) {
    next.releaseNotesByLocale = { ...localizedNotes.fields.releaseNotesByLocale };
  } else {
    delete next.releaseNotesByLocale;
  }
  return next;
}
