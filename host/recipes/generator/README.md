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

## State (2026-11-30)

`host-library.cjs` (7891cb0 `host-main.cjs`) goes through plans A, B and C, `bytepatch.py apply`
reproduces it byte for byte and `bytepatch.py repin` rebuilds the same bytes from its plan alone
(target 39,757,919 bytes, 4,351 edits, 4,339 `/* @__PURE__ */` neutralised, sha256
`622b4bcc34b407d6da9ad637455eb59a24996c0924c78d454df408a60015f1a0`). A plain `require` of the produced
file loads and exposes exactly the 106 members the tail declares (73 direct, 33 lazy getters). The
tail exports only names the 7891cb0 bundle binds; plan C now refuses an exported name the bundle does
not bind. The recovery plans / `get*RecoveryBindings` / `installRecovered*` of the 2bb5e41 tail do not
exist in 7891cb0's `host-main.cjs` (they live in `recovered-core/stable/*.mjs`) and are not exported.

Still open: the 33 lazy getters read `sand-eval-library.cjs`, which is not regenerated, and 13 of them
(`createHostRequestContext` and the tool-framework / engine / prompt-tools / harness recovery members)
are not bound by 7891cb0's `sand-eval-runner.cjs` either. The recipe is not checked in; the other ~264
recipes are untouched (2bb5e41 append recipes).
