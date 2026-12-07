// Job Search dashboard. Plain JavaScript, no build step.
// All jobs are loaded once (without descriptions) and filtered in the browser, so finding things is instant.

/* ---------------- helpers ---------------- */
const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => Array.from(root.querySelectorAll(s));

/** Small DOM builder. Text always goes in as text, never as HTML. */
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v; // only used for our own icon SVG strings
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}

const ICONS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  briefcase: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 13h18"/>',
  columns: '<rect x="3" y="4" width="5" height="16" rx="1"/><rect x="10" y="4" width="5" height="10" rx="1"/><rect x="17" y="4" width="4" height="13" rx="1"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6 8-6s8 2 8 6"/>',
  gear: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.6-5.9L20 8.5"/><path d="M20 3.5v5h-5"/>',
  star: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.8z"/>',
  starOn: '<path fill="currentColor" d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.8z"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  bolt: '<path d="M13 2L4.5 13.5H11L10 22l8.5-11.5H12z"/>',
  pin: '<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  dollar: '<path d="M12 3v18M16.5 7.5c-.8-1.2-2.4-2-4.5-2-2.5 0-4 1.3-4 3s1.5 2.6 4 3 4 1.3 4 3-1.5 3-4 3c-2.1 0-3.7-.8-4.5-2"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  alert: '<path d="M10.3 3.9L2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  inbox: '<path d="M3 13h5l2 3h4l2-3h5"/><path d="M5.5 5h13L21 13v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6z"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z"/>',
  building: '<rect x="4" y="3" width="16" height="18" rx="1"/><path d="M9 7h1M14 7h1M9 11h1M14 11h1M9 15h1M14 15h1M10 21v-3h4v3"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  keyboard: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
};
function icon(name, cls = 'ico') {
  return h('span', { class: cls, 'aria-hidden': 'true', html: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ''}</svg>` });
}
function hydrateIcons(root = document) {
  for (const el of $$('[data-icon]', root)) {
    el.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${ICONS[el.dataset.icon] || ''}</svg>`;
    el.removeAttribute('data-icon');
  }
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: { 'x-jobapp': '1', ...(opts.json !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: opts.json !== undefined ? JSON.stringify(opts.json) : opts.body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 202) throw Object.assign(new Error(data.error || data.message || `HTTP ${res.status}`), { data });
  return data;
}

let toastTimer;
function toast(msg, isError = false, ms = 7000) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('err', isError);
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
}

const DAY = 86400000;
const when = (j) => Date.parse(j.posted_at || j.first_seen_at) || 0;
function ago(ms) {
  if (!ms) return '';
  const d = (Date.now() - ms) / DAY;
  if (d < 1 / 24) return 'just now';
  if (d < 1) return `${Math.max(1, Math.round(d * 24))}h ago`;
  if (d < 2) return 'yesterday';
  if (d < 30) return `${Math.floor(d)} days ago`;
  return `${Math.floor(d / 30)} mo ago`;
}
const score = (j) => (j.ai_score ?? j.keyword_score) || 0;
const level = (s) => (s >= 80 ? 'good' : s >= 60 ? 'mid' : 'low');
const levelText = (s) => (s >= 80 ? 'Strong match' : s >= 60 ? 'Good match' : 'Partial match');
const LANE_NAME = { remote: 'Remote (US)', texas: 'Texas', us: 'Other US' };
const WORK_NAME = { remote: 'Remote', hybrid: 'Hybrid', onsite: 'On-site', unknown: '' };
const today = () => new Date().toISOString().slice(0, 10);
const safeList = (s) => { try { return JSON.parse(s || '[]'); } catch { return []; } };

const AVATAR_COLORS = ['#2b4c7e', '#5b3f8c', '#1f6f5c', '#8a4b2a', '#3d5a80', '#6b4e71', '#2d6a4f', '#7a5c1e', '#41527a', '#7b3f4f', '#24577a', '#5a6b2a'];
function avatar(company) {
  const name = (company || '?').trim();
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return h('span', { class: 'avatar', style: `background:${AVATAR_COLORS[hash % AVATAR_COLORS.length]}`, 'aria-hidden': 'true' }, name[0].toUpperCase());
}

function ring(value, big = false) {
  const r = 18, c = 2 * Math.PI * r;
  const el = h('span', { class: `ring ${level(value)}${big ? ' big' : ''}`, title: `${value} out of 100` });
  el.innerHTML = `<svg viewBox="0 0 44 44"><circle class="track" cx="22" cy="22" r="${r}" fill="none" stroke-width="5"/><circle class="val" cx="22" cy="22" r="${r}" fill="none" stroke-width="5" stroke-linecap="round" stroke-dasharray="${(c * value) / 100} ${c}"/></svg>`;
  el.append(h('b', {}, value));
  return el;
}

/* ---------------- state ---------------- */
const state = {
  view: 'jobs',
  jobs: [],
  lane: 'all',
  pills: { fresh: false, strong: false, fill: false },
  selected: null,
  details: new Map(),
  shown: { remote: 150, texas: 150, us: 150 },
  profileMissing: [],
  keys: {},
  lastRun: null,
};

/* ---------------- navigation ---------------- */
function show(view) {
  state.view = view;
  for (const b of $$('.nav-item')) b.classList.toggle('active', b.dataset.view === view);
  for (const v of $$('.view')) v.classList.toggle('hidden', v.id !== `view-${view}`);
  if (view === 'jobs') renderJobs();
  if (view === 'pipeline') renderBoard();
  if (view === 'profile') loadProfile();
  if (view === 'settings') loadSettings();
  window.scrollTo({ top: 0 });
}
$$('.nav-item').forEach((b) => b.addEventListener('click', () => show(b.dataset.view)));
$('#profileMeter').addEventListener('click', () => show('profile'));

/* ---------------- data ---------------- */
async function loadJobs() {
  const { jobs } = await api('/api/jobs?status=all&slim=1&limit=5000');
  state.jobs = jobs;
  updateCounts();
  if (state.view === 'jobs') renderJobs();
  if (state.view === 'pipeline') renderBoard();
}

function updateCounts() {
  const review = state.jobs.filter((j) => j.status === 'new' || j.status === 'saved').length;
  const pipe = state.jobs.filter((j) => ['applied', 'interview', 'offer'].includes(j.status)).length;
  $('#navJobs').textContent = review || '';
  $('#navPipe').textContent = pipe || '';
}

async function setStatus(job, status) {
  const prev = job.status;
  job.status = status;
  if (status === 'applied' && !job.applied_at) job.applied_at = new Date().toISOString();
  try {
    await api(`/api/jobs/${encodeURIComponent(job.id)}`, { method: 'PATCH', json: { status } });
  } catch (e) {
    job.status = prev;
    toast(e.message, true);
  }
  updateCounts();
}

/* ---------------- jobs view ---------------- */
const F = {
  q: $('#q'), posted: $('#fPosted'), score: $('#fScore'), work: $('#fWork'), status: $('#fStatus'), sort: $('#fSort'),
};
let qTimer;
F.q.addEventListener('input', () => {
  clearTimeout(qTimer);
  qTimer = setTimeout(() => {
    if (state.view !== 'jobs') show('jobs');
    else renderJobs();
  }, 120);
});
for (const k of ['posted', 'score', 'work', 'status', 'sort']) F[k].addEventListener('change', () => renderJobs());
$$('.lane').forEach((b) => b.addEventListener('click', () => {
  state.lane = b.dataset.lane;
  $$('.lane').forEach((x) => x.classList.toggle('active', x === b));
  renderJobs();
}));

function statusOk(j) {
  const s = F.status.value;
  if (s === 'review') return j.status === 'new' || j.status === 'saved';
  if (s === 'all') return true;
  return j.status === s;
}

function filtered() {
  const q = F.q.value.trim().toLowerCase();
  const posted = Number(F.posted.value);
  const min = Number(F.score.value);
  const work = F.work.value;
  const now = Date.now();
  return state.jobs.filter((j) => {
    if (!statusOk(j)) return false;
    if (posted && now - when(j) > posted * DAY) return false;
    if (min && score(j) < min) return false;
    if (work && j.workplace !== work) return false;
    if (state.pills.fresh && now - Date.parse(j.first_seen_at) > DAY) return false;
    if (state.pills.strong && score(j) < 80) return false;
    if (state.pills.fill && !j.fillable) return false;
    if (q && !`${j.title} ${j.company} ${j.location}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

function sortJobs(list) {
  const s = F.sort.value;
  if (s === 'new') return list.sort((a, b) => when(b) - when(a));
  if (s === 'company') return list.sort((a, b) => a.company.localeCompare(b.company) || score(b) - score(a));
  return list.sort((a, b) => score(b) - score(a) || when(b) - when(a));
}

function renderQuick() {
  const now = Date.now();
  const fresh = state.jobs.filter((j) => now - Date.parse(j.first_seen_at) <= DAY && (j.status === 'new' || j.status === 'saved')).length;
  const strong = state.jobs.filter((j) => score(j) >= 80 && (j.status === 'new' || j.status === 'saved')).length;
  const saved = state.jobs.filter((j) => j.status === 'saved').length;
  const fillable = state.jobs.filter((j) => j.fillable && (j.status === 'new' || j.status === 'saved')).length;
  const due = state.jobs.filter((j) => j.follow_up && j.follow_up <= today() && ['applied', 'interview', 'saved'].includes(j.status)).length;
  const box = $('#quick');
  box.replaceChildren(...[
    h('button', { class: `pill${state.pills.fresh ? ' on' : ''}`, onclick: () => { state.pills.fresh = !state.pills.fresh; renderJobs(); } }, h('b', {}, fresh), ' new today'),
    h('button', { class: `pill${state.pills.strong ? ' on' : ''}`, onclick: () => { state.pills.strong = !state.pills.strong; renderJobs(); } }, h('b', {}, strong), ' strong matches'),
    h('button', { class: `pill${state.pills.fill ? ' on' : ''}`, title: 'Jobs whose application form the assistant can fill', onclick: () => { state.pills.fill = !state.pills.fill; renderJobs(); } }, icon('bolt'), h('b', {}, fillable), ' auto-fill'),
    h('button', { class: `pill${F.status.value === 'saved' ? ' on' : ''}`, onclick: () => { F.status.value = F.status.value === 'saved' ? 'review' : 'saved'; renderJobs(); } }, icon('star'), h('b', {}, saved), ' saved'),
    due ? h('button', { class: 'pill', onclick: () => show('pipeline') }, icon('calendar'), h('b', {}, due), ` follow-up${due > 1 ? 's' : ''} due`) : null,
  ].filter(Boolean));
}

function renderBanners() {
  const box = $('#banners');
  box.replaceChildren();
  const r = state.lastRun;
  const off = (name) => r?.sources?.some((x) => x.source === name && x.state === 'off');
  if (r && (off('jsearch') || off('adzuna'))) {
    const missing = [off('jsearch') && 'JSearch (LinkedIn, Indeed, Glassdoor)', off('adzuna') && 'Adzuna'].filter(Boolean).join(' and ');
    box.append(h('div', { class: 'banner' }, icon('alert'),
      h('p', {}, h('strong', {}, 'More jobs are available. '), `Add a key for ${missing} to search those sites too.`),
      h('button', { class: 'btn', onclick: () => show('settings') }, 'Add keys')));
  }
  if (state.profileMissing.length) {
    box.append(h('div', { class: 'banner' }, icon('user'),
      h('p', {}, h('strong', {}, 'Fill application needs a few details. '), `Missing from My profile: ${state.profileMissing.join(', ')}.`),
      h('button', { class: 'btn', onclick: () => show('profile') }, 'Open My profile')));
  }
}

function renderJobs() {
  renderQuick();
  renderBanners();
  const all = sortJobs(filtered());
  const byLane = { remote: [], texas: [], us: [] };
  for (const j of all) (byLane[j.area] || byLane.us).push(j);
  $('#cAll').textContent = all.length;
  $('#cRemote').textContent = byLane.remote.length;
  $('#cTexas').textContent = byLane.texas.length;
  $('#cUs').textContent = byLane.us.length;

  const list = $('#list');
  list.replaceChildren();
  const lanes = state.lane === 'all' ? ['remote', 'texas', 'us'] : [state.lane];
  const visible = [];
  for (const lane of lanes) {
    const jobs = byLane[lane];
    if (!jobs.length) continue;
    if (state.lane === 'all') list.append(h('div', { class: `group-head ${lane}` }, h('span', { class: 'bar' }), LANE_NAME[lane], h('span', { class: 'n' }, `${jobs.length} job${jobs.length > 1 ? 's' : ''}`)));
    const limit = state.shown[lane];
    for (const j of jobs.slice(0, limit)) {
      list.append(renderRow(j));
      visible.push(j);
    }
    if (jobs.length > limit) {
      list.append(h('button', { class: 'btn btn-ghost more', onclick: () => { state.shown[lane] += 150; renderJobs(); } }, `Show ${Math.min(150, jobs.length - limit)} more in ${LANE_NAME[lane]}`));
    }
  }
  state.visible = visible;

  if (!visible.length) {
    list.append(emptyState());
    renderDetail(null);
    return;
  }
  if (!state.selected || !visible.some((j) => j.id === state.selected)) {
    if (window.matchMedia('(min-width: 981px)').matches) select(visible[0].id, false);
    else renderDetail(null);
  } else {
    markSelected();
  }
}

function emptyState() {
  const anyJobs = state.jobs.length > 0;
  const filtersOn = F.q.value || Number(F.posted.value) || Number(F.score.value) || F.work.value || state.pills.fresh || state.pills.strong || state.pills.fill || state.lane !== 'all';
  if (anyJobs && filtersOn) {
    return h('div', { class: 'empty' }, h('h3', {}, 'No jobs match these filters'),
      h('p', {}, 'Try another lane, a wider time range or a lower match score.'),
      h('button', { class: 'btn', onclick: clearFilters }, 'Clear filters'));
  }
  return h('div', { class: 'empty' }, icon('inbox'), h('h3', {}, anyJobs ? 'Nothing left to review' : 'No jobs yet'),
    h('p', {}, anyJobs ? 'You have gone through every new job. New ones arrive with the next search.' : 'Run a search to collect QA and SDET jobs from across the US.'),
    h('button', { class: 'btn btn-primary', onclick: runSearch }, icon('refresh'), 'Search now'));
}

function clearFilters() {
  F.q.value = '';
  F.posted.value = '0';
  F.score.value = '0';
  F.work.value = '';
  F.status.value = 'review';
  state.pills = { fresh: false, strong: false, fill: false };
  state.lane = 'all';
  $$('.lane').forEach((x) => x.classList.toggle('active', x.dataset.lane === 'all'));
  renderJobs();
}

function renderRow(j) {
  const s = score(j);
  const fresh = Date.now() - Date.parse(j.first_seen_at) <= DAY && j.status === 'new';
  const saveBtn = h('button', { class: `icon-btn${j.status === 'saved' ? ' on' : ''}`, title: j.status === 'saved' ? 'Remove from saved' : 'Save', 'aria-label': 'Save',
    onclick: (e) => { e.stopPropagation(); toggleSave(j); } }, icon(j.status === 'saved' ? 'starOn' : 'star'));
  const skipBtn = h('button', { class: 'icon-btn', title: j.status === 'skipped' ? 'Bring back' : 'Skip', 'aria-label': 'Skip',
    onclick: (e) => { e.stopPropagation(); skip(j); } }, icon(j.status === 'skipped' ? 'back' : 'x'));
  return h('div', { class: `row ${j.area}${j.status === 'skipped' ? ' dim' : ''}`, tabindex: '0', dataset: { id: j.id },
    onclick: () => select(j.id), onkeydown: (e) => { if (e.key === 'Enter') select(j.id); } },
    avatar(j.company),
    h('div', { class: 'row-main' },
      h('div', { class: 'row-title', title: j.title }, j.title),
      h('div', { class: 'row-sub' },
        h('span', { class: 'company' }, j.company),
        h('span', {}, icon(j.area === 'remote' ? 'globe' : 'pin'), j.area === 'remote' ? 'Remote' : shortLoc(j.location)),
        j.salary ? h('span', {}, icon('dollar'), j.salary.replace(/^\$/, '')) : null,
        h('span', {}, icon('clock'), ago(when(j))),
        j.fillable ? h('span', { class: 'tag fill', title: 'The assistant can fill this application' }, icon('bolt'), 'Auto-fill') : h('span', { title: 'Applies on a job board' }, icon('external'), j.board || 'Job board'),
        fresh ? h('span', { class: 'tag new' }, 'New') : null,
        j.status === 'saved' ? h('span', { class: 'tag saved' }, 'Saved') : null,
        ['applied', 'interview', 'offer'].includes(j.status) ? h('span', { class: 'tag applied' }, j.status[0].toUpperCase() + j.status.slice(1)) : null,
        j.status === 'skipped' ? h('span', { class: 'tag skipped' }, 'Skipped') : null)),
    h('div', { class: 'row-right' }, saveBtn, skipBtn, ring(s)));
}

function shortLoc(loc) {
  const first = String(loc || '').split(' · ')[0].replace(/\s*\(listed as.*$/, '');
  return first.length > 34 ? first.slice(0, 32) + '…' : first;
}

function markSelected() {
  for (const r of $$('.row')) r.classList.toggle('sel', r.dataset.id === state.selected);
}

async function select(id, scroll = true) {
  state.selected = id;
  markSelected();
  const row = $(`.row[data-id="${CSS.escape(id)}"]`);
  if (row && scroll) row.scrollIntoView({ block: 'nearest' });
  const job = state.jobs.find((j) => j.id === id);
  if (!job) return;
  renderDetail(job);
  if (!state.details.has(id)) {
    try {
      const { job: full } = await api(`/api/jobs/${encodeURIComponent(id)}`);
      state.details.set(id, full.description || '');
      if (state.selected === id) renderDetail(job);
    } catch { /* description stays hidden */ }
  }
}

function move(step) {
  const v = state.visible || [];
  if (!v.length) return;
  const i = Math.max(0, v.findIndex((j) => j.id === state.selected));
  const next = v[Math.min(v.length - 1, Math.max(0, i + step))];
  select(next.id);
}

async function toggleSave(j) {
  await setStatus(j, j.status === 'saved' ? 'new' : 'saved');
  toast(j.status === 'saved' ? 'Saved.' : 'Removed from saved.', false, 2500);
  renderJobs();
}

async function skip(j) {
  const v = state.visible || [];
  const i = v.findIndex((x) => x.id === j.id);
  const wasSkipped = j.status === 'skipped';
  await setStatus(j, wasSkipped ? 'new' : 'skipped');
  if (!wasSkipped && state.selected === j.id) {
    const next = v[i + 1] || v[i - 1];
    state.selected = next ? next.id : null;
  }
  renderJobs();
  if (!wasSkipped) {
    const t = $('#toast');
    toast('Skipped. ', false, 5000);
    t.append(h('button', { class: 'link-btn', style: 'color:#9fb4ff;margin:0', onclick: async () => { await setStatus(j, 'new'); renderJobs(); t.classList.add('hidden'); } }, 'Undo'));
  }
}

async function applyTo(j, btn) {
  if (btn) { btn.disabled = true; btn.lastChild.textContent = 'Opening the form…'; }
  toast('Opening the application in the assistant window. This takes a few seconds.', false, 15000);
  try {
    const r = await api(`/api/jobs/${encodeURIComponent(j.id)}/apply`, { method: 'POST' });
    toast(r.message, false, 15000);
  } catch (e) {
    toast(e.message, true, 12000);
    if (/My profile/.test(e.message)) show('profile');
  } finally {
    if (btn) { btn.disabled = false; btn.lastChild.textContent = 'Fill application'; }
  }
}

function renderDetail(j) {
  const box = $('#detail');
  box.replaceChildren();
  box.classList.toggle('open', Boolean(j) && !window.matchMedia('(min-width: 981px)').matches);
  if (!j) {
    box.append(h('div', { class: 'detail-empty' }, icon('briefcase'), h('p', {}, 'Pick a job to see the details, how well it matches your resume, and the apply button.')));
    return;
  }
  const s = score(j);
  const applyBtn = j.fillable
    ? h('button', { class: 'btn btn-primary btn-big', onclick: (e) => applyTo(j, e.currentTarget) }, icon('bolt'), h('span', {}, 'Fill application'))
    : h('a', { class: 'btn btn-primary btn-big', href: j.apply_url || j.url, target: '_blank', rel: 'noopener' }, icon('external'), h('span', {}, `Apply on ${j.board || 'the job board'}`));

  const head = h('header', { class: `d-head ${j.area}` },
    h('button', { class: 'icon-btn d-close', 'aria-label': 'Close', onclick: () => { box.classList.remove('open'); } }, icon('x')),
    h('div', { class: 'd-company' }, avatar(j.company), j.company),
    h('h2', { class: 'd-title' }, j.title),
    h('div', { class: 'd-facts' },
      h('span', { class: 'lane-tag' }, LANE_NAME[j.area] || 'US'),
      h('span', {}, icon('pin'), j.location.replace(/\s*\(listed as.*$/, '')),
      WORK_NAME[j.workplace] ? h('span', {}, icon('building'), WORK_NAME[j.workplace]) : null,
      j.salary ? h('span', {}, icon('dollar'), j.salary.replace(/^\$/, '')) : null,
      h('span', {}, icon('clock'), `Posted ${ago(when(j))}`)),
    h('div', { class: 'd-actions' },
      applyBtn,
      j.url !== j.apply_url ? h('a', { class: 'btn', href: j.url, target: '_blank', rel: 'noopener' }, icon('external'), 'Open posting') : null,
      h('button', { class: `icon-btn${j.status === 'saved' ? ' on' : ''}`, title: 'Save (s)', 'aria-label': 'Save', onclick: () => toggleSave(j) }, icon(j.status === 'saved' ? 'starOn' : 'star')),
      h('button', { class: 'icon-btn', title: 'Skip (x)', 'aria-label': 'Skip', onclick: () => skip(j) }, icon(j.status === 'skipped' ? 'back' : 'x'))),
    null);

  // Job-board link: help get to the company's own form, which the assistant can fill.
  const linkInput = h('input', { type: 'url', placeholder: 'Paste the company\'s application link here', 'aria-label': 'Company application link' });
  const companyForm = j.fillable ? null : h('section', { class: 'd-section board-help' },
    h('h3', {}, 'Let the assistant fill it'),
    h('p', { class: 'hint-text' }, `${j.board || 'This job board'} doesn't allow automatic filling. Most companies post the same job on their own careers page, and the assistant can fill that one.`),
    h('div', { class: 'board-steps' },
      h('a', { class: 'btn', target: '_blank', rel: 'noopener', href: `https://www.google.com/search?q=${encodeURIComponent(`${j.company} ${j.title} careers apply`)}` }, icon('search'), 'Find it on the company site'),
      h('form', { class: 'link-form', onsubmit: async (e) => {
        e.preventDefault();
        try {
          const { job: updated } = await api(`/api/jobs/${encodeURIComponent(j.id)}`, { method: 'PATCH', json: { apply_url: linkInput.value } });
          Object.assign(j, { apply_url: updated.apply_url, fillable: updated.fillable, board: updated.board, apply_host: updated.apply_host });
          toast(updated.fillable ? 'Link saved. Fill application is ready.' : `Saved, but ${updated.board} is a job board too. Look for the company's own careers page.`, !updated.fillable);
          renderJobs();
          renderDetail(j);
        } catch (err) {
          toast(err.message, true);
        }
      } }, linkInput, h('button', { class: 'btn', type: 'submit' }, 'Use this link'))));

  const matches = safeList(j.ai_matches);
  const gaps = safeList(j.ai_gaps);
  const match = h('section', { class: 'd-section' },
    h('div', { class: 'match' }, ring(s, true),
      h('div', { class: 'match-text' },
        h('p', { class: `match-label ${level(s)}` }, levelText(s)),
        h('p', { class: 'hint-text', style: 'margin:0' }, j.ai_reason || (j.ai_score == null ? 'Based on keywords from your resume. Add a Claude key in Settings for an explanation.' : '')))),
    matches.length || gaps.length ? h('div', { class: 'chips' },
      matches.map((m) => h('span', { class: 'chip yes' }, icon('check'), m)),
      gaps.map((g) => h('span', { class: 'chip gap' }, icon('alert'), g))) : null);

  const statusSel = h('select', { onchange: async (e) => { await setStatus(j, e.target.value); renderJobs(); } },
    ['new', 'saved', 'applied', 'interview', 'offer', 'rejected', 'skipped'].map((st) => h('option', { value: st, selected: j.status === st }, st[0].toUpperCase() + st.slice(1))));
  const fu = h('input', { type: 'date', value: j.follow_up || '', onchange: async (e) => {
    j.follow_up = e.target.value || null;
    await api(`/api/jobs/${encodeURIComponent(j.id)}`, { method: 'PATCH', json: { follow_up: j.follow_up } }).catch((err) => toast(err.message, true));
  } });
  const notes = h('textarea', { rows: 3, placeholder: 'Recruiter name, next step, salary range they mentioned…', onchange: async (e) => {
    j.notes = e.target.value;
    await api(`/api/jobs/${encodeURIComponent(j.id)}`, { method: 'PATCH', json: { notes: j.notes } }).catch((err) => toast(err.message, true));
  } });
  notes.value = j.notes || '';
  const track = h('section', { class: 'd-section' }, h('h3', {}, 'Tracking'),
    h('div', { class: 'track-grid' }, h('label', {}, 'Stage', statusSel), h('label', {}, 'Follow up on', fu)),
    h('label', { class: 'field' }, 'Notes', notes));

  const descText = state.details.get(j.id);
  const desc = h('div', { class: 'desc clamped' }, descText === undefined ? 'Loading the description…' : descText || 'No description was included with this job. Open the posting to read it.');
  const more = h('button', { class: 'link-btn', onclick: () => { desc.classList.toggle('clamped'); more.textContent = desc.classList.contains('clamped') ? 'Show the full description' : 'Show less'; } }, 'Show the full description');
  const about = h('section', { class: 'd-section' }, h('h3', {}, 'About the job'), desc, descText && descText.length > 900 ? more : null);
  if (descText && descText.length <= 900) desc.classList.remove('clamped');

  box.append(head, ...(companyForm ? [companyForm] : []), match, track, about);
}

/* ---------------- pipeline ---------------- */
// Stage colors stay clear of the three lane colors (teal, orange, indigo).
const STAGES = [
  ['saved', 'Saved', '#d29b00'],
  ['applied', 'Applied', '#14213d'],
  ['interview', 'Interview', '#8b3fc4'],
  ['offer', 'Offer', '#15803d'],
  ['rejected', 'Closed', '#a7b1c2'],
];

function renderBoard() {
  const board = $('#board');
  board.replaceChildren();
  for (const [status, name, color] of STAGES) {
    const jobs = state.jobs.filter((j) => j.status === status)
      .sort((a, b) => (a.follow_up || '9999').localeCompare(b.follow_up || '9999') || Date.parse(b.applied_at || b.first_seen_at) - Date.parse(a.applied_at || a.first_seen_at));
    const col = h('div', { class: 'col', dataset: { status } },
      h('div', { class: 'col-head' }, h('span', { class: 'bar', style: `background:${color}` }), name, h('span', { class: 'n' }, jobs.length)));
    col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('drop'); });
    col.addEventListener('dragleave', () => col.classList.remove('drop'));
    col.addEventListener('drop', async (e) => {
      e.preventDefault();
      col.classList.remove('drop');
      const job = state.jobs.find((j) => j.id === e.dataTransfer.getData('text/plain'));
      if (job && job.status !== status) {
        await setStatus(job, status);
        renderBoard();
        toast(`Moved to ${name}.`, false, 2500);
      }
    });
    if (!jobs.length) col.append(h('div', { class: 'col-empty' }, status === 'saved' ? 'Star jobs in the list to keep them here.' : 'Nothing here yet.'));
    for (const j of jobs) {
      const due = j.follow_up && j.follow_up <= today();
      const card = h('div', { class: `card-mini ${j.area}`, draggable: 'true', tabindex: '0', title: 'Drag to another stage, or click to open',
        onclick: () => openFromBoard(j), onkeydown: (e) => { if (e.key === 'Enter') openFromBoard(j); } },
        h('div', { class: 't' }, j.title),
        h('div', { class: 'c' }, `${j.company}, ${j.area === 'remote' ? 'remote' : shortLoc(j.location)}`),
        j.applied_at && status !== 'saved' ? h('div', { class: 'c' }, `Applied ${ago(Date.parse(j.applied_at))}`) : null,
        j.follow_up ? h('div', { class: `due${due ? ' over' : ''}` }, icon('calendar'), due ? 'Follow up now' : `Follow up ${j.follow_up}`) : null);
      card.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', j.id));
      col.append(card);
    }
    board.append(col);
  }
}

function openFromBoard(j) {
  F.status.value = 'all';
  state.lane = 'all';
  $$('.lane').forEach((x) => x.classList.toggle('active', x.dataset.lane === 'all'));
  show('jobs');
  select(j.id);
}

/* ---------------- search runs ---------------- */
async function runSearch() {
  await api('/api/search/run', { method: 'POST' });
  pollRun(true);
}
$('#runBtn').addEventListener('click', runSearch);

let wasRunning = false;
let runTimer;
async function pollRun(force = false) {
  clearTimeout(runTimer);
  try {
    const st = await api('/api/search/status');
    state.lastRun = st.last;
    const text = $('#runText');
    $('#runBtn').disabled = st.running;
    text.classList.toggle('busy', st.running);
    if (st.running) text.textContent = 'Searching job sites…';
    else if (st.last) {
      const t = new Date(st.last.finishedAt);
      text.textContent = `Last search ${t.toLocaleDateString() === new Date().toLocaleDateString() ? 'today' : t.toLocaleDateString()} at ${t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}, ${st.last.newJobs} new`;
      text.title = st.explain.join('\n');
    } else text.textContent = 'No search yet';
    if ((wasRunning || force) && !st.running) {
      await loadJobs();
      if (wasRunning && st.last) toast(`Search finished: ${st.last.newJobs} new job${st.last.newJobs === 1 ? '' : 's'}.`);
    }
    if (state.view === 'jobs') renderBanners();
    wasRunning = st.running;
    runTimer = setTimeout(pollRun, st.running ? 2000 : 20000);
  } catch {
    runTimer = setTimeout(pollRun, 5000);
  }
}

/* ---------------- applications in progress ---------------- */
const appliedSeen = new Set();
async function pollApply() {
  try {
    const { sessions } = await api('/api/apply/status');
    for (const s of sessions) {
      if (s.applied && !appliedSeen.has(s.jobId)) {
        appliedSeen.add(s.jobId);
        const j = state.jobs.find((x) => x.id === s.jobId);
        if (j) { j.status = 'applied'; j.applied_at = j.applied_at || new Date().toISOString(); }
        toast(`Submitted${j ? `: ${j.title} at ${j.company}` : ''}. Moved to Applied.`);
        updateCounts();
        if (state.view === 'jobs') renderJobs();
        if (state.view === 'pipeline') renderBoard();
      }
    }
  } catch { /* the app is restarting */ }
  setTimeout(pollApply, 3000);
}

/* ---------------- keyboard ---------------- */
document.addEventListener('keydown', (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
  if (e.key === '/' && !typing) { e.preventDefault(); F.q.focus(); F.q.select(); return; }
  if (e.key === 'Escape') {
    if (typing) document.activeElement.blur();
    $('#detail').classList.remove('open');
    return;
  }
  if (typing || e.metaKey || e.ctrlKey || e.altKey || state.view !== 'jobs') return;
  const job = state.jobs.find((j) => j.id === state.selected);
  if (e.key === 'j' || e.key === 'ArrowDown') { e.preventDefault(); move(1); }
  else if (e.key === 'k' || e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
  else if (e.key === 's' && job) toggleSave(job);
  else if (e.key === 'x' && job) skip(job);
  else if (e.key === 'a' && job) { if (job.fillable) applyTo(job, $('#detail .btn-primary')); else window.open(job.apply_url || job.url, '_blank', 'noopener'); }
  else if (e.key === 'o' && job) window.open(job.url, '_blank', 'noopener');
});

/* ---------------- profile ---------------- */
const SECTION_FIELDS = {
  'sec-contact': ['firstName', 'lastName', 'email', 'phone', 'location'],
  'sec-links': ['linkedin'],
  'sec-work': ['currentCompany', 'currentTitle', 'yearsExperience', 'salaryExpectation', 'startDate'],
  'sec-questions': ['workAuthorized', 'needsSponsorship', 'willingToRelocate', 'openToHybrid', 'over18', 'backgroundCheckOk'],
  'sec-education': ['school', 'degree'],
  'sec-eeo': ['eeoGender', 'eeoRace', 'eeoHispanic', 'eeoVeteran', 'eeoDisability'],
  'sec-resume': ['resumeText'],
};
let profileFile = '';

function profileProgress() {
  const form = $('#profileForm');
  let filled = 0, total = 0;
  const done = {};
  for (const [sec, names] of Object.entries(SECTION_FIELDS)) {
    let ok = true;
    for (const n of names) {
      total++;
      if (form.elements[n]?.value.trim()) filled++;
      else ok = false;
    }
    if (sec === 'sec-resume') { total++; if (profileFile) filled++; else ok = false; }
    done[sec] = ok;
  }
  done['sec-saved'] = $$('.saved-row').length > 0;
  return { pct: Math.round((filled / total) * 100), done };
}

function renderProfileProgress() {
  const { pct, done } = profileProgress();
  $('#profilePct').textContent = `${pct}%`;
  $('#profileBar').style.width = `${pct}%`;
  const toc = $('#toc');
  toc.replaceChildren(...$$('#profileForm section.card').map((sec) =>
    h('a', { href: `#${sec.id}`, onclick: (e) => { e.preventDefault(); sec.scrollIntoView({ behavior: 'smooth', block: 'start' }); } },
      h('span', { class: `st${done[sec.id] ? ' done' : ''}` }), sec.dataset.title)));
}

async function loadProfile() {
  const { profile, missing } = await api('/api/profile');
  const form = $('#profileForm');
  for (const el of form.elements) if (el.name && typeof profile[el.name] === 'string') el.value = profile[el.name];
  profileFile = profile.resumeFile || '';
  $('#resumeName').replaceChildren(icon('briefcase'), profileFile || 'No file yet');
  $('#saved').replaceChildren();
  for (const a of profile.savedAnswers || []) addSavedRow(a.match, a.answer);
  state.profileMissing = missing;
  $('#navProfileDot').classList.toggle('hidden', !missing.length);
  $('#profileMsg').textContent = missing.length ? `Needed before applying: ${missing.join(', ')}` : '';
  renderProfileProgress();
}

function addSavedRow(match = '', answer = '') {
  const row = h('div', { class: 'saved-row' },
    h('input', { class: 'sMatch', placeholder: 'Question contains, e.g. clearance', value: match }),
    h('input', { class: 'sAnswer', placeholder: 'Your answer', value: answer }),
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Remove', title: 'Remove', onclick: () => { row.remove(); renderProfileProgress(); } }, icon('x')));
  $('#saved').append(row);
}
$('#addSaved').addEventListener('click', () => { addSavedRow(); renderProfileProgress(); });
$('#profileForm').addEventListener('input', () => renderProfileProgress());

$('#profileForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const body = {};
  for (const el of ev.target.elements) if (el.name) body[el.name] = el.value;
  body.savedAnswers = $$('.saved-row').map((r) => ({ match: $('.sMatch', r).value, answer: $('.sAnswer', r).value }));
  try {
    const { missing } = await api('/api/profile', { method: 'PUT', json: body });
    state.profileMissing = missing;
    $('#navProfileDot').classList.toggle('hidden', !missing.length);
    $('#profileMsg').textContent = missing.length ? `Saved. Still needed before applying: ${missing.join(', ')}` : 'Profile saved.';
    toast('Profile saved.', false, 2500);
  } catch (e) {
    toast(e.message, true);
  }
});

$('#resumeFile').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  if (!file) return;
  try {
    const { profile, missing } = await api(`/api/profile/resume?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file });
    profileFile = profile.resumeFile;
    $('#resumeName').replaceChildren(icon('briefcase'), profileFile);
    state.profileMissing = missing;
    renderProfileProgress();
    toast('Resume saved.', false, 2500);
  } catch (e) {
    toast(e.message, true);
  }
  ev.target.value = '';
});

/* ---------------- settings ---------------- */
const KEY_CARDS = [
  { title: 'JSearch', fields: [['JSEARCH_KEY', 'JSearch key']], text: 'Jobs from LinkedIn, Indeed, Glassdoor and more, through Google for Jobs. Free plan; the app uses it once a day.', link: ['Get a key on RapidAPI', 'https://rapidapi.com/letscrape-6bRBa3QguO5/api/jsearch'] },
  { title: 'Adzuna', fields: [['ADZUNA_APP_ID', 'App ID'], ['ADZUNA_APP_KEY', 'App key']], text: 'Many more job sites across the US, 50 jobs per request. Free.', link: ['Get a key', 'https://developer.adzuna.com'] },
  { title: 'Claude', fields: [['ANTHROPIC_API_KEY', 'Claude API key']], text: 'AI match scores with reasons, and draft answers for open questions on applications. Billed separately from a Claude subscription.', link: ['Get a key', 'https://platform.claude.com'] },
];

async function loadSettings() {
  const s = await api('/api/settings');
  state.keys = s.keys;
  renderKeys();
  const c = s.config;
  const rows = [
    ['Titles always included', c.titles.always.join(', ')],
    ['Titles included for software jobs', c.titles.ifSoftware.join(', ')],
    ['Location groups', [c.locations.groups.remote && 'Remote (US)', c.locations.groups.texas && 'Texas', c.locations.groups.otherUS && 'Other US'].filter(Boolean).join(', ')],
    ['Oldest job shown', `${c.maxAgeDays} days`],
    ['Daily search', c.dailyRunTime],
    ['JSearch asks for', c.jsearch.queries.join('; ')],
    ['Adzuna asks for', c.adzuna.queries.join('; ')],
    ['AI models', `${c.ai.scoreModel} for scores, ${c.ai.draftModel} for drafts`],
  ];
  $('#cfg').replaceChildren(...rows.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
  $('#dataDir').textContent = `Job database and assistant browser profile: ${s.dataDir}`;
}

function renderKeys() {
  const form = $('#keysForm');
  form.replaceChildren(
    ...KEY_CARDS.map((card) => {
      const on = card.fields.every(([k]) => state.keys[k]);
      return h('section', { class: 'key-card' },
        h('header', {}, h('h3', {}, card.title), h('span', { class: `key-state ${on ? 'on' : 'off'}` }, on ? icon('check') : null, on ? 'Connected' : 'Not set')),
        h('p', {}, card.text),
        card.fields.map(([k, label]) => h('label', {}, label, h('input', { name: k, type: 'password', placeholder: state.keys[k] ? 'Saved. Paste a new one to replace it.' : 'Paste it here', autocomplete: 'off' }))),
        h('a', { href: card.link[1], target: '_blank', rel: 'noopener' }, card.link[0]));
    }),
    h('div', { class: 'keys-actions' }, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save keys'), h('span', { class: 'hint-text', id: 'keysMsg' }, 'Keys are saved in the .env file on this computer only.')));
  $('#navSettingsDot').classList.toggle('hidden', Boolean(state.keys.JSEARCH_KEY || state.keys.ADZUNA_APP_ID));
}

$('#keysForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const body = {};
  for (const el of ev.target.elements) if (el.name && el.value.trim()) body[el.name] = el.value.trim();
  if (!Object.keys(body).length) { $('#keysMsg').textContent = 'Paste a key first.'; return; }
  try {
    const r = await api('/api/keys', { method: 'POST', json: body });
    state.keys = r.keys;
    renderKeys();
    toast('Keys saved. Click Search now to use them.');
  } catch (e) {
    toast(e.message, true);
  }
});

/* ---------------- start ---------------- */
hydrateIcons();
(async () => {
  try {
    const [{ missing }, settings] = await Promise.all([api('/api/profile'), api('/api/settings')]);
    state.profileMissing = missing;
    state.keys = settings.keys;
    $('#navProfileDot').classList.toggle('hidden', !missing.length);
    $('#navSettingsDot').classList.toggle('hidden', Boolean(settings.keys.JSEARCH_KEY || settings.keys.ADZUNA_APP_ID));
    const { profile } = await api('/api/profile');
    // Fill the hidden form once so the sidebar meter shows the real number.
    const form = $('#profileForm');
    for (const el of form.elements) if (el.name && typeof profile[el.name] === 'string') el.value = profile[el.name];
    profileFile = profile.resumeFile || '';
    for (const a of profile.savedAnswers || []) addSavedRow(a.match, a.answer);
    renderProfileProgress();
  } catch { /* shown again when the tabs open */ }
  await loadJobs();
  pollRun();
  pollApply();
})();
