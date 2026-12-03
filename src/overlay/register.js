// `node --import` entry used by `vcg-forum-mcp serve`. Must never throw and must never write to
// stdout (stdout is the MCP JSON-RPC channel): every message goes to stderr.

import module from 'node:module';
import { bannerText, decideOverlay, planOverlay } from './index.js';

const log = (msg) => process.stderr.write(`[vcg-forum-mcp] ${msg}\n`);

try {
  const decision = decideOverlay({
    env: process.env,
    hasRegisterHooks: typeof module.registerHooks === 'function',
  });

  if (decision.action === 'skip') {
    log(decision.level === 'warning' ? `WARNING: ${decision.message}` : decision.message);
  } else {
    const plan = planOverlay();
    const byUrl = new Map();
    for (const a of plan.applied) for (const u of a.urls) byUrl.set(u, a);
    const served = new Set();

    for (const { rel, reason } of plan.skipped) {
      log(`WARNING: ${rel} not patched (${reason}); running it unmodified`);
    }

    if (byUrl.size > 0) {
      module.registerHooks({
        load(url, context, nextLoad) {
          const result = nextLoad(url, context);
          const entry = byUrl.get(url);
          if (entry === undefined) return result;
          try {
            // The status line is truthful: printed once every applied file was actually served.
            if (!served.has(entry.rel)) {
              served.add(entry.rel);
              if (served.size === plan.applied.length) log(bannerText(plan.applied.map((x) => x.label)));
            }
          } catch {
            // never break module loading
          }
          return { ...result, format: 'module', source: entry.source };
        },
      });
    }
  }
} catch (e) {
  try {
    log(`WARNING: could not apply upstream fixes (${e?.message ?? e}); running stock @discourse/mcp`);
  } catch {
    // never throw from the preload
  }
}
