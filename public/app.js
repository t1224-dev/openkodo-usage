(() => {
  'use strict';

  const meta = (name) => document.querySelector(`meta[name="${name}"]`)?.content?.trim() || '';
  const USAGE_API = meta('usage-api') || '/api/usage';
  const configuredSeconds = Number.parseInt(meta('refresh-seconds'), 10);
  const refreshSeconds =
    Number.isFinite(configuredSeconds) && configuredSeconds >= 15 && configuredSeconds <= 3600
      ? configuredSeconds
      : 30;
  const REFRESH_MS = refreshSeconds * 1000;
  const COUNTDOWN_MS = 15_000;
  const STALE_AFTER_MS = 20 * 60_000;

  const $ = (id) => document.getElementById(id);
  const els = {
    main: $('main'),
    notice: $('notice'),
    plan: $('plan'),
    updated: $('updated'),
    dot: $('dot'),
    reload: $('reload'),
    credits: $('credits'),
    month: {
      pct: $('pct-month'),
      meter: $('meter-month'),
      amount: $('amount-month'),
      reset: $('reset-month')
    },
    five: {
      pct: $('pct-5h'),
      meter: $('meter-5h'),
      amount: $('amount-5h'),
      reset: $('reset-5h')
    },
    seven: {
      pct: $('pct-7d'),
      meter: $('meter-7d'),
      amount: $('amount-7d'),
      reset: $('reset-7d')
    },
    req5: $('req-5h'),
    req5Limit: $('req-5h-limit'),
    req7: $('req-7d'),
    refreshNote: $('refresh-note'),
    breakdownGrid: $('breakdown-grid')
  };

  const integerFormat = new Intl.NumberFormat('en-US');
  const compactFormat = new Intl.NumberFormat('ja-JP', {
    notation: 'compact',
    maximumFractionDigits: 1
  });
  const timeFormat = new Intl.DateTimeFormat('ja-JP', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });

  const state = {
    data: null,
    lastLoadedAt: 0,
    reloading: false
  };

  const toNumber = (value) => {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
  };
  const clampPct = (value) => Math.min(100, Math.max(0, toNumber(value)));
  const fmtInt = (value) => integerFormat.format(Math.round(toNumber(value)));
  const fmtCompact = (value) => compactFormat.format(toNumber(value));
  const fmtUsd = (value) =>
    '$' +
    toNumber(value).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  const fmtPct = (value) => clampPct(value).toFixed(1) + '%';

  function fmtRemaining(iso, now = Date.now()) {
    const target = Date.parse(iso ?? '');
    if (!Number.isFinite(target)) return '—';
    const ms = target - now;
    if (ms <= 0) return 'まもなく';
    const minutes = Math.ceil(ms / 60_000);
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    const mins = minutes % 60;
    if (days > 0) return hours > 0 ? `${days}日 ${hours}時間` : `${days}日`;
    if (hours > 0) return mins > 0 ? `${hours}時間 ${mins}分` : `${hours}時間`;
    return `${mins}分`;
  }

  function formatFetched(iso) {
    const time = Date.parse(iso ?? '');
    return Number.isFinite(time) ? timeFormat.format(new Date(time)) : '—';
  }

  function setNotice(text) {
    if (!text) {
      els.notice.hidden = true;
      els.notice.textContent = '';
      return;
    }
    els.notice.textContent = text;
    els.notice.hidden = false;
  }

  function setDot(kind) {
    els.dot.dataset.state = kind;
  }

  function setCredits(value) {
    const [whole, cents] = toNumber(value).toFixed(2).split('.');
    const visual = document.createElement('span');
    visual.className = 'hero-visual';
    visual.setAttribute('aria-hidden', 'true');

    const currency = document.createElement('span');
    currency.className = 'currency';
    currency.textContent = '$';

    const centsEl = document.createElement('span');
    centsEl.className = 'cents';
    centsEl.textContent = `.${cents}`;

    visual.append(currency, document.createTextNode(whole), centsEl);

    const spoken = document.createElement('span');
    spoken.className = 'sr-only';
    spoken.textContent = `${whole}.${cents} ドル`;

    els.credits.replaceChildren(visual, spoken);
  }

  function setMeter(meterEl, pct) {
    const value = clampPct(pct);
    const bar = meterEl.querySelector('progress');
    if (!bar) return;
    bar.value = value;
    bar.setAttribute('aria-valuetext', `${fmtPct(value)} 使用`);
  }

  function renderWindow(group, win) {
    group.pct.textContent = fmtPct(win.used_pct);
    setMeter(group.meter, win.used_pct);
    group.amount.textContent = `${fmtUsd(win.used_usd)} / ${fmtUsd(win.limit_usd)}`;
  }

  function renderBreakdown(data) {
    const recent = data.recent || {};
    const rows = [
      ['入力トークン', fmtCompact(recent.input_tokens)],
      ['出力トークン', fmtCompact(recent.output_tokens)],
      ['キャッシュヒット', `${clampPct(recent.cache_hit_pct).toFixed(1)}%`],
      ['成功 / 失敗', `${fmtInt(recent.succeeded)} / ${fmtInt(recent.failed)}`]
    ];

    for (const item of Array.isArray(data.model_windows) ? data.model_windows : []) {
      if (!item || typeof item.model !== 'string' || !item.model || toNumber(item.limit) <= 0) continue;
      rows.push([`モデル ${item.model}`, `${fmtInt(item.used)} / ${fmtInt(item.limit)}`]);
    }

    const fragment = document.createDocumentFragment();
    for (const [label, value] of rows) {
      const row = document.createElement('div');
      row.className = 'breakdown-row';
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = value;
      row.append(dt, dd);
      fragment.append(row);
    }
    els.breakdownGrid.replaceChildren(fragment);
  }

  function updateCountdowns() {
    const data = state.data;
    if (!data) return;
    const now = Date.now();
    els.month.reset.textContent = fmtRemaining(data.month?.ends_at, now);
    els.five.reset.textContent = fmtRemaining(data.windows?.five_hours?.resets_at, now);
    els.seven.reset.textContent = fmtRemaining(data.windows?.seven_days?.resets_at, now);
  }

  function render(data) {
    state.data = data;
    state.lastLoadedAt = Date.now();

    const credits = data.credits || {};
    const month = data.month || {};
    const five = data.windows?.five_hours || {};
    const seven = data.windows?.seven_days || {};

    setCredits(credits.remaining_usd);
    els.plan.textContent = data.plan ? `${data.plan} プラン` : 'プラン —';
    els.updated.textContent = `最終更新 ${formatFetched(data.fetched_at)}`;

    els.month.pct.textContent = fmtPct(month.used_pct);
    setMeter(els.month.meter, month.used_pct);
    els.month.amount.textContent = `${fmtUsd(credits.used_usd)} / ${fmtUsd(credits.included_usd)}`;

    renderWindow(els.five, five);
    renderWindow(els.seven, seven);
    els.req5.textContent = fmtInt(five.requests);
    els.req5Limit.textContent = fmtInt(five.requests_limit);
    els.req7.textContent = fmtInt(seven.requests);

    updateCountdowns();
    renderBreakdown(data);

    const fetchedMs = Date.parse(data.fetched_at ?? '');
    const tooOld = Number.isFinite(fetchedMs) && Date.now() - fetchedMs > STALE_AFTER_MS;

    if (data.stale) {
      setDot('stale');
      const detail = data.error?.message ? `（${data.error.message}）` : '';
      setNotice(
        `最新の取得に失敗しました。${detail}表示中の値は前回取得時点のものです。30秒ごとに再試行します。`
      );
    } else if (tooOld) {
      setDot('stale');
      const hint =
        USAGE_API === '/api/usage'
          ? ''
          : 'GitHub Actions の定期更新が止まっている可能性があります。';
      setNotice(`使用量データが20分以上更新されていません。${hint}`);
    } else {
      setDot('fresh');
      setNotice('');
    }
  }

  async function load({ manual = false } = {}) {
    if (state.reloading) return;
    state.reloading = true;
    if (manual) {
      els.reload.disabled = true;
      els.reload.textContent = '更新中…';
    }

    try {
      let response;
      try {
        const separator = USAGE_API.includes('?') ? '&' : '?';
        response = await fetch(`${USAGE_API}${separator}t=${Date.now()}`, {
          cache: 'no-store',
          headers: { accept: 'application/json' }
        });
      } catch {
        throw new Error('サーバーに接続できませんでした。');
      }

      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }

      if (!response.ok || !payload || payload.ok === false) {
        const message =
          payload?.error?.message || `使用量を取得できませんでした（HTTP ${response.status}）。`;
        throw new Error(message);
      }

      els.main.removeAttribute('aria-busy');
      render(payload);
    } catch (err) {
      els.main.removeAttribute('aria-busy');
      setDot('stale');
      const message =
        err instanceof Error && err.message ? err.message : '使用量を取得できませんでした。';
      if (state.data) {
        setNotice(
          `最新の取得に失敗しました。${message}表示中の値は前回取得時点のものです。30秒ごとに再試行します。`
        );
      } else {
        setNotice(
          `使用量を取得できませんでした。${message}30秒ごとに自動で再試行します。`
        );
        els.updated.textContent = '最終更新 —';
        els.plan.textContent = 'プラン —';
      }
    } finally {
      state.reloading = false;
      if (manual) {
        els.reload.disabled = false;
        els.reload.textContent = '再読み込み';
      }
    }
  }

  els.reload.addEventListener('click', () => {
    load({ manual: true });
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && (!state.data || Date.now() - state.lastLoadedAt > REFRESH_MS)) {
      load();
    }
  });

  window.addEventListener('online', () => {
    load();
  });

  if (els.refreshNote) {
    els.refreshNote.textContent = `${refreshSeconds}秒ごとに自動更新`;
  }

  load();
  setInterval(() => {
    if (!document.hidden) load();
  }, REFRESH_MS);
  setInterval(updateCountdowns, COUNTDOWN_MS);
})();
