// Column types, as the server infers and stores them (io.infer_types and friends).
// A table is { names: [...], types: [...], columns: [[...], ...] } with these value kinds:
//   text: string | null       integer: number | null     decimal: number | null
//   boolean: true/false/null  date: days since 1970-01-01  datetime: microseconds since 1970-01-01 (a BigInt,
//   exact for every year 0..9999)
import { Unsupported, strip } from './text.js';

export const MAX_NUMBER_DIGITS = 10;
const D = '\\p{Nd}'; // Rust's \d is any Unicode digit
const re = (s, flags = '') => new RegExp(s, `u${flags}`);

const INT = re(`^-?${D}+$`);
const FLOAT = re(`^-?(${D}+\\.${D}*|\\.${D}+|${D}+)([eE][-+]?${D}+)?$`);
const LEADING_ZERO = re(`^-?0${D}`);
const LONG_WHOLE_PART = re(`^-?${D}{${MAX_NUMBER_DIGITS + 1},}`);
const CURRENCY = re('^(-?)\\s*(?:rs\\.?|inr|[₹$€£¥])\\s*', 'i');
const WHOLE = `(${D}+|${D}{1,3}(,${D}{3})+|${D}{1,2}(,${D}{2})*,${D}{3})`;
const NUM_INT = re(`^-?${WHOLE}$`);
export const NUM_FLOAT = re(`^-?(${WHOLE}(\\.${D}*)?|\\.${D}+)$`);
const PARENS = re('^\\((.*)\\)$', 's');
const MONTH = re('(?<![\\p{L}\\p{N}_\\p{M}])(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?', 'gi');
const SEPARATORS = re('[\\s./,-]+', 'g');
const DATE_SHAPES = [
  [re(`^${D}{4}-${D}{1,2}-${D}{1,2}$`), ['Y-m-d', 'Y-m-d']],
  [re(`^${D}{1,2}-${D}{1,2}-${D}{4}$`), ['d-m-Y', 'm-d-Y']],
  [re(`^${D}{1,2}-${D}{1,2}-${D}{2}$`), ['d-m-y', 'm-d-y']],
  [re(`^${D}{1,2}-[A-Za-z]{3}-${D}{4}$`), ['d-b-Y', 'd-b-Y']],
  [re(`^${D}{1,2}-[A-Za-z]{3}-${D}{2}$`), ['d-b-y', 'd-b-y']],
  [re(`^[A-Za-z]{3}-${D}{1,2}-${D}{4}$`), ['b-d-Y', 'b-d-Y']],
  [re(`^[A-Za-z]{3}-${D}{1,2}-${D}{2}$`), ['b-d-y', 'b-d-y']],
];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// ------------------------------------------------------------------------------------------ calendar

/** Days since 1970-01-01 for a proleptic Gregorian date (any year 0..9999). */
export function daysFromCivil(y, m, d) {
  y -= m <= 2 ? 1 : 0;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

export function civilFromDays(z) {
  z += 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  return [y + (m <= 2 ? 1 : 0), m, d];
}

function validDate(y, m, d) {
  if (m < 1 || m > 12 || d < 1) return false;
  const dim = [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return d <= dim[m - 1];
}

const ascii = (s) => /^[0-9]+$/.test(s);

/** One field of a date format; returns [value, rest] or null. */
function field(kind, s) {
  if (kind === 'Y') {
    const m = /^[+-]?[0-9]+/.exec(s);
    if (!m) return null;
    const digits = m[0].replace(/^[+-]/, '');
    if (digits.length > 4 && !/^[+-]/.test(m[0])) return null;
    return [Number(m[0]), s.slice(m[0].length)];
  }
  if (kind === 'm' || kind === 'd' || kind === 'H' || kind === 'M' || kind === 'S') {
    const m = /^[0-9]{1,2}/.exec(s);
    return m ? [Number(m[0]), s.slice(m[0].length)] : null;
  }
  if (kind === 'y') {
    const m = /^[0-9]{1,2}/.exec(s);
    if (!m) return null;
    const v = Number(m[0]);
    return [v < 70 ? 2000 + v : 1900 + v, s.slice(m[0].length)];
  }
  if (kind === 'b') {
    const m = /^[A-Za-z]{3}/.exec(s);
    if (!m) return null;
    const i = MONTHS.indexOf(m[0].toLowerCase());
    return i === -1 ? null : [i + 1, s.slice(3)];
  }
  return null;
}

/** to_date(format, strict=False) for the formats io.py uses: 'd-m-Y' etc. Days, or null. */
export function parseDate(text, fmt) {
  let s = text;
  const out = {};
  for (let i = 0; i < fmt.length; i += 1) {
    const c = fmt[i];
    if (c === '-') {
      if (s[0] !== '-') return null;
      s = s.slice(1);
      continue;
    }
    if (i === 0 && c !== 'b') s = s.replace(/^[ \t]+/, ''); // spaces are allowed before a leading number
    const r = field(c, s);
    if (!r) return null;
    [out[c === 'y' ? 'Y' : c], s] = r;
  }
  if (s !== '') return null;
  const y = out.Y;
  const m = out.b ?? out.m;
  if (y < -262144 || y > 262143 || !validDate(y, m, out.d)) return null;
  return daysFromCivil(y, m, out.d);
}

export const DAY_US = 86400000000n;
/** Floor division for BigInt (Python's //). */
export function floorDiv(a, b) {
  const q = a / b;
  return (a % b !== 0n && (a < 0n) !== (b < 0n)) ? q - 1n : q;
}

/** io._stamp: the first of the six date-time formats that fits. Microseconds (BigInt), or null. */
export function parseStamp(text) {
  const m = /^[ \t]*([+-]?[0-9]+)-([0-9]{1,2})-([0-9]{1,2})( +|T)([0-9]{1,2}):([0-9]{1,2})(?::([0-9]{1,2})(\.[0-9]*)?)?$/.exec(text);
  if (!m) return null;
  const [, y, mo, d, , H, M, S, frac] = m;
  if (!/^[+-]/.test(y) && y.length > 4) return null;
  if (frac !== undefined && S === undefined) return null;
  const Y = Number(y);
  if (!validDate(Y, Number(mo), Number(d))) return null;
  const h = Number(H);
  const mi = Number(M);
  const sec = S === undefined ? 0 : Number(S);
  if (h > 23 || mi > 59 || sec > 60) return null;
  let micro = 0;
  if (frac !== undefined) {
    if (frac.length < 2) return null;
    micro = Number(frac.slice(1, 7).padEnd(6, '0'));
  }
  return (BigInt(daysFromCivil(Y, Number(mo), Number(d))) * 86400n + BigInt(h * 3600 + mi * 60 + sec)) * 1000000n + BigInt(micro);
}

// ------------------------------------------------------------------------------------------ inference

const ORDER = ['int', 'float', 'date', 'datetime', 'bool', 'nint', 'nfloat', 'dmy', 'mdy'];
const PLAIN = new Set(['int', 'float', 'date', 'datetime', 'bool']);

export function numberText(s) {
  return s.replace(PARENS, '-$1').replace(CURRENCY, '$1').replace(/\s*\/-$/u, '');
}
export const plainNumber = (t) => t.replaceAll(',', '');
function dateText(s) {
  return s.replace(MONTH, '$1').replace(SEPARATORS, '-').replace(/^-+|-+$/g, '');
}
function anyDate(t, dayFirst) {
  for (const [shape, fmts] of DATE_SHAPES) {
    if (shape.test(t)) {
      const v = parseDate(t, fmts[dayFirst ? 0 : 1]);
      if (v !== null) return v;
    }
  }
  return null;
}

/** Does `s` fit `kind`? `tidy` caches the tidied text of one value across kinds (io._choose does the same). */
function fits(kind, s, tidy = {}) {
  switch (kind) {
    case 'int': return INT.test(s);
    case 'float': return FLOAT.test(s);
    case 'date': return s.length >= 10 && [...s].length === 10 && parseDate(s, 'Y-m-d') !== null;
    case 'datetime': return parseStamp(s) !== null;
    case 'nint': return NUM_INT.test(tidy.num ??= numberText(s));
    case 'nfloat': return NUM_FLOAT.test(tidy.num ??= numberText(s));
    case 'dmy': return anyDate(tidy.date ??= dateText(s), true) !== null;
    case 'mdy': return anyDate(tidy.date ??= dateText(s), false) !== null;
    default: { const l = s.toLowerCase(); return l === 'true' || l === 'false'; }
  }
}

function possibleTypes(sample) {
  const values = sample.filter((v) => v !== null).map(strip).filter((v) => v !== '');
  if (!values.length) return [...ORDER];
  const tidy = values.map(() => ({}));
  return ORDER.filter((k) => values.every((v, i) => fits(k, v, tidy[i])));
}

function choose(column, kinds) {
  let n = 0;
  const hits = Object.fromEntries(kinds.map((k) => [k, 0]));
  let keep = 0;
  let tod = 0;
  const numeric = kinds.some((k) => ['int', 'float', 'nint', 'nfloat'].includes(k));
  const messyNumber = kinds.includes('nint') || kinds.includes('nfloat');
  for (const raw of column) {
    if (raw === null) continue;
    const s = strip(raw);
    if (s === '') continue;
    n += 1;
    const tidy = {};
    for (const k of kinds) if (fits(k, s, tidy)) hits[k] += 1;
    if (numeric) {
      const t = messyNumber ? plainNumber(tidy.num ??= numberText(s)) : s;
      if (FLOAT.test(t) && (LEADING_ZERO.test(t) || LONG_WHOLE_PART.test(t))) keep += 1;
    }
    if (kinds.includes('datetime')) {
      const st = parseStamp(s);
      if (st !== null && ((st % DAY_US) + DAY_US) % DAY_US !== 0n) tod += 1;
    }
  }
  if (n === 0 || keep) return { kind: null };
  const kind = kinds.find((k) => hits[k] === n);
  return kind ? { kind, midnight: tod === 0 } : undefined;
}

function strictInt(t) {
  if (!/^[+-]?[0-9]+$/.test(t)) throw new Unsupported('number the server would refuse');
  const v = Number(t);
  if (!Number.isSafeInteger(v)) throw new Unsupported('integer too large');
  return v === 0 ? 0 : v;
}
function strictFloat(t) {
  if (!/^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?$/.test(t)) throw new Unsupported('number the server would refuse');
  return Number(t);
}

function cast(kind, midnight, column) {
  const out = new Array(column.length);
  for (let i = 0; i < column.length; i += 1) {
    const raw = column[i];
    const s = raw === null ? null : strip(raw);
    if (s === null || (s === '' && kind !== 'date' && kind !== 'datetime' && kind !== 'dmy' && kind !== 'mdy' && kind !== 'bool')) {
      out[i] = null;
      continue;
    }
    switch (kind) {
      case 'int': out[i] = strictInt(s); break;
      case 'float': out[i] = strictFloat(s); break;
      case 'date': out[i] = parseDate(s, 'Y-m-d'); break;
      case 'datetime': {
        const st = parseStamp(s);
        out[i] = st === null ? null : midnight ? Number(floorDiv(st, DAY_US)) : st;
        break;
      }
      case 'nint': out[i] = strictInt(plainNumber(numberText(s))); break;
      case 'nfloat': out[i] = strictFloat(plainNumber(numberText(s))); break;
      case 'dmy': case 'mdy': out[i] = anyDate(dateText(s), kind === 'dmy'); break;
      default: { const l = s.toLowerCase(); out[i] = l === 'true' ? true : l === 'false' ? false : null; }
    }
  }
  return out;
}

const TYPE_OF = { int: 'integer', nint: 'integer', float: 'decimal', nfloat: 'decimal', date: 'date', dmy: 'date', mdy: 'date', bool: 'boolean' };

/** io.infer_types: every column of an all-text table gets the most specific type all its values fit. */
export function inferTypes(table) {
  const types = [...table.types];
  const columns = [...table.columns];
  table.names.forEach((name, c) => {
    if (types[c] !== 'text') return;
    const kinds = possibleTypes(columns[c].slice(0, 1000));
    const base = kinds.filter((k) => PLAIN.has(k));
    const extra = kinds.filter((k) => !PLAIN.has(k));
    let chosen = choose(columns[c], base.length ? base : extra);
    if (chosen === undefined && base.length && extra.length) chosen = choose(columns[c], extra);
    if (!chosen || !chosen.kind) return;
    columns[c] = cast(chosen.kind, chosen.midnight, columns[c]);
    types[c] = chosen.kind === 'datetime' ? (chosen.midnight ? 'date' : 'datetime') : TYPE_OF[chosen.kind];
  });
  return { names: table.names, types, columns };
}
