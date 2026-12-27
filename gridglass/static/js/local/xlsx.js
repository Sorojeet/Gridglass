// A small .xlsx writer for downloads made on the phone. It writes what the server's export writes
// (io._write_xlsx via Polars and XlsxWriter): one "Data" sheet holding an Excel table with filter
// buttons and banded rows, a bold frozen header, columns sized to fit, plain numbers, and dates as
// yyyy-mm-dd.
import { DAY_US, floorDiv } from './types.js';

const enc = new TextEncoder();
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';

function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/_(x[0-9A-Fa-f]{4}_)/g, '_x005F_$1') // a literal _xHHHH_ must not be read as an escape
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, (c) => `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}_`);
}
const attr = (s) => esc(s).replace(/"/g, '&quot;');

function colName(i) {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** A number for the sheet: 16 significant digits, as XlsxWriter writes ("%.16G"); huge ones in e-notation. */
const num = (x) => {
  const v = Number(x.toPrecision(16));
  const s = String(v);
  return Math.abs(v) >= 1e16 && !/[.e]/.test(s) ? v.toExponential() : s;
};
// XlsxWriter's day numbers: days since 1899-12-31, plus one after 28 Feb 1900 (Excel's 1900 leap-year bug).
const BEFORE_1970 = 25568;
function excelDay(x) {
  const serial = x + BEFORE_1970;
  return serial > 59 ? serial + 1 : serial;
}

// Styles: 2 plain, 3 date, 4 date and time, 5 decimals with a fixed number of places (after a pivot table).
function cellXml(ref, v, type, fixed) {
  const plain = type === 'decimal' && fixed ? 5 : 2;
  if (v === null || v === undefined || v === '') {
    return `<c r="${ref}" s="${type === 'date' ? 3 : type === 'datetime' ? 4 : plain}"/>`;
  }
  switch (type) {
    case 'integer': case 'decimal':
      return Number.isFinite(v) ? `<c r="${ref}" s="${plain}"><v>${num(v)}</v></c>` : `<c r="${ref}" s="${plain}"/>`;
    case 'boolean':
      return `<c r="${ref}" s="2" t="b"><v>${v ? 1 : 0}</v></c>`;
    case 'date':
      return `<c r="${ref}" s="3"><v>${excelDay(v)}</v></c>`;
    case 'datetime': {
      const days = floorDiv(v, DAY_US);
      const frac = Number(v - days * DAY_US) / 86400e6;
      return `<c r="${ref}" s="4"><v>${num(excelDay(Number(days) + frac))}</v></c>`;
    }
    default: {
      const space = /^\s|\s$/.test(v) ? ' xml:space="preserve"' : '';
      return `<c r="${ref}" s="2" t="inlineStr"><is><t${space}>${esc(v.slice(0, 32767))}</t></is></c>`;
    }
  }
}

/** Width in Excel's units, roughly as XlsxWriter's autofit measures text (Calibri 11). */
function widthOf(text) {
  let w = 0;
  for (const ch of text) w += /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿＀-｠￠-￦]/.test(ch) ? 2 : 1;
  return Math.min(255, Math.max(4, w * 1.1 + 1.6));
}
function shown(v, type) {
  if (v === null || v === undefined) return '';
  if (type === 'date') return '2026-03-05';
  if (type === 'datetime') return '2026-03-05 10:00:00';
  if (type === 'boolean') return v ? 'TRUE' : 'FALSE';
  return String(v);
}

/** An Excel table needs header names that differ in more than capital letters. */
function tableOk(t) {
  const seen = new Set();
  return t.names.every((n) => { const k = n.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}

function sheetXml(t, rows, fixed) {
  const ncol = t.names.length;
  const last = `${colName(ncol - 1)}${rows.length + 1}`;
  const widths = t.names.map((n) => widthOf(n) + 2); // room for the filter button
  const lines = [];
  lines.push(`<row r="1" spans="1:${ncol}">${t.names.map((n, c) => `<c r="${colName(c)}1" s="1" t="inlineStr"><is><t>${esc(n)}</t></is></c>`).join('')}</row>`);
  rows.forEach((r, i) => {
    const rn = i + 2;
    const cells = new Array(ncol);
    for (let c = 0; c < ncol; c += 1) {
      const v = t.columns[c][r];
      cells[c] = cellXml(`${colName(c)}${rn}`, v, t.types[c], fixed);
      if (i < 2000) widths[c] = Math.max(widths[c], widthOf(shown(v, t.types[c])));
    }
    lines.push(`<row r="${rn}" spans="1:${ncol}">${cells.join('')}</row>`);
  });
  const cols = widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w.toFixed(2)}" bestFit="1" customWidth="1"/>`).join('');
  return `${XML}<worksheet xmlns="${NS}" xmlns:r="${REL}"><dimension ref="A1:${last}"/><sheetViews><sheetView tabSelected="1" workbookViewId="0">`
    + '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft"/></sheetView></sheetViews>'
    + `<sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData>${lines.join('')}</sheetData>`
    + '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>'
    + `${tableOk(t) ? '<tableParts count="1"><tablePart r:id="rId1"/></tableParts>' : ''}</worksheet>`;
}

function tableXml(t, rows, fixed) {
  const ref = `A1:${colName(t.names.length - 1)}${Math.max(rows.length + 1, 2)}`;
  const dxf = (type) => (type === 'date' ? 1 : type === 'datetime' ? 2 : type === 'decimal' && fixed ? 3 : 0);
  return `${XML}<table xmlns="${NS}" id="1" name="Frame0" displayName="Frame0" ref="${ref}" totalsRowShown="0">`
    + `<autoFilter ref="${ref}"/><tableColumns count="${t.names.length}">`
    + t.names.map((n, c) => `<tableColumn id="${c + 1}" name="${attr(n)}" dataDxfId="${dxf(t.types[c])}"/>`).join('')
    + '</tableColumns><tableStyleInfo name="TableStyleMedium9" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/></table>';
}

const styles = (fixedFmt) => `${XML}<styleSheet xmlns="${NS}"><numFmts count="3"><numFmt numFmtId="164" formatCode="yyyy-mm-dd;@"/>`
  + `<numFmt numFmtId="165" formatCode="yyyy-mm-dd hh:mm:ss"/><numFmt numFmtId="166" formatCode="${fixedFmt}"/></numFmts>`
  + '<fonts count="2"><font><sz val="11"/><color theme="1"/>'
  + '<name val="Calibri"/><family val="2"/><scheme val="minor"/></font><font><b/><sz val="11"/><color theme="1"/><name val="Calibri"/>'
  + '<family val="2"/><scheme val="minor"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill>'
  + '<fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/>'
  + '</border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6">'
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf>'
  + '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center"/></xf>'
  + '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center"/></xf>'
  + '<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center"/></xf>'
  + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="4"><dxf/>'
  + '<dxf><numFmt numFmtId="164" formatCode="yyyy-mm-dd;@"/></dxf><dxf><numFmt numFmtId="165" formatCode="yyyy-mm-dd hh:mm:ss"/></dxf>'
  + `<dxf><numFmt numFmtId="166" formatCode="${fixedFmt}"/></dxf></dxfs>`
  + '<tableStyles count="0" defaultTableStyle="TableStyleMedium9" defaultPivotStyle="PivotStyleLight16"/></styleSheet>';

const WORKBOOK = `${XML}<workbook xmlns="${NS}" xmlns:r="${REL}"><bookViews><workbookView xWindow="240" yWindow="15" windowWidth="16095" windowHeight="9660"/></bookViews>`
  + '<sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets><calcPr calcId="124519" fullCalcOnLoad="1"/></workbook>';
const CONTENT_TYPES = `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
  + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
  + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
  + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
  + '<Override PartName="/xl/tables/table1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>'
  + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>';
const ROOT_RELS = `${XML}<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
const WORKBOOK_RELS = `${XML}<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/>`
  + `<Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`;
const SHEET_RELS = `${XML}<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${REL}/table" Target="../tables/table1.xml"/></Relationships>`;

/** The .xlsx bytes for these rows of the table. */
export async function writeXlsx(t, rows, decimals = null) {
  const table = tableOk(t);
  const fixed = decimals !== null;
  const fixedFmt = decimals ? `0.${'0'.repeat(decimals)}` : '0';
  return zip([
    ['[Content_Types].xml', CONTENT_TYPES],
    ['_rels/.rels', ROOT_RELS],
    ['xl/workbook.xml', WORKBOOK],
    ['xl/_rels/workbook.xml.rels', WORKBOOK_RELS],
    ['xl/styles.xml', styles(fixedFmt)],
    ['xl/worksheets/sheet1.xml', sheetXml(t, rows, fixed)],
    ...(table ? [['xl/worksheets/_rels/sheet1.xml.rels', SHEET_RELS], ['xl/tables/table1.xml', tableXml(t, rows, fixed)]] : []),
  ].map(([name, text]) => [name, name === '[Content_Types].xml' && !table ? text.replace(/<Override PartName="\/xl\/tables\/table1.xml"[^>]*\/>/, '') : text]));
}

// ------------------------------------------------------------------------------------------ zip

const CRC = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) c = CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function deflate(bytes) {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

/** A .zip of [name, text] entries (deflated where the phone can, stored otherwise). */
export async function zip(entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of entries) {
    const data = enc.encode(text);
    const packed = await deflate(data);
    const body = packed || data;
    const method = packed ? 8 : 0;
    const nameBytes = enc.encode(name);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
    local.setUint16(8, method, true); local.setUint16(10, 0, true); local.setUint16(12, 0x21, true);
    local.setUint32(14, crc, true); local.setUint32(18, body.length, true); local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true); local.setUint16(28, 0, true);
    parts.push(new Uint8Array(local.buffer), nameBytes, body);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true); cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, method, true); cd.setUint16(12, 0, true); cd.setUint16(14, 0x21, true);
    cd.setUint32(16, crc, true); cd.setUint32(20, body.length, true); cd.setUint32(24, data.length, true);
    cd.setUint16(28, nameBytes.length, true); cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), nameBytes);
    offset += 30 + nameBytes.length + body.length;
  }
  const cdSize = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
}
