import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/app.mjs';

const samplePayload = {
  ok: true,
  fetched_at: '2026-12-21T15:30:00.000Z',
  stale: false,
  plan: 'Lite',
  credits: { remaining_usd: 59.456971, included_usd: 60, used_usd: 0.543029 },
  month: { used_pct: 0.9, ends_at: '2027-01-17T01:27:21.000Z' },
  windows: {
    five_hours: {
      used_pct: 3.02,
      used_usd: 0.271939,
      limit_usd: 9,
      resets_at: '2026-12-21T15:27:21.000Z',
      requests: 254,
      requests_limit: 30000
    },
    seven_days: {
      used_pct: 14.12,
      used_usd: 2.543029,
      limit_usd: 18,
      resets_at: '2026-12-24T01:27:21.000Z',
      requests: 1512,
      requests_limit: null
    }
  },
  model_windows: [{ model: 'deepseek-v4.1-flash-1214', used: 254, limit: 4347 }],
  recent: {
    requests: 1512,
    succeeded: 1501,
    failed: 11,
    input_tokens: 218940804,
    output_tokens: 1407134,
    cached_tokens: 215267409,
    cache_hit_pct: 98.32219717252889
  }
};

async function withServer(service, run) {
  const server = createServer(createApp({ service }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections?.();
    });
  }
}

test('serves the page, assets, usage JSON, and health with security headers', async () => {
  await withServer(
    { get: async () => ({ httpStatus: 200, body: samplePayload }) },
    async (base) => {
      const page = await fetch(base + '/');
      assert.equal(page.status, 200);
      assert.match(page.headers.get('content-type'), /text\/html/);
      assert.match(page.headers.get('content-security-policy'), /connect-src 'self'/);
      assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
      const html = await page.text();
      assert.match(html, /OpenKodo/);
      assert.doesNotMatch(html, /private@example\.com/);

      const api = await fetch(base + '/api/usage');
      assert.equal(api.status, 200);
      assert.equal(api.headers.get('cache-control'), 'no-store');
      const body = await api.json();
      assert.equal(body.plan, 'Lite');
      assert.equal(body.credits.remaining_usd, 59.456971);

      const health = await fetch(base + '/healthz');
      assert.equal(health.status, 200);
      assert.equal((await health.json()).ok, true);

      const script = await fetch(base + '/app.js');
      assert.equal(script.status, 200);
      assert.match(script.headers.get('content-type'), /javascript/);

      const icon = await fetch(base + '/favicon.svg');
      assert.equal(icon.status, 200);
      assert.match(icon.headers.get('content-type'), /image\/svg\+xml/);

      const head = await fetch(base + '/', { method: 'HEAD' });
      assert.equal(head.status, 200);
      assert.equal(await head.text(), '');
    }
  );
});

test('passes through service errors and rejects unsupported routes and methods', async () => {
  await withServer(
    {
      get: async () => ({
        httpStatus: 503,
        body: { ok: false, error: { code: 'config_missing', message: 'missing' } }
      })
    },
    async (base) => {
      const api = await fetch(base + '/api/usage');
      assert.equal(api.status, 503);
      assert.equal((await api.json()).error.code, 'config_missing');

      const post = await fetch(base + '/api/usage', { method: 'POST' });
      assert.equal(post.status, 405);
      assert.equal(post.headers.get('allow'), 'GET, HEAD');

      const missing = await fetch(base + '/nope');
      assert.equal(missing.status, 404);
    }
  );
});
