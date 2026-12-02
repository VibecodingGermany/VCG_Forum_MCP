import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import module from 'node:module';
import { fileURLToPath } from 'node:url';
import { makeTopic, startFakeDiscourse, topicRequests } from './helpers/fake-discourse.js';

const skip = typeof module.registerHooks === 'function' ? false : 'module.registerHooks needs Node >= 22.15';
const CLI = fileURLToPath(new URL('../src/cli.js', import.meta.url));

// Host VCG_FORUM_MCP_* settings must not leak into the spawned server.
function cleanEnv() {
  const e = { ...process.env };
  for (const k of Object.keys(e)) if (k.startsWith('VCG_FORUM_MCP_')) delete e[k];
  return e;
}

// Runs `vcg-forum-mcp serve` against the fake forum, connects an MCP client over stdio.
async function withServer(fake, { env = {} } = {}, fn) {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');

  const xdg = fs.mkdtempSync(path.join(os.tmpdir(), 'vcg-e2e-'));
  fs.mkdirSync(path.join(xdg, 'vcg-forum-mcp'), { recursive: true });
  fs.writeFileSync(
    path.join(xdg, 'vcg-forum-mcp', 'profile.json'),
    JSON.stringify({ auth_pairs: [{ site: fake.url, user_api_key: 'test-key' }] }),
  );

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [CLI, 'serve', '--site', fake.url],
    env: { ...cleanEnv(), XDG_CONFIG_HOME: xdg, ...env },
    stderr: 'pipe',
  });
  let stderr = '';
  transport.stderr?.on('data', (d) => { stderr += d.toString(); });

  const client = new Client({ name: 'vcg-e2e', version: '0.0.0' });
  await client.connect(transport);
  try {
    return await fn({
      client,
      stderr: () => stderr,
      read: (args) => client.callTool({ name: 'discourse_read_topic', arguments: args }),
    });
  } finally {
    await client.close();
    fs.rmSync(xdg, { recursive: true, force: true });
  }
}

const fakeOpts = (rateLimit) => ({
  topics: { 1: makeTopic([1]) },
  intercept: (req) => (req.url.startsWith('/ai/tools') ? { status: 404, body: 'not found' } : rateLimit?.(req)),
});

test('serve with fixes: 1-post read costs one request, banner on stderr', { skip }, async () => {
  const fake = await startFakeDiscourse(fakeOpts());
  try {
    await withServer(fake, {}, async ({ read, stderr }) => {
      const res = await read({ topic_id: 1 });
      assert.ok(!res.isError, res.content?.[0]?.text);
      assert.equal(JSON.parse(res.content[0].text).posts.length, 1);
      const reqs = topicRequests(fake);
      assert.equal(reqs.length, 1);
      assert.equal(reqs[0].headers['user-api-key'], 'test-key');
      assert.match(stderr(), /\[vcg-forum-mcp\] upstream fixes active/);
    });
  } finally { await fake.close(); }
});

test('serve with fixes: GET 429 with Retry-After is waited out and succeeds', { skip }, async () => {
  let n = 0;
  const fake = await startFakeDiscourse(fakeOpts((req) => {
    if (req.url.startsWith('/t/') && ++n === 1) return { status: 429, headers: { 'Retry-After': '1' }, body: 'slow down' };
  }));
  try {
    await withServer(fake, {}, async ({ read }) => {
      const t0 = Date.now();
      const res = await read({ topic_id: 1 });
      assert.ok(!res.isError, res.content?.[0]?.text);
      assert.ok(Date.now() - t0 >= 1000);
      assert.equal(topicRequests(fake).length, 2);
    });
  } finally { await fake.close(); }
});

test('serve with fixes: long rate limit fails fast with an actionable error', { skip }, async () => {
  const fake = await startFakeDiscourse(fakeOpts((req) => {
    if (req.url.startsWith('/t/')) {
      return {
        status: 429,
        headers: { 'Retry-After': '3600', 'Discourse-Rate-Limit-Error-Code': 'user_api_key_limiter_1_day' },
        body: { error_type: 'rate_limit', extras: { wait_seconds: 3600 } },
      };
    }
  }));
  try {
    await withServer(fake, {}, async ({ read }) => {
      const res = await read({ topic_id: 1 });
      assert.equal(res.isError, true);
      assert.match(res.content[0].text, /retry after 1h/);
      assert.match(res.content[0].text, /daily User API key limit/);
      assert.equal(topicRequests(fake).length, 1);
    });
  } finally { await fake.close(); }
});

test('VCG_FORUM_MCP_DISABLE_FIXES=1 runs stock upstream: same read costs 2 requests', { skip }, async () => {
  const fake = await startFakeDiscourse(fakeOpts());
  try {
    await withServer(fake, { env: { VCG_FORUM_MCP_DISABLE_FIXES: '1' } }, async ({ read, stderr }) => {
      const res = await read({ topic_id: 1 });
      assert.ok(!res.isError, res.content?.[0]?.text);
      assert.equal(topicRequests(fake).length, 2);
      assert.match(stderr(), /upstream fixes disabled/);
    });
  } finally { await fake.close(); }
});
