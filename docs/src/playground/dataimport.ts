/** Fills the data editor from a CSV, TSV, or JSON file that is dropped or chosen. */
import { dropdown, el, plural } from './dom.ts';
import {
  describeLabels,
  explainRejection,
  labelGroups,
  readDataFile,
  type DataFile,
  type Encodings,
  type TableImport,
} from './tabular.ts';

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
  /**
   * Goes up whenever the editors change or another file arrives. A file that is still being read
   * or parsed belongs to an older turn, and must not touch the editors when it finishes.
   */
  let turn = 0;
  /** The file that is being read or parsed. */
  let pending: string | null = null;

  const begin = (name: string) => {
    pending = name;
    return (turn += 1);
  };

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
      ...(table ? [mapping(table.dims, encodingsOf(table))] : []),
      ...(table?.warnings.length
        ? [el('ul', 'num-pg-import-notes', ...table.warnings.map((w) => el('li', '', plain(w))))]
        : []),
    );
  };

  const load = async (name: string, file: DataFile, columns: Record<string, string>, mine: number) => {
    if (file.kind === 'json') {
      pending = null;
      accepted(name, null, host.apply(file.data, undefined));
      return;
    }
    let table: TableImport;
    try {
      table = await host.parse(file.text, columns);
    } catch (err) {
      if (mine !== turn) return;
      pending = null;
      // The reader may correct the model before choosing a column, so a choice starts a new turn.
      reject(name, (err as Error).message, (more) =>
        void load(name, file, { ...columns, ...more }, begin(name)),
      );
      return;
    }
    if (mine !== turn) return;
    pending = null;
    const encodings = encodingsOf(table);
    accepted(name, table, host.apply(JSON.parse(table.data_json), encodings));
  };

  const open = async (file: File | undefined) => {
    if (!file) return;
    const mine = begin(file.name);
    try {
      const read = await readDataFile(file);
      if (mine === turn) await load(file.name, read, {}, mine);
    } catch (err) {
      if (mine !== turn) return;
      pending = null;
      reject(file.name, (err as Error).message);
    }
  };

  const cancel = () => {
    turn += 1;
    pending = null;
  };

  const clear = () => {
    cancel();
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
    /** Drops a file that is still on its way, because the editors now hold something else. */
    cancel,
    /** The reader changed `what`. Says so if that stopped an import. */
    edited(what: 'model' | 'data') {
      const name = pending;
      cancel();
      if (name === null) {
        // The labels no longer describe the data, and Undo would throw the new edits away.
        if (what === 'data') show();
        return;
      }
      show(
        el(
          'div',
          'num-pg-card is-warn',
          el('strong', '', `${name} was not imported`),
          el('p', '', 'The model or data was edited, formatted, or converted while the file was read. Import it again to use it.'),
        ),
      );
    },
    /** Shows the labels of data that was imported earlier, such as in a saved project. */
    remember(encodings: Encodings | undefined) {
      clear();
      if (encodings) show(mapping({}, encodings));
    },
  };
}

const encodingsOf = (table: TableImport): Encodings | undefined =>
  Object.keys(table.dim_encodings).length
    ? { dims: table.dim_encodings, variables: table.group_encodings }
    : undefined;

/** The size of each dimension, the variables that use its labels, and the number of each label. */
function mapping(dims: Record<string, number>, encodings: Encodings | undefined): HTMLElement {
  const groups = encodings ? labelGroups(encodings) : [];
  const plainDims = Object.keys(dims).filter((name) => !groups.some((g) => g.dim === name));
  const row = (variables: string[], dim: string | null, size: number, labels?: string[]) => {
    const item = el('li', '');
    if (variables.length) item.append(variables.join(', '), dim ? ' → ' : '');
    if (dim) item.append(el('strong', '', dim));
    item.append(` ${size.toLocaleString()}`);
    if (labels) {
      const list = el('span', '', describeLabels(labels));
      list.title = describeLabels(labels, 200);
      item.append(list);
    }
    return item;
  };
  return el(
    'ul',
    'num-pg-dims',
    ...groups.map((g) => row(g.variables, g.dim, g.labels.length, g.labels)),
    ...plainDims.map((name) => row([], name, dims[name])),
  );
}

const plain = (text: string) => `${text[0].toUpperCase()}${text.slice(1).replaceAll('`', '')}.`;
