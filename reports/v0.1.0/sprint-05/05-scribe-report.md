---
sprint: 05
agent: scribe
title: Documentation and CHANGELOG for the rate-limit fix on @discourse/mcp 0.3.1
date: 2026-12-02
status: BLOCKED
basis: 01-architect-report.md, 02-builder-report.md, src/overlay/**, src/discourse.js, src/commands/serve.js
worktree: /Volumes/2TB_CodingProjekte/Coding_Projekte/VCG_Forum_MCP-ratelimit (branch fix/rate-limit-0.3.1)
---

# Scribe report — Sprint 05

## Status
Documentation and CHANGELOG are written. Verification is NOT done: this agent has no shell, so
`node src/cli.js help` and `npm test` were not run. The orchestrator must run both before the
sprint is integrated. Nothing was committed.

## Sources not used
- `git show e638b30 -- ...` and `git show e638b30:plans/v0.1.0/sprint-05-rate-limit-fix.md` could not
  be run (no Bash). The 0.2.9-era docs were not used as a starting point. All text was written from
  the 0.3.1 code and the builder and architect reports.

## Facts verified in code
- `src/overlay/index.js`: `TARGET_VERSION = '0.3.1'`; manifest of two files with SHA-256; the check
  runs per file; `VCG_FORUM_MCP_DISABLE_FIXES === '1'` disables the overlay.
- `src/overlay/discourse-mcp-0.3.1/dist/http/client.js`: `RETRYABLE_METHODS = {GET, HEAD}`;
  `RETRYABLE_STATUSES = {429, 502, 503, 504}`; max 3 retries; backoff `500 * 2^n` ms plus jitter up to
  250 ms; `DEFAULT_MAX_TOTAL_WAIT_MS = 60000`; env `VCG_FORUM_MCP_MAX_RETRY_WAIT_SECONDS` (max 3600,
  invalid values ignored with a stderr message); `retryAfterMs` is set only for 429 and 503 (from
  `Retry-After`, then `extras.wait_seconds`); a hint longer than the remaining budget fails at once;
  writes get "Writes are never retried automatically".
- `read_topic.js`: stops when `current > highest_post_number`; `has_more` is based on
  `highest_post_number`, with a fallback to `posts_count` when it is missing.
- `register.js`: one stderr line per skipped file (`WARNING: <rel> not patched (<reason>)`); on success,
  `[vcg-forum-mcp] upstream fixes active for @discourse/mcp 0.3.1: read_topic pagination, HTTP 429 retry`.
- `serve.js` passes `withFixes: true`; `discourse.js` adds `--import` for `register.js`.

## Corrections made while writing
- The builder report and architect brief say "one stderr warning". The code prints one warning per
  skipped file. SETUP.md says "one line per file". The orchestrator may want the code and the brief to
  agree.
- The rate-limit text says Retry-After is used for 429 and 503. It does not say it is used for 502
  or 504; those use backoff. Documented that way.

## Files Changed
- `src/commands/help.js` — Environment section: `VCG_FORUM_MCP_MAX_RETRY_WAIT_SECONDS`,
  `VCG_FORUM_MCP_DISABLE_FIXES`.
- `docs/SETUP.md` — "I'm getting rate-limited" rewritten: limits, retry rules, write rule, read_topic,
  the fix-activation condition, stderr lines. The false "assistant will automatically retry" claim is gone.
- `SECURITY.md` — "Rate limiting" section rewritten (reads retried, writes never, budget, error).
- `CONTRIBUTING.md` — "Run the tests", "Testing a local build", and "Updating @discourse/mcp" (re-port
  steps, guard test fails on bump); dependency-update bullet expanded.
- `README.md` — new "⏱️ Rate Limits" section with an env var table; link to SETUP anchor
  `#im-getting-rate-limited`.
- `CHANGELOG.md` — `[Unreleased]` → `### Fixed`: three bullets added (no version heading, VERSION untouched).
- `plans/v0.1.0/sprint-05-rate-limit-fix.md` — new sprint file (status in-progress, ux_gate skip,
  version_relevance patch). Acceptance boxes left unchecked where they rest on builder claims. Result
  left for the orchestrator.
- `plans/v0.1.0/PLAN.md` — row 05 added to the sprint sequence table.
- `reports/v0.1.0/sprint-05/05-scribe-report.md` — this report.

## CHANGELOG text (`[Unreleased]` → `### Fixed`)
- Rate limits (User API Key: 20 requests/min, 2880/day) are handled for `serve` on `@discourse/mcp`
  0.3.1, which retried 429s with 250/500 ms delays, ignored `Retry-After`, and retried writes. Now only
  GET/HEAD are retried on 429/502/503/504, waiting for `Retry-After`, then Discourse's `wait_seconds`,
  then exponential backoff, within a 60 s per-request budget (`VCG_FORUM_MCP_MAX_RETRY_WAIT_SECONDS`,
  max 3600). Writes are never retried. The final error names the limit that was hit.
- `discourse_read_topic` no longer sends an extra, always-empty request after the last post; pagination
  stops at `highest_post_number`.
- The fixes are applied by a load-time overlay (`src/overlay/`) and only when the installed
  `@discourse/mcp` is exactly 0.3.1 and its files match the recorded SHA-256 hashes. Otherwise the stock
  upstream runs and a warning goes to stderr. `VCG_FORUM_MCP_DISABLE_FIXES=1` turns the overlay off.

## Open items for the orchestrator
1. Run `node src/cli.js help` and `npm test` and confirm both pass (not run by this agent).
2. The `[Unreleased]` section still has stale entries outside this sprint: "wraps the official
   `@discourse/mcp@0.2.9`" under Added, and the SECURITY/Changed items. Not touched here.
3. The repo-root `docs/templates/` folder is not in this worktree, so the sprint file follows the
   format of the existing `plans/v0.1.0/sprint-03-write-pilot.md`.
4. Still needed: @security review of the overlay and retry path (sprint gate).
