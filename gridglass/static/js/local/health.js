// The data check on the phone: engine/health.py's counts and messages for a table (after its steps).
import { strip } from './text.js';
import { compare, key } from './table.js';
import { NUM_FLOAT, numberText, plainNumber } from './types.js';
import { range, rowKeys, rowsOf } from './frame.js';

const NUMBERS_SHARE = 0.8;
const EXAMPLES = 3;
const fmt = (n) => n.toLocaleString('en-US');

function names(cols) {
  const quoted = cols.slice(0, 4).map((c) => `‘${c}’`);
  const more = cols.length - 4;
  const text = quoted.slice(0, -1).join(', ') + (quoted.length > 1 ? ' and ' : '') + quoted[quoted.length - 1];
  return text + (more > 0 ? ` and ${more} more` : '');
}

/** health.check */
export function check(t) {
  const n = rowsOf(t);
  if (!t.names.length) return { rows: 0, columns: [], issues: [] };
  const text = t.types.map((x) => x === 'text');
  const blankOf = t.columns.map((c, i) => c.map((v) => v === null || (text[i] && strip(v) === '')));
  const blankRow = range(n).map((r) => blankOf.every((b) => b[r]));
  const unique = new Set(rowKeys(t, t.names)).size;
  const columns = []; const issues = [];
  const spaces = []; const empty = []; const gaps = [];
  t.names.forEach((c, i) => {
    const vals = t.columns[i];
    const blank = blankOf[i];
    const blanks = blank.filter(Boolean).length;
    const filledVals = vals.filter((v) => v !== null);
    columns.push({ name: c, type: t.types[i], blanks, distinct: new Set(filledVals.map(key)).size });
    if (n && blanks === n) { empty.push(c); return; }
    const gap = range(n).filter((r) => blank[r] && !blankRow[r]).length;
    if (gap) gaps.push([c, gap]);
    if (!text[i]) return;
    const sp = range(n).filter((r) => !blank[r] && (vals[r] !== strip(vals[r]) || vals[r].includes('  '))).length;
    if (sp) spaces.push([c, sp]);
    const distinct = new Set(filledVals).size;
    const folded = new Set(filledVals.map((v) => strip(v).toLowerCase())).size;
    if (distinct - folded > 0) {
      issues.push({
        kind: 'variants', column: c, count: distinct - folded,
        message: `‘${c}’ has the same value written in different ways, such as different capitals or spaces.`,
        examples: variantExamples(filledVals),
        fix: { tool: 'change_case' },
      });
    }
    const isNumber = (v) => NUM_FLOAT.test(plainNumber(numberText(strip(v))));
    const filled = n - blanks;
    const numbers = range(n).filter((r) => !blank[r] && isNumber(vals[r])).length;
    if (filled && numbers < filled && numbers / filled >= NUMBERS_SHARE) {
      const others = [...new Set(range(n).filter((r) => !blank[r] && !isNumber(vals[r])).map((r) => vals[r]))].slice(0, EXAMPLES);
      const k = filled - numbers;
      issues.push({
        kind: 'numbers_as_text', column: c, count: k,
        message: `‘${c}’ is almost all numbers, but ${fmt(k)} ${k === 1 ? 'cell keeps' : 'cells keep'} it as text, so it can't be added up.`,
        examples: others,
        fix: { tool: 'replace_values' },
      });
    }
  });
  const dupes = n - unique;
  if (dupes) {
    issues.unshift({ kind: 'duplicates', count: dupes,
      message: `${fmt(dupes)} ${dupes === 1 ? 'row is an exact copy' : 'rows are exact copies'} of another row.`,
      fix: { step: { op: 'remove_duplicates' }, label: 'Remove copies' } });
  }
  const blankRows = blankRow.filter(Boolean).length;
  if (blankRows) {
    issues.unshift({ kind: 'blank_rows', count: blankRows,
      message: `${fmt(blankRows)} ${blankRows === 1 ? 'row is' : 'rows are'} completely blank.`,
      fix: { step: { op: 'remove_blank_rows', when: 'all_blank' }, label: 'Remove blank rows' } });
  }
  if (empty.length && empty.length < t.names.length) {
    const one = empty.length === 1;
    issues.unshift({ kind: 'empty_columns', columns: empty, count: empty.length,
      message: `${names(empty)} ${one ? 'has' : 'have'} nothing in ${one ? 'it' : 'them'}.`,
      fix: { step: { op: 'remove_columns', columns: empty }, label: `Remove ${one ? 'it' : 'them'}` } });
  }
  if (spaces.length) {
    const cols = spaces.map(([c]) => c);
    const total = spaces.reduce((s, [, k]) => s + k, 0);
    issues.push({ kind: 'spaces', columns: cols, count: total,
      message: `${fmt(total)} ${total === 1 ? 'cell has' : 'cells have'} extra spaces, in ${names(cols)}. `
        + "Spaces you can't see stop filters and lookups from matching.",
      fix: { step: { op: 'trim', columns: cols, collapse_spaces: true }, label: 'Trim spaces' } });
  }
  if (gaps.length) {
    const cols = gaps.map(([c]) => c);
    const total = gaps.reduce((s, [, k]) => s + k, 0);
    issues.push({ kind: 'blanks', columns: cols, count: total,
      message: `${fmt(total)} blank ${total === 1 ? 'cell' : 'cells'} in ${names(cols)}. `
        + 'Fill them in, or remove the rows that are missing something important.',
      fix: { tool: 'fill_blanks' } });
  }
  return { rows: n, columns, issues };
}

/** health._variant_examples: groups of spellings differing only by capitals or spaces, biggest first (ties A–Z). */
function variantExamples(values) {
  const groups = new Map();
  for (const v of new Set(values)) {
    const k = strip(v).toLowerCase();
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(v);
  }
  return [...groups.entries()].filter(([, vs]) => vs.length > 1)
    .sort(([ka, a], [kb, b]) => b.length - a.length || compare(ka, kb, 'text'))
    .slice(0, EXAMPLES)
    .map(([, vs]) => vs.sort((x, y) => compare(x, y, 'text')).slice(0, 4));
}
