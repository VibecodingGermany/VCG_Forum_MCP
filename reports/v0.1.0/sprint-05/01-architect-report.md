---
sprint: 05
title: Inline architecture brief (delta) — port the rate-limit overlay to @discourse/mcp 0.3.1
author: orchestrator
date: 2026-12-02
basis: commit e638b30 (never pushed; worktree .claude/worktrees/eager-moore-91ef89), full design in
  `git show e638b30:reports/v0.1.0/sprint-05/01-architect-report.md`
---

# Delta brief: rate-limit fix on 0.3.1

The original design (load-time overlay, SHA-256-gated, fail-soft) stays. Only the target changed:
`origin/main` pins `@discourse/mcp` **0.3.1** (latest on npm, 2026-08-25). The overlay in e638b30
targets 0.2.9 and would silently do nothing on 0.3.1.

## Re-verified on 0.3.1 (2026-12-02)
- `dist/http/client.js` `withRetries`: retries on 429 **and** 5xx, delays 250/500 ms, ignores
  `Retry-After`, one `setTimeout` covering all attempts, and applies to every method with
  `allowRetries=true` — JSON POST/PUT/DELETE included (duplicate-write risk). Multipart already
  passes `allowRetries=false`.
- `dist/tools/builtin/read_topic.js`: still breaks only on an empty filtered page (extra request for
  topics shorter than `post_limit`); `meta.has_more` still derived from `posts_count`. New in 0.3.1:
  each page goes through `withRateLimit(key, …, 200)` and `accepted_answers` projection — keep both.
- New in 0.3.1: `util/json_response.js` `withRateLimit` (200 ms min interval per site for some
  tools). It does not protect the 20/min User-API-Key budget; leave it untouched.
- No upstream fix or issue exists (searched discourse/discourse-mcp).

## Decisions
1. **Same mechanism**: `serve` spawns upstream with `node --import src/overlay/register.js`;
   `register.js` swaps the two modules via `node:module` hooks only if the installed upstream is
   `TARGET_VERSION = '0.3.1'` **and** each original file matches its SHA-256. Otherwise stock upstream
   runs and a warning goes to stderr (one line per skipped file — corrected after implementation). `VCG_FORUM_MCP_DISABLE_FIXES=1` → stock.
2. **Overlay copies are rebuilt from the 0.3.1 originals** (`src/overlay/discourse-mcp-0.3.1/…`),
   minimal diffs, upstream MIT LICENSE kept next to them. The 0.2.9 copies are not carried over.
3. **HTTP client**: retry only GET/HEAD on 429/502/503/504 (not other 5xx for writes — writes are
   never retried); honor `Retry-After` (delta-seconds and HTTP-date), fallback Discourse body
   `extras.wait_seconds`, then exponential backoff; per-request wait budget default 60 s
   (`VCG_FORUM_MCP_MAX_RETRY_WAIT_SECONDS`); per-attempt timeout (fresh `AbortController` per
   attempt, caller signal still respected); final 429 error names the wait time.
4. **read_topic**: stop once `current > highest_post_number` (from first page; fall back to old
   behavior if absent); `has_more` from `highest_post_number`.
5. **Manifest is extensible** (array of `{rel, sha256, label}`) — Issue #9 will add a search
   enrichment to the same overlay later; do not hard-code "two files".
6. **CI guard against silent no-op**: a test asserts the installed upstream version and SHAs match
   the manifest. A Dependabot bump of `@discourse/mcp` then fails CI instead of quietly dropping
   the fixes.

## Write scope (@builder)
`src/overlay/**`, `src/discourse.js`, `src/commands/serve.js`, `test/**`, `package.json` (scripts
only), `.github/workflows/ci.yml` (add `npm test`), `.gitignore` (exception so overlay `dist/`
copies are tracked). Docs (`docs/SETUP.md`, `SECURITY.md` rate-limit text, `README.md`) and
`CHANGELOG.md` → @scribe afterwards.

## Gates
@security (new runtime code path, module substitution, network retry behavior) + deterministic
`npm test` + CLI smoke. ux_gate: skip.
