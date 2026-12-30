// Reading an .xlsx workbook the way the server does (fastexcel/calamine, every cell as text): sheet names, and
// a sheet as a grid of text cells from its first used cell to its last. Anything unusual throws Unsupported,
// and the server reads the file instead.
import { Unsupported } from './text.js';
import { fixedExact } from './table.js';

const no = (why) => { throw new Unsupported(why); };
const MAX_XML = 160 * 1024 * 1024; // a sheet this big (unpacked) is the server's to read
const MAX_CELLS = 30_000_000;

// ------------------------------------------------------------------------------------------ zip

/** The entries of a zip file: name -> { method, size, compSize, offset }. */
function zipEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) no('not a zip');
  const count = view.getUint16(end + 10, true);
  let p = view.getUint32(end + 16, true);
  if (count === 0xffff || p === 0xffffffff) no('zip64');
  const out = new Map();
  const dec = new TextDecoder();
  for (let k = 0; k < count; k += 1) {
    if (view.getUint32(p, true) !== 0x02014b50) no('bad zip');
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const compSize = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extra = view.getUint16(p + 30, true);
    const comment = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    if (flags & 1) no('encrypted zip');
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    out.set(name.replace(/^\//, '').toLowerCase(), { name, method, size, compSize, local });
    p += 46 + nameLen + extra + comment;
  }
  return out;
}

async function inflate(data) {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function readEntry(bytes, entries, name) {
  const e = entries.get(name.replace(/^\//, '').toLowerCase());
  if (!e) return null;
  if (e.size > MAX_XML) no('very big sheet');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(e.local, true) !== 0x04034b50) no('bad zip');
  const start = e.local + 30 + view.getUint16(e.local + 26, true) + view.getUint16(e.local + 28, true);
  const data = bytes.subarray(start, start + e.compSize);
  let raw;
  if (e.method === 0) raw = data;
  else if (e.method === 8) raw = await inflate(data);
  else no('zip method');
  if (raw[0] === 0xff || raw[0] === 0xfe) no('UTF-16 XML');
  return new TextDecoder().decode(raw);
}

// ------------------------------------------------------------------------------------------ XML bits

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function unxml(s) {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (m, e) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ENT[e] ?? no('XML entity');
  });
}
/** Excel's escapes for characters XML can't hold: _x000D_ -> \r. */
const unescapeX = (s) => (s.includes('_x') ? s.replace(/_x([0-9a-fA-F]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16))) : s);

function attrs(s) {
  const out = {};
  for (const m of s.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1].replace(/^[\w.-]+:/, (p) => (p === 'r:' || p === 'xml:' ? p : ''))] = unxml(m[2] ?? m[3]);
  return out;
}
const P = '(?:[\\w.-]+:)?'; // elements may carry a namespace prefix (x:c)

/** The text of a <si> or <is>: its <t> pieces (rich text runs too), not phonetic guides (<rPh>). */
function textOf(xml) {
  const clean = xml.replace(new RegExp(`<${P}rPh\\b[\\s\\S]*?</${P}rPh>`, 'g'), '');
  let out = '';
  for (const m of clean.matchAll(new RegExp(`<${P}t\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${P}t>)`, 'g'))) {
    if (m[2] === undefined) continue;
    // Without xml:space="preserve", the reader trims the spaces and line breaks around the text.
    const raw = /xml:space\s*=\s*["']preserve["']/.test(m[1]) ? m[2] : m[2].replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '');
    out += unxml(raw);
  }
  return unescapeX(out);
}

// ------------------------------------------------------------------------------------------ number formats

const DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

/** calamine: does this format code show a date, time or duration? (Its first section only.) */
export function isDateFormat(code) {
  let escaped = false; let quote = false; let brackets = 0; let prev = ' '; let hms = false; let ap = false;
  for (const s of code) {
    if (escaped) escaped = false;
    else if (s === '_' || s === '\\' || s === '*') escaped = true;
    else if (quote) { if (s === '"') quote = false; } else if (s === '"') quote = true;
    else if (s === ';') return false;
    else if (s === '[') brackets += 1;
    else if (s === ']' && brackets === 1 && hms) return true;
    else if (s === ']') brackets = Math.max(0, brackets - 1);
    else if ((s === 'a' || s === 'A') && !ap && brackets === 0) ap = true;
    else if (ap && brackets === 0 && 'pmPM/'.includes(s)) return true;
    else if (!ap && brackets === 0 && 'dmhysDMHYS'.includes(s)) return true;
    else if (!(hms && s === prev)) hms = prev === '[' && 'mhsMHS'.includes(s);
    prev = s;
  }
  return false;
}

// ------------------------------------------------------------------------------------------ cell values

const RUST_FLOAT = /^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?$/;
const RUST_SPECIAL = /^[+-]?(inf|infinity|nan)$/i;

/** fastexcel's excel_float_to_string: nine decimals, trailing zeros and point trimmed. */
function floatText(x) {
  if (Number.isNaN(x)) return 'NaN';
  if (!Number.isFinite(x)) return x > 0 ? 'inf' : '-inf';
  return fixedExact(x, 9).replace(/0+$/, '').replace(/\.$/, '');
}

const EPOCH_MS = Date.UTC(1899, 11, 30);
const pad = (n, w) => String(n).padStart(w, '0');

/** calamine's date for an Excel serial number, as chrono prints it ("2026-03-05 10:30:15.500"); null out of range. */
function serialText(f, date1904) {
  const days = date1904 ? f + 1462 : f < 60 ? f + 1 : f; // Excel's 1900 calendar has a 29 February that never was
  if (Math.abs(days) > 1e8) return null;
  const x = days * 86_400_000;
  const ms = x < 0 ? -Math.round(-x) : Math.round(x); // Rust's round: halves away from zero
  const d = new Date(EPOCH_MS + ms);
  const y = d.getUTCFullYear();
  if (y > 262_142 || y < -262_143) return null;
  const year = y < 0 ? `-${pad(-y, 4)}` : y > 9999 ? `+${y}` : pad(y, 4);
  const frac = d.getUTCMilliseconds();
  return `${year}-${pad(d.getUTCMonth() + 1, 2)}-${pad(d.getUTCDate(), 2)} ${pad(d.getUTCHours(), 2)}:${pad(d.getUTCMinutes(), 2)}:${pad(d.getUTCSeconds(), 2)}${frac ? `.${pad(frac, 3)}` : ''}`;
}

// ------------------------------------------------------------------------------------------ the workbook

/** Open a workbook: { sheets: [names], grid(name) -> Promise of { rows, width }, loaded(name): that grid if read }. */
export async function openWorkbook(bytes) {
  const entries = zipEntries(bytes);
  const workbook = await readEntry(bytes, entries, 'xl/workbook.xml') ?? no('no workbook');
  const rels = await readEntry(bytes, entries, 'xl/_rels/workbook.xml.rels') ?? no('no workbook links');
  const targets = {};
  const types = {};
  for (const m of rels.matchAll(new RegExp(`<${P}Relationship\\b([^>]*)/?>`, 'g'))) {
    const a = attrs(m[1]);
    const t = a.Target.startsWith('/') ? a.Target.slice(1) : `xl/${a.Target}`;
    targets[a.Id] = t.replace(/\/\.\//g, '/');
    types[a.Id] = a.Type || '';
  }
  const pr = new RegExp(`<${P}workbookPr\\b([^>]*)`).exec(workbook);
  const date1904 = pr ? ['1', 'true'].includes(attrs(pr[1]).date1904) : false;
  const sheets = [];
  for (const m of workbook.matchAll(new RegExp(`<${P}sheet\\b([^>]*)/?>`, 'g'))) {
    const a = attrs(m[1]);
    const id = a['r:id'] ?? no('sheet link');
    if (!types[id] || !types[id].endsWith('/worksheet')) no('a chart or other kind of sheet');
    sheets.push({ name: a.name, path: targets[id] });
  }
  if (!sheets.length) no('no sheets');
  // Shared strings and the number format of each cell style.
  const relOf = (kind) => Object.keys(types).find((id) => types[id].endsWith(`/${kind}`));
  const sstPath = relOf('sharedStrings') ? targets[relOf('sharedStrings')] : null;
  const sst = sstPath ? await readEntry(bytes, entries, sstPath) : null;
  const shared = sst ? [...sst.matchAll(new RegExp(`<${P}si\\b[^>]*?(?:/>|>([\\s\\S]*?)</${P}si>)`, 'g'))].map((m) => textOf(m[1] ?? '')) : [];
  const stylesPath = relOf('styles') ? targets[relOf('styles')] : null;
  const styles = stylesPath ? await readEntry(bytes, entries, stylesPath) : null;
  const dateStyle = [];
  if (styles) {
    const custom = {};
    for (const m of styles.matchAll(new RegExp(`<${P}numFmt\\b([^>]*)/?>`, 'g'))) {
      const a = attrs(m[1]);
      custom[Number(a.numFmtId)] = a.formatCode ?? '';
    }
    const xfs = new RegExp(`<${P}cellXfs\\b[^>]*>([\\s\\S]*?)</${P}cellXfs>`).exec(styles);
    if (xfs) {
      for (const m of xfs[1].matchAll(new RegExp(`<${P}xf\\b([^>]*?)(?:/>|>)`, 'g'))) {
        const id = Number(attrs(m[1]).numFmtId ?? 0);
        dateStyle.push(id in custom ? isDateFormat(custom[id]) : DATE_IDS.has(id));
      }
    }
  }

  const cache = new Map();
  async function grid(name) {
    if (cache.has(name)) return cache.get(name);
    const sheet = sheets.find((s) => s.name === name);
    const xml = await readEntry(bytes, entries, sheet.path) ?? no('missing sheet');
    const g = readSheet(xml, shared, dateStyle, date1904);
    cache.set(name, g);
    return g;
  }
  return { sheets: sheets.map((s) => s.name), grid, loaded: (name) => cache.get(name) ?? null };
}

/** A sheet as rows of text (null for an empty cell), from its first used cell to its last. */
function readSheet(xml, shared, dateStyle, date1904) {
  const data = new RegExp(`<${P}sheetData\\b[^>]*?(?:/>|>([\\s\\S]*)</${P}sheetData>)`).exec(xml);
  const body = data ? data[1] ?? '' : '';
  const cells = []; // [row, col, text]
  let row = -1; let col = -1;
  let minR = Infinity; let maxR = -1; let minC = Infinity; let maxC = -1;
  const re = new RegExp(`<${P}row\\b([^>]*?)(/?)>|<${P}c\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${P}c>)`, 'g');
  for (const m of body.matchAll(re)) {
    if (m[1] !== undefined) {
      const r = attrs(m[1]).r;
      row = r ? Number(r) - 1 : row + 1;
      col = -1;
      continue;
    }
    const a = attrs(m[3]);
    if (a.r) {
      const ref = /^([A-Za-z]+)([0-9]+)$/.exec(a.r) ?? no('cell reference');
      col = 0;
      for (const ch of ref[1].toUpperCase()) col = col * 26 + ch.charCodeAt(0) - 64;
      col -= 1;
      row = Number(ref[2]) - 1;
    } else col += 1;
    const inner = m[4] ?? '';
    const v = new RegExp(`<${P}v\\b[^>]*?(?:/>|>([\\s\\S]*?)</${P}v>)`).exec(inner);
    const vText = v ? unxml(v[1] ?? '') : null;
    const t = a.t || 'n';
    let text;
    if (t === 's') {
      if (vText === null || vText === '') continue;
      text = shared[Number(vText)] ?? no('shared string');
    } else if (t === 'inlineStr') {
      const is = new RegExp(`<${P}is\\b[^>]*?(?:/>|>([\\s\\S]*?)</${P}is>)`).exec(inner);
      if (!is) continue;
      text = textOf(is[1] ?? '');
    } else if (t === 'str') {
      if (vText === null) continue;
      text = unescapeX(vText);
    } else if (t === 'b') {
      if (vText === null || vText === '') continue;
      text = vText === '1' || vText.toLowerCase() === 'true' ? 'true' : vText === '0' || vText.toLowerCase() === 'false' ? 'false' : no('odd boolean');
    } else if (t === 'e') {
      text = null; // an error (#N/A…) reads as blank, but it is still a cell: the sheet starts or ends there
    } else if (t === 'd') {
      if (vText === null) continue;
      text = vText;
    } else if (t === 'n') {
      if (vText === null || vText === '') continue;
      if (RUST_SPECIAL.test(vText)) no('infinity or NaN in a cell');
      if (!RUST_FLOAT.test(vText)) text = vText; // not a number after all: kept as written
      else {
        const x = Number(vText);
        if (dateStyle[Number(a.s ?? 0)]) {
          text = serialText(x, date1904);
          if (text === null) continue;
        } else text = floatText(x);
      }
    } else no(`cell type ${t}`);
    cells.push([row, col, text]);
    if (row < minR) minR = row;
    if (row > maxR) maxR = row;
    if (col < minC) minC = col;
    if (col > maxC) maxC = col;
  }
  if (!cells.length) return { rows: [], width: 0 };
  const height = maxR - minR + 1;
  const width = maxC - minC + 1;
  if (height * width > MAX_CELLS) no('a very big sheet');
  const rows = Array.from({ length: height }, () => new Array(width).fill(null));
  for (const [r, c, text] of cells) rows[r - minR][c - minC] = text;
  return { rows, width };
}
