// Issue #100: GenerateImage saved the picture under the Bot's assets/ but never sent it to the
// user, the tool reported no attachment, and self-hosted clients threw
// `Cannot read properties of undefined (reading 'replace')`. These cover the three fixes: the
// Host image service reports a saved image that is safe to attach, a missing mime type never
// breaks it, and a delivery failure says which half failed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createHostImageService } from '../runtime/media-services.mjs';
import { createAgentImagePersister } from '../runtime/local-harness-bridge.mjs';
import {
  generatedImageAssetName,
  generatedImageExtension,
  imageMimeTypeForPath,
  isKnownPathExtension,
  readGeneratedImageBytes,
} from '../runtime/image-delivery.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

async function agentDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'rokbot-image-delivery-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function fakeGenerate(outputs) {
  const calls = [];
  const generate = async (kind, input, options) => {
    calls.push({ kind, input, options });
    if (outputs instanceof Error) throw outputs;
    return { jobId: 'job-1', modelId: 'image-1', outputs };
  };
  return { generate, calls };
}

test('a generated image is saved, reported as saved, and carried so the tool result can show it', async (t) => {
  const dir = await agentDir(t);
  const { generate } = fakeGenerate([{ bytes: PNG, mimeType: 'image/png' }]);
  // The runner injects the asset from these bytes and skips its own write when `saved` is set.
  const persistImage = async (bytes, mimeType) => { const saved = await createAgentImagePersister(dir)(bytes, mimeType); return { ...saved, saved: true }; };
  const service = createHostImageService(generate, { persistImage });

  const result = await service({}, 'a red square', undefined, undefined, '1:1', {});

  assert.equal(result.saved, true);
  assert.equal(result.mimeType, 'image/png');
  assert.equal(generatedImageAssetName(dir, result.filePath), result.filePath.slice(`${dir}/assets/`.length));
  assert.deepEqual(await readFile(result.filePath), PNG);
  assert.deepEqual(Buffer.from(result.bytes), PNG);
  assert.equal(result.imageData, undefined, 'no base64 copy: the saved bytes are the single source');
});

test('a missing or odd mime type never breaks saving or naming the image', async (t) => {
  const dir = await agentDir(t);
  const persist = createAgentImagePersister(dir);
  const missing = createHostImageService(fakeGenerate([{ bytes: PNG }]).generate, { persistImage: persist });
  const saved = await missing({}, 'mime type omitted');
  assert.equal(saved.mimeType, 'image/png');
  assert.match(saved.filePath, /\.png$/);

  const odd = createHostImageService(fakeGenerate([{ bytes: PNG, mimeType: 'IMAGE/PNG; charset=binary' }]).generate,
    { persistImage: persist });
  const other = await odd({}, 'uppercase with parameters');
  assert.match(other.filePath, /\.png$/);
});

test('image type helpers survive an undefined value and unknown paths instead of throwing', () => {
  for (const value of [undefined, null, 42, {}]) {
    assert.equal(isKnownPathExtension(value), false);
    assert.equal(generatedImageAssetName('/data/agents/a1', value), null);
    assert.doesNotThrow(() => imageMimeTypeForPath(value));
  }
  assert.equal(isKnownPathExtension('.PNG'), true);
  assert.equal(isKnownPathExtension('.unknown'), false);
  assert.equal(imageMimeTypeForPath('/x/y.JPEG'), 'image/jpeg');
  assert.equal(generatedImageExtension(undefined), 'png');
  assert.equal(generatedImageExtension('image/webp'), 'webp');
  // Only a generated asset under this Bot's assets/ folder is a delivered image.
  assert.equal(generatedImageAssetName('/data/a1', '/data/a1/attachments/generated-1.png'), null);
  assert.equal(generatedImageAssetName('/data/a1', '/data/a1/assets/generated-1.png'), 'generated-1.png');
  assert.equal(generatedImageAssetName('/data/a1', '/data/a2/assets/generated-1.png'), null);
});

test('the image bytes come back from the service payload first, then from the saved file', async (t) => {
  const dir = await agentDir(t);
  await mkdir(join(dir, 'assets'), { recursive: true });
  const filePath = join(dir, 'assets', 'generated-1700000000000.png');
  await writeFile(filePath, PNG);
  const { readFileSync } = await import('node:fs');

  assert.deepEqual(readGeneratedImageBytes({ filePath, bytes: PNG }, readFileSync), PNG);
  assert.deepEqual(readGeneratedImageBytes({ filePath }, readFileSync), PNG);
  assert.equal(readGeneratedImageBytes({ filePath: join(dir, 'assets', 'missing.png') }, readFileSync), null);
  assert.equal(readGeneratedImageBytes({}, readFileSync), null);
});

test('generation failures say that nothing was created, so retrying is safe', async (t) => {
  const dir = await agentDir(t);
  const service = createHostImageService(fakeGenerate(new Error('connection reset')).generate,
    { persistImage: createAgentImagePersister(dir) });
  await assert.rejects(service({}, 'a cloud'), (error) => {
    assert.equal(error.status, 502);
    assert.match(error.message, /before any image was created/);
    assert.match(error.message, /connection reset/);
    return true;
  });

  const empty = createHostImageService(fakeGenerate([]).generate, { persistImage: createAgentImagePersister(dir) });
  await assert.rejects(empty({}, 'nothing'), /no single image to save/);

  const zeroBytes = createHostImageService(fakeGenerate([{ bytes: Buffer.alloc(0), mimeType: 'image/png' }]).generate,
    { persistImage: createAgentImagePersister(dir) });
  await assert.rejects(zeroBytes({}, 'empty'), /empty image/);
});

test('saving failures say the image was already made, so it must not be regenerated', async (t) => {
  const dir = await agentDir(t);
  const failingPersist = async () => { throw new Error('ENOSPC'); };
  const service = createHostImageService(fakeGenerate([{ bytes: PNG, mimeType: 'image/png' }]).generate,
    { persistImage: failingPersist });
  await assert.rejects(service({}, 'a cat'), (error) => {
    assert.equal(error.status, 500);
    assert.match(error.message, /was generated but saving it/);
    assert.match(error.message, /do not retry/i);
    return true;
  });

  const hostWithoutStore = createHostImageService(fakeGenerate([{ bytes: PNG, mimeType: 'image/png' }]).generate, {});
  await assert.rejects(hostWithoutStore({}, 'a dog'), /nowhere to save it/);
  await rm(dir, { recursive: true, force: true });
});
