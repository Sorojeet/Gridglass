// The phone engine's side of the app's requests: the files kept on the phone (IndexedDB), reading them and
// running the tools. It runs in a background worker (worker.js) so a big file never freezes the screen, or in
// the page itself if a worker can't start. shim.js talks to it with plain messages: dispatch(message).
import { IngestError, Unsupported, checkWorkbook, gridTop, ingestGrid, ingestText, localFormat, sheetSize, topRows } from './ingest.js';
import { openWorkbook } from './xlsxread.js';
import { check } from './health.js';
import { StepError, build, matchedRows, normalize } from './steps.js';
import { ExportError, distinctValues, exportTable, preview, profile, summary } from './engine.js';

export const LIMITS = { PREVIEW_ROWS: 200, PAGE_ROWS: 1000, BROWSE_MAX_ROWS: 10_000, EDIT_ROWS: 1000, MAX_STEPS: 200, RETENTION_MINUTES: 60 };
const STATUS = { invalid_steps: 400, bad_file: 400, step_failed: 422, export_failed: 422, error: 422, too_many_rows: 422 };
const MAX_WORKBOOK_BYTES = 10 * 1024 * 1024; // packed: a bigger workbook is the server's to read
const ID_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

const files = new Map(); // id -> { meta, bytes, fmt, source, cache, version, book, grid } (book/grid: workbooks)
let ready = null;

/** An answer the server would give as an error: { info: {code, message, …}, status }. */
export class HostError extends Error {
  constructor(info, status) {
    super(info.message);
    this.info = info;
    this.status = status;
  }
}
const fail = (code, message, extra = {}) => { throw new HostError({ code, message, ...extra }, STATUS[code] || 422); };
const notFound = () => { throw new HostError({ code: 'not_found', message: "This file doesn't exist or has expired. Files are deleted after an hour." }, 404); };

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

/** The file read with its header row (a workbook's current sheet must be loaded: see prepare). */
function read(f, header) {
  if (f.fmt !== 'xlsx') return ingestText(f.bytes, f.fmt, header);
  if (!f.grid) throw new Unsupported('a workbook that is not loaded');
  return ingestGrid(f.grid, header);
}

function source(f) {
  if (!f.source) f.source = read(f, f.meta.header_row).table;
  return f.source;
}

/** A workbook's sheets are unpacked when it is opened; after the app restarts, the first time it is used. */
async function prepare(f) {
  if (f.fmt !== 'xlsx' || f.grid) return;
  f.book = await openWorkbook(f.bytes);
  f.grid = await f.book.grid(f.meta.sheet);
}

/** This file and every phone file its steps (or a request's steps) bring in, ready to use. */
async function prepareAll(f, extra) {
  await prepare(f);
  const ids = new Set();
  const scan = (v) => { if (Array.isArray(v)) v.forEach(scan); else if (v && typeof v === 'object') { if (v.op === 'merge') ids.add(v.other); if (v.op === 'stack') (v.others || []).forEach((x) => ids.add(x)); Object.values(v).forEach(scan); } };
  scan(f.meta.steps); scan(extra);
  for (const id of ids) { const o = local(id); if (o) await prepare(o); }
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
  const { table, headerRow } = read(f, header);
  f.source = table;
  f.cache = new Map();
  f.version = (f.version || 0) + 1;
  f.meta = { ...f.meta, header_row: headerRow, rows: table.columns[0]?.length || 0, columns: table.names, steps: [] };
  save(f);
  return table;
}

// ------------------------------------------------------------------------------------------ requests

/** One request for a file on the phone: the response body, or a thrown HostError / Unsupported. */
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
    case 'POST summary': {
      const raw = body && typeof body === 'object' && !Array.isArray(body) ? (body.steps ?? f.meta.steps) : fail('invalid_steps', 'Send a JSON object.');
      return { columns: summary(result(f, parseSteps(raw))) };
    }
    case 'GET columns': return { columns: profile(result(f, savedSteps(f, params))) };
    case 'GET health': return check(result(f, savedSteps(f, params)));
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
    case 'GET top': return { rows: f.fmt === 'xlsx' ? gridTop(f.grid, 20) : topRows(f.bytes, f.fmt, 20), header_row: f.meta.header_row ?? 0 };
    case 'PUT header': {
      if (!body || typeof body !== 'object' || Array.isArray(body)) fail('invalid_steps', 'Send a JSON object.');
      if (!('row' in body)) fail('bad_file', 'Choose the row that holds the headers.');
      const row = body.row;
      if (row !== null && !(Number.isInteger(row) && row >= 0 && row < 1000)) fail('bad_file', 'Choose the row that holds the headers.');
      const t = reingest(f, row); // first: it replaces f.meta
      return { file: f.meta, preview: page(t, params) };
    }
    case 'PUT sheet': {
      if (f.fmt !== 'xlsx') fail('bad_file', 'Only .xlsx and .xls files have sheets.');
      const sheet = body && typeof body === 'object' && !Array.isArray(body) ? body.sheet : undefined;
      if (typeof sheet !== 'string' || !sheet) fail('bad_file', 'Choose a sheet.');
      if (!f.meta.sheets.includes(sheet)) fail('bad_file', `There's no sheet called '${sheet}'.`);
      const grid = f.book.loaded(sheet) ?? fail('error', 'sheet not loaded'); // dispatch loads it first
      const { table, headerRow } = ingestGrid(grid, 'auto');
      f.grid = grid;
      f.source = table;
      f.cache = new Map();
      f.version = (f.version || 0) + 1;
      f.meta = { ...f.meta, sheet, header_row: headerRow, rows: table.columns[0]?.length || 0, columns: table.names, steps: [] };
      save(f);
      return { file: f.meta, preview: page(table, params) };
    }
    case 'GET sheets': {
      if (f.fmt !== 'xlsx') fail('bad_file', 'Only a workbook (.xlsx or .xls) has sheets to split into files.');
      return { sheets: f.meta.sheets.map((name) => ({ name, ...sheetSize(f.book.loaded(name)) })) };
    }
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

/** The server's error for an engine error, or null when it isn't one. */
function asHostError(err) {
  if (err instanceof HostError) return err;
  if (err instanceof StepError) return new HostError({ code: err.code, message: err.message, ...err.details }, 422);
  if (err instanceof IngestError) return new HostError({ code: 'bad_file', message: err.message }, 400);
  if (err instanceof ExportError) return new HostError({ code: 'export_failed', message: err.message }, 422);
  if (err && err.code === 'error') return new HostError({ code: 'error', message: err.message }, 422);
  return null;
}

/** Python's Path(name).stem, or "data". */
function stem(filename) {
  const name = filename.split(/[\\/]/).pop();
  const dot = name.lastIndexOf('.');
  return (dot > 0 ? name.slice(0, dot) : name) || 'data';
}

// ------------------------------------------------------------------------------------------ messages

/**
 * One message from shim.js. Returns { value } (an answer), { server: why } (only the server can do this),
 * { missing: true } (no such file on the phone) or { error: {info, status} } (the server's error answer).
 */
export async function dispatch(msg) {
  if (!ready) ready = loadSaved();
  await ready;
  try {
    switch (msg.op) {
      case 'list': return { value: [...files.keys()].filter((id) => local(id)) };
      case 'request': {
        const f = local(msg.id);
        if (!f) return { missing: true };
        await prepareAll(f, msg.body);
        if (f.fmt === 'xlsx' && msg.rest === 'sheets') for (const name of f.meta.sheets) await f.book.grid(name);
        if (f.fmt === 'xlsx' && msg.rest === 'sheet' && f.meta.sheets.includes(msg.body?.sheet)) await f.book.grid(msg.body.sheet);
        return { value: handle(f, msg.rest, msg.method, msg.body, new URLSearchParams(msg.query)) };
      }
      case 'open': {
        const fmt = localFormat(msg.name || '');
        if (!fmt) return { server: 'format' };
        const bytes = msg.bytes;
        let book = null; let grid = null; let sheets = []; let sheet = null;
        if (fmt === 'xlsx') {
          checkWorkbook(bytes);
          if (bytes.length > MAX_WORKBOOK_BYTES) return { server: 'big workbook' };
          book = await openWorkbook(bytes);
          sheets = book.sheets;
          [sheet] = sheets;
          grid = await book.grid(sheet);
        }
        const { table, headerRow } = fmt === 'xlsx' ? ingestGrid(grid, 'auto') : ingestText(bytes, fmt, 'auto');
        const now = Date.now();
        const meta = {
          id: newId(),
          filename: (msg.name || 'data.csv').split(/[\\/]/).pop().slice(0, 255),
          format: fmt,
          sheets,
          sheet,
          header_row: headerRow,
          rows: table.columns[0]?.length || 0,
          columns: table.names,
          steps: [],
          created_at: isoNow(now),
          expires_at: isoNow(now + LIMITS.RETENTION_MINUTES * 60_000),
        };
        const f = { meta, bytes, fmt, source: table, cache: new Map(), book, grid };
        files.set(meta.id, f);
        save(f);
        return { value: { file: meta, preview: preview(table, LIMITS.PREVIEW_ROWS) } };
      }
      case 'export': {
        const f = local(msg.id);
        if (!f) return { missing: true };
        await prepareAll(f);
        const decimals = f.meta.steps.some((s) => s.op === 'pivot') ? 2 : null; // pivot results: 1250.50, as the app shows them
        const { blob, ext } = await exportTable(result(f, f.meta.steps), msg.format, { columns: msg.columns, decimals });
        return { value: { blob, name: `${stem(f.meta.filename)}-gridglass.${ext}` } };
      }
      case 'take': { // the file's bytes and details, to upload it to the server
        const f = files.get(msg.id);
        if (!f) return { missing: true };
        return { value: { bytes: f.bytes, meta: f.meta } };
      }
      case 'forget': await forget(msg.id); return { value: null };
      default: return { server: `message ${msg.op}` };
    }
  } catch (err) {
    const e = asHostError(err);
    if (e) return { error: { info: e.info, status: e.status } };
    if (err instanceof Unsupported) return { server: err.message };
    if (msg.op === 'open') return { server: 'unsure' }; // let the server read it
    throw err;
  }
}
