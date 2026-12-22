import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  UsageError,
  createUsageService,
  fetchOpenkodoUsage,
  loadCredentials,
  sanitizeUsage
} from '../src/openkodo.mjs';

const rawUsage = {
  api_version: 1,
  cost_5h_micros: 271939,
  cost_7d_micros: 2543029,
  credits_included_micros: 60000000,
  credits_per_5h_micros: 9000000,
  credits_per_week_micros: 18000000,
  credits_remaining_micros: 59456971,
  email: 'private@example.com',
  internal_note: 'must-not-leak',
  plan: 'Lite',
  plan_code: 'lite',
  plan_used_pct: 0.9,
  period_end: '2027-01-17T01:27:21Z',
  resets_5h_at: '2026-12-21T15:27:21Z',
  resets_7d_at: '2026-12-24T01:27:21Z',
  requests_5h: 254,
  requests_limit_5h: 30000,
  requests_7d: 1512,
  window_5h_used_pct: 3.02,
  window_7d_used_pct: 14.12,
  model_windows: [{ limit: 4347, model: 'deepseek-v4.1-flash-1214', used: 254 }],
  usage: {
    requests: 1512,
    succeeded: 1501,
    failed: 11,
    input_tokens: 218940804,
    output_tokens: 1407134,
    cached_tokens: 215267409,
    cache_hit_pct: 98.32219717252889
  }
};

test('sanitizeUsage keeps usage fields and drops account details', () => {
  const data = sanitizeUsage(rawUsage, '2026-12-21T15:30:00.000Z');
  assert.equal(data.plan, 'Lite');
  assert.equal(data.fetched_at, '2026-12-21T15:30:00.000Z');
  assert.equal(data.stale, false);
  assert.equal(data.credits.remaining_usd, 59.456971);
  assert.equal(data.credits.included_usd, 60);
  assert.equal(data.credits.used_usd, 0.543029);
  assert.equal(data.month.used_pct, 0.9);
  assert.equal(data.month.ends_at, '2027-01-17T01:27:21.000Z');
  assert.equal(data.windows.five_hours.used_pct, 3.02);
  assert.equal(data.windows.five_hours.used_usd, 0.271939);
  assert.equal(data.windows.five_hours.limit_usd, 9);
  assert.equal(data.windows.five_hours.requests, 254);
  assert.equal(data.windows.five_hours.requests_limit, 30000);
  assert.equal(data.windows.seven_days.used_pct, 14.12);
  assert.equal(data.windows.seven_days.limit_usd, 18);
  assert.equal(data.windows.seven_days.requests, 1512);
  assert.equal(data.model_windows[0].model, 'deepseek-v4.1-flash-1214');
  assert.equal(data.recent.cache_hit_pct, 98.32219717252889);

  const serialized = JSON.stringify(data);
  assert.ok(!serialized.includes('private@example.com'));
  assert.ok(!serialized.includes('must-not-leak'));
});

test('sanitizeUsage clamps percentages and rejects malformed responses', () => {
  const data = sanitizeUsage({
    ...rawUsage,
    plan_used_pct: 140,
    window_5h_used_pct: -2,
    window_7d_used_pct: 101
  });
  assert.equal(data.month.used_pct, 100);
  assert.equal(data.windows.five_hours.used_pct, 0);
  assert.equal(data.windows.seven_days.used_pct, 100);
  assert.equal(data.recent.cache_hit_pct, 98.32219717252889);
  assert.throws(() => sanitizeUsage(null), (err) => err instanceof UsageError && err.code === 'invalid_response');
  assert.throws(
    () => sanitizeUsage({ plan: 'Lite' }),
    (err) => err instanceof UsageError && err.code === 'invalid_response'
  );
});

test('loadCredentials prefers OPENKODO_API_KEY and reads the CLI config otherwise', async () => {
  assert.deepEqual(await loadCredentials({ OPENKODO_API_KEY: 'ok_live_env' }), {
    apiKey: 'ok_live_env',
    baseUrl: 'https://api.openkodo.ai'
  });

  const dir = await mkdtemp(path.join(os.tmpdir(), 'okdash-'));
  try {
    const file = path.join(dir, 'config.json');
    await writeFile(
      file,
      JSON.stringify({ base_url: 'https://api.openkodo.ai', api_key: 'ok_live_file', email: 'x@example.com' })
    );
    const creds = await loadCredentials({ OPENKODO_CONFIG: file });
    assert.equal(creds.apiKey, 'ok_live_file');
    await assert.rejects(
      () => loadCredentials({ OPENKODO_CONFIG: path.join(dir, 'missing.json') }),
      (err) => err.code === 'config_missing'
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('fetchOpenkodoUsage calls the usage endpoint with a bearer token', async () => {
  let seenUrl;
  let seenAuth;
  const data = await fetchOpenkodoUsage({
    env: { OPENKODO_API_KEY: 'ok_live_test', OPENKODO_BASE_URL: 'https://api.example.test' },
    fetchImpl: async (url, init) => {
      seenUrl = String(url);
      seenAuth = init.headers.authorization;
      return new Response(JSON.stringify(rawUsage), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
  });
  assert.equal(seenUrl, 'https://api.example.test/api/plugin/usage');
  assert.equal(seenAuth, 'Bearer ok_live_test');
  assert.equal(data.credits.remaining_usd, 59.456971);
});

test('fetchOpenkodoUsage classifies authentication, network, timeout, and bad responses', async () => {
  const env = { OPENKODO_API_KEY: 'ok_live_test', OPENKODO_BASE_URL: 'https://api.example.test' };

  await assert.rejects(
    () => fetchOpenkodoUsage({ env, fetchImpl: async () => new Response('{}', { status: 401 }) }),
    (err) => err instanceof UsageError && err.code === 'auth_failed' && err.httpStatus === 502
  );
  await assert.rejects(
    () =>
      fetchOpenkodoUsage({
        env,
        fetchImpl: async () => {
          throw new TypeError('network down');
        }
      }),
    (err) => err.code === 'upstream_unreachable'
  );
  await assert.rejects(
    () =>
      fetchOpenkodoUsage({
        env,
        fetchImpl: async () => {
          const error = new Error('timed out');
          error.name = 'TimeoutError';
          throw error;
        }
      }),
    (err) => err.code === 'upstream_timeout'
  );
  await assert.rejects(
    () =>
      fetchOpenkodoUsage({
        env,
        fetchImpl: async () => new Response('not json', { status: 200 })
      }),
    (err) => err.code === 'invalid_response'
  );
});

test('createUsageService caches data, serves stale data on failure, and retries', async () => {
  let time = 0;
  let calls = 0;
  let shouldFail = false;
  const service = createUsageService({
    ttlMs: 20,
    retryMs: 15,
    minAttemptGapMs: 5,
    now: () => time,
    fetchUsage: async () => {
      calls += 1;
      if (shouldFail) throw new UsageError('upstream_unreachable', 'offline');
      return sanitizeUsage(rawUsage, '2026-12-21T15:30:00.000Z');
    }
  });

  let result = await service.get();
  assert.equal(result.httpStatus, 200);
  assert.equal(result.body.stale, false);
  assert.equal(result.body.plan, 'Lite');
  assert.equal(calls, 1);

  time = 10;
  result = await service.get();
  assert.equal(calls, 1);
  assert.equal(result.body.stale, false);

  shouldFail = true;
  time = 25;
  result = await service.get();
  assert.equal(calls, 2);
  assert.equal(result.httpStatus, 200);
  assert.equal(result.body.stale, true);
  assert.equal(result.body.error.code, 'upstream_unreachable');
  assert.equal(result.body.credits.remaining_usd, 59.456971);

  time = 30;
  result = await service.get();
  assert.equal(calls, 2);
  assert.equal(result.body.stale, true);

  time = 41;
  result = await service.get();
  assert.equal(calls, 3);
  assert.equal(result.body.stale, true);

  shouldFail = false;
  time = 60;
  result = await service.get();
  assert.equal(calls, 4);
  assert.equal(result.body.stale, false);
  assert.equal(result.body.error, undefined);
});

test('createUsageService reports errors before the first success and recovers', async () => {
  let time = 0;
  let fail = true;
  let calls = 0;
  const service = createUsageService({
    ttlMs: 20,
    retryMs: 15,
    minAttemptGapMs: 5,
    now: () => time,
    fetchUsage: async () => {
      calls += 1;
      if (fail) throw new UsageError('config_missing', 'missing', { httpStatus: 503 });
      return sanitizeUsage(rawUsage, '2026-12-21T15:30:00.000Z');
    }
  });

  let result = await service.get();
  assert.equal(result.httpStatus, 503);
  assert.equal(result.body.ok, false);
  assert.equal(result.body.error.code, 'config_missing');
  assert.equal(calls, 1);

  time = 2;
  result = await service.get();
  assert.equal(calls, 1);
  assert.equal(result.body.ok, false);

  fail = false;
  time = 6;
  result = await service.get();
  assert.equal(calls, 2);
  assert.equal(result.httpStatus, 200);
  assert.equal(result.body.ok, true);
  assert.equal(result.body.stale, false);
});

test('createUsageService shares one in-flight request', async () => {
  let calls = 0;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const service = createUsageService({
    now: () => 0,
    fetchUsage: async () => {
      calls += 1;
      await gate;
      return sanitizeUsage(rawUsage, '2026-12-21T15:30:00.000Z');
    }
  });

  const first = service.get();
  const second = service.get();
  await Promise.resolve();
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(calls, 1);
  assert.equal(a.body.ok, true);
  assert.equal(b.body.ok, true);
});
