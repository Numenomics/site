/*
 * Decides which tables and code blocks need more room than the page column, and how each
 * table column may wrap. It runs at build time from the content alone, so pages need no
 * measuring in the browser. src/styles/tables.css and the layout rules in custom.css
 * style the result:
 *
 *   .num-wide               may grow past the column, on both sides
 *   .num-table              scrolls sideways when its table still does not fit
 *   .num-table[data-pin]    keeps its first column in view while it scrolls
 *   td/th[data-col]         tag: never wraps; label: wraps only on narrow screens; prose
 *   [data-whole]            short code or a command-line flag, which stays on one line
 *   code[data-apart]        follows another piece of code
 */

/* Pixel estimates for the 16px table text and 13px code set in tables.css. */
const TEXT_CH = 6.6;
const CODE_CH = 7.8;
const GAP = 28;

const COLUMN = 752; // --sl-content-width
const CODE_COLUMN_CH = 85; // characters of a code block that fit in the column
const TAG = 100;
const LABEL = 250;
const PIN = 150;
const PROSE = 208; // the least a prose column gets
const SHORT_CODE = 24; // characters
const LONG_CODE = 32;

const isElement = (node, ...names) => node.type === 'element' && names.includes(node.tagName);
const elements = (node, ...names) => (node.children ?? []).filter((c) => isElement(c, ...names));

function widthOf(node, ch = TEXT_CH) {
  if (node.type === 'text') return node.value.length * ch;
  const inner = isElement(node, 'code') ? CODE_CH : ch;
  return (node.children ?? []).reduce((sum, child) => sum + widthOf(child, inner), 0);
}

const isBlank = (node) => node.type === 'text' && node.value.trim() === '';
const isBreak = (node) =>
  isElement(node, 'br') ||
  (node.type === 'mdxJsxTextElement' && node.name === 'br') ||
  (node.type === 'raw' && /^<br\b/.test(node.value));

/** The cell's children, split into lines at `<br>`. */
function linesOf(cell) {
  const lines = [[]];
  for (const child of cell.children) {
    if (isBreak(child)) lines.push([]);
    else if (!isBlank(child)) lines.at(-1).push(child);
  }
  return lines;
}

const isOneCode = (line) => line.length === 1 && isElement(line[0], 'code');

function columnKind(cells) {
  const lines = cells.flatMap(linesOf);
  const width = Math.max(...lines.map((children) => widthOf({ children })));
  if (width <= TAG) return { kind: 'tag', width };
  if (width <= LABEL || cells.slice(1).flatMap(linesOf).every(isOneCode)) return { kind: 'label', width };
  return { kind: 'prose', width: PROSE };
}

function hasPreParent(node, ctx) {
  let cur = node;
  while (cur) {
    const parent = ctx.parent(cur);
    if (parent?.type === 'element' && parent.tagName === 'pre') return true;
    cur = parent;
  }
  return false;
}

function visitTable(table, ctx) {
  const rows = elements(table, 'thead', 'tbody').flatMap((section) => elements(section, 'tr'));
  const cells = rows.map((row) => elements(row, 'th', 'td'));
  if (!cells.length || !cells[0].length) return;
  const columns = cells[0].map((_, i) => columnKind(cells.map((row) => row[i]).filter(Boolean)));

  for (const row of cells) {
    row.forEach((cell, i) => {
      ctx.setProperty(cell, 'data-col', columns[i].kind);
    });
  }

  // Two prose columns side by side read badly in the page column, whatever their length.
  const needed = columns.reduce((sum, { width }) => sum + width + GAP, -GAP);
  const wide = needed > COLUMN || columns.filter(({ kind }) => kind === 'prose').length > 1;
  ctx.wrapNode(table, {
    type: 'element',
    tagName: 'div',
    properties: {
      class: wide ? 'num-table num-wide' : 'num-table',
      ...(columns[0].width <= PIN && { 'data-pin': '' }),
    },
    children: [],
  });
}

/** Keeps short code whole, and lets a long identifier break after `.`, `/`, or `::`. */
function visitCode(code, ctx) {
  if (hasPreParent(code, ctx)) return;
  const parent = ctx.parent(code);
  const i = ctx.indexOf(code);
  // Two pieces of code with only a space between them read as one without a wider gap.
  if (parent && 'children' in parent && i !== undefined && i > 1) {
    const children = parent.children;
    if (isBlank(children[i - 1]) && isElement(children[i - 2], 'code')) {
      ctx.setProperty(code, 'data-apart', '');
    }
  }
  const text = ctx.textContent(code);
  if (text.length <= SHORT_CODE) ctx.setProperty(code, 'data-whole', '');
  if (text.length <= LONG_CODE || /\s/.test(text)) return;
  const parts = text.split(/(?<=::|[./])(?=\w{12})/);
  if (parts.length <= 1) return;
  ctx.setProperty(
    code,
    'children',
    parts.flatMap((value, idx) => [
      ...(idx ? [{ type: 'element', tagName: 'wbr', properties: {}, children: [] }] : []),
      { type: 'text', value },
    ]),
  );
}

/** Sätteri HAST plugin: wraps every table, labels its columns, and sets where inline code breaks. */
export function wideContent() {
  return {
    name: 'wide-content',
    element: [
      { filter: ['table'], visit: visitTable },
      { filter: ['code'], visit: visitCode },
    ],
  };
}

/** Stops a wrapped command from breaking at the hyphens inside a flag. */
function keepFlagsWhole(node) {
  node.children = (node.children ?? []).flatMap((child) => {
    if (child.type !== 'text') {
      keepFlagsWhole(child);
      return [child];
    }
    return child.value
      .split(/(\S*-\S*)/)
      .filter(Boolean)
      .map((value) => {
        const text = { type: 'text', value };
        if (!value.includes('-') || value.length > LONG_CODE) return text;
        return { type: 'element', tagName: 'span', properties: { dataWhole: '' }, children: [text] };
      });
  });
}

/** Expressive Code plugin: marks code blocks with lines longer than the column. */
export function wideCode() {
  return {
    name: 'Wide code',
    hooks: {
      postprocessRenderedLine: ({ codeBlock, renderData }) => {
        if (codeBlock.props.wrap) keepFlagsWhole(renderData.lineAst);
      },
      postprocessRenderedBlockGroup: ({ renderedGroupContents, renderData }) => {
        const wide = renderedGroupContents.some(
          ({ codeBlock }) =>
            !codeBlock.props.wrap &&
            codeBlock.getLines().some((line) => line.text.length > CODE_COLUMN_CH),
        );
        if (!wide) return;
        const { properties } = renderData.groupAst;
        properties.className = [properties.className ?? []].flat().concat('num-wide');
      },
    },
  };
}
