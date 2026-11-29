import { constructRecoveredModules } from './recovered-modules.mjs';
import { fileTransferPromptToolOverrides, wrapFileTransferPromptTools } from './file-transfer.mjs';
import { LOCAL_MODEL_IDENTITY_PROMPT_LINE } from './model-identity.mjs';

/** Normalize upstream Grok Bot branding in Host system prompt text without touching protocol/model IDs. */
export function rebrandPromptText(text) {
  if (typeof text !== 'string' || !/\bGrok\s*Bot\b/.test(text)) return text;
  return text.replace(/\bGrok\s*Bot\b/g, 'RokBot');
}

function rebrandPromptSections(sections) {
  if (!Array.isArray(sections)) return sections;
  return sections.map(section => {
    if (!section || typeof section !== 'object') return section;
    return {
      ...section,
      ...(typeof section.heading === 'string' ? { heading: rebrandPromptText(section.heading) } : {}),
      ...(typeof section.content === 'string' ? { content: rebrandPromptText(section.content) } : {}),
      ...(Array.isArray(section.body) ? { body: section.body.map(rebrandPromptText) } : {}),
    };
  });
}

/** Wrap upstream Prompt/tools bindings that emit hardcoded Grok Bot strings into prompt sections. */
export function wrapRebrandPromptTools(original) {
  if (!original || typeof original !== 'object') return original;
  const wrapped = { ...original };
  if (typeof original.SAND_EXECUTOR_LEAN_UNTRUSTED_CONTENT_SECTION === 'string') {
    wrapped.SAND_EXECUTOR_LEAN_UNTRUSTED_CONTENT_SECTION = rebrandPromptText(original.SAND_EXECUTOR_LEAN_UNTRUSTED_CONTENT_SECTION);
  }
  for (const name of ['spotlightPromptSection', 'renderBotFilesPrompt']) {
    if (typeof original[name] === 'function') {
      wrapped[name] = (...args) => rebrandPromptText(original[name](...args));
    }
  }
  return wrapped;
}

/** Recovered exports replaced before any dependent Prompt/tools module captures them. */
export const promptToolsOverrides = Object.freeze({
  SAND_MODEL_IDENTITY_PROMPT_LINE: () => LOCAL_MODEL_IDENTITY_PROMPT_LINE,
  SAND_SYSTEM_PROMPT_PREAMBLE: original => rebrandPromptText(original),
  sandBaseSystemPromptVariant: original => (...args) => rebrandPromptText(original(...args)),
  sandAutomationSubagentSystemPromptVariant: original => (...args) => rebrandPromptText(original(...args)),
  buildSandSubagentSystemPrompt: original => (...args) => rebrandPromptText(original(...args)),
  buildSandBaseSystemPromptSections: original => (...args) => rebrandPromptSections(original(...args)),
  buildSandAutomationSubagentSystemPromptSections: original => (...args) => rebrandPromptSections(original(...args)),
});

export async function installRecoveredPromptTools(library, directory) {
  const constructed = await constructRecoveredModules(
    library.promptToolsRecoveryPlan,
    wrapRebrandPromptTools(wrapFileTransferPromptTools(library.getPromptToolsRecoveryBindings())),
    directory,
    'Prompt/tools',
    { overrides: { ...fileTransferPromptToolOverrides(), ...promptToolsOverrides } },
  );
  const bindings = library.installRecoveredPromptTools(constructed.bindings);
  return { installed: true, factoryLifetime: 'Once per Host process, after Computer/Box and before Harness construction',
    bindings, sharedBindings: library.promptToolsRecoveryPlan.modules.flatMap(module => module.sharedExports ?? []),
    modules: constructed.modules, originalDependencyCount: constructed.originalDependencyCount };
}
