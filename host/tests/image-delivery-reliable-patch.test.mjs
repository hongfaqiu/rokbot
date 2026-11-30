// Issue #100 depends on two release-reliability patches over the pinned 7891cb0 bundle:
// - the GenerateImage result carries the Host-rendered image (renderImageResult), and
// - the runner exposes the Host's image delivery seams to its turn tools.
// The snapshot below is cut from the real seed source, so an upstream reshuffle that moves these
// anchors fails here instead of shipping a Host that still leaves generated images in assets/.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { PATCHERS } from '../recipes/generator/lib/reliability.mjs';

const FIXTURES = resolve(import.meta.dirname, 'fixtures');

test('GenerateImage render hands a saved image to the Host delivery and keeps the upstream path', () => {
  const source = readFileSync(resolve(FIXTURES, 'reliability-generate-image-render.txt'), 'utf8');
  const { text, patches } = PATCHERS['engine-generate-image.mjs'](source);
  assert.ok(patches.includes('render-host-delivered-image'));
  // The mime helper is outside the recovered module; that edit lands only on the full bundle, so
  // here the render edit has to survive it being absent.
  assert.ok(!patches.includes('reference-image-mime-from-path'));
  assert.match(text, /const delivered = options2\?\.renderImageResult\?\.\(result2\.result\.value\);/);
  assert.match(text, /return delivered;/);
  // The upstream fallback (cloud artifacts folder, inline imageData) is untouched.
  assert.match(text, /const artifactsFolder = requestContext\?\.env\?\.artifactsFolder;/);
  assert.match(text, /return createImageResult\(resizedBase64, resizedImage\.mimeType, formatSuccessMessage\(filePath\)\);/);

});

test('the runner exposes renderImageResult and ingestGeneratedImage from the Host', () => {
  const source = readFileSync(resolve(FIXTURES, 'reliability-runner-hosts.txt'), 'utf8');
  const { text, patches } = PATCHERS['engine-runner-host.mjs'](source);
  assert.deepEqual(patches, [
    'runner-host-render-image-fields',
    'runner-host-render-image-assign',
    'runner-host-render-image-live-getters',
    'runner-host-render-image-subagent-options',
  ]);
  assert.match(text, /this\.renderImageResult = options2\.renderImageResult;/);
  assert.match(text, /get renderImageResult\(\) \{\n        return live\.renderImageResult\(\);/);
  assert.match(text, /get ingestGeneratedImage\(\) \{\n        return live\.ingestGeneratedImage\(\);/);
});

test('the image generation limiter hands its slot straight to the next waiter', () => {
  const source = readFileSync(resolve(FIXTURES, 'reliability-generate-image-limiter.txt'), 'utf8');
  const { text, patches } = PATCHERS['engine-generate-image-limiter.mjs'](source);
  assert.deepEqual(patches, ['image-limiter-ordered-handover']);
  assert.match(text, /waitQueue\.push\(\(\) => resolve\d+\(\)\);/);
  assert.doesNotMatch(text, /waitQueue\.push\(resolve\d+\);/);
  // Exactly one call site changed; the counter bookkeeping stays as upstream.
  assert.equal((text.match(/waitQueue\.push\(/g) ?? []).length, 1);
});
