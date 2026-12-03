---
sprint: 05
title: Rate-limit fix — port the upstream overlay to @discourse/mcp 0.3.1
status: done
ux_gate: skip
version_relevance: patch
---

# Sprint 05 — Rate-limit fix on @discourse/mcp 0.3.1

## Goal
Stop the 20 requests/min User API Key limit from breaking normal use of `serve`. Upstream
`@discourse/mcp` 0.3.1 retries 429s with 250/500 ms delays, ignores `Retry-After`, and retries
writes. It also makes an extra empty request at the end of `read_topic`. Fix this without forking
upstream, and fail safe if upstream changes.

## Scope
- Load-time overlay (`src/overlay/`): `serve` starts upstream with `node --import src/overlay/register.js`.
  Patched copies of two upstream files (`dist/http/client.js`, `dist/tools/builtin/read_topic.js`)
  replace the originals, and only if the installed upstream is exactly 0.3.1 with matching SHA-256 hashes.
- HTTP retry: GET/HEAD only, on 429/502/503/504. Wait `Retry-After`, then `extras.wait_seconds`, then
  exponential backoff. Total wait per request 60 s (`VCG_FORUM_MCP_MAX_RETRY_WAIT_SECONDS`, max 3600).
  Writes are never retried.
- `read_topic`: stop at `highest_post_number`; no extra empty request.
- Opt-out: `VCG_FORUM_MCP_DISABLE_FIXES=1` runs stock upstream.
- Guard test: fails when the installed upstream version or file hashes no longer match the manifest.
- Docs: SETUP.md, SECURITY.md (rate-limit section), CONTRIBUTING.md, README.md, `help` output, CHANGELOG.

## Non-goals
- No change to upstream's `withRateLimit` (200 ms per-site throttle). It does not protect the
  User API Key budget.
- No upstream PR or issue in this sprint.
- No version bump. VERSION is written only by the release sprint.

## Write-scope ownership
- Builder: `src/overlay/**`, `src/discourse.js`, `src/commands/serve.js`, `test/**`, `package.json`
  (scripts only), `.github/workflows/ci.yml`, `.gitignore`.
- Scribe: `docs/SETUP.md`, `SECURITY.md` (rate-limit section), `CONTRIBUTING.md`, `README.md`,
  `src/commands/help.js` (Environment section), `CHANGELOG.md` (`[Unreleased]`), this file,
  `plans/v0.1.0/PLAN.md` (sprint table row).

## Risks
- Retry on a write duplicates it → writes are excluded from retry by method, not by status.
- Upstream bump silently drops the fixes → guard test fails CI instead.
- Module substitution runs code from the overlay → hash-gated, Node >= 22.15 required, loaded only in the `serve` child process.

## Acceptance criteria
- [ ] `npm test` passes (builder-reported 47/47; orchestrator to verify).
- [ ] Serve with fixes active prints the status line on stderr; with `VCG_FORUM_MCP_DISABLE_FIXES=1` it runs stock (builder-reported; orchestrator to verify).
- [ ] A 1-post topic costs one request with the fixes, two with stock (builder-reported; orchestrator to verify).
- [ ] @security review of the overlay and retry path.
- [ ] Docs state the actual 0.3.1 behavior and do not claim automatic retry for writes (scribe pass done; verify on review).

## Test strategy
- `npm test` (unit: retry policy, Retry-After parsing, read_topic pagination, guard, tampered file;
  e2e: `serve` against a fake forum).
- Manual CLI smoke: `node src/cli.js help`, `--version`, `config`.
- ux_gate: skip (no UI paths).

## Changelog note
- "Fixed: rate limits on `serve` — reads retried on 429/502/503/504 with `Retry-After` and a 60 s
  budget, writes never retried, `read_topic` no extra request; applied only to `@discourse/mcp` 0.3.1
  with matching file hashes (`VCG_FORUM_MCP_DISABLE_FIXES=1` opts out)."

## Result
Ported the never-pushed 0.2.9 overlay (commit e638b30) to `@discourse/mcp` 0.3.1 (latest; no upstream fix
or issue exists). `serve` now starts upstream with a SHA-256/version-gated load-time overlay that patches
`dist/http/client.js` (retry only GET/HEAD on 429/502/503/504, honor Retry-After → `extras.wait_seconds` →
backoff, 60 s budget, per-attempt timeout, writes never retried — fixes upstream's duplicate-write risk)
and `dist/tools/builtin/read_topic.js` (no extra empty request; `has_more` from `highest_post_number`).
A guard test fails CI if `@discourse/mcp` is bumped without re-porting. Docs corrected (removed false
"automatically retry" claims). Gates: `npm test` 50/50; @security APPROVED with notes — Medium test gap
(fail-soft path now tested through the real `register.js`) and three Lows fixed in-sprint; Date.parse
hardening and redirect handling left as follow-ups. Reports: `reports/v0.1.0/sprint-05/`.
