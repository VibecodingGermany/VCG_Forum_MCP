---
sprint: sprint-00 (implicit, docs-only)
date: 2026-10-06
agent: orchestrator (direct, trivial scope)
status: DONE
version_relevance: patch
ux_gate: skip
---

# Image-upload documentation (`--allowed_upload_paths`)

## Context
`@discourse/mcp@0.2.9` ships `discourse_upload_file`, but local file uploads are rejected unless the
server is started with `--allowed_upload_paths <dirs>`. The wrapper already forwards unknown flags
after `serve` unchanged (see `src/cli.js` → `runServe` → `serve(extraArgs)`), so no code path change
was needed — only documentation and the `config` / `help` output.

Verified beforehand (2026-10-06, local checkout and the `npx github:…` form Claude Code runs): with
the flag set, a path outside the allow-list is rejected with "File path not in allowed directories",
a path inside passes the allow-list and fails only at file access when missing. No upload was made.

## Re-verification on the current pin (2026-12-02, @discourse/mcp 0.3.1)
Work was rebased from an old 0.2.9 checkout onto `origin/main` (pin 0.3.1, Node >=24). Re-checked against the installed 0.3.1 code:
- `--allowed_upload_paths` still exists (`dist/index.js`); local paths and `file://` URLs go through `readAllowedLocalFile(..., ctx.allowedUploadPaths)`, http(s) URLs and `image_data` (base64) do not — matches the documentation.
- `help` / `config` / `--help` via pipe print 27 / 74 / 27 lines; exit codes: unknown command 1, `--version` 0, `serve` without profile 1.
- Upstream additionally caps local uploads at 25 MiB; the documented Discourse `max_image_size_kb` limit remains the tighter one.

## Files changed
- `README.md` — feature bullet, Claude Code / `.mcp.json` variants, "Upload Images" prompt row,
  new section "🖼️ Uploading Images" (allow-list rules, size limit, security rationale), CLI reference
  line + passthrough note.
- `src/commands/config.js` — third `claude mcp add` variant (A and B), third `.mcp.json` snippet,
  closing note on uploads; placeholder constant `UPLOAD_DIR_EXAMPLE`.
- `src/commands/help.js` — `--allowed_upload_paths <dirs>` option line.
- `docs/SETUP.md` — "Write-enabled + local image uploads" variant with link to the README section.
- `CHANGELOG.md` — `[Unreleased]` → Added entry.

## Side fix (one-liner, noted per Core Rule 2)
`src/cli.js` called `process.exit(code)` immediately after printing. On macOS stdout-to-pipe is
asynchronous in Node, so `vcg-forum-mcp help | cat` returned 9 of 27 lines (cut mid-word) — the very
output this sprint documents. Replaced with `process.exitCode = …`; all commands are synchronous
(`spawnSync`, sync fs), so the process still exits by itself and exit codes are preserved
(verified: unknown command → 1, missing profile on `serve` → 1, `--version` → 0).

## Checks
- `help` via pipe: 27/27 lines after the fix (9/27 before); `config` via pipe: 74/74.
- CI smoke commands (`node src/cli.js --version | --help | help | config`) run clean locally.
- No tests/lint scripts exist in `package.json`; nothing further to run.

## Routing log
- @builder / @scribe skipped: docs-only change with ≤70 added lines, orchestrator had full context
  of both files; no API/type/security surface touched. @api-guardian not applicable (no contract change).
