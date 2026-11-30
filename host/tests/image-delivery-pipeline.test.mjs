// Issue #100, end to end through the runner bridge: GenerateImage returns a saved image whose path
// is under the Bot's assets/. The Host saves it, copies it into attachments/ and posts it once in
// the chat, then renders a tool result that carries the image, so the user sees it without the bot
// having to call SendToUser (which self-hosted clients crashed on).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createRunnerForSession } from '../runtime/local-harness-bridge.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const AGENT = '5f1c2a3b-4d5e-4f60-8a71-2b3c4d5e6f70';
const eventUpdates = [];

test('a generated image is posted once, copied to attachments and carried in the tool result', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'rokbot-image-pipeline-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const agentDir = join(dataDir, 'agents', AGENT);
  await mkdir(agentDir, { recursive: true });

  const ingested = [];
  const attachmentsExt = {
    // Upstream signature used by the bridge's SendToUser ingest path: (agentDir, sourcePath).
    ingest: async (dir, sourcePath) => {
      ingested.push([dir, sourcePath]);
      return { absolutePath: sourcePath, hash: 'h', bytes: 1 };
    },
  };
  const db = {
    entries: [],
    getTranscriptEntries() { return [...this.entries]; },
    getTranscriptEntryIds() { return new Set(this.entries.map(e => e.id)); },
    appendTranscriptEntry(e) { this.entries.push(e); },
    writeKv() {},
  };
  const session = { id: AGENT, db };
  const tm = {
    sessionStore: { getAgentDir: () => agentDir, markSessionActivity() {} },
    roster: { emit() {}, emitAgentUpdate: async () => {} },
    sessions: { activeSession: null },
  };
  const library = {
    SandAgentRunner: class {
      constructor(opts) {
        // The bridge's LocalLibraryRunner subclass calls super(options); depend on that shape.
        this.opts = opts;
        this.turnToolHost = {
          get renderImageResult() { return opts.renderImageResult; },
          get persistImage() { return opts.persistImage; },
          get ingestAttachment() { return opts.ingestAttachment; },
        };
      }
      run() { return { aborted: false, sentMessageCount: 0, text: '' }; }
      interrupt() { return false; }
    },
    getHostFlowRecoveryBindings: () => ({
      nextEntryId: (entries) => `s${entries.length + 1}`,
      createSendMessageEntry: (id, message, timestampMs) => ({ kind: 'send-message', id, message, timestampMs }),
    }),
    getPromptToolsRecoveryBindings: () => ({ defaultSandRunnerGates: () => ({}) }),
    ConversationStateStructure: class {},
    MemoryFolderView: class {},
    getSandRootDir: () => join(dataDir, 'host-data'),
  };

  const runner = createRunnerForSession(library, tm, session, {
    extensions: (id) => (id === 'attachments' ? attachmentsExt : id === 'memory' ? {} : undefined),
    emitGatewayEvent: (event) => eventUpdates.push(event),
  });

  // The live runner exposes both through getters on its turn-tool host.
  assert.equal(typeof runner.turnToolHost.persistImage, 'function');
  assert.equal(typeof runner.turnToolHost.renderImageResult, 'function');

  const filePath = join(agentDir, 'assets', `generated-${Date.now()}.png`);
  // The Host saved it already (deliverGeneratedImage wrote this file); the payload carries no bytes.
  await mkdir(join(agentDir, 'assets'), { recursive: true });
  await writeFile(filePath, PNG);
  const result = runner.turnToolHost.renderImageResult({ filePath });
  assert.deepEqual(result.content.map((part) => part.type), ['text', 'image']);
  assert.equal(result.content[1].mimeType, 'image/png');
  assert.equal(result.content[1].data, PNG.toString('base64'));
  assert.match(result.content[0].text, /sent to the user in this chat/);

  const posted = db.entries.filter((entry) => entry.kind === 'send-message');
  assert.equal(posted.length, 1, 'the image is posted exactly once');
  assert.deepEqual(posted[0].message, { type: 'attachment', url: `file://${filePath}` });
  assert.equal(eventUpdates.some((event) => event.type === 'transcript' && event.update?.type === 'send-message'), true);

  // A second render (or the bot attaching the same file) never posts it again.
  runner.turnToolHost.renderImageResult({ filePath, bytes: PNG, mimeType: 'image/png' });
  const again = await runner.turnToolHost.ingestAttachment(filePath);
  assert.equal(again, filePath);
  assert.equal(db.entries.filter((entry) => entry.kind === 'send-message').length, 1);
  assert.equal(ingested.length, 0, 'a delivered image is not ingested twice through the box ingest');

  // An unrelated file still goes through the normal ingest path.
  await runner.turnToolHost.ingestAttachment(join(agentDir, 'notes.txt'));
  assert.equal(ingested.length, 1);

  // Without its bytes anywhere (no saved file, none in the payload), the render says so instead
  // of pretending it was shown, and a file that never existed is not posted either.
  assert.throws(() => runner.turnToolHost.renderImageResult({ filePath: join(agentDir, 'assets', 'generated-1.png') }),
    /could not be read back/);
  assert.equal(db.entries.filter((entry) => entry.kind === 'send-message').length, 1);
  assert.deepEqual(await readFile(filePath), PNG);
});
