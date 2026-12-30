/** Reads data files on the page. The compiler parses tables, and this explains what it returns. */

/** The numbers that text labels became. A label's position in its list is its number. */
export type Encodings = {
  /** The labels of each dimension. */
  dims: Record<string, string[]>;
  /** The labels of each data variable. Variables of one dimension have the same list. */
  variables: Record<string, string[]>;
};

export type TableImport = {
  data_json: string;
  dims: Record<string, number>;
  dim_encodings: Record<string, string[]>;
  group_encodings: Record<string, string[]>;
  warnings: string[];
  n_rows: number;
};

export type DataFile = { kind: 'json'; data: Record<string, unknown> } | { kind: 'table'; text: string };

export const DATA_FILES = '.csv,.tsv,.json';

export async function readDataFile(file: Pick<File, 'name' | 'text'>): Promise<DataFile> {
  const extension = /\.(\w+)$/.exec(file.name)?.[1].toLowerCase();
  if (extension === 'csv' || extension === 'tsv') return { kind: 'table', text: await file.text() };
  if (extension !== 'json') {
    throw new Error(`${file.name} is not a CSV, TSV, or JSON file.`);
  }
  let data: unknown;
  try {
    data = JSON.parse(await file.text());
  } catch (err) {
    throw new Error(`${file.name} is not valid JSON. ${(err as Error).message}`);
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new Error(`${file.name} must hold one JSON object with a field for each data variable.`);
  }
  return { kind: 'json', data: data as Record<string, unknown> };
}

export type Rejection = {
  title: string;
  body: string[];
  /** A variable that no column is named after, and the columns to choose from. */
  unmatched?: { variable: string; type: string; columns: string[] };
};

/** Turns a reason from the table parser into what to do next. */
export function explainRejection(reason: string): Rejection {
  const contrast =
    /string\/categorical value `(.*?)` at row (\d+), column `(.*?)` bound to `(.*?)`: statistical contrast/s.exec(
      reason,
    );
  if (contrast) {
    const [, value, row, column, declared] = contrast;
    return {
      title: `Column ${column} has text, but the model declares ${declared}`,
      body: [
        `Row ${row} is “${value}”. A category has no single number for a predictor, and the choice of dummy, effect, or other contrasts changes what the coefficients mean. As in Stan, you make that choice: add the coded numeric columns to the file and import it again.`,
        'If the column names groups, declare it as index[Group][Obs]. Text labels are then numbered for you.',
      ],
    };
  }
  const missing =
    /^missing required column `(.*?)` for model data declaration `.*?: (.*?)` \(available columns: (\[.*\])\)$/s.exec(
      reason,
    );
  if (missing) {
    const columns = parseList(missing[3]);
    return {
      title: `No column is named ${missing[1]}`,
      body: [
        columns
          ? `The model declares ${missing[1]} as ${missing[2]}. Choose the column that holds it.`
          : `The model declares ${missing[1]} as ${missing[2]}. Rename the column that holds it, then import the file again.`,
      ],
      ...(columns && { unmatched: { variable: missing[1], type: missing[2], columns } }),
    };
  }
  const blank = /^missing or non-finite (?:value|group label) `(.*?)` at row (\d+), column `(.*?)`/s.exec(reason);
  if (blank) {
    return {
      title: `Row ${blank[2]} has no value in column ${blank[3]}`,
      body: [
        `The cell is ${blank[1] ? `“${blank[1]}”` : 'empty'}. Remove the row or fill in the value, then import the file again.`,
      ],
    };
  }
  return { title: 'The file was not imported', body: [sentence(reason)] };
}

/** Rust prints a list of strings as JSON, apart from some rare escapes. */
function parseList(text: string): string[] | null {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const sentence = (text: string) => `${text[0]?.toUpperCase() ?? ''}${text.slice(1)}${/[.!?]$/.test(text) ? '' : '.'}`;

/** `A→0, B→1, … 4 more`, in the order of the numbers. */
export function describeLabels(labels: string[], limit = 6): string {
  // Never cut a list to save a single label.
  const shown = labels.length > limit + 1 ? labels.slice(0, limit) : labels;
  const rest = labels.length - shown.length;
  return [
    ...shown.map((label, i) => `${label}→${i}`),
    ...(rest > 0 ? [`… ${rest.toLocaleString()} more`] : []),
  ].join(', ');
}

export type LabelGroup = { dim: string | null; variables: string[]; labels: string[] };

/**
 * Which variables share the labels of which dimension. The compiler does not say, but every
 * variable has exactly the labels of its dimension. If two dimensions have the same labels, their
 * variables cannot be told apart, so they come in a group with no dimension.
 */
export function labelGroups({ dims, variables }: Encodings): LabelGroup[] {
  const byLabels = new Map<string, { dims: string[]; variables: string[]; labels: string[] }>();
  const entry = (labels: string[]) => {
    const key = JSON.stringify(labels);
    let group = byLabels.get(key);
    if (!group) byLabels.set(key, (group = { dims: [], variables: [], labels }));
    return group;
  };
  for (const [dim, labels] of Object.entries(dims)) entry(labels).dims.push(dim);
  for (const [variable, labels] of Object.entries(variables)) entry(labels).variables.push(variable);
  return [...byLabels.values()].flatMap<LabelGroup>(({ dims: names, variables: columns, labels }) =>
    names.length === 1
      ? [{ dim: names[0], variables: columns, labels }]
      : [
          ...names.map((dim) => ({ dim, variables: [], labels })),
          ...(columns.length ? [{ dim: null, variables: columns, labels }] : []),
        ],
  );
}
