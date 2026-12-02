---
sprint: sprint-00 (implicit, security docs + lockfile)
date: 2026-12-02
agent: orchestrator (direct)
status: DONE
version_relevance: patch
ux_gate: skip
---

# Transitive advisories: reachability on @discourse/mcp 0.3.1

## Context
A local, never-pushed working state (worktree `nice-bartik`) documented advisory reachability for
`@discourse/mcp` 0.2.9 and bumped five transitive packages in the lockfile. Since then `origin/main`
moved to 0.3.1 with `overrides` for the MCP SDK and Zod (PRs #6–#8), which superseded those lockfile
bumps. This report redoes the analysis for 0.3.1 instead of carrying over the 0.2.9 claims.

## Findings
- `npm audit` on `origin/main` (2cefd4a): **1 critical** — `cross-spawn` 7.0.6, GHSA-ghv9-86vm-4v8m
  (command injection on Windows when spawning batch files).
- `npm audit fix` (no `--force`) → `cross-spawn` 7.1.2, lockfile only (3 lines); `npm audit`: **0**.
  `@discourse/mcp` stays pinned at 0.3.1.
- **CI gap (not fixed here, see Open items):** `.github/workflows/security-audit.yml` runs
  `npm audit --audit-level=high || true`, so the "NPM Audit" check can never fail. It was green on
  PR #10 while the critical advisory above was open.

## Reachability measurement
Method: a `node:module` `registerHooks` resolve hook records every module URL the upstream server
resolves. The server (`node_modules/@discourse/mcp/dist/index.js`) ran over stdio against a local
fake Discourse (`/about.json`, `/search.json`, `/session/current.json`) with a throwaway profile, in
both modes (`--allow_writes=false` and `=true`). Requests sent: `initialize`, `tools/list`,
`tools/call discourse_search_posts`, `tools/call discourse_search`.

Result (identical in both modes; 15 tools read-only, 31 with writes; both search calls returned
results, no `isError`):

| Package | Loaded? | Detail |
|---|---|---|
| cross-spawn | no | only imported by SDK `client/stdio.js`; upstream imports `client/index.js`, `inMemory.js`, `server/*` |
| express, qs, ip-address | no | SDK Express/OAuth helpers, unused |
| @hono/node-server | yes | `dist/index.mjs` + constants only; `serve-static` (GHSA-frvp-7c67-39w9) not loaded |
| hono | yes | `dist/helper/websocket/index.js` only |
| fast-uri | yes | via `ajv`; processes built-in meta-schema URIs only |

Upstream's optional HTTP transport binds to `127.0.0.1` and validates the `Host` header
(`dist/index.js`); the wrapper never enables it.

Not measured: `login` (`generate-user-api-key`) — it needs an interactive browser approval. The old
0.2.9 analysis covered it; static check shows it uses Node's `crypto`/`readline`, not the packages above.

## Files changed
- `package-lock.json` — `cross-spawn` 7.0.6 → 7.1.2.
- `SECURITY.md` — "Upstream dependency" section rewritten for 0.3.1: audit status, measured
  reachability, lockfile vs. npx/global scope (conservative: overrides not guaranteed there),
  HTTP-mode note.
- `CONTRIBUTING.md` — pin note no longer names 0.2.9.
- `CHANGELOG.md` — `[Unreleased]` → Security.

## Superseded from the local `nice-bartik` state
- Lockfile bumps (fast-uri, ip-address, hono, @hono/node-server, qs): superseded by PRs #6–#8.
- Its SECURITY.md text: reused in spirit, but every claim re-measured on 0.3.1. Its claim that
  overrides/lockfile reach `npx`/global installs was not carried over.

## Open items
- Make the audit gate real: drop `|| true` from `security-audit.yml` (security surface — separate PR,
  needs owner OK because it can block future Dependabot PRs).
