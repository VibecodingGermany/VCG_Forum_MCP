# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed
- Minimum Node.js version raised from 18 to 24 to match `@discourse/mcp`, which declares `engines.node >=24` since 0.2.9; the CI matrix now tests Node 24.x and 26.x instead of 18.x/20.x/22.x, and the security audit runs on 24.x

### Added
- Thin wrapper package `@vibecoding/forum-mcp` that wraps the official `@discourse/mcp@0.2.9` server
- CLI commands: `vcg-forum-mcp login`, `serve`, `config`, `help`, `--version`
- One-time browser-based authorization flow (Clerk SSO → Discourse User API Key)
- Local profile storage in `~/.config/vcg-forum-mcp/profile.json` (secure `0600` permissions)
- Read-only by default; opt-in write access via `--write` flag or `VCG_FORUM_MCP_ALLOW_WRITES=1`
- Configuration helpers: `vcg-forum-mcp config` prints `claude mcp add` commands and `.mcp.json` snippets (both read-only and write variants)
- Complete documentation: `README.md`, `docs/SETUP.md`, `SECURITY.md`, `CONTRIBUTING.md`
- Security hardening: no key logging, local `0600` profile storage, write gating, prompt-injection warnings
- Image-upload documentation: README section "Uploading Images", `vcg-forum-mcp config` and `help` now show the `--allowed_upload_paths` opt-in for local uploads via `discourse_upload_file`

### Fixed
- `vcg-forum-mcp help` (and any other command) no longer truncates its output when stdout is a pipe on macOS — the CLI now sets `process.exitCode` instead of calling `process.exit()` right after printing

### Security
- Lockfile: `cross-spawn` 7.0.6 → 7.1.2 (GHSA-ghv9-86vm-4v8m, critical, Windows only); `npm audit` now reports 0 vulnerabilities. `@discourse/mcp` stays pinned at 0.3.1
- `SECURITY.md` dependency section rewritten for `@discourse/mcp` 0.3.1, with a measured list of which transitive packages the server actually loads (none of the flagged code paths), what the repository lockfile does and does not cover for `npx`/global installs, and a note on upstream's optional loopback HTTP mode

### Fixed
- CI: the "NPM Audit" job ran `npm audit --audit-level=high || true` and therefore could never fail; it now fails on high or critical advisories

### Notes
- The wrapper delegates all MCP logic to `@discourse/mcp`; custom forum tools should be contributed upstream
- Write access requires admin to enable `write` scope in forum site setting `allow_user_api_key_scopes` (one-time)
- Distribution: `npx -y github:VibecodingGermany/VCG_Forum_MCP` (private repo, gh access required); planned future: `npm install -g @vibecoding/forum-mcp`
