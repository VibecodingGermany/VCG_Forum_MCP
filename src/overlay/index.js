// Load-time overlay for the pinned upstream @discourse/mcp: replaces upstream modules with
// patched copies (see discourse-mcp-0.3.1/) — but only when the installed upstream is exactly the
// version and file content the copies were made from. Pure functions; no side effects on import.

import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const TARGET_VERSION = '0.3.1';

// rel path (inside @discourse/mcp) -> SHA-256 of the ORIGINAL upstream file the copy was made from.
// `label` names the fix in the status line (in this order).
export const MANIFEST = [
  {
    rel: 'dist/tools/builtin/read_topic.js',
    sha256: '9924d76ba0b960940fd758df2a7ebb11e29f3a619d1ce58f8b3ac07c1811d7ad',
    label: 'read_topic pagination',
  },
  {
    rel: 'dist/http/client.js',
    sha256: '7c6147033cdadf10b9d03467a7dc86cca132b266a687ee906945376f31d8c93b',
    label: 'HTTP 429 retry',
  },
];

export const OVERLAY_ROOT = fileURLToPath(new URL(`./discourse-mcp-${TARGET_VERSION}/`, import.meta.url));

// Directory as Node resolves it (may be a symlink, e.g. pnpm or npm link).
function resolveRawUpstreamDir() {
  // TEST-ONLY seam: VCG_FORUM_MCP_TEST_UPSTREAM_DIR changes only WHERE the original files are
  // located and hashed. Overlay sources always come from OVERLAY_ROOT, so this cannot load arbitrary code:
  // a directory is substituted only if its files hash to the manifest SHA-256 values.
  const testDir = process.env.VCG_FORUM_MCP_TEST_UPSTREAM_DIR;
  if (testDir) return testDir;
  const require = createRequire(import.meta.url);
  return path.dirname(require.resolve('@discourse/mcp/package.json'));
}

export function resolveUpstreamDir() {
  return fs.realpathSync(resolveRawUpstreamDir());
}

export function bannerText(labels) {
  return `upstream fixes active for @discourse/mcp ${TARGET_VERSION}: ${labels.join(', ')}`;
}

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/**
 * Decide which overlay files may be applied to the installed upstream.
 * Returns { version, applied: [{ rel, label, url, urls, source }], skipped: [{ rel, reason }] }.
 * `urls` holds the realpath URL and, when different, the pre-realpath URL (--preserve-symlinks).
 */
export function planOverlay({ upstreamDir, readFile = fs.readFileSync, overlayRoot = OVERLAY_ROOT } = {}) {
  const rawDir = upstreamDir ?? resolveRawUpstreamDir();
  let dir = rawDir;
  try {
    dir = fs.realpathSync(rawDir);
  } catch {
    // keep rawDir; reading will report the problem per file
  }
  const applied = [];
  const skipped = [];

  let version;
  try {
    version = JSON.parse(readFile(path.join(dir, 'package.json'), 'utf8')).version;
  } catch (e) {
    for (const { rel } of MANIFEST) skipped.push({ rel, reason: `cannot read upstream package.json: ${e.message}` });
    return { version: undefined, applied, skipped };
  }

  for (const { rel, sha256: expected, label } of MANIFEST) {
    if (version !== TARGET_VERSION) {
      skipped.push({ rel, reason: `installed @discourse/mcp is ${version}, overlay targets ${TARGET_VERSION}` });
      continue;
    }
    try {
      const actual = sha256(readFile(path.join(dir, rel)));
      if (actual !== expected) {
        skipped.push({ rel, reason: 'upstream file content differs from the version the fix was made for' });
        continue;
      }
      const source = fs.readFileSync(path.join(overlayRoot, rel), 'utf8');
      const url = pathToFileURL(path.join(dir, rel)).href;
      const rawUrl = pathToFileURL(path.join(rawDir, rel)).href;
      applied.push({ rel, label, url, urls: [...new Set([url, rawUrl])], source });
    } catch (e) {
      skipped.push({ rel, reason: e.message });
    }
  }
  return { version, applied, skipped };
}

/** Pure decision: should the overlay run at all? */
export function decideOverlay({ env = process.env, hasRegisterHooks }) {
  if (env.VCG_FORUM_MCP_DISABLE_FIXES === '1') {
    return {
      action: 'skip',
      level: 'notice',
      message: 'upstream fixes disabled (VCG_FORUM_MCP_DISABLE_FIXES=1); running stock @discourse/mcp',
    };
  }
  if (!hasRegisterHooks) {
    return {
      action: 'skip',
      level: 'warning',
      message: 'upstream fixes need Node >= 22.15 (module.registerHooks); running stock @discourse/mcp',
    };
  }
  return { action: 'plan' };
}
