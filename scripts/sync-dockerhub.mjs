#!/usr/bin/env node
/**
 * GHCR -> Docker Hub immutable multi-arch OCI/Docker index sync & verification helper.
 *
 * Designed for zero external npm dependencies so it runs directly on GitHub Actions
 * runners and local workstations using Node.js >= 20 and `skopeo`.
 */
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const DEFAULT_GHCR_OWNER = 'hongfaqiu';
export const DEFAULT_REQUIRED_PLATFORMS = Object.freeze(['linux/amd64', 'linux/arm64']);
const SEMVER_TAG_RE = /^v(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;
const DOCKERHUB_NAMESPACE_RE = /^[a-z0-9][a-z0-9._-]{0,62}[a-z0-9]$/;
const DIGEST_RE = /^sha256:[a-f0-9]{64}$/;
const MULTI_ARCH_MEDIA_TYPES = new Set([
  'application/vnd.oci.image.index.v1+json',
  'application/vnd.docker.distribution.manifest.list.v2+json',
]);

export function parseSemverTag(rawTag) {
  const tag = String(rawTag ?? '').trim();
  const m = SEMVER_TAG_RE.exec(tag);
  if (!m) return null;
  const prerelease = m[4] || '';
  return {
    raw: tag,
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease,
    isPrerelease: Boolean(prerelease),
  };
}

function comparePrereleaseIdentifiers(a, b) {
  const aParts = a.split('.');
  const bParts = b.split('.');
  const len = Math.max(aParts.length, bParts.length);
  for (let i = 0; i < len; i++) {
    if (i >= aParts.length) return -1;
    if (i >= bParts.length) return 1;
    const ap = aParts[i];
    const bp = bParts[i];
    const aNum = /^\d+$/.test(ap);
    const bNum = /^\d+$/.test(bp);
    if (aNum && bNum) {
      const diff = Number(ap) - Number(bp);
      if (diff !== 0) return diff > 0 ? 1 : -1;
    } else if (aNum !== bNum) {
      return aNum ? -1 : 1;
    } else if (ap !== bp) {
      return ap > bp ? 1 : -1;
    }
  }
  return 0;
}

export function compareSemver(aTag, bTag) {
  const a = typeof aTag === 'string' ? parseSemverTag(aTag) : aTag;
  const b = typeof bTag === 'string' ? parseSemverTag(bTag) : bTag;
  if (!a || !b) {
    throw new Error(`Invalid semver tag comparison: ${aTag} vs ${bTag}`);
  }
  for (const field of ['major', 'minor', 'patch']) {
    if (a[field] !== b[field]) return a[field] > b[field] ? 1 : -1;
  }
  if (a.isPrerelease !== b.isPrerelease) {
    return a.isPrerelease ? -1 : 1;
  }
  if (a.isPrerelease && b.isPrerelease) {
    return comparePrereleaseIdentifiers(a.prerelease, b.prerelease);
  }
  return 0;
}

export function parseLsRemoteTags(output) {
  const tags = new Set();
  for (const line of String(output ?? '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/\s+/);
    if (parts.length < 2) continue;
    const ref = parts[1].replace(/\^\{\}$/, '');
    if (ref.startsWith('refs/tags/')) {
      tags.add(ref.slice('refs/tags/'.length));
    }
  }
  return [...tags];
}

export function findLatestStableTag(tags) {
  let latest = null;
  for (const raw of tags) {
    const parsed = parseSemverTag(raw);
    if (!parsed || parsed.isPrerelease) continue;
    if (!latest || compareSemver(parsed, latest) > 0) {
      latest = parsed;
    }
  }
  return latest ? latest.raw : null;
}

export function canUpdateLatestTag({
  refType = 'branch',
  refName = '',
  tag = '',
  allTags = [],
} = {}) {
  const effectiveTag = String(tag || (refType === 'tag' ? refName : '')).trim();
  if (effectiveTag === 'latest') {
    return { allowed: true, reason: 'explicit :latest sync' };
  }
  if (effectiveTag) {
    const parsed = parseSemverTag(effectiveTag);
    if (!parsed) {
      return { allowed: false, reason: `non-semver tag "${effectiveTag}" cannot update :latest` };
    }
    if (parsed.isPrerelease) {
      return { allowed: false, reason: `prerelease tag "${effectiveTag}" must not overwrite :latest` };
    }
    const newestStable = findLatestStableTag(allTags);
    if (newestStable && compareSemver(parsed, newestStable) < 0) {
      return {
        allowed: false,
        reason: `older release "${effectiveTag}" must not overwrite :latest (newest stable tag is "${newestStable}")`,
      };
    }
    return { allowed: true, reason: `release "${effectiveTag}" is current` };
  }
  if (refType === 'branch' && refName && refName !== 'main') {
    return { allowed: false, reason: `non-main branch "${refName}" must not overwrite :latest` };
  }
  return { allowed: true, reason: 'main branch build' };
}

export function resolveDockerHubNamespace({ namespaceVar = '', username = '' } = {}) {
  const explicit = String(namespaceVar ?? '').trim();
  const fallback = String(username ?? '').trim();
  const resolved = explicit || fallback;
  if (!resolved) {
    throw new Error('Missing Docker Hub namespace and username.');
  }
  if (!DOCKERHUB_NAMESPACE_RE.test(resolved)) {
    throw new Error(
      'Invalid Docker Hub namespace; configure repository variable DOCKERHUB_NAMESPACE as a lowercase Docker Hub namespace.',
    );
  }
  return resolved;
}

export function buildTargetTags({
  shaTag = '',
  versionTag = '',
  publishVersionTag = false,
  publishLatest = false,
  extraTags = [],
} = {}) {
  const ordered = [];
  const pushUnique = (t) => {
    const clean = String(t ?? '').trim();
    if (!clean || ordered.includes(clean)) return;
    if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(clean)) {
      throw new Error(`Invalid Docker image tag: "${clean}"`);
    }
    ordered.push(clean);
  };
  if (shaTag) pushUnique(shaTag);
  if (publishLatest) pushUnique('latest');
  if (publishVersionTag && versionTag) pushUnique(versionTag);
  for (const t of extraTags) pushUnique(t);
  return ordered;
}

export function computeManifestDigest(rawInput) {
  const buf = Buffer.isBuffer(rawInput) ? rawInput : Buffer.from(String(rawInput ?? ''), 'utf8');
  return `sha256:${crypto.createHash('sha256').update(buf).digest('hex')}`;
}

export function validateMultiArchIndexManifest(
  rawInput,
  {
    expectedIndexDigest = '',
    requiredPlatforms = DEFAULT_REQUIRED_PLATFORMS,
    expectedPlatformDigests = null,
    label = 'manifest',
  } = {},
) {
  const buf = Buffer.isBuffer(rawInput) ? rawInput : Buffer.from(String(rawInput ?? ''), 'utf8');
  const actualDigest = computeManifestDigest(buf);
  if (expectedIndexDigest) {
    const normalizedExpected = expectedIndexDigest.trim().toLowerCase();
    if (!DIGEST_RE.test(normalizedExpected)) {
      throw new Error(`${label}: invalid expected digest "${expectedIndexDigest}"`);
    }
    if (actualDigest !== normalizedExpected) {
      throw new Error(`${label}: index digest mismatch (expected ${normalizedExpected}, got ${actualDigest})`);
    }
  }

  let parsed;
  try {
    parsed = JSON.parse(buf.toString('utf8'));
  } catch (err) {
    throw new Error(`${label}: invalid JSON manifest (${err instanceof Error ? err.message : String(err)})`);
  }

  const mediaType = String(parsed?.mediaType ?? '').trim();
  const manifests = Array.isArray(parsed?.manifests) ? parsed.manifests : null;
  if (!manifests || manifests.length === 0 || (mediaType && !MULTI_ARCH_MEDIA_TYPES.has(mediaType))) {
    throw new Error(
      `${label}: expected multi-arch OCI index or Docker manifest list, got mediaType="${mediaType || '<none>'}"`,
    );
  }

  const platforms = {};
  for (const entry of manifests) {
    const osName = entry?.platform?.os;
    const arch = entry?.platform?.architecture;
    const variant = entry?.platform?.variant;
    const digest = String(entry?.digest ?? '').trim().toLowerCase();
    if (!osName || !arch || osName === 'unknown' || arch === 'unknown') {
      continue;
    }
    if (!DIGEST_RE.test(digest)) {
      throw new Error(`${label}: invalid platform manifest digest for ${osName}/${arch}`);
    }
    const key = variant ? `${osName}/${arch}/${variant}` : `${osName}/${arch}`;
    platforms[key] = digest;
    if (variant && !platforms[`${osName}/${arch}`]) {
      platforms[`${osName}/${arch}`] = digest;
    }
  }

  for (const reqPlatform of requiredPlatforms) {
    if (!platforms[reqPlatform]) {
      throw new Error(
        `${label}: missing required platform "${reqPlatform}" (found: ${Object.keys(platforms).join(', ') || 'none'})`,
      );
    }
    if (expectedPlatformDigests && expectedPlatformDigests[reqPlatform]) {
      if (platforms[reqPlatform] !== expectedPlatformDigests[reqPlatform]) {
        throw new Error(
          `${label}: platform ${reqPlatform} digest mismatch (expected ${expectedPlatformDigests[reqPlatform]}, got ${platforms[reqPlatform]})`,
        );
      }
    }
  }

  return {
    indexDigest: actualDigest,
    mediaType: mediaType || 'application/vnd.oci.image.index.v1+json',
    platforms,
  };
}

export function validateReleaseTagInput(rawTag) {
  const tag = String(rawTag ?? '').trim();
  if (tag === 'latest') return { tag, isLatestKeyword: true, parsed: null };
  const parsed = parseSemverTag(tag);
  if (!parsed) {
    throw new Error(`Invalid release tag "${tag}". Expected "vX.Y.Z" (or "latest").`);
  }
  return { tag, isLatestKeyword: false, parsed };
}

export function redactSecrets(text, secretValues = []) {
  let out = String(text ?? '');
  for (const secret of secretValues) {
    if (secret && secret.length >= 2) {
      out = out.split(secret).join('***');
    }
  }
  return out;
}

function defaultExec(cmd, args, { env = process.env, encoding = 'buffer' } = {}) {
  return execFileSync(cmd, args, {
    env,
    encoding,
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 10 * 1024 * 1024,
  });
}

function runWithRedaction(execFn, cmd, args, { env, encoding = 'utf8', secrets = [] } = {}) {
  try {
    return execFn(cmd, args, { env, encoding });
  } catch (err) {
    const stderr = redactSecrets(err?.stderr ? String(err.stderr) : '', secrets);
    const stdout = redactSecrets(err?.stdout ? String(err.stdout) : '', secrets);
    const msg = redactSecrets(err instanceof Error ? err.message : String(err), secrets);
    const detail = [msg, stderr.trim(), stdout.trim()].filter(Boolean).join('\n');
    throw new Error(detail);
  }
}

export function syncImageToDockerHub({
  sourceRepo,
  sourceTag = '',
  digest = '',
  destRepo,
  tags = [],
  dryRun = false,
  requiredPlatforms = DEFAULT_REQUIRED_PLATFORMS,
  skopeoBin = 'skopeo',
  execFn = defaultExec,
  env = process.env,
  secrets = [],
} = {}) {
  if (!sourceRepo || !destRepo) {
    throw new Error('sourceRepo and destRepo are required');
  }
  if (!digest && !sourceTag) {
    throw new Error('Either digest or sourceTag is required');
  }
  if (!dryRun && (!Array.isArray(tags) || tags.length === 0)) {
    throw new Error('At least one destination tag is required when dryRun=false');
  }

  const sourceInspectRef = digest ? `docker://${sourceRepo}@${digest}` : `docker://${sourceRepo}:${sourceTag}`;
  const rawSourceManifest = runWithRedaction(execFn, skopeoBin, ['inspect', '--raw', sourceInspectRef], {
    env,
    encoding: 'buffer',
    secrets,
  });
  const sourceVerified = validateMultiArchIndexManifest(rawSourceManifest, {
    expectedIndexDigest: digest || '',
    requiredPlatforms,
    label: `source ${sourceRepo}${digest ? `@${digest}` : `:${sourceTag}`}`,
  });

  const immutableDigest = sourceVerified.indexDigest;
  const immutableSourceRef = `docker://${sourceRepo}@${immutableDigest}`;

  if (dryRun) {
    return {
      dryRun: true,
      sourceRef: immutableSourceRef,
      destRepo,
      indexDigest: immutableDigest,
      platforms: sourceVerified.platforms,
      tags: [...tags],
      verifiedTags: [],
    };
  }

  const verifiedTags = [];
  for (const tag of tags) {
    const destRef = `docker://${destRepo}:${tag}`;
    runWithRedaction(
      execFn,
      skopeoBin,
      ['copy', '--all', '--preserve-digests', immutableSourceRef, destRef],
      { env, encoding: 'utf8', secrets },
    );

    const rawDestManifest = runWithRedaction(execFn, skopeoBin, ['inspect', '--raw', destRef], {
      env,
      encoding: 'buffer',
      secrets,
    });
    validateMultiArchIndexManifest(rawDestManifest, {
      expectedIndexDigest: immutableDigest,
      requiredPlatforms,
      expectedPlatformDigests: sourceVerified.platforms,
      label: `destination ${destRepo}:${tag}`,
    });
    verifiedTags.push(tag);
  }

  return {
    dryRun: false,
    sourceRef: immutableSourceRef,
    destRepo,
    indexDigest: immutableDigest,
    platforms: sourceVerified.platforms,
    tags: [...tags],
    verifiedTags,
  };
}

function parseCliArgs(argv) {
  const [command, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (!token.startsWith('--')) continue;
    const eqIdx = token.indexOf('=');
    if (eqIdx > 2) {
      flags[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
    } else {
      const key = token.slice(2);
      const next = rest[i + 1];
      if (next === undefined || next.startsWith('--')) {
        flags[key] = 'true';
      } else {
        flags[key] = next;
        i += 1;
      }
    }
  }
  return { command, flags };
}

function fetchOriginTags(execFn = defaultExec) {
  const raw = execFn('git', ['ls-remote', '--tags', 'origin', 'refs/tags/v*'], { encoding: 'utf8' });
  return parseLsRemoteTags(raw);
}

function appendStepSummary(summaryFile, markdown) {
  if (!summaryFile) return;
  fs.appendFileSync(summaryFile, `${markdown.trimEnd()}\n\n`, 'utf8');
}

function runCli(argv = process.argv.slice(2)) {
  const { command, flags } = parseCliArgs(argv);
  const secrets = [process.env.DOCKERHUB_USERNAME, process.env.DOCKERHUB_TOKEN, process.env.GITHUB_TOKEN].filter(Boolean);

  if (command === 'check-latest') {
    const refType = flags['ref-type'] || 'tag';
    const refName = flags['ref-name'] || '';
    const tag = flags.tag || '';
    const allTags = flags['tags-csv']
      ? flags['tags-csv'].split(',').map((s) => s.trim()).filter(Boolean)
      : fetchOriginTags();
    const res = canUpdateLatestTag({ refType, refName, tag, allTags });
    process.stdout.write(`${JSON.stringify(res)}\n`);
    return 0;
  }

  if (command === 'plan-manual') {
    const { tag, isLatestKeyword } = validateReleaseTagInput(flags['release-tag']);
    const updateLatestInput = flags['update-latest'] === 'true';
    const allTags = flags['tags-csv']
      ? flags['tags-csv'].split(',').map((s) => s.trim()).filter(Boolean)
      : fetchOriginTags();

    if (!isLatestKeyword && !allTags.includes(tag)) {
      throw new Error(`Release tag "${tag}" does not exist on origin.`);
    }

    let publishLatest = isLatestKeyword;
    if (!isLatestKeyword && updateLatestInput) {
      const check = canUpdateLatestTag({ refType: 'tag', refName: tag, tag, allTags });
      if (!check.allowed) {
        throw new Error(`Refusing update_latest=true: ${check.reason}`);
      }
      publishLatest = true;
    }

    const destTags = isLatestKeyword
      ? ['latest']
      : buildTargetTags({
          versionTag: tag,
          publishVersionTag: true,
          publishLatest,
        });

    process.stdout.write(
      `${JSON.stringify({ sourceTag: tag, destTags, publishLatest, isLatestKeyword })}\n`,
    );
    return 0;
  }

  if (command === 'copy') {
    const dryRun = flags['dry-run'] === 'true';
    const imageName = flags['image-name'];
    if (!imageName || !/^[a-z0-9][a-z0-9._-]*$/.test(imageName)) {
      throw new Error('Invalid or missing --image-name');
    }
    const ghcrOwner = flags['ghcr-owner'] || DEFAULT_GHCR_OWNER;
    const sourceRepo = flags['source-repo'] || `ghcr.io/${ghcrOwner}/${imageName}`;
    const digest = flags.digest || '';
    const sourceTag = flags['source-tag'] || '';
    const tags = String(flags.tags || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    let destRepo = flags['dest-repo'] || '';
    let namespaceLabel = '<configured-namespace>';
    if (!destRepo) {
      if (dryRun && !process.env.DOCKERHUB_NAMESPACE && !process.env.DOCKERHUB_USERNAME) {
        destRepo = `docker.io/${ghcrOwner}/${imageName}`;
        namespaceLabel = ghcrOwner;
      } else {
        const ns = resolveDockerHubNamespace({
          namespaceVar: process.env.DOCKERHUB_NAMESPACE,
          username: process.env.DOCKERHUB_USERNAME,
        });
        destRepo = `docker.io/${ns}/${imageName}`;
        namespaceLabel = process.env.DOCKERHUB_NAMESPACE ? ns : '<DOCKERHUB_USERNAME>';
      }
    }

    const result = syncImageToDockerHub({
      sourceRepo,
      sourceTag,
      digest,
      destRepo,
      tags,
      dryRun,
      skopeoBin: process.env.SKOPEO_BIN || 'skopeo',
      secrets,
    });

    const summaryLines = [
      `### ${dryRun ? 'Docker Hub Dry-Run Verification' : 'Docker Hub Multi-Arch Sync'}: \`${imageName}\``,
      `- **Source**: \`${sourceRepo}@${result.indexDigest}\``,
      `- **Destination**: \`docker.io/${namespaceLabel}/${imageName}\``,
      `- **Tags**: ${tags.length ? tags.map((t) => `\`${t}\``).join(', ') : '(dry-run inspect only)'}`,
      `- **Verified Platforms**:`,
      ...Object.entries(result.platforms).map(([plat, platDigest]) => `  - \`${plat}\`: \`${platDigest}\``),
    ];
    appendStepSummary(process.env.GITHUB_STEP_SUMMARY, summaryLines.join('\n'));
    process.stdout.write(
      `${redactSecrets(
        JSON.stringify({
          ok: true,
          imageName,
          dryRun: result.dryRun,
          indexDigest: result.indexDigest,
          platforms: result.platforms,
          verifiedTags: result.verifiedTags,
        }),
        secrets,
      )}\n`,
    );
    return 0;
  }

  throw new Error(`Unknown command "${command || ''}". Expected: check-latest | plan-manual | copy`);
}

const isEntrypoint = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isEntrypoint) {
  try {
    process.exitCode = runCli();
  } catch (err) {
    const secrets = [process.env.DOCKERHUB_USERNAME, process.env.DOCKERHUB_TOKEN, process.env.GITHUB_TOKEN].filter(Boolean);
    const msg = redactSecrets(err instanceof Error ? err.message : String(err), secrets);
    process.stderr.write(`::error::${msg}\n`);
    process.exitCode = 1;
  }
}
