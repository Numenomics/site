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

function textOf(node) {
  return node.type === 'text' ? node.value : (node.children ?? []).map(textOf).join('');
}

function widthOf(node, ch = TEXT_CH) {
  if (node.type === 'text') return node.value.length * ch;
  const inner = isElement(node, 'code') ? CODE_CH : ch;
  return (node.children ?? []).reduce((sum, child) => sum + widthOf(child, inner), 0);
}

const isBlank = (node) => node.type === 'text' && node.value.trim() === '';
const isBreak = (node) => isElement(node, 'br') || (node.type === 'raw' && /^<br\b/.test(node.value));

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

/** Keeps short code whole, and lets a long identifier break after `.`, `/`, or `::`. */
function setBreaks(node) {
  const children = node.children ?? [];
  for (const [i, child] of children.entries()) {
    if (isElement(child, 'pre')) continue;
    if (!isElement(child, 'code')) {
      setBreaks(child);
      continue;
    }
    // Two pieces of code with only a space between them read as one without a wider gap.
    if (i > 1 && isBlank(children[i - 1]) && isElement(children[i - 2], 'code')) {
      child.properties.dataApart = '';
    }
    const text = textOf(child);
    if (text.length <= SHORT_CODE) child.properties.dataWhole = '';
    if (text.length <= LONG_CODE || /\s/.test(text)) continue;
    child.children = text
      .split(/(?<=::|[./])(?=\w{12})/)
      .flatMap((value, i) => [
        ...(i ? [{ type: 'element', tagName: 'wbr', properties: {}, children: [] }] : []),
        { type: 'text', value },
      ]);
  }
}

function wrapTable(table) {
  const rows = elements(table, 'thead', 'tbody').flatMap((section) => elements(section, 'tr'));
  const cells = rows.map((row) => elements(row, 'th', 'td'));
  const columns = cells[0].map((_, i) => columnKind(cells.map((row) => row[i]).filter(Boolean)));

  for (const row of cells) {
    row.forEach((cell, i) => {
      cell.properties.dataCol = columns[i].kind;
    });
  }

  // Two prose columns side by side read badly in the page column, whatever their length.
  const needed = columns.reduce((sum, { width }) => sum + width + GAP, -GAP);
  const wide = needed > COLUMN || columns.filter(({ kind }) => kind === 'prose').length > 1;
  return {
    type: 'element',
    tagName: 'div',
    properties: {
      className: wide ? ['num-table', 'num-wide'] : ['num-table'],
      ...(columns[0].width <= PIN && { dataPin: '' }),
    },
    children: [table],
  };
}

/** Rehype plugin: wraps every table, labels its columns, and sets where inline code breaks. */
export function rehypeWideContent() {
  const visit = (node) => {
    node.children?.forEach((child, i) => {
      if (isElement(child, 'table')) node.children[i] = wrapTable(child);
      else visit(child);
    });
  };
  return (tree) => {
    visit(tree);
    setBreaks(tree);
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
