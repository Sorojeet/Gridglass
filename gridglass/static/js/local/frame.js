// What every phone tool shares: tables, column checks, values people type, conditions, groups and careful
// rounding. Each piece copies a piece of gridglass/engine/steps.py (or the Polars behaviour behind it).
import { Unsupported, pyRepr, strip } from './text.js';
import { asText, compare, key } from './table.js';
import { DAY_US, daysFromCivil } from './types.js';

export const no = (why) => { throw new Unsupported(why); };

/** A step can't run on this data: the server's ColumnError (shown on the step). */
export class ColumnError extends Error {}

// ------------------------------------------------------------------------------------------ tables
// A table is { names, types, dtypes, columns, height }. `types` are the app's names (text, integer…);
// `dtypes` the Polars types behind them, which some tools treat differently (a pivot's counts are UInt32).

export const FRIENDLY = { str: 'text', i64: 'integer', u32: 'integer', f64: 'decimal', bool: 'boolean', date: 'date', dt: 'datetime' };
const DEFAULT_DT = { text: 'str', integer: 'i64', decimal: 'f64', boolean: 'bool', date: 'date', datetime: 'dt' };

export const dtypesOf = (t) => t.dtypes || t.types.map((x) => DEFAULT_DT[x] || no(`type ${x}`));
export const rowsOf = (t) => (t.columns[0] ? t.columns[0].length : t.height || 0);
export const range = (n) => Array.from({ length: n }, (_, i) => i);
export const isNumeric = (d) => d === 'i64' || d === 'u32' || d === 'f64';

export function makeTable(names, dtypes, columns, height = columns[0] ? columns[0].length : 0) {
  return { names, types: dtypes.map((d) => FRIENDLY[d]), dtypes, columns, height };
}

/** These rows, in this order. */
export function take(t, idx) {
  return makeTable(t.names, dtypesOf(t), t.columns.map((c) => idx.map((i) => c[i])), idx.length);
}

/** These columns (by position), in this order. */
export function pick(t, idx, names = idx.map((i) => t.names[i])) {
  const d = dtypesOf(t);
  return makeTable(names, idx.map((i) => d[i]), idx.map((i) => t.columns[i]), rowsOf(t));
}

/** Column i replaced. */
export function withColumn(t, i, values, dtype = dtypesOf(t)[i]) {
  const columns = [...t.columns]; columns[i] = values;
  const d = [...dtypesOf(t)]; d[i] = dtype;
  return makeTable(t.names, d, columns, rowsOf(t));
}

/** A new last column. */
export function append(t, name, values, dtype) {
  return makeTable([...t.names, name], [...dtypesOf(t), dtype], [...t.columns, values], rowsOf(t));
}

export const col = (t, name) => t.columns[t.names.indexOf(name)];
export const dtypeOfCol = (t, name) => dtypesOf(t)[t.names.indexOf(name)];
export const textCols = (t) => t.names.filter((_, i) => t.types[i] === 'text');

// ------------------------------------------------------------------------------------------ checks (steps.py helpers)

export const q = (names) => names.map((n) => `'${n}'`).join(', ');

export function need(t, names) {
  const missing = names.filter((c) => !t.names.includes(c));
  if (missing.length) throw new ColumnError(`${missing.length === 1 ? 'Column' : 'Columns'} not found: ${q(missing)}.`);
}
export function needText(t, names, tool) {
  const bad = names.filter((c) => t.types[t.names.indexOf(c)] !== 'text');
  if (bad.length) throw new ColumnError(`${tool} works on text columns. Not text: ${q(bad)}.`);
}
export function needNumeric(t, names, tool) {
  const bad = [...new Set(names.filter((c) => !isNumeric(dtypeOfCol(t, c))))];
  if (bad.length) throw new ColumnError(`${tool} needs number columns. Not numbers: ${q(bad)}.`);
}
export function noClash(existing, add) {
  const dupes = [...new Set(add.filter((n, i) => add.indexOf(n) !== i))].sort(byCodePoint);
  if (dupes.length) throw new ColumnError(`New column names repeat: ${q(dupes)}.`);
  const taken = add.filter((n) => existing.includes(n));
  if (taken.length) throw new ColumnError(`A column with this name already exists: ${q(taken)}.`);
}
function byCodePoint(a, b) { return compare(a, b, 'text'); }

/** steps.blank: true where a cell is empty (null, or only spaces for text). */
export const blankAt = (t, c) => {
  const v = t.columns[c];
  const text = t.types[c] === 'text';
  return (r) => v[r] === null || (text && strip(v[r]) === '');
};

// Kleene logic, as Polars' all_horizontal / any_horizontal.
export function allOf(vals) { let n = false; for (const v of vals) { if (v === false) return false; if (v === null) n = true; } return n ? null : true; }
export function anyOf(vals) { let n = false; for (const v of vals) { if (v === true) return true; if (v === null) n = true; } return n ? null : false; }

// ------------------------------------------------------------------------------------------ values typed by people

const TRUE = ['true', 'yes', 'y', '1', 't'];
const FALSE = ['false', 'no', 'n', '0', 'f'];
const NUMBER_JUNK = /[,\s₹$€£¥%]/gu;

/** dtypes.coerce for a number column: { v, int } where int says Python made an int (null: can't tell 5 from 5.0). */
export function pyNumber(value, bad) {
  if (typeof value === 'boolean') throw bad();
  if (typeof value === 'number') return { v: value, int: Number.isInteger(value) ? null : false };
  const s = String(value).replace(NUMBER_JUNK, '');
  if (/^-?[0-9]+$/.test(s)) {
    const v = Number(s);
    if (!Number.isSafeInteger(v)) no('very large whole number');
    return { v, int: true };
  }
  if (/^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?$/.test(s)) return { v: Number(s), int: false };
  if (/[0-9]|inf|nan|_/i.test(s) || /\p{Nd}/u.test(s)) no('unusual number'); // Python may still read it
  throw bad();
}

/** dtypes.coerce: a typed value made comparable with a column of this type, or ColumnError / Unsupported. */
export function coerce(value, type, column) {
  if (value === null) return null;
  const bad = () => new ColumnError(`${pyRepr(value)} isn't a valid ${type} for column '${column}'.`);
  if (type === 'text') return typeof value === 'string' ? value : value === true ? 'True' : value === false ? 'False' : no('number as text');
  if (type === 'integer' || type === 'decimal') return pyNumber(value, bad).v;
  if (type === 'boolean') {
    if (typeof value === 'boolean') return value;
    const t = String(value).replace(/^[\s]+|[\s]+$/gu, '').toLowerCase();
    if (TRUE.includes(t)) return true;
    if (FALSE.includes(t)) return false;
    throw bad();
  }
  if (type === 'date') {
    if (typeof value !== 'string') throw bad();
    const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(value.replace(/^[\s]+|[\s]+$/gu, '').slice(0, 10));
    if (!m) no('unusual date');
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate() || y < 1) throw bad();
    return daysFromCivil(y, mo, d);
  }
  if (type === 'datetime') {
    if (typeof value !== 'string') throw bad();
    const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})(?:[T ]([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\.([0-9]{1,6}))?)?)?$/.exec(value.replace(/^[\s]+|[\s]+$/gu, ''));
    if (!m) no('unusual date and time');
    const [y, mo, d, h = 0, mi = 0, s = 0] = m.slice(1, 7).map((x) => (x === undefined ? 0 : Number(x)));
    if (mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate() || h > 23 || mi > 59 || s > 59 || y < 1) throw bad();
    const micro = m[7] ? Number(m[7].padEnd(6, '0')) : 0;
    return BigInt(daysFromCivil(y, mo, d)) * DAY_US + BigInt(h * 3600 + mi * 60 + s) * 1000000n + BigInt(micro);
  }
  return no('type');
}

// ------------------------------------------------------------------------------------------ conditions

/** Condition.expr: one true/false/null per row. */
export function conditionTest(t, c) {
  const i = t.names.indexOf(c.column);
  const type = t.types[i];
  const vals = t.columns[i];
  const { operator: op } = c;
  if (op === 'is_blank') { const b = blankAt(t, i); return (r) => b(r); }
  if (op === 'not_blank') { const b = blankAt(t, i); return (r) => !b(r); }
  if (['contains', 'not_contains', 'starts_with', 'ends_with'].includes(op)) {
    let v = typeof c.value === 'string' ? c.value : c.value === true ? 'True' : c.value === false ? 'False' : no('number to compare as text');
    if (!c.case_sensitive) v = v.toLowerCase();
    const textOf = (r) => { const s = asText(vals[r], type); return s === null ? null : c.case_sensitive ? s : s.toLowerCase(); };
    if (op === 'starts_with') return (r) => { const s = textOf(r); return s === null ? null : s.startsWith(v); };
    if (op === 'ends_with') return (r) => { const s = textOf(r); return s === null ? null : s.endsWith(v); };
    if (op === 'contains') return (r) => { const s = textOf(r); return s === null ? null : s.includes(v); };
    return (r) => { const s = textOf(r); return s === null ? true : !s.includes(v); };
  }
  if (op === 'in_list') {
    // Polars refuses some int/float mixes here; JavaScript can't tell 1 from 1.0, so numbers go to the server.
    if (type === 'integer' || type === 'decimal') no('number list');
    const wanted = c.value.map((v) => coerce(v, type, c.column));
    if (type === 'text' && !c.case_sensitive) {
      const set = new Set(wanted.map((v) => (v === null ? 'none' : String(v).toLowerCase())));
      return (r) => (vals[r] === null ? null : set.has(vals[r].toLowerCase()));
    }
    const set = new Set(wanted.map(key));
    return (r) => (vals[r] === null ? null : set.has(key(vals[r])));
  }
  let v = coerce(c.value, type, c.column);
  const lower = type === 'text' && !c.case_sensitive && (op === 'equals' || op === 'not_equals');
  if (lower) v = v.toLowerCase();
  const at = (r) => (lower && vals[r] !== null ? vals[r].toLowerCase() : vals[r]);
  const cmp = (r) => compare(at(r), v, type);
  switch (op) {
    case 'equals': return (r) => (vals[r] === null ? null : cmp(r) === 0);
    case 'not_equals': return (r) => (vals[r] === null ? true : cmp(r) !== 0);
    case 'greater_than': return (r) => (vals[r] === null ? null : cmp(r) > 0);
    case 'greater_or_equal': return (r) => (vals[r] === null ? null : cmp(r) >= 0);
    case 'less_than': return (r) => (vals[r] === null ? null : cmp(r) < 0);
    default: return (r) => (vals[r] === null ? null : cmp(r) <= 0);
  }
}

/** The conditions joined with all/any, per row (true/false/null). */
export function matcher(t, conditions, match) {
  const tests = conditions.map((c) => conditionTest(t, c));
  const join = match === 'all' ? allOf : anyOf;
  return (r) => join(tests.map((f) => f(r)));
}

// ------------------------------------------------------------------------------------------ groups

/** A key per row for these columns (null is a value of its own). */
export function rowKeys(t, names) {
  const cs = names.map((n) => col(t, n));
  if (cs.length === 1) return cs[0].map(key);
  return range(rowsOf(t)).map((r) => cs.map((c) => key(c[r])).join('\u0001'));
}

/** Rows grouped by these columns, groups in order of first appearance: [{ key, rows }]. */
export function groupRows(t, names, idx = range(rowsOf(t))) {
  const keys = rowKeys(t, names);
  const at = new Map();
  const groups = [];
  for (const r of idx) {
    const k = keys[r];
    let g = at.get(k);
    if (!g) { g = { key: k, rows: [] }; at.set(k, g); groups.push(g); }
    g.rows.push(r);
  }
  return groups;
}

// ------------------------------------------------------------------------------------------ numbers

const U = 2 ** -53;

/** f64::round_ties_even */
export function rte(x) {
  const r = Math.round(x); // .5 goes up here
  return r - x === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

/** Expr.round(2) on one float. */
export function round2(x) {
  const y = rte(x * 100) / 100;
  return Number.isFinite(y) ? y : x;
}

/**
 * Expr.round(2) of a float Polars works out with some rounding error of its own (a sum, an average):
 * the true value is in [lo, hi]. If every value there rounds the same, that's the answer; if not, only
 * the server can say which way it goes.
 */
export function round2Between(lo, hi) {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) no('huge total');
  const a = rte(lo * 100);
  if (a !== rte(hi * 100)) no('a total too close to a rounding edge');
  const y = a / 100;
  return y === 0 && (lo < 0 || Object.is(lo, -0)) && (hi < 0 || Object.is(hi, -0)) ? -0 : y;
}

/** The sum of finite floats, nearly exactly, with how far Polars' own sum can be from it: { s, err }. */
export function floatSum(xs) {
  let s = 0; let c = 0; let abs = 0;
  for (const x of xs) {
    if (!Number.isFinite(x)) no('infinite or NaN numbers');
    const t = s + x;
    c += Math.abs(s) >= Math.abs(x) ? (s - t) + x : (x - t) + s;
    s = t;
    abs += Math.abs(x);
  }
  const n = xs.length;
  const total = s + c;
  // Polars adds a column in slices: up to 127 values one after another, blocks of 128 in a tree, and the
  // slices' totals together. Its result is within this of the true sum, however the file was split up.
  const err = n <= 1 ? 0 : (Math.min(n, 160) + 2 * Math.log2(n) + 8) * U * abs + 4 * U * Math.abs(total);
  return { s: total, err, abs, n }; // Polars adds from +0, so a lone -0.0 sums to 0.0 too
}

/** A sum of whole numbers (Int64), exact; too big for the phone: Unsupported. */
export function intSum(xs) {
  let s = 0;
  for (const x of xs) s += x;
  if (!Number.isSafeInteger(s)) no('very large total');
  return s;
}

/** Polars' cast of a whole number to Int64 / UInt32 when it may not fit (strict=False): null. */
export function fits(dtype, v) {
  if (dtype === 'u32') return Number.isInteger(v) && v >= 0 && v <= 4294967295;
  return Number.isSafeInteger(v);
}

/** Rust's f64 -> i64 `as`-like cast Polars uses with strict=False: toward zero; out of range or NaN -> null. */
export function floatToInt(x) {
  if (!Number.isFinite(x)) return null;
  const v = Math.trunc(x);
  if (Math.abs(v) >= 2 ** 63) return null;
  if (!Number.isSafeInteger(v)) no('very large whole number');
  return v === 0 ? 0 : v;
}

/** Python str() of a value Polars hands back (for headers made from values). */
export function pyStr(v, type) {
  if (v === null || v === undefined) return 'None';
  if (type === 'boolean') return v ? 'True' : 'False';
  if (type === 'decimal') return pyFloat(v);
  if (type === 'datetime') {
    const s = asText(v, 'datetime'); // "YYYY-MM-DD HH:MM:SS.ffffff"
    return s.endsWith('.000000') ? s.slice(0, -7) : s;
  }
  return asText(v, type);
}

/** Python repr() of a float. */
export function pyFloat(x) {
  if (Number.isNaN(x)) return 'nan';
  if (!Number.isFinite(x)) return x > 0 ? 'inf' : '-inf';
  if (x === 0) return Object.is(x, -0) ? '-0.0' : '0.0';
  const [mant, e] = x.toExponential().split('e');
  const exp = Number(e);
  if (exp < -4 || exp >= 16) return `${mant}e${exp < 0 ? '-' : '+'}${String(Math.abs(exp)).padStart(2, '0')}`;
  const s = String(x);
  return /[.e]/.test(s) ? s : `${s}.0`;
}
