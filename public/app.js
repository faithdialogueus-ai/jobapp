// Dashboard for the local Job Search app. Plain JS, no build step.
const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => Array.from(root.querySelectorAll(s));
const STATUSES = ['new', 'saved', 'applied', 'interview', 'offer', 'rejected', 'skipped'];

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { 'x-jobapp': '1', ...(opts.json !== undefined ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) },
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

function ago(iso) {
  if (!iso) return '';
  const d = (Date.now() - Date.parse(iso)) / 86400000;
  if (!isFinite(d)) return '';
  if (d < 1) return 'today';
  if (d < 2) return 'yesterday';
  return `${Math.floor(d)} days ago`;
}

/* ---------- tabs ---------- */
$$('.tab').forEach((b) => b.addEventListener('click', () => {
  $$('.tab').forEach((x) => x.classList.toggle('active', x === b));
  $$('.panel').forEach((p) => p.classList.toggle('hidden', p.id !== `tab-${b.dataset.tab}`));
  if (b.dataset.tab === 'profile') loadProfile();
  if (b.dataset.tab === 'settings') loadSettings();
  if (b.dataset.tab === 'jobs') loadJobs();
}));

/* ---------- jobs ---------- */
let searchTimer;
['#area', '#status', '#minScore'].forEach((s) => $(s).addEventListener('change', loadJobs));
$('#q').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(loadJobs, 250); });

async function loadJobs() {
  const params = new URLSearchParams({ status: $('#status').value, area: $('#area').value, minScore: $('#minScore').value, q: $('#q').value });
  const { jobs } = await api(`/api/jobs?${params}`);
  const list = $('#jobs');
  list.replaceChildren();
  if (!jobs.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'No jobs match these filters. Open "Last search report" above to see what the search found and why jobs were dropped.';
    list.append(empty);
    $('#report').open = true;
    return;
  }
  // Grouped: remote (US) first, then Texas, then the rest of the US (the server already sorts them this way).
  const GROUPS = [['remote', 'Remote (US)'], ['texas', 'Texas'], ['us', 'Other US']];
  for (const [area, name] of GROUPS) {
    const inGroup = jobs.filter((j) => j.area === area);
    if (!inGroup.length) continue;
    const box = document.createElement('details');
    box.className = 'group';
    box.open = true;
    const head = document.createElement('summary');
    head.append(Object.assign(document.createElement('span'), { textContent: name }), Object.assign(document.createElement('span'), { className: 'count', textContent: String(inGroup.length) }));
    box.append(head);
    for (const job of inGroup) box.append(renderJob(job));
    list.append(box);
  }
}

function renderJob(job) {
  const node = $('#jobTpl').content.firstElementChild.cloneNode(true);
  const score = job.ai_score ?? job.keyword_score;
  const sc = $('.score', node);
  sc.textContent = score;
  sc.classList.add(score >= 80 ? 'hi' : score >= 60 ? 'mid' : 'lo');
  const tag = document.createElement('small');
  tag.textContent = job.ai_score != null ? 'AI' : 'kw';
  sc.append(tag);
  if (job.status === 'applied') node.classList.add('applied');

  const title = $('.title', node);
  title.textContent = job.title;
  title.href = job.url;

  const meta = $('.meta', node);
  const badge = document.createElement('span');
  badge.className = `badge ${job.area}`;
  badge.textContent = job.area === 'remote' ? 'Remote' : `${job.area === 'texas' ? 'Texas' : 'US'}${job.workplace !== 'unknown' ? ' · ' + job.workplace : ''}`;
  meta.append(badge, `${job.company} · ${job.location}${job.salary ? ' · ' + job.salary : ''} · ${ago(job.posted_at || job.first_seen_at)} · via ${job.source}`);

  const ai = $('.ai', node);
  if (job.ai_reason) {
    const matches = safeList(job.ai_matches);
    const gaps = safeList(job.ai_gaps);
    ai.textContent = job.ai_reason + (matches.length ? ` Matches: ${matches.join(', ')}.` : '') + (gaps.length ? ` Gaps: ${gaps.join(', ')}.` : '');
  }

  const applyBtn = $('.apply', node);
  applyBtn.addEventListener('click', async () => {
    applyBtn.disabled = true;
    applyBtn.textContent = 'Opening…';
    toast('Opening the application in the assistant window… this takes a few seconds.', false, 15000);
    try {
      const r = await api(`/api/jobs/${encodeURIComponent(job.id)}/apply`, { method: 'POST' });
      toast(r.message, false, 15000);
    } catch (e) {
      toast(e.message, true, 12000);
      if (/My profile/.test(e.message)) $('[data-tab=profile]').click();
    } finally {
      applyBtn.disabled = false;
      applyBtn.textContent = 'Fill application';
    }
  });

  const sel = $('.statusSel', node);
  for (const s of STATUSES) {
    const o = document.createElement('option');
    o.value = s;
    o.textContent = s[0].toUpperCase() + s.slice(1);
    sel.append(o);
  }
  sel.value = job.status;
  sel.addEventListener('change', async () => {
    await api(`/api/jobs/${encodeURIComponent(job.id)}`, { method: 'PATCH', json: { status: sel.value } });
    node.classList.toggle('applied', sel.value === 'applied');
  });

  const fu = $('.followUp', node);
  fu.value = job.follow_up || '';
  fu.addEventListener('change', () => api(`/api/jobs/${encodeURIComponent(job.id)}`, { method: 'PATCH', json: { follow_up: fu.value || null } }));

  const notes = $('.notes', node);
  notes.value = job.notes || '';
  if (job.notes) $('.notesBox', node).open = true;
  notes.addEventListener('change', () => api(`/api/jobs/${encodeURIComponent(job.id)}`, { method: 'PATCH', json: { notes: notes.value } }));
  return node;
}

function safeList(s) {
  try { return JSON.parse(s || '[]'); } catch { return []; }
}

/* ---------- search runs ---------- */
let wasRunning = false;
async function refreshRun() {
  const st = await api('/api/search/status');
  $('#run').disabled = st.running;
  $('#run').textContent = st.running ? 'Searching…' : 'Search now';
  const last = st.last;
  $('#runline').textContent = st.running
    ? 'Searching job sites… new jobs appear when it finishes.'
    : last ? `Last search ${new Date(last.finishedAt).toLocaleString()}: ${last.newJobs} new, ${last.kept} matching. Runs daily while the app is open.` : 'No search yet.';
  const off = (name) => last?.sources?.some((x) => x.source === name && x.state === 'off');
  const hint = $('#sourceHint');
  if (last && off('jsearch')) {
    hint.replaceChildren(
      Object.assign(document.createElement('strong'), { textContent: 'Only company job boards were searched. ' }),
      'They have few QA jobs. Add a JSearch key on the Settings page to also get jobs from LinkedIn, Indeed and Glassdoor' +
        (off('adzuna') ? ', and an Adzuna key for more job sites.' : '.'),
    );
    hint.classList.remove('hidden');
  } else hint.classList.add('hidden');
  if (last) {
    $('#report').classList.remove('hidden');
    const ul = $('#reportLines');
    ul.replaceChildren(...st.explain.map((l) => Object.assign(document.createElement('li'), { textContent: l })));
    const nm = $('#nearMisses');
    nm.replaceChildren();
    if (last.nearMisses?.length) {
      const h = Object.assign(document.createElement('div'), { textContent: 'Close matches that were dropped:', className: 'muted' });
      const list = document.createElement('ul');
      for (const n of last.nearMisses.slice(0, 15)) list.append(Object.assign(document.createElement('li'), { textContent: `${n.title} at ${n.company} (${n.location}) — ${n.reason}` }));
      nm.append(h, list);
    }
  }
  if (wasRunning && !st.running) loadJobs();
  wasRunning = st.running;
  setTimeout(refreshRun, st.running ? 2000 : 15000);
}

$('#run').addEventListener('click', async () => {
  await api('/api/search/run', { method: 'POST' });
  wasRunning = true;
  refreshRun();
});

/* ---------- applications in progress ---------- */
const appliedSeen = new Set();
async function pollApply() {
  try {
    const { sessions } = await api('/api/apply/status');
    for (const s of sessions) {
      if (s.applied && !appliedSeen.has(s.jobId)) {
        appliedSeen.add(s.jobId);
        toast('Application submitted — marked as applied.');
        loadJobs();
      }
    }
  } catch { /* app restarting */ }
  setTimeout(pollApply, 3000);
}

/* ---------- profile ---------- */
async function loadProfile() {
  const { profile, missing } = await api('/api/profile');
  const form = $('#profileForm');
  for (const el of form.elements) {
    if (el.name && el.name in profile && typeof profile[el.name] === 'string') el.value = profile[el.name];
  }
  $('#resumeName').textContent = profile.resumeFile ? `Current file: ${profile.resumeFile}` : 'No file yet';
  renderSaved(profile.savedAnswers || []);
  $('#profileMsg').textContent = missing.length ? `Still needed before applying: ${missing.join(', ')}` : '';
  showProfileHint(missing);
}

function showProfileHint(missing) {
  const h = $('#profileHint');
  if (missing.length) {
    h.textContent = `Before "Fill application" works, add to My profile: ${missing.join(', ')}.`;
    h.classList.remove('hidden');
  } else h.classList.add('hidden');
}

function renderSaved(items) {
  const box = $('#saved');
  box.replaceChildren();
  for (const it of items) addSavedRow(it.match, it.answer);
}

function addSavedRow(match = '', answer = '') {
  const row = document.createElement('div');
  row.className = 'savedRow';
  const m = Object.assign(document.createElement('input'), { placeholder: 'Question contains… e.g. "clearance"', value: match });
  m.className = 'sMatch';
  const a = Object.assign(document.createElement('input'), { placeholder: 'Your answer', value: answer });
  a.className = 'sAnswer';
  const del = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Remove' });
  del.addEventListener('click', () => row.remove());
  row.append(m, a, del);
  $('#saved').append(row);
}
$('#addSaved').addEventListener('click', () => addSavedRow());

$('#profileForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const body = {};
  for (const el of ev.target.elements) if (el.name) body[el.name] = el.value;
  body.savedAnswers = $$('.savedRow').map((r) => ({ match: $('.sMatch', r).value, answer: $('.sAnswer', r).value }));
  try {
    const { missing } = await api('/api/profile', { method: 'PUT', json: body });
    $('#profileMsg').textContent = missing.length ? `Saved. Still needed before applying: ${missing.join(', ')}` : 'Saved ✓';
    showProfileHint(missing);
  } catch (e) {
    toast(e.message, true);
  }
});

$('#resumeFile').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  if (!file) return;
  try {
    const { profile, missing } = await api(`/api/profile/resume?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file });
    $('#resumeName').textContent = `Current file: ${profile.resumeFile}`;
    toast('Resume saved.');
    showProfileHint(missing);
  } catch (e) {
    toast(e.message, true);
  }
  ev.target.value = '';
});

/* ---------- settings ---------- */
async function loadSettings() {
  const s = await api('/api/settings');
  showKeys(s.keys);
  const c = s.config;
  const rows = [
    ['Titles (always)', c.titles.always.join(', ')],
    ['Titles (when the job is software testing)', c.titles.ifSoftware.join(', ')],
    ['Groups shown', [c.locations.groups.remote && 'Remote (US)', c.locations.groups.texas && 'Texas', c.locations.groups.otherUS && 'Other US'].filter(Boolean).join(', ')],
    ['JSearch queries', c.jsearch.queries.join(' · ')],
    ['Adzuna queries', c.adzuna.queries.join(' · ')],
    ['Maximum job age', `${c.maxAgeDays} days`],
    ['Daily search', c.dailyRunTime],
    ['Notify at score', `${c.notifyMinScore}+`],
    ['AI models', `${c.ai.scoreModel} (scores), ${c.ai.draftModel} (drafts)`],
    ['Assistant browser', c.browser],
  ];
  const box = $('#cfg');
  box.replaceChildren(...rows.map(([k, v]) => {
    const d = document.createElement('div');
    const b = Object.assign(document.createElement('strong'), { textContent: `${k}: ` });
    d.append(b, v);
    return d;
  }));
  $('#dataDir').textContent = `Database and assistant browser profile: ${s.dataDir}`;
}

function showKeys(keys) {
  for (const el of $$('.keystate')) {
    const on = keys[el.dataset.key];
    el.textContent = on ? '✓ saved' : 'not set';
    el.className = `keystate ${on ? 'on' : 'off'}`;
  }
}

$('#keysForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const body = {};
  for (const el of ev.target.elements) if (el.name && el.value.trim()) body[el.name] = el.value.trim();
  if (!Object.keys(body).length) {
    $('#keysMsg').textContent = 'Nothing to save — paste a key first.';
    return;
  }
  try {
    const r = await api('/api/keys', { method: 'POST', json: body });
    showKeys(r.keys);
    for (const el of ev.target.elements) if (el.name) el.value = '';
    $('#keysMsg').textContent = `Saved: ${r.saved.join(', ')}. Click "Search now" on the Jobs tab to use them.`;
  } catch (e) {
    $('#keysMsg').textContent = e.message;
  }
});

/* ---------- start ---------- */
loadJobs();
refreshRun();
pollApply();
api('/api/profile').then(({ missing }) => showProfileHint(missing)).catch(() => {});
