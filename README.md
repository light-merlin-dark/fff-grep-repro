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
