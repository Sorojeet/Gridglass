// The app's server requests, answered on the phone for files the phone can handle (CSV/TSV and the tools in
// steps.js). Everything is the same request and the same answer as gridglass/api.py, so the screens don't
// know the difference. When a file needs something only the server does (a data check, PDF, Excel input…),
// it is uploaded once, with its header row and steps, and from then on lives on the server.
//
// The engine itself (host.js) runs in a background worker, so reading or changing a big file never freezes
// the screen; if a worker can't start here, it runs in the page as before.
import { LOCAL_OPS } from './steps.js';

const MAX_LOCAL_BYTES = 25 * 1024 * 1024; // bigger files go to the server
const ALIAS_KEY = 'gg.local.alias';
const WORKER_WAIT_MS = 4000;

const localIds = new Set(); // files on the phone (the engine has the files themselves)
let aliases = {};           // phone id -> server id, once a file has moved to the server
let ready = null;           // starting the engine and listing saved files
let enabled = false;
let apiBase = '/api/v1';
let engine = null;          // (msg, transfer) -> Promise of the engine's reply

/** Turn the phone engine on (the Android app). `base` is the app's API prefix. */
export function enableLocal(base = '/api/v1') {
  enabled = true;
  apiBase = base;
  try { aliases = JSON.parse(localStorage.getItem(ALIAS_KEY)) || {}; } catch { aliases = {}; }
  ready = (async () => {
    engine = await startEngine();
    const { value } = await engine({ op: 'list' });
    for (const id of value || []) localIds.add(id);
  })();
}
export const localEnabled = () => enabled;
/** 'worker' or 'page': where the engine runs (for tests). */
export let engineMode = null;

/** The engine in a worker when possible; else in the page (some WebViews don't load module workers). */
async function startEngine() {
  try {
    const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('worker timeout')), WORKER_WAIT_MS);
      worker.addEventListener('message', (e) => { if (e.data && e.data.hello) { clearTimeout(timer); resolve(); } }, { once: true });
      worker.addEventListener('error', (e) => { clearTimeout(timer); e.preventDefault?.(); reject(new Error('worker failed')); }, { once: true });
    }).catch((err) => { worker.terminate(); throw err; });
    const waiting = new Map();
    let next = 0;
    worker.addEventListener('message', (e) => {
      const { id, reply, crash } = e.data;
      const job = waiting.get(id);
      if (!job) return;
      waiting.delete(id);
      if (crash !== undefined) job.reject(new Error(crash)); else job.resolve(reply);
    });
    engineMode = 'worker';
    return (msg, transfer = []) => new Promise((resolve, reject) => {
      const id = next++;
      waiting.set(id, { resolve, reject });
      worker.postMessage({ id, msg }, transfer);
    });
  } catch {
    const { dispatch } = await import('./host.js');
    engineMode = 'page';
    return (msg) => dispatch(msg);
  }
}

class LocalError extends Error {
  constructor(info, status) {
    super(info.message);
    this.info = info;
    this.status = status;
  }
}
const notFound = () => { throw new LocalError({ code: 'not_found', message: "This file doesn't exist or has expired. Files are deleted after an hour." }, 404); };

/** The engine's answer ({ value }), or a thrown LocalError; null when only the server can do it (or no such file). */
async function ask(msg, transfer) {
  const reply = await engine(msg, transfer);
  if (reply.error) throw new LocalError(reply.error.info, reply.error.status);
  if (reply.missing) { localIds.delete(msg.id); return null; }
  if (reply.server !== undefined) return null;
  return reply;
}

// ------------------------------------------------------------------------------------------ moving to the server

const moving = new Map();

/** Upload a phone file to the server with its header row and steps; returns the server's id. */
function moveToServer(id) {
  if (aliases[id]) return Promise.resolve(aliases[id]);
  if (moving.has(id)) return moving.get(id);
  const job = (async () => {
    const f = (await ask({ op: 'take', id }))?.value;
    if (!f) notFound();
    const form = new FormData();
    form.append('file', new Blob([f.bytes]), f.meta.filename);
    const up = await send(`${apiBase}/files`, { method: 'POST', body: form });
    let meta = up.file;
    if (f.meta.sheet && meta.sheet !== f.meta.sheet) { // a workbook opened on another sheet
      meta = (await send(`${apiBase}/files/${meta.id}/sheet`, json('PUT', { sheet: f.meta.sheet }))).file;
    }
    if (meta.header_row !== f.meta.header_row) {
      meta = (await send(`${apiBase}/files/${meta.id}/header`, json('PUT', { row: f.meta.header_row }))).file;
    }
    if (f.meta.steps.length) {
      const steps = await withServerIds(f.meta.steps);
      meta = (await send(`${apiBase}/files/${meta.id}/steps`, json('PUT', { steps }))).file;
    }
    aliases[id] = meta.id;
    try { localStorage.setItem(ALIAS_KEY, JSON.stringify(aliases)); } catch { /* ignore */ }
    localIds.delete(id);
    await engine({ op: 'forget', id });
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
    if (typeof v === 'string') { if (localIds.has(v) || aliases[v]) ids.add(v); } else if (Array.isArray(v)) v.forEach(scan);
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
  if (body === undefined && !path.startsWith('/files')) return { path, body }; // settings…: no file in it, no need to wait
  await ready;
  const url = new URL(path, 'https://x');
  const m = /^\/files\/([A-Za-z0-9_-]{22})(?:\/(.*))?$/.exec(url.pathname);
  if (m && localIds.has(m[1])) {
    const [, id, rest = ''] = m;
    if (method === 'DELETE' && rest === '') {
      localIds.delete(id);
      await engine({ op: 'forget', id });
      return { data: null };
    }
    const reply = await ask({ op: 'request', id, rest, method, body, query: url.search });
    if (reply) return { data: reply.value };
    // Only the server can do this: move the file there, then ask it.
  }
  const swappedPath = await withServerIds(url.pathname.split('/')).then((parts) => parts.join('/'));
  const swappedBody = body === undefined ? undefined : await withServerIds(body);
  return { path: swappedPath + url.search, body: swappedBody };
}

/** uploadFile for the app: { data } when the phone opened it, or null to upload it as usual. */
export async function openOnPhone(file) {
  if (!enabled) return null;
  await ready;
  if (file.size > MAX_LOCAL_BYTES) return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const reply = await ask({ op: 'open', name: file.name || '', bytes }, [bytes.buffer]);
  if (!reply) return null;
  localIds.add(reply.value.file.id);
  return { data: reply.value };
}

/** fetchExport for the app: { blob, name } made on the phone, or { url } for the server. */
export async function routeExport(id, path, params) {
  if (!enabled) return { url: `${apiBase}/files/${id}/${path}?${params}` };
  await ready;
  const split = params.get('split_by') || params.get('split_rows') || params.get('files') === '1';
  if (localIds.has(id) && path === 'export' && !split) {
    const format = (params.get('format') || 'csv').toLowerCase();
    const reply = await ask({ op: 'export', id, format, columns: params.getAll('columns') });
    if (reply) return reply.value;
  }
  const serverId = localIds.has(id) || aliases[id] ? await moveToServer(id) : id;
  return { url: `${apiBase}/files/${serverId}/${path}?${params}` };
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
export function onPhone(id) { return enabled && localIds.has(id); }

export { LocalError, LOCAL_OPS };
