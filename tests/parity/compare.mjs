// The phone engine's answers for the same files and steps (see reference.py), compared with the server's.
// node compare.mjs <folder>  — reads <folder>/reference.json, writes <folder>/report.json and <folder>/xlsx/*.xlsx
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const lib = path.join(here, '../../gridglass/static/js/local');
const { ingestText, ingestGrid, checkWorkbook, gridTop, topRows, localFormat, IngestError, Unsupported } = await import(`${lib}/ingest.js`);
const { openWorkbook } = await import(`${lib}/xlsxread.js`);
const { normalize, build, matchedRows, StepError } = await import(`${lib}/steps.js`);
const { preview, profile, summary, distinctValues, exportTable } = await import(`${lib}/engine.js`);
const { cell } = await import(`${lib}/table.js`);
const { check } = await import(`${lib}/health.js`);

const folder = process.argv[2];
const ref = JSON.parse(fs.readFileSync(path.join(folder, 'reference.json'), 'utf8'));
fs.mkdirSync(path.join(folder, 'xlsx'), { recursive: true });
const plain = (x) => JSON.parse(JSON.stringify(x ?? null, (k, v) => (typeof v === 'bigint' ? Number(v) : v)));
const report = { same: 0, server: 0, diffs: [], why: {} };

function differ(cid, what, a, b) {
  const x = JSON.stringify(plain(a)); const y = JSON.stringify(plain(b));
  if (x === y) return false;
  let i = 0; while (i < x.length && x[i] === y[i]) i += 1;
  report.diffs.push({ case: cid, what, server: x.slice(Math.max(0, i - 60), i + 100), phone: y.slice(Math.max(0, i - 60), i + 100) });
  return true;
}

/** A file read as the phone reads it: { table, headerRow, top } (a workbook: its first sheet). */
async function readFile(bytes, fmt) {
  if (fmt !== 'xlsx') {
    const r = ingestText(bytes, fmt);
    return { ...r, top: topRows(bytes, fmt, 20) };
  }
  checkWorkbook(bytes);
  const book = await openWorkbook(bytes);
  const grid = await book.grid(book.sheets[0]);
  return { ...ingestGrid(grid, 'auto'), top: gridTop(grid, 20) };
}

// Every file, read once (Merge and Stack use them by the id reference.py gave them).
const tables = new Map();
for (const cid of Object.keys(ref)) {
  const ext = JSON.parse(fs.readFileSync(path.join(folder, `${cid}.json`), 'utf8')).ext;
  try {
    tables.set(cid, (await readFile(new Uint8Array(fs.readFileSync(path.join(folder, `${cid}.bin`))), localFormat(`data.${ext}`))).table);
  } catch (e) {
    tables.set(cid, e instanceof Unsupported ? e : null);
  }
}
function resolve(id) {
  const t = tables.get(id.slice(-5)) ?? null;
  if (t instanceof Unsupported) throw t;
  return t;
}

for (const [cid, want] of Object.entries(ref)) {
  const bytes = new Uint8Array(fs.readFileSync(path.join(folder, `${cid}.bin`)));
  const fmt = localFormat(`data.${JSON.parse(fs.readFileSync(path.join(folder, `${cid}.json`), 'utf8')).ext}`);
  let read; let table;
  try {
    const r = await readFile(bytes, fmt);
    table = r.table;
    const n = table.columns[0]?.length || 0;
    const rows = [];
    for (let i = 0; i < n; i += 1) rows.push(table.names.map((_, c) => cell(table.columns[c][i], table.types[c])));
    read = { header_row: r.headerRow, columns: table.names.map((name, c) => ({ name, type: table.types[c] })), rows, top: r.top };
  } catch (e) {
    if (e instanceof Unsupported) { report.server += 1; continue; } // handed to the server: its own answer
    read = e instanceof IngestError ? { error: e.message } : { crash: String(e.stack).slice(0, 200) };
  }
  if (want.read.crash) { report.same += 1; continue; } // the server itself fails here; nothing to match
  if (differ(cid, 'read', want.read, read)) continue;
  if (!want.steps) { report.same += 1; continue; }
  const got = {};
  try {
    const steps = want.steps.map(normalize);
    const r = build(table, steps, resolve);
    Object.assign(got, { normalized: steps, preview: preview(r, 100000), page: preview(r, 7, 3), profile: profile(r), summary: summary(r), health: check(r) });
    if (want.values_col !== undefined) got.values = distinctValues(r, want.values_col, null, 5);
    if (steps[steps.length - 1].op === 'update_rows') got.matched = matchedRows(table, steps, resolve);
    const decimals = steps.some((s) => s.op === 'pivot') ? 2 : null;
    for (const f of ['csv', 'json', 'xlsx']) {
      const { blob } = await exportTable(r, f, { decimals });
      const buf = Buffer.from(await blob.arrayBuffer());
      if (f === 'xlsx') fs.writeFileSync(path.join(folder, 'xlsx', `${cid}.xlsx`), buf);
      else got[f] = new TextDecoder('utf-8', { ignoreBOM: true }).decode(buf);
    }
  } catch (e) {
    if (e instanceof Unsupported) { report.server += 1; report.why[e.message] = (report.why[e.message] || 0) + 1; continue; }
    if (e instanceof StepError) got.error = { code: e.code, message: e.message, ...e.details };
    else got.crash = String(e.stack).slice(0, 200);
  }
  if (want.crash) { report.same += 1; continue; }
  const keys = ['normalized', 'preview', 'page', 'profile', 'summary', 'health', 'values', 'matched', 'csv', 'json', 'error', 'crash'];
  if (!keys.some((k) => differ(cid, k, want[k], got[k]))) report.same += 1;
}
fs.writeFileSync(path.join(folder, 'report.json'), JSON.stringify(report, null, 1));
console.log(`same ${report.same}, handed to server ${report.server}, different ${report.diffs.length}`);
