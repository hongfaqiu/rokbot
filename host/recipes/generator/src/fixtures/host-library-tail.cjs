module.exports = { AnysphereAgent, LoopbackSandBox, PrivacyMode, activateHostLocale, createContext, ConversationStateStructure, SandHost, hostExtensionRegistry, startHostExtensions, startGatewayServer, bootSandHost, getSandRootDir, createHostMcp, createBoxSandMcpExec, McpResult, McpArgs, ConnectError, Code, ActionRequiredError, NonRetriableError, InputTokenLimitError, earliestAutomationNextRunAt, getSandAgentsRootDir, getSandProfilePath, readSandProfileHarness, readSandProfileServerId, computerUseExecutorResource, ComputerUseArgs, ComputerUseAction, ScreenshotAction, reportHostDiagnostic, SandMobilePushNotifier, AutoReviewService, SmartModeClassifierResult, SAND_AUTO_REVIEW_CLASSIFIER_SYSTEM_PROMPT, CLASSIFY_SAND_AUTO_REVIEW_ACTION_TOOL, CursorRule2, CursorRuleType, CursorRuleTypeGlobal, CursorRuleSource, readSandHostEnvironment, sandTurnDirectionEpochKey, PROMPT_ACCEPTANCE_STATUSES, SAND_DATA_JSON_MAX_BYTES, parseAgentId, readSandDataFileIfPresentSync, removeSandDataFileSync, reportFallbackUnlessAbsent, writeSandDataFileSync, createCounter, brandedHost, brandedId, assertValidSandAgentId, userFormDomainMetricTag, loggerKey, metricsKey, decideBoxHandBack, ExecClientMessage, ExecClientControlMessage, RemoteResourceAccessor, createContextPropagatingClient, ExecService, sandLocalToolScopeKey, SandDomainError, errorLogTag, realClock, SandAgentDb, SandAgentSessionStore, PromptAcceptanceLedger, RequestContext, RequestContextEnv, RequestContextResult, RequestContextSuccess, installRecoveredCore, storageRecoveryPlan, getStorageRecoveryBindings, installRecoveredStorage, workerPoolRecoveryPlan, getWorkerPoolRecoveryBindings, installRecoveredWorkerPool, hostKernelRecoveryPlan, getHostKernelRecoveryBindings, installRecoveredHostKernel, hostFlowRecoveryPlan, getHostFlowRecoveryBindings, installRecoveredHostFlow, hostExecutionRecoveryPlan, getHostExecutionRecoveryBindings, installRecoveredHostExecution, hostSessionRecoveryPlan, getHostSessionRecoveryBindings, installRecoveredHostSession, computerRecoveryPlan, getComputerRecoveryBindings, installRecoveredComputer };

function getSandEvalLib() {
  if (__sandEvalLib) return __sandEvalLib;
  __sandEvalLib = require(__sandEvalLibPath());
  __sandEvalLib.setSharedCoreBindings({ createContext, loggerKey, metricsKey, ConversationStateStructure, RequestContext, McpResult, McpArgs, PrivacyMode, ConnectError, Code, ActionRequiredError, NonRetriableError, InputTokenLimitError, SandDomainError, errorLogTag, ComputerUseArgs, ComputerUseAction, ScreenshotAction, CursorRule2, CursorRuleType, CursorRuleTypeGlobal, CursorRuleSource, sandTurnDirectionEpochKey, computerUseExecutorResource, shellExecutorResource, BoxFileUnreadableError, buildHostShellArgs, SandBoxDaemonUnreachableError, SandBoxNoMonitorAvailableError, SandBoxStartFailedError, SandBoxNotReadyError, SandBoxCallOutcomeUnknownError, SandBoxLookupUnavailableError, SandBoxFeatureUnsupportedError });
  return __sandEvalLib;
}
Object.defineProperties(module.exports, {
  SandAgentRunner: { enumerable: true, get: () => getSandEvalLib().SandAgentRunner },
  BasePromptBuilder: { enumerable: true, get: () => getSandEvalLib().BasePromptBuilder },
  BasePromptExecutor: { enumerable: true, get: () => getSandEvalLib().BasePromptExecutor },
  createHostRequestContext: { enumerable: true, get: () => getSandEvalLib().createHostRequestContext },
  resolveSandStreamTuning: { enumerable: true, get: () => getSandEvalLib().resolveSandStreamTuning },
  buildSubagentRevivalPrompt: { enumerable: true, get: () => getSandEvalLib().buildSubagentRevivalPrompt },
  createTurnSettle: { enumerable: true, get: () => getSandEvalLib().createTurnSettle },
  sanitizePromptSessionUsage: { enumerable: true, get: () => getSandEvalLib().sanitizePromptSessionUsage },
  createSingleUserComputer: { enumerable: true, get: () => getSandEvalLib().createSingleUserComputer },
  resolveSandUserComputer: { enumerable: true, get: () => getSandEvalLib().resolveSandUserComputer },
  MemoryFolderView: { enumerable: true, get: () => getSandEvalLib().MemoryFolderView },
  MEMORY_PROFILE_FILENAME: { enumerable: true, get: () => getSandEvalLib().MEMORY_PROFILE_FILENAME },
  MEMORY_LOG_DIRNAME: { enumerable: true, get: () => getSandEvalLib().MEMORY_LOG_DIRNAME },
  memoryLogFileName: { enumerable: true, get: () => getSandEvalLib().memoryLogFileName },
  appendMemoryFactToFile: { enumerable: true, get: () => getSandEvalLib().appendMemoryFactToFile },
  parseMemoryFolder: { enumerable: true, get: () => getSandEvalLib().parseMemoryFolder },
  recallMemoryFolder: { enumerable: true, get: () => getSandEvalLib().recallMemoryFolder },
  memoryIdFor: { enumerable: true, get: () => getSandEvalLib().memoryIdFor },
  memoryDedupeKey: { enumerable: true, get: () => getSandEvalLib().memoryDedupeKey },
  normalizeMemoryContent: { enumerable: true, get: () => getSandEvalLib().normalizeMemoryContent },
  removeMemoryFactFromFile: { enumerable: true, get: () => getSandEvalLib().removeMemoryFactFromFile },
  toolFrameworkRecoveryPlan: { enumerable: true, get: () => getSandEvalLib().toolFrameworkRecoveryPlan },
  getToolFrameworkRecoveryBindings: { enumerable: true, value: () => (typeof getSandEvalLib().getToolFrameworkRecoveryBindings === 'function' ? { ...getSandEvalLib().getToolFrameworkRecoveryBindings(), ...getSharedCanonicalOverlay() } : undefined) },
  installRecoveredToolFramework: { enumerable: true, value: (core) => getSandEvalLib().installRecoveredToolFramework(core) },
  engineRecoveryPlan: { enumerable: true, get: () => getSandEvalLib().engineRecoveryPlan },
  getEngineRecoveryBindings: { enumerable: true, value: () => (typeof getSandEvalLib().getEngineRecoveryBindings === 'function' ? { ...getSandEvalLib().getEngineRecoveryBindings(), ...getSharedCanonicalOverlay() } : undefined) },
  installRecoveredEngine: { enumerable: true, value: (core) => getSandEvalLib().installRecoveredEngine(core) },
  promptToolsRecoveryPlan: { enumerable: true, get: () => getSandEvalLib().promptToolsRecoveryPlan },
  getPromptToolsRecoveryBindings: { enumerable: true, value: () => (typeof getSandEvalLib().getPromptToolsRecoveryBindings === 'function' ? { ...getSandEvalLib().getPromptToolsRecoveryBindings(), ...getSharedCanonicalOverlay() } : undefined) },
  installRecoveredPromptTools: { enumerable: true, value: (core) => getSandEvalLib().installRecoveredPromptTools(core) },
  harnessRecoveryPlan: { enumerable: true, get: () => getSandEvalLib().harnessRecoveryPlan },
  getHarnessRecoveryBindings: { enumerable: true, value: () => (typeof getSandEvalLib().getHarnessRecoveryBindings === 'function' ? { ...getSandEvalLib().getHarnessRecoveryBindings(), ...getSharedCanonicalOverlay(), createTurnSettle: getSandEvalLib().createTurnSettle, sanitizePromptSessionUsage: getSandEvalLib().sanitizePromptSessionUsage } : undefined) },
  installRecoveredHarness: { enumerable: true, value: (core) => getSandEvalLib().installRecoveredHarness(core) },
});
function getSharedCanonicalOverlay() {
  if (__sharedCanonicalOverlay) return __sharedCanonicalOverlay;
  const lib = getSandEvalLib();
  __sharedCanonicalOverlay = typeof lib.getSharedCanonicalOverlay === 'function' ? lib.getSharedCanonicalOverlay() : {};
  return __sharedCanonicalOverlay;
}
