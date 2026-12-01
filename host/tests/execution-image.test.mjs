import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, posix, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

// The execution node image copies single files instead of whole directories, so a new
// relative import in one of them only fails once the image starts. Rebuild the image's /app
// layout from the Dockerfile's own COPY lines and load the entrypoint from there.
const HOST_DIR = resolve(import.meta.dirname, '..');
const DOCKERFILE = join(HOST_DIR, 'release/Dockerfile.execution');

function instructions(source) {
  const lines = source.replace(/\\\r?\n/g, ' ').split(/\r?\n/).map(line => line.trim());
  return lines.filter(line => line && !line.startsWith('#')).map(line => {
    const [keyword, ...rest] = line.split(/\s+/);
    return { keyword: keyword.toUpperCase(), args: rest };
  });
}

async function stageImage(root) {
  const steps = instructions(await readFile(DOCKERFILE, 'utf8'));
  let workdir = '/';
  let entrypoint;
  for (const { keyword, args } of steps) {
    if (keyword === 'WORKDIR') workdir = posix.resolve(workdir, args[0]);
    if (keyword === 'ENTRYPOINT') entrypoint = JSON.parse(args.join(' '));
    if (keyword !== 'COPY' || args.some(arg => arg.startsWith('--from='))) continue;
    const words = args.filter(arg => !arg.startsWith('--'));
    const destination = posix.resolve(workdir, words.pop());
    const intoDirectory = words.length > 1 || destination.endsWith('/') || args.at(-1).endsWith('/');
    for (const source of words) {
      const from = join(HOST_DIR, source);
      const isDirectory = (await stat(from)).isDirectory();
      const target = join(root, intoDirectory && !isDirectory ? posix.join(destination, posix.basename(source)) : destination);
      await mkdir(isDirectory ? target : dirname(target), { recursive: true });
      await cp(from, target, { recursive: true });
    }
  }
  return entrypoint;
}

test('the execution node image ships every module its gateway imports', async t => {
  const root = await mkdtemp(join(tmpdir(), 'rokbot-execution-image-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const entrypoint = await stageImage(root);
  assert.equal(entrypoint?.[0], 'node');
  const script = join(root, entrypoint[1]);
  // Importing does not start the gateway: it only listens when run as the main module.
  const loaded = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(script).href)})`], {
    cwd: root, encoding: 'utf8', timeout: 30_000,
  });
  assert.equal(loaded.status, 0, loaded.stderr || loaded.error?.message);
});
