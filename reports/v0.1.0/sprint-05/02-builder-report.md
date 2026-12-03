---
sprint: 05
agent: builder
title: Port the rate-limit overlay to @discourse/mcp 0.3.1
date: 2026-12-02
status: DONE
basis: e638b30 (0.2.9 implementation, never pushed); brief 01-architect-report.md
---

# Builder report

## What changed vs. e638b30, and why
- **Overlay copies rebuilt from the 0.3.1 originals** (`src/overlay/discourse-mcp-0.3.1/`), minimal diffs
  marked `VCG-FIX`, upstream MIT LICENSE alongside. Relative imports in the copies resolve because the
  `load` hook serves the patched source under the REAL upstream file URL (realpath and symlink URL both
  registered), so `../definition.js`, `../../util/json_response.js` etc. resolve to upstream.
- **Manifest** (`src/overlay/index.js`): `TARGET_VERSION = '0.3.1'`; array of `{rel, sha256, label}`:
  - `dist/tools/builtin/read_topic.js` 9924d76ba0b960940fd758df2a7ebb11e29f3a619d1ce58f8b3ac07c1811d7ad
  - `dist/http/client.js` 7c6147033cdadf10b9d03467a7dc86cca132b266a687ee906945376f31d8c93b
- **client.js**: retry only GET/HEAD on 429/502/503/504 (was: any status >= 500). Other statuses
  (e.g. 500/501) and all writes pass through unchanged with one attempt; write 429/502/503/504 get the
  "Writes are never retried" message. Retry-After (seconds/HTTP-date) -> `extras.wait_seconds` -> exponential
  backoff, 60 s budget (`VCG_FORUM_MCP_MAX_RETRY_WAIT_SECONDS`, validated, clamped to 3600 s),
  per-attempt timeout with caller signal honored.
- **read_topic.js**: stop at `highest_post_number`, `has_more` from it, fallback to old behavior if absent.
- `serve` -> `runDiscourseMcp(args, { withFixes: true })`; `login` unchanged.
- Tests ported and adapted; new: GUARD test (installed version + original SHAs vs manifest), tampered-file
  warning on stderr, DISABLE_FIXES preload test, GET 500/501 not retried, `*NoRetry` write helpers.

## 0.3.1 differences handled
- 0.3.1 `HttpClient` has `postNoRetry/putNoRetry/deleteNoRetry`, `expectedStatus` for multipart, and no longer
  logs response bodies: all kept (the 0.2.9 copy logged bodies; that line was NOT reintroduced).
- `request()` takes `allowRetries`; the patched retry decision combines it with the method check.
- read_topic is now `defineTool`-based (handler gets `ctx`), uses `withRateLimit(...)` and `accepted_answers`
  projection: untouched. `withRateLimit` is not modified.
- Upstream's original timeout covered all attempts with one timer; now per attempt.

## Files Changed
- `src/overlay/index.js`, `src/overlay/register.js` (new)
- `src/overlay/discourse-mcp-0.3.1/LICENSE`, `dist/http/client.js`, `dist/tools/builtin/read_topic.js` (new)
- `src/discourse.js`, `src/commands/serve.js`
- `test/helpers/fake-discourse.js`, `test/http-retry.test.js`, `test/overlay.test.js`,
  `test/read-topic.test.js`, `test/serve-e2e.test.js` (new)
- `package.json` (scripts.test only), `.github/workflows/ci.yml` (`npm test` step), `.gitignore`
  (`!/src/overlay/*/dist/` exception; `dist/` was ignored)

## Results
- `npm test`: 47 tests, 47 pass, 0 fail (~2 s).
- E2E through `node src/cli.js serve` (temp XDG_CONFIG_HOME): stderr shows
  `[vcg-forum-mcp] upstream fixes active for @discourse/mcp 0.3.1: read_topic pagination, HTTP 429 retry`;
  1-post topic = 1 request with fixes, 2 with `VCG_FORUM_MCP_DISABLE_FIXES=1`; Retry-After: 1 waited out.
- `node src/cli.js --version`, `help`, `config` work.
- Not touched: README, docs/**, SECURITY.md, CHANGELOG.md, plans/**. Docs referencing the overlay need @scribe.

## Security follow-up (after 04-security-report.md)

Fixes for the Medium and three Low findings (Date.parse hardening and the Info item skipped by decision).

- **Medium** - `test/overlay.test.js`: the simulated fail-soft test is replaced by two tests that run the real
  `src/overlay/register.js` via `node --import` against a stub upstream (wrong SHAs; wrong version). They assert no
  substitution (the entry exits 3 if a stub was replaced), one stderr warning per file, empty stdout, exit 0.
  Seam: `VCG_FORUM_MCP_TEST_UPSTREAM_DIR`, read only in `resolveRawUpstreamDir()` (`src/overlay/index.js`). It changes only
  where the originals are located and hashed; overlay sources still come only from `src/overlay/discourse-mcp-0.3.1/`,
  and a directory is used only if its files match the manifest SHA-256 values. Unset = identical behavior.
- **Low** - `mergeSignals` now returns `{ signal, cleanup }`; cleanup runs in the attempt's `finally` (`VCG-FIX`).
- **Low** - `formatDuration` returns "more than 24h" for non-finite or > 24 h values (`VCG-FIX`); still fails fast.
- **Low** - `test/serve-e2e.test.js` strips host `VCG_FORUM_MCP_*` env before applying overrides.

### Files Changed
- `src/overlay/discourse-mcp-0.3.1/dist/http/client.js`
- `src/overlay/index.js`
- `test/overlay.test.js`, `test/http-retry.test.js` (2 new tests: huge Retry-After, listener cleanup), `test/serve-e2e.test.js`

### Test count
`npm test`: 50/50 pass (was 47). `node src/cli.js help` works.
