// Phone copies of the server's tools that reshape a table or bring in other files (steps.py: Pivot, Unpivot,
// Merge, Stack). Anything the phone can't be sure of matching the server on throws Unsupported.
import { Unsupported, pyStrip, strip } from './text.js';
import { asText, compare, key } from './table.js';
import { DAY_US, floorDiv, inferTypes } from './types.js';
import { cleanNames } from './ingest.js';
import {
  ColumnError, FRIENDLY, col, dtypeOfCol, dtypesOf, fits, floatSum, floatToInt, groupRows, intSum, isNumeric,
  makeTable, matcher, need, no, noClash, pyStr, q, range, round2, round2Between, rowsOf,
} from './frame.js';

const U = 2 ** -53;
const fmt = (n) => n.toLocaleString('en-US');

// ------------------------------------------------------------------------------------------ type changes

/** Polars' text -> Float64 cast (strict=False). */
function textToFloat(s) {
  if (/^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?$/.test(s)) return Number(s);
  if (/inf|nan/i.test(s)) no('infinity or NaN');
  return null;
}

/** Series.cast(to, strict=False) between the types the phone knows; anything else: Unsupported. */
export function castLoose(vals, from, to) {
  if (from === to) return vals;
  const map = (f) => vals.map((v) => (v === null ? null : f(v)));
  if (to === 'str') return map((v) => asText(v, FRIENDLY[from]));
  if (from === 'bool' && isNumeric(to)) return map((v) => (v ? 1 : 0));
  if (to === 'f64' && (from === 'i64' || from === 'u32')) return vals;
  if (to === 'i64' && from === 'u32') return vals;
  if (to === 'u32' && from === 'i64') return map((v) => (fits('u32', v) ? v : null));
  if (to === 'i64' && from === 'f64') return map(floatToInt);
  if (to === 'u32' && from === 'f64') return map((v) => { const n = floatToInt(v); return n !== null && fits('u32', n) ? n : null; });
  if (to === 'bool' && isNumeric(from)) return map((v) => { if (Number.isNaN(v)) no('NaN'); return v !== 0; });
  if (from === 'date' && to === 'dt') return map((v) => BigInt(v) * DAY_US);
  if (from === 'dt' && to === 'date') return map((v) => Number(floorDiv(v, DAY_US)));
  if (from === 'str' && to === 'f64') return map(textToFloat);
  if (from === 'str' && to === 'i64') {
    return map((v) => {
      if (!/^[+-]?[0-9]+$/.test(v)) return null;
      const n = BigInt(v);
      if (n >= 2n ** 63n || n < -(2n ** 63n)) return null;
      const x = Number(n);
      if (!Number.isSafeInteger(x)) no('very large whole number');
      return x === 0 ? 0 : x;
    });
  }
  return no(`changing ${from} to ${to}`);
}

/** Polars' supertype when stacking (concat how="diagonal_relaxed"). */
function supertype(a, b) {
  if (a === b) return a;
  if (a === 'str' || b === 'str') return 'str';
  const num = ['bool', 'u32', 'i64', 'f64'];
  if (num.includes(a) && num.includes(b)) return num[Math.max(num.indexOf(a), num.indexOf(b))];
  if ((a === 'date' && b === 'dt') || (a === 'dt' && b === 'date')) return 'dt';
  return no(`stacking ${a} with ${b}`);
}

/** pl.concat(parts, how="diagonal_relaxed"): columns by name, in order of first appearance, missing ones blank. */
function concatDiagonal(parts) {
  const names = [];
  const dts = new Map();
  for (const p of parts) {
    const d = dtypesOf(p);
    p.names.forEach((n, i) => {
      if (!dts.has(n)) { names.push(n); dts.set(n, d[i]); } else dts.set(n, supertype(dts.get(n), d[i]));
    });
  }
  const columns = names.map((n) => {
    const out = [];
    for (const p of parts) {
      const i = p.names.indexOf(n);
      const h = rowsOf(p);
      if (i === -1) { for (let r = 0; r < h; r += 1) out.push(null); continue; }
      const vals = castLoose(p.columns[i], dtypesOf(p)[i], dts.get(n));
      for (let r = 0; r < h; r += 1) out.push(vals[r]);
    }
    return out;
  });
  const height = parts.reduce((s, p) => s + rowsOf(p), 0);
  return makeTable(names, names.map((n) => dts.get(n)), columns, height);
}

const noDupes = (names) => { if (new Set(names).size !== names.length) no('repeated column names'); };

// ------------------------------------------------------------------------------------------ Merge

/** steps._as_type: the second file's key converted to this file's type (values that don't fit can't match). */
function asType(vals, have, want) {
  if (want === 'str') return castLoose(vals, have, 'str');
  if (want === 'bool' && !isNumeric(have)) {
    const text = castLoose(vals, have, 'str');
    return text.map((v) => {
      if (v === null) return null;
      const t = strip(v).toLowerCase();
      return t === 'true' || t === 'yes' ? true : t === 'false' || t === 'no' ? false : null;
    });
  }
  return castLoose(vals, have, want);
}

const ORDER = { left: 'left', inner: 'left', semi: 'left', anti: 'left', right: 'right', full: 'left_right' };

export function merge(t, s, resolve) {
  let right = null;
  try {
    right = resolve ? resolve(s.other) : null;
  } catch (err) {
    if (err instanceof Unsupported) throw err;
    right = null;
  }
  if (!right) throw new ColumnError('The second file has expired or was removed. Please upload it again.');
  const lefts = s.keys.map((k) => k.left);
  const rights = s.keys.map((k) => k.right);
  need(t, lefts);
  const missing = [...rights, ...(s.columns || [])].filter((c) => !right.names.includes(c));
  if (missing.length) throw new ColumnError(`Not in the second file: ${q(missing)}.`);
  noDupes(lefts); noDupes(rights);
  const how = s.how;
  const bring = how === 'anti' || how === 'semi' ? [] : s.columns !== null ? s.columns : right.names.filter((c) => !rights.includes(c));
  const sel = [...new Set([...rights, ...bring])];
  const rc = sel.map((n) => ({ name: n, dtype: dtypeOfCol(right, n), vals: col(right, n) }));
  lefts.forEach((l, k) => {
    const c = rc.find((x) => x.name === rights[k]);
    const want = dtypeOfCol(t, l);
    if (c.dtype !== want) { c.vals = asType(c.vals, c.dtype, want); c.dtype = want; }
  });
  for (const c of rc) if (c.dtype === 'f64' && c.vals.some((v) => v !== null && Number.isNaN(v))) no('NaN');
  // Repeated keys in the second file: use the first.
  let rrows = range(rowsOf(right));
  const keyCols = rights.map((r) => rc.find((x) => x.name === r).vals);
  const rkey = (r) => keyCols.map((c) => key(c[r])).join('\u0001');
  if (s.first_match && how !== 'anti' && how !== 'semi') {
    const seen = new Set();
    rrows = rrows.filter((r) => { const k = rkey(r); if (seen.has(k)) return false; seen.add(k); return true; });
  }
  // Names: a brought column named like one of this file's keys gets the suffix; the keys get this file's names.
  const clash = (n) => bring.includes(n) && lefts.includes(n) && !rights.includes(n);
  noDupes(rc.map((c) => (clash(c.name) ? `${c.name}${s.suffix}` : c.name))); // two renames, one after the other
  const renamed = rc.map((c) => {
    if (clash(c.name)) return `${c.name}${s.suffix}`;
    const k = rights.indexOf(c.name);
    return k >= 0 ? lefts[k] : c.name;
  });
  noDupes(renamed);
  const extra = rc.map((c, i) => ({ ...c, out: renamed[i] })).filter((c) => !rights.includes(c.name));
  for (const c of extra) if (t.names.includes(c.out)) c.out = `${c.out}${s.suffix}`;
  noDupes([...t.names, ...extra.map((c) => c.out)]);

  // Matching rows (a blank key never matches).
  const lcols = lefts.map((l) => col(t, l));
  const lkey = (r) => (lcols.some((c) => c[r] === null) ? null : lcols.map((c) => key(c[r])).join('\u0001'));
  const hasNull = (r) => keyCols.some((c) => c[r] === null);
  const index = new Map();
  for (const r of rrows) {
    if (hasNull(r)) continue;
    const k = rkey(r);
    if (!index.has(k)) index.set(k, []);
    index.get(k).push(r);
  }
  const pairs = []; // [left row | null, right row | null]
  const n = rowsOf(t);
  if (ORDER[how] === 'left' || how === 'full') {
    const matched = new Set();
    for (let l = 0; l < n; l += 1) {
      const k = lkey(l);
      const hits = k === null ? undefined : index.get(k);
      if (how === 'semi') { if (hits) pairs.push([l, null]); continue; }
      if (how === 'anti') { if (!hits) pairs.push([l, null]); continue; }
      if (hits) for (const r of hits) { pairs.push([l, r]); matched.add(r); } else if (how !== 'inner') pairs.push([l, null]);
    }
    if (how === 'full') for (const r of rrows) if (!matched.has(r)) pairs.push([null, r]);
  } else { // right
    const lindex = new Map();
    for (let l = 0; l < n; l += 1) {
      const k = lkey(l);
      if (k === null) continue;
      if (!lindex.has(k)) lindex.set(k, []);
      lindex.get(k).push(l);
    }
    for (const r of rrows) {
      const hits = hasNull(r) ? undefined : lindex.get(rkey(r));
      if (hits) for (const l of hits) pairs.push([l, r]); else pairs.push([null, r]);
    }
  }
  const dts = dtypesOf(t);
  const columns = t.names.map((name, i) => {
    const k = lefts.indexOf(name);
    const kv = k >= 0 ? keyCols[k] : null;
    return pairs.map(([l, r]) => (l !== null ? t.columns[i][l] : kv && r !== null ? kv[r] : null));
  });
  for (const c of extra) columns.push(pairs.map(([, r]) => (r === null ? null : c.vals[r])));
  return makeTable([...t.names, ...extra.map((c) => c.out)], [...dts, ...extra.map((c) => c.dtype)], columns, pairs.length);
}

// ------------------------------------------------------------------------------------------ Stack

const PY_SPACE = /[\t\n\v\f\r\x1c-\x1f \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/;
// Letters whose casefold() differs from toLowerCase() (ß -> ss, ligatures, final sigma, Cherokee…).
const FOLD_SPECIAL = /[\u00df\u0149\u01f0\u0345\u0390\u03b0\u03c2\u03d0-\u03f5\u0587\u13a0-\u13ff\u1e96-\u1e9e\u1f00-\u1fff\ufb00-\ufb17\uab70-\uabbf]/;

/** steps._key: names match ignoring capitals and extra spaces. */
function nameKey(name) {
  if (FOLD_SPECIAL.test(name)) no('a name with special capitals');
  const s = pyStrip(name);
  return (s ? s.split(PY_SPACE).join(' ') : '').toLowerCase();
}

export function stack(t, s, resolve) {
  const label = (i) => { const names = s.other_names || []; return i < names.length && names[i] ? names[i] : `File ${i + 2}`; };
  const frames = s.others.map((id, i) => {
    let f = null;
    try { f = resolve ? resolve(id) : null; } catch (err) { if (err instanceof Unsupported) throw err; f = null; }
    if (!f) throw new ColumnError(`${label(i)} has expired or was removed. Please add it again.`);
    return f;
  });
  if (s.source_column && t.names.includes(s.source_column)) {
    throw new ColumnError(`There's already a column called '${s.source_column}'. Choose another name.`);
  }
  const spelling = new Map(t.names.map((c) => [nameKey(c), c]));
  let parts = [t];
  for (const f of frames) {
    const names = f.names.map((c) => {
      const k = nameKey(c);
      if (!spelling.has(k)) spelling.set(k, c);
      return spelling.get(k);
    });
    if (new Set(names).size < names.length) throw new ColumnError('A file has two columns with the same name (ignoring capitals and spaces).');
    parts.push(makeTable(names, dtypesOf(f), f.columns, rowsOf(f)));
  }
  if (s.source_column) {
    if (parts.slice(1).some((p) => p.names.includes(s.source_column))) {
      throw new ColumnError(`There's already a column called '${s.source_column}'. Choose another name.`);
    }
    const labels = [s.this_name || 'This file', ...frames.map((_, i) => label(i))];
    parts = parts.map((p, i) => makeTable([...p.names, s.source_column], [...dtypesOf(p), 'str'],
      [...p.columns, new Array(rowsOf(p)).fill(labels[i])], rowsOf(p)));
  }
  let out = concatDiagonal(parts);
  if (s.source_column) {
    const i = out.names.indexOf(s.source_column);
    const order = [...range(out.names.length).filter((k) => k !== i), i];
    out = makeTable(order.map((k) => out.names[k]), order.map((k) => out.dtypes[k]), order.map((k) => out.columns[k]), rowsOf(out));
  }
  return out;
}

// ------------------------------------------------------------------------------------------ Unpivot and transpose

export function unpivot(t, s) {
  if (s.mode === 'transpose') return transpose(t, s);
  const on = s.columns || t.names.filter((c) => !s.keep.includes(c));
  need(t, [...s.keep, ...on]);
  if (!on.length) throw new ColumnError('Choose at least one column to unpivot.');
  noClash(s.keep, [s.attribute_name, s.value_name]);
  noDupes([...s.keep, ...on]);
  const dts = dtypesOf(t);
  const onDts = on.map((c) => dts[t.names.indexOf(c)]);
  const mixed = new Set(onDts).size > 1; // mixed types can't share one column
  const valueDt = mixed ? 'str' : onDts[0];
  const n = rowsOf(t);
  const keepIdx = s.keep.map((c) => t.names.indexOf(c));
  const columns = [...keepIdx.map(() => []), [], []];
  for (const c of on) {
    const i = t.names.indexOf(c);
    const vals = mixed ? castLoose(t.columns[i], dts[i], 'str') : t.columns[i];
    for (let r = 0; r < n; r += 1) {
      keepIdx.forEach((k, j) => columns[j].push(t.columns[k][r]));
      columns[keepIdx.length].push(c);
      columns[keepIdx.length + 1].push(vals[r]);
    }
  }
  return makeTable([...s.keep, s.attribute_name, s.value_name], [...keepIdx.map((k) => dts[k]), 'str', valueDt], columns, n * on.length);
}

const MAX_TRANSPOSE = 500;

function transpose(t, s) {
  if (s.header) need(t, [s.header]);
  const rows = rowsOf(t);
  if (rows > MAX_TRANSPOSE) {
    throw new ColumnError(`Transpose makes one column for each row, so it works on up to ${fmt(MAX_TRANSPOSE)} rows; `
      + `this has ${fmt(rows)}. Filter or keep fewer rows first.`);
  }
  const body = t.names.filter((c) => c !== s.header);
  if (!body.length) throw new ColumnError("There's nothing to flip besides the header column.");
  let heads;
  if (s.header) {
    const i = t.names.indexOf(s.header);
    heads = cleanNames(t.columns[i].map((v) => (v === null ? '' : pyStr(v, t.types[i]))));
  } else heads = range(rows).map((r) => `Column ${r + 1}`);
  let first = s.header || 'Field';
  while (heads.includes(first)) first += ' (field)';
  const texts = body.map((c) => { const i = t.names.indexOf(c); return t.columns[i].map((v) => asText(v, t.types[i])); });
  const columns = [body, ...range(rows).map((r) => texts.map((c) => c[r]))];
  const names = [first, ...heads];
  const inferred = inferTypes({ names, types: names.map(() => 'text'), columns });
  const dts = inferred.types.map((x) => ({ text: 'str', integer: 'i64', decimal: 'f64', boolean: 'bool', date: 'date', datetime: 'dt' }[x]));
  return makeTable(inferred.names, dts, inferred.columns, body.length);
}

// ------------------------------------------------------------------------------------------ Pivot

const TITLE = {
  sum: 'Sum of {c}', average: 'Average of {c}', min: 'Min of {c}', max: 'Max of {c}', median: 'Median of {c}',
  count: 'Count of {c}', count_distinct: 'Distinct {c}', first: 'First {c}', last: 'Last {c}',
};
const TOTAL = 'Grand Total';
const BLANK = '(blank)';
const SEP = ' · ';
const MAX_COLUMNS = 200;
const MAX_PAGES = 200;

const outputName = (a) => a.name || (a.func === 'count_rows' ? 'Count' : TITLE[a.func].replace('{c}', a.column));

function aggDtype(a, dt) {
  switch (a.func) {
    case 'count_rows': case 'count': case 'count_distinct': return 'u32';
    case 'sum': return dt === 'f64' || dt === 'i64' ? dt : no(`sum of ${dt}`);
    case 'average': case 'median': return isNumeric(dt) && dt !== 'u32' ? 'f64' : no(`average of ${dt}`);
    default: return dt;
  }
}

/** One aggregation over some rows (Aggregation.expr), rounded as the server rounds. */
function aggregate(a, vals, rows, dt) {
  if (a.func === 'count_rows') return rows.length;
  const xs = [];
  for (const r of rows) if (vals[r] !== null) xs.push(vals[r]);
  if (dt === 'f64' && xs.some(Number.isNaN)) no('NaN');
  switch (a.func) {
    case 'count': return xs.length;
    case 'count_distinct': return new Set(rows.map((r) => key(vals[r]))).size;
    case 'first': return rows.length ? vals[rows[0]] : null;
    case 'last': return rows.length ? vals[rows[rows.length - 1]] : null;
    case 'min': case 'max': {
      if (!xs.length) return null;
      const type = FRIENDLY[dt];
      let best = xs[0];
      for (const x of xs) { const c = compare(x, best, type); if (a.func === 'min' ? c < 0 : c > 0) best = x; }
      return best;
    }
    case 'sum': {
      if (dt === 'i64') return intSum(xs);
      if (!xs.length) return 0;
      const { s, err } = floatSum(xs);
      return round2Between(s - err, s + err);
    }
    case 'average': {
      if (!xs.length) return null;
      if (dt === 'i64') { const m = intSum(xs) / xs.length; return round2Between(m - 2 * U * Math.abs(m), m + 2 * U * Math.abs(m)); }
      const { s, err, abs } = floatSum(xs);
      const m = s / xs.length;
      const e = (2 * err + 8 * U * abs) / xs.length + 4 * U * Math.abs(m);
      return round2Between(m - e, m + e);
    }
    default: { // median
      if (!xs.length) return null;
      const ys = [...xs].sort((p, q2) => p - q2);
      const k = ys.length;
      if (k % 2) return round2(ys[(k - 1) / 2]);
      const lo = ys[k / 2 - 1]; const hi = ys[k / 2];
      const m = lo + (hi - lo) * 0.5;
      const e = 4 * U * Math.max(Math.abs(lo), Math.abs(hi));
      return round2Between(m - e, m + e);
    }
  }
}

/** report_values as the app sends them (text, numbers, true/false or ISO dates), as a set of keys. */
function chosenKeys(values, dt) {
  const kinds = new Set(values.map((v) => typeof v));
  if (kinds.size !== 1) no('mixed report filter values');
  const kind = [...kinds][0];
  if (dt === 'str' && kind === 'string') return new Set(values.map(key));
  if ((dt === 'i64' || dt === 'u32') && kind === 'number' && values.every(Number.isInteger)) return new Set(values.filter((v) => fits(dt, v)).map(key));
  if (dt === 'f64' && kind === 'number') return new Set(values.map(key));
  if (dt === 'bool' && kind === 'boolean') return new Set(values.map(key));
  if (dt === 'date' && kind === 'string') {
    return new Set(values.map((v) => {
      const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(v);
      if (!m) no('unusual date');
      const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
      if (d.getUTCMonth() !== Number(m[2]) - 1 || Number(m[1]) < 1) no('unusual date');
      return key(Math.round(d.getTime() / 86400000));
    }));
  }
  return no('report filter values of another type');
}

/** Rows sorted by these columns (nulls last, ties keep their order). */
function sortedIndex(t, names, descending) {
  const keys = names.map((n) => ({ v: col(t, n), type: t.types[t.names.indexOf(n)] }));
  for (const k of keys) if (k.type === 'decimal' && k.v.some((x) => x !== null && Number.isNaN(x))) no('NaN');
  const idx = range(rowsOf(t));
  idx.sort((a, b) => {
    for (const k of keys) {
      const x = k.v[a]; const y = k.v[b];
      if (x === null || y === null) { if (x === y) continue; return x === null ? 1 : -1; }
      const c = compare(x, y, k.type);
      if (c) return descending ? -c : c;
    }
    return a - b;
  });
  return idx;
}
const reorder = (t, idx) => makeTable(t.names, dtypesOf(t), t.columns.map((c) => idx.map((i) => c[i])), idx.length);

export function pivot(t0, s) {
  let t = t0;
  let rowsIdx = range(rowsOf(t));
  if (s.filters.length) {
    need(t, s.filters.map((c) => c.column));
    const hit = matcher(t, s.filters, s.filter_match);
    rowsIdx = rowsIdx.filter((r) => hit(r) === true);
  }
  if (s.report_filter) {
    need(t, [s.report_filter]);
    if (s.report_values.length) {
      const set = chosenKeys(s.report_values, dtypeOfCol(t, s.report_filter));
      const v = col(t, s.report_filter);
      rowsIdx = rowsIdx.filter((r) => v[r] !== null && set.has(key(v[r])));
    }
  }
  const aggs = s.values.length ? s.values : [{ func: 'count_rows', column: null, name: null }];
  const keys = [...s.rows, ...(s.columns ? [s.columns] : [])];
  need(t, [...keys, ...aggs.filter((a) => a.column).map((a) => a.column)]);
  if (new Set(s.rows).size !== s.rows.length) throw new ColumnError('Each column can only be used once in Rows.');
  if (s.columns && s.rows.includes(s.columns)) throw new ColumnError(`'${s.columns}' can't be in both Rows and Columns.`);
  if (s.report_filter && keys.includes(s.report_filter)) throw new ColumnError(`'${s.report_filter}' can't be the report filter and in Rows or Columns.`);
  for (const a of aggs) {
    if (['sum', 'average', 'median'].includes(a.func) && !isNumeric(dtypeOfCol(t, a.column))) {
      const type = t.types[t.names.indexOf(a.column)];
      const kind = type === 'date' || type === 'datetime' ? 'dates' : type === 'text' ? 'text' : 'not numbers';
      throw new ColumnError(`${outputName(a)} can't be worked out: '${a.column}' holds ${kind}. `
        + `Pick a number column for that value, or change ${TITLE[a.func].split(' ')[0]} to Count.`);
    }
  }
  const names = aggs.map(outputName);
  const dupes = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))].sort((a, b) => compare(a, b, 'text'));
  if (dupes.length) throw new ColumnError(`The same value is listed twice: ${q(dupes)}.`);
  noClash(keys, names);
  if (s.sort_by && s.sort_by !== 'rows' && !names.includes(s.sort_by)) throw new ColumnError(`Sort by one of the Values (${q(names)}), or by the Rows.`);
  const ctx = { s, aggs, names };
  if (s.pages) {
    need(t, [s.pages]);
    if (keys.includes(s.pages)) throw new ColumnError(`'${s.pages}' can't be both a page and in Rows or Columns.`);
    if (names.includes(s.pages)) throw new ColumnError(`'${s.pages}' is also the name of a value. Rename one of them first.`);
    return pages(t, rowsIdx, ctx);
  }
  if (s.columns) { // column values become headers: blanks get a label, and a value named like a Rows column gets (2)
    const i = t.names.indexOf(s.columns);
    const labels = t.columns[i].map((v) => {
      const c = asText(v, t.types[i]);
      return c === null || strip(c) === '' ? BLANK : s.rows.includes(c) ? `${c} (2)` : c;
    });
    const columns = [...t.columns]; columns[i] = labels;
    const d = [...dtypesOf(t)]; d[i] = 'str';
    t = makeTable(t.names, d, columns, rowsOf(t));
  }
  return one(t, rowsIdx, ctx);
}

function aggRow(t, rows, ctx) {
  return ctx.aggs.map((a) => (a.func === 'count_rows' ? rows.length : aggregate(a, col(t, a.column), rows, dtypeOfCol(t, a.column))));
}

/** Pivot._one: the pivot of these rows. */
function one(t, rowsIdx, c0) {
  // The value types, from this table: a value of the Columns field itself counts its labels (text).
  const ctx = { ...c0, dts: c0.aggs.map((a) => (a.column ? aggDtype(a, dtypeOfCol(t, a.column)) : 'u32')) };
  const { s, names } = ctx;
  const dts = dtypesOf(t);
  const rowDts = s.rows.map((n) => dts[t.names.indexOf(n)]);
  const keyAt = (n, r) => { const v = col(t, n)[r]; return v === 0 ? 0 : v; }; // a group's key: -0.0 comes back as 0.0
  if (!s.columns) {
    const groups = groupRows(t, s.rows, rowsIdx);
    const cols = [...s.rows.map((n) => groups.map((g) => keyAt(n, g.rows[0]))), ...names.map(() => [])];
    for (const g of groups) aggRow(t, g.rows, ctx).forEach((v, k) => cols[s.rows.length + k].push(v));
    let out = makeTable([...s.rows, ...names], [...rowDts, ...ctx.dts], cols, groups.length);
    out = sorted(out, t, rowsIdx, ctx);
    if (s.totals) out = withTotal(out, aggRow(t, rowsIdx, ctx), names, ctx);
    return out;
  }
  const keys = [...s.rows, s.columns];
  const long = groupRows(t, keys, rowsIdx);
  const labelCol = col(t, s.columns);
  const labels = [...new Set(long.map((g) => labelCol[g.rows[0]]))];
  if (labels.length * ctx.aggs.length > MAX_COLUMNS) {
    throw new ColumnError(`'${s.columns}' has ${fmt(labels.length)} different values — that would make too many columns `
      + `(limit ${MAX_COLUMNS}). Pick a column with fewer distinct values, or filter first.`);
  }
  const header = (n, l) => (names.length === 1 ? l : `${n}${SEP}${l}`);
  const wideNames = names.flatMap((n) => labels.map((l) => header(n, l)));
  const index = groupRows(t, s.rows, long.map((g) => g.rows[0]));
  const at = new Map(index.map((g, k) => [g.key, k]));
  const cells = wideNames.map(() => new Array(index.length).fill(null));
  const rk = (tt, r) => s.rows.map((n) => key(col(tt, n)[r])).join('\u0001'); // same keys as groupRows
  for (const g of long) {
    const row = at.get(rk(t, g.rows[0]));
    const li = labels.indexOf(labelCol[g.rows[0]]);
    aggRow(t, g.rows, ctx).forEach((v, k) => { cells[k * labels.length + li][row] = v; });
  }
  const rowCols = s.rows.map((n) => index.map((g) => keyAt(n, g.rows[0])));
  const allNames = [...s.rows, ...wideNames];
  noDupes(allNames);
  const cellDts = names.flatMap((n, k) => labels.map(() => ctx.dts[k]));
  let wide = makeTable(allNames, [...rowDts, ...cellDts], [...rowCols, ...cells], index.length);
  wide = sorted(wide, t, rowsIdx, ctx);
  if (!s.totals) return wide;
  const totalName = (n) => (names.length === 1 ? TOTAL : `${n}${SEP}${TOTAL}`);
  const taken = names.map(totalName).filter((n) => wide.names.includes(n));
  if (taken.length) {
    throw new ColumnError(`There's already a column called ${q(taken)}, so the Grand Total column can't use `
      + 'that name. Rename it first, or turn off Grand Total.');
  }
  // A Grand Total column (per row) …
  const byRow = new Map(groupRows(t, s.rows, rowsIdx).map((g) => [g.key, aggRow(t, g.rows, ctx)]));
  const wkeys = range(rowsOf(wide)).map((r) => rk(wide, r));
  const rowTotals = names.map((_, k) => wkeys.map((wk) => (byRow.has(wk) ? byRow.get(wk)[k] : null)));
  wide = makeTable([...wide.names, ...names.map(totalName)], [...dtypesOf(wide), ...ctx.dts], [...wide.columns, ...rowTotals], rowsOf(wide));
  // … and a Grand Total row (per column).
  const byLabel = new Map(groupRows(t, [s.columns], rowsIdx).map((g) => [labelCol[g.rows[0]], aggRow(t, g.rows, ctx)]));
  const bottom = names.flatMap((n, k) => labels.map((l) => byLabel.get(l)[k]));
  return withTotal(wide, [...bottom, ...aggRow(t, rowsIdx, ctx)], [...wideNames, ...names.map(totalName)], ctx);
}

/** Pivot._sorted: rows ordered before the Grand Total is added. */
function sorted(out, t, rowsIdx, ctx) {
  const { s, names } = ctx;
  if (!s.sort_by) return out;
  if (s.sort_by === 'rows') return reorder(out, sortedIndex(out, s.rows, s.descending));
  if (out.names.includes(s.sort_by)) return reorder(out, sortedIndex(out, [s.sort_by], s.descending));
  // With a Columns field the value is spread out: sort by its total for each row.
  const k = names.indexOf(s.sort_by);
  const a = ctx.aggs[k];
  const totals = new Map(groupRows(t, s.rows, rowsIdx).map((g) => [g.key,
    a.func === 'count_rows' ? g.rows.length : aggregate(a, col(t, a.column), g.rows, dtypeOfCol(t, a.column))]));
  const wk = range(rowsOf(out)).map((r) => s.rows.map((n) => key(col(out, n)[r])).join('\u0001'));
  const tmp = '\u0000sort';
  const withKey = makeTable([...out.names, tmp], [...dtypesOf(out), ctx.dts[k]], [...out.columns, wk.map((x) => totals.get(x) ?? null)], rowsOf(out));
  const idx = sortedIndex(withKey, [tmp], s.descending);
  return reorder(out, idx);
}

/** Pivot._with_total: a Grand Total row; the first Rows column holds the label, so it becomes text. */
function withTotal(out, values, valueNames, ctx) {
  const first = ctx.s.rows[0];
  const i = out.names.indexOf(first);
  const d = [...dtypesOf(out)];
  const columns = out.columns.map((c, k) => {
    if (k === i) return [...castLoose(c, d[k], 'str'), TOTAL];
    const vi = valueNames.indexOf(out.names[k]);
    return [...c, vi === -1 ? null : values[vi]];
  });
  d[i] = 'str';
  return makeTable(out.names, d, columns, rowsOf(out) + 1);
}

/** Pivot._pages: one pivot per value of `pages`, stacked, with that value in the first column. */
function pages(t, rowsIdx, ctx) {
  const { s } = ctx;
  const i = t.names.indexOf(s.pages);
  const pv = t.columns[i];
  const type = t.types[i];
  const groups = groupRows(t, [s.pages], rowsIdx);
  if (groups.length > MAX_PAGES) {
    throw new ColumnError(`'${s.pages}' has ${fmt(groups.length)} different values — too many pages (limit ${MAX_PAGES}). `
      + 'Pick a column with fewer values, or filter first.');
  }
  if (type === 'decimal' && groups.some((g) => Number.isNaN(pv[g.rows[0]]))) no('NaN');
  groups.sort((a, b) => {
    const x = pv[a.rows[0]]; const y = pv[b.rows[0]];
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return compare(x, y, type);
  });
  const pageLabel = (v) => { if (v === null) return BLANK; const c = asText(v, type); return strip(c) === '' ? BLANK : c; };
  const sub = { ...ctx, s: { ...s, pages: null } };
  const prefix = (part, labelOf) => {
    noDupes([s.pages, ...part.names]);
    return makeTable([s.pages, ...part.names], ['str', ...dtypesOf(part)], [new Array(rowsOf(part)).fill(labelOf), ...part.columns], rowsOf(part));
  };
  const view = (g) => pivotView(t, g.rows, sub);
  if (!groups.length) return prefix(view({ rows: [] }), null);
  const out = concatDiagonal(groups.map((g) => prefix(view(g), pageLabel(pv[g.rows[0]]))));
  const totals = out.names.filter((c) => c === TOTAL || c.endsWith(`${SEP}${TOTAL}`));
  const order = [...out.names.filter((c) => !totals.includes(c)), ...totals].map((c) => out.names.indexOf(c));
  return makeTable(order.map((k) => out.names[k]), order.map((k) => out.dtypes[k]), order.map((k) => out.columns[k]), rowsOf(out));
}

/** _one for a page: the Columns labels are made the same way as for a whole pivot. */
function pivotView(t, rows, ctx) {
  const { s } = ctx;
  if (!s.columns) return one(t, rows, ctx);
  const i = t.names.indexOf(s.columns);
  const labels = t.columns[i].map((v) => {
    const c = asText(v, t.types[i]);
    return c === null || strip(c) === '' ? BLANK : s.rows.includes(c) ? `${c} (2)` : c;
  });
  const columns = [...t.columns]; columns[i] = labels;
  const d = [...dtypesOf(t)]; d[i] = 'str';
  return one(makeTable(t.names, d, columns, rowsOf(t)), rows, ctx);
}
