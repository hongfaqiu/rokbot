Hand-written code the host-library rules append, reviewed as ordinary source:

- `host-main-library-optional-require.cjs` - `__rokbotOptionalRequire`: the fallback for the bundled
  `piscina` / `tree-sitter` / `tree-sitter-bash` requires (stubs when the module is absent).
- `host-library-dependency-bridge.cjs` - the path to `sand-eval-library.cjs` (or its reliable twin) and
  the two locals the tail's getters close over.
- `host-library-tail.cjs` - `module.exports` for the boot module's bindings, the memory helpers and the
  recovery-plan getters, appended after the original's end.
