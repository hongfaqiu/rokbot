# Host recipe generator (work in progress)

Regenerates `host/recipes/host/*.gbp.gz` against the pinned Host sources (see
`recipes/host/manifest.json`), using `@babel/parser` for every source-level lookup.

```sh
cd host/recipes/generator && npm install
node --max-old-space-size=6144 generate.mjs --source-root /path/to/sand-host --out /tmp/recipes
node --max-old-space-size=6144 generate.mjs --source-root /path/to/sand-host --check   # compare with the repo
```

`--source-root` is an unpacked `sand-host` directory of the pinned bundle, whose files must match
`manifest.json` `sourceSha256`. `generate.mjs` writes each recipe, then **applies it with the
production reader** (`host/release/bytepatch.py`) and parses the produced target with Babel; a recipe
whose target does not parse is an error, never written.

## State (2026-11-29)

- `lib`/`locator.mjs`: quote -> offset. A quote must occur exactly once in the original and once in
  the new source, inside the same `// src/<module>` unit and the same enclosing statement (same type,
  same statement text, same node path). Zero or several candidates is an error listing them. It also
  resolves statement boundaries and file trailers (the license banner), which quotes may straddle.
- `lib`/`recipe.mjs`: builds the runtime recipe record (`replacements` with `store` pointing at the
  `add` operation that carries each payload).
- `patches/host-library-runtime.mjs`: runtime recipe for `host-library.cjs` only:
  `__rokbotOptionalRequire` for piscina / tree-sitter / tree-sitter-bash (6 in-bundle requires),
  the bundle's `"use strict"` directive replaced by that helper, every producing
  `/* @__PURE__ */` annotated as `/* rokbot00 */`, `runHostMain` and its boot call removed, the
  license trailer dropped, then the library tail (`fixtures/host-main-library-tail.cjs`) appended.
  **Not yet accepted**: the produced target currently fails to parse at its end (see the PR notes);
  `generate.mjs` refuses to write it.

## Not done yet

- The other ~264 recipes (recovered-core, release-reliability, provenance, the blob worker) are still
  the 2bb5e41 append recipes; they must be regenerated before a Host image can be built.
