import test from 'node:test';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import module from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { MANIFEST, TARGET_VERSION, decideOverlay, planOverlay, resolveUpstreamDir } from '../src/overlay/index.js';

const tmpDirs = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'vcg-fake-upstream-'));
  tmpDirs.push(d);
  return d;
};
test.after(() => { for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true }); });

function fakeUpstream(version, mutate = {}) {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: '@discourse/mcp', version }));
  const real = resolveUpstreamDir();
  for (const { rel } of MANIFEST) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    const content = fs.readFileSync(path.join(real, rel), 'utf8');
    fs.writeFileSync(path.join(dir, rel), mutate[rel] ? content + '\n// tampered\n' : content);
  }
  return dir;
}

test('installed upstream matches the manifest: both files applied (fails loudly on an @discourse/mcp bump)', () => {
  const plan = planOverlay();
  assert.equal(plan.version, TARGET_VERSION);
  assert.deepEqual(plan.skipped, []);
  assert.deepEqual(plan.applied.map((a) => a.rel).sort(), MANIFEST.map((m) => m.rel).sort());
  for (const a of plan.applied) {
    assert.match(a.url, /^file:\/\//);
    assert.match(a.source, /VCG-FIX/);
  }
});

test('overlay copies ship the upstream license', () => {
  const overlayLicense = fs.readFileSync(new URL('../src/overlay/discourse-mcp-0.3.1/LICENSE', import.meta.url), 'utf8');
  const upstreamLicense = fs.readFileSync(path.join(resolveUpstreamDir(), 'LICENSE'), 'utf8');
  assert.equal(overlayLicense, upstreamLicense);
});

test('a different upstream version skips everything', () => {
  const dir = fakeUpstream('0.3.0');
  const plan = planOverlay({ upstreamDir: dir });
  assert.equal(plan.applied.length, 0);
  assert.equal(plan.skipped.length, MANIFEST.length);
  assert.match(plan.skipped[0].reason, /installed @discourse\/mcp is 0\.3\.0/);
});

test('one tampered file skips only that file', () => {
  const dir = fakeUpstream(TARGET_VERSION, { 'dist/http/client.js': true });
  const plan = planOverlay({ upstreamDir: dir });
  assert.deepEqual(plan.skipped.map((s) => s.rel), ['dist/http/client.js']);
  assert.deepEqual(plan.applied.map((a) => a.rel), ['dist/tools/builtin/read_topic.js']);
});

test('missing upstream files are skipped, not thrown', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: TARGET_VERSION }));
  const plan = planOverlay({ upstreamDir: dir });
  assert.equal(plan.applied.length, 0);
  assert.equal(plan.skipped.length, MANIFEST.length);
});

test('decideOverlay: disabled via env, missing registerHooks, or plan', () => {
  assert.equal(decideOverlay({ env: { VCG_FORUM_MCP_DISABLE_FIXES: '1' }, hasRegisterHooks: true }).action, 'skip');
  const old = decideOverlay({ env: {}, hasRegisterHooks: false });
  assert.equal(old.action, 'skip');
  assert.equal(old.level, 'warning');
  assert.match(old.message, /Node >= 22\.15/);
  assert.equal(decideOverlay({ env: {}, hasRegisterHooks: true }).action, 'plan');
  assert.equal(decideOverlay({ env: { VCG_FORUM_MCP_DISABLE_FIXES: '0' }, hasRegisterHooks: true }).action, 'plan');
});

test('symlinked upstream dir exposes both the realpath and the symlink URL', () => {
  const real = fakeUpstream(TARGET_VERSION);
  const link = path.join(tmp(), 'link');
  fs.symlinkSync(real, link, 'dir');
  const plan = planOverlay({ upstreamDir: link });
  assert.equal(plan.applied.length, MANIFEST.length);
  for (const a of plan.applied) {
    assert.equal(a.urls.length, 2);
    assert.ok(a.urls.includes(a.url));
    assert.ok(a.urls.some((u) => u.includes('/link/')));
  }
});

test('status banner is not printed when no upstream module is loaded', { skip: typeof module.registerHooks === 'function' ? false : 'needs registerHooks' }, () => {
  const register = new URL('../src/overlay/register.js', import.meta.url).href;
  const r = spawnSync(process.execPath, ['--import', register, '-e', '0'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.doesNotMatch(r.stderr, /upstream fixes active/);
});

test('GUARD: installed @discourse/mcp version and original file SHAs match the manifest', () => {
  const dir = resolveUpstreamDir();
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const hint = 'A @discourse/mcp bump needs the overlay rebuilt from the new originals (src/overlay/index.js MANIFEST + copies).';
  assert.equal(pkg.version, TARGET_VERSION, hint);
  for (const { rel, sha256 } of MANIFEST) {
    const actual = createHash('sha256').update(fs.readFileSync(path.join(dir, rel))).digest('hex');
    assert.equal(actual, sha256, `${rel}: ${hint}`);
  }
});

test('overlay copies exist for every manifest entry and are marked as patched', () => {
  for (const { rel } of MANIFEST) {
    const copy = fs.readFileSync(new URL(`../src/overlay/discourse-mcp-${TARGET_VERSION}/${rel}`, import.meta.url), 'utf8');
    assert.match(copy, /VCG-FIX/);
  }
});

// Runs the REAL src/overlay/register.js via `node --import` against a stub upstream (seam:
// VCG_FORUM_MCP_TEST_UPSTREAM_DIR). The entry imports each stub file and exits 3 if it was substituted.
function runPreloadAgainstStub(version) {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: '@discourse/mcp', version, type: 'module' }));
  for (const { rel } of MANIFEST) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), "export const MARK = 'original';\n"); // SHA never matches the manifest
  }
  const entry = path.join(dir, 'entry.mjs');
  fs.writeFileSync(entry, `
    const rels = ${JSON.stringify(MANIFEST.map((m) => m.rel))};
    for (const rel of rels) {
      const m = await import(new URL(rel, ${JSON.stringify(new URL(`file://${dir}/`).href)}).href);
      if (m.MARK !== 'original') process.exit(3);
    }
  `);
  const register = new URL('../src/overlay/register.js', import.meta.url).href;
  return spawnSync(process.execPath, ['--import', register, entry], {
    encoding: 'utf8',
    env: { ...process.env, VCG_FORUM_MCP_TEST_UPSTREAM_DIR: dir, VCG_FORUM_MCP_DISABLE_FIXES: '' },
  });
}

const regSkip = typeof module.registerHooks === 'function' ? false : 'needs registerHooks';

test('real register.js, wrong SHAs: no substitution, one stderr warning per file, empty stdout, exit 0', { skip: regSkip }, () => {
  const r = runPreloadAgainstStub(TARGET_VERSION);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
  const lines = r.stderr.trim().split('\n');
  assert.equal(lines.length, MANIFEST.length, r.stderr);
  for (const { rel } of MANIFEST) assert.ok(lines.some((l) => l.includes(`WARNING: ${rel} not patched`)), rel);
});

test('real register.js, wrong version: no substitution, one stderr warning per file, empty stdout, exit 0', { skip: regSkip }, () => {
  const r = runPreloadAgainstStub('0.3.0');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
  const lines = r.stderr.trim().split('\n');
  assert.equal(lines.length, MANIFEST.length, r.stderr);
  for (const l of lines) assert.match(l, /installed @discourse\/mcp is 0\.3\.0/);
});

test('VCG_FORUM_MCP_DISABLE_FIXES=1 preload logs the notice and applies nothing', { skip: typeof module.registerHooks === 'function' ? false : 'needs registerHooks' }, () => {
  const register = new URL('../src/overlay/register.js', import.meta.url).href;
  const r = spawnSync(process.execPath, ['--import', register, '-e', '0'], {
    encoding: 'utf8',
    env: { ...process.env, VCG_FORUM_MCP_DISABLE_FIXES: '1' },
  });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /upstream fixes disabled/);
});
