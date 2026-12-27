// Phone copies of the server's single-table tools that change values or add columns (steps.py: ReplaceValues,
// FillBlanks, UpdateRows, ChangeType, SplitColumn, AddColumn). Anything the phone can't be sure of matches the
// server on throws Unsupported, and the file moves to the server.
import { RUST_WS, pyStrip, strip } from './text.js';
import { asText, compare, fixedExact } from './table.js';
import { DAY_US, civilFromDays, floorDiv } from './types.js';
import {
  ColumnError, append, coerce, col, dtypesOf, fits, floatSum, floatToInt, groupRows, intSum, isNumeric,
  makeTable, matcher, need, needNumeric, needText, no, noClash, pyNumber, range, round2Between, rowsOf,
  withColumn,
} from './frame.js';

const WS = RUST_WS;
const KIND = { integer: 'whole number', decimal: 'number', date: 'date', datetime: 'date and time', boolean: 'yes/no value', text: 'text value' };
const chars = (s) => [...s];

/** A JavaScript regex for literal text (Python's re.escape, as Rust's regex reads it, means the text itself). */
export const literal = (s) => s.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');

// ------------------------------------------------------------------------------------------ Replace values

const RX = {
  special: new RegExp(`[^\\p{L}\\p{M}\\p{N}${WS}]`, 'gu'),
  letters: new RegExp(`[^\\p{L}\\p{M}${WS}]`, 'gu'),
  spaces: new RegExp(`[${WS}]{2,}`, 'gu'),
  email: new RegExp(`@[${WS}]*([^${WS}@>]+)`, 'u'),
  first: new RegExp(`^([^${WS}]+)`, 'u'),
  last: new RegExp(`([^${WS}]+)$`, 'u'),
};
const CLEAN = {
  special: (v) => strip(v.replace(RX.special, '').replace(RX.spaces, ' ')),
  digits: (v) => v.replace(/\P{Nd}/gu, ''),
  letters: (v) => strip(v.replace(RX.letters, '').replace(RX.spaces, ' ')),
  email_domain: (v) => { const m = RX.email.exec(v); return m ? m[1].toLowerCase() : null; },
  first_word: (v) => { const m = RX.first.exec(strip(v)); return m ? m[1] : null; },
  last_word: (v) => { const m = RX.last.exec(strip(v)); return m ? m[1] : null; },
};

/** A value typed for a number column, as Polars stores pl.lit(value, dtype=that column's type). */
function asColumnNumber(v, dtype) {
  if (dtype === 'f64') return v;
  const n = Math.trunc(v); // pl.lit(2.5, dtype=Int64) is 2
  if (!fits(dtype, n) || !Number.isFinite(v)) no('number that does not fit the column');
  return n === 0 ? 0 : n;
}

export function replaceValues(t, s) {
  need(t, s.columns);
  if (s.action === 'clean') {
    needText(t, s.columns, 'Cleaning text');
    const fix = CLEAN[s.clean];
    let out = t;
    for (const c of s.columns) {
      const i = t.names.indexOf(c);
      out = withColumn(out, i, t.columns[i].map((v) => { if (v === null) return null; const x = fix(v); return x === '' ? null : x; }));
    }
    return out;
  }
  if (s.match === 'part') needText(t, s.columns, 'Replace part of a value');
  const dts = dtypesOf(t);
  const fixes = s.columns.map((c) => {
    const i = t.names.indexOf(c);
    const type = t.types[i];
    if (s.match === 'part') {
      if (s.find === '') no('replacing empty text');
      if (s.case_sensitive) return [i, (v) => v.split(s.find).join(s.replace)];
      const re = new RegExp(literal(s.find), 'giu');
      return [i, (v) => v.replace(re, () => s.replace)];
    }
    if (type === 'text') {
      if (s.case_sensitive) return [i, (v) => (v === s.find ? s.replace : v)];
      const low = s.find.toLowerCase();
      return [i, (v) => (v.toLowerCase() === low ? s.replace : v)];
    }
    const old = coerce(s.find, type, c);
    let rep = s.replace !== '' ? coerce(s.replace, type, c) : null;
    if (rep !== null && isNumeric(dts[i])) rep = asColumnNumber(rep, dts[i]);
    if (typeof old === 'number' && Number.isNaN(old)) no('NaN');
    return [i, (v) => (compare(v, old, type) === 0 ? rep : v)];
  });
  let out = t;
  for (const [i, f] of fixes) out = withColumn(out, i, t.columns[i].map((v) => (v === null ? null : f(v))));
  return out;
}

// ------------------------------------------------------------------------------------------ Fill blanks

export function fillBlanks(t, s) {
  const names = s.columns || t.names;
  need(t, names);
  const dts = dtypesOf(t);
  const fills = names.map((c) => {
    const i = t.names.indexOf(c);
    const type = t.types[i];
    let vals = t.columns[i];
    if (type === 'text') vals = vals.map((v) => (v !== null && strip(v) === '' ? null : v));
    let dtype = dts[i];
    if (s.method === 'down') {
      let last = null;
      vals = vals.map((v) => { if (v !== null) last = v; return v === null ? last : v; });
    } else if (s.method === 'up') {
      const out = new Array(vals.length);
      let next = null;
      for (let r = vals.length - 1; r >= 0; r -= 1) { if (vals[r] !== null) next = vals[r]; out[r] = vals[r] === null ? next : vals[r]; }
      vals = out;
    } else {
      let v = coerce(s.value, type, c);
      if (isNumeric(dtype)) {
        const { int } = pyNumber(s.value, () => no('number'));
        if (dtype !== 'f64') {
          if (int === null) no('a number that could be whole or decimal');
          if (int) dtype = 'i64'; // UInt32 filled with an Int32 literal becomes Int64
          else dtype = 'f64';
        }
        if (typeof v === 'number' && Number.isNaN(v)) no('NaN');
      }
      if (dtype === 'f64') v = Number(v);
      vals = vals.map((x) => (x === null ? v : x));
    }
    return [i, vals, dtype];
  });
  let out = t;
  for (const [i, vals, dtype] of fills) out = withColumn(out, i, vals, dtype);
  return out;
}

// ------------------------------------------------------------------------------------------ Update rows

function updateWhere(t, s) {
  if (!s.conditions.length) return () => true;
  const m = matcher(t, s.conditions, s.match);
  return (r) => m(r) === true; // a blank compared with a value is 'no match'
}

/** UpdateRows.matched: how many rows the conditions pick. */
export function updateMatched(t, s) {
  need(t, s.conditions.map((c) => c.column));
  if (!s.conditions.length) return rowsOf(t);
  const hit = updateWhere(t, s);
  let n = 0;
  for (let r = 0; r < rowsOf(t); r += 1) if (hit(r)) n += 1;
  return n;
}

export function updateRows(t, s) {
  need(t, [s.column, ...s.conditions.map((c) => c.column), ...(s.set_to === 'column' ? [s.from_column] : [])]);
  const i = t.names.indexOf(s.column);
  const type = t.types[i];
  let dtype = dtypesOf(t)[i];
  let old = t.columns[i];
  let fresh;
  if (s.set_to === 'blank') fresh = () => null;
  else if (s.set_to === 'value') {
    if (type === 'text') fresh = () => s.value;
    else if (!pyStrip(s.value)) fresh = () => null; // an empty value on a number or date column means blank
    else {
      let v;
      try {
        v = coerce(s.value, type, s.column);
      } catch (err) {
        if (!(err instanceof ColumnError)) throw err;
        const kind = KIND[type] || type;
        throw new ColumnError(`'${s.value}' can't go into '${s.column}': that column holds ${kind}s. Type a ${kind}, `
          + `or use Change type to make '${s.column}' a text column first.`);
      }
      if (dtype === 'i64' || dtype === 'u32') {
        const { int } = pyNumber(s.value, () => no('number'));
        if (!int && !Number.isInteger(v)) { // 12.5 into whole numbers: keep the .5
          dtype = 'f64';
          if (!Number.isFinite(v)) no('infinite number');
        } else if (!fits(dtype, v)) no('number that does not fit the column');
      }
      fresh = () => v;
    }
  } else {
    const j = t.names.indexOf(s.from_column);
    const src = dtypesOf(t)[j];
    const from = t.columns[j];
    if (src === dtype) fresh = (r) => from[r];
    else if (type === 'text') fresh = (r) => asText(from[r], t.types[j]);
    else if (isNumeric(dtype) && isNumeric(src)) {
      if (dtype === 'u32' || src === 'u32') no('unsigned numbers');
      dtype = 'f64'; // one is decimal, so both become decimals
      fresh = (r) => from[r];
    } else {
      const k = (d) => KIND[{ str: 'text', i64: 'integer', u32: 'integer', f64: 'decimal', bool: 'boolean', date: 'date', dt: 'datetime' }[d]] || 'other value';
      throw new ColumnError(`'${s.from_column}' holds ${k(src)}s, which can't go into '${s.column}' (${k(dtype)}s). `
        + 'Use Change type on one of them first.');
    }
  }
  const hit = updateWhere(t, s);
  const vals = old.map((v, r) => (hit(r) ? fresh(r) : v));
  return withColumn(t, i, vals, dtype);
}

// ------------------------------------------------------------------------------------------ Change type

const NUMBER_JUNK = new RegExp(`[,${WS}₹$€£¥%]`, 'gu');

/** Polars' text -> Float64 cast (strict=False). */
function textToFloat(s) {
  if (/^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?$/.test(s)) return Number(s);
  if (/inf|nan/i.test(s)) no('infinity or NaN');
  return null;
}

function convert(vals, from, type, target) {
  if (target === 'text') return [vals.map((v) => asText(v, type)), 'str'];
  if (from === 'str') {
    const cleaned = (v) => strip(v);
    if (target === 'integer' || target === 'decimal') {
      const nums = vals.map((v) => (v === null ? null : textToFloat(cleaned(v).replace(NUMBER_JUNK, ''))));
      if (target === 'decimal') return [nums, 'f64'];
      return [nums.map((x) => (x === null ? null : floatToInt(x === 0 ? x : rte0(x)))), 'i64'];
    }
    if (target === 'boolean') {
      return [vals.map((v) => {
        if (v === null) return null;
        const low = cleaned(v).toLowerCase();
        return ['true', 'yes', 'y', '1', 't'].includes(low) ? true : ['false', 'no', 'n', '0', 'f'].includes(low) ? false : null;
      }), 'bool'];
    }
    return no('reading dates from text'); // Polars works out the date format; the server does that
  }
  const want = { integer: 'i64', decimal: 'f64', boolean: 'bool', date: 'date', datetime: 'dt' }[target];
  if (from === want) return [vals, want];
  const map = (f) => vals.map((v) => (v === null ? null : f(v)));
  if (want === 'i64' && from === 'u32') return [vals, 'i64'];
  if (want === 'f64' && (from === 'i64' || from === 'u32')) return [vals, 'f64'];
  if (want === 'i64' && from === 'f64') return [map(floatToInt), 'i64'];
  if (want === 'bool' && isNumeric(from)) return [map((v) => { if (Number.isNaN(v)) no('NaN'); return v !== 0; }), 'bool'];
  if (from === 'bool' && want === 'i64') return [map((v) => (v ? 1 : 0)), 'i64'];
  if (from === 'bool' && want === 'f64') return [map((v) => (v ? 1 : 0)), 'f64'];
  if (from === 'date' && want === 'dt') return [map((v) => BigInt(v) * DAY_US), 'dt'];
  if (from === 'dt' && want === 'date') return [map((v) => Number(floorDiv(v, DAY_US))), 'date'];
  if (from === 'date' && want === 'i64') return [vals, 'i64'];
  return no(`changing ${from} to ${target}`);
}
const rte0 = (x) => { const r = Math.round(x); return r - x === 0.5 && r % 2 !== 0 ? r - 1 : r; }; // round(0): half to even

export function changeType(t, s) {
  const names = Object.keys(s.columns);
  need(t, names);
  const dts = dtypesOf(t);
  const done = names.map((c) => {
    const i = t.names.indexOf(c);
    return [i, ...convert(t.columns[i], dts[i], t.types[i], s.columns[c])];
  });
  let out = t;
  for (const [i, vals, dtype] of done) out = withColumn(out, i, vals, dtype);
  return out;
}

// ------------------------------------------------------------------------------------------ Split column

/** Rust's str::splitn, padded with nulls to n parts (Polars str.splitn). */
function splitn(v, d, n) {
  const out = [];
  let rest = v;
  while (out.length < n - 1) {
    const i = rest.indexOf(d);
    if (i < 0) break;
    out.push(rest.slice(0, i));
    rest = rest.slice(i + d.length);
  }
  out.push(rest);
  while (out.length < n) out.push(null);
  return out;
}

export function splitColumn(t, s) {
  need(t, [s.column]);
  needText(t, [s.column], 'Split column');
  const names = s.names || range(s.parts).map((i) => `${s.column} ${i + 1}`);
  const others = t.names.filter((n) => n !== s.column || s.keep_original);
  noClash(others, names);
  const i = t.names.indexOf(s.column);
  const parts = names.map(() => []);
  for (const v of t.columns[i]) {
    const p = v === null ? names.map(() => null) : splitn(v, s.delimiter, s.parts);
    p.forEach((x, k) => parts[k].push(x !== null && s.trim_parts ? strip(x) : x));
  }
  const dts = dtypesOf(t);
  const outNames = []; const outDts = []; const outCols = [];
  t.names.forEach((n, k) => {
    if (k === i) {
      if (s.keep_original) { outNames.push(n); outDts.push(dts[k]); outCols.push(t.columns[k]); }
      names.forEach((m, j) => { outNames.push(m); outDts.push('str'); outCols.push(parts[j]); });
    } else { outNames.push(n); outDts.push(dts[k]); outCols.push(t.columns[k]); }
  });
  return makeTable(outNames, outDts, outCols, rowsOf(t));
}

// ------------------------------------------------------------------------------------------ Add column

const NUMBER = /^-?([0-9]+(\.[0-9]*)?|\.[0-9]+)$/;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** steps._indian_number: 1234567.5 -> '12,34,567.5'. */
function indianNumber(x) {
  if (!Number.isFinite(x)) no('infinite range edge');
  const neg = x < 0;
  const text = fixedExact(Math.abs(x), 10).replace(/0+$/, '').replace(/\.$/, '');
  let [whole, frac = ''] = text.split('.');
  if (whole.length > 3) {
    const head = whole.slice(0, -3); const tail = whole.slice(-3);
    const groups = [];
    for (let i = head.length; i > 0; i -= 2) groups.unshift(head.slice(Math.max(0, i - 2), i));
    whole = `${groups.join(',')},${tail}`;
  }
  return (neg ? '-' : '') + whole + (frac ? `.${frac}` : '');
}

function isoWeek(days) {
  const wd = ((((days + 3) % 7) + 7) % 7); // Monday 0
  const thursday = days - wd + 3;
  const [y] = civilFromDays(thursday);
  const jan1 = Date.UTC(y, 0, 1) / 86400000;
  return Math.floor((thursday - jan1) / 7) + 1;
}

function datePart(t, s) {
  need(t, [s.left]);
  const i = t.names.indexOf(s.left);
  const type = t.types[i];
  if (type !== 'date' && type !== 'datetime') throw new ColumnError(`'${s.left}' isn't a date column. Use Change type to make it a date first.`);
  const dayOf = type === 'date' ? (v) => v : (v) => Number(floorDiv(v, DAY_US));
  const part = {
    year: [(y) => y, 'i64'], month: [(y, m) => m, 'i64'], day: [(y, m, d) => d, 'i64'],
    month_name: [(y, m) => MONTHS[m - 1], 'str'],
    weekday: [(y, m, d, days) => WEEKDAYS[((((days + 3) % 7) + 7) % 7)], 'str'],
    quarter: [(y, m) => `Q${Math.ceil(m / 3)}`, 'str'],
    week: [(y, m, d, days) => isoWeek(days), 'i64'],
    year_month: [(y, m) => `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`, 'str'],
    fy: [(y, m) => { const start = m >= 4 ? y : y - 1; return `FY ${start}-${String((start + 1) % 100).padStart(2, '0')}`; }, 'str'],
  }[s.part];
  const vals = t.columns[i].map((v) => {
    if (v === null) return null;
    const days = dayOf(v);
    const [y, m, d] = civilFromDays(days);
    if (y < 1 || y > 9999) no('a year outside 1–9999');
    return part[0](y, m, d, days);
  });
  return [vals, part[1]];
}

function ifThen(t, s) {
  need(t, s.rules.map((r) => r.column));
  const answers = [...s.rules.map((r) => r.then), s.otherwise];
  const filled = answers.map(pyStrip).filter((a) => a);
  if (filled.some((a) => /\p{Nd}/u.test(a.replace(/[0-9]/g, '')))) no('digits from another script');
  const numeric = filled.length > 0 && filled.every((a) => NUMBER.test(a.replaceAll(',', '')));
  const value = (text) => {
    if (!pyStrip(text)) return null;
    return numeric ? Number(pyStrip(text.replaceAll(',', ''))) : text;
  };
  const tests = s.rules.map((r) => matcher(t, [r], 'all'));
  const thens = s.rules.map((r) => value(r.then));
  const otherwise = value(s.otherwise);
  const vals = range(rowsOf(t)).map((r) => {
    for (let k = 0; k < tests.length; k += 1) if (tests[k](r) === true) return thens[k];
    return otherwise;
  });
  if (!numeric) return [vals, 'str'];
  if (filled.every((a) => Number.isInteger(Number(a.replaceAll(',', ''))))) {
    if (vals.some((v) => v !== null && !Number.isSafeInteger(v))) no('very large whole number');
    return [vals.map((v) => (v === 0 ? 0 : v)), 'i64'];
  }
  return [vals, 'f64'];
}

function ranges(t, s) {
  need(t, [s.left]);
  needNumeric(t, [s.left], 'Ranges');
  const b = s.breaks;
  const labels = s.labels || [`Under ${indianNumber(b[0])}`,
    ...b.slice(1).map((hi, k) => `${indianNumber(b[k])} – under ${indianNumber(hi)}`),
    `${indianNumber(b[b.length - 1])} and over`];
  if (new Set(labels).size !== labels.length) throw new ColumnError('Each range needs a different name.');
  const vals = t.columns[t.names.indexOf(s.left)].map((x) => {
    if (x === null) return null;
    for (let k = 0; k < b.length; k += 1) if (x < b[k]) return labels[k];
    return labels[labels.length - 1];
  });
  return [vals, 'str'];
}

function textPiece(t, s) {
  need(t, [s.left]);
  const i = t.names.indexOf(s.left);
  const texts = t.columns[i].map((v) => asText(v, t.types[i]));
  const n = s.count;
  const each = (f, dtype = 'str') => [texts.map((v) => (v === null ? null : f(v))), dtype];
  switch (s.func) {
    case 'first': return each((v) => chars(v).slice(0, n).join(''));
    case 'last': return each((v) => chars(v).slice(-n).join(''));
    case 'middle': return each((v) => chars(v).slice(s.start - 1, s.start - 1 + n).join(''));
    case 'length': return each((v) => chars(v).length, 'i64');
    case 'pad': return each((v) => { const k = chars(v).length; return k >= n ? v : s.pad_with.repeat(n - k) + v; });
    case 'word': {
      const words = new RegExp(`[^${WS}]+`, 'gu');
      return each((v) => { const w = v.match(words) || []; const at = s.from_end ? w.length - n : n - 1; return at >= 0 && at < w.length ? w[at] : null; });
    }
    default: break;
  }
  const flags = s.ignore_case ? 'siu' : 'su';
  const a = literal(s.find_text);
  const lead = s.from_end ? '.*' : '.*?';
  if (s.func === 'find') {
    const re = new RegExp(`^(${lead})${a}`, flags);
    return each((v) => { const m = re.exec(v); return m ? chars(m[1]).length + 1 : null; }, 'i64');
  }
  const re = s.func === 'before' ? new RegExp(`^(${lead})${a}`, flags)
    : s.func === 'after' ? new RegExp(`^${lead}${a}(.*)$`, flags)
      : new RegExp(`^${lead}${a}(.*?)${literal(s.end_text)}`, flags);
  return each((v) => { const m = re.exec(v); return m ? m[1] : s.if_missing === 'all' ? v : null; });
}

/** Running total, rank or % of total of a number column, restarting for each group of `within`. */
function totals(t, s) {
  need(t, [s.left, ...(s.within || [])]);
  needNumeric(t, [s.left], { running_total: 'A running total', rank: 'Rank', percent: '% of total' }[s.mode]);
  const i = t.names.indexOf(s.left);
  const dtype = dtypesOf(t)[i];
  if (dtype === 'u32') no('unsigned numbers');
  const x = t.columns[i];
  if (dtype === 'f64' && x.some((v) => v !== null && Number.isNaN(v))) no('NaN');
  const groups = s.within && s.within.length ? groupRows(t, s.within) : [{ rows: range(rowsOf(t)) }];
  const out = new Array(x.length).fill(null);
  if (s.mode === 'running_total') {
    for (const g of groups) {
      let acc = 0;
      for (const r of g.rows) {
        acc += x[r] === null ? 0 : x[r];
        if (dtype === 'i64' && !Number.isSafeInteger(acc)) no('very large total');
        out[r] = acc;
      }
    }
    return [out, dtype];
  }
  if (s.mode === 'rank') {
    for (const g of groups) {
      const sorted = g.rows.map((r) => x[r]).filter((v) => v !== null).sort((p, q) => p - q);
      for (const r of g.rows) {
        if (x[r] === null) continue;
        // rank 'min': 1 + how many are strictly better
        let lo = 0; let hi = sorted.length;
        if (s.descending) {
          while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] <= x[r]) lo = mid + 1; else hi = mid; }
          out[r] = sorted.length - lo + 1;
        } else {
          while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] < x[r]) lo = mid + 1; else hi = mid; }
          out[r] = lo + 1;
        }
      }
    }
    return [out, 'i64'];
  }
  for (const g of groups) {
    const xs = g.rows.map((r) => x[r]).filter((v) => v !== null);
    // x / total * 100: Polars divides by the total as x * (1/total), or as x / total in some cases; and a
    // decimal total has rounding of its own. Every way must round to the same cents.
    const share = (v, totals) => {
      const c = totals.flatMap((tt) => [(v / tt) * 100, (v * (1 / tt)) * 100]);
      return round2Between(Math.min(...c), Math.max(...c));
    };
    if (dtype === 'i64') {
      const total = intSum(xs);
      for (const r of g.rows) if (x[r] !== null && total !== 0) out[r] = share(x[r], [total]);
      continue;
    }
    const { s: sum, err } = floatSum(xs);
    const lo = sum - err; const hi = sum + err;
    if (err === 0 && sum === 0) continue;
    if (lo <= 0 && hi >= 0) no('a total too close to zero');
    for (const r of g.rows) if (x[r] !== null) out[r] = share(x[r], err ? [lo, hi] : [sum]);
  }
  return [out, 'f64'];
}

function math(t, s) {
  const names = [s.left, ...(s.right_column ? [s.right_column] : [])];
  need(t, names);
  needNumeric(t, names, 'Math');
  const da = dtypesOf(t)[t.names.indexOf(s.left)];
  const db = s.right_column ? dtypesOf(t)[t.names.indexOf(s.right_column)] : 'f64';
  if (da === 'u32' || db === 'u32') no('unsigned numbers');
  const a = t.columns[t.names.indexOf(s.left)];
  const b = s.right_column ? t.columns[t.names.indexOf(s.right_column)] : null;
  const bAt = b ? (r) => b[r] : () => s.right_value;
  const ints = da === 'i64' && db === 'i64' && s.operator !== '/';
  const op = { '+': (p, q) => p + q, '-': (p, q) => p - q, '*': (p, q) => p * q, '/': (p, q) => (q === 0 ? null : p / q) }[s.operator];
  // Polars' kernels for a fixed number: x * (1/n) to divide, and adding 0 leaves x as it is (even -0.0).
  const fixed = {
    '+': (p, q) => (q === 0 ? p : p + q), '-': (p, q) => (q === 0 ? p : p - q),
    '*': (p, q) => (q === 1 ? p : q === -1 ? -p : p * q), '/': (p, q) => (q === 0 ? null : p * (1 / q)),
  }[s.operator];
  const one = rowsOf(t) === 1; // a one-row column may be worked out either way
  const vals = a.map((p, r) => {
    const qv = bAt(r);
    if (p === null || qv === null) return null;
    let v = b ? op(p, qv) : fixed(p, qv);
    if (!b && one && !Object.is(v, op(p, qv))) no('a one-row sum the server could work out either way');
    if (ints) v = op(p, qv);
    if (ints && !Number.isSafeInteger(v)) no('very large whole number');
    return ints && v === 0 ? 0 : v;
  });
  return [vals, ints ? 'i64' : 'f64'];
}

export function addColumn(t, s) {
  noClash(t.names, [s.name]);
  let vals; let dtype;
  if (s.mode === 'constant') {
    if (typeof s.value === 'string') dtype = 'str';
    else if (typeof s.value === 'boolean') dtype = 'bool';
    else no('a number or empty constant');
    vals = new Array(rowsOf(t)).fill(s.value);
  } else if (s.mode === 'combine') {
    need(t, s.columns);
    const parts = s.columns.map((c) => { const i = t.names.indexOf(c); return t.columns[i].map((v) => asText(v, t.types[i])); });
    vals = range(rowsOf(t)).map((r) => parts.map((p) => p[r]).filter((v) => v !== null).join(s.separator));
    dtype = 'str';
  } else if (['running_total', 'rank', 'percent'].includes(s.mode)) [vals, dtype] = totals(t, s);
  else if (s.mode === 'if_then') [vals, dtype] = ifThen(t, s);
  else if (s.mode === 'date_part') [vals, dtype] = datePart(t, s);
  else if (s.mode === 'ranges') [vals, dtype] = ranges(t, s);
  else if (s.mode === 'text') [vals, dtype] = textPiece(t, s);
  else [vals, dtype] = math(t, s);
  return append(t, s.name, vals, dtype);
}

