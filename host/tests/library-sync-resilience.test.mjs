import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { Library } from '../server/library.mjs';
import { libraryRulesForTurn, withLocalLibraryRunner } from '../runtime/host-library-files.mjs';
import { syncSkillFiles } from '../runtime/skill-files.mjs';

const AGENT = 'abcdef01-0000-4000-8000-000000000001';
// The library copy runs a Python script on the Bot computer; the fake computer below runs it locally.
const canRunBoxScripts = process.platform !== 'win32' &&
  spawnSync('bash', ['-c', 'python3 -c pass']).status === 0;
const KILLED = { case: 'failure', value: { exitCode: -1, signal: 'SIGTERM', aborted: true, stderr: '' } };

class Rule { constructor(fields) { Object.assign(this, fields); } }
const fakeLibrary = () => ({
  createContext: () => ({ withCancel: () => [{}, () => {}] }),
  getComputerRecoveryBindings: () => ({ shellExecutorResource: 'shell', buildHostShellArgs: args => args }),
  CursorRule2: Rule,
  CursorRuleSource: { USER: 'user' },
  CursorRuleType: Rule,
  CursorRuleTypeGlobal: Rule,
});
class BaseRunner {
  constructor(options) {
    this.passedOptions = options;
    this.skillStore = options.skillStore;
  }
  setSkillStore(store) { this.store = store; }
}

/** A Bot computer whose /workspace is a local directory. `outcome` replaces every shell result. */
function fakeComputer(workspace, { outcome } = {}) {
  const uploads = [];
  const local = path => path.replace(/^\/workspace\//, `${workspace}/`);
  const shell = {
    async execute(_ctx, args) {
      if (outcome) return { result: outcome };
      const run = spawnSync('bash', ['-c', args.command.replaceAll('/workspace/', `${workspace}/`)], { encoding: 'utf8' });
      return { result: { case: 'success', value: { exitCode: run.status, stdout: run.stdout, stderr: run.stderr } } };
    },
  };
  return {
    uploads,
    ensureReady: async () => ({ remoteAccessor: { get: () => shell } }),
    async uploadFile(_ctx, _agentId, path, bytes) {
      uploads.push(path.split('/').pop());
      await writeFile(local(path), bytes);
    },
  };
}

async function setup(t) {
  const data = await mkdtemp(join(tmpdir(), 'rokbot-library-sync-'));
  const workspace = await mkdtemp(join(tmpdir(), 'rokbot-library-box-'));
  const previousDataDir = process.env.ROKBOT_DATA_DIR;
  process.env.ROKBOT_DATA_DIR = data;
  t.after(async () => {
    if (previousDataDir === undefined) delete process.env.ROKBOT_DATA_DIR;
    else process.env.ROKBOT_DATA_DIR = previousDataDir;
    await rm(data, { recursive: true, force: true });
    await rm(workspace, { recursive: true, force: true });
  });
  const store = await new Library(data).load();
  const put = (fileName, text) => store.upload({
    agentId: AGENT, fileName, contentType: 'text/markdown', base64: Buffer.from(text).toString('base64'),
  });
  return { data, workspace, put, copy: join(workspace, '.rokbot-library', AGENT) };
}

function captureErrors(t) {
  const lines = [];
  t.mock.method(console, 'error', (...args) => { lines.push(args.join(' ')); });
  return lines;
}

test('library sync uploads only the files that are missing or changed on the Bot computer', { skip: !canRunBoxScripts && 'needs bash and python3' }, async (t) => {
  const { data, workspace, put, copy } = await setup(t);
  await put('a.md', 'alpha');
  await put('b.md', 'bravo');
  const computer = fakeComputer(workspace);
  const options = { remoteBox: computer, getAgentId: () => AGENT };

  const rules = await libraryRulesForTurn(options, fakeLibrary(), data);
  assert.equal(rules.length, 1);
  assert.deepEqual(computer.uploads.sort(), ['a.md', 'b.md']);

  computer.uploads.length = 0;
  await libraryRulesForTurn(options, fakeLibrary(), data);
  assert.deepEqual(computer.uploads, [], 'an unchanged library is not uploaded again');

  computer.uploads.length = 0;
  await put('b.md', 'bravo, edited');
  await writeFile(join(copy, 'stray.txt'), 'no longer in the library');
  await libraryRulesForTurn(options, fakeLibrary(), data);
  assert.deepEqual(computer.uploads, ['b.md'], 'only the changed file is uploaded');
  assert.deepEqual((await readdir(copy)).sort(), ['a.md', 'b.md'], 'files that left the library are removed');
  assert.equal(await readFile(join(copy, 'b.md'), 'utf8'), 'bravo, edited');
});

test('library sync handles a file named __proto__ without skipping its upload', { skip: !canRunBoxScripts && 'needs bash and python3' }, async (t) => {
  const { data, workspace, put, copy } = await setup(t);
  await put('__proto__', 'reference content');
  const computer = fakeComputer(workspace);
  const options = { remoteBox: computer, getAgentId: () => AGENT };

  await libraryRulesForTurn(options, fakeLibrary(), data);
  assert.deepEqual(computer.uploads, ['__proto__']);
  assert.equal(await readFile(join(copy, '__proto__'), 'utf8'), 'reference content');

  computer.uploads.length = 0;
  await libraryRulesForTurn(options, fakeLibrary(), data);
  assert.deepEqual(computer.uploads, [], 'the same file is not uploaded again');
});

test('a failed library sync on the Bot computer does not drop the turn', async (t) => {
  const { workspace, put } = await setup(t);
  await put('a.md', 'alpha');
  const errors = captureErrors(t);
  const Runner = withLocalLibraryRunner(BaseRunner, fakeLibrary());
  const runner = new Runner({
    remoteBox: fakeComputer(workspace, { outcome: KILLED }), getAgentId: () => AGENT,
    skillStore: { setExecutionPaths() {} },
    requestContext: { resolveRules: async () => [{ from: 'context' }] },
  });

  const rules = await runner.passedOptions.requestContext.resolveRules();
  assert.deepEqual(rules, [{ from: 'context' }], 'the turn keeps the other rules and has no library copy to point at');
  assert.ok(errors.some(line => /library/.test(line) && /SIGTERM/.test(line) && /aborted/.test(line)),
    `the log names the shell outcome: ${JSON.stringify(errors)}`);
});

test('when a refresh fails, the Bot keeps the copy from the last successful sync', async (t) => {
  const { data, workspace, put } = await setup(t);
  await put('a.md', 'alpha');
  const synchronizedAt = '2026-12-01T02:38:59.820Z';
  await mkdir(join(data, 'library-sync'), { recursive: true });
  await writeFile(join(data, 'library-sync', `${AGENT}.json`), JSON.stringify({ synchronizedAt }));
  captureErrors(t);

  const rules = await libraryRulesForTurn(
    { remoteBox: fakeComputer(workspace, { outcome: KILLED }), getAgentId: () => AGENT }, fakeLibrary(), data);
  assert.equal(rules.length, 1, 'the library rule is kept');
  assert.match(rules[0].content, new RegExp(`/workspace/\\.rokbot-library/${AGENT}`));
  assert.ok(rules[0].content.includes(synchronizedAt), 'the rule says which copy is on the computer');
  assert.ok(rules[0].content.includes('"name":"a.md"'));
});

test('a failed skill sync names the shell outcome', async (t) => {
  const { data, workspace } = await setup(t);
  await writeFile(join(data, 'skill-catalog.json'), JSON.stringify({ skills: [{
    id: 'demo', enabled: true, current: 'v1',
    versions: [{ id: 'v1', files: [{ path: 'SKILL.md', encoding: 'utf8', content: '# D', sha256: 'abc' }] }],
  }] }));
  await assert.rejects(
    syncSkillFiles({ remoteBox: fakeComputer(workspace, { outcome: KILLED }), getAgentId: () => AGENT }, fakeLibrary(), data),
    /Skill synchronization failed on the execution node \(killed by signal SIGTERM \(aborted\)\)/,
  );
});
