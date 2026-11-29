// Dynamic tail & recovery-bridge generator for host-library.cjs, sand-eval-library.cjs,
// and blob-worker-library.cjs, derived exclusively from the pinned 7891cb0 ASTs and
// recovered-core plans (never hardcoded stale symbol lists).
import { topLevelNames } from './ast.mjs';

export const SHARED_OVERLAY_KEYS = [
  'createContext', 'loggerKey', 'metricsKey', 'ConversationStateStructure',
  'RequestContext', 'McpResult', 'McpArgs', 'PrivacyMode', 'ConnectError', 'Code',
  'ActionRequiredError', 'NonRetriableError', 'InputTokenLimitError', 'SandDomainError',
  'errorLogTag', 'ComputerUseArgs', 'ComputerUseAction', 'ScreenshotAction',
  'CursorRule2', 'CursorRuleType', 'CursorRuleTypeGlobal', 'CursorRuleSource',
  'sandTurnDirectionEpochKey', 'computerUseExecutorResource', 'shellExecutorResource',
  'BoxFileUnreadableError', 'buildHostShellArgs', 'SandBoxDaemonUnreachableError',
  'SandBoxNoMonitorAvailableError', 'SandBoxStartFailedError', 'SandBoxNotReadyError',
  'SandBoxCallOutcomeUnknownError', 'SandBoxLookupUnavailableError', 'SandBoxFeatureUnsupportedError',
];

export const HOST_DIRECT_EXPORTS = [
  'AnysphereAgent', 'LoopbackSandBox', 'PrivacyMode', 'activateHostLocale', 'createContext',
  'ConversationStateStructure', 'SandHost', 'hostExtensionRegistry', 'startHostExtensions',
  'startGatewayServer', 'bootSandHost', 'getSandRootDir', 'createHostMcp', 'createBoxSandMcpExec',
  'McpResult', 'McpArgs', 'ConnectError', 'Code', 'ActionRequiredError', 'NonRetriableError',
  'InputTokenLimitError', 'earliestAutomationNextRunAt', 'getSandAgentsRootDir', 'getSandProfilePath',
  'readSandProfileHarness', 'readSandProfileServerId', 'computerUseExecutorResource', 'ComputerUseArgs',
  'ComputerUseAction', 'ScreenshotAction', 'reportHostDiagnostic', 'SandMobilePushNotifier',
  'AutoReviewService', 'SmartModeClassifierResult', 'SAND_AUTO_REVIEW_CLASSIFIER_SYSTEM_PROMPT',
  'CLASSIFY_SAND_AUTO_REVIEW_ACTION_TOOL', 'CursorRule2', 'CursorRuleType', 'CursorRuleTypeGlobal',
  'CursorRuleSource', 'readSandHostEnvironment', 'sandTurnDirectionEpochKey',
  'PROMPT_ACCEPTANCE_STATUSES', 'SAND_DATA_JSON_MAX_BYTES', 'parseAgentId',
  'readSandDataFileIfPresentSync', 'removeSandDataFileSync', 'reportFallbackUnlessAbsent',
  'writeSandDataFileSync', 'createCounter', 'brandedHost', 'brandedId', 'assertValidSandAgentId',
  'userFormDomainMetricTag', 'loggerKey', 'metricsKey', 'decideBoxHandBack', 'ExecClientMessage',
  'ExecClientControlMessage', 'RemoteResourceAccessor', 'createContextPropagatingClient',
  'ExecService', 'sandLocalToolScopeKey', 'SandDomainError', 'errorLogTag', 'realClock',
  'SandAgentDb', 'SandAgentSessionStore', 'PromptAcceptanceLedger', 'RequestContext',
  'RequestContextEnv', 'RequestContextResult', 'RequestContextSuccess',
];

// Lazy getters on host-library.cjs backed by sand-eval-library.cjs (7891cb0 real symbols only).
export const HOST_LAZY_SAND_EVAL_EXPORTS = [
  'SandAgentRunner', 'BasePromptBuilder', 'BasePromptExecutor',
  'resolveSandStreamTuning', 'buildSubagentRevivalPrompt', 'createTurnSettle',
  'sanitizePromptSessionUsage', 'createSingleUserComputer', 'resolveSandUserComputer',
  'MemoryFolderView', 'MEMORY_PROFILE_FILENAME', 'MEMORY_LOG_DIRNAME', 'memoryLogFileName',
  'appendMemoryFactToFile', 'parseMemoryFolder', 'recallMemoryFolder', 'memoryIdFor',
  'memoryDedupeKey', 'normalizeMemoryContent', 'removeMemoryFactFromFile',
];

export const SAND_EVAL_DIRECT_EXPORTS = [
  'SandAgentRunner', 'BasePromptBuilder', 'BasePromptExecutor', 'AnysphereAgent',
  'resolveSandStreamTuning', 'buildSubagentRevivalPrompt', 'createTurnSettle',
  'sanitizePromptSessionUsage', 'createSingleUserComputer', 'resolveSandUserComputer',
  'sandBaseSystemPromptVariant', 'sandAutomationSubagentSystemPromptVariant',
  'buildSandSubagentSystemPrompt', 'MemoryFolderView', 'MEMORY_PROFILE_FILENAME',
  'MEMORY_LOG_DIRNAME', 'memoryLogFileName', 'appendMemoryFactToFile', 'parseMemoryFolder',
  'recallMemoryFolder', 'memoryIdFor', 'memoryDedupeKey', 'normalizeMemoryContent',
  'removeMemoryFactFromFile',
];

function uniqueSorted(list) {
  return [...new Set(list)].sort();
}

function collectFamilySymbols(family, sourceFile, validNames) {
  const mods = family.modules.filter(m => (m.source ?? family.source.split('/').pop()) === sourceFile);
  const exports = [];
  const sharedExports = [];
  const deps = [];
  for (const m of mods) {
    exports.push(...(m.exports ?? []));
    sharedExports.push(...(m.sharedExports ?? []));
    deps.push(...(m.originalDependencies ?? []));
  }
  const ownSet = new Set([...exports, ...sharedExports]);
  const bindingNames = uniqueSorted([...deps, ...exports, ...sharedExports]).filter(n => validNames.has(n));
  const missing = uniqueSorted([...deps, ...exports, ...sharedExports]).filter(n => !validNames.has(n));
  return {
    exports: uniqueSorted(exports),
    sharedExports: uniqueSorted(sharedExports),
    ownSet,
    bindingNames,
    missing,
  };
}

function renderPlanLiteral(family) {
  const plan = {
    source: family.source,
    sourceSha256: family.sourceSha256,
    parser: family.parser,
    factoryLifetime: family.factoryLifetime,
    bindingPolicy: family.bindingPolicy,
    modules: family.modules.filter(m => !m.owner).map(m => ({
      name: m.name,
      label: m.label,
      source: m.source,
      dependencies: m.dependencies,
      recoveredDependencies: m.recoveredDependencies,
      originalDependencies: m.originalDependencies,
      globals: m.globals,
      exports: m.exports,
      sharedExports: m.sharedExports,
      ...(m.splitClass ? { splitClass: m.splitClass } : {}),
    })),
  };
  return JSON.stringify(plan);
}

function renderRecoveryFamilyBlock({
  planVar,
  installedVar,
  getFn,
  installFn,
  label,
  family,
  sourceFile,
  validNames,
  extraSpread = null,
  extraInstallCall = null,
  includePlan = true,
}) {
  const { exports, sharedExports, bindingNames, missing } = collectFamilySymbols(family, sourceFile, validNames);
  // Any non-host dependency (e.g. SandAgentRunner in host-execution) is supplied via extraSpread / cross-bundle.
  const unresolved = missing.filter(n => !extraSpread?.includes(n) && n !== 'SandAgentRunner');
  if (unresolved.length) {
    throw new Error(`${label} (${sourceFile}): unresolved symbols in bundle: ${unresolved.join(', ')}`);
  }
  const allRebound = [...exports, ...sharedExports];
  const spreadExpr = extraSpread ? `...${extraSpread}, ` : '';

  const hasDefineShim = bindingNames.includes('defineShim') && validNames.has('definedShimNames');
  const shimOverride = hasDefineShim
    ? ', defineShim: (def) => { definedShimNames.delete(def?.name); return defineShim(def); }'
    : '';

  const lines = [];
  if (includePlan) {
    lines.push(`const ${planVar} = ${renderPlanLiteral(family)};`);
  }
  lines.push(`let ${installedVar} = false;`);
  lines.push(`function ${getFn}() {`);
  if (extraSpread) {
    lines.push(`  const se = getSandEvalLib();`);
    lines.push(`  return { ${spreadExpr}${bindingNames.join(', ')}${shimOverride} };`);
  } else {
    lines.push(`  return { ${bindingNames.join(', ')}${shimOverride} };`);
  }
  lines.push(`}`);
  lines.push(`function ${installFn}(core) {`);
  lines.push(`  if (${installedVar}) throw new Error('${label} recovery already installed');`);
  for (const name of exports) {
    lines.push(`  if (typeof core[${JSON.stringify(name)}] !== 'function') throw new TypeError('Missing recovered ${label} callable: ${name}');`);
  }
  for (const name of sharedExports) {
    lines.push(`  if (core[${JSON.stringify(name)}] === undefined) throw new TypeError('Missing recovered ${label} shared value: ${name}');`);
  }
  for (const name of allRebound) {
    lines.push(`  ${name} = core[${JSON.stringify(name)}];`);
  }
  if (extraInstallCall) {
    lines.push(`  ${extraInstallCall}`);
  }
  if (allRebound.length) {
    lines.push(`  for (const name of ${JSON.stringify(allRebound)}) {`);
    lines.push(`    if (typeof module !== 'undefined' && module.exports && Object.hasOwn(module.exports, name)) module.exports[name] = core[name];`);
    lines.push(`  }`);
  }
  lines.push(`  ${installedVar} = true;`);
  const returnedNames = extraInstallCall
    ? uniqueSorted([...exports, ...(family.modules.filter(m => (m.source ?? family.source.split('/').pop()) !== sourceFile).flatMap(m => m.exports ?? []))])
    : exports;
  lines.push(`  return ${JSON.stringify(returnedNames)};`);
  lines.push(`}`);
  return lines.join('\n');
}

export function buildHostLibraryTail(sourcesByName, families) {
  const hm = sourcesByName['host-main.cjs'];
  const se = sourcesByName['sand-eval-runner.cjs'];
  const hmNames = topLevelNames(hm);
  const seNames = topLevelNames(se);

  for (const n of HOST_DIRECT_EXPORTS) {
    if (!hmNames.has(n)) throw new Error(`host-library direct export missing in host-main.cjs: ${n}`);
  }
  for (const n of SHARED_OVERLAY_KEYS) {
    if (!hmNames.has(n) || !seNames.has(n)) {
      throw new Error(`shared overlay key missing: ${n} (hm=${hmNames.has(n)}, se=${seNames.has(n)})`);
    }
  }
  for (const n of ['SandRunScheduler', 'PromptAcceptanceLedger', 'BoxHandoffService']) {
    if (!hmNames.has(n)) throw new Error(`core recovery symbol missing in host-main.cjs: ${n}`);
  }

  const byProv = new Map(families.map(f => [f.provenance, f]));
  const overlayList = SHARED_OVERLAY_KEYS.join(', ');

  const parts = [
    '',
    `function getSandEvalLib() {`,
    `  if (__sandEvalLib) return __sandEvalLib;`,
    `  __sandEvalLib = require(__sandEvalLibPath());`,
    `  __sandEvalLib.setSharedCoreBindings({ ${overlayList} });`,
    `  return __sandEvalLib;`,
    `}`,
    `function getSharedCanonicalOverlay() {`,
    `  return { ${overlayList} };`,
    `}`,
    `let recoveredCoreInstalled = false;`,
    `function installRecoveredCore(core) {`,
    `  if (recoveredCoreInstalled) throw new Error('Core recovery already installed');`,
    `  for (const name of ['SandRunScheduler', 'PromptAcceptanceLedger', 'BoxHandoffService']) {`,
    `    if (typeof core[name] !== 'function') throw new TypeError('Missing recovered Core callable: ' + name);`,
    `  }`,
    `  SandRunScheduler = core.SandRunScheduler;`,
    `  PromptAcceptanceLedger = core.PromptAcceptanceLedger;`,
    `  BoxHandoffService = core.BoxHandoffService;`,
    `  recoveredCoreInstalled = true;`,
    `  return ['SandRunScheduler', 'PromptAcceptanceLedger', 'BoxHandoffService'];`,
    `}`,
  ];

  parts.push(renderRecoveryFamilyBlock({
    planVar: 'storageRecoveryPlan',
    installedVar: 'recoveredStorageInstalled',
    getFn: 'getStorageRecoveryBindings',
    installFn: 'installRecoveredStorage',
    label: 'Storage',
    family: byProv.get('storage-provenance.json'),
    sourceFile: 'host-main.cjs',
    validNames: hmNames,
  }));

  parts.push(renderRecoveryFamilyBlock({
    planVar: 'workerPoolRecoveryPlan',
    installedVar: 'recoveredWorkerPoolInstalled',
    getFn: 'getWorkerPoolRecoveryBindings',
    installFn: 'installRecoveredWorkerPool',
    label: 'Worker pool',
    family: byProv.get('worker-pool-provenance.json'),
    sourceFile: 'host-main.cjs',
    validNames: hmNames,
  }));

  parts.push(renderRecoveryFamilyBlock({
    planVar: 'hostKernelRecoveryPlan',
    installedVar: 'recoveredHostKernelInstalled',
    getFn: 'getHostKernelRecoveryBindings',
    installFn: 'installRecoveredHostKernel',
    label: 'Host kernel',
    family: byProv.get('host-kernel-provenance.json'),
    sourceFile: 'host-main.cjs',
    validNames: hmNames,
  }));

  parts.push(renderRecoveryFamilyBlock({
    planVar: 'hostFlowRecoveryPlan',
    installedVar: 'recoveredHostFlowInstalled',
    getFn: 'getHostFlowRecoveryBindings',
    installFn: 'installRecoveredHostFlow',
    label: 'Host flow',
    family: byProv.get('host-flow-provenance.json'),
    sourceFile: 'host-main.cjs',
    validNames: hmNames,
    extraSpread: 'se.getTurnSettleRecoveryBindings()',
    extraInstallCall: 'getSandEvalLib().installRecoveredTurnSettle(core);',
  }));

  parts.push(renderRecoveryFamilyBlock({
    planVar: 'hostExecutionRecoveryPlan',
    installedVar: 'recoveredHostExecutionInstalled',
    getFn: 'getHostExecutionRecoveryBindings',
    installFn: 'installRecoveredHostExecution',
    label: 'Host execution/session',
    family: byProv.get('host-execution-provenance.json'),
    sourceFile: 'host-main.cjs',
    validNames: hmNames,
  }));

  parts.push(
    `const __origGetHostExecBindings = getHostExecutionRecoveryBindings;`,
    `getHostExecutionRecoveryBindings = function() {`,
    `  return { ...__origGetHostExecBindings(), SandAgentRunner: getSandEvalLib().SandAgentRunner };`,
    `};`,
  );

  parts.push(renderRecoveryFamilyBlock({
    planVar: 'hostSessionRecoveryPlan',
    installedVar: 'recoveredHostSessionInstalled',
    getFn: 'getHostSessionRecoveryBindings',
    installFn: 'installRecoveredHostSession',
    label: 'Host execution/session',
    family: byProv.get('host-session-provenance.json'),
    sourceFile: 'host-main.cjs',
    validNames: hmNames,
  }));

  parts.push(renderRecoveryFamilyBlock({
    planVar: 'computerRecoveryPlan',
    installedVar: 'recoveredComputerInstalled',
    getFn: 'getComputerRecoveryBindings',
    installFn: 'installRecoveredComputer',
    label: 'Computer/Box',
    family: byProv.get('computer-provenance.json'),
    sourceFile: 'host-main.cjs',
    validNames: hmNames,
    extraSpread: 'se.getComputerRunnerRecoveryBindings()',
    extraInstallCall: 'getSandEvalLib().installRecoveredComputerRunner(core);',
  }));

  const bridgeExports = [
    'installRecoveredCore',
    'storageRecoveryPlan', 'getStorageRecoveryBindings', 'installRecoveredStorage',
    'workerPoolRecoveryPlan', 'getWorkerPoolRecoveryBindings', 'installRecoveredWorkerPool',
    'hostKernelRecoveryPlan', 'getHostKernelRecoveryBindings', 'installRecoveredHostKernel',
    'hostFlowRecoveryPlan', 'getHostFlowRecoveryBindings', 'installRecoveredHostFlow',
    'hostExecutionRecoveryPlan', 'getHostExecutionRecoveryBindings', 'installRecoveredHostExecution',
    'hostSessionRecoveryPlan', 'getHostSessionRecoveryBindings', 'installRecoveredHostSession',
    'computerRecoveryPlan', 'getComputerRecoveryBindings', 'installRecoveredComputer',
  ];

  const allDirect = [...HOST_DIRECT_EXPORTS, ...bridgeExports];
  parts.push(`module.exports = { ${allDirect.join(', ')} };`);

  const lazyProps = [
    ...HOST_LAZY_SAND_EVAL_EXPORTS.map(n => `  ${n}: { enumerable: true, get: () => getSandEvalLib().${n} },`),
    `  toolFrameworkRecoveryPlan: { enumerable: true, get: () => getSandEvalLib().toolFrameworkRecoveryPlan },`,
    `  getToolFrameworkRecoveryBindings: { enumerable: true, value: () => ({ ...getSandEvalLib().getToolFrameworkRecoveryBindings(), ...getSharedCanonicalOverlay() }) },`,
    `  installRecoveredToolFramework: { enumerable: true, value: (core) => getSandEvalLib().installRecoveredToolFramework(core) },`,
    `  engineRecoveryPlan: { enumerable: true, get: () => getSandEvalLib().engineRecoveryPlan },`,
    `  getEngineRecoveryBindings: { enumerable: true, value: () => ({ ...getSandEvalLib().getEngineRecoveryBindings(), ...getSharedCanonicalOverlay() }) },`,
    `  installRecoveredEngine: { enumerable: true, value: (core) => getSandEvalLib().installRecoveredEngine(core) },`,
    `  promptToolsRecoveryPlan: { enumerable: true, get: () => getSandEvalLib().promptToolsRecoveryPlan },`,
    `  getPromptToolsRecoveryBindings: { enumerable: true, value: () => ({ ...getSandEvalLib().getPromptToolsRecoveryBindings(), ...getSharedCanonicalOverlay() }) },`,
    `  installRecoveredPromptTools: { enumerable: true, value: (core) => getSandEvalLib().installRecoveredPromptTools(core) },`,
    `  harnessRecoveryPlan: { enumerable: true, get: () => getSandEvalLib().harnessRecoveryPlan },`,
    `  getHarnessRecoveryBindings: { enumerable: true, value: () => ({ ...getSandEvalLib().getHarnessRecoveryBindings(), ...getSharedCanonicalOverlay(), createTurnSettle: getSandEvalLib().createTurnSettle, sanitizePromptSessionUsage: getSandEvalLib().sanitizePromptSessionUsage }) },`,
    `  installRecoveredHarness: { enumerable: true, value: (core) => getSandEvalLib().installRecoveredHarness(core) },`,
  ];
  parts.push(`Object.defineProperties(module.exports, {\n${lazyProps.join('\n')}\n});`);
  parts.push('');
  return {
    tail: parts.join('\n'),
    exported: [
      ...HOST_DIRECT_EXPORTS,
      ...HOST_LAZY_SAND_EVAL_EXPORTS,
      'installRecoveredCore',
      'harnessRecoveryPlan', 'getHarnessRecoveryBindings', 'installRecoveredHarness',
      'engineRecoveryPlan', 'getEngineRecoveryBindings', 'installRecoveredEngine',
      'hostFlowRecoveryPlan', 'getHostFlowRecoveryBindings', 'installRecoveredHostFlow',
      'hostSessionRecoveryPlan', 'getHostSessionRecoveryBindings', 'installRecoveredHostSession',
      'hostExecutionRecoveryPlan', 'getHostExecutionRecoveryBindings', 'installRecoveredHostExecution',
      'computerRecoveryPlan', 'getComputerRecoveryBindings', 'installRecoveredComputer',
      'promptToolsRecoveryPlan', 'getPromptToolsRecoveryBindings', 'installRecoveredPromptTools',
      'storageRecoveryPlan', 'getStorageRecoveryBindings', 'installRecoveredStorage',
      'workerPoolRecoveryPlan', 'getWorkerPoolRecoveryBindings', 'installRecoveredWorkerPool',
      'hostKernelRecoveryPlan', 'getHostKernelRecoveryBindings', 'installRecoveredHostKernel',
      'toolFrameworkRecoveryPlan', 'getToolFrameworkRecoveryBindings', 'installRecoveredToolFramework',
    ],
  };
}

export function buildSandEvalLibraryTail(sourcesByName, families) {
  const se = sourcesByName['sand-eval-runner.cjs'];
  const seNames = topLevelNames(se);
  for (const n of SAND_EVAL_DIRECT_EXPORTS) {
    if (!seNames.has(n)) throw new Error(`sand-eval-library direct export missing in sand-eval-runner.cjs: ${n}`);
  }
  const byProv = new Map(families.map(f => [f.provenance, f]));

  const parts = [''];
  // Shared overlay setter
  parts.push(`let __sharedCoreBindings = {};`);
  parts.push(`function setSharedCoreBindings(shared) {`);
  parts.push(`  __sharedCoreBindings = { ...shared };`);
  for (const n of SHARED_OVERLAY_KEYS) {
    if (!seNames.has(n)) throw new Error(`shared overlay key missing in sand-eval-runner.cjs: ${n}`);
    parts.push(`  if (shared[${JSON.stringify(n)}] !== undefined) ${n} = shared[${JSON.stringify(n)}];`);
  }
  parts.push(`}`);

  // Cross-bundle runner-side helpers for host-flow (turn-settle) and computer
  const turnSettleSyms = collectFamilySymbols(byProv.get('host-flow-provenance.json'), 'sand-eval-runner.cjs', seNames);
  if (turnSettleSyms.missing.length) {
    throw new Error(`turn-settle unresolved in sand-eval-runner.cjs: ${turnSettleSyms.missing.join(', ')}`);
  }
  parts.push(`function getTurnSettleRecoveryBindings() {`);
  parts.push(`  return { ${turnSettleSyms.bindingNames.join(', ')} };`);
  parts.push(`}`);
  parts.push(`function installRecoveredTurnSettle(core) {`);
  for (const name of [...turnSettleSyms.exports, ...turnSettleSyms.sharedExports]) {
    parts.push(`  if (core[${JSON.stringify(name)}] !== undefined) { ${name} = core[${JSON.stringify(name)}]; if (typeof module !== 'undefined' && module.exports && Object.hasOwn(module.exports, ${JSON.stringify(name)})) module.exports[${JSON.stringify(name)}] = core[${JSON.stringify(name)}]; }`);
  }
  parts.push(`}`);

  const compRunnerSyms = collectFamilySymbols(byProv.get('computer-provenance.json'), 'sand-eval-runner.cjs', seNames);
  if (compRunnerSyms.missing.length) {
    throw new Error(`computer-runner unresolved in sand-eval-runner.cjs: ${compRunnerSyms.missing.join(', ')}`);
  }
  parts.push(`function getComputerRunnerRecoveryBindings() {`);
  parts.push(`  return { ${compRunnerSyms.bindingNames.join(', ')} };`);
  parts.push(`}`);
  parts.push(`function installRecoveredComputerRunner(core) {`);
  for (const name of [...compRunnerSyms.exports, ...compRunnerSyms.sharedExports]) {
    parts.push(`  if (core[${JSON.stringify(name)}] !== undefined) { ${name} = core[${JSON.stringify(name)}]; if (typeof module !== 'undefined' && module.exports && Object.hasOwn(module.exports, ${JSON.stringify(name)})) module.exports[${JSON.stringify(name)}] = core[${JSON.stringify(name)}]; }`);
  }
  parts.push(`}`);

  parts.push(renderRecoveryFamilyBlock({
    planVar: 'toolFrameworkRecoveryPlan',
    installedVar: 'recoveredToolFrameworkInstalled',
    getFn: 'getToolFrameworkRecoveryBindings',
    installFn: 'installRecoveredToolFramework',
    label: 'Tool framework',
    family: byProv.get('tool-framework-provenance.json'),
    sourceFile: 'sand-eval-runner.cjs',
    validNames: seNames,
  }));

  parts.push(renderRecoveryFamilyBlock({
    planVar: 'engineRecoveryPlan',
    installedVar: 'recoveredEngineInstalled',
    getFn: 'getEngineRecoveryBindings',
    installFn: 'installRecoveredEngine',
    label: 'Engine',
    family: byProv.get('engine-provenance.json'),
    sourceFile: 'sand-eval-runner.cjs',
    validNames: seNames,
  }));

  parts.push(renderRecoveryFamilyBlock({
    planVar: 'promptToolsRecoveryPlan',
    installedVar: 'recoveredPromptToolsInstalled',
    getFn: 'getPromptToolsRecoveryBindings',
    installFn: 'installRecoveredPromptTools',
    label: 'Prompt/tools',
    family: byProv.get('prompt-tools-provenance.json'),
    sourceFile: 'sand-eval-runner.cjs',
    validNames: seNames,
  }));

  parts.push(renderRecoveryFamilyBlock({
    planVar: 'harnessRecoveryPlan',
    installedVar: 'recoveredHarnessInstalled',
    getFn: 'getHarnessRecoveryBindings',
    installFn: 'installRecoveredHarness',
    label: 'Harness',
    family: byProv.get('harness-provenance.json'),
    sourceFile: 'sand-eval-runner.cjs',
    validNames: seNames,
  }));

  const bridgeExports = [
    'setSharedCoreBindings',
    'getTurnSettleRecoveryBindings', 'installRecoveredTurnSettle',
    'getComputerRunnerRecoveryBindings', 'installRecoveredComputerRunner',
    'toolFrameworkRecoveryPlan', 'getToolFrameworkRecoveryBindings', 'installRecoveredToolFramework',
    'engineRecoveryPlan', 'getEngineRecoveryBindings', 'installRecoveredEngine',
    'promptToolsRecoveryPlan', 'getPromptToolsRecoveryBindings', 'installRecoveredPromptTools',
    'harnessRecoveryPlan', 'getHarnessRecoveryBindings', 'installRecoveredHarness',
  ];

  const allExports = [...SAND_EVAL_DIRECT_EXPORTS, ...bridgeExports];
  parts.push(`module.exports = { ${allExports.join(', ')} };`);
  parts.push('');
  return { tail: parts.join('\n'), exported: allExports };
}

export function buildBlobWorkerLibraryTail(sourcesByName, families) {
  const bw = sourcesByName['agent-isolation/agent-store-worker.cjs'];
  const bwNames = topLevelNames(bw);
  const fam = families.find(f => f.provenance === 'blob-worker-provenance.json');
  if (!fam) throw new Error('Missing blob-worker-provenance.json');
  const syms = collectFamilySymbols(fam, 'agent-store-worker.cjs', bwNames);
  // Note: modules inside blob-worker-provenance use source='agent-isolation/agent-store-worker.cjs'
  const modSyms = collectFamilySymbols(fam, 'agent-isolation/agent-store-worker.cjs', bwNames);
  const exports = uniqueSorted([...syms.exports, ...modSyms.exports]);
  const sharedExports = uniqueSorted([...syms.sharedExports, ...modSyms.sharedExports]);
  const bindingNames = uniqueSorted([...syms.bindingNames, ...modSyms.bindingNames]);
  const missing = uniqueSorted([...syms.missing, ...modSyms.missing]);
  if (missing.length) {
    throw new Error(`blob-worker unresolved in agent-store-worker.cjs: ${missing.join(', ')}`);
  }

  const allRebound = [...exports, ...sharedExports];
  const lines = [
    '',
    `// Original automatic worker entry removed; runtime owns lifecycle.`,
    `const blobWorkerRecoveryPlan = ${renderPlanLiteral(fam)};`,
    `let recoveredBlobWorkerInstalled = false;`,
    `function getBlobWorkerRecoveryBindings() {`,
    `  return { ${bindingNames.join(', ')} };`,
    `}`,
    `function installRecoveredBlobWorker(core) {`,
    `  if (recoveredBlobWorkerInstalled) throw new Error('Blob worker recovery already installed');`,
    ...exports.map(n => `  if (typeof core[${JSON.stringify(n)}] !== 'function') throw new TypeError('Missing recovered worker callable: ${n}');`),
    ...sharedExports.map(n => `  if (core[${JSON.stringify(n)}] === undefined) throw new TypeError('Missing recovered worker shared value: ${n}');`),
    ...allRebound.map(n => `  ${n} = core[${JSON.stringify(n)}];`),
    `  for (const name of ${JSON.stringify(allRebound)}) {`,
    `    if (typeof module !== 'undefined' && module.exports && Object.hasOwn(module.exports, name)) module.exports[name] = core[name];`,
    `  }`,
    `  recoveredBlobWorkerInstalled = true;`,
    `  return ${JSON.stringify(exports)};`,
    `}`,
    `module.exports = { blobWorkerRecoveryPlan, getBlobWorkerRecoveryBindings, installRecoveredBlobWorker };`,
    '',
  ];
  return {
    tail: lines.join('\n'),
    bindings: exports,
    sharedBindings: sharedExports,
  };
}
