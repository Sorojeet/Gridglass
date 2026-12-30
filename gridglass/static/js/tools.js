// Tool catalogue: what each tool is called, which options it asks for, and how those options
// become an API step. The server validates every step, so these are UI hints, not the rules.

export const CATS = {
  query: 'Query',
  clean: 'Clean',
  shape: 'Shape',
  combine: 'Combine',
  summarize: 'Summarize',
  convert: 'Convert',
};

const P = {
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 4H6a2 2 0 0 0-2 2v10"/>',
  trim: '<path d="M4 12h16M4 12l3-3M4 12l3 3M20 12l-3-3M20 12l-3 3"/>',
  case: '<path d="M3 18 7 6l4 12M4.5 14h5M14 18v-4.5a2.75 2.75 0 0 1 5.5 0V18M14 15.5h5.5"/>',
  replace: '<path d="M4 7h11l-3-3M20 17H9l3 3"/>',
  fill: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  blankrows: '<rect x="4" y="4" width="16" height="5" rx="1.5"/><rect x="4" y="15" width="16" height="5" rx="1.5"/><path d="M9 12h6"/>',
  removecols: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M12 4v16M15 10l4 4M19 10l-4 4"/>',
  keepcols: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9.5 4v16M14.5 4v16"/>',
  rename: '<path d="M4 20h4L19 9l-4-4L4 16v4zM13 7l4 4"/>',
  filter: '<path d="M4 5h16l-6 8v6l-4-2v-4L4 5z"/>',
  sort: '<path d="M7 4v16M4 17l3 3 3-3M13 6h7M13 12h5M13 18h3"/>',
  query: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18M9 9v11"/><circle cx="15.5" cy="14.5" r="2.3"/><path d="m17.2 16.2 1.8 1.8"/>',
  keeprows: '<path d="M4 6h16M4 10.5h16M4 15h9M4 19.5h5"/>',
  type: '<path d="M5 7V5h14v2M12 5v14M9 19h6"/>',
  split: '<rect x="3" y="6" width="7" height="12" rx="2"/><rect x="14" y="6" width="7" height="12" rx="2"/>',
  addcol: '<rect x="3" y="4" width="11" height="16" rx="2"/><path d="M19 9v6M16 12h6"/>',
  group: '<path d="M5 20V10M12 20V4M19 20v-7"/>',
  pivot: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 9.5h16M9.5 4v16"/>',
  chart: '<path d="M4 20h16"/><rect x="5.5" y="11" width="3" height="6" rx="1"/><rect x="10.5" y="6" width="3" height="11" rx="1"/><rect x="15.5" y="13" width="3" height="4" rx="1"/>',
  unpivot: '<path d="M6 4v16h14M10 8h8M10 12h8M10 16h8"/>',
  convert: '<path d="M4 8h13l-3-3M20 16H7l3 3"/>',
  newtable: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 10h18M9 10v10"/><path d="M14 15h4M16 13v4"/>',
  update: '<path d="M4 6h10M4 12h7M4 18h6"/><path d="m14.5 19.5.6-2.9 5-5a1.5 1.5 0 0 1 2.2 2.2l-5 5z"/>',
  edittable: '<path d="M11 20H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v4"/><path d="M3 10h18M9 10v10"/><path d="m14.5 20.5.5-2.6 4.6-4.6a1.4 1.4 0 0 1 2 2L17 19.9z"/>',
  merge: '<circle cx="9" cy="12" r="6"/><circle cx="15" cy="12" r="6"/>',
  stack: '<rect x="4" y="3" width="16" height="7" rx="2"/><rect x="4" y="14" width="16" height="7" rx="2"/><path d="M12 10v4"/>',
  pages: '<rect x="8" y="3" width="12" height="15" rx="2"/><path d="M5 7v12a2 2 0 0 0 2 2h9"/><path d="M11 8h6M11 12h6"/>',
};

export const icon = (name, cls = '') =>
  `<svg class="ico ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] ?? name}</svg>`;

export const UI = {
  star: '<path d="M12 3.8l2.5 5.1 5.6.8-4.1 3.9 1 5.6L12 16.5l-5 2.7 1-5.6-4.1-3.9 5.6-.8z"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.4a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.1-2.4 3.6M12 17.2v.1"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  home: '<path d="M4 11.5 12 4.5l8 7"/><path d="M6.5 9.8V19a1 1 0 0 0 1 1H10v-5.5h4V20h2.5a1 1 0 0 0 1-1V9.8"/>',
  recipe: '<path d="M6 3h12v18l-6-4-6 4z"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
  download: '<path d="M12 4v12M7 11l5 5 5-5M4 20h16"/>',
  share: '<path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M16 6l-4-4-4 4M12 2v13"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5z"/><path d="M14 3v5h5"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  sample: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 10h16M10 4v16"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 4H6a2 2 0 0 0-2 2v10"/>',
  expand: '<path d="M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5"/>',
  pin: '<path d="M9 4h6l-1 6 3 3.5H7L10 10zM12 13.5V20"/>',
  stats: '<path d="M5 20v-7M12 20V4M19 20v-11"/>',
  edit: '<path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17z"/><path d="m14 8 3 3"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16.5v.5"/>',
};

// ----------------------------------------------------------------------------- option labels

export const OPERATORS = [
  ['equals', 'is'], ['not_equals', 'is not'], ['contains', 'contains'], ['not_contains', "doesn't contain"],
  ['starts_with', 'starts with'], ['ends_with', 'ends with'], ['greater_than', 'is more than'],
  ['greater_or_equal', 'is at least'], ['less_than', 'is less than'], ['less_or_equal', 'is at most'],
  ['is_blank', 'is blank'], ['not_blank', 'is not blank'], ['in_list', 'is one of'],
];
export const NO_VALUE_OPS = new Set(['is_blank', 'not_blank']);

export const AGG_FUNCS = [
  ['sum', 'Sum'], ['average', 'Average'], ['count_rows', 'Count rows'], ['count', 'Count values'],
  ['count_distinct', 'Count unique'], ['min', 'Smallest'], ['max', 'Largest'], ['median', 'Median'],
  ['first', 'First'], ['last', 'Last'],
];

/** A value's column name in the result, as the server names it: "Sum of Amount", "Count". */
const AGG_TITLE = { sum: 'Sum of', average: 'Average of', min: 'Min of', max: 'Max of', median: 'Median of', count: 'Count of',
  count_distinct: 'Distinct', first: 'First', last: 'Last' };
export const aggName = (a) => (a.func === 'count_rows' ? 'Count' : `${AGG_TITLE[a.func]} ${a.column}`);

/** Pivot "Sort" choice ('rows:asc', 'v0:desc') → sort_by / descending. */
function pivotSort(d) {
  const [what, dir] = (d.sort || '').split(':');
  if (!what) return {};
  const i = Number(what.slice(1));
  if (what !== 'rows' && !d.aggs[i]) return {};
  return { sort_by: what === 'rows' ? 'rows' : aggName(d.aggs[i]), descending: dir === 'desc' };
}

export const TYPES = [
  ['text', 'Text'], ['integer', 'Whole number'], ['decimal', 'Decimal number'],
  ['boolean', 'True / false'], ['date', 'Date'], ['datetime', 'Date & time'],
];

export const JOINS = [
  ['left', 'All rows here + matches (lookup)'],
  ['inner', 'Only rows that match in both'],
  ['full', 'All rows from both files'],
  ['right', 'All rows from the second file'],
  ['anti', 'Only rows with no match'],
  ['semi', 'Only rows that have a match (no new columns)'],
];

const DELIMS = [[',', 'Comma ,'], [' ', 'Space'], [';', 'Semicolon ;'], ['-', 'Dash -'], ['/', 'Slash /'],
  ['|', 'Bar |'], ['custom', 'Something else']];

const TOTALS = ['running_total', 'rank', 'percent'];
/** Form rows -> API conditions: "is one of" takes a comma list, "is blank" takes no value. */
const conditionsOut = (rows) => rows.map((c) => ({
  column: c.column, operator: c.operator,
  ...(NO_VALUE_OPS.has(c.operator) ? {} : {
    value: c.operator === 'in_list' ? String(c.value).split(',').map((x) => x.trim()).filter(Boolean) : c.value,
  }),
}));
/** "100, 500, 1,00,000" -> ['100', '500', '1,00,000']: with ", " or ";" those split (so Indian-style
 *  numbers keep their commas); "100,500,1000" with no spaces splits on every comma. */
export const splitList = (text) => {
  const t = String(text ?? '').trim();
  if (!t) return [];
  return (/;|,\s/.test(t) ? t.split(/\s*;\s*|,\s+/) : t.split(',')).map((x) => x.trim()).filter(Boolean);
};
const n = (x) => Number(x).toLocaleString('en-IN');
const plural = (k, word) => `${n(k)} ${word}${k === 1 ? '' : 's'}`;
const first = (cols, type) => (cols.find((c) => !type || c.type === type) ?? cols[0])?.name ?? '';
/** The first column of one of these types, or '' when there is none (no falling back to some other column). */
const firstOf = (cols, ...types) => types.map((t) => cols.find((c) => c.type === t)).find(Boolean)?.name ?? '';

// ----------------------------------------------------------------------------- tools
// field types: columns (multi), column (single), choice, select, text, number, toggle,
//              conditions, aggs, sortkeys, types, rename.  `show(d)` hides a field.

/** Add column → Part of a text: like a spreadsheet's LEFT, RIGHT, MID, TEXTBEFORE, TEXTAFTER, LEN and FIND. */
const TEXT_FUNCS = [['before', 'Text before… (INV-001 → INV)'], ['after', 'Text after… (INV-001 → 001)'],
  ['between', 'Text between… (Rao (Pune) → Pune)'], ['first', 'First characters'], ['last', 'Last characters'],
  ['middle', 'Characters from the middle'], ['word', 'A word (1st, 2nd, last…)'], ['length', 'Length (number of characters)'],
  ['find', 'Position of… (where it starts)'], ['pad', 'Pad to a length (7 → 00007)']];
const FIND_FUNCS = ['before', 'after', 'between', 'find'];

export const TOOLS = [
  {
    op: 'remove_duplicates', cat: 'clean', icon: 'copy', label: 'Remove duplicates',
    desc: 'Find and drop repeated rows', keywords: 'dedupe unique repeated same',
    intro: "We'll find repeated rows, show you what's left, and give you a clean file back.",
    verb: 'Remove duplicates',
    fields: [
      { key: 'columns', type: 'columns', label: 'A row is a duplicate when', optional: true,
        allLabel: 'All columns match', someLabel: 'Chosen columns match', default: null },
      { key: 'action', type: 'choice', label: 'What to do with them', default: 'remove',
        options: [['remove', 'Remove'], ['show', 'Show only them'], ['mark', 'Mark them']] },
      { key: 'keep', type: 'choice', label: 'Which copy is the original', default: 'first',
        options: [['first', 'First one'], ['last', 'Last one']], show: (d) => d.action !== 'show' },
      { key: 'mark_column', type: 'text', label: 'Name of the new column', default: 'Duplicate',
        show: (d) => d.action === 'mark' },
    ],
    build: (d) => ({
      columns: d.columns, keep: d.keep, action: d.action,
      ...(d.action === 'mark' ? { mark_column: d.mark_column.trim() || 'Duplicate' } : {}),
    }),
    ready: (d) => (d.action === 'mark' && !d.mark_column.trim() ? 'Name the new column.' : null),
    done: (b, a, s) => (s?.action === 'show' ? (a ? `${plural(a, 'repeated row')} found` : 'No duplicates found')
      : s?.action === 'mark' ? 'Duplicates marked'
        : b > a ? `${plural(b - a, 'duplicate row')} removed` : 'No duplicates found'),
  },
  {
    op: 'trim', cat: 'clean', icon: 'trim', label: 'Trim spaces',
    desc: 'Strip extra spaces from text', keywords: 'whitespace clean spaces strip',
    intro: 'Removes spaces before and after text, which often break matching and lookups.',
    verb: 'Trim spaces',
    fields: [
      { key: 'columns', type: 'columns', label: 'Columns', optional: true, filter: 'text',
        allLabel: 'All text columns', default: null },
      { key: 'collapse_spaces', type: 'toggle', label: 'Also turn double spaces inside text into one', default: true },
    ],
    build: (d) => ({ columns: d.columns, collapse_spaces: d.collapse_spaces }),
  },
  {
    op: 'change_case', cat: 'clean', icon: 'case', label: 'Change case',
    desc: 'UPPER, lower or Title Case', keywords: 'capital uppercase lowercase proper',
    intro: 'Make text consistent: all capitals, all small letters, or Each Word Capitalised.',
    verb: 'Change case',
    fields: [
      { key: 'columns', type: 'columns', label: 'Columns', filter: 'text', default: [] },
      { key: 'case', type: 'choice', label: 'Change to', default: 'title',
        options: [['upper', 'UPPER'], ['lower', 'lower'], ['title', 'Title']] },
    ],
    build: (d) => ({ columns: d.columns, case: d.case }),
  },
  {
    op: 'replace_values', cat: 'clean', icon: 'replace', label: 'Replace values',
    desc: 'Find and replace in columns', keywords: 'find substitute swap',
    intro: 'Swap one value for another, or clean up text: remove special characters, keep only numbers and more.',
    verb: 'Replace',
    fields: [
      { key: 'action', type: 'choice', label: 'I want to', default: 'replace',
        options: [['replace', 'Find & replace'], ['clean', 'Clean up text']] },
      { key: 'columns', type: 'columns', label: 'Columns', default: [] },
      { key: 'find', type: 'text', label: 'Find', placeholder: 'e.g. N/A', default: '', show: (d) => d.action === 'replace' },
      { key: 'replace', type: 'text', label: 'Replace with', placeholder: 'leave empty to clear it', default: '',
        show: (d) => d.action === 'replace' },
      { key: 'match', type: 'choice', label: 'Match', default: 'whole',
        options: [['whole', 'Whole cell'], ['part', 'Part of the text']], show: (d) => d.action === 'replace' },
      { key: 'case_sensitive', type: 'toggle', label: 'Match capital letters exactly', default: false,
        show: (d) => d.action === 'replace' },
      { key: 'clean', type: 'select', label: 'Clean up', default: 'special', show: (d) => d.action === 'clean',
        options: [['special', 'Remove special characters (₹ , . - ! …)'], ['digits', 'Keep only digits'],
          ['letters', 'Keep only letters'], ['email_domain', 'Email address → its domain'],
          ['first_word', 'Keep the first word'], ['last_word', 'Keep the last word']] },
    ],
    build: (d) => (d.action === 'clean' ? { columns: d.columns, action: 'clean', clean: d.clean }
      : { columns: d.columns, find: d.find, replace: d.replace, match: d.match, case_sensitive: d.case_sensitive }),
    ready: (d) => (!d.columns.length ? 'Choose the columns.' : d.action === 'replace' && !d.find ? 'Type what to find.' : null),
  },
  {
    op: 'fill_blanks', cat: 'clean', icon: 'fill', label: 'Fill blanks',
    desc: 'Fill empty cells or copy down', keywords: 'empty missing null fill down',
    intro: 'Put a value into empty cells, or copy the value from the row above.',
    verb: 'Fill blanks',
    fields: [
      { key: 'columns', type: 'columns', label: 'Columns', optional: true, default: null },
      { key: 'method', type: 'choice', label: 'Fill with', default: 'value',
        options: [['value', 'A value'], ['down', 'Row above'], ['up', 'Row below']] },
      { key: 'value', type: 'text', label: 'Value', placeholder: 'e.g. 0 or Unknown', default: '',
        show: (d) => d.method === 'value' },
    ],
    build: (d) => ({ columns: d.columns, method: d.method, value: d.method === 'value' ? d.value : undefined }),
    ready: (d) => (d.method === 'value' && !d.value ? 'Type a value to fill the blanks with.' : null),
  },
  {
    op: 'remove_blank_rows', cat: 'clean', icon: 'blankrows', label: 'Remove blank rows',
    desc: 'Drop empty or incomplete rows', keywords: 'empty rows delete',
    intro: 'Get rid of empty rows — or rows missing something important.',
    verb: 'Remove blank rows',
    fields: [
      { key: 'when', type: 'choice', label: 'Remove a row when', default: 'all_blank',
        options: [['all_blank', 'Every cell is blank'], ['any_blank', 'Any cell is blank']] },
      { key: 'columns', type: 'columns', label: 'Look at', optional: true, default: null },
    ],
    build: (d) => ({ columns: d.columns, when: d.when }),
    done: (b, a) => (b > a ? `${plural(b - a, 'blank row')} removed` : 'No blank rows found'),
  },
  {
    op: 'select_rows', cat: 'query', icon: 'query', label: 'View data',
    desc: 'Pick columns, where, sort, top or bottom N', keywords: 'view see look browse show select query sql where top bottom limit columns rows records',
    intro: 'Look at your data the way an SQL SELECT does: choose the columns, add Where conditions, sort, and take the top or bottom rows. Up to 1,000 rows show at once.',
    verb: 'Keep this view',
    bigPreview: true, // shows up to config.page_rows rows
    fields: [
      { key: 'columns', type: 'columns', label: 'Show columns', optional: true, ordered: true, default: null,
        allLabel: 'All columns', someLabel: 'Choose columns' },
      { key: 'conditions', type: 'conditions', label: 'Where', optional: true, default: [],
        emptyHint: 'Every row. Add a condition to show only some.' },
      { key: 'match', type: 'choice', label: 'Rows must match', default: 'all',
        options: [['all', 'All conditions'], ['any', 'Any condition']], show: (d) => d.conditions.length > 1 },
      { key: 'order_by', type: 'column', label: 'Sort by', optional: true, emptyLabel: 'Keep the file’s order', default: '' },
      { key: 'order', type: 'choice', label: 'Order', default: 'asc', show: (d) => !!d.order_by,
        options: [['asc', 'Smallest / A first'], ['desc', 'Largest / Z first']] },
      { key: 'take', type: 'choice', label: 'Rows', default: 'all',
        options: [['all', 'All rows'], ['top', 'Top N'], ['bottom', 'Bottom N']] },
      { key: 'count', type: 'number', label: 'How many', min: 1, default: '10', show: (d) => d.take !== 'all' },
      { key: 'distinct', type: 'toggle', label: 'Only distinct rows (no repeats)', default: false },
    ],
    build: (d) => ({
      columns: d.columns ?? [], match: d.match, conditions: conditionsOut(d.conditions),
      order_by: d.order_by || null, descending: d.order === 'desc',
      take: d.take, count: d.take === 'all' ? undefined : Number(d.count) || 10, distinct: !!d.distinct,
    }),
    done: (b, a) => `Kept a view of ${plural(a, 'row')}`,
    ready: (d) => (d.conditions.some((c) => !NO_VALUE_OPS.has(c.operator) && !String(c.value).trim()) ? 'Type a value for each condition.'
      : d.take !== 'all' && !(Number(d.count) >= 1) ? 'Type how many rows to show.'
      : d.columns && !d.columns.length ? 'Choose at least one column.' : null),
  },
  {
    op: 'filter_rows', cat: 'query', icon: 'filter', label: 'Filter rows',
    desc: 'Keep only rows that match', keywords: 'where condition search keep',
    intro: 'Keep the rows you need: by text, numbers, dates or blanks.',
    verb: 'Filter rows',
    fields: [
      { key: 'conditions', type: 'conditions', label: 'Keep rows where',
        default: (cols) => [{ column: first(cols, 'text'), operator: 'equals', value: '' }] },
      { key: 'match', type: 'choice', label: 'Rows must match', default: 'all',
        options: [['all', 'All conditions'], ['any', 'Any condition']], show: (d) => d.conditions.length > 1 },
    ],
    build: (d) => ({
      match: d.match,
      conditions: conditionsOut(d.conditions),
    }),
    done: (b, a) => `${plural(a, 'row')} kept of ${n(b)}`,
    ready: (d) => (d.conditions.some((c) => !NO_VALUE_OPS.has(c.operator) && !String(c.value).trim()) ? 'Type a value to filter by.' : null),
  },
  {
    op: 'update_rows', cat: 'query', icon: 'update', label: 'Update rows',
    desc: 'Set a column where rows match', keywords: 'update set where sql change values condition status mark bulk edit if then overwrite',
    intro: 'Change one column, only in the rows that match your conditions (like SQL’s UPDATE … SET … WHERE). Every other row stays as it is.',
    verb: 'Update rows',
    fields: [
      { key: 'column', type: 'column', label: 'Set this column', default: (cols) => first(cols, 'text') },
      { key: 'set_to', type: 'choice', label: 'To', default: 'value',
        options: [['value', 'A value'], ['column', 'Another column'], ['blank', 'Blank']] },
      { key: 'value', type: 'valuebox', valuesOf: 'column', label: 'New value', placeholder: 'Pick or type, e.g. Paid', default: '',
        show: (d) => d.set_to === 'value' },
      { key: 'from_column', type: 'column', label: 'Take the value from', show: (d) => d.set_to === 'column',
        default: (cols) => (cols[1] ?? cols[0])?.name },
      { key: 'conditions', type: 'conditions', label: 'Where',
        default: (cols) => [{ column: firstOf(cols, 'integer', 'decimal') ?? first(cols), operator: 'equals', value: '' }] },
      { key: 'match', type: 'choice', label: 'Rows must match', default: 'all',
        options: [['all', 'All conditions'], ['any', 'Any condition']], show: (d) => d.conditions.length > 1 },
      { key: 'only', type: 'toggle', label: 'Preview only the rows that change', default: true },
    ],
    build: (d) => ({
      column: d.column, set_to: d.set_to, value: d.set_to === 'value' ? d.value : '',
      from_column: d.set_to === 'column' ? d.from_column : null,
      match: d.match, conditions: conditionsOut(d.conditions),
    }),
    done: (b, a, step, matched) => (matched === undefined ? 'Rows updated' : `${plural(matched, 'row')} updated`),
    ready: (d) => (d.conditions.some((c) => !NO_VALUE_OPS.has(c.operator) && !String(c.value).trim()) ? 'Type a value for each condition.'
      : d.set_to === 'column' && d.from_column === d.column ? 'Pick a different column to take the value from.' : null),
  },
  {
    op: 'sort_rows', cat: 'shape', icon: 'sort', label: 'Sort rows',
    desc: 'A to Z, smallest first and more', keywords: 'order arrange ascending descending',
    intro: 'Sort by one column, then by another to break ties.',
    verb: 'Sort rows',
    fields: [{ key: 'by', type: 'sortkeys', label: 'Sort by', default: (cols) => [{ column: first(cols), order: 'asc' }] }],
    build: (d) => ({ by: d.by.map((k) => ({ column: k.column, descending: k.order === 'desc' })) }),
  },
  {
    op: 'remove_columns', cat: 'shape', icon: 'removecols', label: 'Remove columns',
    desc: "Delete the columns you don't need", keywords: 'delete drop columns',
    intro: 'Tap the columns to remove.',
    verb: 'Remove columns',
    fields: [{ key: 'columns', type: 'columns', label: 'Columns to remove', default: [] }],
    build: (d) => ({ columns: d.columns }),
  },
  {
    op: 'keep_columns', cat: 'shape', icon: 'keepcols', label: 'Choose & reorder columns',
    desc: 'Keep some columns, in your order', keywords: 'select reorder arrange move columns',
    intro: 'Tap columns in the order you want them. Everything else is left out.',
    verb: 'Keep these columns',
    fields: [{ key: 'columns', type: 'columns', label: 'Columns, in order', ordered: true, default: [] }],
    build: (d) => ({ columns: d.columns }),
  },
  {
    op: 'rename_columns', cat: 'shape', icon: 'rename', label: 'Rename columns',
    desc: 'Give columns clearer names', keywords: 'header title name',
    intro: 'Type a new name next to any column you want to rename.',
    verb: 'Rename columns',
    fields: [{ key: 'mapping', type: 'rename', label: 'New names', default: () => ({}) }],
    build: (d) => ({
      mapping: Object.fromEntries(Object.entries(d.mapping)
        .map(([k, v]) => [k, v.trim()]).filter(([k, v]) => v && v !== k)),
    }),
    ready: (d) => (Object.values(d.mapping).some((v) => v.trim()) ? null : 'Type a new name next to any column.'),
  },
  {
    op: 'keep_rows', cat: 'query', icon: 'keeprows', label: 'Keep top or bottom rows',
    desc: 'First or last N rows', keywords: 'limit head tail top bottom first last',
    intro: 'Keep only the first or last rows — handy after sorting.',
    verb: 'Keep rows',
    fields: [
      { key: 'position', type: 'choice', label: 'Keep', default: 'top', options: [['top', 'First rows'], ['bottom', 'Last rows']] },
      { key: 'count', type: 'number', label: 'How many', min: 1, default: '10' },
    ],
    build: (d) => ({ position: d.position, count: Number(d.count) || undefined }),
    ready: (d) => (Number(d.count) >= 1 ? null : 'Type how many rows to keep.'),
  },
  {
    op: 'change_type', cat: 'shape', icon: 'type', label: 'Change type',
    desc: 'Numbers, dates, text and more', keywords: 'convert format number date text cast',
    intro: "Turn text into numbers or dates so they sort and add up properly. Cells that can't convert become blank.",
    verb: 'Change type',
    fields: [
      { key: 'types', type: 'types', label: 'Convert', default: (cols) => [{ column: first(cols, 'text'), to: 'decimal' }] },
      { key: 'date_format', type: 'text', label: 'Date format (optional)', placeholder: 'e.g. %d/%m/%Y for 31/12/2026',
        default: '', show: (d) => d.types.some((r) => r.to === 'date' || r.to === 'datetime') },
    ],
    build: (d) => ({
      columns: Object.fromEntries(d.types.filter((r) => r.column).map((r) => [r.column, r.to])),
      date_format: d.date_format || undefined,
    }),
  },
  {
    op: 'split_column', cat: 'shape', icon: 'split', label: 'Split column',
    desc: 'Break one column by a separator', keywords: 'separate delimiter text to columns first last name',
    intro: 'Split text like "Asha Rao" into First and Last name columns.',
    verb: 'Split column',
    fields: [
      { key: 'column', type: 'column', label: 'Column', filter: 'text', default: (cols) => first(cols, 'text') },
      { key: 'delim', type: 'select', label: 'Split at each', options: DELIMS, default: ' ' },
      { key: 'custom', type: 'text', label: 'Separator', placeholder: 'e.g. :', default: '', show: (d) => d.delim === 'custom' },
      { key: 'parts', type: 'number', label: 'Into how many columns', min: 2, max: 50, default: '2' },
      { key: 'keep_original', type: 'toggle', label: 'Keep the original column', default: false },
    ],
    build: (d) => ({
      column: d.column, delimiter: d.delim === 'custom' ? d.custom : d.delim,
      parts: Number(d.parts) || undefined, keep_original: d.keep_original,
    }),
    ready: (d) => (!d.column ? 'Choose a text column to split.' : d.delim === 'custom' && !d.custom ? 'Type the separator.' : null),
  },
  {
    op: 'add_column', cat: 'shape', icon: 'addcol', label: 'Add column',
    desc: 'Combine, calculate or fill in', keywords: 'new column formula calculate concat merge join math text left right mid first last before after between extract length find pad substring word',
    intro: 'Add a new column: join columns, do simple math, take part of a text (first or last characters, text before or after a dash…), or add a running total, rank or % of total.',
    verb: 'Add column',
    fields: [
      { key: 'name', type: 'text', label: 'New column name', placeholder: 'e.g. Total', default: '' },
      { key: 'mode', type: 'select', label: 'Make it from', default: 'combine',
        options: [['combine', 'Join columns'], ['math', 'Math (+ − × ÷)'], ['constant', 'One value for every row'],
          ['text', 'Part of a text (first, last, before, after…)'],
          ['if_then', 'If … then … (rules)'], ['date_part', 'Part of a date (month, year, FY…)'],
          ['ranges', 'Number ranges (0–100, 100–500…)'],
          ['running_total', 'Running total'], ['rank', 'Rank (1, 2, 3…)'], ['percent', '% of total']] },
      { key: 'text_left', type: 'column', label: 'Text column', default: (cols) => first(cols, 'text'),
        show: (d) => d.mode === 'text' },
      { key: 'func', type: 'select', label: 'Take', default: 'before', show: (d) => d.mode === 'text', options: TEXT_FUNCS },
      { key: 'start', type: 'number', label: 'Start at character', placeholder: '1 is the first', default: 1, min: 1, step: 1,
        show: (d) => d.mode === 'text' && d.func === 'middle' },
      { key: 'count', type: 'number', label: 'How many characters', default: 3, min: 1, step: 1,
        show: (d) => d.mode === 'text' && ['first', 'last', 'middle'].includes(d.func) },
      { key: 'word', type: 'number', label: 'Which word', placeholder: '1 is the first', default: 1, min: 1, step: 1,
        show: (d) => d.mode === 'text' && d.func === 'word' },
      { key: 'pad_to', type: 'number', label: 'Make every value this long', placeholder: 'e.g. 5 turns 7 into 00007', default: 5, min: 1, step: 1,
        show: (d) => d.mode === 'text' && d.func === 'pad' },
      { key: 'pad_with', type: 'text', label: 'Fill in front with (one character)', placeholder: '0', default: '0',
        show: (d) => d.mode === 'text' && d.func === 'pad' },
      { key: 'find_text', type: 'text', label: 'Look for', placeholder: 'e.g. - or @ or a space', default: '-',
        show: (d) => d.mode === 'text' && FIND_FUNCS.includes(d.func) },
      { key: 'end_text', type: 'text', label: 'Up to', placeholder: 'e.g. )', default: '',
        show: (d) => d.mode === 'text' && d.func === 'between' },
      { key: 'from_end', type: 'choice', label: 'If it appears more than once, use the', default: 'false',
        options: [['false', 'First'], ['true', 'Last']], show: (d) => d.mode === 'text' && FIND_FUNCS.includes(d.func) },
      { key: 'word_from', type: 'choice', label: 'Count from the', default: 'false',
        options: [['false', 'Start'], ['true', 'End']], show: (d) => d.mode === 'text' && d.func === 'word' },
      { key: 'if_missing', type: 'choice', label: 'If it isn\u2019t there', default: 'blank',
        options: [['blank', 'Leave blank'], ['all', 'Keep the whole text']],
        show: (d) => d.mode === 'text' && ['before', 'after', 'between'].includes(d.func) },
      { key: 'ignore_case', type: 'toggle', label: 'Ignore capitals (A = a)', default: false,
        show: (d) => d.mode === 'text' && FIND_FUNCS.includes(d.func) },
      { key: 'rules', type: 'conditions', then: true, label: 'Rules (the first one that matches wins)',
        default: (cols) => [{ column: first(cols), operator: 'equals', value: '', then: '' }], show: (d) => d.mode === 'if_then' },
      { key: 'otherwise', type: 'text', label: 'Otherwise', placeholder: 'leave empty for a blank cell', default: '',
        show: (d) => d.mode === 'if_then' },
      { key: 'date_left', type: 'column', label: 'Date column', filter: 'date', default: (cols) => firstOf(cols, 'date', 'datetime'),
        show: (d) => d.mode === 'date_part' },
      { key: 'part', type: 'select', label: 'Part', default: 'month_name', show: (d) => d.mode === 'date_part',
        options: [['month_name', 'Month name (March)'], ['month', 'Month number (3)'], ['year', 'Year (2026)'],
          ['year_month', 'Year and month (2026-03)'], ['quarter', 'Quarter (Q1)'], ['fy', 'Financial year (FY 2025-26)'],
          ['weekday', 'Day of the week (Monday)'], ['day', 'Day of the month (5)'], ['week', 'Week of the year']] },
      { key: 'breaks', type: 'text', label: 'Ranges start at', placeholder: 'e.g. 100, 500, 1000', default: '',
        show: (d) => d.mode === 'ranges' },
      { key: 'labels', type: 'text', label: 'Names for the ranges (optional)', placeholder: 'e.g. Small, Medium, Large, Huge',
        default: '', show: (d) => d.mode === 'ranges' },
      { key: 'columns', type: 'columns', label: 'Columns to join, in order', ordered: true, default: [],
        show: (d) => d.mode === 'combine' },
      { key: 'separator', type: 'text', label: 'Put between them', placeholder: 'a space', default: ' ',
        show: (d) => d.mode === 'combine' },
      { key: 'left', type: 'column', label: 'Column', filter: 'number', default: (cols) => firstOf(cols, 'decimal', 'integer'),
        show: (d) => !['combine', 'constant', 'if_then', 'date_part', 'text'].includes(d.mode) },
      { key: 'descending', type: 'choice', label: 'Rank 1 is the', default: 'true',
        options: [['true', 'Largest'], ['false', 'Smallest']], show: (d) => d.mode === 'rank' },
      { key: 'within', type: 'columns', label: 'Count over', optional: true, default: null,
        allLabel: 'The whole file', someLabel: 'Each group separately', show: (d) => TOTALS.includes(d.mode) },
      { key: 'operator', type: 'choice', label: 'Operation', default: '*',
        options: [['+', '+'], ['-', '−'], ['*', '×'], ['/', '÷']], show: (d) => d.mode === 'math' },
      { key: 'rightKind', type: 'choice', label: 'With', default: 'value',
        options: [['value', 'A number'], ['column', 'Another column']], show: (d) => d.mode === 'math' },
      { key: 'right_value', type: 'number', label: 'Number', default: '', step: 'any',
        show: (d) => d.mode === 'math' && d.rightKind === 'value' },
      { key: 'right_column', type: 'column', label: 'Second column', filter: 'number', default: '',
        show: (d) => d.mode === 'math' && d.rightKind === 'column' },
      { key: 'value', type: 'text', label: 'Value', placeholder: 'e.g. India', default: '', show: (d) => d.mode === 'constant' },
    ],
    build: (d) => {
      const base = { name: d.name.trim(), mode: d.mode };
      if (d.mode === 'combine') return { ...base, columns: d.columns, separator: d.separator };
      if (d.mode === 'constant') return { ...base, value: d.value };
      if (d.mode === 'if_then') {
        return {
          ...base, otherwise: d.otherwise,
          rules: d.rules.map((r) => ({
            column: r.column, operator: r.operator, then: r.then ?? '',
            ...(NO_VALUE_OPS.has(r.operator) ? {} : {
              value: r.operator === 'in_list' ? String(r.value).split(',').map((x) => x.trim()).filter(Boolean) : r.value,
            }),
          })),
        };
      }
      if (d.mode === 'date_part') return { ...base, left: d.date_left, part: d.part };
      if (d.mode === 'text') {
        const f = d.func;
        const out = { ...base, left: d.text_left, func: f };
        if (['first', 'last', 'middle'].includes(f)) out.count = Number(d.count) || undefined;
        if (f === 'middle') out.start = Number(d.start) || undefined;
        if (f === 'word') out.count = Number(d.word) || undefined;
        if (f === 'pad') Object.assign(out, { count: Number(d.pad_to) || undefined, pad_with: (d.pad_with || '0').slice(0, 1) });
        if (FIND_FUNCS.includes(f)) Object.assign(out, { find_text: d.find_text, ignore_case: !!d.ignore_case });
        if (FIND_FUNCS.includes(f)) out.from_end = d.from_end === 'true';
        if (f === 'word') out.from_end = d.word_from === 'true';
        if (f === 'between') out.end_text = d.end_text;
        if (['before', 'after', 'between'].includes(f)) out.if_missing = d.if_missing;
        return out;
      }
      if (d.mode === 'ranges') {
        const labels = splitList(d.labels);
        return { ...base, left: d.left, breaks: splitList(d.breaks).map((x) => Number(x.replace(/,/g, ''))), ...(labels.length ? { labels } : {}) };
      }
      if (TOTALS.includes(d.mode)) {
        return { ...base, left: d.left, within: d.within?.length ? d.within : null, ...(d.mode === 'rank' ? { descending: d.descending !== 'false' } : {}) };
      }
      return {
        ...base, left: d.left, operator: d.operator,
        ...(d.rightKind === 'column' ? { right_column: d.right_column }
          : { right_value: d.right_value === '' ? undefined : Number(d.right_value) }),
      };
    },
    ready: (d) => (!d.name.trim() ? 'Give the new column a name.'
      : (d.mode === 'math' || d.mode === 'ranges' || TOTALS.includes(d.mode)) && !d.left ? 'Choose a number column.'
        : d.mode === 'date_part' && !d.date_left ? 'This file has no date column. Use Change type to make one.'
          : d.mode === 'text' && FIND_FUNCS.includes(d.func) && !d.find_text ? 'Type the text to look for.'
            : d.mode === 'text' && d.func === 'between' && !d.end_text ? 'Type the text it ends before.'
          : d.mode === 'if_then' && d.rules.some((r) => !NO_VALUE_OPS.has(r.operator) && !String(r.value).trim()) ? 'Type a value for each rule.'
            : d.mode === 'ranges' && !splitList(d.breaks).length ? 'Type where the ranges start, e.g. 100, 500, 1000.'
              : d.mode === 'ranges' && splitList(d.breaks).some((x) => Number.isNaN(Number(x.replace(/,/g, '')))) ? 'Ranges start at numbers, e.g. 100, 500.'
        : TOTALS.includes(d.mode) && Array.isArray(d.within) && !d.within.length ? 'Choose the columns that make a group.'
        : d.mode === 'math' && d.rightKind === 'value' && d.right_value === '' ? 'Type a number.'
          : d.mode === 'math' && d.rightKind === 'column' && !d.right_column ? 'Choose the second column.' : null),
  },
  {
    op: 'merge', cat: 'combine', icon: 'merge', label: 'Merge files (lookup)',
    desc: 'Look up columns from a second file', keywords: 'lookup look up join merge combine match two files left inner outer full anti',
    intro: 'Bring columns from a second file by matching a column in both, or combine the two files with any kind of join.',
    verb: 'Merge',
    fields: [
      { key: 'other', type: 'otherfile', label: 'Second file', default: '' },
      { key: 'keys', type: 'joinkeys', label: 'Match rows where', default: () => [], show: (d) => !!d.other },
      { key: 'how', type: 'select', label: 'Keep', default: 'left', show: (d) => !!d.other, options: JOINS },
      { key: 'columns', type: 'columns', source: 'other', label: 'Columns to bring in', optional: true,
        allLabel: 'All columns', default: null, show: (d) => !!d.other && !['anti', 'semi'].includes(d.how) },
      { key: 'first_match', type: 'toggle', label: 'If a match appears more than once, use the first one',
        default: true, show: (d) => !!d.other && !['anti', 'semi'].includes(d.how) },
    ],
    build: (d) => ({
      other: d.other, other_name: d.other_name || undefined, keys: d.keys, how: d.how, columns: d.columns,
      first_match: d.first_match,
    }),
    ready: (d) => (!d.other ? 'Add the second file to merge with.'
      : !d.keys.length || d.keys.some((k) => !k.left || !k.right) ? 'Choose the matching columns in both files.' : null),
    done: (b, a) => `Merged — ${plural(a, 'row')}`,
  },
  {
    op: 'stack', cat: 'combine', icon: 'stack', label: 'Stack files',
    desc: 'Put rows from more files underneath', keywords: 'append combine stack union join monthly files together add rows one below another consolidate',
    intro: 'Add files to put their rows under this one. Columns are matched by name, so they can be in any order.',
    verb: 'Stack',
    fields: [
      { key: 'files', type: 'stackfiles', label: 'Files to add', default: () => [] },
      { key: 'add_source', type: 'toggle', label: 'Add a column saying which file each row came from', default: false,
        show: (d) => d.files.length > 0 },
      { key: 'source_column', type: 'text', label: 'Name of that column', default: 'Source file',
        show: (d) => d.files.length > 0 && d.add_source },
    ],
    build: (d) => ({
      others: d.files.map((f) => f.id),
      other_names: d.files.map((f) => f.name),
      this_name: d.this_name || undefined,
      source_column: d.add_source ? d.source_column.trim() || 'Source file' : null,
    }),
    ready: (d) => (!d.files.length ? 'Add a file to put under this one.' : null),
    done: (b, a) => `Stacked — ${plural(a, 'row')}`,
  },
  {
    op: 'pivot', cat: 'summarize', icon: 'pivot', label: 'Pivot table',
    desc: 'Group, total and cross-tab your data', keywords: 'group by summary total subtotal aggregate crosstab matrix sum count average',
    intro: 'Pick the Rows and what to calculate. Add a Columns field to spread the totals across columns.',
    verb: 'Make pivot table',
    fields: [
      { key: 'rows', type: 'columns', label: 'Rows', default: (cols) => [first(cols, 'text')].filter(Boolean) },
      { key: 'pcol', type: 'column', label: 'Columns (optional)', optional: true,
        emptyLabel: 'None — one row per group', default: '' },
      { key: 'aggs', type: 'aggs', label: 'Values', addLabel: 'Add value',
        default: (cols) => {
          const numeric = firstOf(cols, 'decimal', 'integer'); // never a date or text column
          return [numeric ? { func: 'sum', column: numeric } : { func: 'count_rows', column: '' }];
        } },
      { key: 'filters', type: 'conditions', optional: true, noun: 'filter', label: 'Only count rows where (optional)',
        emptyHint: 'No filter: every row is counted.', default: [] },
      { key: 'filter_match', type: 'choice', label: 'Rows must match', default: 'all',
        options: [['all', 'All filters'], ['any', 'Any filter']], show: (d) => d.filters.length > 1 },
      { key: 'sort', type: 'select', label: 'Sort', default: '', options: (d) => [['', 'As in the file'],
        ['rows:asc', 'Rows A → Z'], ['rows:desc', 'Rows Z → A'],
        ...d.aggs.flatMap((a, i) => [[`v${i}:desc`, `${aggName(a)}, largest first`], [`v${i}:asc`, `${aggName(a)}, smallest first`]])] },
      { key: 'totals', type: 'toggle', label: 'Show Grand Total', default: true },
      { key: 'rf', type: 'column', label: 'Report filter (optional)', optional: true,
        emptyLabel: 'None — use every row', default: '', filter: (c) => c.distinct >= 1 && c.distinct <= 500 },
      { key: 'rf_values', type: 'values', of: 'rf', label: 'Show', default: null, show: (d) => !!d.rf },
      { key: 'rf_pages', type: 'toggle', label: 'One sheet for each value (show report filter pages)', default: false,
        show: (d) => !!d.rf },
    ],
    build: (d) => ({
      rows: d.rows,
      columns: d.pcol || undefined,
      values: d.aggs.map((a) => (a.func === 'count_rows' ? { func: 'count_rows' } : { func: a.func, column: a.column })),
      totals: d.totals,
      ...(d.filters.length ? { filters: conditionsOut(d.filters), filter_match: d.filter_match } : {}),
      ...pivotSort(d),
      ...(d.rf ? { report_filter: d.rf, report_values: d.rf_values ?? [], ...(d.rf_pages ? { pages: d.rf } : {}) } : {}),
    }),
    ready: (d) => (d.filters.some((c) => !NO_VALUE_OPS.has(c.operator) && !String(c.value).trim()) ? 'Type a value for each filter, or remove it.'
      : d.aggs.some((a) => a.func !== 'count_rows' && !a.column) ? 'Choose a column for each value.'
      : d.pcol && d.rows.includes(d.pcol) ? 'Pick a Columns field that isn’t already in Rows.'
        : d.rf && (d.rows.includes(d.rf) || d.rf === d.pcol) ? 'Pick a report filter that isn’t in Rows or Columns.'
          : d.rf && Array.isArray(d.rf_values) && !d.rf_values.length ? 'Choose at least one value to show, or All values.' : null),
    done: (b, a) => `Pivot table ready — ${plural(a, 'row')}`,
  },
  {
    op: 'chart', cat: 'summarize', icon: 'chart', label: 'Make a chart',
    desc: 'Column, bar, line, area or pie', keywords: 'chart graph plot visualise visualize bar pie donut line area column diagram',
    intro: 'Choose what to group by and what to add up, and the chart draws itself. Change the type, colours, titles and more, then download it as PNG or SVG.',
    opens: 'pivot', // the Pivot table tool, opened on its Chart tab
    fields: [],
  },
  {
    op: 'unpivot', cat: 'summarize', icon: 'unpivot', label: 'Transpose or unpivot',
    desc: 'Flip rows and columns, or columns into rows', keywords: 'transpose flip swap rows columns rotate melt reshape long wide unpivot',
    intro: 'Transpose swaps rows and columns, so each row becomes a column. Unpivot turns a wide table (Jan, Feb, Mar columns) into a long one with Month and Value columns.',
    verb: 'Apply',
    fields: [
      { key: 'mode', type: 'choice', label: 'I want to', default: 'transpose',
        options: [['transpose', 'Flip rows and columns'], ['unpivot', 'Columns into rows']] },
      { key: 'header', type: 'column', label: 'New column names from', optional: true, emptyLabel: 'None — name them Column 1, 2, 3…',
        default: (cols) => first(cols, 'text') || '', show: (d) => d.mode === 'transpose' },
      { key: 'keep', type: 'columns', label: 'Keep these as they are', default: (cols) => cols.slice(0, 1).map((c) => c.name),
        show: (d) => d.mode === 'unpivot' },
      { key: 'columns', type: 'columns', label: 'Turn into rows', optional: true, allLabel: 'All other columns', default: null,
        show: (d) => d.mode === 'unpivot' },
      { key: 'attribute_name', type: 'text', label: 'Name for the new label column', default: 'Attribute', show: (d) => d.mode === 'unpivot' },
      { key: 'value_name', type: 'text', label: 'Name for the new value column', default: 'Value', show: (d) => d.mode === 'unpivot' },
    ],
    build: (d) => (d.mode === 'transpose' ? { mode: 'transpose', header: d.header || null }
      : { mode: 'unpivot', keep: d.keep, columns: d.columns, attribute_name: d.attribute_name, value_name: d.value_name }),
    ready: (d) => (d.mode === 'unpivot' && !d.keep?.length ? 'Choose the columns to keep as they are.' : null),
  },
  {
    op: 'convert', cat: 'convert', icon: 'convert', label: 'Convert file',
    desc: 'XLSX, CSV, JSON or PDF', keywords: 'export save xlsx csv json pdf spreadsheet format change',
    intro: 'Open a spreadsheet and save it in another format.',
    convert: true,
    fields: [],
  },
  {
    op: 'create', cat: 'convert', icon: 'newtable', label: 'Create a table',
    desc: 'Type your own rows, one at a time', keywords: 'create new table make blank sheet form enter data entry type rows add records list from scratch card',
    intro: 'Name your columns, then fill in one row at a time in a simple form. Download it as XLSX, CSV or PDF, or keep working on it with any tool.',
    creator: true, // its own screens; no file needed
    fields: [],
  },
  {
    op: 'edit', cat: 'convert', icon: 'edittable', label: 'Add rows',
    desc: 'Add, change or delete rows in your file', keywords: 'add append insert new rows row record entry edit change modify correct fix cell cells excel sheet file existing typo form',
    intro: 'Open a CSV or Excel file with up to 1,000 rows and add rows one at a time in a simple form. You can also change or delete rows, then download it.',
    creator: true, // its own screens (shares the row editor with Create a table)
    fields: [],
  },
  {
    op: 'split_pages', cat: 'convert', icon: 'pages', label: 'Split into pages',
    desc: 'By a column, every N rows, or each sheet', keywords: 'split pages sheets tabs per value break separate report each city chunks rows files zip workbook workbooks each sheet separate files extract sheets',
    intro: 'Split by a column (a part per city, say) or every N rows, into sheets, PDF pages or separate files. A workbook with several sheets can also become one file per sheet.',
    splitter: true,
    fields: [],
  },

];

export const TOOL = Object.fromEntries(TOOLS.map((t) => [t.op, t]));

/** Each tool's page on the site (/tools/<slug>): what it does, when to use it, an example. */
export const PAGE = {
  remove_duplicates: 'remove-duplicates', trim: 'trim-spaces', change_case: 'change-case', replace_values: 'replace-values',
  fill_blanks: 'fill-blanks', remove_blank_rows: 'remove-blank-rows', select_rows: 'view-data', filter_rows: 'filter-rows', update_rows: 'update-rows', sort_rows: 'sort-rows',
  remove_columns: 'remove-columns', keep_columns: 'choose-columns', rename_columns: 'rename-columns', keep_rows: 'keep-top-rows',
  change_type: 'change-type', split_column: 'split-column', add_column: 'add-column', merge: 'merge-files', stack: 'stack-files',
  pivot: 'pivot-table', chart: 'make-a-chart', unpivot: 'transpose', convert: 'convert-file', split_pages: 'split-into-pages',
  create: 'create-a-table',
  edit: 'add-rows',
};

export const FORMATS = [['xlsx', 'Spreadsheet (.xlsx)'], ['csv', 'CSV (.csv)'], ['json', 'JSON (.json)'], ['pdf', 'PDF (.pdf)']];

export const SUGGEST = ['merge', 'filter_rows', 'pivot', 'remove_duplicates', 'sort_rows', 'trim', 'convert'];

export function defaults(tool, cols) {
  const d = {};
  for (const f of tool.fields) d[f.key] = typeof f.default === 'function' ? f.default(cols) : structuredClone(f.default);
  return d;
}

/** A friendly hint while required options are still empty, or null when the step can be previewed. */
// ----------------------------------------------------------------------------- editing a saved step

const str = (v) => (v === undefined || v === null ? '' : String(v));

/** Per-tool: how a saved step maps back onto that tool's form. Tools not listed copy same-named fields. */
const LOADERS = {
  fill_blanks: (s) => ({ value: str(s.value) }),
  keep_rows: (s) => ({ count: str(s.count) }),
  filter_rows: (s) => ({
    conditions: s.conditions.map((c) => ({
      column: c.column, operator: c.operator,
      value: Array.isArray(c.value) ? c.value.join(', ') : str(c.value),
    })),
  }),
  sort_rows: (s) => ({ by: s.by.map((k) => ({ column: k.column, order: k.descending ? 'desc' : 'asc' })) }),
  rename_columns: (s) => ({ mapping: { ...s.mapping } }),
  change_type: (s) => ({ types: Object.entries(s.columns).map(([column, to]) => ({ column, to })), date_format: str(s.date_format) }),
  split_column: (s) => {
    const known = [',', ' ', ';', '-', '/', '|'].includes(s.delimiter);
    return { delim: known ? s.delimiter : 'custom', custom: known ? '' : s.delimiter, parts: str(s.parts) };
  },
  add_column: (s) => ({
    rules: (s.rules ?? [{ column: '', operator: 'equals', value: '', then: '' }]).map((r) => ({
      column: r.column, operator: r.operator, then: r.then ?? '',
      value: Array.isArray(r.value) ? r.value.join(', ') : str(r.value),
    })),
    otherwise: s.otherwise ?? '',
    date_left: s.mode === 'date_part' ? s.left : '',
    text_left: s.mode === 'text' ? s.left : '',
    func: s.func ?? 'before',
    count: s.mode === 'text' && ['first', 'last', 'middle'].includes(s.func) ? s.count : 3,
    start: s.start ?? 1,
    word: s.func === 'word' ? s.count : 1,
    pad_to: s.func === 'pad' ? s.count : 5,
    pad_with: s.pad_with ?? '0',
    find_text: s.find_text ?? '-',
    end_text: s.end_text ?? '',
    from_end: s.from_end && s.func !== 'word' ? 'true' : 'false',
    word_from: s.from_end && s.func === 'word' ? 'true' : 'false',
    if_missing: s.if_missing ?? 'blank',
    ignore_case: !!s.ignore_case,
    breaks: (s.breaks ?? []).join(', '),
    labels: (s.labels ?? []).join(', '),
    descending: s.descending === false ? 'false' : 'true',
    within: s.within ?? null,
    value: str(s.value),
    rightKind: s.right_column ? 'column' : 'value',
    right_value: str(s.right_value),
    right_column: s.right_column ?? '',
    columns: s.columns ?? [],
    left: s.left ?? '',
    operator: s.operator ?? '*',
  }),
  merge: (s) => ({ keys: s.keys.map((k) => ({ ...k })), other_name: s.other_name ?? '' }),
  stack: (s) => ({
    files: s.others.map((id, i) => ({ id, name: s.other_names?.[i] || `File ${i + 2}` })),
    this_name: s.this_name ?? '',
    add_source: !!s.source_column,
    source_column: s.source_column ?? 'Source file',
  }),
  unpivot: (s) => ({ mode: s.mode ?? 'unpivot', header: s.header ?? '' }),  // steps saved before transpose are unpivots
  pivot: (s) => ({
    sort: !s.sort_by ? '' : `${s.sort_by === 'rows' ? 'rows'
      : `v${Math.max(0, (s.values ?? []).findIndex((a) => aggName(a) === s.sort_by))}`}:${s.descending ? 'desc' : 'asc'}`,
    rf: s.report_filter ?? s.pages ?? '',
    rf_values: s.report_values?.length ? s.report_values : null,
    rf_pages: !!s.pages,
    filters: (s.filters ?? []).map((c) => ({ column: c.column, operator: c.operator, value: Array.isArray(c.value) ? c.value.join(', ') : str(c.value) })),
    filter_match: s.filter_match ?? 'all',
    pcol: s.columns ?? '',
    aggs: (s.values?.length ? s.values : [{ func: 'count_rows' }]).map((a) => ({ func: a.func, column: a.column ?? '' })),
  }),
};

/** Rebuild a tool's form from a saved step, so it can be edited. */
export function toDraft(tool, step, cols) {
  const d = defaults(tool, cols);
  for (const f of tool.fields) {
    if (f.key in step && !(tool.op === 'pivot' && f.key === 'columns')) d[f.key] = structuredClone(step[f.key]);
  }
  return { ...d, ...(LOADERS[tool.op]?.(step) ?? {}) };
}

// ----------------------------------------------------------------------------- what to suggest next

/** Tools that usually come next, by the tool just used. */
export const RELATED = {
  remove_duplicates: ['filter_rows', 'sort_rows', 'pivot', 'trim', 'split_pages'],
  trim: ['remove_duplicates', 'change_case', 'replace_values', 'fill_blanks', 'filter_rows'],
  change_case: ['trim', 'remove_duplicates', 'replace_values', 'filter_rows'],
  replace_values: ['fill_blanks', 'trim', 'change_type', 'filter_rows'],
  fill_blanks: ['remove_blank_rows', 'replace_values', 'change_type', 'pivot'],
  remove_blank_rows: ['fill_blanks', 'remove_duplicates', 'filter_rows', 'sort_rows'],
  filter_rows: ['sort_rows', 'pivot', 'keep_rows', 'update_rows', 'split_pages'],
  update_rows: ['filter_rows', 'replace_values', 'pivot', 'add_column'],
  select_rows: ['pivot', 'convert', 'update_rows', 'split_pages'],
  sort_rows: ['keep_rows', 'filter_rows', 'remove_duplicates', 'split_pages'],
  remove_columns: ['keep_columns', 'rename_columns', 'add_column', 'split_column', 'change_type'],
  keep_columns: ['rename_columns', 'remove_columns', 'add_column', 'sort_rows'],
  rename_columns: ['keep_columns', 'change_type', 'add_column', 'merge'],
  keep_rows: ['sort_rows', 'filter_rows', 'pivot'],
  change_type: ['sort_rows', 'filter_rows', 'pivot', 'add_column'],
  split_column: ['rename_columns', 'trim', 'remove_columns', 'change_type'],
  add_column: ['rename_columns', 'keep_columns', 'change_type', 'pivot'],
  merge: ['remove_columns', 'fill_blanks', 'filter_rows', 'pivot', 'rename_columns'],
  stack: ['remove_duplicates', 'pivot', 'filter_rows', 'sort_rows', 'convert'],
  pivot: ['sort_rows', 'filter_rows', 'rename_columns', 'split_pages'],
  unpivot: ['pivot', 'rename_columns', 'filter_rows', 'remove_blank_rows'],
};

/** Up to `n` suggestions: related to the last tool first, then the generally useful ones. */
export function suggestFor(op, n = 6) {
  const list = [...(RELATED[op] ?? []), ...SUGGEST];
  return [...new Set(list)].filter((x) => x !== op && TOOL[x]).slice(0, n);
}

export function incomplete(tool, d) {
  const own = tool.ready ? tool.ready(d) : null; // tool-specific hints come first: they follow the form's order
  if (own) return own;
  for (const f of tool.fields) {
    if (f.show && !f.show(d)) continue;
    const picked = d[f.key];
    if (f.type === 'columns' && (f.optional ? Array.isArray(picked) && !picked.length : !(picked || []).length)) {
      return 'Choose at least one column.';
    }
    if (f.type === 'column' && !f.optional && !d[f.key]) return `Choose a column for “${f.label}”.`;
  }
  return null;
}

export function toStep(tool, d) {
  const step = { op: tool.op, ...tool.build(d) };
  for (const [k, v] of Object.entries(step)) if (v === undefined || v === null || v === '') delete step[k];
  return step;
}
