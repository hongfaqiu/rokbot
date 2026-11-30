import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { installRecoveredHarness } from './recovered-harness.mjs';
import { installRecoveredEngine } from './recovered-engine.mjs';
import { installRecoveredHostFlow } from './recovered-host-flow.mjs';
import { installRecoveredHostExecutionAndSession } from './recovered-host-execution.mjs';
import { installRecoveredComputer } from './recovered-computer.mjs';
import { installRecoveredWorkerPool } from './recovered-worker-pool.mjs';
import { installRecoveredStorage } from './recovered-storage.mjs';
import { installRecoveredPromptTools } from './recovered-prompt-tools.mjs';
import { installRecoveredHostKernel } from './recovered-host-kernel.mjs';
import { installRecoveredToolFramework } from './recovered-tool-framework.mjs';
import inputs from '../recipes/host/manifest.json' with { type: 'json' };

const PROVENANCE_FILES = [
  'provenance.json',
  'acceptance-provenance.json',
  'handoff-provenance.json',
  'host-flow-provenance.json',
  'storage-provenance.json',
  'worker-pool-provenance.json',
  'tool-framework-provenance.json',
  'engine-provenance.json',
  'computer-provenance.json',
  'prompt-tools-provenance.json',
  'harness-provenance.json',
  'host-execution-provenance.json',
  'host-session-provenance.json',
  'host-kernel-provenance.json',
];

function isExpectedProvenanceSource(manifest) {
  if (typeof manifest.source === 'string') {
    const expectedSource = manifest.source.endsWith('sand-eval-runner.cjs')
      ? inputs.sourceSha256['sand-eval-runner.cjs']
      : inputs.sourceSha256['host-main.cjs'];
    return manifest.sourceSha256 === expectedSource;
  }
  return Object.values(inputs.sourceSha256).includes(manifest.sourceSha256);
}

/** Install editable recovery modules before any Host service is constructed. */
export async function loadRecoveredHostCore(library, directory) {
  const modules = [];
  const seenFiles = new Set();
  let scanDirectoryModules = false;
  for (const filename of PROVENANCE_FILES) {
    const manifest = JSON.parse(await readFile(join(directory, filename), 'utf8'));
    if (!isExpectedProvenanceSource(manifest)) {
      throw new Error(`Unexpected recovered source: ${filename}`);
    }
    if (Array.isArray(manifest.modules)) {
      for (const entry of manifest.modules) {
        if (basename(entry.name) !== entry.name) throw new Error('Invalid recovered module filename');
        const bytes = await readFile(join(directory, entry.name));
        const sha256 = createHash('sha256').update(bytes).digest('hex');
        seenFiles.add(entry.name);
        modules.push({ file: entry.name, sha256, generatedSha256: entry.sha256, modified: sha256 !== entry.sha256 });
      }
    } else {
      if (typeof manifest.targetSha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(manifest.targetSha256)) {
        throw new Error(`Invalid recovered provenance targetSha256: ${filename}`);
      }
      if (typeof manifest.target === 'string' && basename(manifest.target) === manifest.target) {
        const targetBytes = await readFile(join(directory, manifest.target));
        const targetSha256 = createHash('sha256').update(targetBytes).digest('hex');
        if (targetSha256 !== manifest.targetSha256) {
          throw new Error(`Recovered target checksum mismatch: ${filename}`);
        }
      }
      scanDirectoryModules = true;
    }
  }
  const load = name => import(pathToFileURL(join(directory, name)).href);
  if (scanDirectoryModules) {
    const entries = (await readdir(directory)).filter(name => name.endsWith('.mjs')).sort();
    for (const file of entries) {
      if (seenFiles.has(file)) continue;
      const bytes = await readFile(join(directory, file));
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      seenFiles.add(file);
      modules.push({ file, sha256, generatedSha256: sha256, modified: false });
      await load(file);
    }
  }
  const [scheduler, acceptance, handoff] = await Promise.all([
    load('run-scheduler.mjs'), load('prompt-acceptance.mjs'), load('box-handoff.mjs'),
  ]);
  handoff.configureBoxHandoffProtocol({
    computerUseExecutorResource: library.computerUseExecutorResource,
    ComputerUseArgs: library.ComputerUseArgs,
    ComputerUseAction: library.ComputerUseAction,
    ScreenshotAction: library.ScreenshotAction,
    assertValidSandAgentId: library.assertValidSandAgentId,
    brandedHost: library.brandedHost,
    brandedId: library.brandedId,
    createCounter: library.createCounter,
    decideBoxHandBack: library.decideBoxHandBack,
    errorLogTag: library.errorLogTag,
    loggerKey: library.loggerKey,
    userFormDomainMetricTag: library.userFormDomainMetricTag,
  });
  acceptance.configureAcceptanceRuntime({
    reportHostDiagnostic: library.reportHostDiagnostic,
    PROMPT_ACCEPTANCE_STATUSES: library.PROMPT_ACCEPTANCE_STATUSES,
    SAND_DATA_JSON_MAX_BYTES: library.SAND_DATA_JSON_MAX_BYTES,
    parseAgentId: library.parseAgentId,
    readSandDataFileIfPresentSync: library.readSandDataFileIfPresentSync,
    removeSandDataFileSync: library.removeSandDataFileSync,
    reportFallbackUnlessAbsent: library.reportFallbackUnlessAbsent,
    writeSandDataFileSync: library.writeSandDataFileSync,
  });
  const bindings = library.installRecoveredCore({ SandRunScheduler: scheduler.SandRunScheduler,
    PromptAcceptanceLedger: acceptance.PromptAcceptanceLedger, BoxHandoffService: handoff.BoxHandoffService });
  const hostFlow = await installRecoveredHostFlow(library, directory);
  const storage = await installRecoveredStorage(library, directory);
  const { blobWorker, ...workerPool } = await installRecoveredWorkerPool(library, directory);
  const toolFramework = await installRecoveredToolFramework(library, directory);
  const engine = await installRecoveredEngine(library, directory);
  const computer = await installRecoveredComputer(library, directory);
  const promptTools = await installRecoveredPromptTools(library, directory);
  const harness = await installRecoveredHarness(library, directory);
  const { hostExecution, hostSession, jointFactoryOrder } = await installRecoveredHostExecutionAndSession(library, directory);
  const hostKernel = await installRecoveredHostKernel(library, directory);
  return { mode: 'recovered', directory, bindings: [...bindings, ...hostFlow.bindings, ...storage.bindings, ...workerPool.bindings, ...toolFramework.bindings, ...engine.bindings, ...computer.bindings, ...promptTools.bindings, ...harness.bindings, ...hostExecution.bindings, ...hostSession.bindings, ...hostKernel.bindings],
    modules: [...modules, ...blobWorker.modules], hostFlow, storage, workerPool, blobWorker, toolFramework, engine, computer, promptTools, harness, hostExecution, hostSession, hostKernel, jointFactoryOrder };
}
