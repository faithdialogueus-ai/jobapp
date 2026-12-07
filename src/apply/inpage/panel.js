// Installed on every page the assistant's browser opens (top frame only).
// Shows a small panel: "Fill this page" before filling, and a summary after.
// It never submits anything; the panel has no submit button and the code never clicks one.
(() => {
  if (window.top !== window) return;
  if (window.__jobappPanelInstalled) return;
  window.__jobappPanelInstalled = true;

  const CSS = `
    :host { all: initial; }
    .box { position: fixed; top: 12px; right: 12px; z-index: 2147483647; width: 340px; max-height: 80vh; overflow: auto;
      font: 13px/1.45 -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: #0f172a; background: #fff;
      border: 1px solid #cbd5e1; border-radius: 10px; box-shadow: 0 8px 28px rgba(15,23,42,.18); }
    .head { display: flex; align-items: center; justify-content: space-between; padding: 10px 12px; background: #0f172a; color: #fff;
      border-radius: 10px 10px 0 0; font-weight: 600; }
    .head button { all: unset; cursor: pointer; color: #cbd5e1; padding: 0 4px; font-size: 16px; }
    .body { padding: 10px 12px 12px; }
    .warn { background: #fff7ed; border: 1px solid #fdba74; color: #7c2d12; border-radius: 8px; padding: 8px; margin: 8px 0; }
    .ok { background: #f0fdf4; border: 1px solid #86efac; color: #14532d; border-radius: 8px; padding: 8px; margin: 8px 0; }
    h4 { margin: 10px 0 4px; font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: #475569; }
    ul { margin: 0; padding-left: 18px; }
    li { margin: 2px 0; }
    li a { color: #1d4ed8; cursor: pointer; text-decoration: underline; }
    .dot { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 6px; vertical-align: -1px; }
    .g { background: #16a34a; } .y { background: #eab308; } .r { background: #dc2626; } .o { background: #ea580c; }
    .btn { all: unset; display: block; text-align: center; margin-top: 10px; padding: 8px; border-radius: 8px; background: #1d4ed8; color: #fff;
      cursor: pointer; font-weight: 600; }
    .btn[disabled] { opacity: .6; cursor: default; }
    .mini .body { display: none; }
    .muted { color: #64748b; font-size: 12px; }
  `;

  let host = null;
  let root = null;
  let minimized = false;
  let lastState = null;

  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    }
    for (const kid of kids) if (kid != null) e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return e;
  }

  function ensure() {
    if (host && document.documentElement.contains(host)) return;
    host = document.createElement('div');
    host.id = 'jobapp-panel';
    root = host.attachShadow({ mode: 'open' });
    document.documentElement.append(host);
  }

  function fillButton(label) {
    return el('button', {
      class: 'btn',
      onclick: (ev) => {
        ev.target.setAttribute('disabled', '');
        ev.target.textContent = 'Filling…';
        if (typeof window.jobappFill === 'function') window.jobappFill();
      },
    }, label);
  }

  function list(items, dotClass) {
    const ul = el('ul');
    for (const it of items) {
      ul.append(el('li', {}, el('span', { class: 'dot ' + dotClass }),
        el('a', { onclick: () => typeof window.jobappFocus === 'function' && window.jobappFocus(it.key) }, it.label || '(unlabeled field)'),
        it.why ? el('span', { class: 'muted' }, ' — ' + it.why) : null));
    }
    return ul;
  }

  window.__jobappRender = (state) => {
    lastState = state;
    if (!document.documentElement) return;
    ensure();
    root.replaceChildren();
    root.append(el('style', {}, CSS));
    const box = el('div', { class: 'box' + (minimized ? ' mini' : '') });
    box.append(el('div', { class: 'head' }, 'Job Search assistant',
      el('button', { title: 'Minimize', onclick: () => { minimized = !minimized; window.__jobappRender(lastState); } }, minimized ? '▢' : '–')));
    const body = el('div', { class: 'body' });

    if (!state) {
      body.append(el('div', {}, 'On an application form? The assistant fills it from your profile. It never clicks Submit.'));
      body.append(fillButton('Fill this page'));
    } else if (state.status === 'filling') {
      body.append(el('div', {}, 'Filling in the form…'));
    } else if (state.status === 'applied') {
      body.append(el('div', { class: 'ok' }, '✓ Looks submitted. Marked as "applied" in your dashboard.'));
    } else {
      if (!state.fieldCount) {
        body.append(el('div', { class: 'warn' }, 'This page shows the job, not the form yet. Click the site\'s Apply button (on Workday: Apply, then Apply Manually, and sign in if asked). When the form is on screen, press the button below.'));
      } else {
        body.append(el('div', {},
          el('span', { class: 'dot g' }), `${state.filled.length} filled from your profile`, el('br'),
          el('span', { class: 'dot y' }), `${state.ai.length} AI drafts — read and edit them`, el('br'),
          el('span', { class: 'dot r' }), `${state.needs.length} for you to fill`));
        if (state.ai.length) body.append(el('h4', {}, 'AI drafts'), list(state.ai, 'y'));
        if (state.needs.length) body.append(el('h4', {}, 'For you'), list(state.needs, 'r'));
        if (state.check.length) body.append(el('h4', {}, 'Double-check'), list(state.check, 'o'));
        if (state.note) body.append(el('div', { class: 'warn' }, state.note));
      }
      body.append(el('div', { class: 'warn' }, 'Nothing has been submitted. Check every field, then click Submit yourself.'));
      body.append(fillButton('Fill this page again'));
    }
    box.append(body);
    root.append(box);
  };

  const boot = () => { if (!host) window.__jobappRender(lastState); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
