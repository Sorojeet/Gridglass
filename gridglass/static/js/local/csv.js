// The two CSV readers the server uses: Python's csv.reader for the first rows (choosing the header row)
// and Polars' scan_csv for the whole file. They differ in small ways, so each is copied as it is.
import { Unsupported } from './text.js';

/** Python's csv.reader (excel dialect, any delimiter) over text read with newline="": a list of rows. */
export function pyReadRows(text, delimiter, limit = Infinity) {
  const rows = [];
  // StringIO(newline="") yields lines ending in \n, \r\n or \r.
  const lines = text.match(/[^\r\n]*(?:\r\n|\r|\n|$)/g).filter((l, i, all) => l !== '' || i < all.length - 1);
  let li = 0;
  let fields = [];
  let field = '';
  let fieldLen = 0;
  const START_RECORD = 0; const START_FIELD = 1; const IN_FIELD = 2; const IN_QUOTED = 3; const QUOTE_IN_QUOTED = 4;
  const EAT_CRNL = 5;
  let state = START_RECORD;
  const save = () => { fields.push(field); field = ''; fieldLen = 0; };
  const add = (c) => { field += c; fieldLen += 1; };
  const EOL = null;
  const step = (c) => {
    switch (state) {
      case START_RECORD:
        if (c === EOL) return;
        if (c === '\n' || c === '\r') { state = EAT_CRNL; return; }
        state = START_FIELD;
      // fall through
      case START_FIELD:
        if (c === '\n' || c === '\r' || c === EOL) { save(); state = c === EOL ? START_RECORD : EAT_CRNL; } else if (c === '"') state = IN_QUOTED;
        else if (c === delimiter) save();
        else { add(c); state = IN_FIELD; }
        return;
      case IN_FIELD:
        if (c === '\n' || c === '\r' || c === EOL) { save(); state = c === EOL ? START_RECORD : EAT_CRNL; } else if (c === delimiter) { save(); state = START_FIELD; } else add(c);
        return;
      case IN_QUOTED:
        if (c === EOL) return;
        if (c === '"') state = QUOTE_IN_QUOTED;
        else add(c);
        return;
      case QUOTE_IN_QUOTED:
        if (c === '"') { add(c); state = IN_QUOTED; } else if (c === delimiter) { save(); state = START_FIELD; } else if (c === '\n' || c === '\r' || c === EOL) { save(); state = c === EOL ? START_RECORD : EAT_CRNL; } else { add(c); state = IN_FIELD; }
        return;
      case EAT_CRNL:
        if (c === '\n' || c === '\r') return;
        if (c === EOL) { state = START_RECORD; return; }
        throw new Unsupported('new-line character seen in unquoted field');
      default:
    }
  };
  while (rows.length < limit) {
    fields = [];
    let ended = false;
    do {
      if (li >= lines.length) {
        if (fieldLen !== 0 || state === IN_QUOTED) save();
        ended = true;
        break;
      }
      const line = lines[li];
      li += 1;
      for (const c of line) {
        if (c === '\0') throw new Unsupported('line contains NUL');
        step(c);
      }
      step(EOL);
    } while (state !== START_RECORD);
    if (ended && !fields.length) break;
    rows.push(fields);
    if (ended) break;
  }
  return rows;
}

/**
 * Polars scan_csv(separator, has_header, skip_rows, infer_schema=False, truncate_ragged_lines=True):
 * every value as text, blank (unquoted, empty) fields as null.
 * Returns { names, columns } with one array of values per column.
 */
export function polarsRead(text, sep, hasHeader, skipRows) {
  let pos = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const n = text.length;
  // Polars ignores empty lines at the very start of the file (before counting skip_rows).
  for (;;) {
    if (text[pos] === '\n') pos += 1;
    else if (text[pos] === '\r' && text[pos + 1] === '\n') pos += 2;
    else break;
  }

  // One record: an array of fields (null = blank), or undefined at the end of the text.
  // In a header, Polars keeps a doubled quote doubled: "he said ""hi""" names a column he said ""hi"".
  const record = (isHeader = false) => {
    if (pos >= n) return undefined;
    const fields = [];
    for (;;) {
      if (text[pos] === '"') {
        let value = '';
        let i = pos + 1;
        for (;;) {
          const q = text.indexOf('"', i);
          if (q === -1) throw new Unsupported('unterminated quote');
          value += text.slice(i, q);
          if (text[q + 1] === '"') { value += isHeader ? '""' : '"'; i = q + 2; continue; }
          i = q + 1;
          break;
        }
        const after = text[i];
        if (after === sep) { fields.push(value); pos = i + 1; continue; }
        if (after === undefined) { fields.push(value); pos = n; return fields; }
        if (after === '\n') { fields.push(value); pos = i + 1; return fields; }
        if (after === '\r' && (text[i + 1] === '\n' || i + 1 >= n)) { fields.push(value); pos = i + (i + 1 >= n ? 1 : 2); return fields; }
        throw new Unsupported('text after a closing quote');
      }
      let i = pos;
      while (i < n && text[i] !== sep && text[i] !== '\n') i += 1;
      let end = i;
      if (i < n && text[i] === '\n' && end > pos && text[end - 1] === '\r') end -= 1;
      else if (i >= n && end > pos && text[end - 1] === '\r') end -= 1;
      const value = text.slice(pos, end);
      fields.push(value === '' ? null : value);
      if (i >= n) { pos = n; return fields; }
      pos = i + 1;
      if (text[i] === '\n') return fields;
    }
  };

  for (let k = 0; k < skipRows; k += 1) {
    if (record() === undefined) throw new Unsupported('empty CSV');
  }
  let names;
  let first = null;
  if (hasHeader) {
    const header = record(true);
    if (header === undefined) throw new Unsupported('empty CSV');
    names = header.map((h) => h ?? '');
  } else {
    first = record();
    if (first === undefined) throw new Unsupported('empty CSV');
    names = first.map((_, i) => `column_${i + 1}`);
  }
  // Polars renames repeated headers: a, a -> a, a_duplicated_0 (io._clean_names turns them back).
  const seen = new Map();
  names = names.map((name) => {
    if (!seen.has(name)) { seen.set(name, 0); return name; }
    const k = seen.get(name);
    seen.set(name, k + 1);
    return `${name}_duplicated_${k}`;
  });
  const width = names.length;
  const columns = names.map(() => []);
  const push = (fields) => {
    for (let c = 0; c < width; c += 1) columns[c].push(c < fields.length ? fields[c] : null);
  };
  if (first) push(first);
  for (let r = record(); r !== undefined; r = record()) push(r);
  return { names, columns };
}
