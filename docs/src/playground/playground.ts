import { Engine, type SamplerInfo } from './engine';
import * as views from './views';

export type Preset = {
  id: string;
  title: string;
  description: string;
  source: string;
  data: Record<string, unknown>;
  /** Dimension sizes alone, for explaining the model at a scale with no data. */
  scaleDims: Record<string, number> | null;
};

/** `.num` models are named (`model schools[...]`); Stan blocks are not. */
export const isStan = (source: string): boolean =>
  /\b(functions|data|parameters|model)\s*\{/.test(
    source.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, ' '),
  );

export const prettyJson = (value: unknown): string =>
  // Keep the innermost lists on one line; one number per line hides everything else.
  JSON.stringify(value, null, 2).replace(/[[{][^[\]{}]*[\]}]/g, (list) =>
    list.replace(/\s+/g, ' ').replace('[ ', '[').replace(' ]', ']'),
  );

export function mount(root: HTMLElement, presets: Preset[]): void {
  const part = <T extends HTMLElement>(name: string): T => {
    const node = root.querySelector<T>(`[data-pg="${name}"]`);
    if (!node) throw new Error(`playground: missing ${name}`);
    return node;
  };
  const source = part<HTMLTextAreaElement>('source');
  const data = part<HTMLTextAreaElement>('data');
  const output = part('output');
  const status = part('status');
  const description = part('description');
  const sourceLabel = part('source-label');
  const scale = part<HTMLButtonElement>('scale');
  const reset = part<HTMLButtonElement>('reset');
  const importStan = part<HTMLButtonElement>('import');
  const format = part<HTMLButtonElement>('format');
  const sampler = part<HTMLSelectElement>('sampler');
  const chains = part<HTMLInputElement>('chains');
  const warmup = part<HTMLInputElement>('warmup');
  const draws = part<HTMLInputElement>('draws');
  const actions = [...root.querySelectorAll<HTMLButtonElement>('[data-pg-action]')];
  const tabs = [...root.querySelectorAll<HTMLButtonElement>('[data-preset]')];

  let engine: Engine | null = null;
  let samplers: SamplerInfo[] = [];
  let preset = presets[0];

  const show = (...nodes: Node[]) => output.replaceChildren(...nodes);
  const exampleData = () => prettyJson(preset.data);

  const refresh = () => {
    const stan = isStan(source.value);
    sourceLabel.textContent = stan ? 'Model (Stan)' : 'Model (.num)';
    importStan.hidden = !stan;
    format.hidden = stan;
    scale.hidden = preset.scaleDims === null;
    reset.hidden = data.value === exampleData() && source.value === preset.source;
    const info = samplers.find((s) => s.id === sampler.value);
    warmup.disabled = info?.uses_warmup === false;
    sampler.title = info?.description ?? '';
  };

  /** The `.num` program to compile, plus a note if it came from Stan. */
  const toNum = async (e: Engine): Promise<{ num: string; notes: Node[] }> => {
    if (!isStan(source.value)) return { num: source.value, notes: [] };
    const result = await e.importStan(source.value);
    return {
      num: result.num_source,
      notes: [views.imported(result)],
    };
  };

  const setting = (input: HTMLInputElement): number => {
    const clamped = Math.min(
      Number(input.max),
      Math.max(Number(input.min), Math.round(Number(input.value)) || Number(input.defaultValue)),
    );
    input.value = String(clamped);
    return clamped;
  };

  const explain = async (e: Engine, dataJson: string): Promise<Node[]> => {
    const { num, notes } = await toNum(e);
    const checked = await e.check(num);
    if (!checked.ok) return [...notes, diagnostics(checked)];
    const result = await e.explain(num, dataJson);
    return [
      ...notes,
      views.dimensions(result),
      views.pipeline(result),
      views.code(result.explain_text),
    ];
  };

  const actionLabels: Record<string, string> = {
    check: 'Checked',
    format: 'Formatted',
    import: 'Converted',
    explain: 'Explained',
    scale: 'Explained at scale',
    sample: 'Sampled',
  };

  /** Each action returns the panels to show. A model that fails its checks never gets further. */
  const commands: Record<string, (e: Engine) => Promise<Node[]>> = {
    async check(e) {
      const { num, notes } = await toNum(e);
      const result = await e.check(num);
      return [...notes, result.ok ? views.checked(result) : diagnostics(result), views.raw(result)];
    },
    async format(e) {
      source.value = await e.format(source.value);
      return [views.message('Formatted source.')];
    },
    async import(e) {
      const result = await e.importStan(source.value);
      source.value = result.num_source;
      return [views.imported(result, 'Converted Stan program to .num.')];
    },
    explain: (e) => explain(e, data.value),
    // Scaling only needs dimension sizes, so leave the Data editor untouched.
    async scale(e) {
      const sizes = Object.entries(preset.scaleDims ?? {})
        .map(([dim, size]) => `${dim} = ${size.toLocaleString()}`)
        .join(', ');
      const note = views.message(`Explained with ${sizes} without changing the data editor.`);
      return [note, ...(await explain(e, JSON.stringify(preset.scaleDims)))];
    },
    async sample(e) {
      const { num, notes } = await toNum(e);
      const checked = await e.check(num);
      if (!checked.ok) return [...notes, diagnostics(checked)];
      const result = await e.sample(num, data.value, {
        sampler: sampler.value,
        chains: setting(chains),
        warmup: setting(warmup),
        draws: setting(draws),
      });
      return [...notes, ...views.posterior(result), views.raw(result)];
    },
  };

  const run = async (name: string) => {
    if (!engine) return;
    for (const button of [...actions, scale, reset]) button.disabled = true;
    root.setAttribute('aria-busy', 'true');
    status.textContent = 'Running…';
    // Sampling blocks the page, so let the browser paint the status first.
    await new Promise((resolve) => setTimeout(resolve, 20));
    const start = performance.now();
    try {
      const panels = await commands[name](engine);
      const ms = performance.now() - start;
      show(...panels);
      const verb = actionLabels[name] ?? `${name[0].toUpperCase()}${name.slice(1)}`;
      status.textContent = `${verb} in ${ms < 10 ? ms.toFixed(1) : ms.toFixed(0)} ms`;
    } catch (err) {
      show(views.failure(err instanceof Error ? err.message : String(err)));
      status.textContent = '';
    }
    output.scrollTop = 0;
    for (const button of [...actions, scale, reset]) button.disabled = false;
    root.removeAttribute('aria-busy');
    refresh();
  };

  const load = () => {
    source.value = preset.source;
    data.value = exampleData();
    refresh();
    return run('explain');
  };

  for (const tab of tabs) {
    tab.addEventListener('click', () => {
      const next = presets.find((p) => p.id === tab.dataset.preset);
      if (!next || root.hasAttribute('aria-busy')) return;
      preset = next;
      description.textContent = preset.description;
      for (const other of tabs) other.setAttribute('aria-pressed', String(other === tab));
      void load();
    });
  }
  for (const button of actions) {
    button.addEventListener('click', () => void run(button.dataset.pgAction ?? ''));
  }
  scale.addEventListener('click', () => {
    if (root.hasAttribute('aria-busy')) return;
    void run('scale');
  });
  reset.addEventListener('click', () => {
    if (root.hasAttribute('aria-busy')) return;
    void load();
  });
  for (const input of [source, data, sampler]) input.addEventListener('input', refresh);

  shown()
    .then(() => Engine.load(root.dataset.wasmEntry ?? ''))
    .then(
    (loaded) => {
      engine = loaded;
      samplers = loaded.samplers;
      sampler.replaceChildren(...samplers.map((s) => new Option(s.label, s.id)));
      // Keep anything typed while the compiler was loading.
      refresh();
      void run('explain');
    },
    () => {
      status.textContent = 'Unavailable';
      show(
        views.failure(
          'Could not load the WebAssembly compiler. Reload the page or run models locally with the CLI.',
        ),
      );
    },
  );
}

/** Resolves at once, or when a page that was prerendered on hover is opened. */
function shown(): Promise<unknown> {
  // `prerendering` is not in the DOM type library yet.
  return (document as { prerendering?: boolean }).prerendering
    ? new Promise((resolve) =>
        document.addEventListener('prerenderingchange', resolve, { once: true }),
      )
    : Promise.resolve();
}

function diagnostics(result: { diagnostics: Parameters<typeof views.diagnostic>[0][] }): Node {
  const list = document.createElement('div');
  list.className = 'num-pg-stack';
  list.append(...result.diagnostics.map(views.diagnostic));
  return list;
}
