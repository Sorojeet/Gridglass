// The tools that run on the phone, each a copy of its server step (gridglass/engine/steps.py).
// A step the phone isn't sure about (another tool, odd options) throws Unsupported and the file moves to
// the server, so people always get the server's exact result or message.
import { RUST_WS_CLASS, Unsupported, pyRepr, strip } from './text.js';
import { asText, compare, key } from './table.js';
import { DAY_US, daysFromCivil } from './types.js';

export const LOCAL_OPS = new Set(['remove_duplicates', 'trim', 'change_case', 'remove_blank_rows', 'remove_columns',
  'keep_columns', 'rename_columns', 'filter_rows', 'sort_rows', 'select_rows', 'keep_rows']);

/** A step that couldn't run on this data: the server's StepError (code step_failed). */
export class StepError extends Error {
  constructor(message, stepIndex, op) {
    super(message);
    this.code = 'step_failed';
    this.details = { step_index: stepIndex, op };
  }
}
class ColumnError extends Error {}

const LABELS = {
  remove_duplicates: 'Remove duplicates', trim: 'Trim spaces', change_case: 'Change case', remove_blank_rows: 'Remove blank rows',
  remove_columns: 'Remove columns', keep_columns: 'Choose columns', rename_columns: 'Rename columns', filter_rows: 'Filter rows',
  sort_rows: 'Sort rows', select_rows: 'View data', keep_rows: 'Keep top or bottom rows',
};

// ------------------------------------------------------------------------------------------ validation
// Each step comes back in the server's model_dump(mode="json") shape: every field, defaults filled in.

const no = (why) => { throw new Unsupported(why); };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const col = (v) => (typeof v === 'string' && [...v].length >= 1 && [...v].length <= 255 ? v : no('column name'));
function cols(v, { min = 1, max = 2000, nullable = false } = {}) {
  if (v === undefined || v === null) return nullable ? null : no('columns');
  if (!Array.isArray(v) || v.length < min || v.length > max) no('columns');
  return v.map(col);
}
const bool = (v, d) => (v === undefined ? d : typeof v === 'boolean' ? v : no('flag'));
const oneOf = (v, options, d) => (v === undefined ? d : options.includes(v) ? v : no('option'));
const count = (v, d) => {
  if (v === undefined && d !== undefined) return d;
  return Number.isInteger(v) && v >= 1 && v <= 10_000_000 ? v : no('count');
};
function fields(obj, allowed) {
  if (!isObj(obj)) no('step shape');
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) no(`unknown option ${k}`);
}
const OPERATORS = ['equals', 'not_equals', 'greater_than', 'greater_or_equal', 'less_than', 'less_or_equal',
  'contains', 'not_contains', 'starts_with', 'ends_with', 'is_blank', 'not_blank', 'in_list'];
const scalar = (v) => (v === null || ['string', 'number', 'boolean'].includes(typeof v) ? v : no('value'));

function condition(c) {
  fields(c, ['column', 'operator', 'value', 'case_sensitive']);
  const operator = oneOf(c.operator, OPERATORS);
  if (operator === undefined) no('operator');
  let value = c.value === undefined ? null : c.value;
  if (Array.isArray(value)) value = value.map(scalar);
  else value = scalar(value);
  if (operator === 'in_list') {
    if (!Array.isArray(value) || !value.length) no('in_list needs values');
  } else if (operator !== 'is_blank' && operator !== 'not_blank' && (value === null || Array.isArray(value))) no('needs a value');
  return { column: col(c.column), operator, value, case_sensitive: bool(c.case_sensitive, false) };
}

/** Validate one step and fill in defaults, or throw Unsupported. */
export function normalize(step) {
  if (!isObj(step) || !LOCAL_OPS.has(step.op)) no(`tool ${step && step.op}`);
  const s = step;
  switch (s.op) {
    case 'remove_duplicates':
      fields(s, ['op', 'columns', 'keep', 'action', 'mark_column']);
      return { op: s.op, columns: cols(s.columns, { nullable: true }), keep: oneOf(s.keep, ['first', 'last'], 'first'),
        action: oneOf(s.action, ['remove', 'show', 'mark'], 'remove'), mark_column: s.mark_column === undefined ? 'Duplicate' : col(s.mark_column) };
    case 'trim':
      fields(s, ['op', 'columns', 'collapse_spaces']);
      return { op: s.op, columns: cols(s.columns, { nullable: true }), collapse_spaces: bool(s.collapse_spaces, false) };
    case 'change_case':
      fields(s, ['op', 'columns', 'case']);
      if (s.case === undefined) no('case');
      return { op: s.op, columns: cols(s.columns), case: oneOf(s.case, ['upper', 'lower', 'title']) };
    case 'remove_blank_rows':
      fields(s, ['op', 'columns', 'when']);
      return { op: s.op, columns: cols(s.columns, { nullable: true }), when: oneOf(s.when, ['all_blank', 'any_blank'], 'all_blank') };
    case 'remove_columns': case 'keep_columns':
      fields(s, ['op', 'columns']);
      return { op: s.op, columns: cols(s.columns) };
    case 'rename_columns': {
      fields(s, ['op', 'mapping']);
      if (!isObj(s.mapping) || !Object.keys(s.mapping).length) no('mapping');
      const mapping = {};
      for (const [k, v] of Object.entries(s.mapping)) mapping[col(k)] = col(v);
      return { op: s.op, mapping };
    }
    case 'filter_rows':
      fields(s, ['op', 'conditions', 'match']);
      if (!Array.isArray(s.conditions) || s.conditions.length < 1 || s.conditions.length > 20) no('conditions');
      return { op: s.op, conditions: s.conditions.map(condition), match: oneOf(s.match, ['all', 'any'], 'all') };
    case 'sort_rows':
      fields(s, ['op', 'by']);
      if (!Array.isArray(s.by) || s.by.length < 1 || s.by.length > 10) no('sort keys');
      return { op: s.op, by: s.by.map((k) => { fields(k, ['column', 'descending']); return { column: col(k.column), descending: bool(k.descending, false) }; }) };
    case 'select_rows': {
      fields(s, ['op', 'columns', 'conditions', 'match', 'order_by', 'descending', 'take', 'count', 'distinct']);
      const columns = s.columns === undefined ? [] : Array.isArray(s.columns) && s.columns.length <= 500 ? s.columns.map(col) : no('columns');
      const conds = s.conditions === undefined ? [] : Array.isArray(s.conditions) && s.conditions.length <= 20 ? s.conditions.map(condition) : no('conditions');
      return { op: s.op, columns, conditions: conds, match: oneOf(s.match, ['all', 'any'], 'all'),
        order_by: s.order_by === undefined || s.order_by === null ? null : col(s.order_by), descending: bool(s.descending, false),
        take: oneOf(s.take, ['all', 'top', 'bottom'], 'all'), count: count(s.count, 100), distinct: bool(s.distinct, false) };
    }
    case 'keep_rows':
      fields(s, ['op', 'position', 'count']);
      return { op: s.op, position: oneOf(s.position, ['top', 'bottom'], 'top'), count: count(s.count) };
    default: return no('tool');
  }
}

// ------------------------------------------------------------------------------------------ helpers

const q = (names) => names.map((n) => `'${n}'`).join(', ');
function need(t, names) {
  const missing = names.filter((c) => !t.names.includes(c));
  if (missing.length) throw new ColumnError(`${missing.length === 1 ? 'Column' : 'Columns'} not found: ${q(missing)}.`);
}
function needText(t, names, tool) {
  const bad = names.filter((c) => t.types[t.names.indexOf(c)] !== 'text');
  if (bad.length) throw new ColumnError(`${tool} works on text columns. Not text: ${q(bad)}.`);
}
function noClash(existing, add) {
  const dupes = [...new Set(add.filter((n, i) => add.indexOf(n) !== i))].sort();
  if (dupes.length) throw new ColumnError(`New column names repeat: ${q(dupes)}.`);
  const taken = add.filter((n) => existing.includes(n));
  if (taken.length) throw new ColumnError(`A column with this name already exists: ${q(taken)}.`);
}
const rowsOf = (t) => (t.columns[0] ? t.columns[0].length : t.height || 0);
const textCols = (t) => t.names.filter((_, i) => t.types[i] === 'text');
function take(t, idx) {
  return { names: t.names, types: t.types, columns: t.columns.map((c) => idx.map((i) => c[i])), height: idx.length };
}
function withColumn(t, i, values, type = t.types[i]) {
  const columns = [...t.columns]; columns[i] = values;
  const types = [...t.types]; types[i] = type;
  return { names: t.names, types, columns, height: rowsOf(t) };
}
const range = (n) => Array.from({ length: n }, (_, i) => i);
const blankAt = (t, c) => { const v = t.columns[c]; const text = t.types[c] === 'text'; return (r) => v[r] === null || (text && strip(v[r]) === ''); };

// Kleene logic, as Polars' all_horizontal/any_horizontal.
function allOf(vals) { let n = false; for (const v of vals) { if (v === false) return false; if (v === null) n = true; } return n ? null : true; }
function anyOf(vals) { let n = false; for (const v of vals) { if (v === true) return true; if (v === null) n = true; } return n ? null : false; }

// ------------------------------------------------------------------------------------------ values typed by people

const TRUE = ['true', 'yes', 'y', '1', 't'];
const FALSE = ['false', 'no', 'n', '0', 'f'];
const FRIENDLY = { text: 'text', integer: 'integer', decimal: 'decimal', boolean: 'boolean', date: 'date', datetime: 'datetime' };

/** dtypes.coerce: a typed value made comparable with the column, or ColumnError / Unsupported. */
function coerce(value, type, column) {
  if (value === null) return null;
  const bad = () => new ColumnError(`${pyRepr(value)} isn't a valid ${FRIENDLY[type]} for column '${column}'.`);
  if (type === 'text') return typeof value === 'string' ? value : value === true ? 'True' : value === false ? 'False' : no('number as text');
  if (type === 'integer' || type === 'decimal') {
    if (typeof value === 'boolean') throw bad();
    if (typeof value === 'number') return value;
    const s = value.replace(/[,\s₹$€£¥%]/gu, '');
    if (/^-?[0-9]+$/.test(s)) return Number(s);
    if (/^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?$/.test(s)) return Number(s);
    if (/[0-9]|inf|nan|_/i.test(s) || /\p{Nd}/u.test(s)) no('unusual number'); // Python may still read it
    throw bad();
  }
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

/** Condition.expr: one true/false/null per row. */
function conditionTest(t, c) {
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

function filterRows(t, conditions, match) {
  need(t, conditions.map((c) => c.column));
  const tests = conditions.map((c) => conditionTest(t, c));
  const join = match === 'all' ? allOf : anyOf;
  const idx = [];
  const n = rowsOf(t);
  for (let r = 0; r < n; r += 1) if (join(tests.map((f) => f(r))) === true) idx.push(r);
  return take(t, idx);
}

function sortRows(t, by) {
  const keys = by.map((k) => { const i = t.names.indexOf(k.column); return { v: t.columns[i], type: t.types[i], desc: k.descending }; });
  const idx = range(rowsOf(t));
  idx.sort((a, b) => {
    for (const k of keys) {
      const x = k.v[a]; const y = k.v[b];
      if (x === null || y === null) { if (x === y) continue; return x === null ? 1 : -1; }
      const c = compare(x, y, k.type);
      if (c) return k.desc ? -c : c;
    }
    return a - b;
  });
  return take(t, idx);
}

function rowKeys(t, names) {
  const cs = names.map((n) => t.columns[t.names.indexOf(n)]);
  return range(rowsOf(t)).map((r) => cs.map((c) => key(c[r])).join('\u0001'));
}

function titlecase(s) {
  let out = '';
  let upper = true;
  for (const ch of s) {
    out += upper ? ch.toUpperCase() : ch.toLowerCase();
    upper = !/\p{Alphabetic}/u.test(ch);
  }
  return out;
}

// ------------------------------------------------------------------------------------------ the tools

function run(t, s) {
  switch (s.op) {
    case 'remove_duplicates': {
      if (s.columns) need(t, s.columns);
      const keys = rowKeys(t, s.columns || t.names);
      if (s.action === 'show') {
        const seen = new Map(); keys.forEach((k) => seen.set(k, (seen.get(k) || 0) + 1));
        return take(t, range(keys.length).filter((r) => seen.get(keys[r]) > 1));
      }
      const original = new Array(keys.length).fill(false);
      const seen = new Set();
      const order = s.keep === 'first' ? range(keys.length) : range(keys.length).reverse();
      for (const r of order) if (!seen.has(keys[r])) { seen.add(keys[r]); original[r] = true; }
      if (s.action === 'mark') {
        noClash(t.names, [s.mark_column]);
        return { names: [...t.names, s.mark_column], types: [...t.types, 'text'],
          columns: [...t.columns, original.map((o) => (o ? 'No' : 'Yes'))], height: keys.length };
      }
      return take(t, range(keys.length).filter((r) => original[r]));
    }
    case 'trim': {
      const names = s.columns || textCols(t);
      if (!names.length) return t;
      need(t, names);
      needText(t, names, 'Trim spaces');
      const squash = new RegExp(`${RUST_WS_CLASS}+`, 'gu');
      let out = t;
      for (const n of names) {
        const i = t.names.indexOf(n);
        out = withColumn(out, i, t.columns[i].map((v) => (v === null ? null : strip(s.collapse_spaces ? v.replace(squash, ' ') : v))));
      }
      return out;
    }
    case 'change_case': {
      need(t, s.columns);
      needText(t, s.columns, 'Change case');
      const f = { upper: (v) => v.toUpperCase(), lower: (v) => v.toLowerCase(), title: titlecase }[s.case];
      let out = t;
      for (const n of s.columns) { const i = t.names.indexOf(n); out = withColumn(out, i, t.columns[i].map((v) => (v === null ? null : f(v)))); }
      return out;
    }
    case 'remove_blank_rows': {
      const names = s.columns || t.names;
      need(t, names);
      const tests = names.map((n) => blankAt(t, t.names.indexOf(n)));
      return take(t, range(rowsOf(t)).filter((r) => !(s.when === 'all_blank' ? tests.every((f) => f(r)) : tests.some((f) => f(r)))));
    }
    case 'remove_columns': {
      need(t, s.columns);
      if (t.names.every((n) => s.columns.includes(n))) throw new ColumnError("You can't remove every column — keep at least one.");
      const keep = t.names.map((n, i) => i).filter((i) => !s.columns.includes(t.names[i]));
      return { names: keep.map((i) => t.names[i]), types: keep.map((i) => t.types[i]), columns: keep.map((i) => t.columns[i]), height: rowsOf(t) };
    }
    case 'keep_columns': {
      need(t, s.columns);
      if (new Set(s.columns).size !== s.columns.length) throw new ColumnError('Each column can only be chosen once.');
      const keep = s.columns.map((n) => t.names.indexOf(n));
      return { names: [...s.columns], types: keep.map((i) => t.types[i]), columns: keep.map((i) => t.columns[i]), height: rowsOf(t) };
    }
    case 'rename_columns': {
      const from = Object.keys(s.mapping);
      need(t, from);
      noClash(t.names.filter((n) => !from.includes(n)), Object.values(s.mapping));
      return { names: t.names.map((n) => (n in s.mapping ? s.mapping[n] : n)), types: t.types, columns: t.columns, height: rowsOf(t) };
    }
    case 'filter_rows':
      return filterRows(t, s.conditions, s.match);
    case 'sort_rows':
      need(t, s.by.map((k) => k.column));
      return sortRows(t, s.by);
    case 'select_rows': {
      need(t, [...s.columns, ...s.conditions.map((c) => c.column), ...(s.order_by ? [s.order_by] : [])]);
      let out = t;
      if (s.conditions.length) out = filterRows(out, s.conditions, s.match);
      if (s.order_by) out = sortRows(out, [{ column: s.order_by, descending: s.descending }]);
      if (s.columns.length) {
        const names = [...new Set(s.columns)];
        const idx = names.map((n) => out.names.indexOf(n));
        out = { names, types: idx.map((i) => out.types[i]), columns: idx.map((i) => out.columns[i]), height: rowsOf(out) };
      }
      if (s.distinct) {
        const keys = rowKeys(out, out.names);
        const seen = new Set();
        out = take(out, range(keys.length).filter((r) => (seen.has(keys[r]) ? false : seen.add(keys[r]))));
      }
      const n = rowsOf(out);
      if (s.take === 'top') out = take(out, range(Math.min(n, s.count)));
      else if (s.take === 'bottom') out = take(out, range(Math.min(n, s.count)).map((i) => n - Math.min(n, s.count) + i));
      return out;
    }
    case 'keep_rows': {
      const n = rowsOf(t);
      const k = Math.min(n, s.count);
      return take(t, s.position === 'top' ? range(k) : range(k).map((i) => n - k + i));
    }
    default: return no('tool');
  }
}

/** pipeline.build: apply every step in order; a ColumnError becomes the server's StepError. */
export function build(table, steps) {
  let t = { ...table, height: rowsOf(table) };
  steps.forEach((s, i) => {
    try {
      t = run(t, s);
    } catch (err) {
      if (err instanceof ColumnError) throw new StepError(err.message, i, s.op);
      throw err;
    }
  });
  return t;
}

export function label(op) { return LABELS[op] || 'Step'; }
export { rowsOf };
