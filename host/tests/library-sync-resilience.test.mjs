import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile as readLibraryFileFromDisk, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { libraryRulesForTurn, withLocalLibraryRunner } from '../runtime/host-library-files.mjs';
import { LIBRARY_SYNC_TIMEOUT_MS, settleWithin } from '../runtime/skill-files.mjs';
import { Library } from '../server/library.mjs';

// A Bot library is written under its published ID, so every test gets its own.
const newAgent = () => randomUUID();
const directoryOnBox = agentId => `/workspace/.rokbot-library/${agentId}`;
const sha256 = bytes => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
// The real Box scripts run through bash, so one test below can prove them end to end too.
const canRunBoxScripts = process.platform !== 'win32' &&
  spawnSync('bash', ['-c', 'python3 -c pass']).status === 0;

// The synchronisation deadline is a timer on the turn context. This clock fires it on command, so
// the 60 s bound is proven without waiting 60 s. Only the deadline is ours: anything else scheduled
// while the clock is installed (a timeout inside the code under test) goes to the real timer.
const ours = new WeakSet();
let deadlineArmed = () => true;
function fakeClock(t) {
  const timers = [];
  const real = [globalThis.setTimeout, globalThis.clearTimeout];
  let now = 0;
  const clock = {
    setTimeout(fn, ms, ...args) {
      // Only a deadline is ours; a promise timeout inside the code under test goes to the real clock.
      if (!deadlineArmed()) return real[0](fn, ms, ...args);
      const timer = { fn, at: now + ms, fired: false };
      ours.add(timer);
      timers.push(timer);
      return timer;
    },
    clearTimeout(timer) {
      if (!ours.has(timer)) return real[1](timer);
      timer.fired = true;
    },
    advance(ms) {
      now += ms;
      for (const timer of timers) if (!timer.fired && timer.at <= now) { timer.fired = true; timer.fn(); }
    },
    get pending() { return timers.filter(timer => !timer.fired).length; },
  };
  // Installed for the whole test, not swapped mid-flight, so the deadline is always ours.
  globalThis.setTimeout = (...args) => clock.setTimeout(...args);
  globalThis.clearTimeout = timer => clock.clearTimeout(timer);
  t.after(() => { [globalThis.setTimeout, globalThis.clearTimeout] = real; });
  return clock;
}

function fakeLibrary() {
  return {
    createContext() {
      const controller = new AbortController();
      return { signal: controller.signal, withCancel: () => [{ signal: controller.signal }, reason => controller.abort(reason)] };
    },
    CursorRule2: class { constructor(value) { Object.assign(this, value); } },
    CursorRuleSource: { USER: 'user' },
    CursorRuleType: class { constructor(value) { Object.assign(this, value); } },
    CursorRuleTypeGlobal: class {},
  };
}

// A Host data directory whose index records each file, as an upload through the web API would.
async function makeHost(t, files, AGENT = newAgent()) {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'library-sync-'));
  t.after(() => rm(dataDirectory, { recursive: true, force: true }));
  const agentDirectory = join(dataDirectory, 'library', AGENT);
  await mkdir(agentDirectory, { recursive: true });
  const index = { version: 1, files: [] };
  for (const [name, bytes] of Object.entries(files)) {
    const path = join(agentDirectory, name);
    await writeFile(path, bytes);
    const info = await stat(path);
    index.files.push({ agentId: AGENT, name, path, sizeBytes: info.size, contentType: 'text/plain',
      updatedAtMs: info.mtimeMs, etag: sha256(bytes) });
  }
  await writeFile(join(dataDirectory, 'library-index.json'), JSON.stringify(index));
  return { dataDirectory, AGENT };
}

const hanging = () => new Promise(() => {});
// Let the test's own I/O settle, then let the synchroniser reach its first timer or Box call.
const settle = async (clock, wanted = 1) => {
  for (let attempt = 0; attempt < 400 && clock.pending < wanted; attempt++) await new Promise(resolve => setImmediate(resolve));
};

test('a Bot computer that never answers is cut off by the deadline, and the turn goes on without the rules', async t => {
  assert.equal(LIBRARY_SYNC_TIMEOUT_MS, 60_000);
  const clock = fakeClock(t);
  const { dataDirectory, AGENT } = await makeHost(t, { 'notes.txt': 'hello' });
  const tried = [];
  // The first timer the synchroniser schedules is the deadline itself.
  let armed = false;
  deadlineArmed = () => !armed ? (armed = true) : false;
  const options = { getAgentId: () => AGENT,
    remoteBox: { ensureReady: async () => ({ remoteAccessor: { get: () => ({}) } }), uploadFile: async () => {} },
    librarySync: { shell: async (_box, command) => { tried.push(command); return hanging(); } } };
  const started = Date.now();
  const pending = libraryRulesForTurn(options, fakeLibrary(), dataDirectory).then(value => ({ value }), error => ({ error }));
  await settle(clock);
  assert.equal(clock.pending, 1, 'the deadline covers the Exec that never returned');
  clock.advance(LIBRARY_SYNC_TIMEOUT_MS - 1);
  await settle(clock, 0);
  assert.equal(tried.length, 1, 'every Box round trip went through the injected shell');
  assert.ok(tried[0].includes(directoryOnBox(AGENT)), 'the prepare command was reached before the deadline');
  clock.advance(1);
  const outcome = await pending;
  assert.match(outcome.error?.message ?? '', /Library synchronization timed out/);
  assert.equal(outcome.value, undefined);
  assert.ok(Date.now() - started < 5_000, 'the deadline came from the fake clock, not real time');
  assert.equal(clock.pending, 0, 'the deadline timer is cleared');
});

test('a file the Box already holds is kept without being read again; a changed file is read once and sent once', async t => {
  fakeClock(t);
  const large = Buffer.alloc(8 * 1024 * 1024, 0x61);
  const { dataDirectory, AGENT } = await makeHost(t, { 'report.csv': large, 'notes.txt': 'hello' });
  // The previous turn sent report.csv (digest remembered) and notes.txt failed.
  const listed = (await import('../server/library.mjs')).listAgentLibraryFiles;
  const { files } = await listed(dataDirectory, AGENT);
  const report = files.find(file => file.name === 'report.csv');
  assert.ok(report, 'the Host lists both files');
  const sizeBefore = report.sizeBytes;
  await mkdir(join(dataDirectory, 'library-sync'), { recursive: true });
  await writeFile(join(dataDirectory, 'library-sync', `${AGENT}.json`), JSON.stringify({
    // The record holds whole milliseconds, as JSON keeps them, and the Box inode time of that copy.
    files: [{ name: report.name, sizeBytes: report.sizeBytes, mtimeMs: Math.trunc(report.updatedAtMs),
      etag: report.etag, mtimeNs: 1 }],
    failed: ['notes.txt'],
  }));
  let digests = 0;
  const readForDigest = async (handle, path) => { digests++; return readLibraryFileFromDisk(path); };
  const commands = [], uploads = [];
  const options = { getAgentId: () => AGENT,
    remoteBox: { ensureReady: async () => ({ remoteAccessor: { get: () => ({}) } }),
      uploadFile: async (_ctx, _agentId, path, bytes) => { uploads.push({ path, bytes: bytes.length }); } },
    librarySync: {
      readLibraryFile: readForDigest,
      // The Box confirms report.csv (same mtime → same digest) and then finds only notes.txt missing.
      shell: async (_box, command) => {
        commands.push(command);
        if (command.includes('st_mtime_ns')) return { exitCode: 0, stdout: 'notes.txt 1700000000000000000\n' };
        return { exitCode: 0, stdout: command.includes('json.loads') ? '["notes.txt"]' : 'unchanged' };
      },
    } };
  const rules = await libraryRulesForTurn(options, fakeLibrary(), dataDirectory);
  assert.equal(digests, 0, 'the index ETag was used instead of hashing the files again');
  assert.equal(uploads.length, 1, 'only the failed file was sent this turn');
  assert.ok(sizeBefore > 0);
  assert.equal(uploads[0].bytes, 5);
  assert.match(uploads[0].path, /notes\.txt$/);
  assert.ok(commands[0].includes('report.csv'), 'report.csv was confirmed on the Box, not re-sent');
  const content = rules[0].content;
  assert.match(content, /report\.csv/);
  assert.match(content, /notes\.txt/);
  // Only the files whose upload went through are recorded as held, with the inode time the Box reported.
  const copy = JSON.parse(await readFile(join(dataDirectory, 'library-sync', `${AGENT}.json`), 'utf8'));
  // report.csv keeps the inode time it was confirmed at, so the next turn confirms it again instead of
  // re-sending it; notes.txt takes the inode time the Box reported after the upload.
  assert.deepEqual(copy.files.map(file => [file.name, file.mtimeNs]).sort(),
    [['notes.txt', 1700000000000000000], ['report.csv', 1]], 'a file that was copied is no longer retried');
  assert.equal(copy.failed, undefined, 'no record claims a file the Box never confirmed');
});

test('a file new to the Box is read once: its digest comes from the index and its bytes are sent once', async t => {
  fakeClock(t);
  const large = Buffer.alloc(4 * 1024 * 1024, 0x62);
  const { dataDirectory, AGENT } = await makeHost(t, { 'big.bin': large });
  let digests = 0;
  const uploads = [];
  const options = { getAgentId: () => AGENT,
    remoteBox: { ensureReady: async () => ({ remoteAccessor: { get: () => ({}) } }),
      uploadFile: async (_ctx, _agentId, path, bytes) => { uploads.push({ path, bytes }); } },
    librarySync: {
      readLibraryFile: async (handle, path) => { digests++; return readLibraryFileFromDisk(path); },
      // The Box has no copy yet: the prepare script says big.bin is missing, then the inode times come back.
      shell: async (_box, command) => ({ exitCode: 0,
        stdout: command.includes('st_mtime_ns') ? 'big.bin 1700000000000000000\n'
          : command.includes('json.loads') ? '["big.bin"]' : '' }),
    } };
  const rules = await libraryRulesForTurn(options, fakeLibrary(), dataDirectory);
  assert.equal(digests, 0, 'the digest came from the index, not a second read of the file');
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].bytes.length, large.length);
  assert.match(rules[0].content, /big\.bin/);
  // The upload is remembered with the Box inode time, so the next turn confirms instead of re-sending.
  const record = JSON.parse(await readFile(join(dataDirectory, 'library-sync', `${AGENT}.json`), 'utf8'));
  assert.deepEqual(record.files.map(file => [file.name, file.mtimeNs]), [['big.bin', 1700000000000000000]]);
});

test('a changed file is uploaded once and the next turn leaves it alone, with the real Box scripts', { skip: !canRunBoxScripts && 'needs bash and python3' }, async t => {
  // No fake clock here: the real prepare and confirm scripts run against a real directory.
  const { dataDirectory, AGENT } = await makeHost(t, {});
  const directory = await mkdtemp(join(tmpdir(), 'library-sync-box-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const box = {
    ensureReady: async () => ({ remoteAccessor: { get: () => ({ execute: async (_ctx, args) => {
      const run = spawnSync('bash', ['-c', args.command.replaceAll(directoryOnBox(AGENT), directory)], { encoding: 'utf8' });
      return { result: { case: 'success', value: { exitCode: run.status, stdout: run.stdout, stderr: run.stderr } } };
    } }) } }),
    uploads: [],
    async uploadFile(_ctx, _agentId, path, bytes) {
      this.uploads.push(path.split('/').pop());
      await mkdir(join(directory, '..'), { recursive: true });
      await mkdir(join(directory), { recursive: true });
      await writeFile(path.replaceAll(directoryOnBox(AGENT), directory), bytes);
    },
  };
  const store = await new Library(dataDirectory).load();
  await store.upload({ agentId: AGENT, fileName: 'a.md', contentType: 'text/markdown',
    base64: Buffer.from('# alpha').toString('base64') });
  // The runner's shell is where the deadline lives, so the turn goes through it here too.
  const options = { remoteBox: box, getAgentId: () => AGENT,
    librarySync: { shell: (accessor, command) => accessor().then(({ remoteAccessor }) =>
      remoteAccessor.get('shell').execute({}, { command })).then(result => result.result.value) } };
  await libraryRulesForTurn(options, fakeLibrary(), dataDirectory);
  assert.deepEqual(box.uploads, ['a.md'], 'the first turn sends the file');
  box.uploads.length = 0;
  await libraryRulesForTurn(options, fakeLibrary(), dataDirectory);
  assert.deepEqual(box.uploads, [], 'the second turn confirms the copy instead of sending it again');
  await store.upload({ agentId: AGENT, fileName: 'a.md', contentType: 'text/markdown',
    base64: Buffer.from('# alpha, edited').toString('base64') });
  await libraryRulesForTurn(options, fakeLibrary(), dataDirectory);
  assert.deepEqual(box.uploads, ['a.md'], 'only the edit is sent');
  assert.equal(await readFile(join(directory, 'a.md'), 'utf8'), '# alpha, edited');
});

test('withLocalLibraryRunner keeps the deadline around the rules it resolves', async t => {
  const clock = fakeClock(t);
  const { dataDirectory, AGENT } = await makeHost(t, { 'notes.txt': 'hello' });
  process.env.ROKBOT_DATA_DIR = dataDirectory;
  t.after(() => { delete process.env.ROKBOT_DATA_DIR; });
  const executed = [];
  const library = {
    ...fakeLibrary(),
    getComputerRecoveryBindings: () => ({ shellExecutorResource: { name: 'shell' }, buildHostShellArgs: args => args }),
  };
  class BaseRunner {
    constructor(options) { this.options = options; }
    async run() { return this.options.requestContext.resolveRules(); }
  }
  const Runner = withLocalLibraryRunner(BaseRunner, library);
  const logged = [];
  t.mock.method(console, 'error', (...args) => { logged.push(args.join(' ')); });
  let armed = false;
  deadlineArmed = () => !armed ? (armed = true) : false;
  const runner = new Runner({ getAgentId: () => AGENT, skillStore: {}, requestContext: { resolveRules: async () => [] },
    remoteBox: { ensureReady: async () => ({ remoteAccessor: { get: () => ({ execute: () => { executed.push(1); return hanging(); } }) } }),
      // The library step never reaches an upload: the Exec above never returns.
      uploadFile: async () => { throw new Error('unexpected upload'); } } });
  const started = Date.now();
  const pending = runner.run('hi').then(value => ({ value }), error => ({ error }));
  await settle(clock);
  assert.equal(clock.pending, 1, 'the sync deadline was started with the turn');
  clock.advance(LIBRARY_SYNC_TIMEOUT_MS);
  const outcome = await pending;
  // The turn keeps its other rules; the library rule is dropped and the deadline is why.
  assert.deepEqual(outcome.value, [], 'the turn goes on without the library rule');
  assert.equal(outcome.error, undefined);
  assert.ok(logged.some(line => /Library synchronization timed out/.test(line)),
    `the log names the deadline: ${JSON.stringify(logged)}`);
  assert.ok(Date.now() - started < 5_000);
  assert.equal(executed.length, 1, 'the Box Exec was started through the runner shell');
  assert.equal(clock.pending, 0);
});

test('settleWithin races a Box call against cancellation, then clears its listener', async () => {
  const controller = new AbortController();
  const stuck = settleWithin(new Promise(() => {}), controller.signal);
  assert.equal(controller.signal.listeners?.('abort')?.length ?? 1, 1);
  controller.abort(new Error('deadline'));
  await assert.rejects(stuck, /deadline/);
  const answered = new AbortController();
  assert.equal(await settleWithin(Promise.resolve('answered'), answered.signal), 'answered');
  assert.equal(controller.signal.listeners?.('abort')?.length ?? 0, 0, 'the deadline listener is removed');
  assert.equal(await settleWithin(Promise.resolve('unraced'), undefined), 'unraced');
});
