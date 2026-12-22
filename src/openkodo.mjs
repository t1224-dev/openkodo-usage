import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_BASE_URL = 'https://api.openkodo.ai';
const UPSTREAM_PATH = '/api/plugin/usage';
const UPSTREAM_TIMEOUT_MS = 15_000;

export class UsageError extends Error {
  constructor(code, message, options = {}) {
    super(message, options);
    this.name = 'UsageError';
    this.code = code;
    this.httpStatus = options.httpStatus ?? 502;
  }
}

export function defaultConfigPath(env = process.env) {
  const appData = env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(appData, 'openkodo', 'config.json');
}

export async function loadCredentials(env = process.env) {
  const envKey = typeof env.OPENKODO_API_KEY === 'string' ? env.OPENKODO_API_KEY.trim() : '';
  const envBase = typeof env.OPENKODO_BASE_URL === 'string' ? env.OPENKODO_BASE_URL.trim() : '';
  if (envKey) return { apiKey: envKey, baseUrl: envBase || DEFAULT_BASE_URL };

  const configPath = env.OPENKODO_CONFIG || defaultConfigPath(env);
  let config;
  try {
    config = JSON.parse(await readFile(configPath, 'utf8'));
  } catch (err) {
    if (err?.code === 'ENOENT') {
      throw new UsageError(
        'config_missing',
        'OpenKodoの認証設定が見つかりません。サーバー側で npx openkodo-cli auth login を実行してください。',
        { httpStatus: 503 }
      );
    }
    throw new UsageError(
      'config_invalid',
      'OpenKodoの認証設定を読み取れませんでした。設定ファイルの内容を確認してください。',
      { httpStatus: 503 }
    );
  }

  const apiKey = typeof config?.api_key === 'string' ? config.api_key.trim() : '';
  if (!apiKey) {
    throw new UsageError(
      'config_invalid',
      'OpenKodoのAPIキーが設定されていません。サーバー側で npx openkodo-cli auth login を実行してください。',
      { httpStatus: 503 }
    );
  }
  const baseUrl =
    envBase || (typeof config?.base_url === 'string' && config.base_url.trim()) || DEFAULT_BASE_URL;
  return { apiKey, baseUrl };
}

const asNumber = (value) => {
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : 0;
};
const asInt = (value) => Math.round(asNumber(value));
const microsToUsd = (value) => Math.round(asNumber(value)) / 1_000_000;
const roundUsd = (value) => Math.round(value * 1_000_000) / 1_000_000;
const clampPct = (value) => Math.min(100, Math.max(0, asNumber(value)));
const isoOrNull = (value) => {
  if (typeof value !== 'string' || !value.trim()) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
};

// Only whitelisted fields leave this function. The API response also contains
// account details, which must never reach the public page or JSON endpoint.
export function sanitizeUsage(raw, fetchedAt = new Date().toISOString()) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new UsageError('invalid_response', 'OpenKodo APIの応答を読み取れませんでした。');
  }
  if (raw.credits_remaining_micros === undefined || raw.plan_used_pct === undefined) {
    throw new UsageError(
      'invalid_response',
      'OpenKodo APIの応答に必要な使用量の項目がありませんでした。'
    );
  }

  const includedUsd = roundUsd(microsToUsd(raw.credits_included_micros));
  const remainingUsd = roundUsd(microsToUsd(raw.credits_remaining_micros));
  const usage = raw.usage && typeof raw.usage === 'object' ? raw.usage : {};
  const modelWindows = Array.isArray(raw.model_windows) ? raw.model_windows : [];

  return {
    ok: true,
    fetched_at: fetchedAt,
    stale: false,
    plan: typeof raw.plan === 'string' ? raw.plan : typeof raw.plan_code === 'string' ? raw.plan_code : '',
    credits: {
      remaining_usd: remainingUsd,
      included_usd: includedUsd,
      used_usd: roundUsd(Math.max(0, includedUsd - remainingUsd))
    },
    month: {
      used_pct: clampPct(raw.plan_used_pct),
      ends_at: isoOrNull(raw.period_end)
    },
    windows: {
      five_hours: {
        used_pct: clampPct(raw.window_5h_used_pct),
        used_usd: roundUsd(microsToUsd(raw.cost_5h_micros)),
        limit_usd: roundUsd(microsToUsd(raw.credits_per_5h_micros)),
        resets_at: isoOrNull(raw.resets_5h_at),
        requests: asInt(raw.requests_5h),
        requests_limit: asInt(raw.requests_limit_5h)
      },
      seven_days: {
        used_pct: clampPct(raw.window_7d_used_pct),
        used_usd: roundUsd(microsToUsd(raw.cost_7d_micros)),
        limit_usd: roundUsd(microsToUsd(raw.credits_per_week_micros)),
        resets_at: isoOrNull(raw.resets_7d_at),
        requests: asInt(raw.requests_7d),
        requests_limit: null
      }
    },
    model_windows: modelWindows
      .filter((item) => item && typeof item === 'object' && typeof item.model === 'string' && item.model)
      .map((item) => ({ model: item.model, used: asInt(item.used), limit: asInt(item.limit) })),
    recent: {
      requests: asInt(usage.requests),
      succeeded: asInt(usage.succeeded),
      failed: asInt(usage.failed),
      input_tokens: asInt(usage.input_tokens),
      output_tokens: asInt(usage.output_tokens),
      cached_tokens: asInt(usage.cached_tokens),
      cache_hit_pct: clampPct(usage.cache_hit_pct)
    }
  };
}

export async function fetchOpenkodoUsage({
  env = process.env,
  fetchImpl = globalThis.fetch,
  timeoutMs = UPSTREAM_TIMEOUT_MS
} = {}) {
  const { apiKey, baseUrl } = await loadCredentials(env);
  let endpoint;
  try {
    endpoint = new URL(UPSTREAM_PATH, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
  } catch {
    throw new UsageError('config_invalid', 'OpenKodoの接続先URLが正しくありません。設定を確認してください。', {
      httpStatus: 503
    });
  }

  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${apiKey}`,
        'user-agent': 'openkodo-usage-dashboard/1.0'
      },
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (err) {
    const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    if (timedOut) {
      throw new UsageError(
        'upstream_timeout',
        'OpenKodo APIの応答がタイムアウトしました。しばらくしてから再試行してください。'
      );
    }
    throw new UsageError(
      'upstream_unreachable',
      'OpenKodo APIに接続できませんでした。サーバー側のネットワークを確認してください。'
    );
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new UsageError(
        'auth_failed',
        'OpenKodoの認証に失敗しました。サーバー側のAPIキーを確認してください。'
      );
    }
    throw new UsageError(
      'upstream_error',
      `OpenKodo APIがエラーを返しました（HTTP ${response.status}）。`
    );
  }

  let raw;
  try {
    raw = await response.json();
  } catch {
    throw new UsageError('invalid_response', 'OpenKodo APIの応答を読み取れませんでした。');
  }
  return sanitizeUsage(raw, new Date().toISOString());
}

export function createUsageService({
  fetchUsage = () => fetchOpenkodoUsage(),
  ttlMs = 20_000,
  retryMs = 15_000,
  minAttemptGapMs = 5_000,
  now = () => Date.now()
} = {}) {
  let latest = null;
  let lastFailure = null;
  let lastAttemptAt = null;
  let pending = null;

  async function refresh() {
    if (pending) return pending;
    lastAttemptAt = now();
    pending = (async () => {
      try {
        const data = await fetchUsage();
        latest = { data, at: now() };
        lastFailure = null;
      } catch (err) {
        lastFailure =
          err instanceof UsageError
            ? err
            : new UsageError('upstream_error', 'OpenKodo APIの使用量を取得できませんでした。', {
                cause: err
              });
      } finally {
        pending = null;
      }
    })();
    return pending;
  }

  async function get() {
    if (pending) await pending;
    const time = now();
    const hasData = latest !== null;
    const fresh = hasData && time - latest.at < ttlMs;
    const retryGap = hasData ? retryMs : minAttemptGapMs;
    const canAttempt = lastAttemptAt === null || time - lastAttemptAt >= retryGap;
    if (!fresh && canAttempt) await refresh();

    if (latest) {
      const failure = lastFailure;
      if (!failure) {
        return { httpStatus: 200, body: { ...latest.data, stale: false } };
      }
      return {
        httpStatus: 200,
        body: {
          ...latest.data,
          stale: true,
          error: { code: failure.code, message: failure.message }
        }
      };
    }

    const error = lastFailure ?? new UsageError('upstream_error', '使用量をまだ取得できていません。');
    return {
      httpStatus: error.httpStatus ?? 502,
      body: { ok: false, error: { code: error.code, message: error.message } }
    };
  }

  return { get };
}
