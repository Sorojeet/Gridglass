// Previews, column stats, filter values and downloads for a table on the phone (pipeline.preview,
// pipeline.profile, pipeline.distinct_values, io.export), giving the same answers as the server.
import { asText, cell, compare, key, writeCsv, writeJson } from './table.js';
import { rowsOf } from './steps.js';
import { writeXlsx } from './xlsx.js';
import { Unsupported, compareText, strip } from './text.js';

export const XLSX_MAX_ROWS = 1_048_575;

/** pipeline.preview */
export function preview(t, limit = 200, offset = 0) {
  const total = rowsOf(t);
  const end = Math.min(total, offset + limit);
  const rows = [];
  for (let r = offset; r < end; r += 1) rows.push(t.names.map((_, c) => cell(t.columns[c][r], t.types[c])));
  return {
    columns: t.names.map((name, c) => ({ name, type: t.types[c] })),
    rows,
    offset,
    total_rows: total,
    truncated: total > rows.length,
  };
}

/** pipeline.profile: type, blanks, distinct values (a blank counts as one) and up to 3 examples per column. */
export function profile(t, sample = 3) {
  const n = rowsOf(t);
  return t.names.map((name, c) => {
    const vals = t.columns[c];
    let blanks = 0;
    const distinct = new Set();
    for (const v of vals) { if (v === null) blanks += 1; distinct.add(key(v)); }
    const examples = [];
    const seen = new Set();
    for (let r = 0; r < Math.min(n, 500) && examples.length < sample; r += 1) {
      const v = vals[r];
      if (v === null || seen.has(key(v))) continue;
      seen.add(key(v));
      examples.push(cell(v, t.types[c]));
    }
    return { name, type: t.types[c], rows: n, blanks, distinct: distinct.size, examples };
  });
}

const BARS = 8;

/** pipeline.summary: blanks, distinct values, min, max and bars for each column, over every row. */
export function summary(t) {
  const n = rowsOf(t);
  return t.names.map((name, c) => {
    const type = t.types[c];
    const ranged = ['integer', 'decimal', 'date', 'datetime'].includes(type);
    const distinct = new Map();
    let blanks = 0;
    let lo = null; let hi = null;
    for (const v of t.columns[c]) {
      if (v === null) { blanks += 1; continue; }
      const k = key(v);
      distinct.set(k, (distinct.get(k) || 0) + 1);
      if (!ranged || (type === 'decimal' && !Number.isFinite(v))) continue;
      if (lo === null || v < lo) lo = v;
      if (hi === null || v > hi) hi = v;
    }
    let bars = [];
    const plo = lo === null ? null : Number(lo); // days, or microseconds
    const phi = hi === null ? null : Number(hi);
    if (plo !== null && phi > plo) {
      const scale = BARS / (phi - plo);
      if (scale && Number.isFinite(scale)) {
        bars = new Array(BARS).fill(0);
        for (const v of t.columns[c]) {
          if (v === null || (type === 'decimal' && !Number.isFinite(v))) continue;
          bars[Math.max(0, Math.min(BARS - 1, Math.floor((Number(v) - plo) * scale)))] += 1;
        }
      }
    } else if (!ranged && distinct.size >= 2 && distinct.size <= BARS) bars = [...distinct.values()].sort((a, b) => b - a);
    const show = (v) => { const x = v === null ? null : cell(v, type); return x === 0 ? 0 : x; }; // no "-0"
    return { name, type, rows: n, blanks, distinct: distinct.size, min: show(lo), max: show(hi), bars };
  });
}

/** pipeline.distinct_values: the values in a column with counts, for the filter's dropdown. */
export function distinctValues(t, column, query = null, limit = 200) {
  const c = t.names.indexOf(column);
  if (c === -1) { const e = new Error(`Column not found: '${column}'.`); e.code = 'error'; throw e; }
  const type = t.types[c];
  const counts = new Map();
  const q = query ? query.toLowerCase() : null;
  for (const v of t.columns[c]) {
    if (v === null) continue;
    if (type === 'text' && strip(v) === '') continue;
    if (q !== null && !asText(v, type).toLowerCase().includes(q)) continue;
    const k = key(v);
    const hit = counts.get(k);
    if (hit) hit.n += 1; else counts.set(k, { v, n: 1 });
  }
  let items = [...counts.values()];
  const distinct = items.length;
  const byValue = (a, b) => compare(a.v, b.v, type);
  if (distinct > limit) items = items.sort((a, b) => (b.n - a.n) || byValue(a, b)).slice(0, limit);
  items.sort(byValue);
  return {
    column,
    type,
    values: items.map((it) => ({ value: cell(it.v, type), count: it.n })),
    distinct,
    truncated: distinct > limit,
  };
}

/** A problem with a download; the server's ExportError (code export_failed). */
export class ExportError extends Error {
  constructor(message) {
    super(message);
    this.code = 'export_failed';
  }
}

const MIME = { csv: 'text/csv', json: 'application/json', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };

/** io.export for one file without splitting (anything else goes to the server). Returns { blob, ext }. */
export async function exportTable(t, fmt, { columns = null, decimals = null } = {}) {
  if (!['csv', 'json', 'xlsx'].includes(fmt)) throw new Unsupported(`export as ${fmt}`);
  let table = t;
  if (columns && columns.length) {
    const missing = columns.find((c) => !t.names.includes(c));
    if (missing !== undefined) throw new ExportError(`Column not found: '${missing}'.`);
    const idx = columns.map((c) => t.names.indexOf(c));
    table = { names: [...columns], types: idx.map((i) => t.types[i]), dtypes: t.dtypes && idx.map((i) => t.dtypes[i]), columns: idx.map((i) => t.columns[i]), height: rowsOf(t) };
  }
  const rows = Array.from({ length: rowsOf(table) }, (_, i) => i);
  if (fmt === 'csv') return { blob: new Blob([writeCsv(table, rows, decimals)], { type: MIME.csv }), ext: 'csv' };
  if (fmt === 'json') return { blob: new Blob([writeJson(table, rows)], { type: MIME.json }), ext: 'json' };
  if (rows.length > XLSX_MAX_ROWS) {
    throw new ExportError(`A .xlsx sheet holds at most ${XLSX_MAX_ROWS.toLocaleString('en-US')} rows; this has ${rows.length.toLocaleString('en-US')}. Export as CSV instead.`);
  }
  return { blob: new Blob([await writeXlsx(table, rows, decimals)], { type: MIME.xlsx }), ext: 'xlsx' };
}

export { compareText };
