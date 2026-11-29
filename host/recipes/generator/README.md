# Host recipe generator (work in progress)

Regenerates the runtime recipes in `host/recipes/host/` against the pinned Host sources
(`host/recipes/host/manifest.json`), with `@babel/parser` for every source-level lookup.

```sh
cd host/recipes/generator && npm install
node --max-old-space-size=8192 pipelines/host-library.mjs --source-root /tmp/seed-7891cb0/original --out /tmp/gen-out
```

## Shape

- `lib/source.mjs` - the pinned source: bytes, a latin1 text view whose offsets ARE byte offsets, and
  its AST (parsed once; comments kept, tokens dropped).
- `lib/ast.mjs` - every anchor is an AST node range: a declarator, a comment, a whole top-level
  declaration. Regexes may pick among nodes; they never produce an offset.
- `lib/edits.mjs` - edits live in ORIGINAL coordinates only (`{start, end, payload}`). `apply` is the
  single loop that walks the original 0..end copying the bytes between edits; no other code adds or
  subtracts an offset.
- `lib/assemble.mjs` - plan A (`apply`), plan B (`rebuild`, built from the finished structure, a
  different order of operations; any difference names its first byte), plan C (`verify`: re-parse the
  produced text, run every edit's own check at its produced offset, re-derive the rule's anchors).
- `lib/host-library.mjs` - the host-main.cjs -> host-library.cjs rules.
- `pipelines/host-library.mjs` - parse, edits, plan A, plan B, plan C, write the recipe, prove it with
  `bytepatch.py apply`, replay its `plan` alone with `bytepatch.py repin`, print the region report and
  keep the produced file next to the recipe.

## Why the previous attempt drifted

The previous generator patched offsets as it edited ("+N here, -M there"); with 4,348 edits the sum
was off by ~1,136 bytes and the target did not parse. Now the original's coordinates never change, and
the one loop that consumes them is the only place an offset exists. Plans A and B are independent
implementations and must agree byte for byte before a recipe is written; the production reader
(`bytepatch.py`) then has to produce the same bytes again.

## State (2026-11-29)

`host-library.cjs` goes through plans A, B and C, `bytepatch.py apply` reproduces it byte for byte
and `bytepatch.py repin` rebuilds the same bytes from its plan alone (target 39,758,501 bytes, 4,351
edits, 4,339 `/* @__PURE__ */` neutralised). **Its load card is still open**: a plain `require` of the
produced file raises `ReferenceError: rokbotOptionalRequire is not defined` although Babel reports the
first call at top level, and the parser's error cascade was not traced to its cause (the pipeline's
`load` field records both the default and a `--stack-size=4000` attempt). The recipe is therefore not
checked in. The other ~264 recipes are untouched (2bb5e41 append recipes); `sand-eval-runner.cjs` and
`agent-store-worker.cjs` are not regenerated yet.
