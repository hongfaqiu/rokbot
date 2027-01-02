import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildTargetTags,
  canUpdateLatestTag,
  compareSemver,
  findLatestStableTag,
  parseLsRemoteTags,
  parseSemverTag,
  redactSecrets,
  resolveDockerHubNamespace,
  syncImageToDockerHub,
  validateMultiArchIndexManifest,
  validateReleaseTagInput,
} from './sync-dockerhub.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKFLOW_PATH = path.join(REPO_ROOT, '.github/workflows/publish-docker.yml');
const MANUAL_SYNC_WORKFLOW_PATH = path.join(REPO_ROOT, '.github/workflows/sync-dockerhub.yml');
const DOCKERFILE_PATH = path.join(REPO_ROOT, 'packages/host/Dockerfile');
const DOCKERIGNORE_PATH = path.join(REPO_ROOT, '.dockerignore');
const COMPOSE_PATH = path.join(REPO_ROOT, 'box/docker-compose.yml');
const DOCKERHUB_COMPOSE_PATH = path.join(REPO_ROOT, 'box/docker-compose.dockerhub.yml');

function parseDockerignore(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((raw) => {
      const negated = raw.startsWith('!');
      const pattern = negated ? raw.slice(1) : raw;
      const escaped = pattern
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*\*/g, '__DOUBLE_STAR__')
        .replace(/\*/g, '[^/]*')
        .replace(/__DOUBLE_STAR__/g, '.*');
      return {
        negated,
        regex: new RegExp(`^${escaped}(?:/.*)?$`),
      };
    });
}

function isIgnoredByDockerignore(relPath, rules) {
  let ignored = false;
  for (const rule of rules) {
    if (rule.regex.test(relPath)) {
      ignored = !rule.negated;
    }
  }
  return ignored;
}

test('publish-docker.yml triggers on main host/web/box paths, v* tags, and workflow_dispatch', () => {
  const yml = fs.readFileSync(WORKFLOW_PATH, 'utf8');
  const requiredPaths = [
    'box/daemon/**',
    'box/docker/**',
    'tailcat/**',
    'packages/host/**',
    'packages/protocol/**',
    'packages/web-ui/**',
    'packages/design-tokens/**',
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'tsconfig.base.json',
    '.dockerignore',
    'scripts/sync-dockerhub.mjs',
    '.github/workflows/publish-docker.yml',
  ];
  for (const p of requiredPaths) {
    assert.ok(yml.includes(`'${p}'`), `Expected on.push.paths to include ${p}`);
  }
  assert.match(yml, /tags:\s*\r?\n\s*-\s*'v\*'/);
  assert.match(yml, /workflow_dispatch:/);
  assert.match(yml, /publish_version_tag:/);
});

test('publish-docker.yml path filters separate Box-only and Host-only changes cleanly', () => {
  const yml = fs.readFileSync(WORKFLOW_PATH, 'utf8');
  const boxReMatch = yml.match(/grep -Eq '([^']+)' <<< "\$CHANGED"; then\r?\n\s*BUILD_BOX="true"/);
  const hostReMatch = yml.match(/grep -Eq '([^']+)' <<< "\$CHANGED"; then\r?\n\s*BUILD_HOST="true"/);
  assert.ok(boxReMatch, 'Expected Box path-filter regex in changes job');
  assert.ok(hostReMatch, 'Expected Host path-filter regex in changes job');

  const boxRe = new RegExp(boxReMatch[1]);
  const hostRe = new RegExp(hostReMatch[1]);

  assert.equal(boxRe.test('box/daemon/cmd/boxd/main.go'), true);
  assert.equal(hostRe.test('box/daemon/cmd/boxd/main.go'), false);

  assert.equal(hostRe.test('packages/host/src/index.ts'), true);
  assert.equal(boxRe.test('packages/host/src/index.ts'), false);

  assert.equal(hostRe.test('packages/web-ui/src/App.tsx'), true);
  assert.equal(boxRe.test('packages/web-ui/src/App.tsx'), false);

  assert.equal(hostRe.test('packages/protocol/src/schemas/index.ts'), true);
  assert.equal(hostRe.test('packages/design-tokens/tokens.json'), true);
  assert.equal(hostRe.test('tailcat/cmd/rokbot-tailcat/main.go'), true);
  assert.equal(hostRe.test('pnpm-lock.yaml'), true);

  assert.equal(boxRe.test('.github/workflows/publish-docker.yml'), true);
  assert.equal(hostRe.test('.github/workflows/publish-docker.yml'), true);
  assert.equal(boxRe.test('scripts/sync-dockerhub.mjs'), true);
  assert.equal(hostRe.test('scripts/sync-dockerhub.mjs'), true);

  // Version tags must only be emitted when PUBLISH_VERSION_TAG is true, never unconditionally.
  assert.doesNotMatch(yml, /-t "ghcr\.io\/hongfaqiu\/rokbot-(?:host|box):v\$\{HOST_VER\}"/);
  assert.match(yml, /if \[ "\$\{PUBLISH_VERSION_TAG\}" = "true" \] && \[ -n "\$\{VERSION_TAG\}" \]; then/);
});

test('publish-docker.yml mirrors GHCR multi-arch indexes to Docker Hub safely without affecting GHCR', () => {
  const yml = fs.readFileSync(WORKFLOW_PATH, 'utf8');

  // Never trigger or run on pull_request / pull_request_target
  assert.doesNotMatch(yml, /^\s*pull_request(?:_target)?:/m);
  assert.match(yml, /github\.event_name != 'pull_request' && github\.event_name != 'pull_request_target'/);

  // Downstream sync jobs depend on merge-* succeeding, without continue-on-error (failures stay visible)
  assert.match(yml, /sync-dockerhub-box:\r?\n\s+name:.*\r?\n\s+needs:\s*\[changes,\s*merge-box\]/);
  assert.match(yml, /sync-dockerhub-host:\r?\n\s+name:.*\r?\n\s+needs:\s*\[changes,\s*merge-host\]/);
  assert.match(yml, /needs\.merge-box\.result == 'success'/);
  assert.match(yml, /needs\.merge-host\.result == 'success'/);
  assert.doesNotMatch(yml, /continue-on-error:\s*true/);

  // Uses configured secrets + optional namespace var, skips cleanly when missing, and never prints credentials
  assert.match(yml, /DOCKERHUB_USERNAME:\s*\$\{\{\s*secrets\.DOCKERHUB_USERNAME\s*\}\}/);
  assert.match(yml, /DOCKERHUB_TOKEN:\s*\$\{\{\s*secrets\.DOCKERHUB_TOKEN\s*\}\}/);
  assert.match(yml, /DOCKERHUB_NAMESPACE:\s*\$\{\{\s*vars\.DOCKERHUB_NAMESPACE\s*\}\}/);
  assert.match(yml, /skipping Docker Hub publish/);
  assert.match(yml, /skopeo login --username "\$DOCKERHUB_USERNAME" --password-stdin docker\.io/);
  assert.doesNotMatch(yml, /echo\s+.*\$\{?DOCKERHUB_(?:TOKEN|USERNAME)\}?/);
  assert.doesNotMatch(yml, /GITHUB_OUTPUT.*\$\{?DOCKERHUB_(?:TOKEN|USERNAME)\}?/);

  // Passes immutable index digest and exact tags from merge jobs
  assert.match(yml, /--digest "\$INDEX_DIGEST"/);
  assert.match(yml, /--tags "\$PUBLISHED_TAGS"/);
  assert.match(yml, /check-latest/);
});

test('sync-dockerhub.yml provides safe workflow_dispatch-only manual backfill with :latest protection', () => {
  const yml = fs.readFileSync(MANUAL_SYNC_WORKFLOW_PATH, 'utf8');

  assert.doesNotMatch(yml, /^\s*(?:push|pull_request|pull_request_target):/m);
  assert.match(yml, /workflow_dispatch:/);
  assert.match(yml, /github\.event_name == 'workflow_dispatch'/);
  assert.match(yml, /update_latest:[\s\S]*default:\s*false/);
  assert.match(yml, /dry_run:[\s\S]*default:\s*false/);
  assert.match(yml, /node scripts\/sync-dockerhub\.mjs plan-manual/);
  assert.match(yml, /DOCKERHUB_USERNAME:\s*\$\{\{\s*secrets\.DOCKERHUB_USERNAME\s*\}\}/);
  assert.match(yml, /DOCKERHUB_TOKEN:\s*\$\{\{\s*secrets\.DOCKERHUB_TOKEN\s*\}\}/);
  assert.match(yml, /DOCKERHUB_NAMESPACE:\s*\$\{\{\s*vars\.DOCKERHUB_NAMESPACE\s*\}\}/);
  assert.match(yml, /skipping Docker Hub sync/);
  assert.match(yml, /--source-tag "\$SOURCE_TAG"/);
});

test('box/docker-compose.dockerhub.yml switches host/box/upstream images to Docker Hub while keeping default GHCR', () => {
  const baseCompose = fs.readFileSync(COMPOSE_PATH, 'utf8');
  const hubCompose = fs.readFileSync(DOCKERHUB_COMPOSE_PATH, 'utf8');

  assert.match(baseCompose, /image:\s*\$\{ROKBOT_BOX_IMAGE:-ghcr\.io\/hongfaqiu\/rokbot-box:latest\}/);
  assert.match(baseCompose, /image:\s*\$\{ROKBOT_HOST_IMAGE:-ghcr\.io\/hongfaqiu\/rokbot-host:latest\}/);
  assert.match(baseCompose, /ROKBOT_BOX_UPSTREAM_IMAGE:\s*\$\{ROKBOT_BOX_UPSTREAM_IMAGE:-ghcr\.io\/hongfaqiu\/rokbot-box:latest\}/);

  assert.match(hubCompose, /image:\s*\$\{ROKBOT_BOX_IMAGE:-hongfaqiu\/rokbot-box:latest\}/);
  assert.match(hubCompose, /image:\s*\$\{ROKBOT_HOST_IMAGE:-hongfaqiu\/rokbot-host:latest\}/);
  assert.match(hubCompose, /ROKBOT_BOX_UPSTREAM_IMAGE:\s*\$\{ROKBOT_BOX_UPSTREAM_IMAGE:-hongfaqiu\/rokbot-box:latest\}/);
});

test('sync-dockerhub helper enforces semver :latest safety, namespace validation, and secret redaction', () => {
  assert.equal(parseSemverTag('v0.3.16')?.major, 0);
  assert.equal(parseSemverTag('v0.3.16-rc.1')?.isPrerelease, true);
  assert.equal(compareSemver('v0.3.16', 'v0.3.15'), 1);
  assert.equal(compareSemver('v0.3.16', 'v0.3.16-rc.1'), 1);

  const tags = parseLsRemoteTags(
    'abc refs/tags/v0.3.15\ndef refs/tags/v0.3.16\nghi refs/tags/v0.3.16^{}\njkl refs/tags/v0.4.0-rc.1\nmno refs/tags/cli-v0.2.5\n',
  );
  assert.equal(findLatestStableTag(tags), 'v0.3.16');

  assert.equal(canUpdateLatestTag({ refType: 'tag', tag: 'v0.3.16', allTags: tags }).allowed, true);
  assert.equal(canUpdateLatestTag({ refType: 'tag', tag: 'v0.3.15', allTags: tags }).allowed, false);
  assert.equal(canUpdateLatestTag({ refType: 'tag', tag: 'v0.4.0-rc.1', allTags: tags }).allowed, false);
  assert.equal(canUpdateLatestTag({ refType: 'branch', refName: 'feat/test', allTags: tags }).allowed, false);
  assert.equal(canUpdateLatestTag({ refType: 'branch', refName: 'main', allTags: tags }).allowed, true);

  assert.equal(resolveDockerHubNamespace({ namespaceVar: 'rokbot', username: 'hongfaqiu' }), 'rokbot');
  assert.equal(resolveDockerHubNamespace({ namespaceVar: '', username: 'hongfaqiu' }), 'hongfaqiu');
  assert.throws(
    () => resolveDockerHubNamespace({ namespaceVar: '', username: 'user@example.com' }),
    (err) => !String(err.message).includes('user@example.com'),
  );

  assert.deepEqual(
    buildTargetTags({ shaTag: 'sha-1234567', versionTag: 'v0.3.16', publishVersionTag: true, publishLatest: false }),
    ['sha-1234567', 'v0.3.16'],
  );
  assert.equal(validateReleaseTagInput('v0.3.16').tag, 'v0.3.16');
  assert.equal(validateReleaseTagInput('latest').isLatestKeyword, true);
  assert.throws(() => validateReleaseTagInput('v0.3.16;rm -rf /'));

  assert.equal(redactSecrets('login failed for tok12345 by user99', ['tok12345', 'user99']), 'login failed for *** by ***');
});

test('sync-dockerhub helper verifies multi-arch platforms, immutable digests, and fails loudly on mismatch', () => {
  const amdDigest = `sha256:${'a'.repeat(64)}`;
  const armDigest = `sha256:${'b'.repeat(64)}`;
  const attDigest = `sha256:${'c'.repeat(64)}`;
  const indexBytes = Buffer.from(
    JSON.stringify({
      schemaVersion: 2,
      mediaType: 'application/vnd.oci.image.index.v1+json',
      manifests: [
        { mediaType: 'application/vnd.oci.image.manifest.v1+json', digest: amdDigest, size: 100, platform: { os: 'linux', architecture: 'amd64' } },
        { mediaType: 'application/vnd.oci.image.manifest.v1+json', digest: armDigest, size: 100, platform: { os: 'linux', architecture: 'arm64' } },
        { mediaType: 'application/vnd.oci.image.manifest.v1+json', digest: attDigest, size: 50, platform: { os: 'unknown', architecture: 'unknown' } },
      ],
    }),
    'utf8',
  );
  const indexDigest = `sha256:${crypto.createHash('sha256').update(indexBytes).digest('hex')}`;

  const verified = validateMultiArchIndexManifest(indexBytes, { expectedIndexDigest: indexDigest });
  assert.equal(verified.indexDigest, indexDigest);
  assert.equal(verified.platforms['linux/amd64'], amdDigest);
  assert.equal(verified.platforms['linux/arm64'], armDigest);

  // Reject single-arch manifest
  const singleArch = Buffer.from(JSON.stringify({ schemaVersion: 2, mediaType: 'application/vnd.oci.image.manifest.v1+json' }));
  assert.throws(() => validateMultiArchIndexManifest(singleArch), /expected multi-arch/);

  // Reject missing arm64
  const amdOnly = Buffer.from(
    JSON.stringify({
      schemaVersion: 2,
      mediaType: 'application/vnd.oci.image.index.v1+json',
      manifests: [{ digest: amdDigest, platform: { os: 'linux', architecture: 'amd64' } }],
    }),
  );
  assert.throws(() => validateMultiArchIndexManifest(amdOnly), /missing required platform "linux\/arm64"/);

  // End-to-end mocked skopeo copy + verify
  const calls = [];
  const res = syncImageToDockerHub({
    sourceRepo: 'ghcr.io/hongfaqiu/rokbot-host',
    sourceTag: 'v0.3.16',
    destRepo: 'docker.io/hongfaqiu/rokbot-host',
    tags: ['v0.3.16', 'latest'],
    execFn: (cmd, args) => {
      calls.push([cmd, ...args]);
      if (args[0] === 'inspect') return indexBytes;
      return '';
    },
  });
  assert.equal(res.indexDigest, indexDigest);
  assert.deepEqual(res.verifiedTags, ['v0.3.16', 'latest']);
  assert.equal(
    calls.some((c) => c[1] === 'copy' && c[2] === '--all' && c[3] === '--preserve-digests' && c[4] === `docker://ghcr.io/hongfaqiu/rokbot-host@${indexDigest}`),
    true,
  );

  // Mismatched destination digest fails visibly
  const wrongDest = Buffer.from(
    JSON.stringify({
      schemaVersion: 2,
      mediaType: 'application/vnd.oci.image.index.v1+json',
      manifests: [
        { digest: amdDigest, platform: { os: 'linux', architecture: 'amd64' } },
        { digest: `sha256:${'d'.repeat(64)}`, platform: { os: 'linux', architecture: 'arm64' } },
      ],
    }),
  );
  assert.throws(
    () =>
      syncImageToDockerHub({
        sourceRepo: 'ghcr.io/hongfaqiu/rokbot-host',
        digest: indexDigest,
        destRepo: 'docker.io/hongfaqiu/rokbot-host',
        tags: ['v0.3.16'],
        execFn: (_cmd, args) => {
          if (args[0] === 'inspect' && String(args[2]).includes('docker.io/')) return wrongDest;
          if (args[0] === 'inspect') return indexBytes;
          return '';
        },
      }),
    /index digest mismatch/,
  );
});

test('packages/host/Dockerfile uses Node 24, self-builds missing dist, and aligns with .dockerignore and docker-compose.yml', () => {
  const dockerfile = fs.readFileSync(DOCKERFILE_PATH, 'utf8');
  const dockerignore = fs.readFileSync(DOCKERIGNORE_PATH, 'utf8');
  const compose = fs.readFileSync(COMPOSE_PATH, 'utf8');

  assert.doesNotMatch(dockerfile, /node:22/);
  assert.match(dockerfile, /FROM node:24-bookworm-slim AS build/);
  assert.match(dockerfile, /FROM node:24-bookworm-slim AS runtime/);
  assert.match(dockerfile, /pnpm install --frozen-lockfile --filter @rokbot\/host\.\.\. --filter @rokbot\/web-ui\.\.\./);
  assert.match(dockerfile, /pnpm --filter @rokbot\/protocol build/);
  assert.match(dockerfile, /pnpm --filter @rokbot\/design-tokens build/);
  assert.match(dockerfile, /pnpm --filter @rokbot\/host build/);
  assert.match(dockerfile, /pnpm --filter @rokbot\/web-ui build/);

  assert.match(compose, /context:\s*\.\.\r?\n\s*dockerfile:\s*packages\/host\/Dockerfile/);

  const rules = parseDockerignore(dockerignore);
  const requiredInContext = [
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'tsconfig.base.json',
    'desktop/package.json',
    'packages/cli/package.json',
    'packages/design-tokens/package.json',
    'packages/design-tokens/scripts/build-tokens.mjs',
    'packages/protocol/package.json',
    'packages/host/package.json',
    'packages/host/start-container.mjs',
    'packages/host/dist/cli.standalone.mjs',
    'packages/web-ui/package.json',
    'packages/web-ui/dist/index.html',
    'tailcat/go.mod',
  ];
  for (const rel of requiredInContext) {
    assert.equal(
      isIgnoredByDockerignore(rel, rules),
      false,
      `.dockerignore must NOT exclude ${rel}`,
    );
  }

  const shouldBeIgnored = [
    'node_modules/foo',
    'packages/host/node_modules/ws/index.js',
    'desktop/src/main.ts',
    'desktop/release/app.dmg',
    'android/app/build.gradle.kts',
    'ios/App/Info.plist',
    'box/docker/Dockerfile',
  ];
  for (const rel of shouldBeIgnored) {
    assert.equal(
      isIgnoredByDockerignore(rel, rules),
      true,
      `.dockerignore should exclude ${rel}`,
    );
  }
});

/**
 * Minimal zero-dependency YAML parser for GitHub Actions workflow files.
 * Keeps mapping keys as strings (YAML 1.2) so `on:` stays `'on'`.
 */
function stripYamlComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote === "'") {
      if (ch === "'" && line[i + 1] === "'") {
        i += 1;
      } else if (ch === "'") {
        quote = null;
      }
    } else if (quote === '"') {
      if (ch === '\\') {
        i += 1;
      } else if (ch === '"') {
        quote = null;
      }
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i);
    }
  }
  return line;
}

function splitKeyValue(content) {
  let quote = null;
  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (quote === "'") {
      if (ch === "'" && content[i + 1] === "'") {
        i += 1;
      } else if (ch === "'") {
        quote = null;
      }
    } else if (quote === '"') {
      if (ch === '\\') {
        i += 1;
      } else if (ch === '"') {
        quote = null;
      }
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === ':' && (i + 1 === content.length || /\s/.test(content[i + 1]))) {
      return [content.slice(0, i).trim(), content.slice(i + 1).trim()];
    }
  }
  return null;
}

function unquoteYamlKey(raw) {
  if ((raw.startsWith("'") && raw.endsWith("'")) || (raw.startsWith('"') && raw.endsWith('"'))) {
    return parseYamlScalar(raw);
  }
  return raw;
}

function parseFlowSequence(raw) {
  const inner = raw.slice(1, -1).trim();
  if (!inner) return [];
  const items = [];
  let current = '';
  let quote = null;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote) {
      current += ch;
      if (ch === '\\' && quote === '"') {
        current += inner[++i] || '';
      } else if (ch === quote) {
        quote = null;
      }
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
    } else if (ch === ',') {
      items.push(parseYamlScalar(current.trim()));
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) items.push(parseYamlScalar(current.trim()));
  return items;
}

function parseYamlScalar(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null' || trimmed === '~') return null;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) return parseFlowSequence(trimmed);
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return JSON.parse(trimmed);
  }
  return trimmed;
}

function parseWorkflowYaml(text) {
  const lines = text.split(/\r?\n/);

  function findNextContent(startIdx) {
    for (let i = startIdx; i < lines.length; i++) {
      const noComment = stripYamlComment(lines[i]);
      if (noComment.trim()) {
        const indent = noComment.match(/^ */)[0].length;
        return { idx: i, indent, trimmed: noComment.trim() };
      }
    }
    return null;
  }

  function readBlockScalar(startIdx, parentIndent, indicator) {
    const folded = indicator.startsWith('>');
    const chompStrip = indicator.endsWith('-');
    const rawLines = [];
    let blockIndent = null;
    let i = startIdx;

    for (; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) {
        rawLines.push('');
        continue;
      }
      const indent = line.match(/^ */)[0].length;
      if (indent <= parentIndent) break;
      if (blockIndent === null) blockIndent = indent;
      rawLines.push(line.slice(Math.min(blockIndent, indent)));
    }

    while (rawLines.length && rawLines[rawLines.length - 1] === '') {
      rawLines.pop();
    }

    const joined = folded ? rawLines.join(' ').replace(/\s+/g, ' ').trim() : rawLines.join('\n');
    return { value: chompStrip || folded ? joined : `${joined}\n`, nextIdx: i };
  }

  function parseBlock(startIdx, expectedIndent) {
    const first = findNextContent(startIdx);
    if (!first || first.indent < expectedIndent) {
      return { value: null, nextIdx: startIdx };
    }
    const isSeq = first.trimmed === '-' || first.trimmed.startsWith('- ');
    return isSeq ? parseSequence(first.idx, first.indent) : parseMapping(first.idx, first.indent);
  }

  function parseMapping(startIdx, mapIndent) {
    const obj = {};
    let i = startIdx;
    while (i < lines.length) {
      const next = findNextContent(i);
      if (!next || next.indent < mapIndent) break;
      if (next.indent > mapIndent) {
        throw new Error(`Unexpected YAML indentation at line ${next.idx + 1}: ${lines[next.idx]}`);
      }
      if (next.trimmed === '-' || next.trimmed.startsWith('- ')) break;

      const kv = splitKeyValue(next.trimmed);
      if (!kv) {
        throw new Error(`Expected YAML key: value at line ${next.idx + 1}: ${lines[next.idx]}`);
      }
      const key = String(unquoteYamlKey(kv[0]));
      const valStr = kv[1];
      i = next.idx + 1;

      if (valStr === '|' || valStr === '|-' || valStr === '>' || valStr === '>-') {
        const block = readBlockScalar(i, next.indent, valStr);
        obj[key] = block.value;
        i = block.nextIdx;
      } else if (valStr === '') {
        const child = findNextContent(i);
        if (!child || child.indent < next.indent || (child.indent === next.indent && !child.trimmed.startsWith('-'))) {
          obj[key] = null;
        } else {
          const parsedChild = parseBlock(child.idx, child.indent);
          obj[key] = parsedChild.value;
          i = parsedChild.nextIdx;
        }
      } else {
        obj[key] = parseYamlScalar(valStr);
      }
    }
    return { value: obj, nextIdx: i };
  }

  function parseSequence(startIdx, seqIndent) {
    const arr = [];
    let i = startIdx;
    while (i < lines.length) {
      const next = findNextContent(i);
      if (!next || next.indent < seqIndent) break;
      if (next.indent > seqIndent) {
        throw new Error(`Unexpected YAML sequence indentation at line ${next.idx + 1}`);
      }
      if (!(next.trimmed === '-' || next.trimmed.startsWith('- '))) break;

      const afterDash = next.trimmed.slice(1).trim();
      i = next.idx + 1;

      if (!afterDash) {
        const child = findNextContent(i);
        if (!child || child.indent <= next.indent) {
          arr.push(null);
        } else {
          const parsedChild = parseBlock(child.idx, child.indent);
          arr.push(parsedChild.value);
          i = parsedChild.nextIdx;
        }
        continue;
      }

      const inlineKv = splitKeyValue(afterDash);
      if (inlineKv) {
        const item = {};
        const key = String(unquoteYamlKey(inlineKv[0]));
        const valStr = inlineKv[1];
        const entryIndent = next.indent + 2;

        if (valStr === '|' || valStr === '|-' || valStr === '>' || valStr === '>-') {
          const block = readBlockScalar(i, next.indent, valStr);
          item[key] = block.value;
          i = block.nextIdx;
        } else if (valStr === '') {
          const child = findNextContent(i);
          if (!child || child.indent <= entryIndent) {
            item[key] = null;
          } else {
            const parsedChild = parseBlock(child.idx, child.indent);
            item[key] = parsedChild.value;
            i = parsedChild.nextIdx;
          }
        } else {
          item[key] = parseYamlScalar(valStr);
        }

        const sibling = findNextContent(i);
        if (sibling && sibling.indent === entryIndent && !(sibling.trimmed === '-' || sibling.trimmed.startsWith('- '))) {
          const rest = parseMapping(sibling.idx, entryIndent);
          Object.assign(item, rest.value);
          i = rest.nextIdx;
        }
        arr.push(item);
      } else {
        arr.push(parseYamlScalar(afterDash));
      }
    }
    return { value: arr, nextIdx: i };
  }

  return parseBlock(0, 0).value;
}

const JOB_IF_ALLOWED_ROOTS = new Set([
  'github',
  'needs',
  'vars',
  'inputs',
  'always',
  'success',
  'failure',
  'cancelled',
  'contains',
  'startsWith',
  'endsWith',
  'format',
  'join',
  'toJSON',
  'fromJSON',
  'hashFiles',
  'true',
  'false',
  'null',
]);

function extractRootIdentifiersFromExpr(expr) {
  // Strip single-quoted string literals and ${{ }} wrappers before scanning identifiers
  const unwrapped = String(expr ?? '').replace(/^\$\{\{\s*|\s*\}\}$/g, '');
  const withoutStrings = unwrapped.replace(/'(?:''|[^'])*'/g, ' ');
  const roots = new Set();
  const re = /(^|[^A-Za-z0-9_.-])([A-Za-z_][A-Za-z0-9_]*)/g;
  let m;
  while ((m = re.exec(withoutStrings)) !== null) {
    roots.add(m[2]);
  }
  return [...roots];
}

function validateJobIfContexts(jobId, ifExpr) {
  if (ifExpr === undefined || ifExpr === null) return;
  const roots = extractRootIdentifiersFromExpr(ifExpr);
  for (const root of roots) {
    if (!JOB_IF_ALLOWED_ROOTS.has(root)) {
      throw new Error(
        `Job "${jobId}" has unsupported context/identifier "${root}" in jobs.${jobId}.if: ${ifExpr}`,
      );
    }
  }
}

function validateWorkflowStructureAndNeeds(workflow) {
  const jobs = workflow?.jobs || {};
  const jobIds = Object.keys(jobs);
  assert.ok(jobIds.length > 0, 'Workflow must define at least one job');

  for (const [jobId, job] of Object.entries(jobs)) {
    validateJobIfContexts(jobId, job.if);

    const needsList = Array.isArray(job.needs)
      ? job.needs
      : job.needs
        ? [job.needs]
        : [];
    for (const dep of needsList) {
      assert.ok(jobs[dep], `Job "${jobId}" needs unknown job "${dep}"`);
    }

    const serialized = JSON.stringify(job);
    const outputRefs = serialized.matchAll(/needs\.([A-Za-z0-9_-]+)\.outputs\.([A-Za-z0-9_-]+)/g);
    for (const match of outputRefs) {
      const [, depJob, outKey] = match;
      assert.ok(
        needsList.includes(depJob),
        `Job "${jobId}" references needs.${depJob}.outputs.${outKey} without listing "${depJob}" in needs`,
      );
      assert.ok(
        jobs[depJob]?.outputs && Object.hasOwn(jobs[depJob].outputs, outKey),
        `Job "${jobId}" references undeclared output "${outKey}" on job "${depJob}"`,
      );
    }
  }
}

function evaluateGhaIfExpression(expr, context) {
  const raw = String(expr ?? 'true').replace(/^\$\{\{\s*|\s*\}\}$/g, '').trim();
  const tokens = [];
  let i = 0;
  while (i < raw.length) {
    if (/\s/.test(raw[i])) {
      i += 1;
      continue;
    }
    const two = raw.slice(i, i + 2);
    if (two === '&&' || two === '||' || two === '==' || two === '!=') {
      tokens.push({ type: two, value: two });
      i += 2;
      continue;
    }
    if (raw[i] === '(' || raw[i] === ')' || raw[i] === '!') {
      tokens.push({ type: raw[i], value: raw[i] });
      i += 1;
      continue;
    }
    if (raw[i] === "'") {
      let str = '';
      i += 1;
      while (i < raw.length) {
        if (raw[i] === "'" && raw[i + 1] === "'") {
          str += "'";
          i += 2;
        } else if (raw[i] === "'") {
          i += 1;
          break;
        } else {
          str += raw[i++];
        }
      }
      tokens.push({ type: 'STRING', value: str });
      continue;
    }
    const identMatch = raw.slice(i).match(/^[A-Za-z_][A-Za-z0-9_.-]*/);
    if (identMatch) {
      tokens.push({ type: 'IDENT', value: identMatch[0] });
      i += identMatch[0].length;
      continue;
    }
    throw new Error(`Unsupported token in expression at "${raw.slice(i)}"`);
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function resolveIdent(ident) {
    if (ident === 'true') return true;
    if (ident === 'false') return false;
    if (ident === 'null') return null;
    const parts = ident.split('.');
    let cur = context;
    for (const part of parts) {
      cur = cur && typeof cur === 'object' ? cur[part] : undefined;
    }
    return cur ?? '';
  }

  function parsePrimary() {
    const tok = peek();
    if (!tok) throw new Error(`Unexpected end of expression: ${raw}`);
    if (tok.type === '(') {
      consume();
      const val = parseOr();
      const close = consume();
      assert.equal(close?.type, ')', `Expected ")" in expression: ${raw}`);
      return val;
    }
    if (tok.type === 'STRING') {
      consume();
      return tok.value;
    }
    if (tok.type === 'IDENT') {
      consume();
      return resolveIdent(tok.value);
    }
    throw new Error(`Unexpected token "${tok.value}" in expression: ${raw}`);
  }

  function parseUnary() {
    if (peek()?.type === '!') {
      consume();
      return !parseUnary();
    }
    return parsePrimary();
  }

  function parseEquality() {
    let left = parseUnary();
    while (peek()?.type === '==' || peek()?.type === '!=') {
      const op = consume().type;
      const right = parseUnary();
      left = op === '==' ? left === right : left !== right;
    }
    return left;
  }

  function parseAnd() {
    let left = parseEquality();
    while (peek()?.type === '&&') {
      consume();
      const right = parseEquality();
      left = Boolean(left) && Boolean(right);
    }
    return left;
  }

  function parseOr() {
    let left = parseAnd();
    while (peek()?.type === '||') {
      consume();
      const right = parseAnd();
      left = Boolean(left) || Boolean(right);
    }
    return left;
  }

  const result = parseOr();
  assert.equal(pos, tokens.length, `Unparsed trailing tokens in expression: ${raw}`);
  return Boolean(result);
}

test('parsed sync-dockerhub.yml and publish-docker.yml have valid YAML, job.if contexts, and needs outputs', () => {
  const manualWorkflow = parseWorkflowYaml(fs.readFileSync(MANUAL_SYNC_WORKFLOW_PATH, 'utf8'));
  const publishWorkflow = parseWorkflowYaml(fs.readFileSync(WORKFLOW_PATH, 'utf8'));

  validateWorkflowStructureAndNeeds(manualWorkflow);
  validateWorkflowStructureAndNeeds(publishWorkflow);

  // Regression guard: PR #849 failed HTTP 422 because jobs.sync.if referenced `matrix`.
  assert.throws(
    () =>
      validateJobIfContexts(
        'sync',
        "github.event_name == 'workflow_dispatch' && matrix.image == 'rokbot-host'",
      ),
    /unsupported context\/identifier "matrix"/,
  );

  // Validate manual workflow trigger schema & split image jobs
  const inputs = manualWorkflow.on?.workflow_dispatch?.inputs;
  assert.equal(inputs?.release_tag?.required, true);
  assert.deepEqual(inputs?.targets?.options, ['all', 'host', 'box']);
  assert.equal(inputs?.targets?.default, 'all');
  assert.equal(inputs?.update_latest?.default, false);
  assert.equal(inputs?.dry_run?.default, false);

  assert.deepEqual(Object.keys(manualWorkflow.jobs), ['plan', 'sync-host', 'sync-box']);
  for (const [jobId, imageName] of [
    ['sync-host', 'rokbot-host'],
    ['sync-box', 'rokbot-box'],
  ]) {
    const job = manualWorkflow.jobs[jobId];
    assert.equal(job.needs, 'plan');
    assert.equal(job.strategy, undefined, `${jobId} should not rely on matrix strategy`);
    const copyStep = job.steps.find((s) => typeof s.run === 'string' && s.run.includes('sync-dockerhub.mjs copy'));
    assert.ok(copyStep, `${jobId} must run sync-dockerhub.mjs copy`);
    assert.equal(copyStep.env.IMAGE_NAME, imageName);
    assert.match(copyStep.run, /if \[ "\$DRY_RUN" != "true" \]; then[\s\S]*skopeo login --username "\$DOCKERHUB_USERNAME" --password-stdin docker\.io/);
    assert.match(copyStep.run, /--dry-run "\$DRY_RUN"/);
  }
});

test('parsed sync-dockerhub.yml job.if expressions handle manual dry_run, targets, and secret config matrices', () => {
  const manualWorkflow = parseWorkflowYaml(fs.readFileSync(MANUAL_SYNC_WORKFLOW_PATH, 'utf8'));
  const planIf = manualWorkflow.jobs.plan.if;
  const hostIf = manualWorkflow.jobs['sync-host'].if;
  const boxIf = manualWorkflow.jobs['sync-box'].if;

  const cases = [
    {
      name: 'manual dry_run=true with targets=all runs both jobs even without Docker Hub secrets',
      eventName: 'workflow_dispatch',
      outputs: { dockerhub_configured: 'false', dry_run: 'true', sync_host: 'true', sync_box: 'true' },
      expected: { plan: true, host: true, box: true },
    },
    {
      name: 'manual dry_run=true with targets=all and secrets configured runs both jobs',
      eventName: 'workflow_dispatch',
      outputs: { dockerhub_configured: 'true', dry_run: 'true', sync_host: 'true', sync_box: 'true' },
      expected: { plan: true, host: true, box: true },
    },
    {
      name: 'manual dry_run=true with targets=host runs only sync-host',
      eventName: 'workflow_dispatch',
      outputs: { dockerhub_configured: 'false', dry_run: 'true', sync_host: 'true', sync_box: 'false' },
      expected: { plan: true, host: true, box: false },
    },
    {
      name: 'manual dry_run=true with targets=box runs only sync-box',
      eventName: 'workflow_dispatch',
      outputs: { dockerhub_configured: 'true', dry_run: 'true', sync_host: 'false', sync_box: 'true' },
      expected: { plan: true, host: false, box: true },
    },
    {
      name: 'manual dry_run=false without Docker Hub secrets skips both sync jobs cleanly',
      eventName: 'workflow_dispatch',
      outputs: { dockerhub_configured: 'false', dry_run: 'false', sync_host: 'true', sync_box: 'true' },
      expected: { plan: true, host: false, box: false },
    },
    {
      name: 'manual dry_run=false with secrets configured and targets=all runs both sync jobs',
      eventName: 'workflow_dispatch',
      outputs: { dockerhub_configured: 'true', dry_run: 'false', sync_host: 'true', sync_box: 'true' },
      expected: { plan: true, host: true, box: true },
    },
    {
      name: 'non-workflow_dispatch event never runs plan or sync jobs',
      eventName: 'push',
      outputs: { dockerhub_configured: 'true', dry_run: 'true', sync_host: 'true', sync_box: 'true' },
      expected: { plan: false, host: false, box: false },
    },
  ];

  for (const tc of cases) {
    const ctx = {
      github: { event_name: tc.eventName },
      needs: { plan: { outputs: tc.outputs } },
    };
    assert.equal(evaluateGhaIfExpression(planIf, ctx), tc.expected.plan, `${tc.name} (plan)`);
    assert.equal(evaluateGhaIfExpression(hostIf, ctx), tc.expected.host, `${tc.name} (sync-host)`);
    assert.equal(evaluateGhaIfExpression(boxIf, ctx), tc.expected.box, `${tc.name} (sync-box)`);
  }
});

test('sync-dockerhub CLI plan-manual and copy --dry-run verify GHCR without pushing to Docker Hub', () => {
  const amdDigest = `sha256:${'1'.repeat(64)}`;
  const armDigest = `sha256:${'2'.repeat(64)}`;
  const indexBytes = Buffer.from(
    JSON.stringify({
      schemaVersion: 2,
      mediaType: 'application/vnd.oci.image.index.v1+json',
      manifests: [
        { mediaType: 'application/vnd.oci.image.manifest.v1+json', digest: amdDigest, size: 100, platform: { os: 'linux', architecture: 'amd64' } },
        { mediaType: 'application/vnd.oci.image.manifest.v1+json', digest: armDigest, size: 100, platform: { os: 'linux', architecture: 'arm64' } },
      ],
    }),
    'utf8',
  );
  const expectedIndexDigest = `sha256:${crypto.createHash('sha256').update(indexBytes).digest('hex')}`;

  // Unit-level dryRun=true checks: inspects GHCR, validates platforms/digest, never copies
  const dryCalls = [];
  const dryRes = syncImageToDockerHub({
    sourceRepo: 'ghcr.io/hongfaqiu/rokbot-host',
    sourceTag: 'v0.3.16',
    destRepo: 'docker.io/rokbotai/rokbot-host',
    tags: [],
    dryRun: true,
    execFn: (cmd, args) => {
      dryCalls.push([cmd, ...args]);
      return indexBytes;
    },
  });
  assert.equal(dryRes.dryRun, true);
  assert.equal(dryRes.indexDigest, expectedIndexDigest);
  assert.deepEqual(dryRes.verifiedTags, []);
  assert.equal(dryCalls.length, 1);
  assert.deepEqual(dryCalls[0], ['skopeo', 'inspect', '--raw', 'docker://ghcr.io/hongfaqiu/rokbot-host:v0.3.16']);

  // dryRun=true still enforces multi-arch platform validation
  const singleArchBytes = Buffer.from(
    JSON.stringify({
      schemaVersion: 2,
      mediaType: 'application/vnd.oci.image.index.v1+json',
      manifests: [{ digest: amdDigest, platform: { os: 'linux', architecture: 'amd64' } }],
    }),
  );
  assert.throws(
    () =>
      syncImageToDockerHub({
        sourceRepo: 'ghcr.io/hongfaqiu/rokbot-host',
        sourceTag: 'v0.3.16',
        destRepo: 'docker.io/rokbotai/rokbot-host',
        tags: ['v0.3.16'],
        dryRun: true,
        execFn: () => singleArchBytes,
      }),
    /missing required platform "linux\/arm64"/,
  );

  // End-to-end CLI tests for plan-manual + copy --dry-run true with stubbed skopeo
  const cliPath = path.join(REPO_ROOT, 'scripts/sync-dockerhub.mjs');
  const planDefault = JSON.parse(
    execFileSync(
      process.execPath,
      [cliPath, 'plan-manual', '--release-tag', 'v0.3.16', '--update-latest', 'false', '--tags-csv', 'v0.3.15,v0.3.16'],
      { encoding: 'utf8' },
    ),
  );
  assert.deepEqual(planDefault, {
    sourceTag: 'v0.3.16',
    destTags: ['v0.3.16'],
    publishLatest: false,
    isLatestKeyword: false,
  });

  const planLatest = JSON.parse(
    execFileSync(
      process.execPath,
      [cliPath, 'plan-manual', '--release-tag', 'v0.3.16', '--update-latest', 'true', '--tags-csv', 'v0.3.15,v0.3.16'],
      { encoding: 'utf8' },
    ),
  );
  assert.deepEqual(planLatest, {
    sourceTag: 'v0.3.16',
    destTags: ['latest', 'v0.3.16'],
    publishLatest: true,
    isLatestKeyword: false,
  });

  assert.throws(
    () =>
      execFileSync(
        process.execPath,
        [cliPath, 'plan-manual', '--release-tag', 'v0.3.15', '--update-latest', 'true', '--tags-csv', 'v0.3.15,v0.3.16'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      ),
    /Refusing update_latest=true/,
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-sync-dryrun-'));
  try {
    const manifestPath = path.join(tmpDir, 'index.json');
    const logPath = path.join(tmpDir, 'skopeo.log');
    const summaryPath = path.join(tmpDir, 'summary.md');
    const stubSkopeoPath = path.join(tmpDir, 'skopeo');
    fs.writeFileSync(manifestPath, indexBytes);
    fs.writeFileSync(
      stubSkopeoPath,
      `#!/usr/bin/env node
const fs = require('node:fs');
fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(process.argv.slice(2)) + '\\n');
if (process.argv[2] === 'inspect' && process.argv[3] === '--raw') {
  process.stdout.write(fs.readFileSync(${JSON.stringify(manifestPath)}));
  process.exit(0);
}
console.error('Unexpected skopeo call in dry-run:', process.argv.slice(2));
process.exit(2);
`,
      { mode: 0o755 },
    );

    const copyOut = JSON.parse(
      execFileSync(
        process.execPath,
        [
          cliPath,
          'copy',
          '--image-name',
          'rokbot-host',
          '--source-tag',
          'v0.3.16',
          '--tags',
          'v0.3.16',
          '--dry-run',
          'true',
        ],
        {
          encoding: 'utf8',
          env: {
            ...process.env,
            SKOPEO_BIN: stubSkopeoPath,
            DOCKERHUB_NAMESPACE: 'rokbotai',
            DOCKERHUB_USERNAME: '',
            DOCKERHUB_TOKEN: '',
            GITHUB_STEP_SUMMARY: summaryPath,
          },
        },
      ),
    );
    assert.equal(copyOut.ok, true);
    assert.equal(copyOut.dryRun, true);
    assert.equal(copyOut.indexDigest, expectedIndexDigest);
    assert.deepEqual(copyOut.verifiedTags, []);

    const skopeoCalls = fs
      .readFileSync(logPath, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    assert.deepEqual(skopeoCalls, [['inspect', '--raw', 'docker://ghcr.io/hongfaqiu/rokbot-host:v0.3.16']]);

    const summary = fs.readFileSync(summaryPath, 'utf8');
    assert.match(summary, /Docker Hub Dry-Run Verification/);
    assert.match(summary, /docker\.io\/rokbotai\/rokbot-host/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
