// Text helpers that behave like the server's Python and Polars code (gridglass/engine/io.py), so a file
// read on the phone gives exactly what the server would give.

/** Thrown when the phone can't be sure it would read or process something exactly like the server.
 *  The caller then hands the file to the server instead (see shim.js). */
export class Unsupported extends Error {
  constructor(reason) {
    super(reason);
    this.name = 'Unsupported';
  }
}

// Bytes 0x80–0x9F in Windows-1252, as Python decodes them (undefined bytes become U+FFFD).
const CP1252_HIGH = [8364, 65533, 8218, 402, 8222, 8230, 8224, 8225, 710, 8240, 352, 8249, 338, 65533, 381, 65533,
  65533, 8216, 8217, 8220, 8221, 8226, 8211, 8212, 732, 8482, 353, 8250, 339, 65533, 382, 376];

/** io._ensure_utf8: UTF-8 if the whole file is valid UTF-8, otherwise Windows-1252. */
export function decodeText(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    let out = '';
    const CHUNK = 8192;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      const codes = [];
      for (const b of bytes.subarray(i, i + CHUNK)) codes.push(b >= 0x80 && b < 0xa0 ? CP1252_HIGH[b - 0x80] : b);
      out += String.fromCharCode(...codes);
    }
    return out;
  }
}

/** UTF-8 byte length of a string (the server reads samples by bytes). */
export function utf8Length(s) {
  let n = 0;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) { n += 4; i += 1; } else n += 3;
  }
  return n;
}

/** The first `n` UTF-8 bytes of `s` as text, dropping a character cut in half (decode(errors="ignore")). */
export function utf8Prefix(s, n) {
  let bytes = 0;
  let i = 0;
  while (i < s.length) {
    const c = s.charCodeAt(i);
    let w = 1;
    let units = 1;
    if (c >= 0x80 && c < 0x800) w = 2;
    else if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) { w = 4; units = 2; } else if (c >= 0x800) w = 3;
    if (bytes + w > n) break;
    bytes += w;
    i += units;
  }
  return s.slice(0, i);
}

/** Python str.splitlines(). */
export function splitlines(s) {
  const out = [];
  const re = /\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/g;
  let last = 0;
  let m;
  while ((m = re.exec(s))) {
    out.push(s.slice(last, m.index));
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

/** Python str.count(sub) for a one-character `sub`. */
export function countChar(s, ch) {
  let n = 0;
  for (let i = s.indexOf(ch); i !== -1; i = s.indexOf(ch, i + 1)) n += 1;
  return n;
}

// Rust's char::is_whitespace (Polars' strip_chars): unlike JavaScript's trim(), not U+FEFF.
export const RUST_WS = '\\t\\n\\v\\f\\r \\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const LEAD = new RegExp(`^[${RUST_WS}]+`);
const TRAIL = new RegExp(`[${RUST_WS}]+$`);
export const RUST_WS_CLASS = `[${RUST_WS}]`;

/** Polars str.strip_chars(). */
export function strip(s) {
  return s.replace(LEAD, '').replace(TRAIL, '');
}

/** Python str.strip() (no arguments): Unicode whitespace as Python defines it. */
const PY_WS = '\\t\\n\\v\\f\\r\\x1c-\\x1f \\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const PY_LEAD = new RegExp(`^[${PY_WS}]+`);
const PY_TRAIL = new RegExp(`[${PY_WS}]+$`);
export function pyStrip(s) {
  return s.replace(PY_LEAD, '').replace(PY_TRAIL, '');
}

/** Compare strings by UTF-8 bytes, as Polars sorts text (code points, not UTF-16 units). */
export function compareText(a, b) {
  if (a === b) return 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    const x = a.codePointAt(i);
    const y = b.codePointAt(i);
    if (x !== y) return x < y ? -1 : 1;
    if (x > 0xffff) i += 1;
  }
  return a.length < b.length ? -1 : a.length > b.length ? 1 : 0;
}

/** Python repr() of a string, for error messages copied from the server. */
export function pyRepr(v) {
  if (typeof v !== 'string') {
    if (v === true) return 'True';
    if (v === false) return 'False';
    if (v === null || v === undefined) return 'None';
    return String(v);
  }
  const q = v.includes("'") && !v.includes('"') ? '"' : "'";
  let out = q;
  for (const ch of v) {
    if (ch === q || ch === '\\') out += `\\${ch}`;
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (ch.codePointAt(0) < 0x20 || ch.codePointAt(0) === 0x7f) out += `\\x${ch.codePointAt(0).toString(16).padStart(2, '0')}`;
    else out += ch;
  }
  return out + q;
}
