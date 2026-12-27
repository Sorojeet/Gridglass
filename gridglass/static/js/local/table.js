// Values, as Polars shows, compares and writes them (pipeline._cell, write_csv, write_json, cast(String)).
import { DAY_US, civilFromDays, floorDiv } from './types.js';
import { compareText } from './text.js';

const pad = (n, w = 2) => String(n).padStart(w, '0');

export function dateText(days) {
  const [y, m, d] = civilFromDays(days);
  return `${y < 0 ? '-' : ''}${pad(Math.abs(y), 4)}-${pad(m)}-${pad(d)}`;
}

function splitMicros(us) {
  const big = floorDiv(us, DAY_US);
  const days = Number(big);
  let rest = Number(us - big * DAY_US);
  const h = Math.floor(rest / 3600e6); rest -= h * 3600e6;
  const mi = Math.floor(rest / 60e6); rest -= mi * 60e6;
  const s = Math.floor(rest / 1e6);
  const micro = Math.round(rest - s * 1e6);
  return { days, h, mi, s, micro };
}

/** datetime -> text. style: 'iso' (preview: 2026-03-05T10:00:00), 'csv' (T…000000), 'cast' (space, .000000), 'json'. */
export function stampText(us, style) {
  const { days, h, mi, s, micro } = splitMicros(us);
  const clock = `${pad(h)}:${pad(mi)}:${pad(s)}`;
  const date = dateText(days);
  if (style === 'csv') return `${date}T${clock}.${pad(micro, 6)}`;
  if (style === 'cast') return `${date} ${clock}.${pad(micro, 6)}`;
  if (style === 'json') {
    if (!micro) return `${date} ${clock}`;
    if (micro % 1000 === 0) return `${date} ${clock}.${pad(micro / 1000, 3)}`;
    return `${date} ${clock}.${pad(micro, 6)}`;
  }
  // Python datetime.isoformat()
  return `${date}T${clock}${micro ? `.${pad(micro, 6)}` : ''}`;
}

/** Polars' float formatting (CSV, JSON and cast to text): shortest digits; e-notation from 1e16 and below 1e-5. */
export function floatText(x) {
  if (Number.isNaN(x)) return 'NaN';
  if (x === Infinity) return 'inf';
  if (x === -Infinity) return '-inf';
  if (x === 0) return Object.is(x, -0) ? '-0.0' : '0.0';
  const sign = x < 0 ? '-' : '';
  const a = Math.abs(x);
  // Shortest round-trip digits and exponent, from JavaScript's own formatting.
  const [mant, expPart] = a.toExponential().split('e');
  // toExponential() without an argument gives as many digits as needed to round-trip.
  const digits = mant.replace('.', '');
  const exp = Number(expPart);
  if (a >= 1e16 || a < 1e-5) {
    const m = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
    return `${sign}${m}e${exp >= 0 ? '+' : '-'}${Math.abs(exp)}`;
  }
  if (exp >= 0) {
    const whole = digits.length > exp + 1 ? digits.slice(0, exp + 1) : digits.padEnd(exp + 1, '0');
    const frac = digits.length > exp + 1 ? digits.slice(exp + 1) : '0';
    return `${sign}${whole}.${frac}`;
  }
  return `${sign}0.${'0'.repeat(-exp - 1)}${digits}`;
}

/** Python f"{x:.{n}f}" / Rust {:.n}: the exact binary value rounded half to even. */
export function fixedExact(x, n) {
  const neg = x < 0 || Object.is(x, -0);
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, Math.abs(x));
  const hi = view.getUint32(0); const lo = view.getUint32(4);
  const bits = (hi >>> 20) & 0x7ff;
  let m = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let e;
  if (bits === 0) e = -1074; else { m |= 1n << 52n; e = bits - 1075; }
  let num = m * 10n ** BigInt(n); let den = 1n;
  if (e >= 0) num <<= BigInt(e); else den <<= BigInt(-e);
  let whole = num / den;
  const r = num - whole * den;
  if (2n * r > den || (2n * r === den && (whole & 1n))) whole += 1n;
  const s = whole.toString().padStart(n + 1, '0');
  return (neg ? '-' : '') + (n ? `${s.slice(0, -n)}.${s.slice(-n)}` : s);
}

/** Fixed decimals for write_csv(float_precision=n), as Rust's {:.n}. */
export function fixedText(x, n) {
  if (!Number.isFinite(x)) return floatText(x);
  return fixedExact(x, n);
}

/** pipeline._cell: a value for JSON (the preview grid). */
export function cell(v, type) {
  if (v === null || v === undefined) return null;
  if (type === 'date') return dateText(v);
  if (type === 'datetime') return stampText(v, 'iso');
  if (type === 'decimal' && !Number.isFinite(v)) return null;
  return v;
}

/** cast(pl.String) */
export function asText(v, type) {
  if (v === null || v === undefined) return null;
  switch (type) {
    case 'text': return v;
    case 'integer': return String(v);
    case 'decimal': return floatText(v);
    case 'boolean': return v ? 'true' : 'false';
    case 'date': return dateText(v);
    case 'datetime': return stampText(v, 'cast');
    default: return String(v);
  }
}

/** Ordering within one column's type, as Polars sorts: numbers numerically, text by code point, false < true. */
export function compare(a, b, type) {
  if (type === 'text') return compareText(a, b);
  if (type === 'boolean') return (a === b ? 0 : a ? 1 : -1);
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A key for "same value" (unique rows, counts): distinguishes types and keeps -0.0 equal to 0.0. */
export function key(v) {
  if (v === null || v === undefined) return '\u0000n';
  if (typeof v === 'number') return `\u0000#${v === 0 ? 0 : v}`;
  if (typeof v === 'bigint') return `\u0000@${v}`;
  if (typeof v === 'boolean') return v ? '\u0000t' : '\u0000f';
  return `s${v}`;
}

// ------------------------------------------------------------------------------------------ writers

function csvField(s) {
  if (s === null) return '';
  if (s === '' || /[",\n\r]/.test(s)) return `"${s.replaceAll('"', '""')}"`;
  return s;
}

/** DataFrame.write_csv(include_bom=True, float_precision=decimals) */
export function writeCsv(table, rows, decimals = null) {
  const { names, types, columns } = table;
  const parts = ['\ufeff', names.map(csvField).join(','), '\n'];
  for (const r of rows) {
    const line = new Array(names.length);
    for (let c = 0; c < names.length; c += 1) {
      const v = columns[c][r];
      let s;
      if (v === null || v === undefined) s = null;
      else if (types[c] === 'decimal') s = decimals === null ? floatText(v) : fixedText(v, decimals);
      else if (types[c] === 'datetime') s = stampText(v, 'csv');
      else s = asText(v, types[c]);
      line[c] = csvField(s);
    }
    parts.push(line.join(','), '\n');
  }
  return parts.join('');
}

/** DataFrame.write_json(): a list of records. */
export function writeJson(table, rows) {
  const { names, types, columns } = table;
  const keys = names.map((n) => JSON.stringify(n));
  const out = [];
  for (const r of rows) {
    const fields = new Array(names.length);
    for (let c = 0; c < names.length; c += 1) {
      const v = columns[c][r];
      let s;
      if (v === null || v === undefined) s = 'null';
      else if (types[c] === 'decimal') s = Number.isFinite(v) ? floatText(v) : 'null';
      else if (types[c] === 'integer' || types[c] === 'boolean') s = String(v);
      else if (types[c] === 'date') s = JSON.stringify(dateText(v));
      else if (types[c] === 'datetime') s = JSON.stringify(stampText(v, 'json'));
      else s = jsonString(v);
      fields[c] = `${keys[c]}:${s}`;
    }
    out.push(`{${fields.join(',')}}`);
  }
  return `[${out.join(',')}]`;
}

/** Polars escapes like serde_json: only quotes, backslashes and control characters (as JSON.stringify does). */
function jsonString(s) {
  return JSON.stringify(s);
}
