// The app's server requests, answered on the phone for files the phone can handle (CSV/TSV and the tools in
// steps.js). Everything is the same request and the same answer as gridglass/api.py, so the screens don't
// know the difference. When a file needs something only the server does (another tool, a data check, PDF,
// Excel input…), it is uploaded once, with its header row and steps, and from then on lives on the server.
import { IngestError, Unsupported, ingestText, localFormat, topRows } from './ingest.js';
import { LOCAL_OPS, StepError, build, matchedRows, normalize } from './steps.js';
import { ExportError, distinctValues, exportTable, preview, profile } from './engine.js';

const LIMITS = { PREVIEW_ROWS: 200, PAGE_ROWS: 1000, BROWSE_MAX_ROWS: 10_000, EDIT_ROWS: 1000, MAX_STEPS: 200, RETENTION_MINUTES: 60 };
const MAX_LOCAL_BYTES = 15 * 1024 * 1024; // bigger files go to the server: reading them here would pause the screen
const STATUS = { invalid_steps: 400, bad_file: 400, step_failed: 422, export_failed: 422, error: 422, too_many_rows: 422 };
const ID_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const ALIAS_KEY = 'gg.local.alias';

const files = new Map();   // id -> { meta, bytes, fmt, source, cache }
let aliases = {};          // phone id -> server id, once a file has moved to the server
let ready = null;          // loading saved files from IndexedDB
let enabled = false;
let apiBase = '/api/v1';

/** Turn the phone engine on (the Android app). `base` is the app's API prefix. */
export function enableLocal(base = '/api/v1') {
  enabled = true;
  apiBase = base;
  try { aliases = JSON.parse(localStorage.getItem(ALIAS_KEY)) || {}; } catch { aliases = {}; }
  ready = loadSaved();
}
export const localEnabled = () => enabled;

class LocalError extends Error {
  constructor(info, status) {
    super(info.message);
    this.info = info;
    this.status = status;
  }
}
const fail = (code, message, extra = {}) => { throw new LocalError({ code, message, ...extra }, STATUS[code] || 422); };
const notFound = () => { throw new LocalError({ code: 'not_found', message: "This file doesn't exist or has expired. Files are deleted after an hour." }, 404); };

function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(22));
  return Array.from(bytes, (b) => ID_CHARS[b & 63]).join('');
}
function isoNow(ms) { return new Date(ms).toISOString().replace('Z', '+00:00').replace(/\.(\d{3})\+/, '.$1000+'); }

// ------------------------------------------------------------------------------------------ saved files (IndexedDB)

function db() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('gridglass-local', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function store(mode, fn) {
  try {
    const d = await db();
    return await new Promise((resolve, reject) => {
      const tx = d.transaction('files', mode);
      const out = fn(tx.objectStore('files'));
      tx.oncomplete = () => resolve(out?.result);
      tx.onerror = () => reject(tx.error);
    });
  } catch { return undefined; } // private mode or storage full: the file just won't survive a restart
}
async function loadSaved() {
  const all = await store('readonly', (s) => s.getAll()) || [];
  const now = Date.now();
  for (const rec of all) {
    if (Date.parse(rec.meta.expires_at) <= now) { store('readwrite', (s) => s.delete(rec.id)); continue; }
    files.set(rec.id, { meta: rec.meta, bytes: rec.bytes, fmt: rec.meta.format, source: null, cache: new Map() });
  }
}
const save = (f) => store('readwrite', (s) => s.put({ id: f.meta.id, meta: f.meta, bytes: f.bytes }));
const forget = (id) => { files.delete(id); return store('readwrite', (s) => s.delete(id)); };

function local(id) {
  const f = files.get(id);
  if (!f) return null;
  if (Date.parse(f.meta.expires_at) <= Date.now()) { forget(id); return null; }
  return f;
}

// ------------------------------------------------------------------------------------------ the data

function source(f) {
  if (!f.source) f.source = ingestText(f.bytes, f.fmt, f.meta.header_row).table;
  return f.source;
}

/** Another phone file's table, for Merge and Stack; a file that isn't on the phone is the server's to find. */
function resolve(id) {
  const other = local(id);
  if (!other) throw new Unsupported('a file on the server');
  return source(other);
}

/** The table after these (normalized) steps; a few recent results are kept, previews ask often. */
function result(f, steps) {
  // Merge and Stack read other files: a result is only reused while those are unchanged.
  const others = steps.flatMap((s) => (s.op === 'merge' ? [s.other] : s.op === 'stack' ? s.others : []));
  const k = JSON.stringify([steps, others.map((id) => files.get(id)?.version ?? 0)]);
  if (f.cache.has(k)) return f.cache.get(k);
  const t = build(source(f), steps, resolve);
  f.cache.set(k, t);
  if (f.cache.size > 4) f.cache.delete(f.cache.keys().next().value);
  return t;
}

function parseSteps(raw) {
  if (!Array.isArray(raw)) fail('invalid_steps', 'Steps must be a list.');
  if (raw.length > LIMITS.MAX_STEPS) fail('invalid_steps', `Too many steps (limit ${LIMITS.MAX_STEPS}).`);
  return raw.map(normalize); // anything unusual: Unsupported, and the server answers instead
}

function page(t, params) {
  let limit = Number.parseInt(params.get('limit') ?? LIMITS.PREVIEW_ROWS, 10);
  limit = Number.isNaN(limit) ? LIMITS.PREVIEW_ROWS : Math.max(1, Math.min(limit, LIMITS.PAGE_ROWS));
  let offset = Number.parseInt(params.get('offset') ?? 0, 10);
  offset = Number.isNaN(offset) ? 0 : Math.max(0, offset);
  return preview(t, limit, Math.min(offset, Math.max(0, LIMITS.BROWSE_MAX_ROWS - limit)));
}

function savedSteps(f, params) {
  const upto = params.get('upto');
  if (upto === null || upto === '') return f.meta.steps;
  const n = Number(upto);
  if (!/^\s*[+-]?\d+\s*$/.test(upto)) fail('invalid_steps', 'upto must be a number.');
  return f.meta.steps.slice(0, Math.max(0, n));
}

function saveSteps(f, raw, params) {
  const steps = parseSteps(raw);
  const t = result(f, steps);
  f.meta = { ...f.meta, steps };
  save(f);
  return { file: f.meta, preview: page(t, params) };
}

function reingest(f, header) {
  const { table, headerRow } = ingestText(f.bytes, f.fmt, header);
  f.source = table;
  f.cache = new Map();
  f.version = (f.version || 0) + 1;
  f.meta = { ...f.meta, header_row: headerRow, rows: table.columns[0]?.length || 0, columns: table.names, steps: [] };
  save(f);
  return table;
}

// ------------------------------------------------------------------------------------------ requests

/** One request for a file on the phone: the response body, or a thrown LocalError / Unsupported. */
function handle(f, rest, method, body, params) {
  const route = `${method} ${rest}`;
  const t0 = () => result(f, f.meta.steps);
  switch (route) {
    case 'GET ': return { file: f.meta };
    case 'GET preview': return { preview: page(t0(), params) };
    case 'POST preview': {
      const raw = body && typeof body === 'object' && !Array.isArray(body) ? (body.steps ?? f.meta.steps) : fail('invalid_steps', 'Send a JSON object.');
      const steps = parseSteps(raw);
      const out = { preview: page(result(f, steps), params) };
      if (steps.length && steps[steps.length - 1].op === 'update_rows') out.matched = matchedRows(source(f), steps, resolve);
      return out;
    }
    case 'GET columns': return { columns: profile(result(f, savedSteps(f, params))) };
    case 'GET values': {
      let limit = Number.parseInt(params.get('limit') ?? 200, 10);
      limit = Number.isNaN(limit) ? 200 : Math.max(1, Math.min(limit, 500));
      return distinctValues(result(f, savedSteps(f, params)), params.get('column') ?? '', params.get('q') || null, limit);
    }
    case 'GET rows': {
      const p = preview(t0(), LIMITS.EDIT_ROWS + 1);
      if (p.total_rows > LIMITS.EDIT_ROWS) {
        fail('too_many_rows', `Adding rows works on tables of up to ${LIMITS.EDIT_ROWS.toLocaleString('en-US')} rows. This one has ${p.total_rows.toLocaleString('en-US')}. Use Filter rows or Split into pages to make it smaller first.`);
      }
      return { rows: p };
    }
    case 'GET top': return { rows: topRows(f.bytes, f.fmt, 20), header_row: f.meta.header_row ?? 0 };
    case 'PUT header': {
      if (!body || typeof body !== 'object' || Array.isArray(body)) fail('invalid_steps', 'Send a JSON object.');
      if (!('row' in body)) fail('bad_file', 'Choose the row that holds the headers.');
      const row = body.row;
      if (row !== null && !(Number.isInteger(row) && row >= 0 && row < 1000)) fail('bad_file', 'Choose the row that holds the headers.');
      const t = reingest(f, row); // first: it replaces f.meta
      return { file: f.meta, preview: page(t, params) };
    }
    case 'PUT sheet': fail('bad_file', 'Only .xlsx and .xls files have sheets.'); break;
    case 'GET sheets': fail('bad_file', 'Only a workbook (.xlsx or .xls) has sheets to split into files.'); break;
    case 'PUT steps': {
      if (!body || typeof body !== 'object' || Array.isArray(body)) fail('invalid_steps', 'Send a JSON object.');
      return saveSteps(f, body.steps ?? [], params);
    }
    case 'POST steps': {
      if (!body || typeof body !== 'object' || Array.isArray(body)) fail('invalid_steps', 'Send a JSON object.');
      return saveSteps(f, [...f.meta.steps, body], params);
    }
    case 'DELETE steps': return saveSteps(f, [], params);
    default: {
      const m = /^DELETE steps\/(\d+)$/.exec(route);
      if (m) {
        const i = Number(m[1]);
        if (i >= f.meta.steps.length) notFound();
        return saveSteps(f, f.meta.steps.filter((_, k) => k !== i), params);
      }
      throw new Unsupported(`request ${route}`); // health, export-sheets…: the server does these
    }
  }
  return undefined;
}

function asLocalError(err) {
  if (err instanceof LocalError) return err;
  if (err instanceof StepError) return new LocalError({ code: err.code, message: err.message, ...err.details }, 422);
  if (err instanceof IngestError) return new LocalError({ code: 'bad_file', message: err.message }, 400);
  if (err instanceof ExportError) return new LocalError({ code: 'export_failed', message: err.message }, 422);
  if (err && err.code === 'error') return new LocalError({ code: 'error', message: err.message }, 422);
  return null;
}

// ------------------------------------------------------------------------------------------ moving to the server

const moving = new Map();

/** Upload a phone file to the server with its header row and steps; returns the server's id. */
function moveToServer(id) {
  if (aliases[id]) return Promise.resolve(aliases[id]);
  if (moving.has(id)) return moving.get(id);
  const job = (async () => {
    const f = files.get(id);
    if (!f) notFound();
    const form = new FormData();
    form.append('file', new Blob([f.bytes]), f.meta.filename);
    const up = await send(`${apiBase}/files`, { method: 'POST', body: form });
    let meta = up.file;
    if (meta.header_row !== f.meta.header_row) {
      meta = (await send(`${apiBase}/files/${meta.id}/header`, json('PUT', { row: f.meta.header_row }))).file;
    }
    if (f.meta.steps.length) {
      const steps = await withServerIds(f.meta.steps);
      meta = (await send(`${apiBase}/files/${meta.id}/steps`, json('PUT', { steps }))).file;
    }
    aliases[id] = meta.id;
    try { localStorage.setItem(ALIAS_KEY, JSON.stringify(aliases)); } catch { /* ignore */ }
    await forget(id);
    return meta.id;
  })();
  moving.set(id, job);
  const done = () => moving.delete(id);
  job.then(done, done); // a failure (e.g. offline) reaches the caller, not an unhandled rejection
  return job;
}

const json = (method, data) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });

async function send(url, init) {
  let res;
  try { res = await fetch(url, init); } catch {
    throw new LocalError({ message: "Can't reach Gridglass. Check your internet connection." }, 0);
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new LocalError(data?.error || {}, res.status);
  return data;
}

/** Replace every phone id inside a request (path or body) with the file's server id, uploading as needed. */
async function withServerIds(value) {
  const ids = new Set();
  const scan = (v) => {
    if (typeof v === 'string') { if (files.has(v) || aliases[v]) ids.add(v); } else if (Array.isArray(v)) v.forEach(scan);
    else if (v && typeof v === 'object') Object.values(v).forEach(scan);
  };
  scan(value);
  if (!ids.size) return value;
  const map = {};
  for (const id of ids) map[id] = await moveToServer(id);
  const swap = (v) => (typeof v === 'string' ? map[v] ?? v : Array.isArray(v) ? v.map(swap)
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x)])) : v);
  return swap(value);
}

// ------------------------------------------------------------------------------------------ the app's three doors

/**
 * api(path, {method, body}) for the app. Returns { data } when answered on the phone, or
 * { path, body } for the app to send to the server (ids already swapped for server ids).
 */
export async function routeApi(path, method = 'GET', body = undefined) {
  if (!enabled) return { path, body };
  await ready;
  const url = new URL(path, 'https://x');
  const m = /^\/files\/([A-Za-z0-9_-]{22})(?:\/(.*))?$/.exec(url.pathname);
  if (m) {
    const [, id, rest = ''] = m;
    const f = local(id);
    if (f && !(method === 'DELETE' && rest === '')) {
      try {
        return { data: handle(f, rest, method, body, url.searchParams) };
      } catch (err) {
        const e = asLocalError(err);
        if (e) throw e;
        if (!(err instanceof Unsupported)) throw err;
        // Only the server can do this: move the file there, then ask it.
      }
    }
    if (f && method === 'DELETE' && rest === '') { await forget(id); return { data: null }; }
  }
  const swappedPath = await withServerIds(url.pathname.split('/')).then((parts) => parts.join('/'));
  const swappedBody = body === undefined ? undefined : await withServerIds(body);
  return { path: swappedPath + url.search, body: swappedBody };
}

/** uploadFile for the app: { data } when the phone opened it, or null to upload it as usual. */
export async function openOnPhone(file) {
  if (!enabled) return null;
  await ready;
  const fmt = localFormat(file.name || '');
  if (!fmt || file.size > MAX_LOCAL_BYTES) return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const { table, headerRow } = ingestText(bytes, fmt, 'auto');
    const now = Date.now();
    const meta = {
      id: newId(),
      filename: (file.name || 'data.csv').split(/[\\/]/).pop().slice(0, 255),
      format: fmt,
      sheets: [],
      sheet: null,
      header_row: headerRow,
      rows: table.columns[0]?.length || 0,
      columns: table.names,
      steps: [],
      created_at: isoNow(now),
      expires_at: isoNow(now + LIMITS.RETENTION_MINUTES * 60_000),
    };
    const f = { meta, bytes, fmt, source: table, cache: new Map() };
    files.set(meta.id, f);
    save(f);
    return { data: { file: meta, preview: preview(table, LIMITS.PREVIEW_ROWS) } };
  } catch (err) {
    if (err instanceof IngestError) throw new LocalError({ code: 'bad_file', message: err.message }, 400);
    return null; // unsure: let the server read it
  }
}

/** fetchExport for the app: { blob, name } made on the phone, or { url } for the server. */
export async function routeExport(id, path, params) {
  if (!enabled) return { url: `${apiBase}/files/${id}/${path}?${params}` };
  await ready;
  const f = local(id);
  const split = params.get('split_by') || params.get('split_rows') || params.get('files') === '1';
  if (f && path === 'export' && !split) {
    const fmt = (params.get('format') || 'csv').toLowerCase();
    try {
      const decimals = f.meta.steps.some((s) => s.op === 'pivot') ? 2 : null; // pivot results: 1250.50, as the app shows them
      const { blob, ext } = await exportTable(result(f, f.meta.steps), fmt, { columns: params.getAll('columns'), decimals });
      return { blob, name: `${stem(f.meta.filename)}-gridglass.${ext}` };
    } catch (err) {
      const e = asLocalError(err);
      if (e) throw e;
      if (!(err instanceof Unsupported)) throw err;
    }
  }
  const serverId = f || files.has(id) || aliases[id] ? await moveToServer(id) : id;
  return { url: `${apiBase}/files/${serverId}/${path}?${params}` };
}

/** Python's Path(name).stem, or "data". */
function stem(filename) {
  const name = filename.split(/[\\/]/).pop();
  const dot = name.lastIndexOf('.');
  return (dot > 0 ? name.slice(0, dot) : name) || 'data';
}

/**
 * A server reply with server ids turned back into the phone ids the app knows, so a file keeps one id for
 * its whole life (the app would otherwise think a moved file is a different one and tidy it away).
 */
export function restoreIds(data) {
  if (!enabled || data === null || data === undefined) return data;
  const back = {};
  for (const [phone, server] of Object.entries(aliases)) back[server] = phone;
  if (!Object.keys(back).length) return data;
  const swap = (v) => (typeof v === 'string' ? back[v] ?? v : Array.isArray(v) ? v.map(swap)
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x)])) : v);
  return swap(data);
}

/** Is this file (by id) on the phone right now? */
export function onPhone(id) { return enabled && files.has(id); }

export { LocalError, LOCAL_OPS };
