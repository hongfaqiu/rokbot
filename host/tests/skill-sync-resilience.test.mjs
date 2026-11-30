import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';

const fakeLibrary = () => ({
  createContext: () => ({ withCancel: () => [{}, () => {}] }),
  getComputerRecoveryBindings: () => ({
    shellExecutorResource: 'shell',
    buildHostShellArgs: ({ command }) => ({ command }),
  }),
});
class BaseRunner {
  constructor(options) {
    this.passedOptions = options;
    this.skillStore = options.skillStore;
  }
  setSkillStore(store) { this.store = store; }
}
async function withDataDir(t, fn) {
  const dir = await mkdtemp(join(tmpdir(), 'rokbot-skill-sync-'));
  const prev = process.env.ROKBOT_DATA_DIR;
  process.env.ROKBOT_DATA_DIR = dir;
  t.after(async () => {
    if (prev === undefined) delete process.env.ROKBOT_DATA_DIR;
    else process.env.ROKBOT_DATA_DIR = prev;
    await rm(dir, { recursive: true, force: true });
  });
  return fn(dir);
}
// syncSkillFiles' 3rd parameter `data` is bound from ROKBOT_DATA_DIR at call time.
// Verify the box path is actually reached before asserting degradation.
test('cold box exec node: resolveRules degrades instead of dropping the turn', async (t) => {
  await withDataDir(t, async (dir) => {
    await writeFile(join(dir, 'skill-catalog.json'), JSON.stringify({ skills: [{
      id: 'demo', enabled: true, current: 'v1',
      versions: [{ id: 'v1', files: [{ path: 'SKILL.md', encoding: 'utf8', content: '# D', sha256: 'abc' }] }],
    }] }));
    const { syncSkillFiles, withLocalLibraryRunner } = await import('../runtime/host-library-files.mjs')
      .then(async m => ({ ...m, syncSkillFiles: (await import('../runtime/skill-files.mjs')).syncSkillFiles }));
    const library = fakeLibrary();
    let readyCalls = 0;
    const coldBox = { ensureReady: async () => { readyCalls++; throw new Error('box:1337 not ready'); }, uploadFile: async () => {} };
    // sanity: syncSkillFiles with this exact box rejects (box path is reached)
    let directRejected = false;
    try { await syncSkillFiles({ remoteBox: coldBox, getAgentId: () => 'abcdef01' }, library, dir); }
    catch { directRejected = true; }
    assert.equal(directRejected, true, 'sanity: cold box makes syncSkillFiles reject');
    assert.ok(readyCalls >= 1, 'sanity: box path reached');

    // Now the runner path. Use a fresh box so owners WeakMap has no cached pending.
    readyCalls = 0;
    const coldBox2 = { ensureReady: async () => { readyCalls++; throw new Error('box:1337 not ready'); }, uploadFile: async () => {} };
    const options = {
      remoteBox: coldBox2, getAgentId: () => 'abcdef01',
      skillStore: { setExecutionPaths() {} },
      requestContext: { resolveRules: async () => [{ from: 'context' }] },
    };
    const Runner = withLocalLibraryRunner(BaseRunner, library);
    const runner = new Runner(options);
    const rules = await runner.passedOptions.requestContext.resolveRules();
    assert.ok(readyCalls >= 1, 'runner path reached the box too');
    assert.deepEqual(rules, [{ from: 'context' }]);
  });
});
