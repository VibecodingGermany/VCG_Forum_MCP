---
sprint: 05
agent: security
title: Security review — rate-limit overlay for @discourse/mcp 0.3.1
date: 2026-12-02
status: APPROVED
scope: worktree VCG_Forum_MCP-ratelimit, branch fix/rate-limit-0.3.1 (uncommitted): src/overlay/**, src/discourse.js, src/commands/serve.js, test/**, package.json, .gitignore, .github/workflows/ci.yml
persisted_by: orchestrator (read-only agent; verdict returned, report body persisted verbatim in substance)
---

# Security Review — Sprint 05

## Summary
Reviewed the load-time module overlay (`register.js`/`index.js`), both patched upstream copies (diffed
against `node_modules/@discourse/mcp/dist/...`), the spawn change and all new tests. Both originals'
SHA-256 values match the manifest. `npm test` 47/47. `npm audit --omit=dev`: 0 vulnerabilities.
**Verdict: APPROVED with notes.** No Critical or High findings. Docs changes (@scribe) were out of scope.

## Audit results
1. **Module substitution — sound.** Only a `load` hook, no `resolve` hook; substitution only on exact URL
   match against URLs derived from `require.resolve('@discourse/mcp/package.json')` + fixed manifest paths.
   Overlay source is read once at preload from the wrapper's own `src/overlay/` and held in memory, so no
   meaningful TOCTOU. Symlinks: realpath and pre-realpath URLs both registered. Fail-soft: version mismatch
   skips all, SHA mismatch skips that file, missing `registerHooks` / `DISABLE_FIXES=1` / any exception →
   stock with stderr warning; nothing goes to stdout (JSON-RPC channel). Banner only after files were served.
2. **Retry logic — sound.** `retryable = allowRetries && {GET, HEAD}`; writes and multipart never retried;
   only 429/502/503/504; errors without status never retried. Max 3 retries, budget clamped (digits only,
   ≤ 3600 s), per-attempt timeout also covers body read. Worst case ≈ 4 × timeoutMs + budget — no hang/loop.
   `Retry-After`: negatives/decimals/junk rejected, huge values exceed budget → fail fast, past dates → 0.
3. **Secrets — sound.** Auth headers never logged; 0.3.1 "never log response bodies" kept; rate-limit code
   echoed only if known or `^[a-z0-9_]{1,64}$` (tested).
4. **Timeouts/signals — mostly sound.** Fresh controller + timer per attempt, cleared in `finally`; caller
   abort honored during wait and fetch.
5. **Tests — adequate with one gap** (see Medium finding). E2E isolates config via temp `XDG_CONFIG_HOME`.
6. **Public-repo readiness — clean.** Only fixture keys; upstream MIT LICENSE shipped next to copies;
   changes marked `VCG-FIX`; `.gitignore` exception verified.

## Findings
| Severity | Title | Location | Remediation |
|----------|-------|----------|-------------|
| Medium | Fail-soft test does not run the real `register.js` (inline copy of its logging) | `test/overlay.test.js:120-133` | Run the real preload against a fake upstream; assert inactive hook, one warning per file on stderr, empty stdout, exit 0 |
| Low | Huge `Retry-After` gives "Infinityh"-style message (fails fast, cosmetic) | `client.js:293`, `:354-364` | Clamp display / treat non-finite as unknown |
| Low | V8 lenient `Date.parse` accepts junk → quick retries (still capped at 3) | `client.js:360-363` | Optionally require IMF-fixdate shape |
| Low | `mergeSignals` adds a never-removed listener to caller signal per attempt | `client.js:131`, `:376` | Return cleanup from `mergeSignals`, call in `finally` |
| Low | E2E tests inherit host `VCG_FORUM_MCP_*` env | `test/serve-e2e.test.js:28` | Strip `VCG_FORUM_MCP_*` before overrides |
| Info | Carried-over upstream behavior: absolute URLs in `urlFor`, redirects followed with custom auth header, full error bodies in memory | `client.js` | Separate follow-up (e.g. `redirect: "manual"`) |

## Dependency audit
`npm audit --omit=dev`: 0 vulnerabilities. No dependency changes beyond `scripts.test`.

## Verdict
STATUS: APPROVED (with notes). Medium test gap to be closed in this sprint; Lows optional.
