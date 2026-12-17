// Reading an uploaded CSV/TSV the way the server does (io.detect_format, io.ingest, io.top_rows).
import { pyReadRows, polarsRead } from './csv.js';
import { sniffSeparator } from './sniff.js';
import { inferTypes } from './types.js';
import { Unsupported, decodeText, pyStrip, utf8Length, utf8Prefix } from './text.js';

const SAMPLE = 64 * 1024;
const HEADER_SCAN_ROWS = 30;
const TOP_ROWS = 50;
const NUMBERISH = /^[\s₹$€£¥%+\-().,:/0-9]*$/u;
const DUPLICATED = /^(.*)_duplicated_\d+$/; // no "s" flag: like Python, "." stops at a line break

/** A problem with the file itself; the message is the server's own (code "bad_file"). */
export class IngestError extends Error {
  constructor(message) {
    super(message);
    this.code = 'bad_file';
  }
}

/** The formats the phone reads itself. Everything else goes to the server. */
export function localFormat(filename) {
  const ext = (filename.match(/\.([^./\\]+)$/) || [])[1]?.toLowerCase() || '';
  return { csv: 'csv', txt: 'csv', tsv: 'tsv' }[ext] || null;
}

/** io.detect_format for CSV/TSV. */
export function checkText(bytes) {
  const head = bytes.subarray(0, SAMPLE);
  let blank = true;
  for (const b of head) if (![0x20, 0x09, 0x0a, 0x0d, 0x0b, 0x0c].includes(b)) { blank = false; break; }
  if (blank) throw new IngestError('This file is empty.');
  const zip = head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
  const ole = head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0;
  if (zip || ole || head.includes(0)) {
    throw new IngestError('This file looks like a binary file, not text. Is it a spreadsheet with the wrong file extension?');
  }
}

/** io._text_top: the separator and the first `n` rows (Python's csv reader). */
export function textTop(text, fmt, n) {
  const limit = SAMPLE * 4;
  const full = utf8Length(text) < limit;
  let sample = (full ? text : utf8Prefix(text, limit)).replace(/^\ufeff+/, '');
  const sep = fmt === 'tsv' ? '\t' : sniffSeparator(sample);
  if (!full) sample = sample.slice(0, sample.lastIndexOf('\n') + 1);
  return { sep, rows: pyReadRows(sample, sep, n) };
}

/** io.find_header_row */
export function findHeaderRow(rows) {
  const filled = rows.map((row) => row.map((v) => (v === null || v === undefined ? '' : pyStrip(String(v)))).filter((v) => v));
  const width = Math.max(0, ...filled.map((c) => c.length));
  if (width === 0) return 0;
  const need = Math.max(Math.min(2, width), Math.ceil(width / 2));
  for (let i = 0; i < Math.min(filled.length, HEADER_SCAN_ROWS); i += 1) {
    const cells = filled[i];
    if (cells.length < need) continue;
    const below = filled.slice(i + 1).find((c) => c.length)?.length || 0;
    if (cells.length * 4 < below * 3) continue;
    const words = cells.filter((c) => !NUMBERISH.test(c)).length;
    if (words * 2 >= cells.length) return i;
  }
  return 0;
}

/** io._clean_names */
export function cleanNames(names) {
  const used = new Set();
  return names.map((raw, i) => {
    let base = pyStrip(String(raw).replace(/^\ufeff+/, ''));
    const m = DUPLICATED.exec(base);
    if (m) base = pyStrip(m[1]);
    if (!base || base.startsWith('__UNNAMED__')) base = `Column ${i + 1}`;
    let name = base;
    for (let k = 2; used.has(name); k += 1) name = `${base} (${k})`;
    used.add(name);
    return name;
  });
}

function resolveHeader(header, top) {
  if (header === 'auto') return findHeaderRow(top);
  if (header === null) return null;
  if (!Number.isInteger(header) || header < 0) throw new IngestError('Choose the row that holds the headers.');
  if (header >= top.length) throw new IngestError(`This file has fewer than ${header + 1} rows at the top to choose from.`);
  return header;
}

/**
 * io.ingest for CSV/TSV: { table, headerRow }. `header` is 'auto', null (no header row) or a row number.
 * Throws IngestError for a bad file (same message as the server) or Unsupported when unsure.
 */
export function ingestText(bytes, fmt, header = 'auto') {
  checkText(bytes);
  const text = decodeText(bytes);
  const { sep, rows: top } = textTop(text, fmt, TOP_ROWS);
  const headerRow = resolveHeader(header, top);
  const raw = polarsRead(text, sep, headerRow !== null, headerRow || 0);
  const names = cleanNames(headerRow !== null ? raw.names : raw.names.map(() => ''));
  if (!names.length) throw new IngestError('This file has no columns.');
  const table = inferTypes({ names, types: names.map(() => 'text'), columns: raw.columns });
  return { table, headerRow, sep };
}

/** io.top_rows: the first rows exactly as in the file, blanks as null. */
export function topRows(bytes, fmt, n = 20) {
  const text = decodeText(bytes);
  const rows = textTop(text, fmt, n).rows;
  return rows.slice(0, n).map((row) => row.map((v) => (v === null || !pyStrip(String(v)) ? null : String(v))));
}

export { Unsupported };
