// Extract all 112 recovered-core/stable/*.mjs modules and 15 *-provenance.json manifests
// directly from the pinned 7891cb0 ASTs, with full scope & syntax verification.
import { parse } from '@babel/parser';
import { createHash } from 'node:crypto';
import { declaration, patterns, topLevel, topLevelNames, unitOf, walk } from './ast.mjs';
import { analyzeBundle, freeIdentifiers, JS_BUILTINS, statementBindings } from './scope.mjs';
import { FAMILIES, REQUIRED_MODULE_EXPORTS } from './specs.mjs';

const REQUIRE_STUB_HEADER = [
  `import { createRequire as __rokbotCreateRequire } from 'node:module';`,
  `const __rokbotRawRequire = __rokbotCreateRequire(import.meta.url);`,
  `const require = (id) => {`,
  `  try { return __rokbotRawRequire(id); } catch (err) {`,
  `    if (err && err.code === 'MODULE_NOT_FOUND' && (id === 'piscina' || id.startsWith('tree-sitter'))) {`,
  `      if (id === 'piscina') return class PiscinaStub { async run() { throw new Error('piscina unavailable'); } async destroy() {} };`,
  `      return class TreeSitterStub { static async init() {} setLanguage() {} parse() { return { rootNode: { children: [], descendantForPosition: () => null } }; } };`,
  `    }`,
  `    throw err;`,
  `  }`,
  `};`,
].join('\n');

const ACCEPTANCE_REQUIRE_HEADER = [
  `import { createRequire as __rokbotCreateRequire } from 'node:module';`,
  `const require = __rokbotCreateRequire(import.meta.url);`,
].join('\n');

const FAMILY_LABEL = new Map([
  ['blob-worker-provenance.json', 'Blob worker'],
  ['storage-provenance.json', 'Storage'],
  ['worker-pool-provenance.json', 'Worker pool'],
  ['host-kernel-provenance.json', 'Host kernel'],
  ['host-flow-provenance.json', 'Host flow'],
  ['host-execution-provenance.json', 'Host execution/session'],
  ['host-session-provenance.json', 'Host execution/session'],
  ['computer-provenance.json', 'Computer/Box'],
  ['tool-framework-provenance.json', 'Tool framework'],
  ['engine-provenance.json', 'Engine'],
  ['prompt-tools-provenance.json', 'Prompt/tools'],
  ['harness-provenance.json', 'Harness'],
]);

const sha256 = value => createHash('sha256').update(value).digest('hex');

function lineAt(lineStarts, offset) {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lineStarts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

function buildLineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

function buildUnitOccurrences(source) {
  if (source._unitOccurrences) return source._unitOccurrences;
  const re = /^\/\/ ((?:\.\.\/)?(?:src|packages|dune)\/[^\n]+)$/gm;
  const matches = [...source.text.matchAll(re)];
  const map = new Map();
  for (let i = 0; i < matches.length; i += 1) {
    const start = matches[i].index;
    const end = i + 1 < matches.length ? matches[i + 1].index : source.text.length;
    const label = matches[i][1];
    if (!map.has(label)) map.set(label, []);
    map.get(label).push({ start, end, label });
  }
  source._unitOccurrences = map;
  return map;
}

function isInitCall(stmt) {
  return (
    stmt.type === 'ExpressionStatement'
    && stmt.expression?.type === 'CallExpression'
    && stmt.expression.callee?.type === 'Identifier'
    && stmt.expression.callee.name.startsWith('init_')
    && stmt.expression.arguments.length === 0
  );
}

function isImportNodeVar(stmt) {
  return (
    stmt.type === 'VariableDeclaration'
    && stmt.declarations.length === 1
    && stmt.declarations[0].id?.type === 'Identifier'
    && stmt.declarations[0].id.name.startsWith('import_')
  );
}

function findStmtIndex(list, pred, desc) {
  const idx = list.findIndex(pred);
  if (idx < 0) throw new Error(`Cannot locate slice boundary: ${desc}`);
  return idx;
}

function stmtHasDecl(stmt, name) {
  return statementBindings(stmt).some(b => b.name === name);
}

function stmtHasPrefix(stmt, prefix) {
  return statementBindings(stmt).some(b => b.name.startsWith(prefix));
}

function resolveModuleStatements(source, modSpec) {
  const { statements } = analyzeBundle(source);
  const occMap = buildUnitOccurrences(source);
  const labels = [modSpec.sourceLabel, ...(modSpec.extraSourceLabels ?? [])];
  const unitSlices = [];

  for (const lbl of labels) {
    const occs = occMap.get(lbl);
    if (!occs || occs.length === 0) throw new Error(`${source.name}: missing unit ${lbl}`);
    // A unit label can be emitted more than once (esbuild splits one source file into several
    // chunks). Without an explicit extendedUnits list, keep the historical behaviour and use the
    // last chunk only; with it, take every chunk that belongs to this module.
    const ranges = modSpec.extendedUnits ? occs : [occs.at(-1)];
    for (const range of ranges) {
      const inRange = [];
      for (let i = 0; i < statements.length; i += 1) {
        const st = statements[i];
        if (st.start >= range.start && st.end <= range.end) inRange.push({ index: i, stmt: st });
      }
      unitSlices.push({ lbl, range, inRange });
    }
  }

  let selected;
  if (modSpec.slice) {
    const all = unitSlices[0].inRange;
    const s = modSpec.slice;
    const startIdx = s.startDecl
      ? findStmtIndex(all, x => stmtHasDecl(x.stmt, s.startDecl), `${modSpec.name} startDecl ${s.startDecl}`)
      : findStmtIndex(all, x => stmtHasPrefix(x.stmt, s.startPrefix), `${modSpec.name} startPrefix ${s.startPrefix}`);
    let endIdx;
    if (s.endOfUnit) {
      endIdx = all.length - 1;
    } else if (s.endAfterNextExpr) {
      endIdx = Math.min(all.length - 1, startIdx + 1);
    } else if (s.endDecl) {
      endIdx = findStmtIndex(all, x => stmtHasDecl(x.stmt, s.endDecl), `${modSpec.name} endDecl ${s.endDecl}`);
    } else {
      endIdx = findStmtIndex(all, x => stmtHasPrefix(x.stmt, s.endPrefix), `${modSpec.name} endPrefix ${s.endPrefix}`);
    }
    if (endIdx < startIdx) throw new Error(`${modSpec.name}: inverted slice [${startIdx}, ${endIdx}]`);
    selected = all.slice(startIdx, endIdx + 1);
  } else {
    selected = unitSlices.flatMap(u => u.inRange);
  }

  // Drop esbuild init_*() calls; keep real statements.
  const bodyItems = selected.filter(x => !isInitCall(x.stmt));
  if (bodyItems.length === 0) throw new Error(`${modSpec.name}: empty body after dropping init_* calls`);

  const spanStart = unitSlices[0].range.start;
  const spanEnd = bodyItems.at(-1).stmt.end;
  return { bodyItems, spanStart, spanEnd, sourceLabel: modSpec.sourceLabel };
}

function splitClassParts(source, bodyItems, className, totalParts) {
  const classItem = bodyItems.find(x => stmtHasDecl(x.stmt, className));
  if (!classItem) throw new Error(`Cannot locate class ${className}`);
  const st = classItem.stmt;
  const clsNode = st.type === 'ClassDeclaration' ? st : st.declarations.find(d => d.id?.name === className)?.init;
  if (!clsNode || !clsNode.body) throw new Error(`${className} is not a class node`);

  const methods = clsNode.body.body.filter(m =>
    (m.type === 'ClassMethod' || m.type === 'MethodDefinition') && m.kind !== 'constructor' && !m.static,
  );
  if (methods.length < totalParts) throw new Error(`${className}: only ${methods.length} methods for ${totalParts} parts`);

  // Balance parts by byte length so every chunk stays manageable.
  const totalBytes = methods.reduce((acc, m) => acc + (m.end - m.start), 0);
  const targetPerPart = totalBytes / totalParts;
  const parts = [];
  let current = [];
  let currentBytes = 0;
  for (let i = 0; i < methods.length; i += 1) {
    const m = methods[i];
    current.push(m);
    currentBytes += (m.end - m.start);
    const remainingParts = totalParts - parts.length - 1;
    const remainingMethods = methods.length - i - 1;
    if (remainingParts > 0 && (remainingMethods <= remainingParts || currentBytes >= targetPerPart)) {
      parts.push(current);
      current = [];
      currentBytes = 0;
    }
  }
  if (current.length) parts.push(current);
  while (parts.length > totalParts) {
    const extra = parts.pop();
    parts[parts.length - 1].push(...extra);
  }
  if (parts.length !== totalParts) throw new Error(`${className}: expected ${totalParts} parts, got ${parts.length}`);

  return { classItem, clsNode, methods, parts };
}

function extractBodyWithSplitMethods(source, bodyItems, splitInfo) {
  const { classItem, methods } = splitInfo;
  const parts = [];
  for (const item of bodyItems) {
    if (item !== classItem) {
      parts.push(source.text.slice(item.stmt.start, item.stmt.end));
      continue;
    }
    const st = item.stmt;
    let cursor = st.start;
    let out = '';
    for (const m of methods) {
      out += source.text.slice(cursor, m.start);
      cursor = m.end;
    }
    out += source.text.slice(cursor, st.end);
    parts.push(out);
  }
  return parts.join('\n');
}

function parseStatementsText(text, label) {
  return parse(text, { sourceType: 'script', errorRecovery: false, plugins: [], comments: true });
}

function extractAssignedExpr(source, initName, varName) {
  const decl = declaration(source, varName);
  if (decl.declarator?.init) {
    return source.text.slice(decl.declarator.init.start, decl.declarator.init.end);
  }
  const initFn = declaration(source, initName);
  let rhs = null;
  walk(initFn.statement, node => {
    if (
      node.type === 'AssignmentExpression'
      && node.left?.type === 'Identifier'
      && node.left.name === varName
    ) {
      rhs = node.right;
    }
  });
  if (!rhs) throw new Error(`Cannot locate ${varName} assignment in ${initName}`);
  return source.text.slice(rhs.start, rhs.end);
}

function extractRealClockExpr(source) {
  return extractAssignedExpr(source, 'init_clock', 'realClock');
}

function buildClockText(source) {
  const needed = ['elapsedMs', 'monotonicMs', 'isNodeTimer', 'assertDelay', 'MAX_TIMER_DELAY_MS'];
  const chunks = [];
  for (const name of needed) {
    if (name === 'MAX_TIMER_DELAY_MS') {
      chunks.push('const MAX_TIMER_DELAY_MS = 2147483647;');
    } else {
      const d = declaration(source, name);
      chunks.push(source.text.slice(d.statement.start, d.statement.end));
    }
  }
  chunks.push(`const realClock = ${extractRealClockExpr(source)};`);
  chunks.push(`export { realClock };`);
  return [
    `// Recovered from artifacts/host-7891cb0/sand-host/host-main.cjs (${source.sha256}).`,
    `// Function bodies retained verbatim; standalone ESM binding reconstruction only.`,
    ...chunks,
    '',
  ].join('\n');
}

function buildHandoffAsyncText(source) {
  const d3 = declaration(source, 'delay3');
  const dw = declaration(source, 'delayWith');
  return [
    `// Recovered from artifacts/host-7891cb0/sand-host/host-main.cjs (${source.sha256}).`,
    `// Function bodies retained verbatim; standalone ESM binding reconstruction only.`,
    `import { realClock } from './handoff-clock.mjs';`,
    source.text.slice(d3.statement.start, d3.statement.end),
    source.text.slice(dw.statement.start, dw.statement.end),
    `export { delay3, delayWith };`,
    '',
  ].join('\n');
}

function buildRunSchedulerText(source, modSpec) {
  const { bodyItems } = resolveModuleStatements(source, modSpec);
  const em = declaration(source, 'elapsedMs');
  const chunks = [
    `// Recovered from artifacts/host-7891cb0/sand-host/host-main.cjs (${source.sha256}).`,
    `// Function bodies retained verbatim; standalone ESM binding reconstruction only.`,
    `import { realClock } from './clock.mjs';`,
    source.text.slice(em.statement.start, em.statement.end),
    ...bodyItems.map(x => source.text.slice(x.stmt.start, x.stmt.end)),
    `export { SandRunScheduler };`,
    '',
  ];
  return chunks.join('\n');
}

function buildAcceptanceSupportText(source) {
  const declNames = [
    'elapsedMs', 'monotonicMs', 'isNodeTimer', 'assertDelay',
    'POLICY_NAME_PATTERN', 'assertName', 'assertDuration', 'createLifecycle',
    'findErrorCode', 'findSystemErrno',
  ];
  const initOverrides = new Map([
    ['POLICY_NAME_PATTERN', 'init_policies'],
    ['SandDomainError', 'init_errors'],
  ]);
  const emitDecl = (name) => {
    const initFn = initOverrides.get(name);
    if (initFn) {
      return `var ${name} = ${extractAssignedExpr(source, initFn, name)};`;
    }
    const d = declaration(source, name);
    return source.text.slice(d.statement.start, d.statement.end);
  };
  const chunks = [
    `// Recovered from artifacts/host-7891cb0/sand-host/host-main.cjs (${source.sha256}).`,
    `// Function bodies retained verbatim; standalone ESM binding reconstruction only.`,
    ACCEPTANCE_REQUIRE_HEADER,
    ...declNames.map(emitDecl),
    `const MAX_TIMER_DELAY_MS = 2147483647;`,
    `const realClock = ${extractRealClockExpr(source)};`,
  ];
  const restNames = [
    'SandDomainError', 'errorLogTag', 'createDebouncePolicy', 'isUnknownRecord2',
    'parseJsonOrUndefined', 'import_node_util', 'pinnedReporter',
    'pinHostDiagnosticsReporter', 'reportHostDiagnostic', 'reportHostDiagnosticOrStderr',
    'withoutNonPrimitiveFields', 'isPrimitiveOrAbsent', 'isPlainPromise',
    'writeCrashReporterFailureToStderr', 'hostDiagnosticLine',
  ];
  for (const n of restNames) {
    chunks.push(emitDecl(n));
  }
  chunks.push(`export { SandDomainError, errorLogTag, isUnknownRecord2, parseJsonOrUndefined, createDebouncePolicy, realClock, pinHostDiagnosticsReporter, reportHostDiagnostic };`);
  chunks.push('');
  return chunks.join('\n');
}

function buildPromptAcceptanceText(source, modSpec) {
  const { bodyItems } = resolveModuleStatements(source, modSpec);
  const { declIndex } = analyzeBundle(source);
  const localNames = new Set(bodyItems.flatMap(x => statementBindings(x.stmt).map(b => b.name)));
  const supportImports = ['SandDomainError', 'errorLogTag', 'isUnknownRecord2', 'parseJsonOrUndefined', 'createDebouncePolicy', 'reportHostDiagnostic', 'pinHostDiagnosticsReporter'];
  const injectedDeps = [];
  const esmImports = [];
  const bodyLines = [];

  for (const x of bodyItems) {
    if (isImportNodeVar(x.stmt)) {
      const decl = x.stmt.declarations[0];
      const mod = decl.init?.arguments?.[0]?.value ?? decl.init?.arguments?.[0]?.arguments?.[0]?.value;
      if (mod) {
        esmImports.push(`import * as ${decl.id.name} from '${mod}';`);
        continue;
      }
    }
    const text = source.text.slice(x.stmt.start, x.stmt.end);
    if (stmtHasDecl(x.stmt, 'STATUSES')) {
      bodyLines.push('let STATUSES;');
      continue;
    }
    bodyLines.push(text);
  }

  // Collect free dependencies that are bundle top-level names not in localNames or supportImports.
  const free = new Set();
  for (const x of bodyItems) {
    for (const ref of freeIdentifiers(x.stmt)) {
      if (!localNames.has(ref) && !supportImports.includes(ref) && declIndex.has(ref)) {
        free.add(ref);
      }
    }
  }
  injectedDeps.push(...[...free].sort());

  const header = [
    `// Recovered from artifacts/host-7891cb0/sand-host/host-main.cjs (${source.sha256}).`,
    `// Function bodies retained verbatim; standalone ESM binding reconstruction only.`,
    ...esmImports,
    `import { ${supportImports.join(', ')} } from './acceptance-support.mjs';`,
    injectedDeps.length ? `let ${injectedDeps.join(', ')};` : '',
  ].filter(Boolean);

  const configureFn = [
    `let acceptanceRuntimeConfigured = false;`,
    `function configureAcceptanceRuntime(bindings) {`,
    `  if (!bindings || typeof bindings.reportHostDiagnostic !== 'function') throw new TypeError('Prompt acceptance requires runtime bindings');`,
    `  if (bindings.reportHostDiagnostic !== undefined) pinHostDiagnosticsReporter(bindings.reportHostDiagnostic);`,
    ...injectedDeps.map(n => `  if (bindings.${n} !== undefined) ${n} = bindings.${n};`),
    `  STATUSES = PROMPT_ACCEPTANCE_STATUSES;`,
    `  acceptanceRuntimeConfigured = true;`,
    `}`,
    `export { PromptAcceptanceLedger, parseSendAcceptanceFile, configureAcceptanceRuntime };`,
    `export { pinHostDiagnosticsReporter } from './acceptance-support.mjs';`,
    '',
  ];

  return [...header, ...bodyLines, ...configureFn].join('\n');
}

function buildBoxHandoffText(source, modSpec) {
  const { bodyItems } = resolveModuleStatements(source, modSpec);
  const { declIndex } = analyzeBundle(source);
  const localNames = new Set(bodyItems.flatMap(x => statementBindings(x.stmt).map(b => b.name)));
  const free = new Set();
  for (const x of bodyItems) {
    for (const ref of freeIdentifiers(x.stmt)) {
      if (!localNames.has(ref) && ref !== 'delay3' && declIndex.has(ref)) free.add(ref);
    }
  }
  const injectedDeps = [...free].sort();
  const bodyLines = bodyItems.map(x => {
    if (stmtHasDecl(x.stmt, 'boxHelpRequest')) return 'let boxHelpRequest;';
    return source.text.slice(x.stmt.start, x.stmt.end);
  });

  const needsDelay = bodyItems.some(x => freeIdentifiers(x.stmt).has('delay3'));
  const header = [
    `// Recovered from artifacts/host-7891cb0/sand-host/host-main.cjs (${source.sha256}).`,
    `// Function bodies retained verbatim; standalone ESM binding reconstruction only.`,
    needsDelay ? `import { delay3 } from './handoff-async.mjs';` : '',
    injectedDeps.length ? `let ${injectedDeps.join(', ')};` : '',
    `let protocol;`,
    `function configureBoxHandoffProtocol(bindings) {`,
    `  if (!bindings || typeof bindings.createCounter !== 'function') throw new TypeError('Box handoff requires protocol bindings');`,
    ...injectedDeps.map(n => `  if (bindings.${n} !== undefined) ${n} = bindings.${n};`),
    `  boxHelpRequest = createCounter("grok_bot.box_help.request");`,
    `  protocol = bindings;`,
    `}`,
  ].filter(Boolean);

  return [...header, ...bodyLines, `export { BoxHandoffService, configureBoxHandoffProtocol };`, ''].join('\n');
}

/**
 * Generate all 112 recovered-core/stable/*.mjs modules and 15 *-provenance.json manifests
 * from the 3 parsed 7891cb0 sources.
 * Returns { files: Map<targetPath, Buffer>, families: Array<FamilySummary> }.
 */
export function generateRecoveredCore(sourcesByName) {
  const files = new Map();
  const families = [];

  for (const fam of FAMILIES) {
    const famSource = sourcesByName[fam.source];
    if (!famSource) throw new Error(`Missing source ${fam.source}`);

    if (fam.standalone) {
      const modulesMeta = [];
      for (const m of fam.modules) {
        let text;
        if (m.kind === 'standalone-clock') text = buildClockText(famSource);
        else if (m.kind === 'standalone-scheduler') text = buildRunSchedulerText(famSource, m);
        else if (m.kind === 'standalone-acceptance-support') text = buildAcceptanceSupportText(famSource);
        else if (m.kind === 'standalone-prompt-acceptance') text = buildPromptAcceptanceText(famSource, m);
        else if (m.kind === 'standalone-handoff-async') text = buildHandoffAsyncText(famSource);
        else if (m.kind === 'standalone-box-handoff') text = buildBoxHandoffText(famSource, m);
        else throw new Error(`Unknown standalone kind: ${m.kind}`);

        // Plan C: parse generated ESM
        parse(text, { sourceType: 'module', errorRecovery: false });
        const buf = Buffer.from(text, 'utf8');
        files.set(`recovered-core/stable/${m.name}`, buf);
        modulesMeta.push({
          name: m.name,
          imports: [],
          exports: m.exports,
          sha256: sha256(buf),
          lines: text.split('\n').length - 1,
        });
      }

      const prov = {
        source: `artifacts/host-7891cb0/sand-host/${fam.source}`,
        sourceSha256: famSource.sha256,
        output: '.runtime/recovered-core/stable',
        standalone: fam.standalone,
        nodeDependencies: fam.nodeDependencies,
        testedFunctionsModified: fam.testedFunctionsModified,
        modules: modulesMeta,
      };
      files.set(`recovered-core/stable/${fam.provenance}`, Buffer.from(JSON.stringify(prov, null, 2) + '\n', 'utf8'));
      families.push({ provenance: fam.provenance, ...prov, sourceObj: famSource });
      continue;
    }

    // Non-standalone family: resolve every module's statements first.
    const familyLabel = FAMILY_LABEL.get(fam.provenance);
    if (!familyLabel) throw new Error(`Missing family label for ${fam.provenance}`);

    const resolvedList = fam.modules.map(m => {
      const modSrcName = m.source ?? fam.source;
      const modSrc = sourcesByName[modSrcName];
      if (!modSrc) throw new Error(`Missing source ${modSrcName} for ${m.name}`);
      if (m.kind === 'split-methods') {
        return { spec: m, modSrcName, modSrc, isSplitMethodPart: true };
      }
      const res = resolveModuleStatements(modSrc, m);
      return { spec: m, modSrcName, modSrc, ...res };
    });

    // Map split-methods parts back to their owner splitClass module.
    const splitByClass = new Map();
    for (const item of resolvedList) {
      if (item.spec.splitClass) {
        const splitInfo = splitClassParts(
          item.modSrc,
          item.bodyItems,
          item.spec.splitClass.className,
          item.spec.splitClass.methodFiles.length,
        );
        splitByClass.set(item.spec.splitClass.className, { owner: item, splitInfo });
      }
    }

    // Group modules by source file so we know every sibling module's statement indices.
    const allModulesBySource = new Map();
    for (const item of resolvedList) {
      if (item.isSplitMethodPart) continue;
      if (!allModulesBySource.has(item.modSrcName)) allModulesBySource.set(item.modSrcName, []);
      allModulesBySource.get(item.modSrcName).push(item);
    }

    // Compute owned bindings and required exports for each module in this family.
    const familyExportOwners = new Map(); // name -> module name (exported across family or externally)
    const moduleEntries = [];

    for (const item of resolvedList) {
      if (item.isSplitMethodPart) {
        const { owner, splitInfo } = splitByClass.get(item.spec.className);
        const modSrc = owner.modSrc;
        const bundle = analyzeBundle(modSrc);
        const methodNodes = splitInfo.parts[item.spec.part];
        const methodFree = new Set();
        for (const mNode of methodNodes) {
          for (const r of freeIdentifiers(mNode)) methodFree.add(r);
        }
        // Check which free identifiers are bundle declarations (vs JS globals).
        const ownerDeclared = new Set(owner.bodyItems.flatMap(x => statementBindings(x.stmt).map(b => b.name)));
        const deps = [];
        const globals = [];
        for (const r of [...methodFree].sort()) {
          if (r === item.spec.className) {
            deps.push(r); // references to owner class itself if any
          } else if (bundle.declIndex.has(r)) {
            deps.push(r);
          } else if (JS_BUILTINS.has(r) || r === 'require') {
            globals.push(r);
          } else {
            // Check if declared in any statement of bundle or unknown
            globals.push(r);
          }
        }

        // Methods text: each ClassMethod becomes an object method `name(...) { ... }`
        const methodChunks = methodNodes.map(mNode => modSrc.text.slice(mNode.start, mNode.end));
        const text = [
          `// Complete original ${item.spec.className} methods; shared module bindings are injected once.`,
          `export function createRecoveredMethods(dependencies) {`,
          deps.length ? `  const { ${deps.join(', ')} } = dependencies;` : '',
          `  const methods = {`,
          methodChunks.join(',\n'),
          `  };`,
          `  const descriptors = Object.getOwnPropertyDescriptors(methods);`,
          `  for (const descriptor of Object.values(descriptors)) descriptor.enumerable = false;`,
          `  return descriptors;`,
          `}`,
          '',
        ].filter(Boolean).join('\n');

        parse(text, { sourceType: 'module', errorRecovery: false });
        const buf = Buffer.from(text, 'utf8');
        files.set(`recovered-core/stable/${item.spec.name}`, buf);
        moduleEntries.push({
          item,
          kind: 'split-methods',
          ownerDeclared,
          methodDeps: deps,
          globals,
          text,
          buf,
        });
        continue;
      }

      // Normal module
      const modSrc = item.modSrc;
      const bundle = analyzeBundle(modSrc);
      const ownedStmtSet = new Set(item.bodyItems.map(x => x.index));
      const localDecls = []; // { name, kind }
      const localDeclSet = new Set();
      for (const x of item.bodyItems) {
        for (const b of statementBindings(x.stmt)) {
          if (!localDeclSet.has(b.name)) {
            localDeclSet.add(b.name);
            localDecls.push(b);
          }
        }
      }

      // Which local declarations are referenced outside this module's statements in the bundle
      // OR explicitly required by Host runtime / tests?
      const exports = [];
      const sharedExports = [];
      for (const b of localDecls) {
        const users = bundle.usedBy.get(b.name);
        let usedOutside = REQUIRED_MODULE_EXPORTS.has(b.name);
        if (!usedOutside && users) {
          for (const stmtIdx of users) {
            if (!ownedStmtSet.has(stmtIdx)) {
              usedOutside = true;
              break;
            }
          }
        }
        if (usedOutside) {
          if (b.kind === 'value') sharedExports.push(b.name);
          else exports.push(b.name);
          familyExportOwners.set(b.name, item.spec.name);
        }
      }

      // Compute free identifiers of this module (plus splitClass methods if any).
      const free = new Set();
      const splitData = item.spec.splitClass ? splitByClass.get(item.spec.splitClass.className) : null;
      if (splitData) {
        // Analyze statements with split methods removed, plus each part's method dependencies!
        const classItem = splitData.splitInfo.classItem;
        for (const x of item.bodyItems) {
          if (x !== classItem) {
            for (const r of freeIdentifiers(x.stmt)) free.add(r);
          } else {
            // Only constructor + static methods + class fields + superclass stay in class
            const clsNode = splitData.splitInfo.clsNode;
            if (clsNode.superClass) for (const r of freeIdentifiers(clsNode.superClass)) free.add(r);
            for (const member of clsNode.body.body) {
              if (member.kind === 'constructor' || member.static || (member.type !== 'ClassMethod' && member.type !== 'MethodDefinition')) {
                for (const r of freeIdentifiers(member)) free.add(r);
              }
            }
          }
        }
        // Also any dependency needed by the split method files must be injected into the owner module
        for (let p = 0; p < splitData.splitInfo.parts.length; p += 1) {
          for (const mNode of splitData.splitInfo.parts[p]) {
            for (const r of freeIdentifiers(mNode)) free.add(r);
          }
        }
      } else {
        for (const x of item.bodyItems) {
          for (const r of freeIdentifiers(x.stmt)) free.add(r);
        }
      }

      const dependencies = [];
      const globals = [];
      let usesRequire = false;
      for (const r of [...free].sort()) {
        if (localDeclSet.has(r)) continue;
        if (r === 'require') {
          usesRequire = true;
          globals.push('require');
        } else if (bundle.declIndex.has(r) || r === '__import_meta_url') {
          dependencies.push(r);
        } else {
          globals.push(r);
        }
      }

      moduleEntries.push({
        item,
        kind: 'module',
        exports,
        sharedExports,
        dependencies,
        globals: [...new Set(globals)].sort(),
        usesRequire,
        splitData,
      });
    }

    // Second pass: resolve recoveredDependencies vs originalDependencies & write module files.
    const provModules = [];
    for (const entry of moduleEntries) {
      if (entry.kind === 'split-methods') {
        const { item, text, buf } = entry;
        const { owner } = splitByClass.get(item.spec.className);
        const lineStarts = owner.modSrc._lineStarts ?? (owner.modSrc._lineStarts = buildLineStarts(owner.modSrc.text));
        provModules.push({
          name: item.spec.name,
          dependencies: [],
          recoveredDependencies: [],
          originalDependencies: [],
          globals: entry.globals,
          exports: [],
          sharedExports: [],
          sha256: sha256(buf),
          lines: text.split('\n').length - 1,
          sourceSpan: {
            source: `artifacts/host-7891cb0/sand-host/${owner.modSrcName}`,
            sourceLabel: item.spec.sourceLabel,
            byteStart: owner.spanStart,
            byteEndExclusive: owner.spanEnd,
            lineStart: lineAt(lineStarts, owner.spanStart),
            lineEnd: lineAt(lineStarts, Math.max(owner.spanStart, owner.spanEnd - 1)),
            sha256: sha256(owner.modSrc.bytes.subarray(owner.spanStart, owner.spanEnd)),
          },
          owner: owner.spec.name,
        });
        continue;
      }

      const { item, exports, sharedExports, dependencies, globals, usesRequire, splitData } = entry;
      const recoveredDependencies = dependencies.filter(d => familyExportOwners.has(d) && familyExportOwners.get(d) !== item.spec.name);
      const originalDependencies = dependencies.filter(d => !recoveredDependencies.includes(d));

      const modSrc = item.modSrc;
      const lineStarts = modSrc._lineStarts ?? (modSrc._lineStarts = buildLineStarts(modSrc.text));

      let bodyText;
      let methodImports = [];
      let methodBindings = [];
      if (splitData) {
        bodyText = extractBodyWithSplitMethods(modSrc, item.bodyItems, splitData.splitInfo);
        const mFiles = item.spec.splitClass.methodFiles;
        methodImports = mFiles.map((f, idx) => `import { createRecoveredMethods as methods${idx} } from './${f}';`);
        const ownerDeclared = new Set(item.bodyItems.flatMap(x => statementBindings(x.stmt).map(b => b.name)));
        for (let p = 0; p < splitData.splitInfo.parts.length; p += 1) {
          const partFree = new Set();
          for (const mNode of splitData.splitInfo.parts[p]) {
            for (const r of freeIdentifiers(mNode)) {
              if (r === item.spec.splitClass.className) continue;
              if (ownerDeclared.has(r) || dependencies.includes(r)) partFree.add(r);
            }
          }
          const argList = [...partFree].sort().join(', ');
          methodBindings.push(`Object.defineProperties(${item.spec.splitClass.className}.prototype, methods${p}({ ${argList} }));`);
        }
      } else {
        bodyText = item.bodyItems.map(x => modSrc.text.slice(x.stmt.start, x.stmt.end)).join('\n');
      }

      const allReturned = [...exports, ...sharedExports];
      const lines = [
        `// Recovered from ${item.sourceLabel}; see ${fam.provenance}.`,
        usesRequire ? REQUIRE_STUB_HEADER : '',
        ...methodImports,
        `export function createRecoveredModule(dependencies) {`,
        dependencies.length ? `  for (const name of ${JSON.stringify(dependencies)}) {` : '',
        dependencies.length ? `    if (!Object.hasOwn(dependencies, name)) throw new Error('Missing ${familyLabel} dependency: ' + name);` : '',
        dependencies.length ? `  }` : '',
        dependencies.length ? `  const { ${dependencies.join(', ')} } = dependencies;` : '',
        `// ${item.sourceLabel}`,
        bodyText,
        ...methodBindings,
        `  return { ${allReturned.join(', ')} };`,
        `}`,
        '',
      ].filter(Boolean);

      const text = lines.join('\n');
      // Plan C: parse generated ESM and verify returned identifiers are syntactically valid.
      parse(text, { sourceType: 'module', errorRecovery: false });
      const buf = Buffer.from(text, 'utf8');
      files.set(`recovered-core/stable/${item.spec.name}`, buf);

      provModules.push({
        name: item.spec.name,
        label: item.spec.label,
        source: item.modSrcName,
        dependencies,
        recoveredDependencies,
        originalDependencies,
        globals,
        exports,
        sharedExports,
        ...(item.spec.splitClass ? { splitClass: item.spec.splitClass } : {}),
        sha256: sha256(buf),
        lines: text.split('\n').length - 1,
        sourceSpan: {
          source: `artifacts/host-7891cb0/sand-host/${item.modSrcName}`,
          sourceLabel: item.sourceLabel,
          byteStart: item.spanStart,
          byteEndExclusive: item.spanEnd,
          lineStart: lineAt(lineStarts, item.spanStart),
          lineEnd: lineAt(lineStarts, Math.max(item.spanStart, item.spanEnd - 1)),
          sha256: sha256(modSrc.bytes.subarray(item.spanStart, item.spanEnd)),
        },
      });
    }

    // Topological sort by recoveredDependencies so constructRecoveredModules always resolves cleanly.
    const sorted = topoSortModules(provModules, fam.provenance);
    const prov = {
      source: `artifacts/host-7891cb0/sand-host/${fam.source}`,
      sourceSha256: famSource.sha256,
      parser: { '@babel/parser': '8.x' },
      factoryLifetime: fam.factoryLifetime,
      bindingPolicy: fam.bindingPolicy,
      output: '.runtime/recovered-core/stable',
      standalone: false,
      modules: sorted,
    };
    files.set(`recovered-core/stable/${fam.provenance}`, Buffer.from(JSON.stringify(prov, null, 2) + '\n', 'utf8'));
    families.push({ provenance: fam.provenance, ...prov, sourceObj: famSource });
  }

  return { files, families };
}

function topoSortModules(modules, label) {
  const remaining = modules.slice();
  const available = new Set();
  const ordered = [];
  while (remaining.length) {
    const idx = remaining.findIndex(m => m.recoveredDependencies.every(d => available.has(d)));
    if (idx < 0) {
      const names = remaining.map(m => `${m.name}(needs ${m.recoveredDependencies.filter(d => !available.has(d)).join(',')})`).join('; ');
      throw new Error(`${label}: dependency cycle or unresolved recoveredDependency: ${names}`);
    }
    const [mod] = remaining.splice(idx, 1);
    ordered.push(mod);
    for (const e of [...mod.exports, ...mod.sharedExports]) available.add(e);
  }
  return ordered;
}
