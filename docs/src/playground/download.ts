/** The bar under the results that saves a run as a zip. */
import { choice, el } from './dom';
import { bytes, READERS } from './resources';

export type Exportable = {
  name: string;
  /** Size of the draws, which are nearly all of the file. */
  drawBytes: number;
  make: (csv: boolean) => Promise<Uint8Array<ArrayBuffer>>;
};

export function downloadBar(run: Exportable, fail: (reason: string) => void): Node[] {
  const button = el('button', '', 'Download fit bundle');
  button.type = 'button';
  const csv = el('input');
  csv.type = 'checkbox';
  csv.autocomplete = 'off';
  button.addEventListener('click', async () => {
    button.disabled = true;
    button.textContent = 'Preparing…';
    try {
      saveAs(await run.make(csv.checked), `${run.name}-fit.zip`);
    } catch (err) {
      fail((err as Error).message);
    }
    button.disabled = false;
    button.textContent = 'Download fit bundle';
  });

  const code = el('code');
  const copy = el('button', '', 'Copy');
  copy.type = 'button';
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code.textContent ?? '');
      copy.textContent = 'Copied';
    } catch {
      getSelection()?.selectAllChildren(code);
      copy.textContent = 'Selected';
    }
    setTimeout(() => {
      copy.textContent = 'Copy';
    }, 2000);
  });
  const show = (id: string) => {
    code.textContent = READERS.find((r) => r.id === id)!.code;
  };
  show('python');

  return [
    el(
      'div',
      'num-pg-export',
      button,
      el('label', '', csv, 'Include draws.csv'),
      el(
        'span',
        'num-pg-muted',
        `.zip with model.num, data.json, draws.arrow (${bytes(run.drawBytes)}), diagnostics.json`,
      ),
    ),
    el(
      'div',
      'num-pg-export',
      choice(
        'Language that opens draws.arrow',
        READERS.map((r) => [r.id, r.label] as const),
        'python',
        show,
      ),
      el('div', 'num-pg-snippet', code, copy),
    ),
  ];
}

function saveAs(content: Uint8Array<ArrayBuffer>, name: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/zip' }));
  const link = el('a');
  link.href = url;
  link.download = name;
  link.click();
  // Some browsers read the URL only after the click has returned.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
