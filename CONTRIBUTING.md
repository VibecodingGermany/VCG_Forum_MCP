# Contributing

## Philosophy

This wrapper is intentionally **thin**. It bakes the VCG forum URL and onboarding, then delegates all MCP logic to the official [`@discourse/mcp`](https://github.com/discourse/discourse-mcp) package.

**Custom forum tools belong upstream**, not in a fork. If you want a new Discourse tool (e.g., `discourse_update_post`, `discourse_list_categories`, etc.), the right place is the official `@discourse/mcp` repository.

## Before you start

- The wrapper is **write-scope limited to `trusted-coders` team members** (see `CODEOWNERS`).
- Code is plain Node ESM with no build step — keep it simple.
- The sole runtime dependency is pinned exactly to `@discourse/mcp` (currently `0.3.1`); transitive security fixes go through `overrides` or the lockfile, never by forking upstream.

## Submitting a change

1. **For a new tool:** Open an issue on [`discourse/discourse-mcp`](https://github.com/discourse/discourse-mcp) first. Implement it there, then update our pin once it's released.

2. **For a wrapper-level fix** (e.g., improved onboarding, token handling, CLI UX):
   - Open a GitHub issue describing the change.
   - Discuss with the `trusted-coders` team.
   - Fork, create a branch (`git checkout -b fix/your-fix`), and implement.
   - Add tests if the change affects CLI behavior (manual smoke tests are documented in the builder report and validator sign-off).
   - Open a pull request with a clear title and description.

3. **Security findings:**
   - Do **not** open a public issue.
   - Email `cubetribe@googlemail.com` with details.
   - We will coordinate a fix before disclosure.

## Development workflow

### Install for development

```bash
git clone https://github.com/VibecodingGermany/VCG_Forum_MCP.git
cd VCG_Forum_MCP
npm install
npm link
```

### Test the CLI

Without a real profile (no login required):

```bash
node src/cli.js --version
node src/cli.js help
node src/cli.js config
```

With a real profile (requires `vcg-forum-mcp login` first):

```bash
node src/cli.js serve
```

### Run the tests

```bash
npm test
```

The suite covers the rate-limit overlay (`src/overlay/`): retry policy, `Retry-After` handling, the `read_topic` pagination fix, the `VCG_FORUM_MCP_DISABLE_FIXES=1` switch, and an end-to-end run through `serve` against a fake forum. CI runs `npm test` as well.

The guard test (`test/overlay.test.js`) checks that the installed `@discourse/mcp` is exactly the version in the overlay manifest and that the original files match their recorded SHA-256 hashes. It fails if `@discourse/mcp` changes. See "Updating `@discourse/mcp`" below before you fix it.

### Testing a local build

To try your changes as the `vcg-forum-mcp` command:

```bash
npm link
vcg-forum-mcp serve
```

Without a real profile, `serve` exits with a login hint. To check the overlay, run `serve` with a profile and look at stderr. Either you see `upstream fixes active for @discourse/mcp 0.3.1: ...`, or you see a `WARNING` line that says which file was not patched and why. The status line goes to stderr only, because stdout carries the MCP protocol. To compare with the stock upstream, set `VCG_FORUM_MCP_DISABLE_FIXES=1`.

### Code style

- **ESM only** — use `import`/`export`, no `require()` except for the two pinned `createRequire` calls in `src/cli.js` and `src/config.js`.
- **No linter/formatter** — keep code clean and readable by hand.
- **Comments for non-obvious logic** — especially around permission modes and credential handling.
- **Error messages should be helpful** — guide the user toward the fix (see `src/commands/serve.js` for examples).

## Branching and PRs

- Branch from `main`.
- Use conventional commit style: `feat(login): add SSO retry logic` or `fix(serve): clear error message`.
- Keep PRs focused on one change.
- All PRs require approval from a `trusted-coders` team member before merge.

## Dependency updates

- **`@discourse/mcp`** — only update if a new release fixes a bug or security issue. Coordinate with the team before bumping.
  - Bumping the pin makes the overlay guard test fail on purpose. The rate-limit fixes are patched copies of specific upstream files, so they are not applied to any other version.
  - To bump: take the new upstream `dist/http/client.js` and `dist/tools/builtin/read_topic.js`, re-apply the `VCG-FIX` changes under `src/overlay/discourse-mcp-<version>/`, update `TARGET_VERSION` and the SHA-256 values in `src/overlay/index.js`, then run `npm test`.
  - Until that is done, `serve` still runs, but it uses the stock upstream and prints a warning.
- **No new dependencies** without team discussion. Every dependency increases supply-chain risk and maintenance burden.

## Release process

The `trusted-coders` team owns releases. When ready:

1. Update `package.json` version (follows semver).
2. Add a dated entry to `CHANGELOG.md`.
3. Tag and push: `git tag v0.X.Y && git push origin main --tags`.
4. The GitHub Actions workflow (`.github/workflows/release.yml`) handles npm publishing.

## Questions?

- Open an issue on this repo for wrapper-specific questions.
- Open an issue on [`discourse/discourse-mcp`](https://github.com/discourse/discourse-mcp) for forum tool questions.
- Email `cubetribe@googlemail.com` for private matters or security concerns.

Thank you for contributing!
