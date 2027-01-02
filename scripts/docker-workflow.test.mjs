import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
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
