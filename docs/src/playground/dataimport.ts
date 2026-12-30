/** Fills the data editor from a CSV, TSV, or JSON file that is dropped or chosen. */
import { dropdown, el, plural } from './dom';
import {
  describeLabels,
  explainRejection,
  readDataFile,
  type DataFile,
  type Encodings,
  type TableImport,
} from './tabular';

type Host = {
  /** Fits a table to the model in the editor. */
  parse: (text: string, columns: Record<string, string>) => Promise<TableImport>;
  /** Puts data in the editor. Returns a function that puts the old data back. */
  apply: (data: Record<string, unknown>, encodings: Encodings | undefined) => () => void;
};

/** `zone` accepts drops, `input` opens the file picker, and `report` shows what happened. */
export function dataImport(
  zone: HTMLElement,
  input: HTMLInputElement,
  report: HTMLElement,
  host: Host,
) {
  /** Changes when the report is cleared or another file arrives, so a slow file cannot return. */
  let turn = 0;

  const show = (...nodes: Node[]) => {
    report.replaceChildren(...nodes);
    report.hidden = nodes.length === 0;
  };

  const reject = (name: string, reason: string, retry?: (columns: Record<string, string>) => void) => {
    const { title, body, unmatched } = explainRejection(reason);
    const card = el(
      'div',
      'num-pg-card is-err',
      el('strong', '', title),
      ...body.map((text) => el('p', '', text)),
    );
    if (unmatched && retry) {
      const { variable, columns } = unmatched;
      const pick = dropdown(`Column for ${variable}`, ['Choose a column', ...columns], 'Choose a column', (column) => {
        if (columns.includes(column)) retry({ [variable]: column });
      });
      card.append(pick);
    }
    card.append(el('p', 'num-pg-muted', `${name} was not imported. The data did not change.`));
    show(card);
  };

  const accepted = (name: string, table: TableImport | null, undo: () => void) => {
    const back = el('button', '', 'Undo import');
    back.type = 'button';
    back.addEventListener('click', () => {
      undo();
      clear();
    });
    const summary = table
      ? `Imported ${plural(table.n_rows, 'row')} from ${name}.`
      : `Imported ${name}.`;
    show(
      el('div', 'num-pg-import-head', el('span', '', summary), back),
      ...(table ? [mapping(table.dims, table.dim_encodings)] : []),
      ...(table?.warnings.length
        ? [el('ul', 'num-pg-import-notes', ...table.warnings.map((w) => el('li', '', plain(w))))]
        : []),
    );
  };

  const load = async (name: string, file: DataFile, columns: Record<string, string>, mine: number) => {
    if (file.kind === 'json') {
      accepted(name, null, host.apply(file.data, undefined));
      return;
    }
    let table: TableImport;
    try {
      table = await host.parse(file.text, columns);
    } catch (err) {
      if (mine !== turn) return;
      reject(name, (err as Error).message, (more) => void load(name, file, { ...columns, ...more }, mine));
      return;
    }
    if (mine !== turn) return;
    const encodings = Object.keys(table.dim_encodings).length ? table.dim_encodings : undefined;
    accepted(name, table, host.apply(JSON.parse(table.data_json), encodings));
  };

  const open = async (file: File | undefined) => {
    if (!file) return;
    const mine = (turn += 1);
    try {
      const read = await readDataFile(file);
      if (mine === turn) await load(file.name, read, {}, mine);
    } catch (err) {
      if (mine === turn) reject(file.name, (err as Error).message);
    }
  };

  const clear = () => {
    turn += 1;
    show();
  };

  input.addEventListener('change', () => {
    void open(input.files?.[0]);
    // Choosing the same file again must also fire `change`.
    input.value = '';
  });
  const carriesFile = (event: DragEvent) => event.dataTransfer?.types.includes('Files');
  // `dragleave` also fires for children, so count the elements the file is over.
  let depth = 0;
  const over = (value: number) => {
    depth = Math.max(0, value);
    zone.classList.toggle('is-over', depth > 0);
  };
  zone.addEventListener('dragenter', (event) => {
    if (carriesFile(event)) over(depth + 1);
  });
  zone.addEventListener('dragleave', (event) => {
    if (carriesFile(event)) over(depth - 1);
  });
  zone.addEventListener('dragover', (event) => {
    if (carriesFile(event)) event.preventDefault();
  });
  zone.addEventListener('drop', (event) => {
    if (!carriesFile(event)) return;
    event.preventDefault();
    over(0);
    void open(event.dataTransfer?.files[0]);
  });

  return {
    clear,
    /** Shows the labels of data that was imported earlier, such as in a saved project. */
    remember: (encodings: Encodings | undefined) =>
      encodings ? show(mapping({}, encodings)) : clear(),
  };
}

/** The size of each dimension, and the number that each group label became. */
function mapping(dims: Record<string, number>, encodings: Encodings): HTMLElement {
  const names = [...new Set([...Object.keys(encodings), ...Object.keys(dims)])];
  return el(
    'ul',
    'num-pg-dims',
    ...names.map((name) => {
      const labels = encodings[name];
      const size = dims[name] ?? labels.length;
      const item = el('li', '', el('strong', '', name), ` ${size.toLocaleString()}`);
      if (labels) {
        const list = el('span', '', describeLabels(labels));
        list.title = describeLabels(labels, 200);
        item.append(list);
      }
      return item;
    }),
  );
}

const plain = (text: string) => `${text[0].toUpperCase()}${text.slice(1).replaceAll('`', '')}.`;
