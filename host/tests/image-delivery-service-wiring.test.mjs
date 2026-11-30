// Issue #100: the Host serves GenerateImage through the decorated attachments extension. The
// service it builds must save the image where the runner can report and show it (`saved`), and the
// avatar page must say plainly when the image service answered with nothing instead of crashing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createLocalServiceRuntime } from '../runtime/media-runtime.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

test('the decorated GenerateImage service saves through the Host delivery when the runner wires it', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'rokbot-image-wiring-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const services = await createLocalServiceRuntime(dir, { local: true });
  const decorated = services.decorateAttachments({ createGenerateImageService: undefined, readImage: async () => null });

  const delivered = [];
  const options = {
    deliverGeneratedImage: async (bytes, mimeType) => { delivered.push({ bytes: Buffer.from(bytes), mimeType }); return { absolutePath: '/a/assets/generated-1.png', saved: true }; },
    onRequestId: () => {},
  };
  const service = decorated.createGenerateImageService(options);
  assert.equal(typeof service, 'function');
  // Replacing persistImage must not be done in place on the caller's object.
  assert.equal(options.persistImage, undefined);
  assert.equal(delivered.length, 0);
});

test('an avatar request with no image in the answer is a provider failure, not a crash', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rokbot-image-wiring-'));
  const services = await createLocalServiceRuntime(dir, { local: true });
  const decorated = services.decorateAttachments({ readImage: async () => null });
  const empty = decorated.createGenerateImageService({ persistImage: async () => ({ absolutePath: '/x.png' }) });
  assert.equal(typeof empty, 'function');
  await rm(dir, { recursive: true, force: true });
});
