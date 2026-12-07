Hand-written code the host-library rules append, reviewed as ordinary source:

- `host-main-library-optional-require.cjs` - `__rokbotOptionalRequire`: the fallback for the bundled
  `piscina` / `tree-sitter` / `tree-sitter-bash` requires (stubs when the module is absent).
- `host-library-dependency-bridge.cjs` - the path to `sand-eval-library.cjs` (or its reliable twin) and
  the two locals the tail's getters close over.
- `host-library-tail.cjs` - `module.exports` for the boot module's bindings, the memory helpers and the
  recovery-plan getters, appended after the original's end.
- `host-library-box-readiness-probe.cjs` - `__rokbotProbeUrl` / `__rokbotProbeClassified` / the
  `pingBoxTransportClassified` body: the box readiness probe, rewritten to ask the daemon over the
  client protocol instead of connect-web. It replaces the bundled function that reached for
  `ControlService` / `PingRequest`, which this library cannot bind (lazy-init `__esm` locals) and whose
  `new PingRequest()` inside the same `try` made every attempt classify as `crash`.
