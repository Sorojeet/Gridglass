// The separator guess: Python's csv.Sniffer (as io._sniff_separator calls it), ported line for line,
// and io._table_part, which ignores title lines above the table.
import { countChar, splitlines } from './text.js';

const TOP_ROWS = 50;
const W = '\\p{L}\\p{N}_'; // Python's \w for text

// Python's possessive `X*+` written for JavaScript: (?=(X*))\k<n> matches the same, without backtracking.
function bodyFor(name) {
  return `(?=(?<${name}>(?:\\k<quote>{2}|(?!\\k<quote>)[\\s\\S])*))\\k<${name}>`;
}

const QUOTE_RES = [
  `(?<delim>[^${W}\\n"'])(?<space> ?)(?<quote>["'])${bodyFor('b')}\\k<quote>\\k<delim>`,
  `(?:^|\\n)(?<quote>["'])${bodyFor('b')}\\k<quote>(?<delim>[^${W}\\n"'])(?<space> ?)`,
  `(?<delim>[^${W}\\n"'])(?<space> ?)(?<quote>["'])${bodyFor('b')}\\k<quote>(?:$|\\n)`,
  `(?:^|\\n)(?<quote>["'])${bodyFor('b')}\\k<quote>(?:$|\\n)`,
].map((s) => new RegExp(s, 'gmsu'));

function maxKey(counts) {
  let best = null;
  let n = -1;
  for (const [k, v] of counts) if (v > n) { best = k; n = v; }
  return best;
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\\/-]/g, '\\$&');
}

function guessQuoteAndDelimiter(data, delimiters) {
  let matches = [];
  let which = -1;
  for (let r = 0; r < QUOTE_RES.length; r += 1) {
    QUOTE_RES[r].lastIndex = 0;
    matches = [...data.matchAll(QUOTE_RES[r])];
    if (matches.length) { which = r; break; }
  }
  if (!matches.length) return ['', false, null, 0];
  const quotes = new Map();
  const delims = new Map();
  let spaces = 0;
  const hasDelim = which !== 3;
  const hasSpace = which !== 3;
  for (const m of matches) {
    const q = m.groups.quote;
    if (q) quotes.set(q, (quotes.get(q) || 0) + 1);
    if (!hasDelim) continue;
    const d = m.groups.delim;
    if (d && (delimiters === null || delimiters.includes(d))) delims.set(d, (delims.get(d) || 0) + 1);
    if (!hasSpace) continue;
    if (m.groups.space) spaces += 1;
  }
  const quotechar = maxKey(quotes);
  let delim = '';
  let skip = 0;
  if (delims.size) {
    delim = maxKey(delims);
    skip = delims.get(delim) === spaces;
    if (delim === '\n') delim = '';
  }
  let doublequote = false;
  if (delim) {
    const q = escapeRe(quotechar);
    const re = new RegExp(
      `(?:(?<=${escapeRe(delim)})|^)${delim !== ' ' ? ' *' : ''}${q}(?=(?<body>(?:${q}${q}|[^${q}])*))\\k<body>${q}(?:${escapeRe(delim)}|$)`,
      'gmu');
    doublequote = [...data.matchAll(re)].some((m) => m.groups.body.includes(quotechar + quotechar));
  }
  return [quotechar, doublequote, delim, skip];
}

function guessDelimiter(text, delimiters) {
  const data = text.split('\n').filter((l) => l);
  const ascii = [];
  for (let c = 0; c < 127; c += 1) ascii.push(String.fromCharCode(c));
  const chunkLength = Math.min(10, data.length);
  let iteration = 0;
  const charFrequency = new Map();
  const modes = new Map();
  const delims = new Map();
  let start = 0;
  let end = chunkLength;
  while (start < data.length) {
    iteration += 1;
    for (const line of data.slice(start, end)) {
      for (const ch of ascii) {
        const meta = charFrequency.get(ch) || new Map();
        const freq = countChar(line, ch);
        meta.set(freq, (meta.get(freq) || 0) + 1);
        charFrequency.set(ch, meta);
      }
    }
    for (const [ch, meta] of charFrequency) {
      const items = [...meta.entries()];
      if (items.length === 1 && items[0][0] === 0) continue;
      if (items.length > 1) {
        let best = items[0];
        for (const it of items) if (it[1] > best[1]) best = it;
        const rest = items.filter((it) => it !== best);
        modes.set(ch, [best[0], best[1] - rest.reduce((s, it) => s + it[1], 0)]);
      } else {
        modes.set(ch, items[0]);
      }
    }
    const total = Math.min(chunkLength * iteration, data.length);
    let consistency = 1.0;
    const threshold = 0.9;
    while (delims.size === 0 && consistency >= threshold) {
      for (const [k, v] of modes) {
        if (v[0] > 0 && v[1] > 0 && v[1] / total >= consistency && (delimiters === null || delimiters.includes(k))) {
          delims.set(k, v);
        }
      }
      consistency -= 0.01;
    }
    if (delims.size === 1) return [...delims.keys()][0];
    start = end;
    end += chunkLength;
  }
  if (!delims.size) return '';
  if (delims.size > 1) {
    for (const d of [',', '\t', ';', ' ', ':']) if (delims.has(d)) return d;
  }
  const items = [...delims.entries()].map(([k, v]) => [v, k]);
  items.sort((a, b) => (a[0][0] - b[0][0]) || (a[0][1] - b[0][1]) || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  return items[items.length - 1][1];
}

/** csv.Sniffer().sniff(sample, delimiters).delimiter, or null when Python would raise csv.Error. */
export function sniffDelimiter(sample, delimiters = ',;\t|') {
  const text = sample.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const list = [...delimiters];
  let delim = guessQuoteAndDelimiter(text, list)[2];
  if (!delim) delim = guessDelimiter(text, list);
  return delim || null;
}

/** io._table_part */
export function tablePart(sample) {
  const lines = splitlines(sample);
  if (lines.length < 4) return sample;
  const marks = (line) => Math.max(...[',', ';', '\t', '|'].map((c) => countChar(line, c)));
  const widest = Math.max(...lines.slice(0, TOP_ROWS).map(marks));
  let begin = 0;
  for (let i = 0; i < lines.length; i += 1) {
    if (widest && marks(lines[i]) * 2 >= widest) { begin = i; break; }
  }
  return lines.slice(begin).join('\n');
}

/** io._sniff_separator(io._table_part(sample)) */
export function sniffSeparator(sample) {
  return sniffDelimiter(tablePart(sample)) || ',';
}
