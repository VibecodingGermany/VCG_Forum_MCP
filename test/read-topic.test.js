import test from 'node:test';
import assert from 'node:assert/strict';
import module from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveUpstreamDir } from '../src/overlay/index.js';
import { makeTopic, range, startFakeDiscourse, topicRequests } from './helpers/fake-discourse.js';

const hooksAvailable = typeof module.registerHooks === 'function';
const skip = hooksAvailable ? false : 'module.registerHooks needs Node >= 22.15';

const GAP_NUMBERS = range(1, 30).filter((n) => ![3, 6, 9, 12, 15, 18].includes(n));

let upstream;
async function setup(topics) {
  if (!upstream) {
    // Register the overlay first; upstream modules must be imported dynamically afterwards.
    await import('../src/overlay/register.js');
    const dir = resolveUpstreamDir();
    const load = (rel) => import(pathToFileURL(path.join(dir, rel)).href);
    upstream = {
      Logger: (await load('dist/util/logger.js')).Logger,
      SiteState: (await load('dist/site/state.js')).SiteState,
      registerAllTools: (await load('dist/tools/registry.js')).registerAllTools,
    };
  }
  const fake = await startFakeDiscourse({ topics });
  const tools = {};
  const server = { registerTool(name, _meta, handler) { tools[name] = { handler }; } };
  const logger = new upstream.Logger('silent');
  const siteState = new upstream.SiteState({ logger, timeoutMs: 5000, defaultAuth: { type: 'none' } });
  await upstream.registerAllTools(server, siteState, logger, { allowWrites: false, toolsMode: 'discourse_api_only', hideSelectSite: true });
  siteState.selectSite(fake.url);
  const read = async (args) => {
    const res = await tools.discourse_read_topic.handler(args, {});
    assert.ok(!res.isError, res.content?.[0]?.text);
    return JSON.parse(res.content[0].text);
  };
  return { fake, read };
}

test('1-post topic costs exactly one /t/ request', { skip }, async () => {
  const { fake, read } = await setup({ 1: makeTopic([1]) });
  try {
    const out = await read({ topic_id: 1 });
    assert.equal(out.posts.length, 1);
    assert.equal(topicRequests(fake).length, 1);
  } finally { await fake.close(); }
});

test('3 posts with post_limit 50 costs one request', { skip }, async () => {
  const { fake, read } = await setup({ 1: makeTopic([1, 2, 3]) });
  try {
    const out = await read({ topic_id: 1, post_limit: 50 });
    assert.deepEqual(out.posts.map((p) => p.post_number), [1, 2, 3]);
    assert.equal(topicRequests(fake).length, 1);
  } finally { await fake.close(); }
});

test('30 posts with post_limit 50 costs two requests', { skip }, async () => {
  const { fake, read } = await setup({ 1: makeTopic(range(1, 30)) });
  try {
    const out = await read({ topic_id: 1, post_limit: 50 });
    assert.deepEqual(out.posts.map((p) => p.post_number), range(1, 30));
    assert.equal(topicRequests(fake).length, 2);
  } finally { await fake.close(); }
});

test('deleted posts (posts_count < highest_post_number): all posts returned, no extra request', { skip }, async () => {
  const topic = makeTopic(GAP_NUMBERS);
  assert.equal(topic.posts.length, 24);
  const { fake, read } = await setup({ 1: topic });
  try {
    const out = await read({ topic_id: 1, post_limit: 50 });
    // Bounding by posts_count (24) would stop at "27 > 24" and silently drop posts 27-30.
    assert.deepEqual(out.posts.map((p) => p.post_number), GAP_NUMBERS);
    assert.equal(topicRequests(fake).length, 2);
  } finally { await fake.close(); }
});

test('payload without highest_post_number falls back to the empty-page termination', { skip }, async () => {
  const { fake, read } = await setup({ 1: makeTopic([1, 2, 3], { omitHighest: true }) });
  try {
    const out = await read({ topic_id: 1, post_limit: 50 });
    assert.deepEqual(out.posts.map((p) => p.post_number), [1, 2, 3]);
    assert.equal(topicRequests(fake).length, 2);
  } finally { await fake.close(); }
});

test('start_post_number beyond the end: one request, no posts', { skip }, async () => {
  const { fake, read } = await setup({ 1: makeTopic(range(1, 30)) });
  try {
    const out = await read({ topic_id: 1, start_post_number: 100 });
    assert.equal(out.posts.length, 0);
    assert.equal(topicRequests(fake).length, 1);
  } finally { await fake.close(); }
});

test('has_more uses highest_post_number (gap topic and plain topics)', { skip }, async () => {
  let ctx = await setup({ 1: makeTopic(GAP_NUMBERS) });
  try {
    const partial = await ctx.read({ topic_id: 1, start_post_number: 20, post_limit: 5 });
    assert.deepEqual(partial.posts.map((p) => p.post_number), [20, 21, 22, 23, 24]);
    assert.equal(partial.meta.has_more, true);
    const full = await ctx.read({ topic_id: 1, post_limit: 50 });
    assert.equal(full.meta.has_more, false);
  } finally { await ctx.fake.close(); }

  ctx = await setup({ 1: makeTopic(range(1, 30)) });
  try {
    assert.equal((await ctx.read({ topic_id: 1, post_limit: 5 })).meta.has_more, true);
    assert.equal((await ctx.read({ topic_id: 1, start_post_number: 100 })).meta.has_more, false);
  } finally { await ctx.fake.close(); }
});
