import { choice, el, message } from './dom';
import { Engine, type PriorPredictive, type SamplerInfo } from './engine';
import * as inspect from './inspect';
import { readLink, writeLink, type SharedModel } from './link';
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

/** What Reset returns to: an example, or a model opened from a link. */
type Original = {
  title: string;
  source: string;
  data: string;
  scaleDims: Preset['scaleDims'];
  note?: string;
};

type Tab = 'compiler' | 'summary' | 'traces' | 'predictive' | 'loo';

/** A result and the editor contents it came from. */
type Made<T> = { value: T; from: string };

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
  const status = part('status');
  const description = part('description');
  const notice = part('notice');
  const stale = part('stale');
  const sourceLabel = part('source-label');
  const share = part<HTMLButtonElement>('share');
  const scale = part<HTMLButtonElement>('scale');
  const reset = part<HTMLButtonElement>('reset');
  const importStan = part<HTMLButtonElement>('import');
  const format = part<HTMLButtonElement>('format');
  const prior = part<HTMLButtonElement>('prior');
  const sampler = part<HTMLSelectElement>('sampler');
  const chains = part<HTMLInputElement>('chains');
  const warmup = part<HTMLInputElement>('warmup');
  const draws = part<HTMLInputElement>('draws');
  const actions = [...root.querySelectorAll<HTMLButtonElement>('[data-pg-action]')];
  const examples = [...root.querySelectorAll<HTMLButtonElement>('[data-preset]')];
  const tabs = [...root.querySelectorAll<HTMLButtonElement>('[data-tab]')];
  const panel = (tab: Tab) => part(`panel-${tab}`);

  const fromPreset = (p: Preset): Original => ({ ...p, data: prettyJson(p.data) });

  let engine: Engine | null = null;
  let samplers: SamplerInfo[] = [];
  let original = fromPreset(presets[0]);
  let tab: Tab = 'compiler';
  let run: Made<inspect.Run> | null = null;
  let priors: Made<PriorPredictive> | null = null;
  let predictiveKind: 'prior' | 'posterior' = 'posterior';
  const choices = inspect.freshChoices();

  /* ---------- tabs ---------- */

  const editors = () => JSON.stringify([source.value, data.value]);

  const markStale = () => {
    const shown = tab === 'predictive' && predictiveKind === 'prior' ? priors : run;
    stale.hidden = tab === 'compiler' || !shown || shown.from === editors();
  };

  const open = (next: Tab) => {
    tab = next;
    for (const button of tabs) {
      const selected = button.dataset.tab === next;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
      panel(button.dataset.tab as Tab).hidden = !selected;
      // On a phone the row of tabs scrolls sideways.
      if (selected && button.parentElement) {
        const row = button.parentElement;
        row.scrollLeft = button.offsetLeft - (row.clientWidth - button.offsetWidth) / 2;
      }
    }
    markStale();
  };

  const fill = (name: Tab, ...nodes: Node[]) => {
    panel(name).replaceChildren(...nodes);
    panel(name).scrollTop = 0;
  };

  const flag = (name: Tab, on: boolean) => {
    const button = tabs.find((t) => t.dataset.tab === name);
    button?.querySelector('.num-pg-flag')?.remove();
    if (!on) return;
    const mark = el('span', 'num-pg-flag', '!');
    mark.setAttribute('role', 'img');
    mark.setAttribute('aria-label', 'needs attention');
    button?.append(mark);
  };

  const showRun = () => {
    if (run) {
      fill('summary', ...inspect.summary(run.value));
      fill('traces', ...inspect.traces(run.value, choices));
      fill('loo', ...inspect.loo(run.value));
    } else {
      const empty = (text: string) => el('div', 'num-pg-empty', message(text));
      fill('summary', empty('Select Sample to estimate the posterior.'));
      fill('traces', empty('Select Sample to draw the chains.'));
      fill('loo', empty('Select Sample to estimate how well the model predicts new observations.'));
    }
    flag('summary', !!run && inspect.summaryNeedsCare(run.value));
    flag('loo', !!run && inspect.looNeedsCare(run.value));
    showPredictive();
  };

  const showPredictive = () => {
    const pick = choice(
      'Predictive check',
      [
        ['posterior', 'Posterior (PPC)'],
        ['prior', 'Prior (Prior-PC)'],
      ],
      predictiveKind,
      (kind) => {
        predictiveKind = kind;
        if (kind === 'prior' && engine?.simulatesPriors && priors?.from !== editors()) {
          void start('prior', false);
        } else {
          showPredictive();
          panel('predictive').querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
        }
        markStale();
      },
    );
    fill('predictive', pick, ...predictiveBody());
  };

  const predictiveBody = (): Node[] => {
    if (predictiveKind === 'prior') {
      if (priors) {
        return inspect.predictive('prior', priors.value.n_draws, priors.value.observables, choices);
      }
      return [
        el(
          'div',
          'num-pg-empty',
          message(
            engine && !engine.simulatesPriors
              ? 'This build of the compiler cannot simulate from the priors. Reload the page to get the current one.'
              : 'Select Prior predictive to simulate data from the priors. It does not need a sampling run.',
          ),
        ),
      ];
    }
    if (!run) {
      return [
        el('div', 'num-pg-empty', message('Select Sample to compare the data with data simulated from the posterior.')),
      ];
    }
    const { ppc } = run.value;
    if (!ppc?.available) return [inspect.noPosteriorPredictive(ppc?.reason, !ppc)];
    return inspect.predictive('posterior', ppc.n_draws_used, ppc.observables, choices);
  };

  /* ---------- editors ---------- */

  const refresh = () => {
    const stan = isStan(source.value);
    sourceLabel.textContent = stan ? 'Model (Stan)' : 'Model (.num)';
    importStan.hidden = !stan;
    format.hidden = stan;
    scale.hidden = original.scaleDims === null;
    reset.hidden = data.value === original.data && source.value === original.source;
    prior.hidden = !!engine && !engine.simulatesPriors;
    const info = samplers.find((s) => s.id === sampler.value);
    warmup.disabled = info?.uses_warmup === false;
    sampler.title = info?.description ?? '';
    markStale();
  };

  /** Puts a model in the editors and drops the results of the previous one. */
  const load = (next: Original) => {
    original = next;
    source.value = next.source;
    data.value = next.data;
    run = null;
    priors = null;
    predictiveKind = 'posterior';
    showRun();
    open('compiler');
    refresh();
    return start('explain', false);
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

  /* ---------- commands ---------- */

  const compiler = (...nodes: Node[]) => {
    fill('compiler', ...nodes);
    open('compiler');
  };

  const explain = async (e: Engine, dataJson: string, ...before: Node[]) => {
    const { num, notes } = await toNum(e);
    const checked = await e.check(num);
    if (!checked.ok) return compiler(...before, ...notes, diagnostics(checked));
    const result = await e.explain(num, dataJson);
    const unsized = checked.dims?.length && /^\s*(\{\s*\})?\s*$/.test(dataJson);
    compiler(
      ...before,
      ...notes,
      ...(unsized
        ? [message('Add data to see the real size. Until then, a dimension without a size counts as 1.')]
        : []),
      views.dimensions(result),
      views.pipeline(result),
      views.code(result.explain_text),
    );
  };

  /** The program if it passes its checks. If not, the Compiler tab shows why. */
  const checkedNum = async (e: Engine): Promise<string | null> => {
    const { num, notes } = await toNum(e);
    const checked = await e.check(num);
    if (checked.ok) return num;
    compiler(...notes, diagnostics(checked));
    return null;
  };

  type Command = {
    done: string;
    /** The tab that reports a failure. */
    tab: Tab;
    act: (e: Engine) => Promise<void>;
  };

  const commands: Record<string, Command> = {
    check: {
      done: 'Checked',
      tab: 'compiler',
      async act(e) {
        const { num, notes } = await toNum(e);
        const result = await e.check(num);
        compiler(
          ...notes,
          result.ok ? views.checked(result) : diagnostics(result),
          views.raw(result),
        );
      },
    },
    format: {
      done: 'Formatted',
      tab: 'compiler',
      async act(e) {
        source.value = await e.format(source.value);
        compiler(message('Formatted source.'));
      },
    },
    import: {
      done: 'Converted',
      tab: 'compiler',
      async act(e) {
        const result = await e.importStan(source.value);
        source.value = result.num_source;
        compiler(views.imported(result, 'Converted Stan program to .num.'));
      },
    },
    explain: { done: 'Explained', tab: 'compiler', act: (e) => explain(e, data.value) },
    // Scaling only needs dimension sizes, so leave the Data editor untouched.
    scale: {
      done: 'Explained at scale',
      tab: 'compiler',
      act(e) {
        const sizes = Object.entries(original.scaleDims ?? {})
          .map(([dim, size]) => `${dim} = ${size.toLocaleString()}`)
          .join(', ');
        const note = message(`Explained with ${sizes} without changing the data editor.`);
        return explain(e, JSON.stringify(original.scaleDims), note);
      },
    },
    sample: {
      done: 'Sampled',
      tab: 'summary',
      async act(e) {
        const from = editors();
        const program = await checkedNum(e);
        if (program === null) return;
        const began = performance.now();
        const result = await e.sample(program, data.value, {
          sampler: sampler.value,
          chains: setting(chains),
          warmup: setting(warmup),
          draws: setting(draws),
        });
        run = { value: { ...result, wall_ms: performance.now() - began }, from };
        predictiveKind = 'posterior';
        showRun();
        // Sampling again keeps the tab the reader is comparing.
        open(tab === 'compiler' ? 'summary' : tab);
      },
    },
    prior: {
      done: 'Simulated from the priors',
      tab: 'predictive',
      async act(e) {
        predictiveKind = 'prior';
        const from = editors();
        const program = await checkedNum(e);
        if (program === null) return;
        priors = null;
        priors = { value: await e.priorPredictive(program, data.value), from };
        showPredictive();
        open('predictive');
      },
    },
  };

  const fail = (command: Command, err: unknown) => {
    const failure = views.failure(err instanceof Error ? err.message : String(err));
    if (command === commands.sample) {
      run = null;
      showRun();
    }
    if (command === commands.prior) {
      showPredictive();
      panel('predictive').querySelector('.num-pg-empty')?.replaceWith(failure);
    } else {
      fill(command.tab, failure);
    }
    open(command.tab);
  };

  /** Settles when no command is running. */
  let idle: Promise<void> = Promise.resolve();

  const start = (name: string, reveal = true): Promise<void> => {
    if (engine && !root.hasAttribute('aria-busy')) idle = execute(engine, name, reveal);
    return idle;
  };

  const execute = async (e: Engine, name: string, reveal: boolean) => {
    const command = commands[name];
    const buttons = [...actions, scale, reset];
    for (const button of buttons) button.disabled = true;
    root.setAttribute('aria-busy', 'true');
    status.textContent = 'Running…';
    // Sampling blocks the page, so let the browser paint the status first.
    await new Promise((resolve) => setTimeout(resolve, 20));
    const began = performance.now();
    try {
      await command.act(e);
      const ms = performance.now() - began;
      status.textContent = `${command.done} in ${ms < 10 ? ms.toFixed(1) : ms.toFixed(0)} ms`;
    } catch (err) {
      fail(command, err);
      status.textContent = '';
    }
    for (const button of buttons) button.disabled = false;
    root.removeAttribute('aria-busy');
    refresh();
    // On a narrow screen the results are below the editors.
    const results = part('results');
    if (reveal && results.getBoundingClientRect().top > innerHeight * 0.75) {
      const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
      results.scrollIntoView({ behavior: still ? 'auto' : 'smooth' });
    }
  };

  /* ---------- links ---------- */

  const announce = (tone: string, ...children: (Node | string)[]) => {
    const close = el('button', '', 'Dismiss');
    close.type = 'button';
    close.addEventListener('click', () => {
      notice.hidden = true;
    });
    notice.className = `num-pg-notice ${tone}`;
    notice.replaceChildren(el('div', '', ...children), close);
    notice.hidden = false;
  };

  const choosePreset = (preset: Preset) => {
    description.textContent = preset.description;
    description.hidden = false;
    notice.hidden = true;
    for (const b of examples) b.setAttribute('aria-pressed', String(b.dataset.preset === preset.id));
    // The address must not claim to hold a model that is no longer in the editors.
    if (/^#v1(-raw)?=/.test(location.hash)) {
      history.replaceState(history.state, '', location.pathname + location.search);
    }
    return load(fromPreset(preset));
  };

  const openShared = (model: SharedModel) => {
    description.hidden = true;
    for (const b of examples) b.setAttribute('aria-pressed', 'false');
    announce(
      '',
      el('strong', '', model.name ?? 'Shared model'),
      el('p', '', model.data ? 'Opened from a link with its data.' : 'Opened from a link without data.'),
      ...(model.note ? [el('p', '', ...withLinks(model.note))] : []),
      ...cameFrom(),
    );
    return load({
      title: model.name ?? 'Shared model',
      source: model.source,
      data: model.data ? prettyJson(model.data) : '{}',
      scaleDims: null,
      note: model.note,
    });
  };

  /** Opens the model in the address. Returns false if there is none. */
  const followLink = async (): Promise<boolean> => {
    const { hash } = location;
    try {
      const model = await readLink(hash);
      // Another link may have arrived while this one was unpacked.
      if (!model || hash !== location.hash) return false;
      await idle;
      await openShared(model);
      return true;
    } catch (err) {
      announce(
        'is-err',
        el('strong', '', 'This playground link did not open'),
        el('p', '', `It could not be read because ${err instanceof Error ? err.message : err}`),
        el('p', '', 'Copy the whole link and open it again. The model below did not change.'),
      );
      return false;
    }
  };

  const copyLink = async () => {
    let model: SharedModel;
    try {
      const values = data.value.trim() ? JSON.parse(data.value) : undefined;
      if (values !== undefined && (typeof values !== 'object' || !values || Array.isArray(values))) {
        throw new Error('not an object');
      }
      model = {
        name: original.title,
        source: source.value,
        data: values && Object.keys(values).length ? values : undefined,
        note: data.value === original.data ? original.note : undefined,
      };
    } catch {
      announce(
        'is-err',
        el('strong', '', 'The link was not copied'),
        el('p', '', 'Data must be a JSON object. Correct it, then select Copy link again.'),
      );
      return;
    }
    let link: string;
    try {
      link = await writeLink(location.origin + location.pathname, model);
    } catch (err) {
      announce(
        'is-err',
        el('strong', '', 'The link was not copied'),
        el('p', '', `The link could not be made because ${err instanceof Error ? err.message : err}`),
        el('p', '', 'Remove some of the data, then select Copy link again.'),
      );
      return;
    }
    try {
      await navigator.clipboard.writeText(link);
      status.textContent = `Copied a link of ${link.length.toLocaleString()} characters`;
      share.textContent = 'Link copied';
      setTimeout(() => {
        share.textContent = 'Copy link';
      }, 2000);
    } catch {
      const field = el('input');
      field.readOnly = true;
      field.value = link;
      field.setAttribute('aria-label', 'Playground link');
      announce('', el('p', '', 'The browser did not allow copying. Copy the link here:'), field);
      field.select();
    }
  };

  /* ---------- wiring ---------- */

  for (const button of examples) {
    button.addEventListener('click', () => {
      const next = presets.find((p) => p.id === button.dataset.preset);
      if (next && !root.hasAttribute('aria-busy')) void choosePreset(next);
    });
  }
  for (const button of actions) {
    button.addEventListener('click', () => void start(button.dataset.pgAction ?? ''));
  }
  scale.addEventListener('click', () => void start('scale'));
  reset.addEventListener('click', () => {
    if (!root.hasAttribute('aria-busy')) void load(original);
  });
  share.addEventListener('click', () => void copyLink());
  for (const input of [source, data, sampler]) input.addEventListener('input', refresh);
  tabs.forEach((button, i) => {
    button.addEventListener('click', () => open(button.dataset.tab as Tab));
    button.addEventListener('keydown', (event) => {
      const next = {
        ArrowLeft: i - 1,
        ArrowRight: i + 1,
        Home: 0,
        End: tabs.length - 1,
      }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      const target = tabs[(next + tabs.length) % tabs.length];
      open(target.dataset.tab as Tab);
      target.focus();
    });
  });

  showRun();
  open('compiler');
  // Fill the editors from the link at once. The compiler can take seconds to arrive.
  let linked = shown().then(followLink);
  window.addEventListener('hashchange', () => {
    linked = linked.then(followLink);
  });

  shown()
    .then(() => Engine.load(root.dataset.wasmEntry ?? ''))
    .then(
      async (loaded) => {
        await linked;
        engine = loaded;
        samplers = loaded.samplers;
        sampler.replaceChildren(...samplers.map((s) => new Option(s.label, s.id)));
        // Keep anything typed while the compiler was loading.
        refresh();
        showPredictive();
        void start('explain', false);
      },
      () => {
        status.textContent = 'Unavailable';
        fill(
          'compiler',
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

/** A link back to the Numenomics page that opened this one, if the browser says which. */
function cameFrom(): Node[] {
  if (!document.referrer) return [];
  const { origin, protocol, hostname } = new URL(document.referrer);
  if (origin === location.origin || protocol !== 'https:' || !isOurs(hostname)) return [];
  const link = el('a', '', `Return to ${hostname}`);
  link.href = document.referrer;
  return [el('p', '', link)];
}

const isOurs = (hostname: string) => /(^|\.)numenomics\.com$/.test(hostname);

/**
 * Anyone can write a note, so only our own addresses become links. Others stay as text.
 */
function withLinks(text: string): (Node | string)[] {
  return text.split(/(https:\/\/[^\s<>"']*[^\s<>"'.,;:!?)\]])/).map((piece, i) => {
    if (i % 2 === 0 || !URL.canParse(piece)) return piece;
    const { hostname, pathname } = new URL(piece);
    const ours =
      isOurs(hostname) || (hostname === 'github.com' && /^\/numenomics\//i.test(pathname));
    if (!ours) return piece;
    const link = el('a', '', piece);
    link.href = piece;
    link.rel = 'noopener';
    return link;
  });
}

function diagnostics(result: { diagnostics: Parameters<typeof views.diagnostic>[0][] }): Node {
  return el('div', 'num-pg-stack', ...result.diagnostics.map(views.diagnostic));
}
