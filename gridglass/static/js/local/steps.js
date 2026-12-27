// The tools that run on the phone, each a copy of its server step (gridglass/engine/steps.py). A step the
// phone isn't sure about (odd options, data it can't match the server on) throws Unsupported and the file
// moves to the server, so people always get the server's exact result or message.
import { RUST_WS_CLASS, Unsupported, strip } from './text.js';
import { compare, key } from './table.js';
import {
  ColumnError, append, blankAt, dtypesOf, matcher, need, needText, no, noClash, pick, range, rowKeys, rowsOf, take,
  textCols, withColumn,
} from './frame.js';
import { addColumn, changeType, fillBlanks, replaceValues, splitColumn, updateMatched, updateRows } from './edit.js';
import { merge, pivot, stack, unpivot } from './reshape.js';

export const LOCAL_OPS = new Set(['remove_duplicates', 'trim', 'change_case', 'remove_blank_rows', 'remove_columns',
  'keep_columns', 'rename_columns', 'filter_rows', 'sort_rows', 'select_rows', 'keep_rows', 'replace_values',
  'fill_blanks', 'update_rows', 'change_type', 'split_column', 'add_column', 'merge', 'stack', 'pivot', 'unpivot']);

/** A step that couldn't run on this data: the server's StepError (code step_failed). */
export class StepError extends Error {
  constructor(message, stepIndex, op) {
    super(message);
    this.code = 'step_failed';
    this.details = { step_index: stepIndex, op };
  }
}

const LABELS = {
  remove_duplicates: 'Remove duplicates', trim: 'Trim spaces', change_case: 'Change case', remove_blank_rows: 'Remove blank rows',
  remove_columns: 'Remove columns', keep_columns: 'Choose columns', rename_columns: 'Rename columns', filter_rows: 'Filter rows',
  sort_rows: 'Sort rows', select_rows: 'View data', keep_rows: 'Keep top or bottom rows', replace_values: 'Replace values',
  fill_blanks: 'Fill blanks', update_rows: 'Update rows', change_type: 'Change type', split_column: 'Split column',
  add_column: 'Add column', merge: 'Merge files', stack: 'Stack files', pivot: 'Pivot table', unpivot: 'Transpose or unpivot',
};

// ------------------------------------------------------------------------------------------ validation
// Each step comes back in the server's model_dump(mode="json") shape: every field, defaults filled in.
// Anything pydantic would complain about (or quietly convert) goes to the server, which has the exact message.

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const len = (s) => [...s].length;
const text = (v, { min = 0, max = Infinity } = {}) => (typeof v === 'string' && len(v) >= min && len(v) <= max ? v : no('text option'));
const col = (v) => text(v, { min: 1, max: 255 });
const opt = (v, f) => (v === undefined || v === null ? null : f(v));
function cols(v, { min = 1, max = 2000, nullable = false } = {}) {
  if (v === undefined || v === null) return nullable ? null : no('columns');
  if (!Array.isArray(v) || v.length < min || v.length > max) no('columns');
  return v.map(col);
}
const list = (v, f, { min = 0, max = Infinity, d = [] } = {}) => {
  if (v === undefined) return min ? no('list') : d;
  if (!Array.isArray(v) || v.length < min || v.length > max) no('list');
  return v.map(f);
};
const bool = (v, d) => (v === undefined ? d : typeof v === 'boolean' ? v : no('flag'));
const oneOf = (v, options, d) => (v === undefined && d !== undefined ? d : options.includes(v) ? v : no('option'));
const int = (v, lo, hi, d) => {
  if (v === undefined && d !== undefined) return d;
  return Number.isInteger(v) && v >= lo && v <= hi ? v : no('whole number option');
};
const float = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : no('number option'));
const scalar = (v) => (v === null || ['string', 'number', 'boolean'].includes(typeof v) ? v : no('value'));
function fields(obj, allowed) {
  if (!isObj(obj)) no('step shape');
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) no(`unknown option ${k}`);
}
/**
 * A JSON object of column names. JavaScript lists keys that look like numbers ("2024") first; the app builds
 * steps in JavaScript too, so the server gets them in this same order.
 */
function dict(v) {
  if (!isObj(v) || !Object.keys(v).length) no('mapping');
  return v;
}
const FILE_ID = /^[A-Za-z0-9_-]{22}$/;

const OPERATORS = ['equals', 'not_equals', 'greater_than', 'greater_or_equal', 'less_than', 'less_or_equal',
  'contains', 'not_contains', 'starts_with', 'ends_with', 'is_blank', 'not_blank', 'in_list'];

function condition(c, extra = []) {
  fields(c, ['column', 'operator', 'value', 'case_sensitive', ...extra]);
  const operator = oneOf(c.operator, OPERATORS);
  let value = c.value === undefined ? null : c.value;
  if (Array.isArray(value)) value = value.map(scalar);
  else value = scalar(value);
  if (operator === 'in_list') {
    if (!Array.isArray(value) || !value.length) no('in_list needs values');
  } else if (operator !== 'is_blank' && operator !== 'not_blank' && (value === null || Array.isArray(value))) no('needs a value');
  return { column: col(c.column), operator, value, case_sensitive: bool(c.case_sensitive, false) };
}
const conditions = (v, min = 0) => list(v, (c) => condition(c), { min, max: 20 });

const DATE_PARTS = ['year', 'month', 'month_name', 'quarter', 'weekday', 'day', 'week', 'year_month', 'fy'];
const TEXT_FUNCS = ['first', 'last', 'middle', 'before', 'after', 'between', 'word', 'length', 'find', 'pad'];
const AGG_FUNCS = ['sum', 'average', 'min', 'max', 'median', 'count', 'count_distinct', 'first', 'last', 'count_rows'];

function addColumnStep(s) {
  fields(s, ['op', 'name', 'mode', 'value', 'columns', 'separator', 'left', 'operator', 'right_column', 'right_value', 'within',
    'descending', 'rules', 'otherwise', 'part', 'breaks', 'labels', 'func', 'count', 'start', 'find_text', 'end_text', 'from_end',
    'if_missing', 'ignore_case', 'pad_with']);
  const d = {
    op: s.op, name: col(s.name),
    mode: oneOf(s.mode, ['constant', 'combine', 'math', 'running_total', 'rank', 'percent', 'if_then', 'date_part', 'ranges', 'text']),
    value: scalar(s.value === undefined ? null : s.value),
    columns: s.columns === undefined || s.columns === null ? null : list(s.columns, col),
    separator: s.separator === undefined ? ' ' : text(s.separator, { max: 20 }),
    left: opt(s.left, col),
    operator: s.operator === undefined || s.operator === null ? null : oneOf(s.operator, ['+', '-', '*', '/']),
    right_column: opt(s.right_column, col),
    right_value: opt(s.right_value, float),
    within: s.within === undefined || s.within === null ? null : list(s.within, col),
    descending: bool(s.descending, true),
    rules: s.rules === undefined || s.rules === null ? null : list(s.rules, (r) => {
      const c = condition(r, ['then']);
      return { ...c, then: r.then === undefined ? '' : text(r.then, { max: 500 }) };
    }, { max: 20 }),
    otherwise: s.otherwise === undefined ? '' : text(s.otherwise, { max: 500 }),
    part: s.part === undefined || s.part === null ? null : oneOf(s.part, DATE_PARTS),
    breaks: s.breaks === undefined || s.breaks === null ? null : list(s.breaks, float, { max: 30 }),
    labels: s.labels === undefined || s.labels === null ? null : list(s.labels, (x) => text(x, { max: 100 }), { max: 31 }),
    func: s.func === undefined || s.func === null ? null : oneOf(s.func, TEXT_FUNCS),
    count: s.count === undefined || s.count === null ? null : int(s.count, 1, 10_000),
    start: s.start === undefined || s.start === null ? null : int(s.start, 1, 100_000),
    find_text: opt(s.find_text, (x) => text(x, { min: 1, max: 200 })),
    end_text: opt(s.end_text, (x) => text(x, { min: 1, max: 200 })),
    from_end: bool(s.from_end, false),
    if_missing: oneOf(s.if_missing, ['blank', 'all'], 'blank'),
    ignore_case: bool(s.ignore_case, false),
    pad_with: s.pad_with === undefined ? '0' : text(s.pad_with, { min: 1, max: 1 }),
  };
  // AddColumn._mode_fields: whatever pydantic would refuse, the server explains.
  const m = d.mode;
  if (['running_total', 'rank', 'percent', 'ranges'].includes(m) && !d.left) no('number column');
  if (m === 'date_part' && (!d.left || !d.part)) no('date part');
  if (m === 'if_then' && !(d.rules && d.rules.length)) no('rules');
  if (m === 'ranges') {
    if (!(d.breaks && d.breaks.length)) no('ranges');
    if (d.breaks.some((b, i) => i && b <= d.breaks[i - 1])) no('range order');
    if (d.labels !== null && d.labels.length !== d.breaks.length + 1) no('range names');
  }
  if (m === 'text') {
    if (!d.left || !d.func) no('text piece');
    if (['first', 'last', 'middle', 'word', 'pad'].includes(d.func) && !d.count) no('count');
    if (d.func === 'middle' && !d.start) no('start');
    if (['before', 'after', 'between', 'find'].includes(d.func) && !d.find_text) no('find text');
    if (d.func === 'between' && !d.end_text) no('end text');
  }
  if (m === 'combine' && !(d.columns && d.columns.length)) no('columns to combine');
  if (m === 'math' && (!d.left || !d.operator || (d.right_column === null) === (d.right_value === null))) no('math');
  return d;
}

function pivotStep(s) {
  fields(s, ['op', 'rows', 'columns', 'values', 'totals', 'filters', 'filter_match', 'sort_by', 'descending', 'report_filter',
    'report_values', 'pages']);
  return {
    op: s.op, rows: cols(s.rows), columns: opt(s.columns, col),
    values: list(s.values, (a) => {
      fields(a, ['func', 'column', 'name']);
      const func = oneOf(a.func, AGG_FUNCS);
      const column = opt(a.column, col);
      if (func !== 'count_rows' && !column) no('aggregation column');
      return { func, column, name: opt(a.name, col) };
    }, { max: 20 }),
    totals: bool(s.totals, false),
    filters: conditions(s.filters),
    filter_match: oneOf(s.filter_match, ['all', 'any'], 'all'),
    sort_by: opt(s.sort_by, (x) => text(x, { min: 1, max: 300 })),
    descending: bool(s.descending, false),
    report_filter: opt(s.report_filter, col),
    report_values: list(s.report_values, (v) => (['string', 'number', 'boolean'].includes(typeof v) ? v : no('report value')), { max: 500 }),
    pages: opt(s.pages, col),
  };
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
      return { op: s.op, columns: cols(s.columns), case: oneOf(s.case, ['upper', 'lower', 'title']) };
    case 'remove_blank_rows':
      fields(s, ['op', 'columns', 'when']);
      return { op: s.op, columns: cols(s.columns, { nullable: true }), when: oneOf(s.when, ['all_blank', 'any_blank'], 'all_blank') };
    case 'remove_columns': case 'keep_columns':
      fields(s, ['op', 'columns']);
      return { op: s.op, columns: cols(s.columns) };
    case 'rename_columns': {
      fields(s, ['op', 'mapping']);
      const mapping = {};
      for (const [k, v] of Object.entries(dict(s.mapping))) mapping[col(k)] = col(v);
      return { op: s.op, mapping };
    }
    case 'filter_rows':
      fields(s, ['op', 'conditions', 'match']);
      return { op: s.op, conditions: conditions(s.conditions, 1), match: oneOf(s.match, ['all', 'any'], 'all') };
    case 'sort_rows':
      fields(s, ['op', 'by']);
      return { op: s.op, by: list(s.by, (k) => { fields(k, ['column', 'descending']); return { column: col(k.column), descending: bool(k.descending, false) }; }, { min: 1, max: 10 }) };
    case 'select_rows':
      fields(s, ['op', 'columns', 'conditions', 'match', 'order_by', 'descending', 'take', 'count', 'distinct']);
      return { op: s.op, columns: list(s.columns, col, { max: 500 }), conditions: conditions(s.conditions), match: oneOf(s.match, ['all', 'any'], 'all'),
        order_by: opt(s.order_by, col), descending: bool(s.descending, false),
        take: oneOf(s.take, ['all', 'top', 'bottom'], 'all'), count: int(s.count, 1, 10_000_000, 100), distinct: bool(s.distinct, false) };
    case 'keep_rows':
      fields(s, ['op', 'position', 'count']);
      return { op: s.op, position: oneOf(s.position, ['top', 'bottom'], 'top'), count: int(s.count, 1, 10_000_000) };
    case 'replace_values': {
      fields(s, ['op', 'columns', 'action', 'find', 'replace', 'match', 'case_sensitive', 'clean']);
      const d = { op: s.op, columns: cols(s.columns), action: oneOf(s.action, ['replace', 'clean'], 'replace'),
        find: s.find === undefined ? '' : text(s.find), replace: s.replace === undefined ? '' : text(s.replace),
        match: oneOf(s.match, ['whole', 'part'], 'whole'), case_sensitive: bool(s.case_sensitive, true),
        clean: s.clean === undefined || s.clean === null ? null : oneOf(s.clean, ['special', 'digits', 'letters', 'email_domain', 'first_word', 'last_word']) };
      if (d.action === 'clean' && !d.clean) no('clean option');
      return d;
    }
    case 'fill_blanks': {
      fields(s, ['op', 'columns', 'method', 'value']);
      const d = { op: s.op, columns: cols(s.columns, { nullable: true }), method: oneOf(s.method, ['value', 'down', 'up'], 'value'),
        value: scalar(s.value === undefined ? null : s.value) };
      if (d.method === 'value' && d.value === null) no('fill value');
      return d;
    }
    case 'update_rows': {
      fields(s, ['op', 'column', 'set_to', 'value', 'from_column', 'conditions', 'match']);
      const d = { op: s.op, column: col(s.column), set_to: oneOf(s.set_to, ['value', 'column', 'blank'], 'value'),
        value: s.value === undefined ? '' : text(s.value, { max: 2000 }), from_column: opt(s.from_column, col),
        conditions: conditions(s.conditions), match: oneOf(s.match, ['all', 'any'], 'all') };
      if (d.set_to === 'column' && !d.from_column) no('source column');
      return d;
    }
    case 'change_type': {
      fields(s, ['op', 'columns', 'date_format']);
      const columns = {};
      for (const [k, v] of Object.entries(dict(s.columns))) columns[col(k)] = oneOf(v, ['text', 'integer', 'decimal', 'boolean', 'date', 'datetime']);
      return { op: s.op, columns, date_format: opt(s.date_format, (x) => text(x, { max: 40 })) };
    }
    case 'split_column': {
      fields(s, ['op', 'column', 'delimiter', 'parts', 'names', 'keep_original', 'trim_parts']);
      const d = { op: s.op, column: col(s.column), delimiter: text(s.delimiter, { min: 1, max: 10 }), parts: int(s.parts, 2, 50, 2),
        names: s.names === undefined || s.names === null ? null : list(s.names, col),
        keep_original: bool(s.keep_original, false), trim_parts: bool(s.trim_parts, true) };
      if (d.names !== null && d.names.length !== d.parts) no('part names');
      return d;
    }
    case 'add_column': return addColumnStep(s);
    case 'merge':
      fields(s, ['op', 'other', 'other_name', 'keys', 'how', 'columns', 'first_match', 'suffix']);
      return { op: s.op, other: typeof s.other === 'string' && FILE_ID.test(s.other) ? s.other : no('file id'),
        other_name: opt(s.other_name, (x) => text(x, { max: 255 })),
        keys: list(s.keys, (k) => { fields(k, ['left', 'right']); return { left: col(k.left), right: col(k.right) }; }, { min: 1, max: 5 }),
        how: oneOf(s.how, ['left', 'inner', 'right', 'full', 'anti', 'semi'], 'left'),
        columns: s.columns === undefined || s.columns === null ? null : list(s.columns, col),
        first_match: bool(s.first_match, true), suffix: s.suffix === undefined ? ' (2)' : text(s.suffix, { min: 1, max: 20 }) };
    case 'stack':
      fields(s, ['op', 'others', 'other_names', 'this_name', 'source_column']);
      return { op: s.op, others: list(s.others, (x) => (typeof x === 'string' && FILE_ID.test(x) ? x : no('file id')), { min: 1, max: 50 }),
        other_names: s.other_names === undefined || s.other_names === null ? null : list(s.other_names, (x) => text(x, { max: 255 })),
        this_name: opt(s.this_name, (x) => text(x, { max: 255 })), source_column: opt(s.source_column, col) };
    case 'pivot': return pivotStep(s);
    case 'unpivot': {
      fields(s, ['op', 'mode', 'keep', 'columns', 'attribute_name', 'value_name', 'header']);
      const d = { op: s.op, mode: oneOf(s.mode, ['unpivot', 'transpose'], 'unpivot'), keep: cols(s.keep, { nullable: true }),
        columns: cols(s.columns, { nullable: true }), attribute_name: s.attribute_name === undefined ? 'Attribute' : col(s.attribute_name),
        value_name: s.value_name === undefined ? 'Value' : col(s.value_name), header: opt(s.header, col) };
      if (d.mode === 'unpivot' && !d.keep) no('columns to keep');
      return d;
    }
    default: return no('tool');
  }
}

// ------------------------------------------------------------------------------------------ the first tools

function filterRows(t, conds, match) {
  need(t, conds.map((c) => c.column));
  const hit = matcher(t, conds, match);
  return take(t, range(rowsOf(t)).filter((r) => hit(r) === true));
}

function sortRows(t, by) {
  const keys = by.map((k) => { const i = t.names.indexOf(k.column); return { v: t.columns[i], type: t.types[i], desc: k.descending }; });
  for (const k of keys) if (k.type === 'decimal' && k.v.some((x) => x !== null && Number.isNaN(x))) no('NaN');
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

function titlecase(s) {
  let out = '';
  let upper = true;
  for (const ch of s) {
    out += upper ? ch.toUpperCase() : ch.toLowerCase();
    upper = !/\p{Alphabetic}/u.test(ch);
  }
  return out;
}

function run(t, s, resolve) {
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
        return append(t, s.mark_column, original.map((o) => (o ? 'No' : 'Yes')), 'str');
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
      return pick(t, range(t.names.length).filter((i) => !s.columns.includes(t.names[i])));
    }
    case 'keep_columns':
      need(t, s.columns);
      if (new Set(s.columns).size !== s.columns.length) throw new ColumnError('Each column can only be chosen once.');
      return pick(t, s.columns.map((n) => t.names.indexOf(n)));
    case 'rename_columns': {
      const from = Object.keys(s.mapping);
      need(t, from);
      noClash(t.names.filter((n) => !from.includes(n)), Object.values(s.mapping));
      return pick(t, range(t.names.length), t.names.map((n) => (n in s.mapping ? s.mapping[n] : n)));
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
      if (s.columns.length) out = pick(out, [...new Set(s.columns)].map((n) => out.names.indexOf(n)));
      if (s.distinct) {
        const keys = rowKeys(out, out.names);
        const seen = new Set();
        out = take(out, range(keys.length).filter((r) => (seen.has(keys[r]) ? false : seen.add(keys[r]))));
      }
      const n = rowsOf(out);
      const k = Math.min(n, s.count);
      if (s.take === 'top') out = take(out, range(k));
      else if (s.take === 'bottom') out = take(out, range(k).map((i) => n - k + i));
      return out;
    }
    case 'keep_rows': {
      const n = rowsOf(t);
      const k = Math.min(n, s.count);
      return take(t, s.position === 'top' ? range(k) : range(k).map((i) => n - k + i));
    }
    case 'replace_values': return replaceValues(t, s);
    case 'fill_blanks': return fillBlanks(t, s);
    case 'update_rows': return updateRows(t, s);
    case 'change_type': return changeType(t, s);
    case 'split_column': return splitColumn(t, s);
    case 'add_column': return addColumn(t, s);
    case 'merge': return merge(t, s, resolve);
    case 'stack': return stack(t, s, resolve);
    case 'pivot': return pivot(t, s);
    case 'unpivot': return unpivot(t, s);
    default: return no('tool');
  }
}

/**
 * pipeline.build: apply every step in order; a ColumnError becomes the server's StepError.
 * `resolve(id)` gives another phone file's table for Merge and Stack (null if it's gone; Unsupported if it's on the server).
 */
export function build(table, steps, resolve = null) {
  let t = { ...table, dtypes: dtypesOf(table), height: rowsOf(table) };
  steps.forEach((s, i) => {
    try {
      t = run(t, s, resolve);
    } catch (err) {
      if (err instanceof ColumnError) throw new StepError(err.message, i, s.op);
      throw err;
    }
  });
  return t;
}

/** The "matched" count the server adds to a draft preview whose last step is Update rows. */
export function matchedRows(table, steps, resolve = null) {
  const last = steps[steps.length - 1];
  return updateMatched(build(table, steps.slice(0, -1), resolve), last);
}

export function label(op) { return LABELS[op] || 'Step'; }
export { rowsOf, key };
