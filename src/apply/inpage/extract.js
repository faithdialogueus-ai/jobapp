// Runs inside the application page (each frame). Finds form controls, tags each with
// data-jobapp-key, and describes them so the planner can decide what to fill.
// Plain JavaScript on purpose: it is sent to the browser as text.
(prefix) => {
  const W = window;
  W.__jobappN = W.__jobappN || 0;
  // One prefix per frame for its lifetime, so keys stay unique across frames and rescans.
  W.__jobappPrefix = W.__jobappPrefix || prefix;
  const keyFor = (el) => {
    if (!el.getAttribute('data-jobapp-key')) el.setAttribute('data-jobapp-key', W.__jobappPrefix + W.__jobappN++);
    return el.getAttribute('data-jobapp-key');
  };
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const textOf = (el) => norm(el ? el.innerText || el.textContent : '');
  const hasWord = (s) => /[a-z0-9]/i.test(String(s || '').replace(/[*✱]/g, ''));
  const cleanLabel = (s) => norm(String(s || '').replace(/[*✱]/g, ' ').replace(/\((required|optional)\)/gi, ' '));
  const looksRequired = (s) => /[*✱]|\(required\)/i.test(String(s || ''));
  const isShown = (el) => {
    if (!el || el.nodeType !== 1) return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const CONTROL = 'input:not([type=hidden]),select,textarea,button,[role=combobox],[role=radio],[role=checkbox]';
  const precedes = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  const STRONG = 'label,legend,[class*="label" i],[class*="question" i],[class*="heading" i],[class*="title" i]';
  const WEAK = 'h2,h3,h4,h5,h6,p,span,div,strong,b';

  // Closest text before `el` inside its nearest ancestors that holds no other controls.
  function nearbyText(el) {
    let a = el.parentElement;
    for (let depth = 0; a && depth < 6 && a !== document.body; depth++, a = a.parentElement) {
      for (const sel of [STRONG, WEAK]) {
        let best = '';
        for (const c of a.querySelectorAll(sel)) {
          if (c === el || c.contains(el) || el.contains(c)) continue;
          if (!precedes(c, el) || c.querySelector(CONTROL)) continue;
          const t = textOf(c);
          if (!hasWord(t) || t.length > 400) continue;
          best = t;
        }
        if (best) return best;
      }
    }
    return '';
  }

  function labelFor(el) {
    if (el.id) {
      const l = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      const t = l && textOf(l);
      if (t && hasWord(t)) return t;
    }
    const lb = el.getAttribute('aria-labelledby');
    if (lb) {
      const t = norm(lb.split(/\s+/).map((id) => textOf(document.getElementById(id))).join(' '));
      if (hasWord(t)) return t;
    }
    const al = el.getAttribute('aria-label');
    if (al && hasWord(al)) return al;
    const wrap = el.closest('label');
    if (wrap && hasWord(textOf(wrap))) return textOf(wrap);
    const near = nearbyText(el);
    if (near) return near;
    return el.getAttribute('placeholder') || el.getAttribute('name') || '';
  }

  function optionLabel(el) {
    if (el.id) {
      const l = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (l && hasWord(textOf(l))) return textOf(l);
    }
    const wrap = el.closest('label');
    if (wrap && hasWord(textOf(wrap))) return textOf(wrap);
    const al = el.getAttribute('aria-label');
    if (al) return al;
    const next = el.nextElementSibling;
    if (next && hasWord(textOf(next))) return textOf(next);
    if (el.parentElement && hasWord(textOf(el.parentElement))) return textOf(el.parentElement);
    return el.value || '';
  }

  function commonAncestor(els) {
    let a = els[0].parentElement;
    while (a && !els.every((e) => a.contains(e))) a = a.parentElement;
    return a || document.body;
  }

  function groupLabel(container, first) {
    const fs = first.closest('fieldset');
    if (fs) {
      const lg = fs.querySelector('legend');
      if (lg && hasWord(textOf(lg))) return textOf(lg);
    }
    const rg = first.closest('[role=radiogroup],[role=group]');
    if (rg) {
      const lb = rg.getAttribute('aria-labelledby');
      if (lb) {
        const t = norm(lb.split(/\s+/).map((id) => textOf(document.getElementById(id))).join(' '));
        if (hasWord(t)) return t;
      }
      const al = rg.getAttribute('aria-label');
      if (al && hasWord(al)) return al;
    }
    return nearbyText(container) || first.getAttribute('name') || '';
  }

  const fields = [];
  const done = new Set();
  const controls = Array.from(document.querySelectorAll('input,select,textarea')).filter((el) => !el.disabled);

  for (const el of controls) {
    if (done.has(el)) continue;
    done.add(el);
    const tag = el.tagName.toLowerCase();
    const type = (tag === 'input' ? el.getAttribute('type') || 'text' : tag).toLowerCase();
    if (['hidden', 'submit', 'button', 'reset', 'image', 'search', 'password'].includes(type)) continue;

    if (type === 'radio' || type === 'checkbox') {
      const group = el.name
        ? controls.filter((x) => (x.getAttribute('type') || '').toLowerCase() === type && x.name === el.name && x.form === el.form)
        : [el];
      group.forEach((g) => done.add(g));
      const shown = group.some((g) => isShown(g) || isShown(g.closest('label')) || isShown(g.parentElement));
      if (!shown) continue;
      if (type === 'checkbox' && group.length === 1) {
        const raw = labelFor(el);
        fields.push({
          key: keyFor(el), kind: 'checkbox', label: cleanLabel(raw), name: el.name, id: el.id,
          required: el.required || el.getAttribute('aria-required') === 'true' || looksRequired(raw), checked: el.checked,
        });
        continue;
      }
      const container = commonAncestor(group);
      const raw = groupLabel(container, el);
      fields.push({
        key: keyFor(container), kind: type === 'radio' ? 'radio' : 'checkboxes', label: cleanLabel(raw), name: el.name, id: el.id,
        required: group.some((g) => g.required || g.getAttribute('aria-required') === 'true') || looksRequired(raw),
        options: group.map((g) => ({ key: keyFor(g), label: norm(optionLabel(g)), value: g.value, checked: g.checked })),
      });
      continue;
    }

    if (type === 'file') {
      const raw = labelFor(el);
      fields.push({
        key: keyFor(el), kind: 'file', label: cleanLabel(raw), name: el.name, id: el.id,
        required: el.required || looksRequired(raw), hasFile: Boolean(el.files && el.files.length),
      });
      continue;
    }

    if (!isShown(el)) continue;
    const raw = labelFor(el);
    const base = {
      key: keyFor(el), label: cleanLabel(raw), name: el.name || '', id: el.id || '',
      required: el.required || el.getAttribute('aria-required') === 'true' || looksRequired(raw),
      autocomplete: el.getAttribute('autocomplete') || '', placeholder: el.getAttribute('placeholder') || '',
    };

    if (tag === 'select') {
      const opts = Array.from(el.options)
        .filter((o) => !(o.value === '' && /^(select|choose|--|please|$)/i.test(norm(o.text))))
        .map((o) => ({ label: norm(o.text), value: o.value, checked: o.selected && o.value !== '' }));
      fields.push({ ...base, kind: 'select', options: opts, value: opts.some((o) => o.checked) ? 'chosen' : '' });
      continue;
    }

    const role = (el.getAttribute('role') || '').toLowerCase();
    if (role === 'combobox' || el.getAttribute('aria-autocomplete') === 'list' || el.getAttribute('aria-haspopup') === 'listbox') {
      let shownValue = el.value || '';
      const box = el.closest('[class*="container" i],[class*="select" i]');
      const single = box && box.querySelector('[class*="single-value" i],[class*="singleValue" i],[class*="selected-value" i]');
      if (single) shownValue = textOf(single);
      fields.push({ ...base, kind: 'combobox', value: shownValue });
      continue;
    }

    const kind = tag === 'textarea' ? 'textarea' : ['email', 'tel', 'url', 'number', 'date'].includes(type) ? type : 'text';
    fields.push({ ...base, kind, value: el.value || '', maxLength: el.maxLength > 0 ? el.maxLength : undefined });
  }

  // Dropdowns built from a button and a pop-up list (Workday and others).
  for (const b of document.querySelectorAll('button[aria-haspopup="listbox"],[role=button][aria-haspopup="listbox"]')) {
    if (!isShown(b) || b.disabled) continue;
    const raw = labelFor(b);
    const shownText = textOf(b);
    fields.push({
      key: keyFor(b), kind: 'dropdown', label: cleanLabel(raw), name: b.getAttribute('name') || '', id: b.id || '',
      required: b.getAttribute('aria-required') === 'true' || looksRequired(raw),
      value: /^(select|choose|--|please)/i.test(shownText) ? '' : shownText,
    });
  }

  // Yes/No answered with buttons, and custom role="radio" widgets (Ashby and others).
  const clickable = Array.from(document.querySelectorAll('button,[role=radio]'))
    .filter((b) => isShown(b) && !b.closest('form[role=search]') && b.getAttribute('aria-haspopup') !== 'listbox');
  const groups = new Map();
  for (const b of clickable) {
    const isRadio = (b.getAttribute('role') || '').toLowerCase() === 'radio';
    const t = textOf(b);
    if (!isRadio && !/^(yes|no)$/i.test(t)) continue;
    const parent = isRadio ? b.closest('[role=radiogroup]') || b.parentElement : b.parentElement;
    if (!parent) continue;
    if (!groups.has(parent)) groups.set(parent, []);
    groups.get(parent).push(b);
  }
  for (const [parent, items] of groups) {
    if (items.length < 2) continue;
    const raw = nearbyText(parent);
    fields.push({
      key: keyFor(parent), kind: 'buttons', label: cleanLabel(raw), required: looksRequired(raw),
      options: items.map((b) => ({
        key: keyFor(b), label: textOf(b) || b.getAttribute('aria-label') || '',
        checked: b.getAttribute('aria-pressed') === 'true' || b.getAttribute('aria-checked') === 'true' || /\b(selected|active|checked)\b/i.test(b.className),
      })),
    });
  }
  return fields;
}
