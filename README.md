# fff-grep-repro

Minimal, public-safe repro for validating raw `fff-mcp` grep behavior against native `grep`.

This repo talks to `fff-mcp` directly over JSON-RPC so the results reflect MCP tool behavior, not any shell wrapper.

## Cases

### Single-file completeness

Expectation:
- Querying a directory with one file containing 14 literal marker matches should return 14 matches, just like native `grep -R -n --fixed-strings`.

### Path scoping

Expectation:
- Starting `fff-mcp` with base path `fixtures/path-scope/apps/api/src` should return matches from that subtree only.

## Prerequisites

- `node` 18+
- `fff-mcp` available in `PATH`

## Run

```bash
node scripts/run-repro.mjs
```

The script prints native counts, raw MCP counts, and any files returned outside the requested base path.
It also prints the exact native lines missing from raw `fff-mcp` output for each case.

## Findings

Local results on macOS with `fff-mcp` in `PATH`:

```text
## Single File Completeness
native_count: 14
fff_total_count: 10
missing_native_lines:
- src/api.ts:11:export const a11 = "FFFREPRO_MARKER api 11";
- src/api.ts:12:export const a12 = "FFFREPRO_MARKER api 12";
- src/api.ts:13:export const a13 = "FFFREPRO_MARKER api 13";
- src/api.ts:14:export const a14 = "FFFREPRO_MARKER api 14";
fff_cursors_seen: 0

## Path Scope
native_count: 14
fff_total_count: 34
fff_count_within_base: 10
missing_native_lines_within_base:
- apps/api/src/api.ts:11:export const a11 = "FFFREPRO_MARKER api 11";
- apps/api/src/api.ts:12:export const a12 = "FFFREPRO_MARKER api 12";
- apps/api/src/api.ts:13:export const a13 = "FFFREPRO_MARKER api 13";
- apps/api/src/api.ts:14:export const a14 = "FFFREPRO_MARKER api 14";
fff_outside_base_files:
- apps/web/src/web.ts
- docs/readme.md
- scripts/build.sh
fff_cursors_seen: 0
```

## Why This Matters

For a native-command replacement use case, the expected contract is:

- exhaustive fixed-string matches for the requested base path
- no files outside the requested base path
- explicit continuation semantics if results are partial

This repro shows a gap against that contract in the current raw MCP grep behavior.
