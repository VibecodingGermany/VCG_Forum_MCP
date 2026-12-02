// Minimal fake Discourse HTTP server for tests. Importing this module has no side effects.

import http from 'node:http';

const CHUNK = 20;

/** Build a topic fixture from a list of post numbers (gaps = deleted posts). */
export function makeTopic(numbers, { omitHighest = false } = {}) {
  const posts = numbers.map((n) => ({
    id: 1000 + n,
    post_number: n,
    username: `user${n}`,
    created_at: '2026-01-01T00:00:00.000Z',
    raw: `raw of post ${n}`,
  }));
  return { title: 'Fake topic', slug: 'fake-topic', category_id: 1, tags: [], posts, omitHighest };
}

export const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

/** Emulates Discourse's /t/{id}.json windowing: first page = first 20 posts; post_number=N = 5 before + 15 from N, filled backwards to 20. */
export function topicPage(topic, postNumber) {
  const all = topic.posts;
  let window;
  if (!postNumber || postNumber <= 1) {
    window = all.slice(0, CHUNK);
  } else {
    const idx = all.findIndex((p) => p.post_number >= postNumber);
    if (idx === -1) {
      window = all.slice(-CHUNK);
    } else {
      let start = Math.max(0, idx - 5);
      const end = Math.min(all.length, idx + 15);
      if (end - start < CHUNK) start = Math.max(0, end - CHUNK);
      window = all.slice(start, end);
    }
  }
  const body = {
    id: 1,
    title: topic.title,
    slug: topic.slug,
    category_id: topic.category_id,
    tags: topic.tags,
    posts_count: all.length,
    chunk_size: CHUNK,
    post_stream: { posts: window },
  };
  if (!topic.omitHighest && all.length > 0) body.highest_post_number = all[all.length - 1].post_number;
  return body;
}

/**
 * Start the server on 127.0.0.1:<random port>.
 * `intercept(req)` may return { status, headers, body } to answer a request itself (req has .method, .url, .headers).
 * Returns { url, requests, topics, close }; `topics` maps topic id -> fixture.
 */
export async function startFakeDiscourse({ topics = {}, intercept } = {}) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const entry = { method: req.method, url: req.url, headers: req.headers };
    requests.push(entry);
    const send = (status, body, headers = {}) => {
      const isJson = typeof body !== 'string';
      res.writeHead(status, { 'Content-Type': isJson ? 'application/json' : 'text/plain', ...headers });
      res.end(isJson ? JSON.stringify(body) : body);
    };

    const custom = intercept?.(entry);
    if (custom) return send(custom.status, custom.body ?? '', custom.headers);

    const u = new URL(req.url, 'http://fake');
    if (u.pathname === '/about.json') return send(200, { about: { title: 'Fake' } });
    const m = u.pathname.match(/^\/t\/(\d+)\.json$/);
    if (m && topics[m[1]]) {
      const pn = Number(u.searchParams.get('post_number')) || 0;
      return send(200, topicPage(topics[m[1]], pn));
    }
    return send(404, 'not found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    topics,
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(resolve); }),
  };
}

export const topicRequests = (fake) => fake.requests.filter((r) => r.url.startsWith('/t/'));
