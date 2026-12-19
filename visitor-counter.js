/* Own counter: date-only local storage, coarse sources, aggregate statistics. */
(function () {
  'use strict';
  var config = window.NOHRIKHA_COUNTER;
  if (!config || !config.endpoint || location.origin !== 'https://nohrikha.com') return;
  var endpoint;
  try {
    var url = new URL(config.endpoint);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') return;
    endpoint = url.origin;
  } catch (_) { return; }

  var key = 'nohrikha.counter.lastDay';
  var sources = ['direct', 'google', 'yandex', 'bing', 'telegram', 'whatsapp', 'social', 'other'];
  var english = document.documentElement.lang === 'en';
  var showStats = location.pathname === '/contact.html' || location.pathname === '/en/contact.html';
  var snapshotPath = '/contact-figures.json';
  var labels = english ? {
    snapshot: 'Snapshot as of', zone: 'MSK', daily: 'Visitors that day',
    loading: 'Loading statistics…', unavailable: 'Statistics are temporarily unavailable.',
    retrying: 'Retrying…', refresh: 'Refresh statistics', raw: 'Open data directly (JSON)',
    stale: 'Refresh failed. Showing earlier figures.', expand: 'Expand for options.',
    timeout: 'Request timed out.', network: 'No response received.', invalid: 'Unexpected response.',
    today: 'Visitors today', total: 'Total page views', days: 'Last 7 days',
    sources: 'Sources · last 30 days', date: 'Date', visitors: 'Visitors', views: 'Views',
    note: 'Approximate figures since the counter was enabled.',
    capped: 'Today’s collection limit has been reached; figures are incomplete.',
    empty: 'No data yet', direct: 'Direct / unknown', google: 'Google', yandex: 'Yandex',
    bing: 'Bing', telegram: 'Telegram', whatsapp: 'WhatsApp', social: 'Social networks', other: 'Other websites'
  } : {
    snapshot: 'Сводка на', zone: 'МСК', daily: 'Посетителей за день',
    loading: 'Загрузка статистики…', unavailable: 'Статистика временно недоступна.',
    retrying: 'Повторная загрузка…', refresh: 'Обновить статистику', raw: 'Открыть данные напрямую (JSON)',
    stale: 'Не удалось обновить. Показаны прежние данные.', expand: 'Раскройте строку для повтора.',
    timeout: 'Истекло время ожидания.', network: 'Нет ответа от сервера.', invalid: 'Некорректный ответ.',
    today: 'Посетителей сегодня', total: 'Всего просмотров', days: 'Последние 7 дней',
    sources: 'Источники · последние 30 дней', date: 'Дата', visitors: 'Посетители', views: 'Просмотры',
    note: 'Приблизительные данные с момента подключения счётчика.',
    capped: 'Достигнут предел подсчёта за сегодня; данные неполные.',
    empty: 'Пока нет данных', direct: 'Прямые / неизвестно', google: 'Google', yandex: 'Яндекс',
    bing: 'Bing', telegram: 'Telegram', whatsapp: 'WhatsApp', social: 'Социальные сети', other: 'Другие сайты'
  };
  var counted = false;
  var widget;
  var figures;
  var refresh;
  var lastSummary = '';
  var lastTotal = -1;
  var lastDay = '';
  var lastSnapshotTime = 0;
  var statsGeneration = 0;

  function source() {
    // Classify locally; never transmit referrer URLs, query strings or arbitrary labels.
    try {
      var tagged = new URL(location.href).searchParams.get('utm_source');
      if (tagged) {
        tagged = tagged.toLowerCase();
        return sources.indexOf(tagged) !== -1 && tagged !== 'direct' ? tagged : 'other';
      }
      if (!document.referrer) return 'direct';
      var host = new URL(document.referrer).hostname.toLowerCase().replace(/^www\./, '');
      if (host === 'nohrikha.com' || host === 'nohrikha.org') return 'direct';
      if (/^google\.(com|ru|de|co\.uk|fr|lv|kz)$/.test(host)) return 'google';
      if (/^(?:[^.]+\.)?yandex\.(ru|com|kz|by|uz)$/.test(host) || host === 'ya.ru') return 'yandex';
      if (host === 'bing.com') return 'bing';
      if (host === 't.me' || host === 'telegram.org' || host === 'web.telegram.org') return 'telegram';
      if (host === 'wa.me' || host === 'whatsapp.com' || host === 'web.whatsapp.com') return 'whatsapp';
      if (/^(?:[^.]+\.)?(facebook\.com|instagram\.com|vk\.com|ok\.ru|x\.com|twitter\.com)$/.test(host)) return 'social';
    } catch (_) { return 'direct'; }
    return 'other';
  }

  async function request(path, body, timeoutMs) {
    var controller = new AbortController();
    var timeout = setTimeout(function () { controller.abort(); }, timeoutMs || 10000);
    try {
      var response = await fetch(path === snapshotPath ? snapshotPath : endpoint + path, {
        method: body ? 'POST' : 'GET',
        headers: body ? { 'Content-Type': 'text/plain;charset=UTF-8' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        credentials: 'omit', referrerPolicy: 'no-referrer',
        cache: path === '/stats' || path === snapshotPath ? 'no-store' : 'default',
        keepalive: Boolean(body), signal: controller.signal
      });
      if (!response.ok) return { error: 'HTTP ' + response.status, retry: response.status === 408 || response.status >= 500 };
      return { data: await response.json() };
    } catch (error) {
      return { error: controller.signal.aborted ? labels.timeout :
        (error instanceof SyntaxError ? labels.invalid : labels.network), retry: true };
    }
    finally { clearTimeout(timeout); }
  }

  function number(value) { return Number.isSafeInteger(value) && value >= 0; }
  function date(value) { return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value); }
  function count(value) { return value.toLocaleString(english ? 'en-GB' : 'ru-RU'); }
  function element(tag, text, parent) {
    var node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (parent) parent.appendChild(node);
    return node;
  }

  function mountStats() {
    var footer = document.querySelector('.footerin');
    if (!footer) return;
    widget = element('details', undefined, footer);
    widget.className = 'visitor-counter';
    element('summary', undefined, widget).setAttribute('aria-live', 'polite');
    figures = element('div', undefined, widget);
    var actions = element('div', undefined, widget);
    actions.className = 'visitor-counter-actions';
    refresh = element('button', labels.refresh, actions);
    refresh.type = 'button';
    refresh.addEventListener('click', loadStats);
    var raw = element('a', labels.raw, actions);
    raw.href = endpoint + '/stats';
    raw.target = '_blank';
    raw.rel = 'noopener noreferrer nofollow';
  }

  function renderStatus(message, busy) {
    widget.querySelector('summary').textContent = [lastSummary, message].filter(Boolean).join(' · ');
    widget.setAttribute('aria-busy', String(busy));
    refresh.disabled = busy;
  }

  function render(data, snapshotTime) {
    if (!data || !date(data.day) || !data.today || !number(data.today.browsers) ||
      !number(data.totalViews) || !Array.isArray(data.days) || data.days.length !== 7 ||
      !data.days.every(function (row) { return row && date(row.date) && number(row.views) && number(row.browsers); }) ||
      !data.sources || !sources.every(function (name) { return number(data.sources[name]); })) return false;
    // A cached response must not roll back a newer day or a larger total.
    if (data.totalViews < lastTotal || data.day < lastDay) return false;
    if (snapshotTime && data.day === lastDay && data.totalViews === lastTotal &&
        (!lastSnapshotTime || snapshotTime <= lastSnapshotTime)) return false;
    var content = document.createDocumentFragment();
    var panel = element('div', undefined, content);
    panel.className = 'visitor-counter-panel';
    var dates = element('div', undefined, panel);
    element('h2', labels.days, dates);
    var table = element('table', undefined, dates);
    var heading = element('tr', undefined, element('thead', undefined, table));
    [labels.date, labels.visitors, labels.views].forEach(function (label) {
      element('th', label, heading).scope = 'col';
    });
    var tbody = element('tbody', undefined, table);
    data.days.slice().reverse().forEach(function (row) {
      var tr = element('tr', undefined, tbody);
      var shown = new Date(row.date + 'T12:00:00Z').toLocaleDateString(english ? 'en-GB' : 'ru-RU', {
        day: 'numeric', month: 'short', timeZone: 'UTC'
      });
      element('th', shown, tr).scope = 'row';
      element('td', count(row.browsers), tr);
      element('td', count(row.views), tr);
    });
    var referrers = element('div', undefined, panel);
    element('h2', labels.sources, referrers);
    var list = element('ul', undefined, referrers);
    sources.slice().sort(function (a, b) { return data.sources[b] - data.sources[a]; })
      .forEach(function (name) {
        if (data.sources[name]) element('li', labels[name] + ': ' + count(data.sources[name]), list);
      });
    if (!list.children.length) element('li', labels.empty, list);
    element('p', labels.note, content).className = 'visitor-counter-note';
    if (data.capped) element('p', labels.capped, content).className = 'visitor-counter-note';
    // Only replace complete figures. Leave the disclosure open and controls in place.
    figures.replaceChildren(content);
    lastDay = data.day;
    lastTotal = data.totalViews;
    lastSnapshotTime = snapshotTime || 0;
    widget.dataset.source = snapshotTime ? 'snapshot' : 'live';
    var headingText = labels.today;
    if (snapshotTime) {
      var when = new Date(snapshotTime).toLocaleString(english ? 'en-GB' : 'ru-RU', {
        timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit', hour12: false
      });
      headingText = labels.snapshot + ' ' + when + ' ' + labels.zone + ' · ' + labels.daily;
    }
    lastSummary = headingText + ': ≈ ' + count(data.today.browsers) + ' · ' +
      labels.total + ': ' + count(data.totalViews);
    renderStatus('', Boolean(snapshotTime));
    return true;
  }

  async function loadStats() {
    if (!widget) mountStats();
    if (!widget) return;
    var generation = ++statsGeneration;
    renderStatus(labels.loading, true);
    // Read the copy on our own domain concurrently, even on the first visit.
    // A late copy must never overwrite a completed live read.
    var live = false;
    var copy = request(snapshotPath, undefined, 8000).then(function (result) {
      if (generation !== statsGeneration || live || !result.data) return;
      var asOf = result.data.asOf;
      var time = typeof asOf === 'string' && Date.parse(asOf);
      if (!time || !Number.isFinite(time)) return;
      render(result.data.data, time);
    });
    // Only the read is safe to repeat. A restored page supersedes any old read.
    for (var attempt = 0; attempt < 2; attempt++) {
      var result = await request('/stats', undefined, attempt ? 15000 : 10000);
      if (generation !== statsGeneration) return;
      live = render(result.data);
      if (live) return;
      if (attempt || result.retry === false) {
        await copy;
        if (generation !== statsGeneration) return;
        if (lastSnapshotTime) {
          renderStatus('', false);
          return;
        }
        var message = lastSummary ? labels.stale : labels.unavailable;
        renderStatus(message + ' ' + (result.error || labels.invalid) + (widget.open ? '' : ' ' + labels.expand), false);
        return;
      }
      if (!lastSnapshotTime) renderStatus(labels.retrying, true);
      await new Promise(function (resolve) { setTimeout(resolve, 800); });
      if (generation !== statsGeneration) return;
    }
  }

  async function record() {
    if (counted || document.visibilityState !== 'visible') return;
    counted = true;
    // Read-only statistics must not wait for a slow or failed write request.
    if (showStats) void loadStats();
    var visitorSource = source();
    var challenge = (await request('/challenge')).data;
    if (challenge && date(challenge.day) && typeof challenge.token === 'string' && challenge.token.length < 300) {
      async function submit() {
        var first = false;
        try {
          first = localStorage.getItem(key) !== challenge.day;
          if (first) localStorage.setItem(key, challenge.day);
        } catch (_) { first = false; }
        // Claim the day before sending. Do not retry an uncertain commit:
        // a failed request may undercount, but must not create a retry loop.
        await request('/collect', { token: challenge.token, first: first, source: visitorSource });
      }
      if (navigator.locks && navigator.locks.request) {
        try { await navigator.locks.request(key, submit); } catch (_) { /* fail closed */ }
      } else { await submit(); }
    }
  }

  document.addEventListener('visibilitychange', function () { void record(); });
  window.addEventListener('pageshow', function (event) {
    if (event.persisted) { counted = false; void record(); }
  });
  void record();
})();
