// The preview: a table with the tool's column highlighted (and its first column held in place, if pinned), or the same rows
// as cards; optional summaries above the columns; find, full screen, and any row opened in full.
// Dates are shown the friendly way (7 Jul 2026) here only: downloads keep them as they are.
import { UI, icon } from './tools.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const num = (x) => Number(x).toLocaleString('en-IN');
const ui = (name, cls) => icon(UI[name], cls);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const TYPE_NAMES = { integer: 'Whole number', decimal: 'Number', text: 'Text', date: 'Date', datetime: 'Date and time', boolean: 'Yes / no', empty: 'Empty' };
const CARD_FIELDS = 8; // more columns than this: the rest are a tap away
const BLOCK = 20;        // rows in one <tbody>
const PREFS = 'gg.preview';

export const prefs = { cards: false, summary: false, pin: false };
try { Object.assign(prefs, JSON.parse(localStorage.getItem(PREFS)) || {}); } catch { /* private mode */ }
function savePrefs() { try { localStorage.setItem(PREFS, JSON.stringify(prefs)); } catch { /* private mode */ } }

// ------------------------------------------------------------------------------------------ values

/** "2026-07-07" -> "7 Jul 2026", "2026-07-07T10:30:00" -> "7 Jul 2026, 10:30"; anything else as it is. */
export function friendlyDate(v) {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d:\d\d)(?::(\d\d(?:\.\d+)?))?)?$/.exec(v);
  if (!m || !MONTHS[m[2] - 1]) return v;
  const time = m[4] ? `, ${m[4]}${m[5] && Number(m[5]) ? `:${m[5]}` : ''}` : '';
  return `${Number(m[3])} ${MONTHS[m[2] - 1]} ${m[1]}${time}`;
}

/** A value as the preview shows it (null stays null). */
function shown(v, type, decimals) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (type === 'decimal' && decimals !== null && typeof v === 'number') return v.toFixed(decimals);
  if ((type === 'date' || type === 'datetime') && typeof v === 'string') return friendlyDate(v);
  return String(v);
}
/** The value as it is in the file, for the tooltip and for copying. */
const raw = (v, type, decimals) => (v === null || v === undefined ? '' : type === 'date' || type === 'datetime' ? String(v) : shown(v, type, decimals));
const BLANK = '<span class="pv-blank">blank</span>';
const isNum = (type) => type === 'integer' || type === 'decimal';

// ------------------------------------------------------------------------------------------ which column matters

/** The columns a step works on (or makes), most important first; [] when it's about whole rows. */
export function focusColumns(step, columns, before = []) {
  if (!step) return [];
  const names = columns.map((c) => c.name);
  const cond = (list) => (list || []).map((c) => c.column);
  const list = {
    sort_rows: () => step.by.map((k) => k.column),
    filter_rows: () => cond(step.conditions),
    select_rows: () => [step.order_by, ...cond(step.conditions)],
    update_rows: () => [step.column, ...cond(step.conditions)],
    replace_values: () => step.columns, change_case: () => step.columns, trim: () => step.columns, fill_blanks: () => step.columns,
    remove_blank_rows: () => step.columns,
    remove_duplicates: () => (step.action === 'mark' ? [step.mark_column || 'Duplicate'] : step.columns),
    change_type: () => Object.keys(step.columns || {}),
    rename_columns: () => Object.values(step.mapping || {}),
    split_column: () => names.filter((n) => !before.includes(n)),
    add_column: () => [step.name],
    merge: () => names.filter((n) => !before.includes(n)),
    stack: () => [step.source_column],
  }[step.op];
  const found = [...new Set((list ? list() : null) || [])].filter((n) => names.includes(n));
  return found.length < names.length ? found : []; // every column: nothing stands out
}

// ------------------------------------------------------------------------------------------ drawing

function summaryCell(s) {
  if (!s) return '<span class="pv-sum pv-sum-wait"></span>';
  const filled = s.rows - s.blanks;
  let art;
  if (s.bars.length > 1) {
    const top = Math.max(...s.bars);
    const w = 64 / s.bars.length;
    art = s.bars.map((v, i) => { const h = v ? Math.max(2, (22 * v) / top) : 0; return `<rect x="${(i * w).toFixed(2)}" y="${(24 - h).toFixed(2)}" width="${(w - 2).toFixed(2)}" height="${h.toFixed(2)}" rx="1.5"/>`; }).join('');
  } else {
    const w = s.rows ? (64 * filled) / s.rows : 0;
    art = `<rect class="pv-gap" y="9" width="64" height="8" rx="4"/><rect y="9" width="${w.toFixed(2)}" height="8" rx="4"/>`;
  }
  const ranged = s.min !== null && s.max !== null;
  const lo = shown(s.min, s.type, null); const hi = shown(s.max, s.type, null);
  const fact = !filled ? 'nothing here' : ranged ? (lo === hi ? `all ${lo}` : `${lo} to ${hi}`)
    : s.distinct === 1 ? 'all the same' : s.distinct === filled ? 'all different' : `${num(s.distinct)} different`;
  return `<span class="pv-sum"><svg viewBox="0 0 64 24" width="64" height="24" aria-hidden="true">${art}</svg><span>${esc(fact)}</span>${
    s.blanks ? `<span class="pv-sum-blank">${num(s.blanks)} blank</span>` : '<span class="pv-sum-ok">no blanks</span>'}</span>`;
}

/**
 * The rows as a table. opts: decimals (pivots: 2), focus (column names), sort ({ column: descending }),
 * summary (stats per column, null while they load, undefined when off), types (show each column's type).
 */
export function tableHtml(pv, { decimals = null, focus = [], sort = {}, summary, types = false } = {}) {
  if (!pv.columns.length) return '<p class="empty">No columns left.</p>';
  const cols = pv.columns.map((c, i) => {
    // Numbers line up on the decimal point: pad the shorter ones with digits nobody sees.
    let places = 0;
    if (c.type === 'decimal') for (const r of pv.rows) if (r[i] !== null) { const p = (shown(r[i], c.type, decimals).split('.')[1] || '').length; if (p > places) places = p; }
    return { ...c, cls: `${isNum(c.type) && i ? ' num' : ''}${focus.includes(c.name) ? ' on' : ''}`, places: places <= 4 && i ? places : 0 };
  });
  const head = cols.map((c, i) => {
    const arrow = c.name in sort ? `<svg class="pv-arrow${sort[c.name] ? ' down' : ''}" viewBox="0 0 10 12" width="10" height="12" role="img" aria-label="${sort[c.name] ? 'sorted high to low' : 'sorted low to high'}"><path d="M5 11V2M1.5 5 5 1.5 8.5 5"/></svg>` : '';
    return `<th scope="col" class="${c.cls.trim()}" title="${esc(c.name)} (${esc(TYPE_NAMES[c.type] || c.type)})"><span class="pv-name">${esc(c.name)}${arrow}</span>${
      types ? `<small>${esc(TYPE_NAMES[c.type] || c.type)}</small>` : ''}${summary !== undefined ? summaryCell(summary && summary[i]) : ''}</th>`;
  }).join('');
  const cell = (v, c) => {
    if (v === null) return BLANK;
    const s = shown(v, c.type, decimals);
    if (!c.places) return esc(s);
    const short = c.places - (s.split('.')[1] || '').length;
    return short > 0 ? `${esc(s)}<i aria-hidden="true">${s.includes('.') ? '' : '.'}${'0'.repeat(short)}</i>` : esc(s);
  };
  const row = (r, k) => `<tr data-row="${k}">${r.map((v, i) => {
    const t = v === null ? '' : ` title="${esc(raw(v, cols[i].type, decimals))}"`;
    return i ? `<td class="${cols[i].cls.trim()}"${t}>${cell(v, cols[i])}</td>` : `<th scope="row" class="${cols[i].cls.trim()}"${t}>${cell(v, cols[i])}</th>`;
  }).join('')}</tr>`;
  // In blocks of rows: a pinned first column is only held in place in the blocks near the screen (wireRows),
  // because a browser keeping a thousand cells in place scrolls badly.
  let body = '';
  for (let k = 0; k < pv.rows.length; k += BLOCK) body += `<tbody${k ? '' : ' class="near"'}>${pv.rows.slice(k, k + BLOCK).map((r, n) => row(r, k + n)).join('')}</tbody>`;
  if (!body) body = `<tbody><tr><td class="empty" colspan="${pv.columns.length}">No rows match.</td></tr></tbody>`;
  return `<table class="pv-table"><thead><tr>${head}</tr></thead>${body}</table>`;
}

/** The same rows, one card each. */
export function cardsHtml(pv, { decimals = null, focus = [] } = {}) {
  if (!pv.columns.length) return '<p class="empty">No columns left.</p>';
  if (!pv.rows.length) return '<p class="empty">No rows match.</p>';
  const star = pv.columns.findIndex((c, i) => i && c.name === focus[0]);
  const rest = pv.columns.map((_, i) => i).filter((i) => i && i !== star);
  const val = (r, i) => (r[i] === null ? BLANK : esc(shown(r[i], pv.columns[i].type, decimals)));
  return `<div class="pv-cards">${pv.rows.map((r, k) => `<article class="pv-card" data-row="${k}">
    <header><span class="pv-card-title"><small>${esc(pv.columns[0].name)}</small> ${val(r, 0)}</span>${
  star > 0 ? `<span class="pv-card-star"><small>${esc(pv.columns[star].name)}</small> ${val(r, star)}</span>` : ''}</header>
    <dl>${rest.slice(0, CARD_FIELDS).map((i) => `<div><dt>${esc(pv.columns[i].name)}</dt><dd>${val(r, i)}</dd></div>`).join('')}</dl>${
  rest.length > CARD_FIELDS ? `<span class="pv-card-more">${rest.length - CARD_FIELDS} more columns</span>` : ''}</article>`).join('')}</div>`;
}

// ------------------------------------------------------------------------------------------ dialogs (Back closes them)

const open = []; // dialogs on screen, innermost last; each holds one step of browser history
let skipPop = 0;
window.addEventListener('popstate', () => {
  if (skipPop) { skipPop -= 1; return; }
  const dlg = open.pop();
  if (dlg) { dlg.dataset.popped = '1'; dlg.close(); }
});
function showDialog(dlg, onClose) {
  document.body.append(dlg);
  history.pushState({ ggDialog: open.length + 1 }, '');
  open.push(dlg);
  dlg.addEventListener('close', () => {
    if (!dlg.dataset.popped) { open.splice(open.indexOf(dlg), 1); skipPop += 1; history.back(); }
    onClose?.();
    dlg.remove();
  }, { once: true });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }); // a tap outside
  dlg.showModal();
}

/** One row in full: every column under the other, with the rows before and after a tap away. */
function openRow(pv, at, { decimals = null, focus = [] } = {}) {
  let k = at;
  const dlg = document.createElement('dialog');
  dlg.className = 'pv-row';
  dlg.setAttribute('aria-labelledby', 'pv-row-title');
  dlg.innerHTML = `<header><h2 id="pv-row-title" aria-live="polite"></h2>
      <button type="button" class="icon-btn" data-go="-1" aria-label="Previous row">${ui('back')}</button>
      <button type="button" class="icon-btn pv-flip" data-go="1" aria-label="Next row">${ui('back')}</button>
      <button type="button" class="icon-btn" data-shut aria-label="Close">${ui('close')}</button></header>
    <dl></dl>
    <button type="button" class="btn btn-secondary btn-block" data-copy>${ui('copy')} <span>Copy this row</span></button>`;
  const draw = () => {
    const r = pv.rows[k];
    $('h2', dlg).innerHTML = `Row ${num(pv.offset + k + 1)} <small>of ${num(pv.total_rows)}</small>`;
    $('dl', dlg).innerHTML = pv.columns.map((c, i) => `<div class="${focus.includes(c.name) ? 'on' : ''}"><dt>${esc(c.name)}</dt><dd>${r[i] === null ? BLANK : esc(shown(r[i], c.type, decimals))}</dd></div>`).join('');
    $('[data-go="-1"]', dlg).disabled = k === 0;
    $('[data-go="1"]', dlg).disabled = k === pv.rows.length - 1;
    $('[data-copy] span', dlg).textContent = 'Copy this row';
  };
  const go = (d) => { if (pv.rows[k + d]) { k += d; draw(); } };
  dlg.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.go) go(Number(b.dataset.go));
    else if ('shut' in b.dataset) dlg.close();
    else {
      const text = pv.columns.map((c, i) => `${c.name}: ${raw(pv.rows[k][i], c.type, decimals)}`).join('\n');
      let ok = true;
      try { await navigator.clipboard.writeText(text); } catch { ok = false; }
      $('span', b).textContent = ok ? 'Copied' : "Couldn't copy. Press and hold the text instead.";
    }
  });
  dlg.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (d) { e.preventDefault(); go(d); }
  });
  draw();
  showDialog(dlg);
}

// ------------------------------------------------------------------------------------------ a preview on the page

/** The buttons above the preview. */
export function toolbarHtml() {
  return `<div class="pv-tools" id="pv-tools">
    <div class="seg pv-seg" role="group" aria-label="Show rows as">
      <button type="button" data-pv="table" aria-pressed="${!prefs.cards}">Table</button>
      <button type="button" data-pv="cards" aria-pressed="${prefs.cards}">Cards</button></div>
    <button type="button" class="icon-btn" data-pv="pin" aria-pressed="${prefs.pin}" aria-label="Pin the first column" title="Pin the first column">${ui('pin')}</button>
    <button type="button" class="icon-btn" data-pv="summary" aria-pressed="${prefs.summary}" aria-label="Column summaries" title="Column summaries">${ui('stats')}</button>
    <button type="button" class="icon-btn" data-pv="find" aria-expanded="false" aria-controls="pv-find" aria-label="Find in the preview" title="Find in the preview">${ui('search')}</button>
    <button type="button" class="icon-btn" data-pv="full" aria-label="Full screen" title="Full screen">${ui('expand')}</button></div>
  <div class="pv-find" id="pv-find" hidden>
    <input class="input" type="search" id="pv-q" placeholder="Find in these rows" aria-label="Find in these rows" autocomplete="off" enterkeyhint="search">
    <span id="pv-found" aria-live="polite"></span>
    <button type="button" class="icon-btn" data-pv="next" aria-label="Next match" disabled>${ui('down')}</button></div>`;
}

/**
 * Wire a scrolling box that shows rows. `foot` (optional) says which columns are on screen.
 * Returns { draw(pv, opts), clear() }; draw again whenever the rows, the look or the summaries change.
 */
export function wireRows(box, foot = null) {
  let pv = null; let opts = {}; let lastFocus = null; let look = null; let queued = false;
  let places = null; let drawn = -1; // each header's [left, width] in the table, measured once per drawing
  const near = 'IntersectionObserver' in window
    ? new IntersectionObserver((list) => list.forEach((e) => e.target.classList.toggle('near', e.isIntersecting)), { root: box, rootMargin: '250px 0px' }) : null;
  const measure = () => {
    places = pv?.rows.length ? [...box.querySelectorAll('.pv-table thead th')].map((h) => [h.offsetLeft, h.offsetWidth]) : [];
    if (places.length) places[0][0] = 0; // (held in place: its offset moves)
    drawn = -1;
    sync();
  };
  function sync() { // which columns are on screen
    queued = false;
    if (!foot || !places || drawn === box.scrollLeft) return; // up and down changes nothing here
    foot.hidden = !places.length;
    const width = box.clientWidth;
    if (!places.length || !width) return;
    drawn = box.scrollLeft;
    if (box.scrollWidth <= width + 2) { foot.innerHTML = `<span>${matchMedia('(hover: hover)').matches ? 'Click' : 'Tap'} a row to see it in full</span>`; return; }
    const on = places.map(([l, w], i) => { const mid = l + w / 2 - drawn; return prefs.pin ? !i || (mid > places[0][1] && mid < width) : mid > 0 && mid < width; });
    const first = on.indexOf(true, prefs.pin ? 1 : 0); const last = on.lastIndexOf(true); const n = places.length;
    const from = prefs.pin && first === 1 ? 0 : Math.max(0, first);
    const text = last <= from ? `Column ${num(from + 1)} of ${num(n)}` : `Columns ${num(from + 1)} to ${num(last + 1)} of ${num(n)}`;
    const html = `<span>${text}</span>${n <= 14 ? `<svg aria-hidden="true" viewBox="0 0 ${n * 16} 6" width="${n * 16}" height="6">${on.map((o, i) => `<rect class="${o ? 'on' : ''}" x="${i * 16}" width="12" height="6" rx="3"/>`).join('')}</svg>` : ''}`;
    if (foot.innerHTML !== html) foot.innerHTML = html;
  }
  const later = () => { if (!queued) { queued = true; requestAnimationFrame(sync); } };
  box.addEventListener('scroll', later, { passive: true });
  if ('ResizeObserver' in window) new ResizeObserver(() => { if (pv) measure(); }).observe(box);
  box.addEventListener('click', (e) => {
    const row = e.target.closest('[data-row]');
    if (!row || !pv || String(getSelection()).trim()) return; // selecting text isn't a tap
    openRow(pv, Number(row.dataset.row), opts);
  });
  box.addEventListener('keydown', (e) => { // Enter: the first row on screen, in full
    if (e.key !== 'Enter' || e.target !== box || !pv?.rows.length) return;
    const top = box.getBoundingClientRect().top + ($('thead', box)?.offsetHeight || 0);
    const row = [...box.querySelectorAll('[data-row]')].find((r) => r.getBoundingClientRect().bottom > top + 4);
    if (row) openRow(pv, Number(row.dataset.row), opts);
  });
  const focusAt = () => pv?.columns.findIndex((c) => c.name === opts.focus?.[0]) ?? -1;
  function focusOnScreen() { // is the tool's column at least partly in view?
    const at = !opts.cards && places?.[focusAt()];
    return Boolean(at) && at[0] + at[1] > box.scrollLeft && at[0] < box.scrollLeft + box.clientWidth;
  }
  function align() { // bring the tool's column into view, stopping at a column's edge
    const heads = [...box.querySelectorAll('.pv-table thead th')];
    const t = focusAt();
    if (t < 1 || !heads[t]) return;
    const pin = prefs.pin ? heads[0].offsetWidth : 0;
    const right = heads[t].offsetLeft + heads[t].offsetWidth;
    if (box.scrollLeft + box.clientWidth >= right && heads[t].offsetLeft >= box.scrollLeft + pin && !box.scrollLeft) return; // fits as it is
    let from = t; // as many columns before it as fit
    while (from > (prefs.pin ? 1 : 0) && right - heads[from - 1].offsetLeft + pin <= box.clientWidth) from -= 1;
    box.scrollLeft = heads[from].offsetLeft - pin;
  }
  return {
    draw(next, o = {}) {
      const seen = focusOnScreen(); // before the rows change
      pv = next; opts = o;
      box.innerHTML = o.cards ? cardsHtml(pv, o) : tableHtml(pv, o);
      box.classList.toggle('as-cards', Boolean(o.cards));
      near?.disconnect();
      box.classList.toggle('pinned', prefs.pin);
      if (prefs.pin) box.querySelectorAll('.pv-table tbody').forEach((b) => (near ? near.observe(b) : b.classList.add('near')));
      const target = o.focus?.[0] ?? null;
      const now = JSON.stringify([prefs.pin, prefs.summary]); // these change how much room there is
      if (!o.cards && target && (target !== lastFocus || (now !== look && seen))) align();
      look = now;
      lastFocus = target;
      measure();
    },
    /** Fill in the column summaries once they arrive (the rows stay where they are). */
    fill(stats) { const seen = focusOnScreen(); box.querySelectorAll('.pv-table thead .pv-sum-wait').forEach((el, i) => { el.outerHTML = summaryCell(stats[i]) || ''; }); if (seen) align(); measure(); },
    clear() { pv = null; places = null; lastFocus = null; if (foot) foot.hidden = true; },
  };
}

/** Find: marks every cell that holds the text in the rows on screen; Enter or the arrow goes to the next one. */
export function wireFind(section, box) {
  const bar = $('#pv-find', section); const q = $('#pv-q', section); const found = $('#pv-found', section); const next = $('[data-pv="next"]', section);
  let hits = []; let at = -1;
  const go = () => {
    if (!hits.length) return;
    hits[at]?.classList.remove('hit-now');
    at = (at + 1) % hits.length;
    const el = hits[at];
    el.classList.add('hit-now');
    const pin = prefs.pin && el.tagName === 'TD' ? $('.pv-table tbody th', box)?.offsetWidth || 0 : 0;
    const a = box.getBoundingClientRect(); const r = el.getBoundingClientRect();
    if (r.top < a.top + 60 || r.bottom > a.bottom) box.scrollTop += r.top - a.top - a.height / 2;
    if (r.left < a.left + pin || r.right > a.right) box.scrollLeft += r.left - a.left - pin - 12;
    found.textContent = `${num(at + 1)} of ${num(hits.length)}`;
  };
  const run = () => {
    box.querySelectorAll('.hit').forEach((el) => el.classList.remove('hit', 'hit-now'));
    const text = bar.hidden ? '' : q.value.trim().toLowerCase();
    hits = text ? [...box.querySelectorAll('tbody [title], .pv-card-title, .pv-card-star, .pv-card dd')].filter((el) => {
      const seen = el.cloneNode(true); seen.querySelectorAll('i, small, .pv-blank').forEach((x) => x.remove());
      return seen.textContent.toLowerCase().includes(text) || (el.title || '').toLowerCase().includes(text);
    }) : [];
    hits.forEach((el) => el.classList.add('hit'));
    at = -1;
    next.disabled = !hits.length;
    found.textContent = !text ? '' : hits.length ? '' : 'Not in these rows';
    if (hits.length) go();
  };
  q.addEventListener('input', run);
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); go(); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); toggle(false); $('[data-pv="find"]', section).focus(); }
  });
  next.addEventListener('click', go);
  function toggle(on = bar.hidden) {
    bar.hidden = !on;
    $('[data-pv="find"]', section).setAttribute('aria-expanded', String(on));
    if (on) q.focus(); else q.value = '';
    run();
  }
  return { run, toggle };
}

/** The whole preview on the full screen; closing puts it back where it was. */
export function fullScreen(section, box) {
  const btn = $('[data-pv="full"]', section);
  if (section.closest('dialog')) { section.closest('dialog').close(); return; }
  const dlg = document.createElement('dialog');
  dlg.className = 'pv-full';
  dlg.setAttribute('aria-labelledby', 'pv-title');
  const mark = document.createComment('preview');
  const at = [box.scrollLeft, box.scrollTop];
  section.replaceWith(mark);
  dlg.append(section);
  const say = (full) => { const label = full ? 'Close full screen' : 'Full screen'; btn.setAttribute('aria-label', label); btn.title = label; btn.innerHTML = ui(full ? 'close' : 'expand'); };
  say(true);
  showDialog(dlg, () => {
    const back = [box.scrollLeft, box.scrollTop];
    say(false);
    if (mark.isConnected) { mark.replaceWith(section); [box.scrollLeft, box.scrollTop] = back; btn.focus({ preventScroll: true }); }
  });
  [box.scrollLeft, box.scrollTop] = at;
}

/** A tap on Table, Cards or summaries: remember it. Returns what was pressed. */
export function setLook(section, what) {
  if (what === 'summary' || what === 'pin') prefs[what] = !prefs[what]; else prefs.cards = what === 'cards';
  savePrefs();
  $('[data-pv="table"]', section).setAttribute('aria-pressed', String(!prefs.cards));
  $('[data-pv="cards"]', section).setAttribute('aria-pressed', String(prefs.cards));
  ['pin', 'summary'].forEach((k) => { // for the table only
    const b = $(`[data-pv="${k}"]`, section);
    b.setAttribute('aria-pressed', String(prefs[k]));
    b.hidden = prefs.cards;
  });
}
