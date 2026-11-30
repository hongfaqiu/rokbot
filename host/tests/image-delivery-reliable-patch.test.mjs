// Issue #100 depends on release-reliability patches over the pinned 7891cb0 bundle:
// - engine-generate-image.mjs carries the Host-rendered image (renderImageResult), reference-image
//   MIME lookup, ordered waitQueue handover, and Host image model schema/options;
// - harness-sand-agent-runner.mjs exposes the Host's image delivery seams to its turn tools and subagents.
// The snapshots below are cut from the real seed source, so an upstream reshuffle that moves these
// anchors fails here instead of shipping a Host that still leaves generated images in assets/.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { PATCHERS } from '../recipes/generator/lib/reliability.mjs';

const FIXTURES = resolve(import.meta.dirname, 'fixtures');

function combinedGenerateImageFixture() {
  const render = readFileSync(resolve(FIXTURES, 'reliability-generate-image-render.txt'), 'utf8');
  const limiter = readFileSync(resolve(FIXTURES, 'reliability-generate-image-limiter.txt'), 'utf8');
  const extras = [
    '    case ".webp":',
    '      return "image/webp";',
    '    default:',
    '      return "image/png";',
    'var supportedAspectRatios = ["1:1", "4:3", "3:4", "16:9", "9:16"];',
    'var parametersSchema19 = object({',
    '  description: string2()',
    '});',
    'const serviceResult = await generateImageService(spanCtxt.ctx, args.description, rawArgs.filename, referenceImages.length > 0 ? referenceImages : void 0, rawArgs.aspect_ratio);',
    'const description10 = getDescription(promptVersion, options2?.clientDisplayGuideline, options2?.extraGuidelines);',
    'async function savedGeneratedImage(ctx, { filePath, imageData, mimeType }) {',
    '  return new GenerateImageResult({',
    '    result: {',
    '      case: "success",',
    '      value: new GenerateImageSuccess({',
    '        filePath,',
    '        imageData: await inlineGeneratedImageData(ctx, {',
    '          imageBytes: Buffer.from(stripDataUriPrefix(imageData), "base64"),',
    '          mimeType',
    '        })',
    '      })',
    '    }',
    '  });',
    '}',
    '            let saved = false;',
    '            try {',
    '              const serviceResult = await generateImageService(x);',
    '              saved = serviceResult.saved === true;',
    '              return saved ? await savedGeneratedImage(ctx, { filePath, imageData, mimeType }) : null;',
    '            } catch {}',
  ].join('\n');
  return `${limiter}\n${extras}\n${render}\n`;
}

test('engine-generate-image patcher applies renderImageResult, limiter handover, MIME types, and model options', () => {
  const { text, patches } = PATCHERS['engine-generate-image.mjs'](combinedGenerateImageFixture());
  assert.deepEqual(patches, [
    'render-host-delivered-image',
    'reference-image-mime-from-path',
    'image-limiter-ordered-handover',
    'generate-image-host-schema-params',
    'generate-image-service-call-options',
    'generate-image-describe-models',
    'generate-image-saved-bytes-fallback',
  ]);
  assert.match(text, /const delivered = options2\?\.renderImageResult\?\.\(result2\.result\.value\);/);
  assert.match(text, /return delivered;/);
  // The upstream fallback (cloud artifacts folder, inline imageData) is untouched.
  assert.match(text, /const artifactsFolder = requestContext\?\.env\?\.artifactsFolder;/);
  assert.match(text, /return createImageResult\(resizedBase64, resizedImage\.mimeType, formatSuccessMessage\(filePath\)\);/);
  // MIME extension coverage
  assert.match(text, /case "\.avif":\n      return "image\/avif";/);
  // Limiter ordered handover: exactly one call site changed; the counter bookkeeping stays as upstream.
  assert.match(text, /waitQueue\.push\(\(\) => resolve\d+\(\)\);/);
  assert.doesNotMatch(text, /waitQueue\.push\(resolve\d+\);/);
  assert.equal((text.match(/waitQueue\.push\(/g) ?? []).length, 1);
  // Host image model schema, call options, and describeModels
  assert.match(text, /job_id: string2\(\)\.optional\(\)/);
  assert.match(text, /toolCallId: meta3\.toolCallId/);
  assert.match(text, /generateImageService\.describeModels/);
});

test('harness-sand-agent-runner patcher exposes renderImageResult and ingestGeneratedImage from the Host', () => {
  const source = readFileSync(resolve(FIXTURES, 'reliability-runner-hosts.txt'), 'utf8');
  const { text, patches } = PATCHERS['harness-sand-agent-runner.mjs'](source);
  assert.deepEqual(patches, [
    'runner-tool-journal-scope',
    'runner-local-prompt-role',
    'runner-host-render-image-fields',
    'runner-host-render-image-assign',
    'runner-host-render-image-live',
    'runner-host-render-image-live-getters',
    'runner-host-render-image-subagent-options',
  ]);
  assert.match(text, /this\.renderImageResult = options2\.renderImageResult;/);
  assert.match(text, /this\.ingestGeneratedImage = options2\.ingestGeneratedImage;/);
  assert.match(text, /renderImageResult: \(\) => this\.renderImageResult,/);
  assert.match(text, /ingestGeneratedImage: \(\) => this\.ingestGeneratedImage,/);
  assert.match(text, /get renderImageResult\(\) \{\n        return live\.renderImageResult\(\);/);
  assert.match(text, /get ingestGeneratedImage\(\) \{\n        return live\.ingestGeneratedImage\(\);/);
});
