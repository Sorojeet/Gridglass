import {
  AGG_FUNCS, CATS, FORMATS, JOINS, NO_VALUE_OPS, OPERATORS, PAGE, TOOL, TOOLS, TYPES, UI, defaults, icon, incomplete, suggestFor,
  toDraft, toStep,
} from './tools.js';
import { hrefFor, searchTools } from './search.js';
import { focusColumns, fullScreen, prefs, setLook, toolbarHtml, wireFind, wireRows } from './preview.js';
import { initRating, noteSuccess, openRating } from './rate.js';
import { native, nativeReady, nativeTheme, receiveFiles, saveOnPhone, shareFromPhone } from './native.js';
import { LocalError, enableLocal, openOnPhone, restoreIds, routeApi, routeExport } from './local/shim.js';
import { DEFAULT_OPTIONS, MAX_CATEGORIES, PALETTES, arrange, chartData, chartSVG, labelParts, saveChart, themeColors } from './chart.js';

const API = '/api/v1';
const desktop = window.matchMedia('(min-width: 1024px)');
// Quick preview: 50 rows on phones, 200 on desktop. "Show all rows" pages through up to 10k, 1,000 at a time.
const previewRows = () => (state.browse.all || state.tool?.bigPreview ? config.page_rows : desktop.matches ? 200 : 50);
const $ = (s, el = document) => el.querySelector(s);
const view = $('#view');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const num = (x) => Number(x).toLocaleString('en-IN');
const plural = (k, w) => `${num(k)} ${w}${k === 1 ? '' : 's'}`;
const ui = (name, cls) => icon(UI[name], cls);

const VERSION = document.documentElement.dataset.version ?? '';

/* ---------------------------------------------------------------- press feedback
   A ripple from the point pressed and a small spring, on buttons, links styled as buttons, chips and
   tool cards. It starts on pointerdown, so it shows even when a tap opens the file picker at once. */
const PRESSABLE = '.btn, .icon-btn, .top-link, .tool-card, .chip, .seg button';
const calm = matchMedia('(prefers-reduced-motion: reduce)');
function press(el, x, y) {
  if (calm.matches || el.disabled || el.getAttribute('aria-disabled') === 'true') return;
  const r = el.getBoundingClientRect();
  const px = (x ?? r.left + r.width / 2) - r.left;
  const py = (y ?? r.top + r.height / 2) - r.top;
  const size = 2 * Math.hypot(Math.max(px, r.width - px), Math.max(py, r.height - py)); // just reaches the far corner
  if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
  // <i>, put first: code that edits a button's label (its last child, its spans) never meets the ripple
  const box = document.createElement('i'); // clips the ripple to the button's shape
  box.className = 'ripple-box';
  box.setAttribute('aria-hidden', 'true');
  const dot = document.createElement('i');
  dot.className = 'ripple';
  dot.style.cssText = `width:${size}px;height:${size}px;left:${px - size / 2}px;top:${py - size / 2}px`;
  box.append(dot);
  el.prepend(box);
  dot.addEventListener('animationend', () => box.remove(), { once: true });
  setTimeout(() => box.remove(), 1200); // in case the animation never ends (tab hidden by a picker)
  // the spring runs on its own, so it never restarts the control's entrance animation
  el.getAnimations?.().forEach((a) => { if (a.id === 'press') a.cancel(); });
  el.animate?.([{ transform: 'scale(1)' }, { transform: 'scale(0.95)', offset: 0.35 }, { transform: 'scale(1)' }],
    { duration: 320, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1.2)', composite: 'add', id: 'press' });
}
document.addEventListener('pointerdown', (e) => {
  const el = e.button === 0 && e.target.closest(PRESSABLE);
  if (el) press(el, e.clientX, e.clientY);
}, { passive: true });
document.addEventListener('keydown', (e) => {
  if (e.repeat || (e.key !== 'Enter' && e.key !== ' ')) return;
  const el = e.target.closest?.(PRESSABLE);
  if (el && el === e.target) press(el);
});
const config = { max_upload_mb: 100, retention_minutes: 60, page_rows: 1000, browse_max_rows: 10000 };
const state = {
  file: null,      // server metadata of the current upload (id, filename, steps …)
  cols: [],        // column stats after the saved steps
  tool: null,
  stage: 'upload', // upload | options | done
  draft: {},
  before: 0,       // rows before the step being designed
  result: null,    // { before, after, op } after applying
  previewOk: false,
  browse: { all: false, page: 0 }, // paged "show all rows" mode in the preview
  values: {},      // column -> distinct values for the filter dropdown
  editIndex: null, // editing saved step n (null = adding a new step at the end)
  wantChart: false, // open the pivot editor on its Chart tab
  other: null,     // Merge: metadata of the second file
  otherCols: [],   // Merge: its columns
  view: 'table',   // Pivot preview: table | chart
  split: null,     // Split into pages: { column, format, pages }
  chart: { ...DEFAULT_OPTIONS }, // chart look: type, titles, colours, labels…
  alias: null,     // a card that opens another tool (Make a chart -> Pivot table, on its Chart tab)
  pvData: null,    // the preview on screen, for the chart
};
const ACCEPT = '.csv,.tsv,.txt,.xlsx,.xlsm,.xls,.json,.jsonl,.ndjson';

// ============================================================================ API

class ApiError extends Error {
  constructor(info, status) {
    super(info?.message || 'Something went wrong. Please try again.');
    this.info = info || {};
    this.status = status;
  }
}

/** A phone-engine error (local/shim.js) as the ApiError the screens expect. */
function asApiError(err) {
  return err instanceof LocalError ? new ApiError(err.info, err.status) : err;
}

async function api(path, { method = 'GET', body } = {}) {
  // In the Android app, CSV files and the common tools are handled on the phone (local/shim.js);
  // anything else, or any other file, goes to the server exactly as before.
  let routed;
  try { routed = await routeApi(path, method, body); } catch (err) { throw asApiError(err); }
  if ('data' in routed) return routed.data;
  ({ path, body } = routed);
  let res;
  try {
    res = await fetch(API + path, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError({ message: "Can't reach Gridglass. Check your internet connection." }, 0);
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error, res.status);
  return restoreIds(data);
}

async function uploadFile(file, onProgress) {
  let here;
  try { here = await openOnPhone(file); } catch (err) { throw asApiError(err); }
  if (here) { onProgress?.(1); return here.data; } // read on the phone: nothing to upload
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const form = new FormData();
    form.append('file', file, file.name);
    xhr.open('POST', `${API}/files`);
    xhr.responseType = 'json';
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300
      ? resolve(xhr.response) : reject(new ApiError(xhr.response?.error, xhr.status)));
    xhr.onerror = () => reject(new ApiError({ message: "Upload failed. Check your connection and try again." }, 0));
    xhr.send(form);
  });
}

// ============================================================================ theme, toast, boot

let nextTheme = null; // chosen, but its fade hasn't started yet: a quick second tap must count from it
let themeFade = null;
const themeNow = () => nextTheme ?? document.documentElement.dataset.theme;
function setTheme(theme, save = true) {
  nextTheme = theme;
  nativeTheme(theme); // the app's status and navigation bars
  if (save) try { localStorage.setItem('gg.theme', theme); } catch { /* private mode */ }
  document.querySelectorAll('[data-action="theme"]').forEach((b) =>
    b.setAttribute('aria-label', theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'));
  const apply = () => {
    document.documentElement.dataset.theme = theme;
    if (nextTheme === theme) nextTheme = null;
    $('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#070B12' : '#EEF3F6');
    if (state.view === 'chart' && $('#chart')) renderChart();
  };
  // A tap on the button: the new colours fade in over a picture of the old ones. That's one image for the
  // phone to blend, however long the page; animating every cell's colours made big tables stutter.
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!save || calm || !document.startViewTransition || document.hidden) { apply(); return; }
  const root = document.documentElement;
  root.classList.add('theme-fade');
  const t = document.startViewTransition(apply);
  themeFade = t;
  [t.ready, t.updateCallbackDone].forEach((p) => p.catch(() => {}));
  t.finished.catch(() => {}).finally(() => { if (themeFade === t) root.classList.remove('theme-fade'); });
}

let toastTimer;
function toast(message, kind = 'info') {
  const el = $('#toast');
  el.textContent = message;
  el.dataset.kind = kind;
  el.hidden = false;
  el.classList.remove('leaving');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { // ease away, then hide
    el.classList.add('leaving');
    toastTimer = setTimeout(() => { el.hidden = true; el.classList.remove('leaving'); }, 200);
  }, 4200);
}

function remember(file) {
  if (file?.id !== state.file?.id || file?.steps.length !== state.file?.steps.length) state.values = {};
  state.file = file;
  try {
    if (file) sessionStorage.setItem('gg.file', file.id); else sessionStorage.removeItem('gg.file');
  } catch { /* storage blocked */ }
}

async function boot() {
  setTheme(document.documentElement.dataset.theme, false);
  // The phone engine: on in the Android app; on the website only when switched on for testing.
  let localFlag = false;
  try { localFlag = localStorage.getItem('gg.engine') === 'local'; } catch { /* ignore */ }
  if (native || localFlag) enableLocal(API);
  initRating({ api, toast });
  window.ggToast = toast;
  receiveFiles(openFromDevice); // Android app: files shared to Gridglass
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-action="theme"]')) {
      setTheme(themeNow() === 'dark' ? 'light' : 'dark');
    }
    if (e.target.closest('[data-action="rate"]')) openRating(location.hash.replace(/^#\/?/, '').split(/[/?]/)[0] || 'home');
  });
  api('/config').then((c) => Object.assign(config, c)).catch(() => {});
  let saved = null;
  try { saved = sessionStorage.getItem('gg.file'); } catch { /* ignore */ }
  if (saved) {
    try { remember((await api(`/files/${saved}`)).file); } catch { remember(null); }
  }
  window.addEventListener('hashchange', navigate);
  try { await route(); } finally { hideBootScreen(); nativeReady(); }
  // Installed on a computer: "Open with Gridglass" on a CSV or spreadsheet file lands here.
  if ('launchQueue' in window) {
    window.launchQueue.setConsumer(async ({ files }) => {
      if (!files?.length) return;
      try { await openFromDevice(await files[0].getFile()); } catch (err) { toast(err.message, 'error'); }
    });
  }
  // The Android app already has everything on the phone; a service worker there would only serve stale copies.
  if ('serviceWorker' in navigator && !native) navigator.serviceWorker.register('/sw.js').catch(() => {});
}

/** The Android app's loading screen (app.html): fade it once the first screen is drawn and its fonts are in. */
async function hideBootScreen() {
  const boot = document.getElementById('boot');
  if (!boot) return;
  await Promise.race([document.fonts?.ready, new Promise((r) => { setTimeout(r, 1500); })]);
  await new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); });
  boot.classList.add('done');
  document.body.classList.remove('booting');
  boot.addEventListener('animationend', () => boot.remove(), { once: true });
  setTimeout(() => boot.remove(), 600);
}

// ============================================================================ routing & shared bits

/** Steps the tool being edited builds on: all of them, or only those before the step being edited. */
const baseSteps = () => (state.editIndex === null ? state.file.steps : state.file.steps.slice(0, state.editIndex));
const upto = () => (state.editIndex === null ? '' : `upto=${state.editIndex}`);

let firstRoute = true;

/** How deep a screen is, to tell going forward from going back: home, a tool or recipe, the result. */
const depthOf = (h) => (h === '#/result' ? 2 : /^#\/(tool|edit|recipe)\//.test(h) ? 1 : 0);
let depth = depthOf(location.hash);

/** Change screens with a short glide (where the browser can, and unless motion is turned down). */
function navigate() {
  const next = depthOf(location.hash);
  document.documentElement.dataset.nav = next < depth ? 'back' : 'forward';
  depth = next;
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) { route(); return; }
  const t = document.startViewTransition(route);
  // A second tap before the glide ends, or leaving the page, skips it: that's fine, the screen has still changed.
  for (const done of [t.ready, t.finished]) done.catch(() => {}); // (an error while drawing the screen still surfaces)
}

function route() {
  const h = location.hash;
  if (h.startsWith('#/open')) { openShared(h); return; }
  const tool = h.match(/^#\/tool\/([a-z_]+)(?:\?(.*))?$/);
  const edit = h.match(/^#\/edit\/(\d+)$/);
  const recipe = h.match(/^#\/recipe\/([\w-]+)$/);
  if (recipe) { renderRecipe(recipe[1]); return finishRoute(); }
  leaveRecipe();
  if (!(tool && (tool[1] === 'create' || tool[1] === 'edit'))) { createReturn = null; dropHeaderFile(); }
  else if (tool[1] === 'edit') dropHeaderFile();
  if (h === '#/upload') { state.tool = null; state.alias = null; document.title = 'Upload a file — Gridglass'; renderUpload(); }
  else if (h === '#/result' && state.file) showResult();
  else if (edit && state.file) editStep(Number(edit[1]));
  else if (tool && TOOL[tool[1]]) {
    state.preset = tool[2] ? Object.fromEntries(new URLSearchParams(tool[2])) : null; // from a search result
    openTool(TOOL[tool[1]]);
  }
  else renderHome();
  finishRoute();
}

function finishRoute() {
  window.scrollTo({ top: 0, behavior: 'instant' });
  // Move focus to the new screen for screen readers, but not on first load (keeps "Skip to content" first).
  if (!firstRoute) view.focus({ preventScroll: true });
  firstRoute = false;
}

const helpFor = (t) => (PAGE[t.op] ? { slug: PAGE[t.op], label: t.label } : null);

function topbar({ back, title, close, edit, help, guides, upload } = {}) {
  const left = edit
    ? `<a class="icon-btn" href="${edit}" aria-label="Back to the editor">${ui('back')}</a><span class="topbar-title">${esc(title)}</span>`
    : back
    ? `<a class="icon-btn" href="${back}" aria-label="Back">${ui('back')}</a><span class="topbar-title">${esc(title)}</span>`
    : close
      ? `<span class="topbar-title">${esc(title || '')}</span>`
      : `<a class="brand" href="#/" aria-label="Gridglass home">${logo()}<span>Gridglass</span></a>`;
  const right = close ? `<a class="icon-btn" href="${close}" aria-label="Close">${ui('close')}</a>` : '';
  const label = themeNow() === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
  const aid = help
    ? `<a class="icon-btn glass" href="/tools/${help.slug}" aria-label="How to use ${esc(help.label)}" title="How to use ${esc(help.label)}">${ui('help')}</a>`
    : guides ? `<a class="top-link glass" href="/guides">${ui('help')}<span>Guides</span></a>` : '';
  const up = upload ? `<a class="top-link top-upload glass" href="#/upload" id="home-upload" aria-label="Upload a file">${ui('upload')}<span>Upload</span></a>` : '';
  // every screen but home: one tap straight back to the tools (the file being worked on is kept)
  const home = back || edit || close ? `<a class="icon-btn glass home-btn" href="#/" aria-label="Home" title="Home">${ui('home')}</a>` : '';
  return `<header class="topbar">${left}<span class="spacer"></span>${aid}${up}${home}
    <button class="icon-btn glass theme-btn" type="button" data-action="theme" aria-label="${label}">${ui('moon', 'when-light')}${ui('sun', 'when-dark')}</button>${right}</header>`;
}


const logo = () => `<svg class="logo" viewBox="0 0 30 30" aria-hidden="true"><rect x="1" y="1" width="28" height="28" rx="8"/><path d="M8 11h14M8 15.5h14M8 20h14M12.5 8v14M17.5 8v14"/></svg>`;
const privacy = () => `<footer class="privacy">${ui('lock')}<span>Your files are private and deleted automatically after ${config.retention_minutes} minutes.</span></footer>
  <nav class="app-links" aria-label="More"><a href="/tools">Tool guides</a><a href="/guides">How-tos</a><a href="/about">About</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/contact">Contact</a></nav>
  ${VERSION ? `<p class="app-version">Gridglass version ${esc(VERSION)}</p>` : ''}`;

function fileChip() {
  const f = state.file;
  const sheets = f.sheets?.length > 1
    ? `<label class="sr-only" for="sheet">Sheet</label><select id="sheet" class="input input-sm">${f.sheets.map((s) =>
      `<option ${s === f.sheet ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>` : '';
  return `<div class="file-chip glass">
    <span class="file-icon">${ui('file')}</span>
    <span class="file-text"><strong>${esc(f.filename)}</strong><small>${plural(state.before, 'row')} · ${plural(state.cols.length, 'column')}${
      state.editIndex !== null ? ` · editing step ${state.editIndex + 1} of ${f.steps.length}`
        : f.steps.length ? ` · ${plural(f.steps.length, 'step')} applied` : ''}${headerNote(f)}</small></span>
    <span class="file-actions">${sheets}
    <button class="btn-link" type="button" data-action="check" aria-expanded="false" aria-controls="health">Check</button>
    ${hasHeaderRow(f) ? `<button class="btn-link" type="button" data-action="headers" aria-expanded="false" aria-controls="header-pick">Headers</button>` : ''}
    ${state.before <= (config.edit_rows ?? 1000) && state.editIndex === null ? `<a class="btn-link" href="#/tool/edit?start=1" data-action="edit-rows">Add rows</a>` : ''}
    <button class="btn-link" type="button" data-action="newfile">Change</button></span>
  </div>
  <section class="header-pick glass" id="header-pick" aria-labelledby="header-pick-title" hidden></section>
  <section class="health glass" id="health" aria-labelledby="health-title" hidden></section>`;
}

const HEADER_FORMATS = ['csv', 'tsv', 'xlsx', 'xls'];
const hasHeaderRow = (f) => HEADER_FORMATS.includes(f.format ?? (f.name || f.filename || '').split('.').pop().toLowerCase());

/** "· 3 top rows skipped" / "· no header row": what Gridglass did with the top of the file. */
function headerNote(f) {
  if (!hasHeaderRow(f)) return '';
  if (f.header_row === null) return ' · no header row';
  return f.header_row > 0 ? ` · ${plural(f.header_row, 'top row')} skipped` : '';
}

// ---------------------------------------------------------------------------- header row

/** Open or close a header-row picker in `panel` for the upload `fileId`; `then(meta, row)` runs after a pick. */
async function toggleHeaderPanel(panel, btn, fileId, { steps = 0, then }) {
  if (!panel.hidden) { panel.hidden = true; btn.setAttribute('aria-expanded', 'false'); return; }
  btn.setAttribute('aria-expanded', 'true');
  panel.hidden = false;
  panel.innerHTML = '<p class="hint">Reading the top of the file…</p>';
  panel.pick = { fileId, then };
  panel.onclick = pickHeader;
  try {
    const { rows, header_row: current } = await api(`/files/${fileId}/top`);
    const cells = (r) => {
      const filled = r.filter((v) => v !== null);
      return filled.length
        ? filled.slice(0, 6).map((v) => `<span>${esc(v.length > 24 ? `${v.slice(0, 23)}…` : v)}</span>`).join('') + (filled.length > 6 ? `<span>+${filled.length - 6}</span>` : '')
        : '<em>blank row</em>';
    };
    panel.innerHTML = `
      <h2 id="${panel.id}-title">Which row has the column names?</h2>
      <p class="hint">Tap it. Rows above it are skipped.${steps ? ` Your ${plural(steps, 'applied step')} will be cleared.` : ''}</p>
      <ol class="hp-rows">${rows.map((r, i) => `<li><button type="button" class="hp-row" data-row="${i}" aria-pressed="${i === current}"
        aria-label="Row ${i + 1}${i === current ? ' (current headers)' : ''}: ${esc(r.filter((v) => v !== null).slice(0, 6).join(', ') || 'blank row')}">
        <b>${i + 1}</b><span class="hp-cells">${cells(r)}</span></button></li>`).join('')}</ol>
      <button type="button" class="btn btn-secondary btn-sm" data-row="none" aria-pressed="${current === null}">No header row (name them Column 1, 2, 3…)</button>`;
    panel.querySelector('[aria-pressed="true"]')?.focus();
  } catch (err) {
    panel.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    toast(err.message, 'error');
  }
}

function toggleHeaders() {
  closePanels('#header-pick');
  return toggleHeaderPanel($('#header-pick'), $('[data-action="headers"]'), state.file.id, {
    steps: state.file.steps.length,
    then: async (meta) => { remember(meta); await enterOptions(); },
  });
}

async function pickHeader(e) {
  const panel = e.currentTarget;
  const pick = e.target.closest('[data-row]');
  if (!pick || pick.getAttribute('aria-pressed') === 'true') return;
  e.stopPropagation(); // the panel may sit inside the options form
  const row = pick.dataset.row === 'none' ? null : Number(pick.dataset.row);
  panel.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  try {
    const res = await api(`/files/${panel.pick.fileId}/header`, { method: 'PUT', body: { row } });
    await panel.pick.then(res.file, row);
    toast(row === null ? 'Columns are now named Column 1, 2, 3…' : `Using row ${row + 1} as the column names.`);
  } catch (err) {
    panel.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    toast(err.message, 'error');
  }
}

/** Only one panel under the file card at a time. */
function closePanels(except) {
  ['#header-pick', '#health'].filter((sel) => sel !== except).forEach((sel) => {
    const panel = $(sel);
    if (panel && !panel.hidden) {
      panel.hidden = true;
      $(`[aria-controls="${panel.id}"]`)?.setAttribute('aria-expanded', 'false');
    }
  });
}

// ---------------------------------------------------------------------------- data health check

async function toggleHealth() {
  const panel = $('#health');
  const btn = $('[data-action="check"]');
  if (!panel.hidden) { panel.hidden = true; btn.setAttribute('aria-expanded', 'false'); return; }
  closePanels('#health');
  btn.setAttribute('aria-expanded', 'true');
  panel.hidden = false;
  panel.innerHTML = '<p class="hint">Checking every row…</p>';
  try {
    const report = await api(`/files/${state.file.id}/health?${upto()}`);
    renderHealth(panel, report);
  } catch (err) {
    panel.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    toast(err.message, 'error');
  }
}

function renderHealth(panel, report) {
  const editing = state.editIndex !== null; // fixes would land after later steps, so only point to tools
  const fix = (it, i) => (it.fix.step && !editing
    ? `<button type="button" class="btn btn-primary btn-sm" data-fix="${i}">${esc(it.fix.label)}</button>`
    : it.fix.tool && TOOL[it.fix.tool] ? `<a class="btn btn-secondary btn-sm" href="#/tool/${it.fix.tool}">Open ${esc(TOOL[it.fix.tool].label)}</a>` : '');
  const examples = (it) => {
    if (!it.examples?.length) return '';
    const shown = it.examples.map((x) => (Array.isArray(x) ? x.map((v) => `“${esc(v)}”`).join(' = ') : `“${esc(x)}”`));
    return `<p class="health-eg">For example: ${shown.join(' · ')}</p>`;
  };
  panel.innerHTML = `
    <h2 id="health-title">Check this file</h2>
    <p class="hint">Looked at all ${plural(report.rows, 'row')} and ${plural(report.columns.length, 'column')}.</p>
    ${report.issues.length ? `<ul class="health-list">${report.issues.map((it, i) => `<li class="health-item">
        <span class="health-dot" aria-hidden="true"></span>
        <div class="health-body"><p>${esc(it.message)}</p>${examples(it)}<div class="health-fix">${fix(it, i)}</div></div></li>`).join('')}</ul>`
      : `<p class="health-ok">${ui('check')} No common problems found.</p>`}
    <details class="health-cols"><summary>Column details</summary>
      <div class="table-wrap"><table><thead><tr><th scope="col">Column</th><th scope="col">Type</th><th scope="col">Blank</th><th scope="col">Different values</th></tr></thead>
      <tbody>${report.columns.map((c) => `<tr><td>${esc(c.name)}</td><td>${esc(c.type)}</td><td>${num(c.blanks)}</td><td>${num(c.distinct)}</td></tr>`).join('')}</tbody></table></div>
    </details>`;
  panel.onclick = async (e) => {
    const b = e.target.closest('[data-fix]');
    if (!b) return;
    const it = report.issues[Number(b.dataset.fix)];
    await withBusy(b, async () => {
      const res = await api(`/files/${state.file.id}/steps`, { method: 'POST', body: it.fix.step });
      remember(res.file);
      state.result = null;
      await enterOptions();
      toast(`${it.fix.label}: done. You can undo it on the result screen.`);
      await toggleHealth();
    });
  };
}
/** After a pivot table, decimals show with exactly this many places (236.50), as the downloads do. */
const PIVOT_DECIMALS = 2;

/** How to draw these steps' result: two decimals after a pivot, the tool's column highlighted… */
function rowLook(steps, step, pv) {
  const sort = step?.op === 'sort_rows' ? Object.fromEntries(step.by.map((k) => [k.column, Boolean(k.descending)]))
    : step?.op === 'select_rows' && step.order_by ? { [step.order_by]: Boolean(step.descending) } : {};
  return {
    decimals: steps.some((x) => x.op === 'pivot') ? PIVOT_DECIMALS : null,
    focus: focusColumns(step, pv.columns, state.cols.map((c) => c.name)),
    sort, cards: prefs.cards, types: prefs.summary || state.tool?.op === 'change_type',
    summary: prefs.summary && !prefs.cards ? null : undefined,
  };
}

let rows = null;   // the preview's rows on this screen (preview.js)
let find = null;
let onScreen = null; // { preview, steps (as shown), step }: to draw again when the look changes
let summaries = { key: '', data: null };

function drawPreview() {
  if (!onScreen || !rows) return;
  const { preview, steps, step } = onScreen;
  const look = rowLook(steps, step, preview);
  const key = JSON.stringify([state.file.id, state.file.sheet, state.file.header_row, steps]);
  if (look.summary === null && summaries.key === key) look.summary = summaries.data;
  rows.draw(preview, look);
  find.run();
  if (look.summary !== null || !preview.columns.length) return;
  const mine = onScreen;
  api(`/files/${state.file.id}/summary`, { method: 'POST', body: { steps } }).then(({ columns }) => {
    summaries = { key, data: columns };
    if (onScreen === mine) rows.fill(columns);
  }).catch(() => { if (onScreen === mine) document.querySelectorAll('#pv .pv-sum-wait').forEach((el) => el.remove()); });
}

/** The preview's buttons: Table or Cards, summaries, find, full screen. */
function wirePreview() {
  const section = $('.preview');
  const box = $('#pv');
  onScreen = null;
  rows = wireRows(box, $('#pv-foot'));
  find = wireFind(section, box);
  setLook(section, prefs.cards ? 'cards' : 'table');
  section.addEventListener('click', (e) => {
    const what = e.target.closest('[data-pv]')?.dataset.pv;
    if (!what || what === 'next') return;
    if (what === 'full') fullScreen(section, box);
    else if (what === 'find') find.toggle();
    else { setLook(section, what); drawPreview(); }
  });
}

// ============================================================================ home

let homeQuery = '';
let slashWired = false;
let homeCat = 'all';

function renderHome() {
  state.tool = null;
  document.title = 'Gridglass — simple spreadsheet tools';
  const working = state.file ? `<div class="working glass">
      <span class="file-icon">${ui('file')}</span>
      <span class="file-text"><strong>${esc(state.file.filename)}</strong><small>${state.file.steps.length ? `${plural(state.file.steps.length, 'step')} applied · ` : ''}pick any tool to keep going</small></span>
      ${state.file.steps.length ? `<a class="btn btn-secondary btn-sm" href="#/result">${ui('download')} Back to result</a>` : ''}
      <a class="btn btn-secondary btn-sm" href="#/tool/select_rows">${icon('query')} View data</a>
      ${state.file.rows <= (config.edit_rows ?? 1000) ? `<a class="btn btn-secondary btn-sm" href="#/tool/edit?start=1">${ui('plus')} Add rows</a>` : ''}
      <button class="btn-link" type="button" data-action="startover">Clear</button>
    </div>` : '';
  view.dataset.screen = 'home';
  view.innerHTML = `${topbar({ guides: true, upload: true })}
    <section class="hero">
      <h1>Every spreadsheet tool you need, one tap away.</h1>
      <p>Clean, reshape and convert CSV and spreadsheet files on your phone or computer. Free, no sign-up.</p>
    </section>
    ${working}
    ${recipesSection()}
    <div class="search glass">${ui('search')}
      <label class="sr-only" for="q">Search tools</label>
      <input id="q" type="search" placeholder="Search or ask, e.g. extract a number from text" value="${esc(homeQuery)}"
        autocomplete="off" enterkeyhint="go" aria-describedby="q-help">
    </div>
    <p class="sr-only" id="q-help">Type a tool name or describe what you want to do. The best match comes first; press Enter to open it.</p>
    <nav class="chips" aria-label="Tool categories">
      ${[['all', 'All'], ...Object.entries(CATS)].map(([k, l]) =>
        `<button type="button" class="chip" data-cat="${k}" aria-pressed="${k === homeCat}">${l}</button>`).join('')}
    </nav>
    <section class="tool-grid" id="grid" aria-label="Tools"></section>
    ${privacy()}
    <p class="rate-link"><button class="btn-link" type="button" data-action="rate">${ui('star')} Rate Gridglass</button></p>`;
  fillGrid();
  $('#q').addEventListener('input', (e) => { homeQuery = e.target.value; fillGrid(); });
  if (desktop.matches && matchMedia('(hover: hover)').matches) $('#q').focus({ preventScroll: true }); // type straight away (no keyboard pops up)
  if (!slashWired) { // "/" jumps to the search box from anywhere on the home screen
    slashWired = true;
    document.addEventListener('keydown', (e) => {
      const q = $('#q');
      if (e.key !== '/' || !q || e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) return;
      e.preventDefault();
      q.focus();
    });
  }
  $('#q').addEventListener('keydown', (e) => { // Enter opens the best match
    const top = $('#grid .tool-card');
    if (e.key === 'Enter' && homeQuery.trim() && top) { e.preventDefault(); location.hash = top.getAttribute('href'); }
  });
  view.querySelectorAll('[data-cat]').forEach((b) => b.addEventListener('click', () => {
    homeCat = b.dataset.cat;
    view.querySelectorAll('[data-cat]').forEach((x) => x.setAttribute('aria-pressed', x === b));
    fillGrid();
  }));
  $('[data-action="startover"]')?.addEventListener('click', startOver);
  $('#recipes')?.addEventListener('click', onRecipeClick);
  $('#recipes')?.addEventListener('submit', onRecipeRename);
}

function fillGrid() {
  const q = homeQuery.trim();
  const inCat = (t) => homeCat === 'all' || t.cat === homeCat;
  let list;
  const order = Object.keys(CATS); // grouped as the chips are: Query first
  if (!q) list = TOOLS.filter(inCat).map((tool, i) => ({ tool, i })).sort((a, b) => order.indexOf(a.tool.cat) - order.indexOf(b.tool.cat) || a.i - b.i);
  else { // ranked by what was asked; weak leftovers are dropped
    const found = searchTools(homeQuery).filter((r) => inCat(r.tool));
    const top = found[0]?.score ?? 0;
    list = found.filter((r) => r.score >= Math.max(2, top * 0.25)).slice(0, 8);
  }
  const clear = list.length > 0 && q && (list.length === 1 || list[0].score >= 1.4 * list[1].score);
  const grid = $('#grid');
  grid.classList.toggle('ranked', !!q);
  grid.innerHTML = list.length ? list.map((r, i) => `
    <a class="tool-card glass card-${r.tool.cat}${clear && i === 0 ? ' best' : ''}" href="${q ? hrefFor(r) : `#/tool/${r.tool.op}`}">
      ${clear && i === 0 ? '<span class="best-badge">Best match</span>' : ''}
      <span class="tool-icon cat-${r.tool.cat}">${icon(r.tool.icon)}</span>
      <span class="tool-name">${r.tool.label}</span>
      <span class="tool-desc">${r.hint ? `<span class="tool-hint">${esc(r.hint)}</span>` : r.tool.desc}</span>
    </a>`).join('')
    : `<p class="empty">No tool matches “${esc(q)}”. Try a few words about what you want to do, like “remove duplicates”,
      “total by city” or “text before a dash”.${homeCat !== 'all' ? ' Or look in All tools.' : ''}</p>`;
}

// ============================================================================ tool flow

/** Options chosen by a search result ("extract a number" → Part of a text), applied once to the new draft. */
function applyPreset() {
  const p = state.preset;
  state.preset = null;
  if (!p) return;
  if (state.tool.splitter) { state.split = { ...(state.split ?? {}), ...(p.by ? { by: p.by } : {}) }; return; }
  for (const f of state.tool.fields) {
    if (!(f.key in p)) continue;
    const v = p[f.key];
    if (f.type === 'toggle') state.draft[f.key] = v === 'true';
    else if ((f.type === 'select' || f.type === 'choice') && !f.options.some(([o]) => String(o) === v)) continue;
    else if (['text', 'select', 'choice', 'number'].includes(f.type)) state.draft[f.key] = v;
  }
}

async function openTool(tool) {
  if (tool.creator) { state.tool = tool; state.alias = null; document.title = `${tool.label} — Gridglass`; renderCreate(); return; }
  state.alias = tool.opens ? tool : null;
  tool = tool.opens ? TOOL[tool.opens] : tool;
  state.tool = tool;
  state.editIndex = null;
  state.values = {};
  state.result = null;
  document.title = `${tool.label} — Gridglass`;
  if (state.file) await enterOptions();
  else renderUpload();
}

// ---------------------------------------------------------------------------- create a table
//
// Name the columns, then fill in one row at a time in a form (each column is a field, stacked top to
// bottom, which suits a phone). The table lives in this browser until "Finish": then it is sent like any
// other file, so every tool and download works on it.

const TABLE_KEY = 'gg.table';
const NEW_TABLE = { maxCols: 30 }; // rows: no limit for a new table; a file opened for editing has up to config.edit_rows
const COL_TYPES = [['text', 'Text'], ['number', 'Number'], ['date', 'Date']];
/** Ready-made column sets to start from. */
const STARTERS = [
  ['Expenses', [['Date', 'date'], ['Item', 'text'], ['Category', 'text'], ['Amount', 'number']]],
  ['Contacts', [['Name', 'text'], ['Phone', 'text'], ['Email', 'text'], ['City', 'text']]],
  ['Stock list', [['Item', 'text'], ['Quantity', 'number'], ['Price', 'number']]],
  ['Attendance', [['Date', 'date'], ['Name', 'text'], ['Present', 'text']]],
];
const blankTable = () => ({ name: 'My table', cols: [{ name: '', type: 'text' }, { name: '', type: 'text' }, { name: '', type: 'text' }],
  rows: [], cur: [], at: 0, stage: 'columns' });

const EDIT_KEY = 'gg.edit'; // a file being edited is kept apart from the new table, so neither replaces the other
const keyOf = (mode) => (mode === 'edit' ? EDIT_KEY : TABLE_KEY);
function loadTable(mode = 'new') {
  try {
    const t = JSON.parse(localStorage.getItem(keyOf(mode)));
    return t && Array.isArray(t.cols) && Array.isArray(t.rows) ? { ...t, mode } : null;
  } catch { return null; }
}
function saveTable(t) {
  try { localStorage.setItem(keyOf(t.mode), JSON.stringify(t)); } catch { /* private mode or full: keep going in memory */ }
}
function dropTable(mode) {
  drafts[mode] = null;
  try { localStorage.removeItem(keyOf(mode)); } catch { /* nothing to remove */ }
}
const drafts = { new: null, edit: null };
/** The columns that have a name, with repeats told apart ("Name", "Name (2)"). */
function namedCols(t) {
  const seen = {};
  return t.cols.map((c, i) => ({ ...c, i, name: c.name.trim() })).filter((c) => c.name).map((c) => {
    const k = c.name.toLowerCase();
    seen[k] = (seen[k] || 0) + 1;
    return seen[k] > 1 ? { ...c, name: `${c.name} (${seen[k]})` } : c;
  });
}
const blankRow = (row) => !row || row.every((v) => !String(v ?? '').trim());

let draftTable = null; // the table being made
let headerFile = null; // a file uploaded only for its column names (Create a table); deleted once they're taken

/** Column types in a file → the three kinds a new table has. */
const kindOf = (type) => (/int|decimal|float|number/.test(type) ? 'number' : type === 'date' ? 'date' : 'text'); // date and time stays text
function dropHeaderFile() {
  if (headerFile) api(`/files/${headerFile.id}`, { method: 'DELETE' }).catch(() => {});
  headerFile = null;
}
let createReturn = null; // the tool that sent people here ("Create a table" on its upload screen), opened on Finish

/** Values typed before in a column: most used first, then most recent, spelled as typed most often. */
function pastValues(t, i, skip = -1) {
  const seen = new Map();
  t.rows.forEach((r, n) => {
    const v = String(r[i] ?? '').trim();
    if (n === skip || !v) return;
    const k = v.toLowerCase();
    const e = seen.get(k) ?? { v, count: 0, last: 0, spell: {} };
    e.count += 1;
    e.last = n;
    e.spell[v] = (e.spell[v] ?? 0) + 1;
    seen.set(k, e);
  });
  return [...seen.values()].map((e) => ({ ...e, v: Object.entries(e.spell).sort((a, b) => b[1] - a[1])[0][0] }))
    .sort((a, b) => b.count - a.count || b.last - a.last);
}
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const shortDate = (v) => { const d = new Date(`${v}T00:00`); return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }); };

/** Quick buttons under a date field: Today and the last date used. (Other columns get a dropdown of earlier values.) */
function quickPicks(t, c) {
  if (c.type !== 'date') return [];
  const last = [...t.rows].reverse().map((r) => String(r[c.i] ?? '').trim()).find(Boolean);
  return [[today(), 'Today'], ...(last && last !== today() ? [[last, shortDate(last)]] : [])];
}

/** New table | Add rows: the two ways into the row editor. */
const tableTabs = (on) => `<nav class="seg table-tabs" aria-label="Make or edit a table">
    <a href="#/tool/create" ${on === 'new' ? 'aria-current="page"' : ''}>${icon('newtable')} New table</a>
    <a href="#/tool/edit" ${on === 'edit' ? 'aria-current="page"' : ''}>${icon('edittable')} Add rows</a></nav>`;

function renderCreate() {
  if (state.tool.op === 'edit') {
    drafts.edit = drafts.edit ?? loadTable('edit');
    if (state.preset?.start && state.file) { state.preset = null; openForEdit(state.file); return; } // the Edit button on a file
    renderEditStart();
    return;
  }
  drafts.new = drafts.new ?? loadTable('new') ?? { ...blankTable(), mode: 'new' };
  draftTable = drafts.new;
  if (draftTable.stage === 'rows' && namedCols(draftTable).length) renderTableRows();
  else renderTableColumns();
}

/** Add rows (to a file): continue earlier changes, use the open file, or pick one (up to config.edit_rows rows). */
function renderEditStart() {
  view.dataset.screen = 'create';
  const tool = state.tool;
  const from = createReturn && TOOL[createReturn];
  const d = drafts.edit;
  const f = state.file;
  const most = num(config.edit_rows ?? 1000);
  view.innerHTML = `${topbar(from ? { back: `#/tool/${from.op}`, title: from.label, help: helpFor(tool) } : { back: '#/', title: 'All tools', help: helpFor(tool) })}
    <section class="intro">
      <span class="badge cat-${tool.cat}">${CATS[tool.cat]}</span>
      <h1>${tool.label}</h1>
      <p>${tool.intro}</p>
    </section>
    ${tableTabs('edit')}
    ${d ? `<section class="edit-from glass" aria-labelledby="ed-cont">
      <span class="file-icon">${ui('file')}</span>
      <span class="file-text"><strong id="ed-cont">Continue with ${esc(d.source?.filename ?? d.name)}</strong><small>${plural(d.rows.length, 'row')} · your changes are on this device, not saved yet</small></span>
      <span class="edit-from-actions"><button class="btn btn-primary btn-sm" type="button" data-action="ed-continue">Continue</button>
      <button class="btn-link" type="button" data-action="ed-discard">Discard changes</button></span></section>` : ''}
    ${f ? `<section class="edit-from glass" aria-labelledby="ed-open">
      <span class="file-icon">${ui('file')}</span>
      <span class="file-text"><strong id="ed-open">${esc(f.filename)}</strong><small>${f.sheets?.length > 1 ? `Sheet “${esc(f.sheet)}” · ` : ''}${f.steps.length ? `${plural(f.steps.length, 'step')} applied, included · ` : ''}the file you have open</small></span>
      <span class="edit-from-actions">${f.sheets?.length > 1 && !f.steps.length ? `<label class="sr-only" for="ed-sheet">Sheet</label><select class="input input-sm" id="ed-sheet">${f.sheets.map((n) => opt(n, n, f.sheet)).join('')}</select>` : ''}
      <button class="btn ${d ? 'btn-secondary' : 'btn-primary'} btn-sm" type="button" data-action="ed-open">${ui('plus')} Add rows to this file</button></span></section>` : ''}
    <section class="dropzone glass" id="drop">
      <span class="drop-icon">${icon('edittable')}</span>
      <label class="btn ${d || f ? 'btn-secondary' : 'btn-primary'} btn-lg" for="file">${f ? 'Choose another file' : 'Choose a file'}</label>
      <input id="file" class="sr-only" type="file" accept="${ACCEPT}">
      <p class="hint">CSV, XLSX or JSON · up to ${most} rows</p>
      <div class="progress" id="progress" hidden><div class="bar"><span id="bar"></span></div><p id="ptext" aria-live="polite">Uploading…</p></div>
    </section>
    ${f ? '' : `<button class="btn btn-secondary btn-block" type="button" data-action="sample">${ui('sample')} Try a sample file</button>`}
    <section class="how"><h2>How it works</h2><ol class="how-steps">
      <li><span>1</span>Pick a file with up to ${most} rows. A workbook opens on one sheet.</li>
      <li><span>2</span>Add new rows in a simple form. To change or delete a row, tap it in the list or find it.</li>
      <li><span>3</span>Save to download it as XLSX, CSV, JSON or PDF, or use it with any tool.</li></ol></section>
    ${privacy()}`;
  $('[data-action="ed-continue"]')?.addEventListener('click', () => { draftTable = drafts.edit; draftTable.stage = 'rows'; renderTableRows(); });
  $('[data-action="ed-discard"]')?.addEventListener('click', () => { dropTable('edit'); renderEditStart(); toast('Changes discarded.', 'info'); });
  $('[data-action="ed-open"]')?.addEventListener('click', (e) => openForEdit(state.file, e.currentTarget));
  $('#ed-sheet')?.addEventListener('change', async (e) => {
    try {
      const res = await api(`/files/${state.file.id}/sheet`, { method: 'PUT', body: { sheet: e.target.value } });
      remember(res.file);
      renderEditStart();
    } catch (err) { toast(err.message, 'error'); }
  });
  const pick = async (file) => {
    if (file.size > config.max_upload_mb * 1024 * 1024) { toast(`That file is ${(file.size / 1048576).toFixed(1)} MB. The limit is ${config.max_upload_mb} MB.`, 'error'); return; }
    $('#progress').hidden = false;
    view.querySelectorAll('.dropzone label, [data-action="sample"]').forEach((el) => el.classList.add('busy'));
    try {
      const res = await uploadFile(file, (p) => {
        $('#bar').style.width = `${Math.round(p * 100)}%`;
        $('#ptext').textContent = p < 1 ? `Uploading… ${Math.round(p * 100)}%` : 'Reading your file…';
      });
      if (state.file && state.file.id !== res.file.id) forget();
      remember(res.file); // it's the file being worked on now, for every tool
      if (res.file.sheets?.length > 1) toast(`Opened the sheet “${res.file.sheet}”. To edit another, go back and pick it.`);
      await openForEdit(res.file);
    } catch (err) {
      if (!$('#progress')) return;
      $('#progress').hidden = true;
      view.querySelectorAll('.busy').forEach((el) => el.classList.remove('busy'));
      $('#file').value = '';
      toast(err.message, 'error');
    }
  };
  $('#file').addEventListener('change', (e) => e.target.files[0] && pick(e.target.files[0]));
  $('[data-action="sample"]')?.addEventListener('click', () => pick(sampleFile()));
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove('over')));
  drop.addEventListener('drop', (e) => { e.preventDefault(); const f2 = e.dataTransfer.files[0]; if (f2) pick(f2); });
}

/** Load every row of a file into the editor (the server refuses files over config.edit_rows rows). */
async function openForEdit(file, btn) {
  btn?.classList.add('busy');
  try {
    const { rows: data } = await api(`/files/${file.id}/rows`);
    const cell = (v) => (v === null || v === undefined ? '' : String(v));
    const t = {
      mode: 'edit', name: file.filename.replace(/\.[^.]+$/, '') || 'My table',
      source: { id: file.id, filename: file.filename, sheet: file.sheets?.length > 1 ? file.sheet : null },
      cols: data.columns.map((c) => ({ name: String(c.name), type: kindOf(c.type) })),
      rows: data.rows.map((r) => r.map(cell)), cur: [], at: 0, stage: 'rows',
    };
    if (drafts.edit && drafts.edit.source?.id !== file.id && drafts.edit.rows.length) toast(`Earlier changes to ${drafts.edit.source?.filename ?? 'a file'} were discarded.`, 'info');
    drafts.edit = t;
    draftTable = t;
    saveTable(t);
    renderTableRows();
  } catch (err) {
    btn?.classList.remove('busy');
    if (!state.tool || state.tool.op !== 'edit') { location.hash = '#/tool/edit'; } // came from the Edit button on a file
    else if (!$('#drop')) renderEditStart();
    else { $('#progress') && ($('#progress').hidden = true); view.querySelectorAll('.busy').forEach((el) => el.classList.remove('busy')); }
    toast(err.message, 'error');
  }
}

function renderTableColumns() {
  const t = draftTable;
  t.stage = 'columns';
  saveTable(t);
  view.dataset.screen = 'create';
  const tool = state.tool;
  const from = createReturn && TOOL[createReturn];
  view.innerHTML = `${topbar(from ? { back: `#/tool/${from.op}`, title: from.label, help: helpFor(tool) } : { back: '#/', title: 'All tools', help: helpFor(tool) })}
    <section class="intro">
      <span class="badge cat-${tool.cat}">${CATS[tool.cat]}</span>
      <h1>${t.mode === 'edit' ? `Columns of ${esc(t.source?.filename ?? t.name)}` : tool.label}</h1>
      <p>${t.mode === 'edit' ? 'Rename, add or remove columns. Removing one removes its values from every row.' : tool.intro}</p>
    </section>
    ${t.mode === 'edit' ? '' : tableTabs('new')}
    <section class="card glass form new-cols">
      <div class="field"><label class="field-label" for="nt-name">${t.mode === 'edit' ? 'File name' : 'Table name'}</label>
        <input class="input" id="nt-name" maxlength="80" value="${esc(t.name)}" autocomplete="off"></div>
      ${t.mode === 'edit' ? '' : `<div class="field"><span class="field-label">Start from (optional)</span>
        <div class="chips wrap">${STARTERS.map(([name], i) => `<button type="button" class="chip" data-starter="${i}">${esc(name)}</button>`).join('')}</div>
        <div class="nt-import">
          ${state.file ? `<button type="button" class="btn btn-secondary btn-sm" data-action="cols-open">${ui('sample')} <span>Columns of ${esc(state.file.filename)}</span></button>` : ''}
          <label class="btn btn-secondary btn-sm" for="nt-file" id="nt-file-btn">${ui('upload')} <span>Columns from a file</span></label>
          <input id="nt-file" class="sr-only" type="file" accept="${ACCEPT}">
        </div>
        <div class="field" id="nt-sheet-field" hidden><label class="field-label" for="nt-sheet">Sheet</label><select class="input" id="nt-sheet"></select></div>
        <p class="hint">Only the column names and types are copied, not the rows.</p></div>`}
      <div class="field"><span class="field-label" id="nt-cols-label">Columns</span>
        <ol class="new-col-list" id="nt-cols" aria-labelledby="nt-cols-label"></ol>
        <button type="button" class="btn btn-secondary btn-sm" data-action="add-col">${ui('plus')} Add column</button>
        <p class="hint">Pick Number or Date to get the right keyboard or a date picker when you fill in rows.</p></div>
    </section>
    <div class="action-bar">
      <button type="button" class="act-note" id="nt-note" data-kind="needs" hidden></button>
      <button class="btn btn-primary btn-lg btn-block" type="button" id="nt-next">${t.mode === 'edit' ? 'Back to the rows' : 'Next: add rows'}</button>
      ${t.mode === 'edit' ? `<button class="btn-link" type="button" data-action="ed-discard">Discard changes</button>`
        : t.rows.length ? `<button class="btn-link" type="button" data-action="new-table">Start a new, empty table</button>` : ''}
    </div>`;
  const list = $('#nt-cols');
  const draw = (focus) => {
    list.innerHTML = t.cols.map((c, i) => `<li class="new-col">
      <input class="input" data-col-name="${i}" maxlength="60" value="${esc(c.name)}" placeholder="Column ${i + 1}, e.g. ${['Name', 'Date', 'Amount', 'City', 'Notes'][i % 5]}"
        aria-label="Name of column ${i + 1}" autocomplete="off" enterkeyhint="next">
      <select class="input" data-col-type="${i}" aria-label="Type of column ${i + 1}">${COL_TYPES.map(([v, l]) => opt(v, l, c.type)).join('')}</select>
      <button type="button" class="icon-btn" data-col-remove="${i}" aria-label="Remove column ${i + 1}" ${t.cols.length > 1 ? '' : 'disabled'}>${ui('close')}</button>
    </li>`).join('');
    $('[data-action="add-col"]').disabled = t.cols.length >= Math.max(NEW_TABLE.maxCols, t.mode === 'edit' ? t.cols.length + 5 : 0);
    if (focus !== undefined) list.querySelector(`[data-col-name="${focus}"]`)?.focus();
    check();
  };
  const check = () => {
    const ok = namedCols(t).length > 0;
    $('#nt-next').disabled = !ok;
    const note = $('#nt-note');
    note.hidden = ok;
    note.innerHTML = '<span>Name at least one column.</span>';
  };
  const addCol = () => { if (!$('[data-action="add-col"]').disabled) { t.cols.push({ name: '', type: 'text' }); saveTable(t); draw(t.cols.length - 1); } };
  $('#nt-name').addEventListener('input', (e) => { t.name = e.target.value; t.fromFile = false; saveTable(t); });
  list.addEventListener('input', (e) => {
    const el = e.target;
    if (el.dataset.colName !== undefined) t.cols[Number(el.dataset.colName)].name = el.value;
    if (el.dataset.colType !== undefined) t.cols[Number(el.dataset.colType)].type = el.value;
    saveTable(t);
    check();
  });
  list.addEventListener('keydown', (e) => { // Enter moves on to the next column, adding one after the last
    if (e.key !== 'Enter' || e.target.dataset.colName === undefined) return;
    e.preventDefault();
    const i = Number(e.target.dataset.colName);
    if (i === t.cols.length - 1) { if (e.target.value.trim()) addCol(); } else list.querySelector(`[data-col-name="${i + 1}"]`).focus();
  });
  list.addEventListener('click', (e) => {
    const b = e.target.closest('[data-col-remove]');
    if (!b) return;
    const i = Number(b.dataset.colRemove);
    t.cols.splice(i, 1);
    t.rows.forEach((r) => r.splice(i, 1)); // that column's values go with it
    t.cur.splice(i, 1);
    saveTable(t);
    draw();
  });
  $('[data-action="add-col"]').addEventListener('click', addCol);
  $('[data-action="ed-discard"]')?.addEventListener('click', () => { dropTable('edit'); location.hash = '#/tool/edit'; renderEditStart(); toast('Changes discarded.', 'info'); });
  view.querySelectorAll('[data-starter]').forEach((b) => b.addEventListener('click', () => {
    const [name, cols] = STARTERS[Number(b.dataset.starter)];
    if (t.rows.length) { toast('This table already has rows. Start a new, empty table first.', 'error'); return; }
    t.cols = cols.map(([n, type]) => ({ name: n, type }));
    dropHeaderFile();
    sheetField.hidden = true;
    if (!t.name.trim() || t.name === 'My table' || STARTERS.some(([n]) => n === t.name)) { t.name = name; $('#nt-name').value = name; }
    saveTable(t);
    draw();
  }));
  // columns from a file: the one open now, or one uploaded just for its header row
  const useColumns = async (file, { quiet } = {}) => {
    const { preview } = await api(`/files/${file.id}/preview?limit=1`);
    const got = preview.columns.filter((c) => String(c.name ?? '').trim());
    if (!got.length) throw new Error(`No column names found in ${file.filename}.`);
    t.cols = got.slice(0, NEW_TABLE.maxCols).map((c) => ({ name: String(c.name).slice(0, 60), type: kindOf(c.type) }));
    t.rows = [];
    t.cur = [];
    if (!t.name.trim() || t.name === 'My table' || STARTERS.some(([n]) => n === t.name) || t.fromFile) {
      t.name = file.filename.replace(/\.[^.]+$/, '').slice(0, 80) || t.name;
      t.fromFile = true; // a later import may rename it again; typing a name stops that
      $('#nt-name').value = t.name;
    }
    saveTable(t);
    draw();
    if (!quiet) {
      toast(got.length > NEW_TABLE.maxCols
        ? `Took the first ${NEW_TABLE.maxCols} of ${got.length} columns from ${file.filename}.`
        : `Took ${plural(Math.min(got.length, NEW_TABLE.maxCols), 'column')} from ${file.filename}.`, 'success');
    }
  };
  const hasRows = () => {
    if (!t.rows.length) return false;
    toast('This table already has rows. Start a new, empty table first.', 'error');
    return true;
  };
  const sheetField = $('#nt-sheet-field');
  const showSheets = (file) => { // a workbook: let people choose which sheet's header row to use
    sheetField.hidden = !(file.sheets?.length > 1);
    if (!sheetField.hidden) $('#nt-sheet').innerHTML = file.sheets.map((n) => opt(n, n, file.sheet)).join('');
  };
  $('[data-action="cols-open"]')?.addEventListener('click', async (e) => {
    if (hasRows()) return;
    const btn = e.currentTarget;
    btn.classList.add('busy');
    try { dropHeaderFile(); sheetField.hidden = true; await useColumns(state.file); } catch (err) { toast(err.message, 'error'); }
    btn.classList.remove('busy');
  });
  $('#nt-file')?.addEventListener('click', (e) => { if (hasRows()) e.preventDefault(); });
  $('#nt-file')?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > config.max_upload_mb * 1024 * 1024) { toast(`That file is ${(file.size / 1048576).toFixed(1)} MB. The limit is ${config.max_upload_mb} MB.`, 'error'); return; }
    const btn = $('#nt-file-btn');
    const label = btn.querySelector('span');
    btn.classList.add('busy');
    label.textContent = 'Reading…';
    try {
      const res = await uploadFile(file);
      dropHeaderFile();
      headerFile = res.file;
      await useColumns(res.file);
      showSheets(res.file);
    } catch (err) { toast(err.message, 'error'); }
    if (!btn.isConnected) return;
    btn.classList.remove('busy');
    label.textContent = 'Columns from a file';
  });
  $('#nt-sheet')?.addEventListener('change', async (e) => {
    if (!headerFile || hasRows()) return;
    const sel = e.target;
    sel.disabled = true;
    try {
      const res = await api(`/files/${headerFile.id}/sheet`, { method: 'PUT', body: { sheet: sel.value } });
      headerFile = res.file;
      await useColumns(res.file, { quiet: true });
      toast(`Using the columns of “${sel.value}”.`, 'success');
    } catch (err) { toast(err.message, 'error'); }
    sel.disabled = false;
  });
  $('[data-action="new-table"]')?.addEventListener('click', () => { drafts.new = { ...blankTable(), mode: 'new' }; draftTable = drafts.new; renderTableColumns(); toast('Started a new table.'); });
  $('#nt-next').addEventListener('click', () => {
    dropHeaderFile();
    t.stage = 'rows';
    if (t.mode !== 'edit') t.at = t.rows.length;
    saveTable(t);
    renderTableRows();
  });
  draw();
}

/** One row at a time: every column is a field in a form. Saved rows are listed underneath. */
function renderTableRows() {
  const t = draftTable;
  const cols = namedCols(t);
  t.stage = 'rows';
  t.at = Math.min(Math.max(t.at ?? t.rows.length, 0), t.rows.length);
  view.dataset.screen = 'create';
  view.innerHTML = `<header class="topbar"><button class="icon-btn" type="button" data-action="cols" aria-label="Back to columns">${ui('back')}</button>
      <span class="topbar-title">Columns</span><span class="spacer"></span>
      <button class="icon-btn glass theme-btn" type="button" data-action="theme" aria-label="Switch theme">${ui('moon', 'when-light')}${ui('sun', 'when-dark')}</button>
      <a class="icon-btn" href="#/" aria-label="Close">${ui('close')}</a></header>
    <section class="new-head">
      <h1>${t.mode === 'edit' ? `Add rows to ${esc(t.source?.filename ?? t.name)}` : esc(t.name.trim() || 'My table')}</h1>
      <span class="pill" id="nr-where" aria-live="polite"></span>
    </section>
    <form class="card glass form new-row" id="nr-form" autocomplete="off" novalidate></form>
    <section class="new-nav">
      <button class="btn btn-secondary btn-sm" type="button" data-action="prev">${ui('back')} Previous</button>
      <button class="btn btn-secondary btn-sm" type="button" data-action="delete">${ui('trash')} Delete</button>
      <button class="btn btn-secondary btn-sm" type="button" data-action="next">Next <span class="flip">${ui('back')}</span></button>
    </section>
    <section class="new-table">
      <div class="preview-head"><h2 id="nr-title">${t.mode === 'edit' ? 'All rows' : 'Your table'}</h2><span class="pill" id="nr-count"></span></div>
      <div class="field nr-find" id="nr-find-field" hidden><label class="sr-only" for="nr-find">Find a row</label>
        <input class="input" id="nr-find" type="search" placeholder="Find a row: type any value" autocomplete="off" enterkeyhint="search"></div>
      <div class="table-wrap glass" id="nr-table" tabindex="0" aria-labelledby="nr-title"></div>
      <p class="hint">${t.mode === 'edit'
        ? 'Tap a row to change it. Your changes are kept on this device until you save.'
        : 'Tap a row to change it. Your table is kept on this device, so you can come back to it.'}</p>
    </section>
    <div class="action-bar">
      <button class="btn btn-primary btn-lg btn-block" type="submit" form="nr-form" id="nr-save"></button>
      <button class="btn btn-secondary btn-block" type="button" id="nr-finish">${ui('check')} ${t.mode === 'edit' ? 'Done: download or use tools' : 'Finish: download or use tools'}</button>
    </div>`;
  const form = $('#nr-form');
  const values = () => cols.map((c) => form.elements[`c${c.i}`].value);
  const editing = () => t.at < t.rows.length;
  const draw = (focus = true) => {
    const row = editing() ? t.rows[t.at] : t.cur;
    const skip = editing() ? t.at : -1;
    form.innerHTML = cols.map((c, n) => {
      const drop = c.type !== 'date' && pastValues(t, c.i, skip).length > 0;
      const picks = quickPicks(t, c);
      const v = String(row[c.i] ?? '');
      const box = `<input class="input" id="nr-${c.i}" name="c${c.i}" value="${esc(v)}" ${c.type === 'date' ? 'type="date"' : c.type === 'number' ? 'type="text" inputmode="decimal"' : 'type="text"'}
        maxlength="2000" enterkeyhint="${n === cols.length - 1 ? 'done' : 'next'}" data-col="${c.i}"
        ${drop ? `role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="nr-list-${c.i}" autocomplete="off"` : ''}>`;
      return `<div class="field"><label class="field-label" for="nr-${c.i}">${esc(c.name)}</label>
      ${drop ? `<div class="combo">${box}
        <button type="button" class="combo-btn" data-combo-toggle="nr-${c.i}" aria-label="Show earlier values for ${esc(c.name)}" tabindex="-1">
          <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>
        <ul class="combo-list glass" id="nr-list-${c.i}" role="listbox" aria-label="Earlier values in ${esc(c.name)}" hidden></ul></div>` : box}
      ${picks.length ? `<div class="chips wrap fill-chips" role="group" aria-label="Quick fill for ${esc(c.name)}">${picks.map(([val, lab]) =>
        `<button type="button" class="chip" data-fill="${c.i}" data-value="${esc(val)}" aria-pressed="${val.toLowerCase() === v.trim().toLowerCase()}"><span>${esc(lab)}</span></button>`).join('')}</div>` : ''}
      </div>`;
    }).join('');
    form.querySelectorAll('[role="combobox"]').forEach((input) => comboSources.set(input, () => ({
      values: pastValues(t, Number(input.dataset.col), skip).slice(0, 200).map((e) => ({ value: e.v, count: e.count })), truncated: false,
    })));
    $('#nr-where').textContent = editing() ? `Row ${num(t.at + 1)} of ${num(t.rows.length)}` : `New row ${num(t.rows.length + 1)}`;
    $('#nr-save').textContent = editing() ? (t.mode === 'edit' ? 'Save this row' : 'Save changes') : 'Save row and add another';
    $('[data-action="prev"]').disabled = t.at === 0;
    $('[data-action="next"]').disabled = !editing();
    $('[data-action="delete"]').disabled = !editing();
    $('#nr-finish').disabled = !t.rows.length && blankRow(t.cur);
    drawList();
    if (focus) form.querySelector('input')?.focus({ preventScroll: !desktop.matches });
    $('#nr-table [aria-current]')?.scrollIntoView({ block: 'nearest' });
  };
  // the list of rows, narrowed by "Find a row" (shown once there are more than a few)
  const findField = $('#nr-find-field');
  let find = '';
  const LIST_MAX = 500; // a phone stays quick: past this, find narrows the list
  const drawList = () => {
    findField.hidden = t.mode !== 'edit' && t.rows.length <= 8 && !find; // a file: always; a new table: once it has grown
    const q = find.trim().toLowerCase();
    const hits = [];
    t.rows.forEach((r, i) => { if (!q || cols.some((c) => String(r[c.i] ?? '').toLowerCase().includes(q))) hits.push(i); });
    const shown = hits.length > LIST_MAX ? hits.filter((i) => Math.abs(i - t.at) < LIST_MAX / 2).slice(0, LIST_MAX) : hits;
    $('#nr-count').textContent = q ? `${num(hits.length)} of ${plural(t.rows.length, 'row')}` : shown.length < hits.length
      ? `${num(shown.length)} of ${plural(t.rows.length, 'row')} shown` : plural(t.rows.length, 'row');
    $('#nr-table').innerHTML = !t.rows.length ? '<p class="empty">No rows yet. Fill in the form and save your first row.</p>'
      : !hits.length ? '<p class="empty">No row has that. Try another word.</p>'
      : `<table><thead><tr><th scope="col" class="num-col">#</th>${cols.map((c) => `<th scope="col"><span>${esc(c.name)}</span></th>`).join('')}</tr></thead>
      <tbody>${shown.map((i) => { const r = t.rows[i]; return `<tr data-row="${i}" tabindex="0" ${i === t.at ? 'aria-current="true"' : ''}><td class="num-col">${i + 1}</td>${cols.map((c) => `<td>${esc(r[c.i] ?? '')}</td>`).join('')}</tr>`; }).join('')}</tbody></table>`;
  };
  $('#nr-find').addEventListener('input', (e) => { find = e.target.value; drawList(); });
  $('#nr-find').addEventListener('keydown', (e) => { // Enter opens the first match
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const first = $('#nr-table [data-row]');
    if (first) go(Number(first.dataset.row));
  });
  const keep = () => { // remember what's typed, so nothing is lost on reload
    const v = values();
    const full = Array(t.cols.length).fill('');
    cols.forEach((c, n) => { full[c.i] = v[n]; });
    if (editing()) t.rows[t.at] = full; else t.cur = full;
    saveTable(t);
    $('#nr-finish').disabled = !t.rows.length && blankRow(t.cur);
  };
  const pressChips = (input) => input.closest('.field').querySelectorAll('[data-fill]').forEach((b) =>
    b.setAttribute('aria-pressed', b.dataset.value.toLowerCase() === input.value.trim().toLowerCase()));
  const moveOn = (input) => {
    const inputs = [...form.querySelectorAll('input')];
    const next = inputs[inputs.indexOf(input) + 1];
    (next ?? $('#nr-save')).focus({ preventScroll: !desktop.matches });
  };
  form.addEventListener('input', (e) => {
    keep();
    if (e.target.tagName !== 'INPUT') return;
    pressChips(e.target);
    if (e.target.getAttribute('role') === 'combobox') comboRefresh(e.target);
  });
  form.addEventListener('combo-pick', (e) => moveOn(e.target)); // picked from the dropdown: on to the next field
  form.addEventListener('mousedown', (e) => { if (e.target.closest('.combo-list')) e.preventDefault(); }); // keep focus in the box
  form.addEventListener('focusin', (e) => { if (e.target.getAttribute('role') === 'combobox') comboOpen(e.target); });
  form.addEventListener('focusout', (e) => {
    const combo = e.target.closest('.combo');
    if (combo) setTimeout(() => { if (combo.isConnected && !combo.contains(document.activeElement)) comboClose($('[role="combobox"]', combo)); }, 120);
  });
  form.addEventListener('click', (e) => {
    const pick = e.target.closest('.combo-list [role="option"]');
    if (pick) { comboChoose(pick); return; }
    const toggle = e.target.closest('[data-combo-toggle]');
    if (toggle) {
      const input = $(`#${toggle.dataset.comboToggle}`);
      if (input.getAttribute('aria-expanded') === 'true') comboClose(input); else { input.focus(); comboOpen(input); }
      return;
    }
    const b = e.target.closest('[data-fill]'); // a date's quick button: fill the field and move on
    if (!b) return;
    const input = form.elements[`c${b.dataset.fill}`];
    input.value = b.dataset.value;
    keep();
    pressChips(input);
    moveOn(input);
  });
  form.addEventListener('keydown', (e) => { // Enter goes to the next field; on the last one it saves the row
    if (e.target.getAttribute('role') === 'combobox') {
      const list = $(`#${e.target.getAttribute('aria-controls')}`);
      const chosen = list && !list.hidden && list.querySelector('[aria-selected="true"]');
      if (e.key !== 'Enter' || chosen) { onComboKey(e); return; } // arrows, Esc, or Enter on a highlighted value
      comboClose(e.target);
    }
    if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
    const inputs = [...form.querySelectorAll('input')];
    const i = inputs.indexOf(e.target);
    if (i < inputs.length - 1) { e.preventDefault(); inputs[i + 1].focus(); }
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    keep();
    if (editing()) { t.at = t.mode === 'edit' ? t.at + 1 : t.rows.length; toast('Row saved.', 'success'); } else { // a file: on to the next row
      if (blankRow(t.cur)) { toast('Type something in at least one field first.', 'error'); return; }
      t.rows.push(t.cur);
      t.cur = [];
      t.at = t.rows.length;
    }
    saveTable(t);
    draw();
  });
  const go = (to) => { keep(); t.at = to; saveTable(t); draw(); };
  $('[data-action="prev"]').addEventListener('click', () => go(t.at - 1));
  $('[data-action="next"]').addEventListener('click', () => go(t.at + 1));
  $('[data-action="delete"]').addEventListener('click', () => {
    t.rows.splice(t.at, 1);
    t.at = Math.min(t.at, t.rows.length);
    saveTable(t);
    draw(false);
    toast('Row deleted.', 'info');
  });
  $('#nr-table').addEventListener('click', (e) => { const tr = e.target.closest('[data-row]'); if (tr) go(Number(tr.dataset.row)); });
  $('#nr-table').addEventListener('keydown', (e) => { const tr = e.target.closest('[data-row]'); if (tr && e.key === 'Enter') go(Number(tr.dataset.row)); });
  $('[data-action="cols"]').addEventListener('click', () => { keep(); renderTableColumns(); });
  $('#nr-finish').addEventListener('click', finishTable);
  draw();
}

const csvCell = (v) => (/[",\n\r]/.test(v) || /^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** Send the table as a file, so it can be downloaded in any format or used with every tool. */
async function finishTable() {
  const t = draftTable;
  const cols = namedCols(t);
  if (!blankRow(t.cur) && t.at >= t.rows.length) { t.rows.push(t.cur); t.cur = []; } // the row being typed counts too
  const rows = t.rows.filter((r) => !blankRow(cols.map((c) => r[c.i])));
  if (!rows.length) { toast('Add at least one row first.', 'error'); return; }
  t.at = t.rows.length;
  saveTable(t);
  const btn = $('#nr-finish');
  btn.disabled = true;
  btn.classList.add('busy');
  const csv = [cols.map((c) => csvCell(c.name)), ...rows.map((r) => cols.map((c) => csvCell(String(r[c.i] ?? ''))))].map((r) => r.join(',')).join('\r\n');
  const name = `${(t.name.trim() || 'My table').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'My table'}.csv`;
  try {
    let res = await uploadFile(new File([`${csv}\r\n`], name, { type: 'text/csv' }), () => {});
    if ((res.file.columns ?? []).map((c) => c.name ?? c).join('\u0001') !== cols.map((c) => c.name).join('\u0001')) {
      // the first line is the header row, whatever the automatic check thought
      res = await api(`/files/${res.file.id}/header`, { method: 'PUT', body: { row: 0 } }).catch(() => res);
    }
    if (state.file) forget();
    remember(res.file);
    const then = createReturn && TOOL[createReturn] && !TOOL[createReturn].creator ? createReturn : 'convert';
    if (t.mode === 'edit') { // saved: the edited file is now the one being worked on, so its draft is done
      dropTable('edit');
      toast(`Saved your changes: ${plural(rows.length, 'row')}.`, 'success');
    } else toast(`${name.replace(/\.csv$/, '')} is ready: ${plural(rows.length, 'row')}.`, 'success');
    location.hash = `#/tool/${then}`;
  } catch (err) {
    btn.disabled = false;
    btn.classList.remove('busy');
    toast(err.message, 'error');
  }
}

// ---------------------------------------------------------------------------- upload

function renderUpload() {
  const t = state.tool;
  state.stage = 'upload';
  view.dataset.screen = 'upload';
  // no tool: the Upload page from the home screen; the file is kept and any tool then opens on it
  const shown = t ? state.alias ?? t : { label: 'Upload a file', intro: 'Choose your file, try the sample, or make a table from scratch. Then pick any tool to use on it.' };
  view.innerHTML = `${topbar({ back: '#/', title: 'All tools', help: t ? helpFor(shown) : null })}
    <section class="intro">
      ${t ? `<span class="badge cat-${shown.cat}">${CATS[shown.cat]}</span>` : ''}
      <h1>${shown.label}</h1>
      <p>${shown.intro}</p>
      ${PAGE[shown.op] ? `<a class="intro-link" href="/tools/${PAGE[shown.op]}">${ui('help')} How it works, with an example</a>` : ''}
    </section>
    <section class="dropzone glass" id="drop">
      <span class="drop-icon">${ui('upload')}</span>
      <label class="btn btn-primary btn-lg" for="file">Choose a file</label>
      <input id="file" class="sr-only" type="file" accept="${ACCEPT}">
      <p class="hint">CSV, XLSX or JSON · up to ${config.max_upload_mb} MB</p>
      <div class="progress" id="progress" hidden><div class="bar"><span id="bar"></span></div><p id="ptext" aria-live="polite">Uploading…</p></div>
    </section>
    <button class="btn btn-secondary btn-block" type="button" data-action="sample">${ui('sample')} Try a sample file</button>
    <a class="btn btn-secondary btn-block" href="#/tool/create" data-action="create-here">${icon('newtable')} Create a table</a>
    <section class="how">
      <h2>How it works</h2>
      <ol>
        <li><span>1</span>Pick your file — nothing is changed yet.</li>
        <li><span>2</span>${t ? 'Choose the options and watch the preview update.' : 'Pick a tool, choose its options and watch the preview update.'}</li>
        <li><span>3</span>Download the result, or send it to another tool.</li>
      </ol>
    </section>
    ${privacy()}`;
  const input = $('#file');
  input.addEventListener('change', () => input.files[0] && startUpload(input.files[0]));
  $('[data-action="sample"]').addEventListener('click', () => startUpload(sampleFile()));
  $('[data-action="create-here"]').addEventListener('click', () => { createReturn = t ? shown.op : null; }); // come back here when it's done
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove('over')));
  drop.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) startUpload(f); });
}

async function startUpload(file) {
  if (file.size > config.max_upload_mb * 1024 * 1024) {
    toast(`That file is ${(file.size / 1048576).toFixed(1)} MB. The limit is ${config.max_upload_mb} MB.`, 'error');
    return;
  }
  const progress = $('#progress');
  progress.hidden = false;
  view.querySelectorAll('.dropzone label, [data-action="sample"]').forEach((el) => el.classList.add('busy'));
  try {
    const res = await uploadFile(file, (p) => {
      $('#bar').style.width = `${Math.round(p * 100)}%`;
      $('#ptext').textContent = p < 1 ? `Uploading… ${Math.round(p * 100)}%` : 'Reading your file…';
    });
    remember(res.file);
    if (!state.tool) { // the Upload page: back home, where every tool now works on this file
      location.hash = '#/';
      toast(`${res.file.filename} is ready. Pick a tool to use on it.`, 'success');
      return;
    }
    await enterOptions();
    if (res.file.header_row > 0) {
      toast(`Skipped ${plural(res.file.header_row, 'row')} above the column names. Tap Headers to change.`);
    }
  } catch (err) {
    progress.hidden = true;
    view.querySelectorAll('.busy').forEach((el) => el.classList.remove('busy'));
    $('#file').value = '';
    toast(err.message, 'error');
  }
}

function sampleFile(name = 'sample-orders.csv', start = 1) {
  const rows = [['Order ID', 'Customer', 'Email', 'City', 'Amount', 'Order date']];
  const people = [['  Asha Rao ', 'asha@example.com'], ['Ravi Kumar', 'ravi@example.com'], ['meera iyer', 'meera@example.com'],
    ['Dev Singh', 'dev@example.com'], ['', ''], ['Priya  Nair', 'priya@example.com']];
  const cities = ['Pune', 'Delhi', 'Mumbai', 'Bengaluru', 'Chennai'];
  for (let i = start; i < start + 40; i += 1) {
    const [person, email] = people[i % people.length];
    rows.push([1000 + i, person, email, cities[(i * 7) % cities.length], (i * 137.5) % 900 + 99,
      `2026-${String((i % 9) + 1).padStart(2, '0')}-${String((i % 27) + 1).padStart(2, '0')}`]);
    if (i % 8 === 0) rows.push([...rows.at(-1)]); // a few exact duplicates
  }
  const csv = rows.map((r) => r.map((v) => (/[",]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v)).join(',')).join('\n');
  return new File([csv], name, { type: 'text/csv' });
}

// ---------------------------------------------------------------------------- options

async function enterOptions() {
  try {
    state.cols = (await api(`/files/${state.file.id}/columns`)).columns;
  } catch (err) {
    if (err.status === 404) { remember(null); toast('That file has expired. Please upload it again.', 'error'); renderUpload(); return; }
    // a saved step stopped fitting (rare): still let the user continue from the raw data
    toast(err.message, 'error');
    state.cols = [];
  }
  state.before = state.cols[0]?.rows ?? state.file.rows;
  state.draft = defaults(state.tool, state.cols);
  applyPreset();
  if (state.tool.op === 'stack') state.draft.this_name = state.file.filename;
  state.browse = { all: false, page: 0 };
  state.other = null;
  state.otherCols = [];
  state.view = state.alias ? 'chart' : 'table';
  renderOptions();
}

function renderOptions() {
  const t = state.tool;
  state.stage = 'options';
  view.dataset.screen = 'options';
  const action = t.convert ? downloadFields('Save as', { columns: true }) : t.splitter ? splitFields() : '';
  const pivot = t.op === 'pivot';
  const chart = pivot && state.view === 'chart';
  const editing = state.editIndex !== null;
  const shown = !editing && state.alias ? state.alias : t;
  view.innerHTML = `${topbar({ back: editing ? '#/result' : '#/', title: editing ? `Edit: ${t.label}` : shown.label, help: helpFor(shown) })}
    ${fileChip()}
    ${t.convert || t.splitter ? '' : `<form id="opts" class="form" novalidate autocomplete="off"></form>`}
    ${action}
    <section class="preview" aria-labelledby="pv-title">
      <div class="preview-head"><h2 id="pv-title">Preview</h2>
        ${pivot ? `<div class="tabs" role="tablist" aria-label="Show the result as">
          <button type="button" role="tab" id="tab-table" aria-controls="pv" aria-selected="${!chart}" tabindex="${chart ? -1 : 0}">Table</button>
          <button type="button" role="tab" id="tab-chart" aria-controls="chart-panel" aria-selected="${chart}" tabindex="${chart ? 0 : -1}">Chart</button>
        </div>` : ''}
        <span class="pill" id="pv-badge" aria-live="polite"></span></div>
      <div class="pv-main" id="pv-main" ${chart ? 'hidden' : ''}>${toolbarHtml()}
        <div class="pv-box">
          <div class="table-wrap" id="pv" tabindex="0" aria-label="Preview. Press Enter to open a row." ${pivot ? 'role="tabpanel" aria-labelledby="tab-table"' : ''}><div class="skeleton"></div></div>
          <div class="pv-foot" id="pv-foot" hidden></div></div></div>
      ${pivot ? `<div class="chart-panel glass" id="chart-panel" role="tabpanel" aria-labelledby="tab-chart" ${chart ? '' : 'hidden'}>
        <div class="chart-types">${seg('charttype', CHART_TYPES, state.chart.type, 'Chart type')}</div>
        <div class="chart-stick"><div class="chart" id="chart"></div></div>
        <p class="hint" id="chart-note"></p>
        ${chartCustomiser()}
        <div class="chart-actions">
          <button type="button" class="btn btn-secondary btn-sm" data-chart-save="png">${ui('download')} PNG</button>
          <button type="button" class="btn btn-secondary btn-sm" data-chart-save="svg">${ui('download')} SVG</button>
        </div>
      </div>` : ''}
      <div class="pager" id="pv-pager" ${chart ? 'hidden' : ''}></div>
      <p class="hint" id="pv-note"></p>
    </section>
    <div class="action-bar">
      ${t.convert || t.splitter
        ? `<button class="btn btn-primary btn-lg btn-block" type="button" data-action="download">${ui('download')} Download</button>`
        : `<button type="button" class="act-note" id="act-note" hidden></button>
        <button class="btn btn-primary btn-lg btn-block" type="button" id="apply" disabled>${esc(editing ? 'Save changes' : t.verb)}</button>`}
    </div>`;
  $('#act-note')?.addEventListener('click', () => { // jump to the preview (it sits under a long form on phones)
    $(state.view === 'chart' ? '#chart-panel' : '#pv').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  });
  $('[data-action="newfile"]').addEventListener('click', newFile);
  $('[data-action="headers"]')?.addEventListener('click', toggleHeaders);
  $('[data-action="check"]').addEventListener('click', toggleHealth);
  $('[data-action="edit-rows"]')?.addEventListener('click', () => { createReturn = (state.alias ?? state.tool)?.op ?? null; }); // back here once saved
  $('#sheet')?.addEventListener('change', (e) => changeSheet(e.target.value));
  $('#pv-pager').addEventListener('click', onPager);
  wirePreview();
  if (pivot) wireChart();
  if (t.convert || t.splitter) {
    if (t.convert) wireDownload(); else wireSplit();
    showPreview(state.file.steps);
    return;
  }
  const form = $('#opts');
  renderForm();
  form.addEventListener('input', onFormInput);
  form.addEventListener('change', onFormInput);
  form.addEventListener('click', onFormClick);
  form.addEventListener('mousedown', (e) => { if (e.target.closest('.combo-list')) e.preventDefault(); }); // keep focus in the box
  form.addEventListener('focusin', (e) => { if (e.target.getAttribute('role') === 'combobox') comboOpen(e.target); });
  form.addEventListener('focusout', (e) => {
    const combo = e.target.closest('.combo');
    if (combo) setTimeout(() => { if (combo.isConnected && !combo.contains(document.activeElement)) comboClose($('[role="combobox"]', combo)); }, 120);
  });
  form.addEventListener('keydown', onComboKey);
  form.addEventListener('submit', (e) => e.preventDefault());
  $('#apply').addEventListener('click', apply);
  schedulePreview(0);
}

/** The format picker shared by Convert and the result screen. */
/** The pivot's report filter pages column, when the last step made them ("one sheet for each Region"). */
const pagesColumn = () => { const s = state.file?.steps.at(-1); return s?.op === 'pivot' ? s.pages ?? '' : ''; };

function downloadFields(label = 'Download as', { columns = false, pages = '' } = {}) {
  const stem = state.file.filename.replace(/\.[^.]+$/, '');
  return `<div class="field"><label class="field-label" for="fmt">${label}</label>${formatSelect()}</div>
    ${pages ? `<div class="field"><label class="field-label" for="by-page">For each ${esc(pages)}</label>
      <select class="input" id="by-page"></select></div>` : ''}
    <div class="pdf-opts" id="pdf-opts" hidden>
      <div class="field"><span class="field-label">Page</span>
        ${seg('orient', [['auto', 'Auto'], ['portrait', 'Portrait'], ['landscape', 'Landscape']], 'auto', 'Page orientation')}</div>
      <div class="field"><label class="field-label" for="pdf-title">Title on the first page</label>
        <input class="input" id="pdf-title" maxlength="120" placeholder="${esc(stem)}" autocomplete="off"></div>
      ${columns && state.cols.length ? `<div class="field"><span class="field-label">Columns</span>
        ${seg('pdfcols', [['all', 'All columns'], ['some', 'Choose columns']], 'all', 'Columns in the PDF')}
        <div class="col-chips" id="pdf-cols" hidden>${state.cols.map((c) => `<button type="button" class="col-chip"
          data-pdfcol="${esc(c.name)}" aria-pressed="true"><span>${esc(c.name)}</span><small>${c.type}</small></button>`).join('')}</div></div>` : ''}
    </div>`;
}

/** Seg buttons outside the options form: keep one pressed per group. */
function pressSeg(b) {
  b.closest('.seg').querySelectorAll('[data-seg]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
}

function wireDownload() {
  const fmt = $('#fmt');
  const box = $('#pdf-opts');
  const sync = () => { box.hidden = fmt.value !== 'pdf'; };
  fmt.addEventListener('change', sync);
  sync();
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-seg], [data-pdfcol]');
    if (!b) return;
    if (b.dataset.pdfcol) { b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')); return; }
    pressSeg(b);
    if (b.dataset.seg === 'pdfcols') $('#pdf-cols').hidden = b.dataset.val !== 'some';
  });
  const pages = $('#by-page') ? pagesColumn() : '';
  const pageChoices = () => { // report filter pages: sheets/sections in one file, separate files, or one table
    if (!pages) return;
    const sel = $('#by-page');
    const was = sel.value;
    const p = esc(pages);
    const choices = {
      xlsx: [['parts', `One sheet for each ${p} (one workbook)`], ['files', `One workbook for each ${p} (.zip)`]],
      pdf: [['parts', `One PDF with a section for each ${p}`], ['files', `One PDF for each ${p} (.zip)`]],
    }[fmt.value] ?? [['files', `One ${fmt.value.toUpperCase()} file for each ${p} (.zip)`]];
    choices.push(['one', 'Everything in one table']);
    sel.innerHTML = choices.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
    if (choices.some(([v]) => v === was)) sel.value = was; // keep the choice when it still applies
  };
  fmt.addEventListener('change', pageChoices);
  pageChoices();
  const opts = () => {
    const how = pages ? $('#by-page').value : 'one';
    const split = how === 'one' ? {} : { split_by: pages, drop_split: '1', ...(how === 'files' ? { files: '1' } : {}) };
    if (fmt.value !== 'pdf') return split;
    const o = { ...split, orientation: $('#pdf-opts [data-seg="orient"][aria-pressed="true"]').dataset.val, title: $('#pdf-title').value.trim() };
    if ($('#pdf-cols') && !$('#pdf-cols').hidden) {
      o.columns = [...view.querySelectorAll('[data-pdfcol][aria-pressed="true"]')].map((b) => b.dataset.pdfcol);
      if (!o.columns.length) throw new ApiError({ message: 'Choose at least one column for the PDF.' }, 0);
    }
    return o;
  };
  $('[data-action="download"]').addEventListener('click', (e) => download(fmt.value, e.currentTarget, opts));
  $('[data-action="share"]')?.addEventListener('click', (e) => share(fmt.value, e.currentTarget, opts));
}

const pageColumns = () => state.cols.filter((c) => c.distinct >= 1 && c.distinct <= 200);
const MAX_PARTS = 200;
const PART = { xlsx: 'sheet', pdf: 'page', zip: 'file' };

/** A workbook with more than one sheet can also be split into one file per sheet. */
const manySheets = () => (state.file.sheets?.length ?? 0) > 1;

function splitFields() {
  const usable = pageColumns();
  const pick = usable.find((c) => c.type === 'text') ?? usable[0];
  const old = state.split ?? {};
  const by = old.by === 'sheets' && !manySheets() ? null : old.by;
  state.split = { by: by ?? (usable.length ? 'column' : 'rows'), column: pick?.name ?? '', rows: old.rows ?? 10000,
    format: old.format ?? 'xlsx', fileType: old.fileType ?? 'csv', pages: 0 };
  const sp = state.split;
  const ways = [['column', 'By a column'], ['rows', 'Every N rows'], ...(manySheets() ? [['sheets', 'Each sheet']] : [])];
  return `<div class="field" id="split-by"><span class="field-label">Split</span>
      ${seg('splitby', ways, sp.by, 'Split')}</div>
    <div class="field" id="split-sheets" ${sp.by === 'sheets' ? '' : 'hidden'}>
      <p class="hint">Each sheet of ${esc(state.file.filename)} becomes its own file, in a .zip. Cell values are kept (not formatting or
      formulas), with the header row found on each sheet. Steps applied to this file aren’t included.</p></div>
    <div class="field" id="split-col" ${sp.by === 'column' ? '' : 'hidden'}>
      <label class="field-label" for="split">One part for each value of</label>
      ${usable.length ? `<select id="split" class="input">${usable.map((c) =>
        `<option value="${esc(c.name)}" ${c === pick ? 'selected' : ''}>${esc(c.name)} — ${plural(c.distinct, 'value')}</option>`).join('')}</select>`
        : `<p class="hint">No column has between 1 and ${MAX_PARTS} different values to split by.</p>`}
    </div>
    <div class="field" id="split-rows" ${sp.by === 'rows' ? '' : 'hidden'}>
      <label class="field-label" for="split-n">Rows in each part</label>
      <input id="split-n" class="input" type="number" inputmode="numeric" min="1" step="1" value="${sp.rows}">
    </div>
    <div class="field" id="split-format" ${sp.by === 'sheets' ? 'hidden' : ''}><span class="field-label">Save as</span>
      ${seg('splitfmt', [['xlsx', 'Sheets (.xlsx)'], ['pdf', 'PDF pages'], ['zip', 'Separate files']], sp.format, 'Save as')}
      <p class="hint" id="split-format-hint"></p></div>
    <div class="field" id="split-type" ${sp.format === 'zip' || sp.by === 'sheets' ? '' : 'hidden'}><span class="field-label">Each file as</span>
      ${seg('splittype', [['csv', 'CSV'], ['xlsx', 'XLSX'], ['pdf', 'PDF']], sp.by === 'sheets' ? 'xlsx' : sp.fileType, 'Each file as')}</div>
    <section class="pages" aria-labelledby="pages-title">
      <h2 id="pages-title">Parts</h2>
      <ol class="page-list" id="page-list"><li class="glass empty">Loading…</li></ol>
    </section>`;
}

function wireSplit() {
  const sp = state.split;
  const btn = $('[data-action="download"]');
  const list = $('#page-list');
  const label = () => {
    const zip = sp.format === 'zip' || sp.by === 'sheets';
    const unit = sp.by === 'sheets' ? (sp.sheetType === 'xlsx' ? 'workbook' : 'file') : PART[sp.format];
    btn.innerHTML = `${ui('download')} Download ${sp.pages ? plural(sp.pages, unit) : ''}${zip && sp.pages ? ' (.zip)' : ''}`;
    btn.disabled = !sp.pages || sp.pages > MAX_PARTS || (sp.by === 'column' && !sp.column);
    $('#split-format-hint').textContent = sp.format === 'zip' ? 'A .zip with one file per part — handy for upload limits.' : '';
  };
  const show = (pages) => {
    sp.pages = pages.length;
    list.innerHTML = pages.slice(0, MAX_PARTS).map(([name, n], i) => `<li class="glass"><span class="step-n">${i + 1}</span>
      <span class="page-name">${esc(name)}</span><small>${plural(n, 'row')}</small></li>`).join('');
    label();
  };
  const loadRows = () => {
    const size = Math.floor(Number(sp.rows));
    if (!(size >= 1)) { sp.pages = 0; list.innerHTML = '<li class="glass empty">Type how many rows go in each part.</li>'; label(); return; }
    const total = state.before;
    const n = Math.max(1, Math.ceil(total / size));
    if (n > MAX_PARTS) {
      sp.pages = n;
      list.innerHTML = `<li class="glass empty">That makes ${num(n)} parts — the limit is ${MAX_PARTS}. Choose bigger parts.</li>`;
      label();
      return;
    }
    show(Array.from({ length: n }, (_, i) => [`Rows ${num(i * size + 1)}–${num(Math.min((i + 1) * size, total))}`,
      Math.min(size, total - i * size)]));
  };
  const loadColumn = async () => {
    const column = sp.column;
    if (!column) { sp.pages = 0; list.innerHTML = ''; label(); return; }
    list.innerHTML = '<li class="glass empty">Loading…</li>';
    try {
      const data = await api(`/files/${state.file.id}/values?${new URLSearchParams({ column, limit: String(MAX_PARTS) })}`);
      if (sp.column !== column || sp.by !== 'column') return;
      const blanks = state.before - data.values.reduce((sum, v) => sum + v.count, 0);
      show([...data.values.map((v) => [String(v.value), v.count]), ...(blanks > 0 ? [['(blank)', blanks]] : [])]);
    } catch (err) {
      list.innerHTML = `<li class="glass empty">${esc(err.message)}</li>`;
    }
  };
  const loadSheets = async () => { // one file per sheet: the sheets and their sizes
    list.innerHTML = '<li class="glass empty">Reading the sheets…</li>';
    try {
      const { sheets } = await api(`/files/${state.file.id}/sheets`);
      if (sp.by !== 'sheets') return;
      const kept = sheets.filter((x) => x.rows);
      show(kept.map((x) => [x.name, x.rows]));
      const empty = sheets.length - kept.length;
      if (empty) list.insertAdjacentHTML('beforeend', `<li class="glass empty">${plural(empty, 'empty sheet')} left out.</li>`);
    } catch (err) {
      list.innerHTML = `<li class="glass empty">${esc(err.message)}</li>`;
    }
  };
  sp.sheetType = sp.sheetType ?? 'xlsx';
  const load = () => (sp.by === 'rows' ? loadRows() : sp.by === 'sheets' ? loadSheets() : loadColumn());
  $('#split')?.addEventListener('change', (e) => { sp.column = e.target.value; load(); });
  $('#split-n').addEventListener('input', (e) => { sp.rows = e.target.value; loadRows(); });
  view.querySelectorAll('#split-by, #split-format, #split-type').forEach((box) => box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-seg]');
    if (!b) return;
    pressSeg(b);
    if (b.dataset.seg === 'splitby') {
      sp.by = b.dataset.val;
      $('#split-col').hidden = sp.by !== 'column';
      $('#split-rows').hidden = sp.by !== 'rows';
      $('#split-sheets').hidden = sp.by !== 'sheets';
      $('#split-format').hidden = sp.by === 'sheets';
      $('#split-type').hidden = sp.by !== 'sheets' && sp.format !== 'zip';
      const type = sp.by === 'sheets' ? sp.sheetType : sp.fileType; // each way remembers its own file type
      view.querySelectorAll('[data-seg="splittype"]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.val === type)));
      load();
    } else if (b.dataset.seg === 'splitfmt') {
      sp.format = b.dataset.val;
      $('#split-type').hidden = sp.format !== 'zip';
      label();
    } else {
      if (sp.by === 'sheets') sp.sheetType = b.dataset.val; else sp.fileType = b.dataset.val;
      label();
    }
  }));
  btn.addEventListener('click', (e) => {
    if (sp.by === 'sheets') { download(sp.sheetType, e.currentTarget, { [EACH_SHEET]: '1' }); return; }
    const opts = sp.by === 'rows' ? { split_rows: String(Math.floor(Number(sp.rows))) } : { split_by: sp.column };
    if (sp.format === 'zip') download(sp.fileType, e.currentTarget, { ...opts, files: '1' });
    else download(sp.format, e.currentTarget, opts);
  });
  load();
}

function formatSelect() {
  const ext = (state.file.filename.split('.').pop() || '').toLowerCase();
  const pick = ['csv', 'json'].includes(ext) ? 'xlsx' : 'csv';
  return `<select id="fmt" class="input">${FORMATS.map(([v, l]) => `<option value="${v}" ${v === pick ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
}

// ---------------------------------------------------------------------------- form

const colsFor = (filter, source) => (source === 'other' ? state.otherCols : state.cols).filter((c) => !filter
  || (typeof filter === 'function' ? filter(c) : filter === 'text' ? c.type === 'text' : filter === 'number' ? ['integer', 'decimal'].includes(c.type)
    : filter === 'date' ? ['date', 'datetime'].includes(c.type) : true));

const opt = (v, l, sel) => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(l)}</option>`;
const colOptions = (filter, sel, placeholder = 'Choose a column', source) =>
  `<option value="" ${sel ? '' : 'selected'} disabled>${placeholder}</option>${colsFor(filter, source).map((c) => opt(c.name, c.name, sel)).join('')}`;

function seg(key, options, value, label) {
  return `<div class="seg" role="group" aria-label="${esc(label)}">${options.map(([v, l]) =>
    `<button type="button" data-seg="${key}" data-val="${esc(v)}" aria-pressed="${v === value}">${esc(l)}</button>`).join('')}</div>`;
}

const FIELD = {
  columns(f, v) {
    const all = f.optional && v === null;
    const cols = colsFor(f.filter, f.source);
    const mode = f.optional ? seg(`${f.key}__mode`, [['all', f.allLabel || 'All columns'], ['some', f.someLabel || 'Choose columns']], all ? 'all' : 'some', f.label) : '';
    if (all) return mode;
    if (!cols.length) return `${mode}<p class="hint">No ${f.filter || ''} columns in this file.</p>`;
    const chips = cols.map((c) => {
      const i = (v || []).indexOf(c.name);
      return `<button type="button" class="col-chip" data-col-toggle="${f.key}" data-col="${esc(c.name)}" aria-pressed="${i >= 0}">
        ${f.ordered && i >= 0 ? `<b>${i + 1}</b>` : ''}<span>${esc(c.name)}</span><small>${c.type}</small></button>`;
    }).join('');
    return `${mode}<div class="col-chips">${chips}</div>
      <div class="row-links"><button type="button" class="btn-link" data-col-all="${f.key}">Select all</button>
      <button type="button" class="btn-link" data-col-none="${f.key}">Clear</button></div>`;
  },
  column: (f, v) => `<select class="input" id="f-${f.key}" data-key="${f.key}">${f.optional
    ? `<option value="" ${v ? '' : 'selected'}>${esc(f.emptyLabel || 'None')}</option>${colsFor(f.filter).map((c) => opt(c.name, c.name, v)).join('')}`
    : colOptions(f.filter, v)}</select>`,
  select: (f, v) => `<select class="input" id="f-${f.key}" data-key="${f.key}">${(typeof f.options === 'function' ? f.options(state.draft) : f.options).map(([o, l]) => opt(o, l, v)).join('')}</select>`,
  choice: (f, v) => seg(f.key, f.options, v, f.label),
  text: (f, v) => `<input class="input" id="f-${f.key}" data-key="${f.key}" value="${esc(v)}" placeholder="${esc(f.placeholder || '')}">`,
  valuebox: (f, v) => { // type a value, or pick one already in the column named by another field
    const column = state.draft[f.valuesOf] ?? '';
    return `<div class="combo">
      <input class="input" id="f-${f.key}" data-key="${f.key}" value="${esc(v)}" placeholder="${esc(f.placeholder || '')}"
        role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="f-${f.key}-list" autocomplete="off" data-values-for="${esc(column)}">
      <button type="button" class="combo-btn" data-combo-toggle="f-${f.key}" aria-label="Show values in ${esc(column)}" tabindex="-1">
        <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>
      <ul class="combo-list glass" id="f-${f.key}-list" role="listbox" aria-label="Values in ${esc(column)}" hidden></ul></div>`;
  },
  number: (f, v) => `<input class="input" id="f-${f.key}" data-key="${f.key}" type="number" inputmode="decimal" value="${esc(v)}"
    ${f.min !== undefined ? `min="${f.min}"` : ''} ${f.max !== undefined ? `max="${f.max}"` : ''} step="${f.step || 1}">`,
  values(f, v) { // the values of another field's column, as chips: all of them, or the ones chosen
    const column = state.draft[f.of];
    if (!column) return '';
    const data = state.values[column];
    const all = v === null;
    const mode = seg(`${f.key}__mode`, [['all', 'All values'], ['some', 'Choose values']], all ? 'all' : 'some', f.label);
    if (all) return mode;
    if (!data || typeof data.then === 'function') { // loading: draw again when they arrive
      loadValues(column).then((d) => { state.values[column] = d; if (state.draft[f.of] === column) renderForm(); });
      return `${mode}<p class="hint">Loading values…</p>`;
    }
    const chosen = new Set((v || []).map(String));
    return `${mode}<div class="col-chips">${data.values.map((x, i) => `<button type="button" class="col-chip" data-val-toggle="${f.key}"
      data-i="${i}" aria-pressed="${chosen.has(String(x.value))}"><span>${esc(x.value)}</span><small>${num(x.count)}</small></button>`).join('')}</div>
      ${data.truncated ? `<p class="hint">Showing the ${num(data.values.length)} most common values.</p>` : ''}
      <div class="row-links"><button type="button" class="btn-link" data-val-all="${f.key}">Select all</button>
      <button type="button" class="btn-link" data-val-none="${f.key}">Clear</button></div>`;
  },
  toggle: (f, v) => `<label class="toggle"><input type="checkbox" data-key="${f.key}" ${v ? 'checked' : ''}><span class="switch" aria-hidden="true"></span><span>${esc(f.label)}</span></label>`,
  conditions(f, rows) {
    const key = f.key;
    const p = { conditions: 'c', rules: 'r', filters: 'pf' }[key] ?? key; // ids: c0col (filter), r0col (rules), pf0col (pivot)
    const noun = f.noun ?? (f.then ? 'rule' : 'condition');
    const empty = f.optional && !rows.length ? `<p class="hint">${esc(f.emptyHint ?? 'None yet.')}</p>` : '';
    return `${empty}${rows.map((c, i) => `<div class="row-card glass${f.then ? ' rule' : ''}">
      <div class="row-grid">
        ${f.then ? `<span class="rule-word" aria-hidden="true">${i ? 'Else if' : 'If'}</span>` : ''}
        <label class="sr-only" for="${p}${i}col">Column</label>
        <select class="input" id="${p}${i}col" data-list="${key}" data-i="${i}" data-prop="column" data-rerender>${colOptions(null, c.column)}</select>
        <label class="sr-only" for="${p}${i}op">Condition</label>
        <select class="input" id="${p}${i}op" data-list="${key}" data-i="${i}" data-prop="operator" data-rerender>${OPERATORS.map(([o, l]) => opt(o, l, c.operator)).join('')}</select>
        ${NO_VALUE_OPS.has(c.operator) ? '' : `<label class="sr-only" for="${p}${i}v">Value</label>
        <div class="combo">
          <input class="input" id="${p}${i}v" data-list="${key}" data-i="${i}" data-prop="value" value="${esc(c.value)}"
            role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${p}${i}list" autocomplete="off"
            data-values-for="${esc(c.column)}" data-multi="${c.operator === 'in_list'}"
            placeholder="${c.operator === 'in_list' ? 'Pick or type: Pune, Delhi…' : 'Pick or type a value'}">
          <button type="button" class="combo-btn" data-combo-toggle="${p}${i}v" aria-label="Show values for ${esc(c.column)}" tabindex="-1">
            <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>
          <ul class="combo-list glass" id="${p}${i}list" role="listbox" aria-label="Values in ${esc(c.column)}" hidden></ul>
        </div>`}
        ${f.then ? `<label class="rule-then" for="${p}${i}then"><span>then</span>
          <input class="input" id="${p}${i}then" data-list="${key}" data-i="${i}" data-prop="then" value="${esc(c.then ?? '')}" placeholder="e.g. High" autocomplete="off"></label>` : ''}
      </div>
      ${rows.length > 1 || f.optional ? `<button type="button" class="icon-btn small" data-remove="${key}" data-i="${i}" aria-label="Remove ${noun} ${i + 1}">${ui('trash')}</button>` : ''}
    </div>`).join('')}
    <button type="button" class="btn btn-secondary btn-sm" data-add="${key}">${ui('plus')} Add ${noun}</button>`;
  },
  sortkeys(f, rows) {
    return `${rows.map((k, i) => `<div class="row-card glass"><div class="row-grid two">
        <label class="sr-only" for="s${i}c">Column</label>
        <select class="input" id="s${i}c" data-list="by" data-i="${i}" data-prop="column">${colOptions(null, k.column)}</select>
        <label class="sr-only" for="s${i}o">Order</label>
        <select class="input" id="s${i}o" data-list="by" data-i="${i}" data-prop="order">${opt('asc', 'A → Z, small → large', k.order)}${opt('desc', 'Z → A, large → small', k.order)}</select>
      </div>${rows.length > 1 ? `<button type="button" class="icon-btn small" data-remove="by" data-i="${i}" aria-label="Remove sort ${i + 1}">${ui('trash')}</button>` : ''}</div>`).join('')}
      ${rows.length < 10 ? `<button type="button" class="btn btn-secondary btn-sm" data-add="by">${ui('plus')} Then by</button>` : ''}`;
  },
  aggs(f, rows) {
    return `${rows.map((a, i) => `<div class="row-card glass"><div class="row-grid two">
        <label class="sr-only" for="a${i}f">Calculation</label>
        <select class="input" id="a${i}f" data-list="aggs" data-i="${i}" data-prop="func" data-rerender>${AGG_FUNCS.map(([o, l]) => opt(o, l, a.func)).join('')}</select>
        ${a.func === 'count_rows' ? '<span class="hint inline">in each group</span>' : `<label class="sr-only" for="a${i}c">Column</label>
        <select class="input" id="a${i}c" data-list="aggs" data-i="${i}" data-prop="column">${colOptions(['sum', 'average', 'median'].includes(a.func) ? 'number' : null, a.column)}</select>`}
      </div>${rows.length > 1 ? `<button type="button" class="icon-btn small" data-remove="aggs" data-i="${i}" aria-label="Remove calculation ${i + 1}">${ui('trash')}</button>` : ''}</div>`).join('')}
      <button type="button" class="btn btn-secondary btn-sm" data-add="aggs">${ui('plus')} ${esc(f.addLabel || 'Add calculation')}</button>`;
  },
  types(f, rows) {
    return `${rows.map((r, i) => `<div class="row-card glass"><div class="row-grid two">
        <label class="sr-only" for="t${i}c">Column</label>
        <select class="input" id="t${i}c" data-list="types" data-i="${i}" data-prop="column">${colOptions(null, r.column)}</select>
        <label class="sr-only" for="t${i}t">New type</label>
        <select class="input" id="t${i}t" data-list="types" data-i="${i}" data-prop="to" data-rerender>${TYPES.map(([o, l]) => opt(o, l, r.to)).join('')}</select>
      </div>${rows.length > 1 ? `<button type="button" class="icon-btn small" data-remove="types" data-i="${i}" aria-label="Remove ${i + 1}">${ui('trash')}</button>` : ''}</div>`).join('')}
      <button type="button" class="btn btn-secondary btn-sm" data-add="types">${ui('plus')} Another column</button>`;
  },
  otherfile(f, id) {
    if (!id) {
      return `<div class="mini-drop glass" id="drop2">
        <span class="drop-icon small">${ui('upload')}</span>
        <span class="mini-drop-text"><strong>Add the file to look values up in</strong><small>CSV, XLSX or JSON · up to ${config.max_upload_mb} MB</small></span>
        <label class="btn btn-secondary btn-sm" for="file2">Choose second file</label>
        <input id="file2" class="sr-only" type="file" accept="${ACCEPT}">
        <button type="button" class="btn-link" data-action="sample2">Try a sample lookup file</button>
        <div class="progress" id="progress2" hidden><div class="bar"><span id="bar2"></span></div><p id="ptext2" aria-live="polite">Uploading…</p></div>
      </div>`;
    }
    const o = state.other;
    const sheets = o?.sheets?.length > 1
      ? `<label class="sr-only" for="sheet2">Sheet in the second file</label><select id="sheet2" class="input input-sm">${o.sheets.map((s) =>
        `<option ${s === o.sheet ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>` : '';
    return `<div class="file-chip glass second">
      <span class="file-icon combine">${icon('merge')}</span>
      <span class="file-text"><strong>${esc(o?.filename || state.draft.other_name || 'Second file')}</strong>
        <small>${o ? `${plural(o.rows, 'row')} · ${plural(state.otherCols.length, 'column')}` : 'Loading…'}</small></span>
      <span class="file-actions">${sheets}
      ${o && hasHeaderRow(o) ? '<button class="btn-link" type="button" data-action="other-headers" aria-expanded="false" aria-controls="header-pick2">Headers</button>' : ''}
      <button class="btn-link" type="button" data-action="other-change">Change</button></span>
    </div>
    <section class="header-pick glass" id="header-pick2" aria-labelledby="header-pick2-title" hidden></section>`;
  },
  stackfiles(f, files) {
    const list = files.map((x, i) => `<li class="file-chip glass second">
      <span class="file-icon combine">${icon('stack')}</span>
      <span class="file-text"><strong>${esc(x.name)}</strong><small>${x.rows != null ? `${plural(x.rows, 'row')} · ${plural(x.columns, 'column')}` : 'Added'}</small></span>
      <span class="file-actions">${hasHeaderRow(x) ? `<button class="btn-link" type="button" data-stack-headers="${i}"
        aria-expanded="false" aria-controls="header-pick3" aria-label="Headers of ${esc(x.name)}">Headers</button>` : ''}
      <button class="btn-link" type="button" data-stack-remove="${i}" aria-label="Remove ${esc(x.name)}">Remove</button></span>
    </li>`).join('');
    return `${files.length ? `<ol class="stack-list">${list}</ol>
      <section class="header-pick glass" id="header-pick3" aria-labelledby="header-pick3-title" hidden></section>` : ''}
      <div class="mini-drop glass" id="drop3">
        <span class="drop-icon small">${ui('upload')}</span>
        <span class="mini-drop-text"><strong>${files.length ? 'Add another file' : 'Add the files to put underneath'}</strong><small>Choose one or several · CSV, XLSX or JSON</small></span>
        <label class="btn btn-secondary btn-sm" for="file3">${files.length ? 'Choose more files' : 'Choose files'}</label>
        <input id="file3" class="sr-only" type="file" accept="${ACCEPT}" multiple>
        ${files.length ? '' : '<button type="button" class="btn-link" data-action="sample3">Try a sample: next month\'s orders</button>'}
        <div class="progress" id="progress3" hidden><div class="bar"><span id="bar3"></span></div><p id="ptext3" aria-live="polite">Uploading…</p></div>
      </div>`;
  },
  joinkeys(f, rows) {
    return `${rows.map((k, i) => `<div class="row-card glass"><div class="row-grid two join">
        <label class="sr-only" for="k${i}l">Column in this file</label>
        <select class="input" id="k${i}l" data-list="keys" data-i="${i}" data-prop="left">${colOptions(null, k.left, 'Column here')}</select>
        <span class="eq" aria-hidden="true">=</span>
        <label class="sr-only" for="k${i}r">Matching column in the second file</label>
        <select class="input" id="k${i}r" data-list="keys" data-i="${i}" data-prop="right">${colOptions(null, k.right, 'In second file', 'other')}</select>
      </div>${rows.length > 1 ? `<button type="button" class="icon-btn small" data-remove="keys" data-i="${i}" aria-label="Remove match ${i + 1}">${ui('trash')}</button>` : ''}</div>`).join('')}
      ${rows.length < 5 ? `<button type="button" class="btn btn-secondary btn-sm" data-add="keys">${ui('plus')} Match on another column too</button>` : ''}`;
  },
  rename(f, mapping) {
    return `<div class="rename-list">${state.cols.map((c, i) => `<div class="rename-row">
      <label for="r${i}">${esc(c.name)}</label>
      <input class="input" id="r${i}" data-rename="${esc(c.name)}" value="${esc(mapping[c.name] || '')}" placeholder="${esc(c.name)}">
    </div>`).join('')}</div>`;
  },
};

const NEW_ROW = {
  keys: () => ({ left: state.cols[0]?.name ?? '', right: state.otherCols[0]?.name ?? '' }),
  conditions: () => ({ column: state.cols[0]?.name ?? '', operator: 'equals', value: '' }),
  rules: () => ({ column: state.cols[0]?.name ?? '', operator: 'equals', value: '', then: '' }),
  filters: () => ({ column: (state.cols.find((c) => c.type === 'text') ?? state.cols[0])?.name ?? '', operator: 'equals', value: '' }),
  by: () => ({ column: state.cols[0]?.name ?? '', order: 'asc' }),
  aggs: () => ({ func: 'sum', column: colsFor('number')[0]?.name ?? '' }),
  types: () => ({ column: state.cols[0]?.name ?? '', to: 'text' }),
};

function renderForm() {
  const t = state.tool;
  const d = state.draft;
  const box = $('#opts');
  const before = box.dataset.shown ? new Set(box.dataset.shown.split(' ')) : null; // fields on screen before this change
  const shown = t.fields.filter((f) => !f.show || f.show(d));
  box.dataset.shown = shown.map((f) => f.key).join(' ');
  box.innerHTML = shown.map((f) => {
    const control = FIELD[f.type](f, d[f.key]);
    const enter = before && !before.has(f.key) ? ' enter' : ''; // new because of a choice just made: unfold
    if (f.type === 'toggle') return `<div class="field${enter}">${control}</div>`;
    const labelled = ['text', 'valuebox', 'number', 'column', 'select'].includes(f.type);
    return `<div class="field${enter}" data-field="${f.key}">
      ${labelled ? `<label class="field-label" for="f-${f.key}">${esc(f.label)}</label>` : `<span class="field-label">${esc(f.label)}</span>`}
      ${control}</div>`;
  }).join('');
}

function onFormInput(e) {
  const el = e.target;
  const d = state.draft;
  if (el.id === 'file2') { if (e.type === 'change' && el.files[0]) startOtherUpload(el.files[0]); return; }
  if (el.id === 'file3') { if (e.type === 'change' && el.files.length) startStackUpload([...el.files]); return; }
  if (el.id === 'sheet2') { if (e.type === 'change') changeOtherSheet(el.value); return; }
  if (el.dataset.key) {
    d[el.dataset.key] = el.type === 'checkbox' ? el.checked : el.value;
    for (const f of state.tool.fields) if (f.of === el.dataset.key) d[f.key] = f.default ?? null; // values of another column
    if (e.type === 'change' && (el.tagName === 'SELECT' || el.type === 'checkbox')) renderForm();
  } else if (el.dataset.list) {
    d[el.dataset.list][Number(el.dataset.i)][el.dataset.prop] = el.value;
    if (e.type === 'change' && 'rerender' in el.dataset) renderForm();
  } else if (el.dataset.rename !== undefined) {
    d.mapping[el.dataset.rename] = el.value;
  } else return;
  if (e.type === 'input' && el.getAttribute('role') === 'combobox') comboRefresh(el);
  if (e.type === 'input' || el.tagName === 'SELECT' || el.type === 'checkbox') schedulePreview();
}

function onFormClick(e) {
  const pick = e.target.closest('.combo-list [role="option"]');
  if (pick) { comboChoose(pick); return; }
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.action === 'sample2') { startOtherUpload(sampleLookupFile()); return; }
  if (b.dataset.action === 'other-change') { changeOther(); return; }
  if (b.dataset.action === 'other-headers') {
    toggleHeaderPanel($('#header-pick2'), b, state.draft.other, { then: (meta) => useOther(meta) });
    return;
  }
  if (b.dataset.stackHeaders) {
    const i = Number(b.dataset.stackHeaders);
    const f = state.draft.files[i];
    toggleHeaderPanel($('#header-pick3'), b, f.id, {
      then: (meta) => {
        Object.assign(state.draft.files[i], { rows: meta.rows, columns: meta.columns.length });
        renderForm();
        schedulePreview(0);
      },
    });
    return;
  }
  if (b.dataset.action === 'sample3') { startStackUpload([sampleFile('sample-orders-next-month.csv', 41)]); return; }
  if (b.dataset.stackRemove) { removeStackFile(Number(b.dataset.stackRemove)); return; }
  if (b.dataset.comboToggle) {
    const input = $(`#${b.dataset.comboToggle}`);
    if (input.getAttribute('aria-expanded') === 'true') comboClose(input); else { input.focus(); comboOpen(input); }
    return;
  }
  const d = state.draft;
  if (b.dataset.valToggle || b.dataset.valAll || b.dataset.valNone) { // report filter values
    const key = b.dataset.valToggle || b.dataset.valAll || b.dataset.valNone;
    const f = state.tool.fields.find((x) => x.key === key);
    const list = state.values[d[f.of]]?.values ?? [];
    if (b.dataset.valAll) d[key] = list.map((x) => x.value);
    else if (b.dataset.valNone) d[key] = [];
    else {
      const v = list[Number(b.dataset.i)].value;
      d[key] = (d[key] || []).some((x) => String(x) === String(v)) ? d[key].filter((x) => String(x) !== String(v)) : [...(d[key] || []), v];
    }
    renderForm();
    schedulePreview();
    return;
  }
  if (b.dataset.seg) {
    const key = b.dataset.seg;
    if (key.endsWith('__mode')) {
      const k = key.slice(0, -6);
      d[k] = b.dataset.val === 'all' ? null : [];
    } else d[key] = b.dataset.val;
  } else if (b.dataset.colToggle) {
    const k = b.dataset.colToggle;
    const list = d[k] || [];
    const c = b.dataset.col;
    d[k] = list.includes(c) ? list.filter((x) => x !== c) : [...list, c];
  } else if (b.dataset.colAll) {
    const f = state.tool.fields.find((x) => x.key === b.dataset.colAll);
    d[f.key] = colsFor(f.filter, f.source).map((c) => c.name);
  } else if (b.dataset.colNone) {
    d[b.dataset.colNone] = [];
  } else if (b.dataset.add) {
    d[b.dataset.add].push(NEW_ROW[b.dataset.add]());
  } else if (b.dataset.remove) {
    d[b.dataset.remove].splice(Number(b.dataset.i), 1);
  } else return;
  const focusKey = b.dataset.seg ? `[data-seg="${b.dataset.seg}"][data-val="${CSS.escape(b.dataset.val)}"]`
    : b.dataset.colToggle ? `[data-col-toggle="${b.dataset.colToggle}"][data-col="${CSS.escape(b.dataset.col)}"]` : null;
  renderForm();
  if (focusKey) $(focusKey, $('#opts'))?.focus();
  schedulePreview();
}

// ---------------------------------------------------------------------------- merge: the second file

async function startOtherUpload(file) {
  if (file.size > config.max_upload_mb * 1024 * 1024) {
    toast(`That file is ${(file.size / 1048576).toFixed(1)} MB. The limit is ${config.max_upload_mb} MB.`, 'error');
    return;
  }
  const progress = $('#progress2');
  progress.hidden = false;
  try {
    const res = await uploadFile(file, (p) => {
      $('#bar2').style.width = `${Math.round(p * 100)}%`;
      $('#ptext2').textContent = p < 1 ? `Uploading… ${Math.round(p * 100)}%` : 'Reading your file…';
    });
    await useOther(res.file);
  } catch (err) {
    if ($('#progress2')) $('#progress2').hidden = true;
    toast(err.message, 'error');
  }
}

async function loadOther(id) {
  try {
    state.other = (await api(`/files/${id}`)).file;
    state.otherCols = (await api(`/files/${id}/columns`)).columns;
    return true;
  } catch {
    state.other = null;
    state.otherCols = [];
    return false;
  }
}

/** Matching columns: a column with the same name in both files if there is one (text first). */
function defaultKeys() {
  const byName = new Map(state.otherCols.map((c) => [c.name.toLowerCase(), c.name]));
  const shared = [...state.cols].sort((a, b) => (a.type === 'text' ? -1 : 0) - (b.type === 'text' ? -1 : 0))
    .find((c) => byName.has(c.name.toLowerCase()));
  if (shared) return [{ left: shared.name, right: byName.get(shared.name.toLowerCase()) }];
  return [{ left: (state.cols.find((c) => c.type === 'text') ?? state.cols[0])?.name ?? '', right: state.otherCols[0]?.name ?? '' }];
}

async function useOther(meta) {
  await loadOther(meta.id);
  Object.assign(state.draft, { other: meta.id, other_name: meta.filename, keys: defaultKeys(), columns: null });
  renderForm();
  schedulePreview(0);
}

async function changeOtherSheet(sheet) {
  try {
    const res = await api(`/files/${state.draft.other}/sheet`, { method: 'PUT', body: { sheet } });
    await useOther(res.file);
  } catch (err) { toast(err.message, 'error'); }
}

function changeOther() {
  const id = state.draft.other;
  const inUse = state.file.steps.some((s) => s.op === 'merge' && s.other === id);
  if (id && !inUse) api(`/files/${id}`, { method: 'DELETE' }).catch(() => {}); // privacy: delete right away
  Object.assign(state.draft, { other: '', other_name: '', keys: [], columns: null });
  state.other = null;
  state.otherCols = [];
  renderForm();
  schedulePreview(0);
}

function sampleLookupFile() {
  const csv = 'City,Region,State\nPune,West,Maharashtra\nMumbai,West,Maharashtra\nDelhi,North,Delhi\n'
    + 'Bengaluru,South,Karnataka\nChennai,South,Tamil Nadu\nHyderabad,South,Telangana\n';
  return new File([csv], 'city-regions.csv', { type: 'text/csv' });
}

// ---------------------------------------------------------------------------- stack: more files

/** Editing a Stack step: show each file's size, and drop files that have expired. */
async function loadStackFiles() {
  const d = state.draft;
  d.this_name = d.this_name || state.file.filename;
  const kept = [];
  for (const f of d.files) {
    try {
      const meta = (await api(`/files/${f.id}`)).file;
      kept.push({ ...f, rows: meta.rows, columns: meta.columns.length });
    } catch { toast(`${f.name} has expired. Please add it again.`, 'error'); }
  }
  d.files = kept;
}

async function startStackUpload(files) {
  const big = files.find((f) => f.size > config.max_upload_mb * 1024 * 1024);
  if (big) { toast(`${big.name} is ${(big.size / 1048576).toFixed(1)} MB. The limit is ${config.max_upload_mb} MB.`, 'error'); return; }
  $('#progress3').hidden = false;
  let added = 0;
  for (const [n, file] of files.entries()) {
    try {
      const res = await uploadFile(file, (p) => {
        if (!$('#bar3')) return;
        $('#bar3').style.width = `${Math.round(p * 100)}%`;
        const which = files.length > 1 ? ` ${n + 1} of ${files.length}` : '';
        $('#ptext3').textContent = p < 1 ? `Uploading${which}… ${Math.round(p * 100)}%` : `Reading file${which}…`;
      });
      const f = res.file;
      state.draft.files.push({ id: f.id, name: f.filename, rows: f.rows, columns: f.columns.length });
      added += 1;
    } catch (err) {
      toast(`${file.name}: ${err.message}`, 'error');
    }
  }
  renderForm();
  if (added) schedulePreview(0);
}

function removeStackFile(i) {
  const [gone] = state.draft.files.splice(i, 1);
  const inUse = state.file.steps.some((s) => s.op === 'stack' && s.others.includes(gone.id));
  if (!inUse) api(`/files/${gone.id}`, { method: 'DELETE' }).catch(() => {}); // privacy: delete right away
  renderForm();
  schedulePreview(0);
}

/** Files a step reads besides the main one (Merge's second file, Stack's files). */
const otherFiles = (step) => (step.op === 'merge' ? [step.other] : step.op === 'stack' ? step.others : []);

// ---------------------------------------------------------------------------- pivot chart

const CHART_TYPES = [['column', 'Column'], ['bar', 'Bar'], ['line', 'Line'], ['area', 'Area'], ['pie', 'Pie'], ['donut', 'Donut']];
const PALETTE_NAMES = { theme: 'Gridglass', ocean: 'Ocean', sunset: 'Sunset', forest: 'Forest', berry: 'Berry', mono: 'Grey' };

function chartCustomiser() {
  const c = state.chart;
  const swatches = Object.keys(PALETTES).map((key) => {
    const cols = themeColors(key).series.slice(0, 5);
    return `<button type="button" class="swatch" data-palette="${key}" aria-pressed="${c.palette === key}" aria-label="${PALETTE_NAMES[key]} colours">
      <svg viewBox="0 0 50 14" aria-hidden="true">${cols.map((col, i) => `<rect x="${i * 10}" width="10" height="14" fill="${col}"/>`).join('')}</svg>
      <span>${PALETTE_NAMES[key]}</span></button>`;
  }).join('');
  const toggle = (key, label) => `<label class="toggle"><input type="checkbox" data-chart-opt="${key}" ${c[key] ? 'checked' : ''}><span class="switch" aria-hidden="true"></span><span>${label}</span></label>`;
  return `<details class="chart-custom" id="chart-custom"${state.chartCustomOpen ? ' open' : ''}>
    <summary>Customise the chart</summary>
    <div class="chart-fields">
      <div class="field"><label class="field-label" for="ch-title">Title</label>
        <input class="input" id="ch-title" data-chart-text="title" value="${esc(c.title)}" maxlength="70" placeholder="e.g. Sales by city" autocomplete="off"></div>
      <div class="field two-inputs" id="ch-axes"><span class="field-label">Axis titles</span>
        <label class="sr-only" for="ch-x">Across the bottom</label><input class="input" id="ch-x" data-chart-text="xTitle" value="${esc(c.xTitle)}" maxlength="60" placeholder="Across, e.g. City" autocomplete="off">
        <label class="sr-only" for="ch-y">Up the side</label><input class="input" id="ch-y" data-chart-text="yTitle" value="${esc(c.yTitle)}" maxlength="50" placeholder="Up, e.g. Sales (₹)" autocomplete="off"></div>
      <div class="field"><span class="field-label">Colours</span><div class="swatches">${swatches}</div></div>
      <div class="field"><span class="field-label">Order</span>
        ${seg('chsort', [['none', 'As in table'], ['desc', 'Largest first'], ['asc', 'Smallest first'], ['az', 'A → Z']], c.sort, 'Order')}</div>
      <div class="field"><span class="field-label">Show</span>
        ${seg('chtop', [['0', 'All'], ['5', 'Top 5'], ['10', 'Top 10'], ['20', 'Top 20']], String(c.top), 'Show')}</div>
      <div class="field"><span class="field-label">Numbers</span>
        ${seg('chnum', [['short', 'Short (1.2L)'], ['full', 'Full (1,23,456)']], c.numbers, 'Numbers')}</div>
      <div class="field"><span class="field-label">Shape</span>
        ${seg('chshape', [['wide', 'Wide'], ['square', 'Square'], ['tall', 'Tall']], c.shape, 'Shape')}</div>
      <div class="field toggles">
        ${toggle('labels', 'Show data labels on the chart')}
        <div class="field" id="ch-labelas" ${c.labels ? '' : 'hidden'}><span class="field-label">Labels show</span>
          <div class="label-parts" role="group" aria-label="Labels show">${labelChips(c)}</div></div>
        ${toggle('legend', 'Show the legend')}
        ${toggle('grid', 'Show grid lines')}
        <span id="ch-stack-wrap">${toggle('stacked', 'Stack the series')}</span>
      </div>
      <button type="button" class="btn-link" data-chart-reset>Reset the look</button>
    </div>
  </details>`;
}

const SEG_OPT = { chsort: 'sort', chtop: 'top', chnum: 'numbers', chshape: 'shape' };

/** Name / Value / % switches for the data labels; Name only on pies and donuts (other charts have an axis). */
function labelChips(c) {
  const on = labelParts(c);
  const round = c.type === 'pie' || c.type === 'donut';
  return [['name', 'Name'], ['value', 'Value'], ['percent', '%']].map(([k, l]) => `<button type="button" class="col-chip"
    data-labelpart="${k}" aria-pressed="${on[k]}" ${k === 'name' && !round ? 'hidden' : ''}><span>${l}</span></button>`).join('');
}

function wireChart() {
  const tabs = [$('#tab-table'), $('#tab-chart')];
  const select = (view) => {
    state.view = view;
    const chart = view === 'chart';
    tabs.forEach((t) => {
      const on = (t.id === 'tab-chart') === chart;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
    });
    $('#pv-main').hidden = chart;
    $('#pv-pager').hidden = chart;
    $('#chart-panel').hidden = !chart;
    if (chart) renderChart();
  };
  tabs.forEach((t) => t.addEventListener('click', () => select(t.id === 'tab-chart' ? 'chart' : 'table')));
  $('.tabs').addEventListener('keydown', (e) => { // arrow keys move between tabs
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const next = state.view === 'chart' ? tabs[0] : tabs[1];
    select(next.id === 'tab-chart' ? 'chart' : 'table');
    next.focus();
  });
  const panel = $('#chart-panel');
  panel.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.seg === 'charttype' || SEG_OPT[b.dataset.seg]) {
      pressSeg(b);
      if (b.dataset.seg === 'charttype') {
        state.chart.type = b.dataset.val;
        const chips = $('.label-parts');
        if (chips) chips.innerHTML = labelChips(state.chart);
      }
      else state.chart[SEG_OPT[b.dataset.seg]] = b.dataset.seg === 'chtop' ? Number(b.dataset.val) : b.dataset.val;
      renderChart();
    } else if (b.dataset.labelpart) {
      const round = state.chart.type === 'pie' || state.chart.type === 'donut';
      const on = labelParts(state.chart);
      on[b.dataset.labelpart] = !on[b.dataset.labelpart];
      const list = Object.keys(on).filter((k) => on[k] && (k !== 'name' || round));
      if (!list.length) return; // keep at least one
      state.chart.labelAs = list;
      $('.label-parts').innerHTML = labelChips(state.chart);
      renderChart();
    } else if (b.dataset.palette) {
      state.chart.palette = b.dataset.palette;
      panel.querySelectorAll('[data-palette]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      renderChart();
    } else if ('chartReset' in b.dataset) {
      const { title, xTitle, yTitle, type } = state.chart; // keep the words and the type; reset the look
      state.chart = { ...DEFAULT_OPTIONS, title, xTitle, yTitle, type };
      $('#chart-custom').outerHTML = chartCustomiser();
      renderChart();
    } else if (b.dataset.chartSave) {
      const data = chartReady();
      if (!data) return;
      const svg = chartSVG(data, themeColors(state.chart.palette), { ...state.chart, background: true });
      const stem = (state.chart.title || state.file.filename.replace(/\.[^.]+$/, '')).replace(/[\\/:*?"<>|]+/g, '-');
      await withBusy(b, async () => {
        const { blob, name } = await saveChart(svg, `${stem}-${state.chart.type}-chart`, b.dataset.chartSave);
        await saveBlob(blob, name);
      });
    }
  });
  let typing;
  panel.addEventListener('input', (e) => {
    const el = e.target;
    if (el.dataset.chartText) {
      state.chart[el.dataset.chartText] = el.value;
      clearTimeout(typing);
      typing = setTimeout(renderChart, 250);
    } else if (el.dataset.chartOpt) {
      state.chart[el.dataset.chartOpt] = el.checked;
      if (el.dataset.chartOpt === 'labels') $('#ch-labelas').hidden = !el.checked;
      renderChart();
    }
  });
  panel.addEventListener('toggle', (e) => { if (e.target.id === 'chart-custom') state.chartCustomOpen = e.target.open; }, true);
  if (state.view === 'chart') renderChart();
}

let chartWidth = 0;
window.addEventListener('resize', () => { // rotate or resize: redraw at the new width
  const el = $('#chart');
  if (!el || el.offsetParent === null || Math.abs(el.clientWidth - chartWidth) < 24) return;
  chartWidth = el.clientWidth;
  clearTimeout(window.chartResize);
  window.chartResize = setTimeout(renderChart, 120);
});

/** The preview as chart data, sorted and trimmed the way the options say; null when there's nothing to draw. */
function chartReady() {
  const data = state.pvData ? chartData(state.pvData) : null;
  return data && !data.error ? arrange(data, state.chart) : null;
}

function renderChart() {
  const el = $('#chart');
  if (!el) return;
  const note = $('#chart-note');
  const c = state.chart;
  const raw = state.pvData ? chartData(state.pvData) : { error: 'Finish the pivot options to see a chart.' };
  $('#chart-panel').querySelectorAll('[data-chart-save]').forEach((b) => { b.disabled = Boolean(raw.error); });
  if (raw.error) {
    el.innerHTML = `<p class="empty">${esc(raw.error)}</p>`;
    note.textContent = '';
    return;
  }
  const data = arrange(raw, c);
  const round = c.type === 'pie' || c.type === 'donut';
  const stackable = data.series.length > 1 && !round && c.type !== 'line';
  const wrap = $('#ch-stack-wrap');
  if (wrap) wrap.hidden = !stackable;
  el.dataset.shape = c.shape;
  el.innerHTML = chartSVG(data, themeColors(c.palette), { ...c, fit: el.clientWidth || undefined });
  // Options scroll in below the pinned chart, never behind it (CSS reads this for scroll-margin-top).
  $('#chart-panel').style.setProperty('--stick-h', `${el.parentElement.offsetHeight}px`);
  note.textContent = [
    round && data.series.length > 1 ? `The ${c.type} shows ${data.series[0].name}.` : '',
    data.truncated ? `Showing the first ${MAX_CATEGORIES} of ${num(data.total)} ${data.categoryName} values. Use Show: Top 10 to group the rest.` : '',
  ].filter(Boolean).join(' ');
}

// ---------------------------------------------------------------------------- value dropdown (combobox)
// The filter's value box: tap for the column's real values (with counts), or type anything.

async function loadValues(column, q = '') {
  const key = q ? `${column}\u0000${q.toLowerCase()}` : column;
  if (!state.values[key]) {
    const qs = new URLSearchParams({ column, limit: '200', ...(q ? { q } : {}), ...(state.editIndex !== null ? { upto: state.editIndex } : {}) });
    state.values[key] = api(`/files/${state.file.id}/values?${qs}`).catch(() => ({ values: [], truncated: false }));
  }
  return state.values[key];
}

const comboToken = (input) => (input.dataset.multi === 'true' ? input.value.split(',').pop() : input.value).trim().toLowerCase();

/** Boxes whose values come from the page, not the server (Create a table): input → () => ({ values: [{value, count}] }). */
const comboSources = new WeakMap();

let comboSearch;
async function comboOpen(input) {
  const column = input.dataset.valuesFor;
  const local = comboSources.get(input);
  if (!column && !local) return;
  delete input.dataset.chosen; // opening on purpose shows the list again
  const asked = performance.now();
  const data = local ? local() : await loadValues(column);
  if (Number(input.dataset.closedAt || 0) > asked) return; // closed (Esc, a pick) while the values were loading
  if (document.activeElement !== input && input.getAttribute('aria-expanded') !== 'true') return;
  comboRender(input, data);
}

async function comboRefresh(input) {
  const local = comboSources.get(input);
  if (local) { comboRender(input, local()); return; }
  if (!input.dataset.valuesFor) return;
  const data = await loadValues(input.dataset.valuesFor);
  comboRender(input, data);
  const token = comboToken(input);
  if (data.truncated && token) { // more values on the server than we have here: ask for matches
    clearTimeout(comboSearch);
    comboSearch = setTimeout(async () => {
      const more = await loadValues(input.dataset.valuesFor, token);
      if (comboToken(input) === token) comboRender(input, more);
    }, 250);
  }
}

function comboRender(input, data) {
  const list = $(`#${input.getAttribute('aria-controls')}`);
  if (!list) return;
  if (input.dataset.chosen !== undefined && input.dataset.chosen === input.value) { comboClose(input); return; } // just picked
  delete input.dataset.chosen;
  const token = comboToken(input);
  const taken = input.dataset.multi === 'true'
    ? new Set(input.value.split(',').slice(0, -1).map((v) => v.trim().toLowerCase())) : new Set();
  const matches = data.values
    .filter((v) => !taken.has(String(v.value).toLowerCase()))
    .filter((v) => !token || String(v.value).toLowerCase().includes(token))
    .slice(0, 100);
  if (input.dataset.multi !== 'true' && matches.length === 1 && String(matches[0].value).toLowerCase() === token) {
    comboClose(input); // what you typed is exactly the only match: nothing left to pick
    return;
  }
  list.innerHTML = matches.length
    ? matches.map((v, k) => `<li role="option" id="${list.id}-${k}" data-value="${esc(v.value)}" aria-selected="false">
        <span>${esc(v.value)}</span><small>${num(v.count)}</small></li>`).join('')
      + (data.truncated && !token ? `<li class="combo-more" aria-hidden="true">Type to search all ${num(data.distinct)} values</li>` : '')
    : `<li class="combo-more" aria-hidden="true">${token ? 'No match — your typed value will be used' : 'No values'}</li>`;
  if (!matches.length && comboSources.has(input)) { comboClose(input); return; } // a new value: nothing to show
  const opening = list.hidden;
  list.hidden = false;
  input.setAttribute('aria-expanded', 'true');
  input.removeAttribute('aria-activedescendant');
  if (opening) keepAboveBar(list);
}

/** On phones the action button sticks to the bottom; scroll so an opened list isn't hidden behind it. */
function keepAboveBar(list) {
  const bar = $('.action-bar');
  if (!bar || getComputedStyle(bar).position !== 'sticky') return;
  const over = list.getBoundingClientRect().bottom + 8 - bar.getBoundingClientRect().top;
  if (over > 0) window.scrollBy({ top: over, behavior: 'instant' });
}

function comboClose(input) {
  if (!input) return;
  input.dataset.closedAt = String(performance.now());
  // its own list: after a redraw a stale box must not shut the new list that has the same id
  const list = input.closest('.combo')?.querySelector('.combo-list') ?? $(`#${input.getAttribute('aria-controls')}`);
  if (list) list.hidden = true;
  input.setAttribute('aria-expanded', 'false');
  input.removeAttribute('aria-activedescendant');
}

function comboChoose(li) {
  const input = li.closest('.combo').querySelector('[role="combobox"]');
  const value = li.dataset.value;
  if (input.dataset.multi === 'true') {
    const parts = input.value.split(',').slice(0, -1).map((v) => v.trim()).filter(Boolean);
    input.value = `${[...parts, value].join(', ')}, `;
  } else {
    input.value = value;
    input.dataset.chosen = value; // keep the list shut until the user types again
  }
  input.dispatchEvent(new Event('input', { bubbles: true })); // updates the draft and the preview
  if (input.dataset.multi === 'true') input.focus(); else comboClose(input);
  input.dispatchEvent(new CustomEvent('combo-pick', { bubbles: true }));
}

function onComboKey(e) {
  const input = e.target;
  if (input.getAttribute('role') !== 'combobox') return;
  const list = $(`#${input.getAttribute('aria-controls')}`);
  const options = [...list.querySelectorAll('[role="option"]')];
  const current = options.findIndex((o) => o.getAttribute('aria-selected') === 'true');
  const move = (k) => {
    options.forEach((o, j) => o.setAttribute('aria-selected', String(j === k)));
    if (options[k]) { input.setAttribute('aria-activedescendant', options[k].id); options[k].scrollIntoView({ block: 'nearest' }); }
  };
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (list.hidden) comboOpen(input); else move(Math.min(current + 1, options.length - 1));
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    move(Math.max(current - 1, 0));
  } else if (e.key === 'Enter') {
    e.preventDefault();
    if (current >= 0) comboChoose(options[current]); else comboClose(input);
  } else if (e.key === 'Escape') {
    comboClose(input);
  }
}

// ---------------------------------------------------------------------------- preview

let previewTimer;
let previewSeq = 0;

function schedulePreview(delay = 350) {
  state.previewOk = false;
  const btn = $('#apply');
  if (btn) btn.disabled = true;
  clearTimeout(previewTimer);
  state.browse.page = 0; // options changed: back to the first page
  previewTimer = setTimeout(() => {
    const hint = incomplete(state.tool, state.draft);
    if (hint) { showPreview(baseSteps(), null, hint); return; } // show the data as it is, plus what's missing
    const step = toStep(state.tool, state.draft);
    showPreview([...baseSteps(), step], step);
  }, delay);
}

/** "Downloads as one sheet for each City (5 sheets)." */
function pagesNote(step) {
  const n = step.report_values?.length || state.cols.find((c) => c.name === step.pages)?.distinct || 0;
  return `Downloads as one sheet for each ${step.pages}${n ? ` (${plural(n, 'sheet')})` : ''}, each with this layout.`;
}

let lastPreview = null; // what's on screen, so the pager can ask for another page of it

async function showPreview(steps, step, hint = null) {
  lastPreview = { steps, step, hint };
  const seq = ++previewSeq;
  const box = $('#pv');
  if (!box) return; // the options screen was left before this preview was due (e.g. Apply pressed at once)
  const badge = $('#pv-badge');
  const note = $('#pv-note');
  box.classList.add('loading');
  try {
    const offset = state.browse.all ? state.browse.page * config.page_rows : 0;
    // Report filter pages: preview the pivot as one table (without the page column); a note says how it splits.
    const paged = !hint && step?.op === 'pivot' && step.pages;
    // Update rows: by default the preview shows only the rows it picks (filtered before the update), so the change shows
    const only = !hint && step?.op === 'update_rows' && step.conditions.length && state.draft?.only !== false;
    const shown = paged ? [...steps.slice(0, -1), (({ pages, ...whole }) => whole)(step)]
      : only ? [...steps.slice(0, -1), { op: 'filter_rows', match: step.match, conditions: step.conditions }, step] : steps;
    const check = paged ? api(`/files/${state.file.id}/preview?limit=1`, { method: 'POST', body: { steps } }) : null;
    const [{ preview, matched }] = await Promise.all([
      api(`/files/${state.file.id}/preview?limit=${previewRows()}&offset=${offset}`, { method: 'POST', body: { steps: shown } }), check]);
    if (seq !== previewSeq || !box.isConnected) return; // a newer preview, or the screen was left (Apply pressed)
    if (state.browse.all && preview.total_rows > config.browse_max_rows) { // grew past the limit: back to quick view
      state.browse = { all: false, page: 0 };
      showPreview(steps, step, hint);
      return;
    }
    box.classList.remove('loading', 'error');
    onScreen = { preview, steps: shown, step: hint ? null : step };
    drawPreview();
    state.pvData = hint ? null : preview;
    if (state.view === 'chart') renderChart();
    const diff = preview.total_rows - state.before;
    const was = badge.textContent;
    badge.dataset.kind = diff < 0 && step?.op !== 'select_rows' ? 'warn' : 'ok'; // a view picks rows on purpose
    badge.textContent = hint ? '' : !step ? plural(preview.total_rows, 'row')
      : matched !== undefined ? (matched ? `${plural(matched, 'row')} will change` : 'No rows match')
      : step.op === 'select_rows' ? (!preview.total_rows ? 'No rows match' : preview.total_rows === state.before ? plural(preview.total_rows, 'row') : `${plural(preview.total_rows, 'row')} of ${num(state.before)}`)
      : diff < 0 ? `${num(-diff)} fewer rows` : diff > 0 ? `${num(diff)} more rows` : plural(preview.total_rows, 'row');
    if (matched !== undefined) { badge.dataset.kind = matched ? 'ok' : 'warn'; state.matched = matched; }
    const colDiff = preview.columns.length - state.cols.length;
    note.classList.toggle('needs', Boolean(hint));
    note.textContent = [
      hint || '',
      only ? (matched ? `Showing only the rows that change.` : 'No row matches these conditions, so nothing will change.') : '',
      preview.truncated && !state.browse.all ? `Showing the first ${num(preview.rows.length)} of ${num(preview.total_rows)} rows.` : '',
      !state.browse.all && preview.total_rows > config.browse_max_rows ? 'Download the file to see every row.' : '',
      colDiff ? `${colDiff > 0 ? '+' : '−'}${plural(Math.abs(colDiff), 'column')}.` : '',
      paged ? pagesNote(step) : '',
    ].filter(Boolean).join(' ');
    if (was && badge.textContent && was !== badge.textContent) bump(badge);
    renderPager(preview);
    actNote(hint ? { text: hint, kind: 'needs' } : step ? { text: `${badge.textContent} · ${plural(preview.columns.length, 'column')}`, kind: 'ok' } : null);
    state.previewOk = !hint;
    const btn = $('#apply');
    if (btn) btn.disabled = Boolean(hint);
  } catch (err) {
    if (seq !== previewSeq || !box.isConnected) return;
    box.classList.remove('loading');
    box.classList.add('error');
    badge.textContent = '';
    note.textContent = '';
    note.classList.remove('needs'); // (its arrow would be left on its own)
    $('#pv-pager').innerHTML = '';
    onScreen = null;
    rows.clear();
    box.innerHTML = `<p class="form-error">${ui('alert')}<span>${esc(friendly(err))}</span></p>`;
    actNote({ text: friendly(err), kind: 'error' });
  }
}

/** Replay a short "something changed" bump on an element. */
function bump(el) {
  el.classList.remove('bump');
  void el.offsetWidth; // restart the animation
  el.classList.add('bump');
}

/** The line above the main button: what's still needed, what went wrong, or what the result will be. */
function actNote(note) {
  const el = $('#act-note');
  if (!el) return;
  el.hidden = !note;
  if (!note) return;
  el.dataset.kind = note.kind;
  el.innerHTML = `<span>${esc(note.text)}</span>${note.kind === 'ok' ? `<span class="act-see">See preview ${ui('down')}</span>` : ''}`;
}

function renderPager(pv) {
  const el = $('#pv-pager');
  const total = pv.total_rows;
  if (!state.browse.all) {
    el.innerHTML = pv.truncated && total <= config.browse_max_rows
      ? `<button type="button" class="btn btn-secondary btn-sm" data-page="all">Show all ${num(total)} rows</button>` : '';
    return;
  }
  const pages = Math.max(1, Math.ceil(total / config.page_rows));
  const p = state.browse.page;
  const from = total ? p * config.page_rows + 1 : 0;
  const to = Math.min(total, (p + 1) * config.page_rows);
  el.innerHTML = `
    <button type="button" class="btn btn-secondary btn-sm" data-page="prev" ${p === 0 ? 'disabled' : ''} aria-label="Previous page">‹ Prev</button>
    <span class="pager-text" aria-live="polite">Rows ${num(from)}–${num(to)} of ${num(total)}${pages > 1 ? ` · page ${p + 1} of ${pages}` : ''}</span>
    <button type="button" class="btn btn-secondary btn-sm" data-page="next" ${p >= pages - 1 ? 'disabled' : ''} aria-label="Next page">Next ›</button>
    <button type="button" class="btn-link" data-page="less">Quick view</button>`;
}

function onPager(e) {
  const b = e.target.closest('[data-page]');
  if (!b || !lastPreview) return;
  const action = b.dataset.page;
  if (action === 'all') state.browse = { all: true, page: 0 };
  else if (action === 'less') state.browse = { all: false, page: 0 };
  else state.browse.page += action === 'next' ? 1 : -1;
  $('#pv').scrollTop = 0;
  showPreview(lastPreview.steps, lastPreview.step, lastPreview.hint);
}

function friendly(err) {
  const p = err.info?.problems?.[0];
  if (!p) return err.message.replace(/^Step \d+: /, '');
  const field = state.tool?.fields.find((f) => p.field && (p.field === f.key || p.field.startsWith(`${f.key}.`)));
  const label = field?.label?.toLowerCase() || 'this option';
  const m = p.message.replace(/^[\w.]+: /, '');
  if (/at least 1 item/.test(m)) return field?.type === 'rename' ? 'Type a new name for at least one column.' : 'Choose at least one column.';
  if (/Field required|should be a valid string|String should have at least 1/.test(m)) return `Fill in “${label}”.`;
  if (/valid (integer|number)|greater than or equal|less than or equal/.test(m)) return `Check the number in “${label}”.`;
  return m;
}

// ---------------------------------------------------------------------------- apply & result

async function apply() {
  if (!state.previewOk) return;
  const btn = $('#apply');
  btn.disabled = true;
  btn.classList.add('busy');
  const step = toStep(state.tool, state.draft);
  const i = state.editIndex;
  try {
    const res = i === null
      ? await api(`/files/${state.file.id}/steps`, { method: 'POST', body: step })
      : await api(`/files/${state.file.id}/steps`, {
        method: 'PUT', body: { steps: [...state.file.steps.slice(0, i), step, ...state.file.steps.slice(i + 1)] },
      });
    remember(res.file);
    state.result = { before: state.before, after: res.preview.total_rows, op: state.tool.op, edited: i !== null };
    state.editIndex = null;
    if (location.hash === '#/result') renderDone(); else location.hash = '#/result';
  } catch (err) {
    btn.classList.remove('busy');
    btn.disabled = false;
    const later = err.info?.step_index;
    if (i !== null && Number.isInteger(later) && later > i) {
      const name = TOOL[state.file.steps[later]?.op]?.label ?? 'a later step';
      toast(`This change doesn't fit step ${later + 1} (${name}): ${err.message.replace(/^Step \d+: /, '')} Edit or remove that step first.`, 'error');
    } else {
      toast(friendly(err), 'error');
    }
  }
}

/** The result page (#/result): works after a reload too, by asking the server for the current row count. */
async function showResult() {
  if (!state.result) {
    try {
      const { preview } = await api(`/files/${state.file.id}/preview?limit=1`);
      state.result = { before: state.file.rows, after: preview.total_rows, op: state.file.steps.at(-1)?.op ?? null };
    } catch (err) {
      if (err.status === 404) { remember(null); toast('That file has expired. Please upload it again.', 'error'); renderHome(); return; }
      toast(err.message, 'error');
      return;
    }
  }
  renderDone();
}

function renderDone() {
  const { before, after, op, edited } = state.result;
  const t = TOOL[op];
  state.tool = t ?? null;
  state.stage = 'done';
  view.dataset.screen = 'done';
  document.title = 'Your result — Gridglass';
  const title = state.result.recipe ? `Ran “${state.result.recipe}”` : edited ? 'Changes saved' : t?.done ? t.done(before, after, state.file.steps.at(-1), state.matched) : t ? `${t.label} done` : 'Your file is ready';
  const steps = state.file.steps;
  const last = steps.length - 1;
  const lastTool = TOOL[steps[last]?.op];
  const pencil = icon('rename');
  view.innerHTML = `${topbar(last >= 0 ? { edit: `#/edit/${last}`, title: 'Back to options', close: '#/' } : { close: '#/' })}
    <section class="done">
      <span class="done-icon">${ui('check')}</span>
      <h1>${esc(title)}</h1>
      <p>${before === after ? plural(after, 'row') : `${num(before)} rows → ${num(after)} rows`}</p>
      <div class="done-actions">
        ${last >= 0 ? `<a class="btn btn-secondary btn-sm" href="#/edit/${last}">${pencil} Edit options</a>` : ''}
        ${lastTool?.op === 'pivot' ? `<a class="btn btn-secondary btn-sm" href="#/edit/${last}" data-action="chart">${icon('group')} Make a chart</a>` : ''}
      </div>
    </section>
    <section class="peek">
      <button type="button" class="btn btn-secondary btn-sm" data-action="peek" aria-expanded="false" aria-controls="peek-box">${ui('sample')} <span class="peek-label">Preview the result</span></button>
      <div class="table-wrap glass" id="peek-box" tabindex="0" aria-label="Result preview" hidden></div>
      <p class="hint" id="peek-note" hidden></p>
    </section>
    <section class="card glass">
      ${downloadFields('Download as', { pages: pagesColumn() })}
      <button class="btn btn-primary btn-lg btn-block" type="button" data-action="download">${ui('download')} Download file</button>
      ${navigator.share || native ? `<button class="btn btn-secondary btn-block" type="button" data-action="share">${ui('share')} Share</button>` : ''}
    </section>
    <section class="next">
      <h2>Keep working on this file</h2>
      <p class="hint">${t ? `Tools that often come after ${esc(t.label.toLowerCase())}.` : 'The result goes straight into the next tool.'}</p>
      <div class="chips wrap">${suggestFor(lastTool?.op ?? op).map((x) => `<a class="chip" href="#/tool/${x}">${TOOL[x].label}</a>`).join('')}
        <a class="chip" href="#/">All tools…</a></div>
    </section>
    <section class="applied">
      <h2>Applied steps</h2>
      <ol class="step-list">${steps.map((s, i) => {
        const label = esc(TOOL[s.op]?.label || s.op);
        return `<li class="glass"><span class="step-n">${i + 1}</span>
        <span class="step-name">${label}</span>
        <a class="icon-btn small" href="#/edit/${i}" aria-label="Edit step ${i + 1}: ${label}">${pencil}</a>
        <button type="button" class="icon-btn small" data-undo="${i}" aria-label="Remove step ${i + 1}: ${label}">${ui('trash')}</button></li>`;
      }).join('') || '<li class="glass empty">No steps — this is your original file.</li>'}</ol>
      ${steps.length ? recipeSaver(steps) : ''}
    </section>
    <footer class="done-foot"><button type="button" class="btn-link" data-action="startover">Start over with a new file</button></footer>`;
  wireDownload();
  $('[data-action="peek"]').addEventListener('click', togglePeek);
  $('[data-action="startover"]').addEventListener('click', startOver);
  $('[data-action="chart"]')?.addEventListener('click', () => { state.wantChart = true; });
  view.querySelectorAll('[data-undo]').forEach((b) => b.addEventListener('click', () => undo(Number(b.dataset.undo))));
  $('#recipe-save')?.addEventListener('click', onSaverClick);
  $('#recipe-save')?.addEventListener('submit', onSaverSubmit);
}

/** Result screen: show or hide the first rows of the result. */
async function togglePeek(e) {
  const btn = e.currentTarget;
  const box = $('#peek-box');
  const note = $('#peek-note');
  const open = btn.getAttribute('aria-expanded') !== 'true';
  btn.setAttribute('aria-expanded', String(open));
  btn.querySelector('.peek-label').textContent = open ? 'Hide the preview' : 'Preview the result';
  box.hidden = !open;
  note.hidden = !open;
  if (!open || box.dataset.loaded) return;
  box.innerHTML = '<div class="skeleton"></div>';
  try {
    const { preview } = await api(`/files/${state.file.id}/preview?limit=${desktop.matches ? 50 : 20}`);
    wireRows(box).draw(preview, { decimals: state.file.steps.some((x) => x.op === 'pivot') ? PIVOT_DECIMALS : null });
    box.dataset.loaded = '1';
    note.textContent = preview.truncated ? `The first ${num(preview.rows.length)} of ${num(preview.total_rows)} rows. The download has them all.` : '';
  } catch (err) {
    box.innerHTML = `<p class="form-error">${ui('alert')}<span>${esc(friendly(err))}</span></p>`;
  }
}

async function undo(i) {
  try {
    const res = await api(`/files/${state.file.id}/steps/${i}`, { method: 'DELETE' });
    remember(res.file);
    state.result = { ...state.result, after: res.preview.total_rows, edited: false };
    renderDone();
    toast('Step removed.');
  } catch (err) { toast(err.message, 'error'); }
}

/** Edit saved step i (#/edit/i): its tool opens with the saved options, on the data as it was before that step. */
async function editStep(i) {
  const step = state.file.steps[i];
  const tool = TOOL[step?.op];
  if (!tool) { location.replace('#/result'); return; }
  try {
    state.tool = tool;
    state.editIndex = i;
    state.values = {};
    state.result = null;
    state.cols = (await api(`/files/${state.file.id}/columns?${upto()}`)).columns;
    state.before = state.cols[0]?.rows ?? state.file.rows;
    state.draft = toDraft(tool, step, state.cols);
    state.browse = { all: false, page: 0 };
    state.view = state.wantChart ? 'chart' : 'table';
    state.wantChart = false;
    state.other = null;
    state.otherCols = [];
    if (tool.op === 'merge' && !(await loadOther(step.other))) {
      Object.assign(state.draft, { other: '', other_name: '', keys: [] });
      toast('The second file has expired. Please add it again.', 'error');
    }
    if (tool.op === 'stack') await loadStackFiles();
    document.title = `Edit ${tool.label} — Gridglass`;
    renderOptions();
  } catch (err) {
    if (err.status === 404) { remember(null); toast('That file has expired. Please upload it again.', 'error'); renderHome(); return; }
    toast(err.message, 'error');
  }
}

// ---------------------------------------------------------------------------- download & share

/** `opts`: extra export settings (split_by, split_rows, files, orientation, title, columns), or a function returning them. */
const EACH_SHEET = '__each_sheet'; // download every sheet of the workbook as its own file

async function fetchExport(fmt, opts = {}) {
  const qs = new URLSearchParams({ format: fmt });
  const o = typeof opts === 'function' ? opts() : opts;
  const path = o[EACH_SHEET] ? 'export-sheets' : 'export';
  for (const [k, v] of Object.entries(o)) {
    if (k === EACH_SHEET) continue;
    if (Array.isArray(v)) v.forEach((x) => qs.append(k, x));
    else if (v !== '' && v !== undefined && v !== null) qs.set(k, v);
  }
  let routed;
  try { routed = await routeExport(state.file.id, path, qs); } catch (err) { throw asApiError(err); }
  if (routed.blob) return { blob: routed.blob, name: routed.name }; // made on the phone
  const res = await fetch(routed.url).catch(() => null);
  if (!res) throw new ApiError({ message: "Can't reach Gridglass. Check your connection." }, 0);
  if (!res.ok) throw new ApiError((await res.json().catch(() => null))?.error, res.status);
  const cd = res.headers.get('Content-Disposition') || '';
  const name = decodeURIComponent((cd.match(/filename\*=UTF-8''([^;]+)/) || cd.match(/filename="?([^";]+)"?/) || [])[1] || `gridglass.${fmt}`);
  return { blob: await res.blob(), name };
}

async function withBusy(btn, fn) {
  btn.classList.add('busy');
  btn.disabled = true;
  try { await fn(); } catch (err) { if (err.name !== 'AbortError') toast(err.message, 'error'); } finally {
    btn.classList.remove('busy');
    btn.disabled = false;
  }
}

async function saveBlob(blob, name) {
  if (native) { // Android app: Downloads/Gridglass (or a place the person picks on older phones)
    const { ok, message } = await saveOnPhone(blob, name);
    if (message) toast(message, ok ? undefined : 'error');
    return ok;
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  toast(`Saved ${name}`);
  return true;
}

function download(fmt, btn, opts = {}) {
  return withBusy(btn, async () => {
    const { blob, name } = await fetchExport(fmt, opts);
    if (await saveBlob(blob, name)) noteSuccess('download');
  });
}

function share(fmt, btn, opts = {}) {
  return withBusy(btn, async () => {
    const { blob, name } = await fetchExport(fmt, opts);
    if (native) {
      const { ok, message } = await shareFromPhone(blob, name);
      if (ok) noteSuccess('share'); else if (message) toast(message, 'error');
      return;
    }
    const file = new File([blob], name, { type: blob.type });
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: name }); noteSuccess('share'); }
    else toast("This browser can't share files — use Download instead.");
  });
}

// ---------------------------------------------------------------------------- file changes

async function changeSheet(sheet) {
  try {
    const res = await api(`/files/${state.file.id}/sheet`, { method: 'PUT', body: { sheet } });
    remember(res.file);
    await enterOptions();
    if (res.file.header_row > 0) toast(`Skipped ${plural(res.file.header_row, 'row')} above the column names.`);
  } catch (err) { toast(err.message, 'error'); }
}

// ---------------------------------------------------------------------------- recipes (saved on this device)

const RECIPES_KEY = 'gg.recipes';
const MAX_RECIPES = 50;

function loadRecipes() {
  try {
    const list = JSON.parse(localStorage.getItem(RECIPES_KEY) || '[]');
    return Array.isArray(list) ? list.filter((r) => r && typeof r.name === 'string' && Array.isArray(r.steps) && r.steps.length) : [];
  } catch { return []; }
}

function storeRecipes(list) {
  try { localStorage.setItem(RECIPES_KEY, JSON.stringify(list)); return true; } catch {
    toast("This browser isn't letting Gridglass save recipes. Private browsing can block it.", 'error');
    return false;
  }
}

const findRecipe = (id) => loadRecipes().find((r) => r.id === id);
const stepNames = (steps) => steps.map((s) => TOOL[s.op]?.label ?? s.op);
/**
 * Merge and Stack use extra uploads, which are deleted after an hour. A recipe keeps those steps
 * without the files, and asks for a file in each place when it runs.
 */
const withoutFiles = (steps) => steps.map((s) => (s.op === 'merge' ? { ...s, other: null }
  : s.op === 'stack' ? { ...s, others: s.others.map(() => null) } : s));
/** The extra files a recipe asks for: one per Merge, one per file in a Stack. */
function slotsOf(steps) {
  const out = [];
  steps.forEach((s, i) => {
    if (s.op === 'merge') out.push({ step: i, k: 0, label: 'Merge files', was: s.other_name || '' });
    if (s.op === 'stack') s.others.forEach((_, k) => out.push({ step: i, k, label: 'Stack files', was: s.other_names?.[k] || '' }));
  });
  return out;
}
/** Put the newly chosen files into the recipe's steps. */
function fillFiles(steps, slots, files, main) {
  const out = structuredClone(steps);
  slots.forEach((sl, n) => {
    const s = out[sl.step];
    const f = files[n];
    if (s.op === 'merge') Object.assign(s, { other: f.id, other_name: f.filename });
    else {
      s.others[sl.k] = f.id;
      s.other_names = s.others.map((_, k) => s.other_names?.[k] ?? '');
      s.other_names[sl.k] = f.filename;
      if (s.this_name) s.this_name = main.filename;
    }
  });
  return out;
}
const newId = () => (crypto.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`).replace(/[^\w-]/g, '');

function recipesSection() {
  const list = loadRecipes();
  if (!list.length) return '';
  return `<section class="recipes" id="recipes" aria-labelledby="rc-title">
    <h2 id="rc-title">My recipes</h2>
    <ul class="recipe-list">${list.map((r) => `<li class="recipe glass" data-id="${esc(r.id)}">
      <span class="file-icon">${ui('recipe')}</span>
      <span class="file-text"><strong>${esc(r.name)}</strong><small>${plural(r.steps.length, 'step')} · ${esc(stepNames(r.steps).join(' → '))}</small></span>
      <span class="recipe-actions">
        <a class="btn btn-secondary btn-sm" href="#/recipe/${esc(r.id)}" aria-label="Use ${esc(r.name)}">Use</a>
        <button class="btn-link" type="button" data-recipe-rename="${esc(r.id)}" aria-label="Rename ${esc(r.name)}">Rename</button>
        <button class="btn-link" type="button" data-recipe-delete="${esc(r.id)}" aria-label="Delete ${esc(r.name)}">Delete</button>
      </span></li>`).join('')}</ul>
    <p class="hint">Saved on this device only.</p>
  </section>`;
}

function onRecipeClick(e) {
  const rename = e.target.closest('[data-recipe-rename]');
  const del = e.target.closest('[data-recipe-delete]');
  if (rename) {
    const r = findRecipe(rename.dataset.recipeRename);
    const li = rename.closest('li');
    li.innerHTML = `<form class="recipe-rename" data-id="${esc(r.id)}">
      <label class="sr-only" for="rn-${esc(r.id)}">New name</label>
      <input class="input" id="rn-${esc(r.id)}" name="name" value="${esc(r.name)}" maxlength="80" required>
      <button class="btn btn-primary btn-sm" type="submit">Save</button>
      <button class="btn-link" type="button" data-recipe-cancel>Cancel</button></form>`;
    li.querySelector('input').select();
  } else if (e.target.closest('[data-recipe-cancel]')) {
    renderHome();
  } else if (del) {
    if (del.dataset.armed) {
      const id = del.dataset.recipeDelete;
      const gone = findRecipe(id);
      if (storeRecipes(loadRecipes().filter((r) => r.id !== id))) { renderHome(); toast(`Deleted “${gone?.name}”.`); }
      return;
    }
    del.dataset.armed = '1';
    del.textContent = 'Tap again to delete';
    del.classList.add('danger');
    setTimeout(() => { if (del.isConnected) { delete del.dataset.armed; del.textContent = 'Delete'; del.classList.remove('danger'); } }, 3500);
  }
}

function onRecipeRename(e) {
  e.preventDefault();
  const name = e.target.elements.name.value.trim();
  if (!name) return;
  const list = loadRecipes();
  const r = list.find((x) => x.id === e.target.dataset.id);
  if (r) { r.name = name; storeRecipes(list); }
  renderHome();
}

function recipeSaver(steps) {
  const extra = slotsOf(steps).length;
  return `<div class="recipe-save" id="recipe-save">
    <button class="btn btn-secondary btn-sm" type="button" data-action="save-recipe">${ui('recipe')} Save these steps as a recipe</button>
    <p class="hint">${extra ? `Run them on another file in one tap. You'll choose the ${extra === 1 ? 'file to merge or stack' : `${extra} files to merge or stack`} each time, because extra files are deleted after an hour.`
    : 'Run them on another file in one tap.'}</p></div>`;
}

function onSaverClick(e) {
  const box = $('#recipe-save');
  if (e.target.closest('[data-action="save-recipe"]')) {
    const base = state.file.filename.replace(/\.[^.]+$/, '');
    box.innerHTML = `<form class="recipe-form">
      <label for="recipe-name">Recipe name</label>
      <div class="recipe-form-row"><input class="input" id="recipe-name" name="name" value="${esc(`${base} steps`.slice(0, 80))}" maxlength="80" required>
      <button class="btn btn-primary btn-sm" type="submit">Save</button>
      <button class="btn-link" type="button" data-action="cancel-recipe">Cancel</button></div>
      <p class="hint">Saved on this device. Use it from the home screen.</p></form>`;
    $('#recipe-name').select();
  } else if (e.target.closest('[data-action="cancel-recipe"]')) {
    box.outerHTML = recipeSaver(state.file.steps);
    $('#recipe-save')?.addEventListener('click', onSaverClick);
    $('#recipe-save')?.addEventListener('submit', onSaverSubmit);
  }
}

/** The sheet a workbook is open on (null for a CSV or a one-sheet workbook). */
const sheetOf = (f) => (f?.sheets?.length > 1 ? f.sheet : null);

/** The sheet each Merge / Stack file was open on, in slot order (those uploads expire, so ask now). */
function slotSheets(steps) {
  return Promise.all(slotsOf(steps).map((sl) => {
    const s = steps[sl.step];
    const id = s.op === 'merge' ? s.other : s.others?.[sl.k];
    return id ? api(`/files/${id}`).then((r) => sheetOf(r.file)).catch(() => null) : null;
  }));
}

async function onSaverSubmit(e) {
  e.preventDefault();
  const name = e.target.elements.name.value.trim();
  if (!name) return;
  const list = loadRecipes();
  const same = list.find((r) => r.name.toLowerCase() === name.toLowerCase());
  const steps = withoutFiles(structuredClone(state.file.steps));
  // which sheet the steps were made on, so running the recipe on a workbook can offer the same one
  e.submitter?.setAttribute('disabled', '');
  const sheets = { sheet: sheetOf(state.file), slotSheets: await slotSheets(state.file.steps) };
  if (same) Object.assign(same, { name, steps, ...sheets, updated: Date.now() });
  else {
    if (list.length >= MAX_RECIPES) { toast(`You can keep up to ${MAX_RECIPES} recipes. Delete one on the home screen first.`, 'error'); return; }
    list.unshift({ id: newId(), name, steps, ...sheets, created: Date.now() });
  }
  if (!storeRecipes(list)) return;
  if (!$('#recipe-save')) { toast(`Saved “${name}”.`, 'success'); return; } // left the screen while it was saving
  $('#recipe-save').innerHTML = `<p class="recipe-saved">${ui('check')} ${same ? 'Updated' : 'Saved'} “${esc(name)}”. It's on the home screen.</p>`;
}

function renderRecipe(id) {
  const r = findRecipe(id);
  if (!r) { history.replaceState(null, '', '#/'); renderHome(); toast("That recipe isn't saved on this device.", 'error'); return; }
  state.tool = null;
  view.dataset.screen = 'upload';
  document.title = `${r.name} — Gridglass`;
  leaveRecipe(); // a fresh start: files chosen on an earlier visit aren't reused
  const open = state.file;
  const slots = slotsOf(r.steps);
  pending = { recipe: r, slots, files: slots.map(() => null), main: null, busy: false };
  view.innerHTML = `${topbar({ back: '#/', title: 'Recipe' })}
    <section class="intro">
      <span class="badge cat-combine">Recipe</span>
      <h1>${esc(r.name)}</h1>
      <p>Choose a file and these steps run on it, in order:</p>
      <ol class="recipe-steps">${stepNames(r.steps).map((n) => `<li>${esc(n)}</li>`).join('')}</ol>
    </section>
    ${slots.length ? `<section class="recipe-files" aria-labelledby="rf-title">
      <h2 id="rf-title">${slots.length === 1 ? 'The other file' : 'The other files'}</h2>
      <ul class="recipe-slots">${slots.map((sl, n) => `<li class="recipe-slot glass" data-slot="${n}">
        <span class="file-icon">${ui('file')}</span>
        <span class="file-text"><strong>Step ${sl.step + 1}: ${esc(sl.label)}</strong>
          <small id="slot-${n}-text">${sl.was ? `Last time: ${esc(sl.was)}` : 'Choose a file'}</small></span>
        <label class="btn btn-secondary btn-sm" for="slot-${n}">Choose</label>
        <input id="slot-${n}" class="sr-only" type="file" accept="${ACCEPT}" data-slot-input="${n}"
          aria-label="File for step ${sl.step + 1}, ${esc(sl.label)}">
      </li>`).join('')}</ul></section>` : ''}
    <section class="dropzone glass" id="drop">
      <span class="drop-icon">${ui('upload')}</span>
      <label class="btn btn-primary btn-lg" for="file">Choose a file</label>
      <input id="file" class="sr-only" type="file" accept="${ACCEPT}">
      <p class="hint">${slots.length ? 'The file to run the recipe on · ' : ''}CSV, XLSX or JSON · up to ${config.max_upload_mb} MB</p>
      <div class="progress" id="progress" hidden><div class="bar"><span id="bar"></span></div><p id="ptext" aria-live="polite">Uploading…</p></div>
    </section>
    <section class="recipe-sheets glass" id="recipe-sheets" aria-labelledby="rs-title" hidden></section>
    ${open ? `<button class="btn btn-secondary btn-block" type="button" data-action="run-open">${ui('file')} Run on ${esc(open.filename)}${open.steps.length ? ' (after its steps)' : ''}</button>` : ''}
    ${privacy()}`;
  const input = $('#file');
  input.addEventListener('change', () => input.files[0] && uploadForRecipe(r, input.files[0]));
  $('[data-action="run-open"]')?.addEventListener('click', (e) => {
    e.target.closest('button').disabled = true;
    pending.main = state.file;
    pending.fromOpen = true;
    readyToRun();
  });
  view.querySelectorAll('[data-slot-input]').forEach((el) => el.addEventListener('change', () => el.files[0] && uploadSlot(Number(el.dataset.slotInput), el.files[0])));
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove('over')));
  drop.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) uploadForRecipe(r, f); });
}

async function uploadForRecipe(r, file) {
  if (file.size > config.max_upload_mb * 1024 * 1024) {
    toast(`That file is ${(file.size / 1048576).toFixed(1)} MB. The limit is ${config.max_upload_mb} MB.`, 'error');
    return;
  }
  const mine = pending;
  $('#progress').hidden = false;
  $('#drop label').classList.add('busy');
  try {
    const res = await uploadFile(file, (p) => { // the screen may have been left meanwhile
      if ($('#bar')) $('#bar').style.width = `${Math.round(p * 100)}%`;
      if ($('#ptext')) $('#ptext').textContent = p < 1 ? `Uploading… ${Math.round(p * 100)}%` : 'Reading your file…';
    });
    if (state.file) forget();
    remember(res.file);
    if (mine !== pending) return; // left the recipe: keep the file open, but don't run anything
    mine.main = res.file;
    mine.sheetsChosen = false; // a new file: ask about its sheets again
    await readyToRun();
  } catch (err) {
    if ($('#progress')) $('#progress').hidden = true;
    $('#drop label')?.classList.remove('busy');
    toast(err.message, 'error');
  }
}

/** The recipe screen's choices so far: the main file and one file per Merge or Stack slot. */
let pending = null;

/** Leaving the recipe screen: its extra files won't be used, so delete them now (privacy) and stop any run. */
function leaveRecipe() {
  if (!pending) return;
  pending.files.forEach((f) => f && api(`/files/${f.id}`, { method: 'DELETE' }).catch(() => {}));
  pending = null;
}

async function uploadSlot(n, file) {
  if (file.size > config.max_upload_mb * 1024 * 1024) {
    toast(`That file is ${(file.size / 1048576).toFixed(1)} MB. The limit is ${config.max_upload_mb} MB.`, 'error');
    return;
  }
  const p = pending;
  const text = $(`#slot-${n}-text`);
  const row = $(`[data-slot="${n}"]`);
  row.classList.add('busy');
  try {
    const res = await uploadFile(file, (x) => { text.textContent = x < 1 ? `Uploading… ${Math.round(x * 100)}%` : 'Reading the file…'; });
    if (p !== pending) { api(`/files/${res.file.id}`, { method: 'DELETE' }).catch(() => {}); return; } // left the screen
    if (p.files[n]) api(`/files/${p.files[n].id}`, { method: 'DELETE' }).catch(() => {}); // replaced
    p.files[n] = res.file;
    p.sheetsChosen = false;
    text.textContent = `${res.file.filename} · ${plural(res.file.rows, 'row')}`;
    row.classList.add('done');
    await readyToRun();
  } catch (err) {
    text.textContent = 'Choose a file';
    toast(err.message, 'error');
  } finally { row.classList.remove('busy'); }
}

/** Run once the main file and every extra file are in; until then say what's still needed. */
async function readyToRun() {
  const p = pending;
  if (!p?.main || p.busy) return;
  const missing = p.files.filter((f) => !f).length;
  if (missing) {
    $('#progress').hidden = false;
    $('#bar').style.width = '100%';
    $('#drop label')?.classList.remove('busy');
    $('[data-action="run-open"]')?.remove(); // the main file is chosen
    $('#ptext').textContent = `${p.main.filename} is ready. Now choose ${missing === 1 ? 'the other file' : `the ${missing} other files`} above.`;
    $('.recipe-slot:not(.done) label')?.focus();
    return;
  }
  if (!p.sheetsChosen) {
    const ask = sheetQuestions(p);
    if (ask.length) { askSheets(p, ask); return; }
  }
  $('#recipe-sheets')?.setAttribute('hidden', '');
  p.busy = true;
  pending = null; // the extra files now belong to the main file's steps (Start over deletes them with it)
  $('#progress').hidden = false;
  $('#ptext').textContent = 'Running the recipe…';
  const r = p.recipe;
  await runRecipe({ ...r, steps: fillFiles(r.steps, p.slots, p.files, p.main) }, p.main);
  const used = new Set((state.file?.steps ?? []).flatMap(otherFiles)); // a step that didn't fit wasn't kept
  p.files.forEach((f) => used.has(f.id) || api(`/files/${f.id}`, { method: 'DELETE' }).catch(() => {}));
}

/** Workbooks with more than one sheet in this run: each needs its sheet chosen (the one used last time comes first). */
function sheetQuestions(p) {
  const out = [];
  // a file already open with steps of its own stays on its sheet: changing it would undo them
  if (p.main.sheets?.length > 1 && !(p.fromOpen && p.main.steps.length)) {
    out.push({ key: 'main', file: p.main, last: p.recipe.sheet, label: p.slots.length ? `${p.main.filename} (the file to run it on)` : p.main.filename });
  }
  p.files.forEach((f, n) => {
    if (f.sheets?.length > 1) out.push({ key: n, file: f, last: p.recipe.slotSheets?.[n], label: `${f.filename} (step ${p.slots[n].step + 1}: ${p.slots[n].label})` });
  });
  return out;
}

/** Ask which sheet to run on, before anything runs, with last time's sheet already picked. */
function askSheets(p, ask) {
  const box = $('#recipe-sheets');
  $('#progress').hidden = false;
  $('#bar').style.width = '100%';
  $('#drop label')?.classList.remove('busy');
  $('[data-action="run-open"]')?.remove();
  $('#ptext').textContent = ask.length === 1 && ask[0].key === 'main'
    ? `${p.main.filename} has ${p.main.sheets.length} sheets. Choose the one to run the recipe on.`
    : 'Some files have more than one sheet. Choose the ones to use.';
  const pick = (q) => (q.last && q.file.sheets.includes(q.last) ? q.last : q.file.sheet);
  box.innerHTML = `<h2 id="rs-title">Which sheet?</h2>
    ${ask.map((q, i) => `<div class="field"><label class="field-label" for="rs-${i}">${ask.length > 1 ? `Sheet in ${esc(q.label)}` : 'Sheet'}</label>
      <select class="input" id="rs-${i}" data-q="${i}">${q.file.sheets.map((name) =>
        `<option value="${esc(name)}" ${name === pick(q) ? 'selected' : ''}>${esc(name)}</option>`).join('')}</select>
      ${q.last ? `<p class="hint">${q.file.sheets.includes(q.last) ? `Last time: “${esc(q.last)}”.` : `Last time it was “${esc(q.last)}”, which isn't in this file.`}</p>` : ''}</div>`).join('')}
    <button class="btn btn-primary btn-block" type="button" id="rs-run">${ui('check')} Run the recipe</button>`;
  box.hidden = false;
  box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  ask.forEach(async (q, i) => { // add each sheet's size, so an empty or tiny sheet is easy to tell apart
    try {
      const { sheets } = await api(`/files/${q.file.id}/sheets`);
      const sel = $(`#rs-${i}`);
      if (!sel || p !== pending) return;
      sheets.forEach((sh) => {
        const o = [...sel.options].find((x) => x.value === sh.name);
        if (o) o.textContent = `${sh.name} · ${sh.rows ? plural(sh.rows, 'row') : 'empty'}`;
      });
    } catch { /* names alone are fine */ }
  });
  $('#rs-run').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.classList.add('busy');
    try {
      for (const [i, q] of ask.entries()) {
        const want = $(`#rs-${i}`).value;
        if (want === q.file.sheet) continue;
        const res = await api(`/files/${q.file.id}/sheet`, { method: 'PUT', body: { sheet: want } });
        if (p !== pending) return;
        if (q.key === 'main') { p.main = res.file; remember(res.file); } else p.files[q.key] = res.file;
      }
      rememberSheets(p);
      p.sheetsChosen = true;
      await readyToRun();
    } catch (err) {
      btn.disabled = false;
      btn.classList.remove('busy');
      toast(err.message, 'error');
    }
  });
}

/** Keep the sheets just chosen with the recipe, so next time they're picked already. */
function rememberSheets(p) {
  const list = loadRecipes();
  const r = list.find((x) => x.id === p.recipe.id);
  if (!r) return;
  if (sheetOf(p.main)) r.sheet = p.main.sheet;
  r.slotSheets = p.files.map((f, n) => sheetOf(f) ?? r.slotSheets?.[n] ?? null);
  storeRecipes(list);
}

/** Add the recipe's steps after the file's own. If one doesn't fit, keep the ones before it and say which. */
async function runRecipe(r, file) {
  const base = file.steps;
  const all = [...base, ...structuredClone(r.steps)];
  const finish = (res, extra) => {
    remember(res.file);
    state.result = { before: file.rows, after: res.preview.total_rows, op: res.file.steps.at(-1)?.op ?? null, recipe: r.name };
    location.hash = '#/result';
    if (extra) setTimeout(() => toast(extra, 'error'), 50);
  };
  try {
    finish(await api(`/files/${file.id}/steps`, { method: 'PUT', body: { steps: all } }));
  } catch (err) {
    const at = err.info?.step_index;
    if (at === undefined || at < base.length) { toast(err.message, 'error'); renderRecipe(r.id); return; }
    const n = at - base.length;
    const why = `Step ${n + 1} of the recipe (${stepNames([r.steps[n]])[0]}) doesn't fit this file: ${err.message.replace(/^Step \d+: /, '')}`;
    if (n === 0) {
      toast(`${why} Nothing was changed.${file.sheets?.length > 1 ? ` It ran on the sheet “${file.sheet}”; use the recipe again to pick another.` : ''}`, 'error');
      if (location.hash === '#/') renderHome(); else location.hash = '#/';
      return;
    }
    try {
      finish(await api(`/files/${file.id}/steps`, { method: 'PUT', body: { steps: all.slice(0, at) } }),
        `${why} The ${plural(n, 'step')} before it ${n === 1 ? 'was' : 'were'} applied.`);
    } catch (err2) { toast(err2.message, 'error'); }
  }
}

// ---------------------------------------------------------------------------- files from other apps

/** A file shared to Gridglass from another app arrives as #/open/<id> (or #/open?error=…). */
async function openShared(hash) {
  const id = hash.match(/^#\/open\/([A-Za-z0-9_-]{22})$/)?.[1];
  const error = new URLSearchParams(hash.split('?')[1] || '').get('error');
  history.replaceState(null, '', '#/');
  renderHome();
  if (!id) { toast(error || "Couldn't open that file.", 'error'); return; }
  try {
    const meta = (await api(`/files/${id}`)).file;
    if (state.file && state.file.id !== meta.id) forget();
    remember(meta);
    renderHome();
    toast(`${meta.filename} is ready. Pick a tool.`);
  } catch (err) {
    toast(err.status === 404 ? 'That file has expired. Please share it again.' : err.message, 'error');
  }
}

async function openFromDevice(file) {
  if (file.size > config.max_upload_mb * 1024 * 1024) {
    toast(`That file is ${(file.size / 1048576).toFixed(1)} MB. The limit is ${config.max_upload_mb} MB.`, 'error');
    return;
  }
  toast(`Opening ${file.name}…`);
  const res = await uploadFile(file, () => {});
  if (state.file) forget();
  remember(res.file);
  if (location.hash && location.hash !== '#/') location.hash = '#/'; else renderHome();
  toast(`${res.file.filename} is ready. Pick a tool.`);
}

function forget() {
  if (state.file) { // privacy: delete right away, including any second files used by Merge
    const ids = new Set([state.file.id, ...state.file.steps.flatMap(otherFiles)]);
    if (state.draft?.other) ids.add(state.draft.other);
    (state.draft?.files ?? []).forEach((f) => ids.add(f.id));
    ids.forEach((id) => api(`/files/${id}`, { method: 'DELETE' }).catch(() => {}));
  }
  remember(null);
  state.other = null;
  state.otherCols = [];
  state.result = null;
  state.editIndex = null;
}

function newFile() { forget(); renderUpload(); }

function startOver() {
  forget();
  if (location.hash === '#/' || !location.hash) renderHome(); else location.hash = '#/';
}

boot();
