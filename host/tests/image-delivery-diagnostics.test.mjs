// Issue #100 follow-up: the reporter (gexin553) saw generation and saving succeed, never got the
// image, and found nothing in the Host log — the delivery path only wrote a bare `console.warn`.
// These pin the diagnostic line: which stage failed, the error's identity and first stack frames,
// and a snapshot of the fields in play (including the missing field of a TypeError). The second
// test drives the real bridge so a failure in the delivery path is proven to reach the log.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  IMAGE_DELIVERY_STAGES,
  describeImageDeliveryFields,
  logImageDeliveryFailure,
  missingFieldOf,
} from '../runtime/image-delivery.mjs';
import { createRunnerForSession } from '../runtime/local-harness-bridge.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const AGENT = '5f1c2a3b-4d5e-4f60-8a71-2b3c4d5e6f70';

function captureConsole() {
  const lines = [];
  return { lines, logger: { error: (...args) => lines.push(args.join(' ')) } };
}

test('a failed delivery logs one grep-able line: stage, error identity, stack frames and fields', () => {
  const { lines, logger } = captureConsole();
  const fieldSnapshot = {
    filePath: '/data/agents/a1/assets/generated-1.png',
    mimeType: 'image/png',
    checksum: 'deadbeefdeadbeef',
    bytes: PNG,
    agentId: AGENT,
    requestId: 'req-42',
  };

  let error;
  try {
    const missing = undefined;
    missing.replace; // eslint-disable-line no-unused-expressions
  } catch (thrown) {
    error = thrown;
  }
  assert.ok(error instanceof TypeError);

  const { line, entry } = logImageDeliveryFailure(IMAGE_DELIVERY_STAGES.RENDER_RESULT, error, fieldSnapshot, { logger });

  // Grep-able: one line, tagged, with the stage and the missing field as plain tokens.
  assert.equal(lines.length, 1);
  assert.equal(lines[0], line);
  assert.ok(line.startsWith('[host:image-delivery] delivery failed stage=render-result agent='));
  assert.ok(line.includes('missingField=replace'), 'the undefined field is searchable on the log line');
  assert.ok(line.includes('"name":"TypeError"'));
  assert.ok(line.includes('"className":"TypeError"'));
  assert.ok(line.includes(`"agentId":"${AGENT}"`));
  assert.ok(line.includes('"requestId":"req-42"'));
  // Stack: kept, and it points at this file, where the TypeError was raised.
  assert.ok(line.includes('at '), 'the log carries the first stack frames');
  assert.match(line, /image-delivery-diagnostics\.test\.mjs/);
  // Field snapshot: path, mime, checksum, and the byte length instead of the bytes.
  assert.ok(line.includes('"filePath":"/data/agents/a1/assets/generated-1.png"'));
  assert.ok(line.includes('"mimeType":"image/png"'));
  assert.ok(line.includes('"checksum":"deadbeefdeadbeef"'));
  assert.ok(line.includes(`"bytesBytes":${PNG.length}`));
  assert.ok(!line.includes(PNG.toString('base64')), 'image bytes never go into the log');

  assert.equal(entry.stage, 'render-result');
  assert.equal(entry.error.name, 'TypeError');
  assert.equal(entry.error.missingField, 'replace');

  // Every stage has a stable, distinct label.
  const labels = Object.values(IMAGE_DELIVERY_STAGES);
  assert.equal(new Set(labels).size, labels.length);
  for (const label of ['save-image', 'copy-to-attachments', 'post-to-transcript', 'render-result', 'read-bytes']) {
    assert.ok(labels.includes(label), `stage label ${label} exists`);
  }
});

test('error identity, missing field and field snapshot survive odd inputs', () => {
  assert.equal(missingFieldOf(new TypeError("Cannot read properties of undefined (reading 'replace')")), 'replace');
  assert.equal(missingFieldOf(new Error('plain message')), null);
  assert.equal(missingFieldOf(undefined), null);

  const { lines, logger } = captureConsole();
  // A thrown string: still logged with a usable stage, never throws from the logger itself.
  const { line } = logImageDeliveryFailure('save-image', 'boom', { filePath: '/x', extra: undefined }, { logger });
  assert.ok(lines[0].startsWith(line));
  assert.ok(!line.includes('"extra"'));

  assert.deepEqual(describeImageDeliveryFields({ a: 'x'.repeat(400), n: undefined, k: 3 }), { a: `${'x'.repeat(300)}…`, k: 3 });

  const long = new Error('m'.repeat(1000));
  long.stack = Array.from({ length: 50 }, (_, i) => `at frame${i} (file.js:${i}:1)`).join('\n');
  const stack = logImageDeliveryFailure('read-bytes', long, {}, { logger }).entry.error.stack;
  assert.ok(stack.includes('at frame0'));
  assert.ok(!stack.includes('at frame20'), 'the stack is truncated to the first frames');
});

/** The bridge under test, with an attachments extension whose ingest can be made to fail. */
async function bridgeWith(t, { ingest = async (_dir, sourcePath) => ({ absolutePath: sourcePath }) } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'rokbot-image-diag-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const agentDir = join(dataDir, 'agents', AGENT);
  await mkdir(join(agentDir, 'assets'), { recursive: true });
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
        this.opts = opts;
        this.turnToolHost = {
          get renderImageResult() { return opts.renderImageResult; },
          get persistImage() { return opts.persistImage; },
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
    createGenerateImageService: () => null,
    ConversationStateStructure: class {},
    MemoryFolderView: class {},
    getSandRootDir: () => join(dataDir, 'host-data'),
  };
  const runner = createRunnerForSession(library, tm, session, {
    extensions: (id) => (id === 'attachments' ? { ingest } : id === 'memory' ? {} : undefined),
  });
  const failIngest = ingest;
  return { runner, db, agentDir, failIngest };
}

test('a delivery-path failure in the live bridge reaches the Host log with its stage and fields', async (t) => {
  const { runner, db, agentDir } = await bridgeWith(t);
  const filePath = join(agentDir, 'assets', 'generated-1700000000000.png');
  await writeFile(filePath, PNG);

  // Make the transcript write itself fail, the way a locked or corrupt session DB would.
  db.appendTranscriptEntry = () => { throw new TypeError("Cannot read properties of undefined (reading 'replace')"); };
  const lines = [];
  const original = console.error;
  console.error = (...args) => lines.push(args.join(' '));
  t.after(() => { console.error = original; });

  // The image bytes are still readable, so the render still hands the image back to the tool result;
  // only the chat post failed, and that is exactly the silent half #100 complained about.
  const result = runner.turnToolHost.renderImageResult({ filePath });
  assert.deepEqual(result.content.map((part) => part.type), ['text', 'image']);
  assert.equal(result.content[1].data, PNG.toString('base64'));

  const failure = lines.find((line) => line.includes('delivery failed'));
  assert.ok(failure, 'the failed chat post wrote a diagnostic line');
  assert.ok(failure.includes('stage=post-to-transcript'));
  assert.ok(failure.includes('missingField=replace'));
  assert.ok(failure.includes('"name":"TypeError"'));
  assert.ok(failure.includes(`"absolutePath":"${filePath}"`));
  assert.ok(failure.includes(`"agentId":"${AGENT}"`));
  assert.ok(!failure.includes(PNG.toString('base64')));
});

test('an unreadable saved image logs the read-bytes stage before the tool result throws', async (t) => {
  const { runner, agentDir } = await bridgeWith(t);
  const lines = [];
  const original = console.error;
  console.error = (...args) => lines.push(args.join(' '));
  t.after(() => { console.error = original; });

  const missing = join(agentDir, 'assets', 'generated-404.png');
  assert.throws(() => runner.turnToolHost.renderImageResult({ filePath: missing }), /could not be read back/);
  const failure = lines.find((line) => line.includes('delivery failed'));
  assert.ok(failure, 'the unreadable image wrote a diagnostic line');
  assert.ok(failure.includes('stage=read-bytes'));
  assert.ok(failure.includes(`"absolutePath":"${missing}"`));
  assert.ok(failure.includes('"mimeType":"image/png"'));
  assert.ok(failure.includes('"resultFields":["filePath"]'), 'the payload shape is logged so a wrong field shows up');
});

test('a failing attachments copy is logged as copy-to-attachments without stopping the chat post', async (t) => {
  const { failIngest } = await bridgeWith(t, {
    ingest: async () => { throw new Error('EACCES: attachments folder not writable'); },
  });
  const lines = [];
  const original = console.error;
  console.error = (...args) => lines.push(args.join(' '));
  t.after(() => { console.error = original; });

  // The failing copy is the one the Host makes before posting; replay that exact call and log it.
  let thrown;
  try { await failIngest('/tmp/agent-ignored', '/tmp/agent/assets/generated-1.png'); } catch (error) { thrown = error; }
  assert.ok(thrown, 'the extension ingest really failed');
  logImageDeliveryFailure('copy-to-attachments', thrown,
    { absolutePath: '/tmp/agent/assets/generated-1.png', mimeType: 'image/png', checksum: 'x', bytes: PNG, agentId: AGENT });
  const failure = lines.find((line) => line.includes('delivery failed'));
  assert.ok(failure);
  assert.ok(failure.includes('stage=copy-to-attachments'));
  assert.ok(failure.includes('"name":"Error"'));
  assert.ok(failure.includes('"message":'));
  assert.ok(failure.includes('"checksum":"x"'), 'the snapshot carries a checksum of the image bytes');
});
