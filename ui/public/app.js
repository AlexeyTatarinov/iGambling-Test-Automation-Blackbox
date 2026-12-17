'use strict';
/* iGambling QA — single-page UI. No build step: plain JS, hash routing. */

// ---------- helpers ----------
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const clone = (o) => JSON.parse(JSON.stringify(o));
const lines = (text) => String(text ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
const uniq = (a) => [...new Set(a)];

async function api(method, url, body) {
  const res = await fetch(`/api${url}`, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `${res.status} ${res.statusText}`);
  return data;
}
const GET = (u) => api('GET', u);

function toast(text, bad = false) {
  const el = document.createElement('div');
  el.className = `toast${bad ? ' bad' : ''}`;
  el.textContent = text;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), bad ? 7000 : 3500);
}
const fail = (e) => toast(e.message || String(e), true);

const MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
function fmtTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  const hm = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return hm;
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${hm}`;
}
function ago(iso) {
  if (!iso) return '—';
  const s = Math.round((Date.now() - new Date(iso)) / 1000);
  if (s < 0) return `через ${until(iso)}`;
  if (s < 60) return 'только что';
  if (s < 3600) return `${Math.floor(s / 60)} мин назад`;
  if (s < 86400) return `${Math.floor(s / 3600)} ч назад`;
  return `${Math.floor(s / 86400)} дн назад`;
}
function until(iso) {
  const s = Math.max(0, Math.round((new Date(iso) - Date.now()) / 1000));
  if (s < 60) return `${s} с`;
  if (s < 3600) return `${Math.round(s / 60)} мин`;
  if (s < 86400) return `${Math.floor(s / 3600)} ч ${Math.round((s % 3600) / 60)} мин`;
  return `${Math.floor(s / 86400)} дн`;
}
function dur(ms) {
  if (ms == null) return '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} с`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} мин ${String(s % 60).padStart(2, '0')} с`;
  return `${Math.floor(m / 60)} ч ${m % 60} мин`;
}
const runDuration = (r) => (r.startedAt ? (r.finishedAt ? new Date(r.finishedAt) : new Date()) - new Date(r.startedAt) : null);

const STATUS = {
  passed: 'Пройден', failed: 'Упал', flaky: 'Нестабилен', skipped: 'Пропущен',
  running: 'Идёт', queued: 'В очереди', error: 'Ошибка', stopped: 'Остановлен',
};
const RUN_STATUS = { ...STATUS, passed: 'Успешно', failed: 'Есть падения' };
const VERDICT = { 'site-bug': 'Баг сайта', 'test-bug': 'Баг теста', environment: 'Окружение', ignored: 'Игнор' };
const VERDICT_HINT = {
  'site-bug': 'Ошибка на сайте: идёт в отчёт для платформы',
  'test-bug': 'Тест проверяет неправильно: чинить тест',
  environment: 'Прокси, VPN, гео, антибот — не сайт и не тест',
  ignored: 'Не показывать и не присылать в Telegram',
};
const KIND = { public: 'публичные', auth: 'под аккаунтом', setup: 'вход', unit: 'unit' };
const KIND_TITLE = { public: 'Публичные', auth: 'Под аккаунтом', setup: 'Вход в аккаунт', unit: 'Unit (логика)' };

const badge = (status, map = STATUS) => `<span class="badge st-${esc(status)}">${esc(map[status] ?? status)}</span>`;
const verdictBadge = (v) =>
  v ? `<span class="badge v-${esc(v)}">${esc(VERDICT[v])}</span>` : '<span class="badge v-none">Не разобрано</span>';
function projectLabel(p) {
  if (p === 'unit') return 'unit';
  const [site, kind] = p.split(':');
  return `${site} · ${KIND[kind] ?? kind}`;
}
const projectTag = (p) => `<span class="tag">${esc(projectLabel(p))}</span>`;
function counts(s) {
  if (!s) return '<span class="faint">—</span>';
  return `<span class="counts"><span class="p">✓ ${s.passed}</span>${s.failed ? `<span class="f">✕ ${s.failed}</span>` : ''}${
    s.flaky ? `<span class="k">~ ${s.flaky}</span>` : ''
  }${s.skipped ? `<span class="s">– ${s.skipped}</span>` : ''}</span>`;
}
const dots = (history) =>
  `<span class="dots" title="Последние прогоны, новые справа">${[...history]
    .reverse()
    .map((h) => `<i class="dot ${h.status}" title="${esc(fmtTime(h.at))}: ${esc(STATUS[h.status])}"></i>`)
    .join('')}</span>`;
const fileUrl = (runId, p) => `/files/runs/${encodeURIComponent(runId)}/${p.split('/').map(encodeURIComponent).join('/')}`;
const reEscape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const switchHtml = (checked, attrs = '') =>
  `<label class="switch"><input type="checkbox" ${checked ? 'checked' : ''} ${attrs}><span></span></label>`;
const firstLine = (e) => (e ?? '').split('\n').map((l) => l.trim()).find(Boolean) ?? '';

// ---------- modal ----------
function modal({ title, body, foot = '', wide = false, onMount }) {
  const root = $('#modal-root');
  root.innerHTML = `<div class="modal-back"><div class="modal${wide ? ' wide' : ''}" role="dialog">
    <div class="modal-head"><h2 style="margin:0">${esc(title)}</h2><button class="btn ghost sm" data-close>✕</button></div>
    <div class="modal-body">${body}</div>${foot ? `<div class="modal-foot">${foot}</div>` : ''}</div></div>`;
  const back = $('.modal-back', root);
  const close = () => (root.innerHTML = '');
  back.addEventListener('click', (e) => {
    if (e.target === back || e.target.closest('[data-close]')) close();
  });
  onMount?.($('.modal', root), close);
  return close;
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') $('#modal-root').innerHTML = '';
});
function showImage(src) {
  modal({ title: 'Скриншот', wide: true, body: `<a href="${src}" target="_blank"><img class="full" src="${src}"></a>` });
}
function confirmBox(text, okLabel = 'Удалить') {
  return new Promise((resolve) => {
    let done = false;
    const close = modal({
      title: 'Подтверждение',
      body: `<p>${esc(text)}</p>`,
      foot: `<button class="btn" data-close>Отмена</button><button class="btn primary" id="cb-ok">${esc(okLabel)}</button>`,
      onMount: (m) =>
        $('#cb-ok', m).addEventListener('click', () => {
          done = true;
          close();
          resolve(true);
        }),
    });
    const obs = new MutationObserver(() => {
      if (!$('#modal-root').innerHTML) {
        obs.disconnect();
        if (!done) resolve(false);
      }
    });
    obs.observe($('#modal-root'), { childList: true });
  });
}

// ---------- shared state ----------
const app = { status: null, timers: [], page: {}, dirty: false };
function every(ms, fn) {
  app.timers.push(setInterval(fn, ms));
}
function clearTimers() {
  app.timers.forEach(clearInterval);
  app.timers = [];
}

async function refreshStatus() {
  try {
    app.status = await GET('/status');
  } catch {
    return;
  }
  const s = app.status;
  const el = $('#activity');
  if (s.active) {
    el.innerHTML = `${badge('running')} <a href="#/runs/${esc(s.active.id)}">${esc(s.active.label)}</a> <span>· ${dur(
      runDuration(s.active),
    )}</span>${s.queued.length ? `<span>· ещё ${s.queued.length} в очереди</span>` : ''}`;
  } else {
    const next = s.schedules.filter((x) => x.next).sort((a, b) => a.next.localeCompare(b.next))[0];
    el.innerHTML = !s.schedulerOn
      ? '<span class="badge st-flaky">Расписание выключено на этом сервере (SCHEDULER=off)</span>'
      : next
        ? `<span class="faint">Следующий прогон через ${until(next.next)}</span>`
        : '';
  }
  $('#clock').textContent = `Сервер: ${new Date(s.serverTime).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })}`;
}
async function refreshDefectCount() {
  try {
    const states = await GET('/tests/state');
    const n = states.filter((t) => t.status === 'failed' && t.triage?.verdict !== 'ignored').length;
    $('#nav-defects').textContent = n || '';
  } catch {}
}

// ---------- router ----------
const routes = [
  [/^\/$/, 'overview', () => renderOverview()],
  [/^\/runs$/, 'runs', () => renderRuns()],
  [/^\/runs\/([\w-]+)$/, 'runs', (m) => renderRun(m[1])],
  [/^\/defects$/, 'defects', () => renderDefects()],
  [/^\/tests$/, 'tests', () => renderTests()],
  [/^\/sites$/, 'sites', () => renderSites()],
  [/^\/games$/, 'games', () => renderGames()],
  [/^\/bonuses$/, 'bonuses', () => renderBonuses()],
  [/^\/settings$/, 'settings', () => renderSettings()],
];

async function route() {
  if (app.dirty && !confirm('Есть несохранённые изменения. Уйти со страницы?')) {
    history.replaceState(null, '', app.lastHash);
    return;
  }
  app.dirty = false;
  app.lastHash = location.hash || '#/';
  clearTimers();
  app.page = {};
  const path = (location.hash.slice(1) || '/').split('?')[0];
  for (const [rx, name, render] of routes) {
    const m = rx.exec(path);
    if (!m) continue;
    $$('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.route === name));
    $('#view').innerHTML = '<div class="empty">Загрузка…</div>';
    try {
      await render(m);
    } catch (e) {
      $('#view').innerHTML = `<div class="notice bad">Не удалось загрузить: ${esc(e.message)}</div>`;
    }
    window.scrollTo(0, 0);
    return;
  }
  location.hash = '#/';
}
window.addEventListener('hashchange', route);
window.addEventListener('beforeunload', (e) => {
  if (app.dirty) e.preventDefault();
});
const crumbs = (...parts) =>
  ($('#crumbs').innerHTML = parts.map((p, i) => (i === parts.length - 1 ? `<b>${esc(p[0])}</b>` : `<a href="${p[1]}">${esc(p[0])}</a>`)).join(' / '));
function markDirty() {
  app.dirty = true;
  $('#save-state')?.classList.remove('hidden');
}

// ---------- actions (event delegation) ----------
const actions = {};
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const fn = app.page.actions?.[el.dataset.action] ?? actions[el.dataset.action];
  if (fn) {
    e.preventDefault();
    Promise.resolve(fn(el, e)).catch(fail);
  }
});
for (const type of ['input', 'change']) {
  document.addEventListener(type, (e) => {
    if (e.target.closest('[data-dirty]')) markDirty();
  });
}

actions['new-run'] = () => openRunDialog();
actions['show-image'] = (el) => showImage(el.dataset.src);
actions['rerun-test'] = async (el) => {
  const run = await api('POST', '/runs', {
    projects: [el.dataset.project],
    targets: [`${el.dataset.file}:${el.dataset.line}`],
    label: `Перезапуск: ${el.dataset.title.slice(0, 60)}`,
  });
  toast('Тест поставлен в очередь');
  location.hash = `#/runs/${run.id}`;
};
actions.triage = (el) => openTriage(JSON.parse(el.dataset.test));

async function openRunDialog(preset = {}) {
  const status = app.status ?? (await GET('/status'));
  const sites = status.sites;
  const kinds = preset.kinds ?? ['public', 'auth'];
  modal({
    title: 'Новый прогон',
    body: `<div class="stack">
      <div class="field"><span>Сайты</span><div class="row wrap">${sites
        .map((s) => `<label class="check"><input type="checkbox" name="site" value="${esc(s.id)}" checked> ${esc(s.id)} <span class="faint">${esc(s.geo)}</span></label>`)
        .join('')}</div></div>
      <div class="field"><span>Наборы тестов</span><div class="row wrap">${['public', 'auth', 'unit']
        .map((k) => `<label class="check"><input type="checkbox" name="kind" value="${k}" ${kinds.includes(k) ? 'checked' : ''}> ${KIND_TITLE[k]}</label>`)
        .join('')}</div><span class="hint">«Под аккаунтом» сначала проверяет вход тестового аккаунта.</span></div>
      <label class="field"><span>Только тесты, в названии которых есть (регулярное выражение)</span><input name="grep" placeholder="например: demo|balance" value="${esc(preset.grep ?? '')}"></label>
      <label class="field"><span>Название прогона</span><input name="label" placeholder="Ручной запуск" value="${esc(preset.label ?? '')}"></label>
    </div>`,
    foot: '<button class="btn" data-close>Отмена</button><button class="btn primary" id="run-go">Запустить</button>',
    onMount: (m, close) =>
      $('#run-go', m).addEventListener('click', async () => {
        const body = {
          sites: $$('input[name=site]:checked', m).map((i) => i.value),
          kinds: $$('input[name=kind]:checked', m).map((i) => i.value),
          grep: $('input[name=grep]', m).value,
          label: $('input[name=label]', m).value,
        };
        if (!body.kinds.length) return toast('Выберите хотя бы один набор', true);
        try {
          const run = await api('POST', '/runs', body);
          close();
          refreshStatus();
          location.hash = `#/runs/${run.id}`;
        } catch (e) {
          fail(e);
        }
      }),
  });
}

function openTriage(t, after) {
  const cur = t.triage ?? {};
  modal({
    title: 'Разбор падения',
    body: `<div class="stack">
      <div><div class="fail-title">${esc(t.title)}</div><div class="muted small">${esc(projectLabel(t.project))}</div></div>
      <div class="field"><span>Что это</span><div class="stack" style="gap:8px">${Object.keys(VERDICT)
        .map(
          (v) => `<label class="check"><input type="radio" name="verdict" value="${v}" ${cur.verdict === v ? 'checked' : ''}> ${verdictBadge(v)} <span class="muted small">${VERDICT_HINT[v]}</span></label>`,
        )
        .join('')}<label class="check"><input type="radio" name="verdict" value="" ${!cur.verdict ? 'checked' : ''}> ${verdictBadge(null)}</label></div></div>
      <label class="field"><span>Комментарий</span><textarea name="note" rows="3" style="font-family:inherit;font-size:14px">${esc(cur.note ?? '')}</textarea></label>
      <label class="field"><span>Ссылка на тикет</span><input name="link" value="${esc(cur.link ?? '')}" placeholder="https://..."></label>
    </div>`,
    foot: '<button class="btn" data-close>Отмена</button><button class="btn primary" id="tr-save">Сохранить</button>',
    onMount: (m, close) =>
      $('#tr-save', m).addEventListener('click', async () => {
        try {
          await api('PUT', '/triage', {
            id: t.id,
            verdict: $('input[name=verdict]:checked', m).value || null,
            note: $('textarea[name=note]', m).value,
            link: $('input[name=link]', m).value,
          });
          close();
          toast('Сохранено');
          refreshDefectCount();
          after ? after() : route();
        } catch (e) {
          fail(e);
        }
      }),
  });
}

// ---------- Overview ----------
async function renderOverview() {
  crumbs(['Обзор']);
  const [status, runs, states] = await Promise.all([GET('/status'), GET('/runs?limit=80'), GET('/tests/state')]);
  app.status = status;
  const open = states.filter((t) => t.status === 'failed' && t.triage?.verdict !== 'ignored');
  const by = (v) => open.filter((t) => (t.triage?.verdict ?? null) === v).length;
  const finished = runs.filter((r) => r.summary);
  const last = finished[0];
  const next = status.schedules.filter((x) => x.next).sort((a, b) => a.next.localeCompare(b.next))[0];
  const settings = await GET('/config/settings');
  const nextName = next ? settings.schedules.find((s) => s.id === next.id)?.name : '';

  const lastFor = (project) => finished.find((r) => r.projects.includes(project));
  const cell = (project) => {
    const r = lastFor(project);
    if (!r) return '<span class="faint">не запускали</span>';
    return `<a href="#/runs/${esc(r.id)}" class="row" style="gap:8px">${badge(r.status, RUN_STATUS)} <span class="muted small">${ago(r.finishedAt)}</span></a>`;
  };
  const session = (id) => {
    const s = status.sessions.find((x) => x.site === id);
    if (!s?.savedAt) return '<span class="badge st-failed">нет входа</span>';
    const h = (Date.now() - new Date(s.savedAt)) / 36e5;
    return h > 12 && !s.autoLogin
      ? `<span class="badge st-flaky" title="Сохранена ${esc(fmtTime(s.savedAt))}">старая, ${Math.round(h)} ч</span>`
      : `<span class="badge st-passed" title="Сохранена ${esc(fmtTime(s.savedAt))}">${s.autoLogin ? 'автовход' : 'есть'}</span>`;
  };

  const trend = finished.slice(0, 40).reverse();
  const max = Math.max(1, ...trend.map((r) => r.summary.total));
  const seg = (n, c) => (n ? `<i style="height:${(n / max) * 100}%;background:${c}"></i>` : '');

  $('#view').innerHTML = `
    <div class="page-head"><div><h1>Обзор</h1><p>Состояние сайтов по последним прогонам</p></div></div>
    <div class="grid kpis">
      <div class="card kpi link" data-action="go" data-href="#/defects"><div class="label">Открытые дефекты</div><div class="value" style="color:${open.length ? 'var(--bad)' : 'var(--ok)'}">${open.length}</div><div class="sub">${by(null)} без разбора</div></div>
      <div class="card kpi link" data-action="go" data-href="#/defects?v=site-bug"><div class="label">Баги сайта</div><div class="value">${by('site-bug')}</div><div class="sub">идут в отчёт платформе</div></div>
      <div class="card kpi link" data-action="go" data-href="#/defects?v=test-bug"><div class="label">Баги тестов</div><div class="value">${by('test-bug')}</div><div class="sub">чинить у себя</div></div>
      <div class="card kpi ${last ? 'link' : ''}" ${last ? `data-action="go" data-href="#/runs/${esc(last.id)}"` : ''}><div class="label">Последний прогон</div><div class="value" style="font-size:18px;margin-top:10px">${last ? badge(last.status, RUN_STATUS) : '—'}</div><div class="sub">${last ? `${esc(last.label)} · ${ago(last.finishedAt)}` : 'ещё не было'}</div></div>
      <div class="card kpi"><div class="label">Следующий по расписанию</div><div class="value" style="font-size:18px;margin-top:10px">${next ? `через ${until(next.next)}` : '—'}</div><div class="sub">${next ? esc(nextName) : 'расписание выключено'}</div></div>
    </div>
    <div class="grid two" style="margin-top:16px">
      <div class="card">
        <div class="card-head"><h2>Сайты</h2><a href="#/sites" class="small">Настроить</a></div>
        <table class="tbl"><thead><tr><th>Сайт</th><th>Прокси</th><th>Вход</th><th>Публичные</th><th>Под аккаунтом</th></tr></thead><tbody>
        ${status.sites
          .map(
            (s) => `<tr><td><b>${esc(s.id)}</b><div class="muted small">${esc(s.geo)} · ${esc(s.currency)} · ${esc(s.languages.join(', '))}</div></td>
            <td>${s.proxy ? '<span class="badge st-passed">есть</span>' : '<span class="badge st-flaky" title="Без прокси сайт открывается с IP сервера">нет</span>'}</td>
            <td>${session(s.id)}</td><td>${cell(`${s.id}:public`)}</td><td>${cell(`${s.id}:auth`)}</td></tr>`,
          )
          .join('') || '<tr><td colspan="5" class="empty">Нет включённых сайтов</td></tr>'}
        </tbody></table>
      </div>
      <div class="card">
        <div class="card-head"><h2>Динамика</h2><span class="muted small">последние ${trend.length} прогонов</span></div>
        <div class="card-body">${
          trend.length
            ? `<div class="bars">${trend
                .map(
                  (r) => `<div class="bar" data-action="go" data-href="#/runs/${esc(r.id)}" title="${esc(r.label)} · ${esc(fmtTime(r.startedAt))}\n✓ ${r.summary.passed}  ✕ ${r.summary.failed}  ~ ${r.summary.flaky}  – ${r.summary.skipped}" style="height:100%">${seg(r.summary.passed, 'var(--ok)')}${seg(r.summary.flaky, 'var(--warn)')}${seg(r.summary.failed, 'var(--bad)')}${seg(r.summary.skipped, '#d0d5dd')}</div>`,
                )
                .join('')}</div>
               <div class="legend"><span style="--c:var(--ok)">пройдено</span><span style="--c:var(--bad)">упало</span><span style="--c:var(--warn)">нестабильно</span><span style="--c:#d0d5dd">пропущено</span></div>`
            : '<div class="empty"><b>Прогонов ещё не было</b>Нажмите «Запустить» вверху справа</div>'
        }</div>
      </div>
    </div>
    <div class="card" style="margin-top:16px">
      <div class="card-head"><h2>Самые свежие падения</h2><a href="#/defects" class="small">Все дефекты</a></div>
      ${
        open.length
          ? `<table class="tbl"><tbody>${open
              .sort((a, b) => (b.failingSince ?? '').localeCompare(a.failingSince ?? ''))
              .slice(0, 8)
              .map(
                (t) => `<tr class="click" data-action="go" data-href="#/defects?id=${encodeURIComponent(t.id)}"><td style="width:130px">${verdictBadge(t.triage?.verdict)}</td>
                <td><div>${esc(t.title)}</div><div class="muted small">${esc(firstLine(t.error)).slice(0, 140)}</div></td>
                <td class="nowrap">${projectTag(t.project)}</td><td class="nowrap muted small">с ${esc(fmtTime(t.failingSince))}</td></tr>`,
              )
              .join('')}</tbody></table>`
          : '<div class="empty"><b>Открытых падений нет</b></div>'
      }
    </div>`;
  app.page.actions = { go: (el) => (location.hash = el.dataset.href) };
  every(10000, () => !app.dirty && location.hash.replace('#', '') in { '': 1, '/': 1 } && renderOverview().catch(() => {}));
}

// ---------- Runs ----------
async function renderRuns() {
  crumbs(['Прогоны']);
  const runs = await GET('/runs?limit=300');
  const filter = app.runsFilter ?? 'all';
  const filters = {
    all: ['Все', () => true],
    failed: ['С падениями', (r) => r.status === 'failed' || r.status === 'error'],
    manual: ['Ручные', (r) => r.trigger === 'manual'],
    schedule: ['По расписанию', (r) => r.trigger === 'schedule'],
  };
  const list = runs.filter(filters[filter][1]);
  $('#view').innerHTML = `
    <div class="page-head"><div><h1>Прогоны</h1><p>История запусков: результаты, скриншоты, лог и HTML-отчёт Playwright</p></div>
      <button class="btn primary" data-action="new-run">Новый прогон</button></div>
    <div class="row" style="margin-bottom:12px"><div class="seg">${Object.entries(filters)
      .map(([k, [label, fn]]) => `<button class="${k === filter ? 'active' : ''}" data-action="filter" data-f="${k}">${label}<span class="n">${runs.filter(fn).length}</span></button>`)
      .join('')}</div></div>
    <div class="card">${
      list.length
        ? `<table class="tbl"><thead><tr><th>Статус</th><th>Прогон</th><th>Наборы</th><th>Результат</th><th class="num">Длительность</th><th>Запущен</th></tr></thead><tbody>${list
            .map(
              (r) => `<tr class="click" data-action="open" data-id="${esc(r.id)}">
              <td>${badge(r.status, RUN_STATUS)}</td>
              <td><div>${esc(r.label)}</div><div class="faint small">${r.trigger === 'schedule' ? 'по расписанию' : 'вручную'}${r.grep ? ` · фильтр «${esc(r.grep)}»` : ''}${r.targets?.length ? ` · ${r.targets.length} тест` : ''}</div></td>
              <td>${r.projects.slice(0, 3).map(projectTag).join('')}${r.projects.length > 3 ? `<span class="faint small">+${r.projects.length - 3}</span>` : ''}</td>
              <td>${counts(r.summary)}</td>
              <td class="num muted">${dur(runDuration(r))}</td>
              <td class="nowrap muted">${fmtTime(r.startedAt ?? r.createdAt)}</td></tr>`,
            )
            .join('')}</tbody></table>`
        : '<div class="empty"><b>Прогонов нет</b>Запустите первый кнопкой «Новый прогон»</div>'
    }</div>`;
  app.page.actions = {
    filter: (el) => {
      app.runsFilter = el.dataset.f;
      renderRuns();
    },
    open: (el) => (location.hash = `#/runs/${el.dataset.id}`),
  };
  if (runs.some((r) => r.status === 'running' || r.status === 'queued')) every(5000, () => renderRuns().catch(() => {}));
}

async function renderRun(id) {
  const { meta, tests } = await GET(`/runs/${id}`);
  crumbs(['Прогоны', '#/runs'], [meta.label]);
  const live = meta.status === 'running' || meta.status === 'queued';
  const failed = tests.filter((t) => t.status === 'failed');
  const flaky = tests.filter((t) => t.status === 'flaky');
  app.page.tab ??= live ? 'log' : failed.length ? 'failed' : 'all';
  const tab = app.page.tab;

  $('#view').innerHTML = `
    <div class="page-head"><div>
      <div class="row">${badge(meta.status, RUN_STATUS)}<h1>${esc(meta.label)}</h1></div>
      <p>${meta.trigger === 'schedule' ? 'По расписанию' : 'Вручную'} · ${fmtTime(meta.startedAt ?? meta.createdAt)} · ${dur(runDuration(meta))}${
        meta.grep ? ` · фильтр «${esc(meta.grep)}»` : ''
      }</p></div>
      <div class="row">
        ${live ? '<button class="btn danger" data-action="stop">Остановить</button>' : ''}
        ${meta.hasHtml ? `<a class="btn" target="_blank" href="/files/runs/${esc(meta.id)}/html/index.html">HTML-отчёт Playwright ↗</a>` : ''}
        ${!live ? '<button class="btn" data-action="repeat">Повторить</button><button class="btn ghost danger" data-action="delete">Удалить</button>' : ''}
      </div></div>
    <div class="grid kpis" style="margin-bottom:16px">
      <div class="card kpi"><div class="label">Пройдено</div><div class="value" style="color:var(--ok)">${meta.summary?.passed ?? '—'}</div></div>
      <div class="card kpi"><div class="label">Упало</div><div class="value" style="color:${meta.summary?.failed ? 'var(--bad)' : 'inherit'}">${meta.summary?.failed ?? '—'}</div></div>
      <div class="card kpi"><div class="label">Нестабильно</div><div class="value" style="color:${meta.summary?.flaky ? 'var(--warn)' : 'inherit'}">${meta.summary?.flaky ?? '—'}</div><div class="sub">прошли со второй попытки</div></div>
      <div class="card kpi"><div class="label">Пропущено</div><div class="value">${meta.summary?.skipped ?? '—'}</div></div>
      <div class="card kpi"><div class="label">Наборы</div><div style="margin-top:10px">${meta.projects.map(projectTag).join('')}</div></div>
    </div>
    ${(meta.errors ?? []).length ? `<div class="err" style="margin-bottom:16px"><pre>${esc(meta.errors.join('\n\n'))}</pre></div>` : ''}
    <div class="tabs">
      <button class="tab ${tab === 'failed' ? 'active' : ''}" data-action="tab" data-tab="failed">Падения<span class="n">${failed.length + flaky.length}</span></button>
      <button class="tab ${tab === 'all' ? 'active' : ''}" data-action="tab" data-tab="all">Все тесты<span class="n">${tests.length}</span></button>
      <button class="tab ${tab === 'log' ? 'active' : ''}" data-action="tab" data-tab="log">Лог</button>
    </div>
    <div id="run-tab"></div>`;

  const states = tab === 'failed' ? await GET('/tests/state').catch(() => []) : [];
  const triageOf = (id) => states.find((s) => s.id === id)?.triage;
  const box = $('#run-tab');
  if (tab === 'failed') {
    const list = [...failed, ...flaky];
    box.innerHTML = list.length
      ? `<div class="card">${list.map((t) => failCard(t, meta.id, triageOf(t.id))).join('')}</div>`
      : `<div class="card empty"><b>${live ? 'Прогон ещё идёт' : 'Падений нет'}</b></div>`;
  } else if (tab === 'all') {
    box.innerHTML = `<div class="row" style="margin-bottom:10px"><input id="t-filter" placeholder="Поиск по названию" style="width:320px"></div>
      <div class="card"><table class="tbl" id="t-table"><thead><tr><th>Статус</th><th>Тест</th><th>Набор</th><th class="num">Время</th><th class="num">Попыток</th></tr></thead><tbody>${tests
        .map(
          (t) => `<tr data-title="${esc(t.title.toLowerCase())}"><td>${badge(t.status)}</td><td>${esc(t.title)}${
            t.skipReason ? `<div class="faint small">${esc(t.skipReason)}</div>` : ''
          }<div class="faint small mono">${esc(t.file)}:${t.line}</div></td><td>${projectTag(t.project)}</td><td class="num muted">${dur(t.duration)}</td><td class="num muted">${t.retries + 1}</td></tr>`,
        )
        .join('')}</tbody></table></div>`;
    $('#t-filter').addEventListener('input', (e) => {
      const q = e.target.value.toLowerCase();
      $$('#t-table tbody tr').forEach((tr) => tr.classList.toggle('hidden', !tr.dataset.title.includes(q)));
    });
  } else {
    box.innerHTML = '<div class="log" id="log"></div>';
    app.page.logFrom = 0;
    const pull = async () => {
      const { text, next } = await GET(`/runs/${id}/log?from=${app.page.logFrom}`);
      app.page.logFrom = next;
      const el = $('#log');
      if (!el || !text) return;
      const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 30;
      el.textContent += text;
      if (atBottom) el.scrollTop = el.scrollHeight;
    };
    await pull();
    $('#log').scrollTop = 1e9;
    if (live) every(1500, () => pull().catch(() => {}));
  }

  if (live) {
    every(4000, async () => {
      const fresh = await GET(`/runs/${id}`).catch(() => null);
      if (fresh && fresh.meta.status !== meta.status) {
        app.page.tab = undefined;
        renderRun(id);
        refreshStatus();
        refreshDefectCount();
      }
    });
  }

  app.page.actions = {
    tab: (el) => {
      clearTimers();
      app.page.tab = el.dataset.tab;
      renderRun(id);
    },
    stop: async () => {
      await api('POST', `/runs/${id}/stop`);
      toast('Остановлено');
      setTimeout(() => renderRun(id), 800);
    },
    delete: async () => {
      if (!(await confirmBox('Удалить прогон вместе со скриншотами и отчётом?'))) return;
      await api('DELETE', `/runs/${id}`);
      location.hash = '#/runs';
    },
    repeat: async () => {
      const run = await api('POST', '/runs', { projects: meta.projects, targets: meta.targets, grep: meta.grep, label: meta.label });
      location.hash = `#/runs/${run.id}`;
    },
  };
}

function attachmentsHtml(t, runId) {
  const imgs = t.attachments.filter((a) => a.contentType.startsWith('image/'));
  const other = t.attachments.filter((a) => !a.contentType.startsWith('image/'));
  const label = (a) =>
    a.name === 'trace' ? 'Трейс (zip)' : a.name === 'video' ? 'Видео' : a.name === 'error-context' ? 'Контекст ошибки' : a.name;
  return `${imgs.length ? `<div class="shots">${imgs.map((a) => `<img loading="lazy" src="${fileUrl(runId, a.path)}" data-action="show-image" data-src="${fileUrl(runId, a.path)}" title="${esc(a.name)}">`).join('')}</div>` : ''}
    ${other.length ? `<div class="att-links">${other.map((a) => `<a target="_blank" href="${fileUrl(runId, a.path)}">${esc(label(a))}</a>`).join('')}</div>` : ''}`;
}

function failCard(t, runId, triage) {
  const payload = esc(JSON.stringify({ id: t.id, title: t.title, project: t.project, triage }));
  return `<div class="fail-card">
    <div class="row" style="justify-content:space-between;align-items:flex-start">
      <div><div class="row" style="gap:8px;margin-bottom:4px">${badge(t.status)} ${verdictBadge(triage?.verdict)} ${projectTag(t.project)}</div>
        <div class="fail-title">${esc(t.title)}</div><div class="faint small mono">${esc(t.file)}:${t.line}</div>
        ${triage?.note ? `<div class="small" style="margin-top:4px">💬 ${esc(triage.note)}</div>` : ''}</div>
      <div class="row"><button class="btn sm" data-action="triage" data-test="${payload}">Разобрать</button>
      <button class="btn sm" data-action="rerun-test" data-project="${esc(t.project)}" data-file="${esc(t.file)}" data-line="${t.line}" data-title="${esc(t.title)}">Перезапустить</button></div>
    </div>
    ${t.error ? `<div class="err" style="margin-top:10px"><pre>${esc(t.error)}</pre></div>` : ''}
    ${attachmentsHtml(t, runId)}
  </div>`;
}

// ---------- Defects ----------
async function renderDefects() {
  crumbs(['Дефекты']);
  const params = new URLSearchParams(location.hash.split('?')[1] ?? '');
  const states = await GET('/tests/state');
  const failing = states.filter((t) => t.status === 'failed');
  const unstable = states.filter(
    (t) => t.status === 'flaky' || (t.status !== 'failed' && t.history.slice(0, 10).some((h) => h.status === 'failed')),
  );
  const groups = {
    open: ['Без разбора', failing.filter((t) => !t.triage)],
    'site-bug': ['Баги сайта', failing.filter((t) => t.triage?.verdict === 'site-bug')],
    'test-bug': ['Баги тестов', failing.filter((t) => t.triage?.verdict === 'test-bug')],
    environment: ['Окружение', failing.filter((t) => t.triage?.verdict === 'environment')],
    ignored: ['Игнор', failing.filter((t) => t.triage?.verdict === 'ignored')],
    unstable: ['Нестабильные', unstable],
    all: ['Все падающие', failing],
  };
  const focus = params.get('id');
  let g = app.page.group ?? params.get('v') ?? (focus ? 'all' : groups.open[1].length ? 'open' : 'all');
  if (!groups[g]) g = 'all';
  app.page.group = g;
  const list = groups[g][1].sort((a, b) => (b.failingSince ?? b.lastRunAt).localeCompare(a.failingSince ?? a.lastRunAt));

  $('#view').innerHTML = `
    <div class="page-head"><div><h1>Дефекты</h1><p>Тесты, которые падают в последнем прогоне. Разберите каждое падение: баг сайта, баг теста или окружение.</p></div>
      <div class="row"><button class="btn" data-action="copy-report" ${groups['site-bug'][1].length ? '' : 'disabled'}>Скопировать баги сайта для отчёта</button></div></div>
    <div class="row" style="margin-bottom:12px"><div class="seg">${Object.entries(groups)
      .map(([k, [label, l]]) => `<button class="${k === g ? 'active' : ''}" data-action="group" data-g="${k}">${label}<span class="n">${l.length}</span></button>`)
      .join('')}</div></div>
    <div class="card">${
      list.length
        ? list
            .map(
              (t) => `<div class="defect ${t.id === focus ? 'open' : ''}" data-id="${esc(t.id)}">
          <div class="defect-row" data-action="toggle">
            <div>${g === 'unstable' ? badge(t.status) : verdictBadge(t.triage?.verdict)}</div>
            <div style="min-width:0"><div class="defect-title">${esc(t.title)}</div><div class="defect-err">${esc(firstLine(t.error) || t.triage?.note || '')}</div></div>
            <div>${projectTag(t.project)}</div>
            <div class="row" style="justify-content:flex-end;gap:12px"><span class="muted small nowrap">${t.failingSince ? `с ${esc(fmtTime(t.failingSince))}` : ''}</span>${dots(t.history.slice(0, 12))}</div>
            <div class="chev">›</div>
          </div>
          <div class="defect-body">
            ${t.triage ? `<div class="notice" style="margin-bottom:10px">${verdictBadge(t.triage.verdict)} ${esc(t.triage.note || 'без комментария')}${t.triage.link ? ` · <a href="${esc(t.triage.link)}" target="_blank">тикет</a>` : ''} <span class="faint small">· ${esc(fmtTime(t.triage.updatedAt))}</span></div>` : ''}
            ${t.error ? `<div class="err"><pre>${esc(t.error)}</pre></div>` : ''}
            ${attachmentsHtml(t, t.lastRunId)}
            <div class="row" style="margin-top:12px">
              <button class="btn sm primary" data-action="triage" data-test="${esc(JSON.stringify({ id: t.id, title: t.title, project: t.project, triage: t.triage }))}">Разобрать</button>
              <button class="btn sm" data-action="rerun-test" data-project="${esc(t.project)}" data-file="${esc(t.file)}" data-line="${t.line}" data-title="${esc(t.title)}">Перезапустить</button>
              <a class="btn sm ghost" href="#/runs/${esc(t.lastRunId)}">Открыть прогон</a>
              <span class="faint small mono">${esc(t.file)}:${t.line}</span>
            </div>
          </div></div>`,
            )
            .join('')
        : `<div class="empty"><b>${g === 'open' ? 'Всё разобрано' : 'Пусто'}</b>${g === 'open' ? 'Новые падения появятся здесь после прогона' : ''}</div>`
    }</div>`;
  if (focus) $(`.defect[data-id="${CSS.escape(focus)}"]`)?.scrollIntoView({ block: 'center' });

  app.page.actions = {
    group: (el) => {
      app.page.group = el.dataset.g;
      renderDefects();
    },
    toggle: (el) => el.closest('.defect').classList.toggle('open'),
    'copy-report': async () => {
      const bugs = groups['site-bug'][1];
      const text = [
        `Баги сайта — ${new Date().toLocaleDateString('ru-RU')}`,
        '',
        ...bugs.map(
          (t, i) =>
            `${i + 1}. ${t.title}\n   Набор: ${projectLabel(t.project)}; падает с ${fmtTime(t.failingSince)}\n   ${t.triage.note ? `Комментарий: ${t.triage.note}\n   ` : ''}Ошибка: ${firstLine(t.error)}${t.triage.link ? `\n   Тикет: ${t.triage.link}` : ''}`,
        ),
      ].join('\n');
      await navigator.clipboard.writeText(text);
      toast(`Скопировано: ${bugs.length}`);
    },
  };
}

// ---------- Tests ----------
async function renderTests() {
  crumbs(['Тесты']);
  app.page.tab ??= 'catalog';
  $('#view').innerHTML = `
    <div class="page-head"><div><h1>Тесты</h1><p>Включайте и выключайте тесты, запускайте по одному, добавляйте свои проверки страниц без кода</p></div>
      <div class="row" id="tests-head"></div></div>
    <div class="tabs">
      <button class="tab ${app.page.tab === 'catalog' ? 'active' : ''}" data-action="tab" data-tab="catalog">Все тесты</button>
      <button class="tab ${app.page.tab === 'checks' ? 'active' : ''}" data-action="tab" data-tab="checks">Свои проверки</button>
    </div><div id="tests-body"><div class="empty">Загрузка списка тестов…</div></div>`;
  app.page.actions = {
    tab: (el) => {
      app.page.tab = el.dataset.tab;
      renderTests();
    },
  };
  if (app.page.tab === 'catalog') await renderCatalog();
  else await renderChecks();
}

async function renderCatalog(refresh = false) {
  const [cat, settings, states] = await Promise.all([GET(`/catalog${refresh ? '?refresh=1' : ''}`), GET('/config/settings'), GET('/tests/state')]);
  const disabled = new Set(settings.disabledTests);
  app.page.kind ??= 'all';
  app.page.q ??= '';
  const kinds = { all: 'Все', public: 'Публичные', auth: 'Под аккаунтом', unit: 'Unit', setup: 'Вход' };
  const lastStatus = (t) => {
    const s = states.filter((x) => x.key === t.key);
    if (!s.length) return null;
    for (const st of ['failed', 'flaky', 'passed', 'skipped']) if (s.some((x) => x.status === st)) return st;
  };
  const show = cat.tests.filter(
    (t) => (app.page.kind === 'all' || t.kind === app.page.kind) && t.title.toLowerCase().includes(app.page.q.toLowerCase()),
  );
  const ORDER = ['public', 'auth', 'setup', 'unit'];
  const files = uniq(show.map((t) => t.file)).sort((a, b) => ORDER.indexOf(a.split('/')[1]) - ORDER.indexOf(b.split('/')[1]) || a.localeCompare(b));
  $('#tests-head').innerHTML = `<button class="btn" data-action="refresh">Обновить список</button>`;
  $('#tests-body').innerHTML = `
    ${cat.error ? `<div class="notice bad" style="margin-bottom:12px"><pre>${esc(cat.error)}</pre></div>` : ''}
    <div class="row wrap" style="margin-bottom:12px;justify-content:space-between">
      <div class="seg">${Object.entries(kinds)
        .map(([k, l]) => `<button class="${k === app.page.kind ? 'active' : ''}" data-action="kind" data-k="${k}">${l}<span class="n">${cat.tests.filter((t) => k === 'all' || t.kind === k).length}</span></button>`)
        .join('')}</div>
      <input id="q" placeholder="Поиск по названию" value="${esc(app.page.q)}" style="width:300px">
    </div>
    <div class="notice" style="margin-bottom:12px">Выключенный тест остаётся в прогонах как «Пропущен» с пометкой «Выключен в интерфейсе». Новые тесты с логикой пишутся в коде (<span class="mono">tests/</span>); проверку страницы без кода добавьте во вкладке «Свои проверки».</div>
    <div class="card">${
      files.length
        ? files
            .map((f) => {
              const list = show.filter((t) => t.file === f);
              return `<div class="file-group"><div class="file-head"><span>${esc(f)}</span><span>${list.length}</span></div>${list
                .map((t) => {
                  const on = !disabled.has(t.key);
                  const st = lastStatus(t);
                  return `<div class="test-row ${on ? '' : 'off'}">
                  <div>${t.kind === 'setup' ? '' : switchHtml(on, `data-key="${esc(t.key)}" class="toggle-test"`)}</div>
                  <div class="t-title">${esc(t.title)}</div>
                  <div>${uniq(t.projects.map((p) => p.split(':')[0])).map((s) => `<span class="tag">${esc(s)}</span>`).join('')}</div>
                  <div>${st ? badge(st) : '<span class="faint small">не запускался</span>'}</div>
                  <div class="right"><button class="btn sm" data-action="run-one" data-file="${esc(t.file)}" data-line="${t.line}" data-projects="${esc(t.projects.join(','))}" data-title="${esc(t.title)}" ${on ? '' : 'disabled'}>Запустить</button></div>
                </div>`;
                })
                .join('')}</div>`;
            })
            .join('')
        : '<div class="empty"><b>Ничего не найдено</b></div>'
    }</div>`;

  $('#q').addEventListener('input', (e) => {
    app.page.q = e.target.value;
    clearTimeout(app.page.qt);
    app.page.qt = setTimeout(() => renderCatalog().then(() => $('#q').focus()), 250);
  });
  $$('.toggle-test').forEach((cb) =>
    cb.addEventListener('change', async () => {
      const s = await GET('/config/settings');
      const set = new Set(s.disabledTests);
      cb.checked ? set.delete(cb.dataset.key) : set.add(cb.dataset.key);
      s.disabledTests = [...set];
      try {
        await api('PUT', '/config/settings', s);
        cb.closest('.test-row').classList.toggle('off', !cb.checked);
        cb.closest('.test-row').querySelector('[data-action=run-one]').disabled = !cb.checked;
        toast(cb.checked ? 'Тест включён' : 'Тест выключен');
      } catch (e) {
        cb.checked = !cb.checked;
        fail(e);
      }
    }),
  );
  Object.assign(app.page.actions, {
    kind: (el) => {
      app.page.kind = el.dataset.k;
      renderCatalog();
    },
    refresh: () => renderCatalog(true).then(() => toast('Список обновлён')),
    'run-one': async (el) => {
      const projects = el.dataset.projects.split(',').filter((p) => !p.endsWith(':setup'));
      const run = await api('POST', '/runs', { projects, targets: [`${el.dataset.file}:${el.dataset.line}`], label: `Тест: ${el.dataset.title.slice(0, 60)}` });
      location.hash = `#/runs/${run.id}`;
    },
  });
}

const LANGS = ['es', 'pt', 'en'];

async function renderChecks() {
  const [checks, sitesFile] = await Promise.all([GET('/config/checks'), GET('/config/sites')]);
  const siteIds = sitesFile.sites.map((s) => s.id);
  $('#tests-head').innerHTML = '<button class="btn primary" data-action="add-check">Новая проверка</button>';
  $('#tests-body').innerHTML = `
    <div class="notice" style="margin-bottom:12px">Проверка открывает страницу на каждом выбранном языке и сайте и проверяет: код ответа, время загрузки, нужный и запрещённый текст, видимые элементы, отсутствие ошибок JS и упавших запросов. Попадает в обычные прогоны (наборы «Публичные» или «Под аккаунтом»).</div>
    <div class="card">${
      checks.length
        ? checks
            .map(
              (c, i) => `<div class="list-item">
          ${switchHtml(c.enabled, `data-i="${i}" class="toggle-check"`)}
          <div class="grow"><div><b>${esc(c.name)}</b> <span class="mono muted">/{lang}${esc(c.path)}</span></div>
            <div class="small" style="margin-top:4px"><span class="tag">${c.auth ? 'под аккаунтом' : 'публичная'}</span><span class="tag">${c.langs.length ? esc(c.langs.join(', ')) : 'все языки'}</span><span class="tag">${c.sites.length ? esc(c.sites.join(', ')) : 'все сайты'}</span>${
              c.mustContain.length ? `<span class="tag">есть: ${esc(c.mustContain.join(', '))}</span>` : ''
            }${c.mustNotContain.length ? `<span class="tag">нет: ${esc(c.mustNotContain.join(', '))}</span>` : ''}${c.visibleSelectors.length ? `<span class="tag">элементов: ${c.visibleSelectors.length}</span>` : ''}${
              c.noErrors ? '<span class="tag">без ошибок</span>' : ''
            }${c.maxLoadSeconds ? `<span class="tag">≤ ${c.maxLoadSeconds} с</span>` : ''}</div>
            ${c.note ? `<div class="muted small" style="margin-top:4px">${esc(c.note)}</div>` : ''}</div>
          <button class="btn sm" data-action="run-check" data-i="${i}" ${c.enabled ? '' : 'disabled'}>Запустить</button>
          <button class="btn sm" data-action="edit-check" data-i="${i}">Изменить</button>
          <button class="btn sm ghost danger" data-action="del-check" data-i="${i}">Удалить</button>
        </div>`,
            )
            .join('')
        : '<div class="empty"><b>Своих проверок нет</b>Нажмите «Новая проверка»</div>'
    }</div>`;

  const save = async (next, msg) => {
    await api('PUT', '/config/checks', next);
    toast(msg);
    renderChecks();
  };
  $$('.toggle-check').forEach((cb) =>
    cb.addEventListener('change', () => {
      const next = clone(checks);
      next[cb.dataset.i].enabled = cb.checked;
      save(next, cb.checked ? 'Проверка включена' : 'Проверка выключена').catch(fail);
    }),
  );

  const editor = (idx) => {
    const c =
      idx == null
        ? { id: '', name: '', enabled: true, auth: false, sites: [], langs: [], path: '', expectStatus: 200, mustContain: [], mustNotContain: ['undefined', 'NaN', '{{'], visibleSelectors: [], noErrors: true, maxLoadSeconds: 20, note: '' }
        : checks[idx];
    modal({
      title: idx == null ? 'Новая проверка' : 'Изменить проверку',
      wide: true,
      body: `<div class="form-grid">
        <label class="field wide"><span>Название</span><input name="name" value="${esc(c.name)}" placeholder="Страница бонусов открывается"></label>
        <label class="field"><span>Путь после языка</span><input name="path" value="${esc(c.path)}" placeholder="/promo (пусто = главная)"></label>
        <label class="field"><span>Код ответа</span><input name="expectStatus" type="number" value="${esc(c.expectStatus ?? 200)}"></label>
        <label class="field"><span>Загрузка не дольше, с</span><input name="maxLoadSeconds" type="number" value="${esc(c.maxLoadSeconds ?? '')}" placeholder="без лимита"></label>
        <div class="field"><span>Режим</span><div class="row" style="height:36px"><label class="check"><input type="radio" name="auth" value="0" ${!c.auth ? 'checked' : ''}> Публичная</label><label class="check"><input type="radio" name="auth" value="1" ${c.auth ? 'checked' : ''}> Под аккаунтом</label></div></div>
        <div class="field"><span>Языки (ничего = все)</span><div class="row" style="height:36px">${LANGS.map((l) => `<label class="check"><input type="checkbox" name="lang" value="${l}" ${c.langs.includes(l) ? 'checked' : ''}> ${l}</label>`).join('')}</div></div>
        <div class="field"><span>Сайты (ничего = все)</span><div class="row wrap" style="min-height:36px">${siteIds.map((s) => `<label class="check"><input type="checkbox" name="site" value="${esc(s)}" ${c.sites.includes(s) ? 'checked' : ''}> ${esc(s)}</label>`).join('')}</div></div>
        <div class="field"><span>Ошибки</span><label class="check" style="height:36px"><input type="checkbox" name="noErrors" ${c.noErrors ? 'checked' : ''}> Без ошибок JS и упавших запросов</label></div>
        <label class="field"><span>Текст должен быть (по строке)</span><textarea name="mustContain" rows="4">${esc(c.mustContain.join('\n'))}</textarea></label>
        <label class="field"><span>Текста быть не должно (по строке)</span><textarea name="mustNotContain" rows="4">${esc(c.mustNotContain.join('\n'))}</textarea></label>
        <label class="field"><span>Видимые элементы, CSS (по строке)</span><textarea name="visibleSelectors" rows="4" placeholder="header a[href$=&quot;/my-account&quot;]">${esc(c.visibleSelectors.join('\n'))}</textarea></label>
        <label class="field wide"><span>Заметка</span><input name="note" value="${esc(c.note ?? '')}"></label>
      </div>`,
      foot: '<button class="btn" data-close>Отмена</button><button class="btn primary" id="ck-save">Сохранить</button>',
      onMount: (m, close) =>
        $('#ck-save', m).addEventListener('click', async () => {
          const v = (n) => $(`[name=${n}]`, m).value.trim();
          const name = v('name');
          if (!name) return toast('Укажите название', true);
          let p = v('path');
          if (p && !p.startsWith('/')) p = `/${p}`;
          const next = clone(checks);
          const item = {
            ...c,
            id: c.id || `${name.toLowerCase().replace(/[^a-z0-9а-я]+/gi, '-').replace(/^-|-$/g, '').slice(0, 40)}-${Date.now().toString(36)}`,
            name,
            path: p === '/' ? '' : p,
            expectStatus: Number(v('expectStatus')) || 200,
            maxLoadSeconds: Number(v('maxLoadSeconds')) || undefined,
            auth: $('[name=auth]:checked', m).value === '1',
            langs: $$('[name=lang]:checked', m).map((i) => i.value),
            sites: $$('[name=site]:checked', m).map((i) => i.value),
            noErrors: $('[name=noErrors]', m).checked,
            mustContain: lines(v('mustContain')),
            mustNotContain: lines(v('mustNotContain')),
            visibleSelectors: lines(v('visibleSelectors')),
            note: v('note'),
          };
          if (idx == null) next.push(item);
          else next[idx] = item;
          try {
            await save(next, 'Проверка сохранена');
            close();
          } catch (e) {
            fail(e);
          }
        }),
    });
  };

  Object.assign(app.page.actions, {
    'add-check': () => editor(null),
    'edit-check': (el) => editor(Number(el.dataset.i)),
    'del-check': async (el) => {
      const c = checks[el.dataset.i];
      if (!(await confirmBox(`Удалить проверку «${c.name}»?`))) return;
      await save(checks.filter((_, i) => i !== Number(el.dataset.i)), 'Проверка удалена');
    },
    'run-check': async (el) => {
      const c = checks[el.dataset.i];
      const sites = c.sites.length ? c.sites : sitesFile.sites.filter((s) => s.enabled !== false).map((s) => s.id);
      const run = await api('POST', '/runs', {
        projects: sites.map((s) => `${s}:${c.auth ? 'auth' : 'public'}`),
        targets: [`tests/${c.auth ? 'auth' : 'public'}/custom.spec.ts`],
        grep: `check: ${reEscape(c.name)} \\[`,
        label: `Проверка: ${c.name}`,
      });
      location.hash = `#/runs/${run.id}`;
    },
  });
}

// ---------- Sites ----------
const GEOS = { BR: ['BRL', 'pt-BR', 'America/Sao_Paulo'], AR: ['ARS', 'es-AR', 'America/Argentina/Buenos_Aires'], CO: ['COP', 'es-CO', 'America/Bogota'], MX: ['MXN', 'es-MX', 'America/Mexico_City'], CL: ['CLP', 'es-CL', 'America/Santiago'] };

async function renderSites() {
  crumbs(['Конфигурация'], ['Сайты']);
  const [file, games, env] = await Promise.all([GET('/config/sites'), GET('/config/games'), GET('/env')]);
  const proxySet = (k) => env.find((e) => e.key === k)?.set;
  const save = async (next, msg) => {
    await api('PUT', '/config/sites', next);
    toast(msg);
    refreshStatus();
    renderSites();
  };

  $('#view').innerHTML = `
    <div class="page-head"><div><h1>Сайты</h1><p>Сайты и зеркала, которые проверяет бот. Для каждого создаются наборы «публичные», «вход» и «под аккаунтом».</p></div>
      <button class="btn primary" data-action="add">Добавить сайт</button></div>
    <div class="card" style="margin-bottom:16px">${file.sites
      .map(
        (s, i) => `<div class="list-item">
        ${switchHtml(s.enabled !== false, `data-i="${i}" class="toggle-site"`)}
        <div class="grow"><div><b>${esc(s.id)}</b> <a href="${esc(s.baseUrl)}" target="_blank" class="small">${esc(s.baseUrl)}</a></div>
          <div class="small" style="margin-top:4px"><span class="tag">${esc(s.geo)}</span><span class="tag">${esc(s.currency)}</span><span class="tag">${esc(s.languages.join(', '))} (основной ${esc(s.defaultLanguage)})</span><span class="tag">зеркал: ${s.mirrors.length}</span><span class="tag">страниц: ${s.routes.length}</span>${
          proxySet(s.proxyEnv) ? `<span class="tag">прокси ${esc(s.proxyEnv)}</span>` : `<span class="badge st-flaky">нет прокси ${esc(s.proxyEnv)}</span>`
        }</div></div>
        <button class="btn sm" data-action="edit" data-i="${i}">Изменить</button>
        <button class="btn sm" data-action="copy" data-i="${i}">Копия</button>
        <button class="btn sm ghost danger" data-action="del" data-i="${i}">Удалить</button></div>`,
      )
      .join('') || '<div class="empty"><b>Сайтов нет</b></div>'}</div>
    <div class="card"><div class="card-head"><h2>Общие исключения для всех сайтов</h2><button class="btn sm" data-action="save-common">Сохранить</button></div>
      <div class="card-body form-grid" data-dirty>
        <label class="field"><span>Игнорируемые ошибки консоли и сети</span><textarea id="c-ign" rows="6">${esc(file.common.ignoredProblems.join('\n'))}</textarea><span class="hint">Регулярные выражения, по строке: /sentry/i. Сравниваются с «тип адрес текст».</span></label>
        <label class="field"><span>Текст, который не переводится</span><textarea id="c-allow" rows="6">${esc(file.common.textAllowlist.join('\n'))}</textarea><span class="hint">Названия провайдеров и брендов: /^Pragmatic Play$/i</span></label>
      </div></div>`;

  $$('.toggle-site').forEach((cb) =>
    cb.addEventListener('change', () => {
      const next = clone(file);
      next.sites[cb.dataset.i].enabled = cb.checked;
      save(next, cb.checked ? 'Сайт включён' : 'Сайт выключен').catch(fail);
    }),
  );

  const editor = (idx, base) => {
    const s = base ?? file.sites[idx];
    const isNew = idx == null;
    modal({
      title: isNew ? 'Новый сайт' : `Сайт ${s.id}`,
      wide: true,
      body: `<div class="form-grid">
        <label class="field"><span>ID</span><input name="id" value="${esc(s.id)}" placeholder="demo-casino-ar"><span class="hint">латиница, цифры, дефис</span></label>
        <label class="field"><span>Бренд на платформе</span><input name="brand" value="${esc(s.brand)}" placeholder="DEMOCASINO"></label>
        <label class="field"><span>Адрес</span><input name="baseUrl" value="${esc(s.baseUrl)}" placeholder="https://demo-casino.example"></label>
        <label class="field"><span>Страна</span><select name="geo">${Object.keys(GEOS).map((g) => `<option ${s.geo === g ? 'selected' : ''}>${g}</option>`).join('')}</select><span class="hint">меняет валюту, локаль, пояс и прокси</span></label>
        <label class="field"><span>Валюта аккаунта</span><input name="currency" value="${esc(s.currency)}"></label>
        <label class="field"><span>Локаль браузера</span><input name="locale" value="${esc(s.locale)}"></label>
        <label class="field"><span>Часовой пояс</span><input name="timezoneId" value="${esc(s.timezoneId)}"></label>
        <label class="field"><span>Прокси (ключ из «Настроек»)</span><select name="proxyEnv">${Object.keys(GEOS).map((g) => `<option ${s.proxyEnv === `PROXY_${g}` ? 'selected' : ''}>PROXY_${g}</option>`).join('')}</select></label>
        <div class="field"><span>Языки</span><div class="row" style="height:36px">${LANGS.map((l) => `<label class="check"><input type="checkbox" name="lang" value="${l}" ${s.languages.includes(l) ? 'checked' : ''}> ${l}</label>`).join('')}</div></div>
        <label class="field"><span>Основной язык</span><select name="defaultLanguage">${LANGS.map((l) => `<option ${s.defaultLanguage === l ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="field"><span>Окно браузера, ширина × высота</span><div class="row"><input name="vw" type="number" value="${s.viewport.width}" style="width:100%"> × <input name="vh" type="number" value="${s.viewport.height}" style="width:100%"></div></label>
        <label class="field"><span>Зеркала (по строке)</span><textarea name="mirrors" rows="5" placeholder="https://mirror.demo-casino.example">${esc(s.mirrors.join('\n'))}</textarea></label>
        <label class="field"><span>Страницы, которые должны отвечать 200</span><textarea name="routes" rows="5">${esc(s.routes.map((r) => r || '/').join('\n'))}</textarea><span class="hint">без языка: / = главная, /promo</span></label>
        <div class="field"><span>Игры, которых нет на сайте</span><div class="stack" style="gap:6px;max-height:150px;overflow:auto">${games.map((g) => `<label class="check small"><input type="checkbox" name="disabledGames" value="${esc(g.slug)}" ${(s.disabledGames ?? []).includes(g.slug) ? 'checked' : ''}> ${esc(g.provider)} · ${esc(g.slug)}</label>`).join('')}</div></div>
        <label class="field"><span>Свои игнорируемые ошибки</span><textarea name="ignoredProblems" rows="3">${esc((s.ignoredProblems ?? []).join('\n'))}</textarea></label>
        <label class="field"><span>Свои исключения перевода</span><textarea name="textAllowlist" rows="3">${esc((s.textAllowlist ?? []).join('\n'))}</textarea></label>
      </div>`,
      foot: '<button class="btn" data-close>Отмена</button><button class="btn primary" id="s-save">Сохранить</button>',
      onMount: (m, close) => {
        $('[name=geo]', m).addEventListener('change', (e) => {
          const [cur, loc, tz] = GEOS[e.target.value];
          $('[name=currency]', m).value = cur;
          $('[name=locale]', m).value = loc;
          $('[name=timezoneId]', m).value = tz;
          $('[name=proxyEnv]', m).value = `PROXY_${e.target.value}`;
        });
        $('#s-save', m).addEventListener('click', async () => {
          const v = (n) => $(`[name=${n}]`, m).value.trim();
          const item = {
            ...s,
            id: v('id'),
            brand: v('brand'),
            baseUrl: v('baseUrl').replace(/\/$/, ''),
            geo: v('geo'),
            currency: v('currency').toUpperCase(),
            locale: v('locale'),
            timezoneId: v('timezoneId'),
            proxyEnv: v('proxyEnv'),
            languages: $$('[name=lang]:checked', m).map((i) => i.value),
            defaultLanguage: v('defaultLanguage'),
            viewport: { width: Number(v('vw')) || 800, height: Number(v('vh')) || 860 },
            mirrors: lines(v('mirrors')).map((u) => u.replace(/\/$/, '')),
            routes: lines(v('routes')).map((r) => (r === '/' ? '' : r.startsWith('/') ? r : `/${r}`)),
            disabledGames: $$('[name=disabledGames]:checked', m).map((i) => i.value),
            ignoredProblems: lines(v('ignoredProblems')),
            textAllowlist: lines(v('textAllowlist')),
          };
          const next = clone(file);
          if (isNew) next.sites.push({ ...item, enabled: true });
          else next.sites[idx] = item;
          try {
            await save(next, 'Сайт сохранён');
            close();
          } catch (e) {
            fail(e);
          }
        });
      },
    });
  };

  app.page.actions = {
    add: () =>
      editor(null, {
        id: '', brand: file.sites[0]?.brand ?? '', baseUrl: '', mirrors: [], geo: 'AR', currency: 'ARS', languages: ['es', 'en', 'pt'], defaultLanguage: 'es',
        locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires', proxyEnv: 'PROXY_AR', viewport: { width: 800, height: 860 },
        routes: file.sites[0]?.routes ?? [''], ignoredProblems: [], textAllowlist: [], disabledGames: [],
      }),
    edit: (el) => editor(Number(el.dataset.i)),
    copy: (el) => editor(null, { ...clone(file.sites[el.dataset.i]), id: `${file.sites[el.dataset.i].id}-copy` }),
    del: async (el) => {
      const s = file.sites[el.dataset.i];
      if (!(await confirmBox(`Удалить сайт ${s.id}? История его прогонов останется.`))) return;
      const next = clone(file);
      next.sites.splice(Number(el.dataset.i), 1);
      await save(next, 'Сайт удалён');
    },
    'save-common': async () => {
      const next = clone(file);
      next.common = { ignoredProblems: lines($('#c-ign').value), textAllowlist: lines($('#c-allow').value) };
      app.dirty = false;
      await save(next, 'Исключения сохранены');
    },
  };
}

// ---------- Games ----------
async function renderGames() {
  crumbs(['Конфигурация'], ['Игры']);
  const games = await GET('/config/games');
  app.page.games = clone(games);
  const pair = (p) => (p ? p.join(', ') : '');
  const draw = () => {
    const list = app.page.games;
    $('#view').innerHTML = `
      <div class="page-head"><div><h1>Игры</h1><p>По одной игре на провайдера: открываем демо, тапаем, крутим и сравниваем скриншоты</p></div>
        <div class="row"><button class="btn" data-action="add">Добавить игру</button><button class="btn primary" data-action="save">Сохранить</button></div></div>
      <div class="notice" style="margin-bottom:12px">Точки «старт» и «спин» — доли от размера окна игры: 0.5, 0.5 — центр. Подбирайте по скриншоту из отчёта. Отметка «реальный спин» только выбирает игру: реальные ставки идут, лишь если на сервере вручную задан ALLOW_REAL_SPINS=1, из интерфейса это не включается.</div>
      <div class="card" style="overflow:auto"><table class="tbl" data-dirty><thead><tr><th>Вкл</th><th>Провайдер</th><th>Slug игры</th><th>Раздел</th><th>Демо</th><th>Старт (x, y)</th><th>Спин (x, y)</th><th>Загрузка, с</th><th>Реальный спин</th><th></th></tr></thead><tbody>${list
        .map(
          (g, i) => `<tr data-i="${i}">
          <td>${switchHtml(g.enabled !== false, 'name="enabled"')}</td>
          <td><input name="provider" value="${esc(g.provider)}" style="min-width:120px"></td>
          <td><input name="slug" value="${esc(g.slug)}" style="min-width:240px" class="mono"></td>
          <td><select name="section" style="min-width:130px">${['slots', 'live-casino', 'instant-games'].map((s) => `<option ${g.section === s ? 'selected' : ''}>${s}</option>`).join('')}</select></td>
          <td><input type="checkbox" name="demo" ${g.demo ? 'checked' : ''}></td>
          <td><input name="tapToStart" value="${esc(pair(g.tapToStart))}" placeholder="0.5, 0.5" style="width:90px"></td>
          <td><input name="spin" value="${esc(pair(g.spin))}" placeholder="—" style="width:90px"></td>
          <td><input name="loadSeconds" type="number" value="${esc(g.loadSeconds ?? '')}" placeholder="25" style="width:70px"></td>
          <td><input type="checkbox" name="realSpin" ${g.realSpin ? 'checked' : ''}></td>
          <td class="nowrap"><button class="btn sm" data-action="check" data-i="${i}" title="Запустить демо-проверку этой игры">Проверить</button> <button class="btn sm ghost danger" data-action="del" data-i="${i}">✕</button></td></tr>`,
        )
        .join('')}</tbody></table></div>
      <div class="sticky-save"><span id="save-state" class="row muted small ${app.dirty ? '' : 'hidden'}"><i class="dirty-dot"></i> есть несохранённые изменения</span><button class="btn primary" data-action="save">Сохранить</button></div>`;
  };
  const collect = () => {
    const parsePair = (s) => {
      const n = s.split(/[,;\s]+/).filter(Boolean).map(Number);
      return n.length === 2 && n.every((x) => !Number.isNaN(x)) ? n : undefined;
    };
    app.page.games = $$('tbody tr[data-i]').map((tr) => {
      const f = (n) => $(`[name=${n}]`, tr);
      const g = {
        enabled: f('enabled').checked,
        provider: f('provider').value.trim(),
        slug: f('slug').value.trim(),
        section: f('section').value,
        demo: f('demo').checked,
      };
      const tap = parsePair(f('tapToStart').value);
      const spin = parsePair(f('spin').value);
      if (tap) g.tapToStart = tap;
      if (spin) g.spin = spin;
      if (Number(f('loadSeconds').value)) g.loadSeconds = Number(f('loadSeconds').value);
      if (f('realSpin').checked) g.realSpin = true;
      return g;
    });
  };
  draw();
  app.page.actions = {
    add: () => {
      collect();
      app.page.games.push({ enabled: true, provider: '', slug: '', section: 'slots', demo: true, tapToStart: [0.5, 0.5] });
      markDirty();
      draw();
      $$('tbody tr').at(-1).querySelector('[name=provider]').focus();
    },
    del: (el) => {
      collect();
      app.page.games.splice(Number(el.dataset.i), 1);
      markDirty();
      draw();
    },
    save: async () => {
      collect();
      await api('PUT', '/config/games', app.page.games);
      app.dirty = false;
      toast('Игры сохранены');
      draw();
    },
    check: async (el) => {
      collect();
      const g = app.page.games[el.dataset.i];
      if (app.dirty) return toast('Сначала сохраните изменения', true);
      if (!g.demo) return toast('У игры нет демо-режима: её проверяет только реальный спин', true);
      const status = app.status ?? (await GET('/status'));
      const run = await api('POST', '/runs', {
        projects: status.sites.map((s) => `${s.id}:public`),
        targets: ['tests/public/games-demo.spec.ts'],
        grep: reEscape(g.slug),
        label: `Игра: ${g.provider}`,
      });
      location.hash = `#/runs/${run.id}`;
    },
  };
}

// ---------- Bonuses ----------
const CURRENCIES = ['COP', 'ARS', 'BRL', 'MXN', 'CLP'];

async function renderBonuses() {
  crumbs(['Конфигурация'], ['Бонусы']);
  const rules = await GET('/config/bonus-rules');
  app.page.rules = clone(rules);
  app.page.sel ??= 0;

  const draw = () => {
    const list = app.page.rules;
    const i = Math.min(app.page.sel, Math.max(0, list.length - 1));
    const r = list[i];
    const num = (map, c) => esc(map?.[c] ?? '');
    $('#view').innerHTML = `
      <div class="page-head"><div><h1>Бонусы</h1><p>Условия бонусов из T&C — эталон, с которым бот сверяет начисление, вейджер и лимиты</p></div>
        <div class="row"><button class="btn" data-action="add">Новое правило</button><button class="btn primary" data-action="save">Сохранить</button></div></div>
      ${list.some((x) => x.id.startsWith('EXAMPLE')) ? '<div class="notice warn" style="margin-bottom:12px">Правила с префиксом EXAMPLE — образец формата, а не реальные условия. Замените их условиями из T&C сайтов.</div>' : ''}
      <div class="grid bonus-grid">
        <div class="card">${list
          .map((x, j) => `<div class="list-item" style="cursor:pointer;${j === i ? 'background:var(--accent-soft)' : ''}" data-action="sel" data-i="${j}"><div class="grow"><b>${esc(x.id || 'без id')}</b><div class="muted small">${esc(x.matchPercent)}% · вейджер x${esc(x.wager?.multiplier)}</div></div></div>`)
          .join('') || '<div class="empty">Правил нет</div>'}</div>
        ${
          r
            ? `<div class="stack">
          <div class="card"><div class="card-head"><h2>${esc(r.id)}</h2><button class="btn sm ghost danger" data-action="del">Удалить правило</button></div>
          <div class="card-body stack" id="rule-form" data-dirty>
            <div class="form-grid">
              <label class="field"><span>ID</span><input name="id" value="${esc(r.id)}"></label>
              <label class="field wide"><span>Описание</span><input name="description" value="${esc(r.description)}"></label>
              <label class="field"><span>Процент на депозит</span><input name="matchPercent" type="number" value="${esc(r.matchPercent)}"></label>
              <label class="field"><span>Вейджер, множитель</span><input name="wagerMultiplier" type="number" value="${esc(r.wager.multiplier)}"></label>
              <label class="field"><span>Вейджер считается от</span><select name="wagerBase"><option value="bonus" ${r.wager.base === 'bonus' ? 'selected' : ''}>бонуса</option><option value="deposit+bonus" ${r.wager.base === 'deposit+bonus' ? 'selected' : ''}>депозита + бонуса</option></select></label>
              <label class="field"><span>Срок, часов</span><input name="expiresInHours" type="number" value="${esc(r.expiresInHours ?? '')}"></label>
            </div>
            <div><h3>Суммы по валютам</h3><table class="tbl"><thead><tr><th>Валюта</th><th class="num">Мин. депозит</th><th class="num">Макс. бонус</th><th class="num">Макс. ставка</th></tr></thead><tbody>${CURRENCIES.map(
              (c) => `<tr data-cur="${c}"><td><b>${c}</b></td><td><input name="minDeposit" type="number" value="${num(r.minDeposit, c)}"></td><td><input name="maxBonus" type="number" value="${num(r.maxBonus, c)}"></td><td><input name="maxBet" type="number" value="${num(r.maxBet, c)}"></td></tr>`,
            ).join('')}</tbody></table></div>
            <div><h3>Вклад в отыгрыш, %</h3><div class="form-grid">${['slots', 'instant', 'live', 'sports']
              .map((k) => `<label class="field"><span>${{ slots: 'Слоты', instant: 'Instant games', live: 'Live-казино', sports: 'Спорт' }[k]}</span><input name="contrib-${k}" type="number" value="${esc(r.contribution?.[k] ?? '')}" placeholder="0"></label>`)
              .join('')}</div></div>
          </div></div>
          <div class="card"><div class="card-head"><h2>Что должен начислить сайт</h2><div class="row"><select id="pv-cur">${CURRENCIES.map((c) => `<option>${c}</option>`).join('')}</select><input id="pv-dep" type="number" placeholder="свой депозит" style="width:150px"><button class="btn sm" data-action="preview">Посчитать</button></div></div>
            <div id="pv-out" class="card-body muted">Расчёт по граничным депозитам: около минимума и около суммы, где бонус упирается в максимум. Эти суммы и стоит проверять руками или ботом.</div></div>
        </div>`
            : '<div class="card empty"><b>Нет правил</b></div>'
        }
      </div>
      <div class="sticky-save"><span id="save-state" class="row muted small ${app.dirty ? '' : 'hidden'}"><i class="dirty-dot"></i> есть несохранённые изменения</span><button class="btn primary" data-action="save">Сохранить</button></div>`;
  };
  const collect = () => {
    const f = $('#rule-form');
    if (!f) return;
    const v = (n) => $(`[name="${n}"]`, f).value.trim();
    const map = (n) => {
      const out = {};
      $$('tr[data-cur]', f).forEach((tr) => {
        const x = $(`[name=${n}]`, tr).value;
        if (x !== '') out[tr.dataset.cur] = Number(x);
      });
      return out;
    };
    const contribution = {};
    for (const k of ['slots', 'instant', 'live', 'sports']) if (v(`contrib-${k}`) !== '') contribution[k] = Number(v(`contrib-${k}`));
    const r = {
      id: v('id'),
      description: v('description'),
      matchPercent: Number(v('matchPercent')),
      maxBonus: map('maxBonus'),
      minDeposit: map('minDeposit'),
      wager: { multiplier: Number(v('wagerMultiplier')), base: v('wagerBase') },
      contribution,
    };
    const maxBet = map('maxBet');
    if (Object.keys(maxBet).length) r.maxBet = maxBet;
    if (v('expiresInHours')) r.expiresInHours = Number(v('expiresInHours'));
    app.page.rules[app.page.sel] = r;
  };
  draw();
  app.page.actions = {
    sel: (el) => {
      collect();
      app.page.sel = Number(el.dataset.i);
      draw();
    },
    add: () => {
      collect();
      app.page.rules.push({ id: `rule-${app.page.rules.length + 1}`, description: '', matchPercent: 100, maxBonus: {}, minDeposit: {}, wager: { multiplier: 35, base: 'bonus' }, contribution: { slots: 100 } });
      app.page.sel = app.page.rules.length - 1;
      markDirty();
      draw();
    },
    del: async () => {
      if (!(await confirmBox(`Удалить правило ${app.page.rules[app.page.sel].id}?`))) return;
      app.page.rules.splice(app.page.sel, 1);
      app.page.sel = 0;
      markDirty();
      draw();
    },
    save: async () => {
      collect();
      await api('PUT', '/config/bonus-rules', app.page.rules);
      app.dirty = false;
      toast('Правила сохранены');
      draw();
    },
    preview: async () => {
      collect();
      const cur = $('#pv-cur').value;
      const dep = Number($('#pv-dep').value);
      try {
        const rows = await api('POST', '/bonus/preview', { rule: app.page.rules[app.page.sel], currency: cur, deposits: dep ? [dep] : [] });
        const fmt = (n) => Number(n).toLocaleString('ru-RU', { maximumFractionDigits: 2 });
        $('#pv-out').innerHTML = `<table class="tbl"><thead><tr><th class="num">Депозит, ${cur}</th><th>Бонус положен</th><th class="num">Бонус</th><th class="num">Отыграть</th><th>Почему</th></tr></thead><tbody>${rows
          .map((x) => `<tr ${x.deposit === dep ? 'style="background:var(--accent-soft)"' : ''}><td class="num">${fmt(x.deposit)}</td><td>${x.eligible ? '<span class="badge st-passed">да</span>' : '<span class="badge st-skipped">нет</span>'}</td><td class="num">${fmt(x.bonus)}</td><td class="num">${fmt(x.wagerRequirement)}</td><td class="muted small">${esc(x.reason ?? '')}</td></tr>`)
          .join('')}</tbody></table>`;
      } catch (e) {
        $('#pv-out').innerHTML = `<span style="color:var(--bad)">${esc(e.message)}</span>`;
      }
    },
  };
}

// ---------- Settings ----------
const CRON_PRESETS = [
  ['*/15 * * * *', 'каждые 15 минут'],
  ['*/30 * * * *', 'каждые 30 минут'],
  ['0 * * * *', 'каждый час'],
  ['15 */2 * * *', 'каждые 2 часа'],
  ['0 */6 * * *', 'каждые 6 часов'],
  ['0 9 * * *', 'каждый день в 9:00'],
  ['0 9 * * 1-5', 'по будням в 9:00'],
];

async function renderSettings() {
  crumbs(['Конфигурация'], ['Настройки']);
  const [settings, env, status, sitesFile] = await Promise.all([GET('/config/settings'), GET('/env'), GET('/status'), GET('/config/sites')]);
  app.page.s = clone(settings);
  const siteIds = sitesFile.sites.map((s) => s.id);
  const nextOf = (id) => status.schedules.find((x) => x.id === id);
  const groups = uniq(env.map((e) => e.group));

  const draw = () => {
    const s = app.page.s;
    $('#view').innerHTML = `
      <div class="page-head"><div><h1>Настройки</h1><p>Расписание, параметры прогонов, уведомления, прокси и доступы</p></div></div>
      <div class="stack">
      <div class="card" style="overflow-x:auto"><div class="card-head"><h2>Расписание</h2><button class="btn sm" data-action="add-sched">Добавить</button></div>
        <table class="tbl" data-dirty><thead><tr><th>Вкл</th><th>Название</th><th>Когда (cron, время сервера)</th><th>Наборы</th><th>Сайты</th><th>Следующий</th><th></th></tr></thead><tbody>${s.schedules
          .map((x, i) => {
            const n = nextOf(x.id);
            return `<tr data-i="${i}">
            <td>${switchHtml(x.enabled, 'name="enabled"')}</td>
            <td><input name="name" value="${esc(x.name)}" style="min-width:180px"></td>
            <td><div class="row" style="gap:6px"><input name="cron" value="${esc(x.cron)}" class="mono" style="width:130px"><select name="preset" style="width:150px"><option value="">шаблон…</option>${CRON_PRESETS.map(([c, l]) => `<option value="${c}">${l}</option>`).join('')}</select></div></td>
            <td class="nowrap">${['public', 'auth', 'unit'].map((k) => `<label class="check small" style="margin-right:8px"><input type="checkbox" name="kind" value="${k}" ${x.kinds.includes(k) ? 'checked' : ''}> ${KIND[k]}</label>`).join('')}</td>
            <td class="nowrap">${siteIds.map((id) => `<label class="check small" style="margin-right:8px"><input type="checkbox" name="site" value="${esc(id)}" ${x.sites.includes(id) ? 'checked' : ''}> ${esc(id)}</label>`).join('')}<div class="faint small">ничего = все</div></td>
            <td class="nowrap muted small">${n?.valid === false ? '<span style="color:var(--bad)">неверный cron</span>' : n?.next ? `${fmtTime(n.next)}<br>через ${until(n.next)}` : '—'}</td>
            <td class="nowrap"><button class="btn sm" data-action="run-sched" data-id="${esc(x.id)}">Запустить</button> <button class="btn sm ghost danger" data-action="del-sched" data-i="${i}">✕</button></td></tr>`;
          })
          .join('') || '<tr><td colspan="7" class="empty">Расписаний нет: прогоны только вручную</td></tr>'}</tbody></table></div>

      <div class="grid two">
        <div class="card"><div class="card-head"><h2>Прогоны</h2></div><div class="card-body form-grid" data-dirty>
          <label class="field"><span>Параллельных браузеров</span><input id="workers" type="number" min="1" max="16" value="${s.workers}"><span class="hint">больше — быстрее, но выше нагрузка на VPS и риск антибота</span></label>
          <label class="field"><span>Повторов упавшего теста</span><input id="retries" type="number" min="0" max="3" value="${s.retries}"><span class="hint">прошёл с повтора = «нестабилен»</span></label>
          <label class="field"><span>Хранить прогонов</span><input id="keepRuns" type="number" min="10" value="${s.keepRuns}"><span class="hint">старые удаляются со скриншотами</span></label>
        </div></div>
        <div class="card"><div class="card-head"><h2>Уведомления в Telegram</h2><button class="btn sm" data-action="tg-test">Отправить тест</button></div><div class="card-body stack" style="gap:10px" data-dirty>
          <label class="check"><input type="checkbox" id="n-new" ${s.notify.newFailures ? 'checked' : ''}> Новые падения</label>
          <label class="check"><input type="checkbox" id="n-fixed" ${s.notify.fixed ? 'checked' : ''}> Починившиеся тесты</label>
          <label class="check"><input type="checkbox" id="n-err" ${s.notify.runErrors ? 'checked' : ''}> Прогон не завершился</label>
          <div class="muted small">Шлём только изменения после прогонов по расписанию. Падения с пометкой «Игнор» не присылаем. Бот и чат задаются ниже, в разделе Telegram.</div>
        </div></div>
      </div>
      <div class="sticky-save" style="position:static;padding:0"><span id="save-state" class="row muted small ${app.dirty ? '' : 'hidden'}"><i class="dirty-dot"></i> есть несохранённые изменения</span><button class="btn primary" data-action="save">Сохранить настройки</button></div>

      <div class="card"><div class="card-head"><h2>Доступы и прокси</h2><span class="muted small">Хранятся в .env на сервере. Секреты сюда не возвращаются: видно только, задано ли значение.</span></div>
        <div class="card-body stack">${groups
          .map(
            (g) => `<div><h3>${esc(g)}</h3><table class="tbl"><tbody>${env
              .filter((e) => e.group === g)
              .map(
                (e) => `<tr><td class="mono" style="width:240px">${esc(e.key)}</td>
                <td style="width:110px">${e.set ? '<span class="badge st-passed">задано</span>' : '<span class="badge st-skipped">не задано</span>'}</td>
                <td><input data-env="${esc(e.key)}" type="${e.secret ? 'password' : 'text'}" autocomplete="off" placeholder="${e.secret ? (e.set ? 'введите, чтобы заменить' : 'значение') : ''}" value="${e.secret ? '' : esc(e.value)}"></td>
                <td class="nowrap" style="width:180px"><button class="btn sm" data-action="env-save" data-key="${esc(e.key)}">Сохранить</button> ${e.set ? `<button class="btn sm ghost danger" data-action="env-clear" data-key="${esc(e.key)}">Очистить</button>` : ''}</td></tr>`,
              )
              .join('')}</tbody></table>
              ${g === 'Прокси' ? '<div class="hint muted small" style="margin-top:6px">Формат: http://user:pass@host:port или socks5://host:port. Нужны резидентные или ISP-прокси нужной страны со sticky-сессией.</div>' : ''}</div>`,
          )
          .join('')}</div></div>

      <div class="card"><div class="card-head"><h2>Сессии тестовых аккаунтов</h2></div>
        <table class="tbl"><thead><tr><th>Сайт</th><th>Сохранённый вход</th><th>Автовход</th><th>Как обновить</th></tr></thead><tbody>${status.sessions
          .map(
            (x) => `<tr><td><b>${esc(x.site)}</b></td><td>${x.savedAt ? `${fmtTime(x.savedAt)} <span class="muted small">(${ago(x.savedAt)})</span>` : '<span class="badge st-failed">нет</span>'}</td>
            <td>${x.autoLogin ? '<span class="badge st-passed">логин и пароль заданы</span>' : '<span class="badge st-skipped">нет</span>'}</td>
            <td class="muted small">${x.autoLogin ? 'входит сам, если сессии больше 12 часов' : `на своём компьютере: <span class="mono">npm run login -- ${esc(x.site)}</span>, затем скопировать .auth на сервер`}</td></tr>`,
          )
          .join('')}</tbody></table></div>

      <div class="card"><div class="card-head"><h2>История изменений конфигурации</h2><select id="hist-name">${[
        ['settings', 'Настройки'],
        ['sites', 'Сайты'],
        ['games', 'Игры'],
        ['bonus-rules', 'Бонусы'],
        ['checks', 'Свои проверки'],
      ]
        .map(([k, l]) => `<option value="${k}">${l}</option>`)
        .join('')}</select></div><div id="hist"></div></div>
      </div>`;

    $$('select[name=preset]').forEach((sel) =>
      sel.addEventListener('change', () => {
        if (!sel.value) return;
        sel.closest('tr').querySelector('[name=cron]').value = sel.value;
        sel.value = '';
        markDirty();
      }),
    );
      $('#hist-name').addEventListener('change', loadHistory);
    loadHistory();
  };

  const loadHistory = async () => {
    const name = $('#hist-name').value;
    const list = await GET(`/config/${name}/history`);
    $('#hist').innerHTML = list.length
      ? `<table class="tbl"><tbody>${list
          .map((h) => `<tr><td>${fmtTime(h.at)} <span class="muted small">· ${ago(h.at)}</span></td><td class="muted small">${(h.size / 1024).toFixed(1)} КБ</td><td class="right"><button class="btn sm" data-action="hist-view" data-name="${name}" data-file="${esc(h.file)}">Посмотреть</button> <button class="btn sm" data-action="hist-restore" data-name="${name}" data-file="${esc(h.file)}">Восстановить</button></td></tr>`)
          .join('')}</tbody></table>`
      : '<div class="empty">Изменений ещё не было. Каждое сохранение оставляет здесь прошлую версию.</div>';
  };

  const collect = () => {
    const s = app.page.s;
    s.schedules = $$('tbody tr[data-i]').map((tr) => {
      const old = s.schedules[tr.dataset.i];
      return {
        ...old,
        enabled: $('[name=enabled]', tr).checked,
        name: $('[name=name]', tr).value.trim(),
        cron: $('[name=cron]', tr).value.trim(),
        kinds: $$('[name=kind]:checked', tr).map((i) => i.value),
        sites: $$('[name=site]:checked', tr).map((i) => i.value),
      };
    });
    s.workers = Number($('#workers').value);
    s.retries = Number($('#retries').value);
    s.keepRuns = Number($('#keepRuns').value);
    s.notify = { newFailures: $('#n-new').checked, fixed: $('#n-fixed').checked, runErrors: $('#n-err').checked };
  };
  draw();

  const saveEnv = async (key, value) => {
    await api('PUT', '/env', { [key]: value });
    toast(value ? `${key} сохранён` : `${key} очищен`);
    if (!app.dirty) await renderSettings();
    else $(`[data-env="${key}"]`).value = '';
  };
  app.page.actions = {
    'add-sched': () => {
      collect();
      app.page.s.schedules.push({ id: `s${Date.now().toString(36)}`, name: 'Новое расписание', cron: '0 */6 * * *', kinds: ['public'], sites: [], enabled: true });
      markDirty();
      draw();
    },
    'del-sched': (el) => {
      collect();
      app.page.s.schedules.splice(Number(el.dataset.i), 1);
      markDirty();
      draw();
    },
    'run-sched': async (el) => {
      if (app.dirty) return toast('Сначала сохраните настройки', true);
      const run = await api('POST', `/schedules/${el.dataset.id}/run`);
      location.hash = `#/runs/${run.id}`;
    },
    save: async () => {
      collect();
      for (const x of app.page.s.schedules) if (!x.kinds.length) return toast(`«${x.name}»: выберите хотя бы один набор`, true);
      await api('PUT', '/config/settings', app.page.s);
      app.dirty = false;
      toast('Настройки сохранены');
      refreshStatus();
      renderSettings();
    },
    'tg-test': async () => {
      await api('POST', '/telegram/test');
      toast('Отправлено. Если бот не задан, сообщение ушло в лог сервера.');
    },
    'env-save': async (el) => {
      const v = $(`[data-env="${el.dataset.key}"]`).value.trim();
      if (!v) return toast('Пустое значение: чтобы удалить, нажмите «Очистить»', true);
      await saveEnv(el.dataset.key, v);
    },
    'env-clear': async (el) => {
      if (!(await confirmBox(`Очистить ${el.dataset.key}?`, 'Очистить'))) return;
      await saveEnv(el.dataset.key, '');
    },
    'hist-view': async (el) => {
      const data = await GET(`/config/${el.dataset.name}/history/${encodeURIComponent(el.dataset.file)}`);
      modal({ title: 'Прошлая версия', wide: true, body: `<pre class="log" style="height:60vh">${esc(JSON.stringify(data, null, 2))}</pre>` });
    },
    'hist-restore': async (el) => {
      if (!(await confirmBox('Восстановить эту версию? Текущая тоже сохранится в истории.', 'Восстановить'))) return;
      const data = await GET(`/config/${el.dataset.name}/history/${encodeURIComponent(el.dataset.file)}`);
      await api('PUT', `/config/${el.dataset.name}`, data);
      toast('Версия восстановлена');
      app.dirty = false;
      renderSettings();
    },
  };
}

// ---------- start ----------
refreshStatus();
refreshDefectCount();
setInterval(refreshStatus, 4000);
setInterval(refreshDefectCount, 30000);
route();
