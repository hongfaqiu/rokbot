# Host benchmarks

Run from the repository root with Node 22+ and the workspace dependencies installed.

```sh
pnpm --filter @rokbot/host build
pnpm bench:host list
pnpm bench:host run --tier deterministic --suite full --no-build
pnpm bench:arch --json packages/host/benchmarks/results/arch.json
```

The full deterministic suite runs 50 cases. The default `core` suite includes five of the ten architecture cases. To repeat only those ten, use the full suite and filter by ID.

```sh
pnpm bench:host run --suite full --tier deterministic --runs 3 --no-build \
  --filter abort-followup-race-matrix,accepted-prompt-durability,tool-journal-idempotency-retry,workspace-isolation-parity,voice-barge-in-and-playback-cutoff,sustained-16turn-cache-and-overhead,spill-blind-retrieval,deferred-tool-search-and-relay-parity,sse-reconnect-and-slow-consumer,multi-tenant-parallel-bots-isolation
```

Use a disposable local Host for these probes. They use a loopback model and TTS server, synthetic files, two temporary admin accounts for local workspace access, a hard restart, and SQLite write failures. The journal case opens a separate database with the target build's journal and storage modules. The prompt admission probe targets the current transcript table and pending-work ledger. Review those probes when changing storage schemas.

## Reading a run

- JSON and Markdown reports go to `benchmarks/results/`. `CRITICAL_GATES` fails on any P0 or P1, even if the case passed a majority of its repetitions. A normal run exits 1 for P0. A comparison exits 1 for a regression. Add `--strict` to fail on any critical violation in the run or comparison head.
- Compare the same cases, mode, tier and repetition count on both builds. Timing affects the frozen score even when every assertion agrees. Repeat close comparisons on an idle machine.
- `wireSummary.warmAppendRatio` pools classified warm appends over every non-cold request across all runs. A shortened history can reuse every token in the new request while still breaking continuity. The estimated cache hit rate remains a separate score input.
- `firstMismatchIndex` starts at zero and includes the system message. Tool schema changes can break continuity with no message mismatch. Rebuild reasons describe observed wire changes. System and tool sizes use UTF-8 bytes, displayed in KiB. The legacy scoring fields remain unchanged.
- The 16-turn case subtracts the injected model delay from SSE time to first token. On turns 2–16 it allows a median pairwise slope of at most 1 ms per turn and at most 15 ms growth between the first and last three-turn medians. The four-bot case requires all requests to overlap at the model within 1.5 seconds and delivery within 4 seconds.

## Architecture measurements

`bench:arch` prints Markdown. The optional JSON includes the files in each cyclic strongly connected component, full timing statistics, and before/after map sizes. Static edges include relative type imports and re-exports. Each hot path has ten untimed warm-ups. A cold tool lookup uses a new agent and a primed lookup repeats the same agent. The runner exposes no direct cache-hit signal.

The heap probe pre-creates 100 agents and exercises one interrupted and compacted turn on each after a separate warm-up. It measures per-agent retention with forced garbage collection. Growth at this cardinality alone cannot establish that a map is unbounded.

## Test selection

`pnpm --filter @rokbot/host test:source` excludes `*.cli.test.ts`. `test:cli` builds the Host and runs those integration files. The existing `test` command still runs all Vitest files.
