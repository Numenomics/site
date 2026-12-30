import { dataImport } from './dataimport';
import { choice, el, message } from './dom';
import { downloadBar } from './download';
import { Engine, type PriorPredictive, type Sampled, type SamplerInfo } from './engine';
import * as inspect from './inspect';
import { readLink, writeLink, type SharedModel } from './link';
import { isAbort, type ChainRequest } from './pool';
import { projectBar, type Workspace } from './projectbar';
import { openProjects, type Project, type Settings } from './projects';
import {
  advice,
  assess,
  checksProvenance,
  duration,
  expectedMs,
  fitReport,
  pace,
  provenanceNote,
  type ChecksProvenance,
  type Estimate,
  type Pace,
} from './resources';
import { runStrip } from './runstrip';
import type { Encodings } from './tabular';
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

/** What Reset returns to: an example, a saved project, or a model opened from a link. */
type Original = {
  title: string;
  source: string;
  data: string;
  scaleDims: Preset['scaleDims'];
  note?: string;
  encodings?: Encodings;
};

/** What New puts in the editors. */
const STARTER: Original = {
  title: 'Untitled',
  source: `model untitled[Obs](y: real[Obs]) {
    mu ~ normal(0, 10)
    sigma: positive ~ half_normal(5)
    plate i in Obs {
        observe y[i] ~ normal(mu, sigma)
    }
}
`,
  data: '{\n  "dims": { "Obs": 5 },\n  "y": [1.2, 0.4, 2.1, 1.7, 0.9]\n}',
  scaleDims: null,
};

/** Counts cross into Wasm as 32-bit numbers. A larger one would wrap around to a small one. */
const MAX_COUNT = 2 ** 32 - 1;

/** Checks that take longer than this wait until the reader asks for them. */
const QUICK_CHECKS_MS = 15_000;

type Tab = 'compiler' | 'summary' | 'traces' | 'predictive' | 'loo';

/** A result and the editor contents it came from. */
type Made<T> = { value: T; from: string };

/** A sampling run with all that is needed to repeat or export it. */
type Fit = Made<inspect.Run> & {
  request: ChainRequest;
  draws: Sampled['draws'];
  encodings?: Encodings;
  /** How the predictive check and PSIS-LOO stand. Without workers they arrive with the run. */
  checks: 'done' | 'offered' | 'running' | { failed: string };
  provenance: ChecksProvenance;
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
  const seed = part<HTMLInputElement>('seed');
  const workers = part<HTMLInputElement>('workers');
  const sample = part<HTMLButtonElement>('sample');
  const download = part('download');
  const actions = [...root.querySelectorAll<HTMLButtonElement>('[data-pg-action]')];
  const examples = [...root.querySelectorAll<HTMLButtonElement>('[data-preset]')];
  const tabs = [...root.querySelectorAll<HTMLButtonElement>('[data-tab]')];
  const panel = (tab: Tab) => part(`panel-${tab}`);

  const fromPreset = (p: Preset): Original => ({ ...p, data: prettyJson(p.data) });

  let engine: Engine | null = null;
  let samplers: SamplerInfo[] = [];
  let original = fromPreset(presets[0]);
  let tab: Tab = 'compiler';
  let run: Fit | null = null;
  let priors: Made<PriorPredictive> | null = null;
  let predictiveKind: 'prior' | 'posterior' = 'posterior';
  const choices = inspect.freshChoices();
  let encodings: Made<Encodings> | null = null;
  let estimate: Estimate | null = null;
  let lastPace: Pace | null = null;
  /** Stops the sampling run in progress. */
  let sampling: AbortController | null = null;
  /** Stops the predictive check and PSIS-LOO of the last run. */
  let checking: AbortController | null = null;

  const strip = runStrip(part('run'), part('run-live'), () => sampling?.abort());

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
    } else {
      const empty = (text: string) => el('div', 'num-pg-empty', message(text));
      fill('summary', empty('Select Sample to estimate the posterior.'));
      fill('traces', empty('Select Sample to draw the chains.'));
    }
    flag('summary', !!run && inspect.summaryNeedsCare(run.value));
    showChecks();
    showDownload();
  };

  const showChecks = () => {
    if (!run) {
      fill('loo', el('div', 'num-pg-empty', message('Select Sample to estimate how well the model predicts new observations.')));
    } else {
      fill('loo', ...(waiting(run) ?? [...provenance(run), ...inspect.loo(run.value)]));
    }
    flag('loo', !!run && inspect.looNeedsCare(run.value));
    showPredictive();
  };

  /** What to show until the predictive check and PSIS-LOO are ready. Null once they are. */
  const waiting = (fit: Fit): Node[] | null => {
    if (fit.checks === 'done') return null;
    const act = (text: string, run: () => void) => {
      const button = el('button', '', text);
      button.type = 'button';
      button.addEventListener('click', run);
      return button;
    };
    const separate =
      fit.request.sampler === 'cascade'
        ? 'Cascade uses other random numbers when its chains share a worker, so these checks come from a separate run with the same settings.'
        : 'This samples the same chains again in one worker, because the draws alone do not hold the simulated data.';
    if (fit.checks === 'running') {
      return [
        el(
          'div',
          'num-pg-empty',
          el('strong', '', 'Computing predictive checks'),
          el('p', '', 'You can read the other tabs while this runs.'),
          act('Stop checks', () => checking?.abort()),
        ),
      ];
    }
    const failed = typeof fit.checks === 'object' ? fit.checks.failed : null;
    const ms = fit.value.total_cpu_ms;
    return [
      ...(failed ? [views.failure(failed)] : []),
      el(
        'div',
        'num-pg-empty',
        el('strong', '', 'Predictive checks are not computed yet'),
        el('p', '', `${separate}${ms ? ` It takes about ${duration(ms)}.` : ''}`),
        act('Compute checks', () => void runChecks(fit)),
      ),
    ];
  };

  /** Stays with the finished checks if they do not describe the draws of the run. */
  const provenance = ({ provenance: from }: Fit): Node[] => {
    const text = provenanceNote(from);
    return text ? [el('p', 'num-pg-provenance', text)] : [];
  };

  const runChecks = async (fit: Fit) => {
    if (!engine) return;
    checking?.abort();
    const mine = (checking = new AbortController());
    fit.checks = 'running';
    showChecks();
    try {
      Object.assign(fit.value, await engine.checks(fit.request, mine.signal));
      fit.checks = 'done';
    } catch (err) {
      fit.checks = isAbort(err) ? 'offered' : { failed: (err as Error).message };
    }
    // Another run may have replaced this one.
    if (run === fit) showChecks();
  };

  const showDownload = () => {
    const fit = run;
    const e = engine;
    download.hidden = !fit;
    if (!fit || !e) return;
    const all = fit.draws;
    if (!all) {
      download.replaceChildren(
        el('p', 'num-pg-muted', 'This browser cannot run Web Workers, which the fit bundle needs. Use another browser to download the draws.'),
      );
      return;
    }
    const bar = downloadBar(
      {
        name: fit.value.model_name ?? 'model',
        drawBytes: all.byteLength,
        make: (csv) =>
          e.bundle(
            fit.request,
            { fit: fit.value, draws: all },
            fitReport(fit.value, {
              seed: Number(fit.request.seed),
              encodings: fit.encodings,
              provenance: fit.provenance,
            }),
            csv,
          ),
      },
      (reason) =>
        announce('is-err', el('strong', '', 'The bundle was not made'), el('p', '', reason)),
    );
    download.replaceChildren(...bar);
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
    const pending = waiting(run);
    if (pending) return pending;
    const { ppc } = run.value;
    if (!ppc?.available) return [inspect.noPosteriorPredictive(ppc?.reason, !ppc)];
    return [
      ...provenance(run),
      ...inspect.predictive('posterior', ppc.n_draws_used, ppc.observables, choices),
    ];
  };

  /* ---------- editors ---------- */

  const refresh = () => {
    const stan = isStan(source.value);
    sourceLabel.textContent = stan ? 'Model (Stan)' : 'Model (.num)';
    importStan.hidden = !stan;
    format.hidden = stan;
    scale.hidden = original.scaleDims === null;
    reset.hidden = !edited();
    reset.textContent = projects?.saved ? 'Discard changes' : 'Reset example';
    prior.hidden = !!engine && !engine.simulatesPriors;
    const info = samplers.find((s) => s.id === sampler.value);
    warmup.disabled = info?.uses_warmup === false;
    sampler.title = info?.description ?? '';
    markStale();
    projects?.bar.refresh();
    resize();
  };

  const edited = () => data.value !== original.data || source.value !== original.source;

  /* ---------- size of the next run ---------- */

  let measuring = 0;
  let measured = 0;

  /** Measures the run after the reader stops typing. */
  const resize = () => {
    clearTimeout(measuring);
    if (engine) measuring = window.setTimeout(() => void measure(), 250);
  };

  const paceKey = () => JSON.stringify([editors(), sampler.value]);

  const measure = async () => {
    const e = engine;
    if (!e || sampling) return;
    const mine = (measured += 1);
    let next: Estimate | null = null;
    try {
      const program = isStan(source.value)
        ? (await e.importStan(source.value)).num_source
        : source.value;
      next = await e.estimate(program, data.value, settings());
    } catch {
      // Explain and Sample report what is wrong.
    }
    if (mine !== measured || sampling) return;
    estimate = next;
    sample.disabled = busy || blocked();
    if (!next) {
      strip.message('The size of the run appears here once the model and data are valid.');
      return;
    }
    const ms = lastPace?.key === paceKey() ? expectedMs(next, lastPace, workerCount()) : null;
    strip.estimate(
      next,
      poolSize(),
      ms,
      e.cores === 0 ? 'This browser has no Web Workers, so sampling blocks the page until it ends.' : '',
    );
  };

  /** True while a command runs. */
  let busy = false;
  const setBusy = (value: boolean) => {
    busy = value;
    // Only the results are marked. Screen readers hold back live regions inside a busy element.
    if (value) part('output').setAttribute('aria-busy', 'true');
    else part('output').removeAttribute('aria-busy');
  };

  const blocked = () => !!estimate && assess(estimate, poolSize()).tier === 'blocked';

  /** Puts a model in the editors and drops the results of the previous one. */
  const load = async (next: Original) => {
    importer.cancel();
    // A long run must not keep the reader from opening something else.
    sampling?.abort();
    checking?.abort();
    await idle;
    original = next;
    source.value = next.source;
    data.value = next.data;
    encodings = next.encodings ? { value: next.encodings, from: next.data } : null;
    importer.remember(next.encodings);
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

  /** The number in a field, or the nearest one that is allowed. */
  const setting = (input: HTMLInputElement, max = MAX_COUNT): number => {
    const value = input.value.trim() === '' ? NaN : Math.round(Number(input.value));
    return Math.min(
      Number(input.max) || max,
      Math.max(Number(input.min), Number.isFinite(value) ? value : Number(input.defaultValue)),
    );
  };

  const settings = (): Settings => ({
    sampler: sampler.value,
    chains: setting(chains),
    warmup: setting(warmup),
    draws: setting(draws),
    seed: setting(seed, Number.MAX_SAFE_INTEGER),
  });

  const workerCount = () => setting(workers);
  /** Zero if sampling runs on the page. */
  const poolSize = () => (engine?.cores ? workerCount() : 0);

  const applySettings = (next: Settings) => {
    // A sampler that this build does not have would leave the list empty.
    if ([...sampler.options].some((o) => o.value === next.sampler)) sampler.value = next.sampler;
    else wantedSampler = next.sampler;
    chains.value = String(next.chains);
    warmup.value = String(next.warmup);
    draws.value = String(next.draws);
    seed.value = String(next.seed);
  };
  /** The sampler of a project that was opened before the compiler listed its samplers. */
  let wantedSampler = '';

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
    /** It replaces the model, which stops an import that is on its way. */
    rewrites?: true;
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
      rewrites: true,
      async act(e) {
        source.value = await e.format(source.value);
        // Also stops an import that began during this command.
        importer.edited('model');
        compiler(message('Formatted source.'));
      },
    },
    import: {
      done: 'Converted',
      tab: 'compiler',
      rewrites: true,
      async act(e) {
        const result = await e.importStan(source.value);
        source.value = result.num_source;
        // Also stops an import that began during this command.
        importer.edited('model');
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
        const key = paceKey();
        const { seed: start, ...counts } = settings();
        const labels = encodings?.from === data.value ? encodings.value : undefined;
        const program = await checkedNum(e);
        if (program === null) return;
        const request = { source: program, data: data.value, ...counts, seed: BigInt(start) };
        const size = await e.estimate(program, request.data, counts);
        const { tier } = assess(size, poolSize());
        if (tier === 'blocked') throw new Error(advice(tier));
        checking?.abort();
        const mine = (sampling = new AbortController());
        if (e.cores > 0) strip.begin(counts.chains);
        const began = performance.now();
        let made: Sampled;
        try {
          made = await e.sample(request, {
            workers: workerCount(),
            signal: mine.signal,
            onProgress: strip.update,
          });
        } finally {
          sampling = null;
          if (strip.focused) returnFocus = true;
        }
        const value = { ...made.fit, wall_ms: performance.now() - began };
        lastPace = pace(
          key,
          value.per_chain?.map((c) => c.wall_ms) ?? [value.wall_ms / counts.chains],
          counts.warmup + counts.draws,
        );
        const cpu = value.total_cpu_ms ?? Infinity;
        run = {
          value,
          from,
          request,
          draws: made.draws,
          encodings: labels,
          checks: value.ppc ? 'done' : 'offered',
          provenance: checksProvenance(counts.sampler, !value.ppc),
        };
        if (run.checks === 'offered' && cpu <= QUICK_CHECKS_MS) void runChecks(run);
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
      checking?.abort();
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

  /** Set when Stop had the focus and is about to disappear. */
  let returnFocus = false;

  /** Settles when no command is running. */
  let idle: Promise<void> = Promise.resolve();

  const start = (name: string, reveal = true): Promise<void> => {
    if (engine && !busy) idle = execute(engine, name, reveal);
    return idle;
  };

  const execute = async (e: Engine, name: string, reveal: boolean) => {
    const command = commands[name];
    const buttons = [...actions, scale, reset];
    for (const button of buttons) button.disabled = true;
    setBusy(true);
    // Before anything waits, so that no import can land while the model is rewritten.
    if (command.rewrites) importer.edited('model');
    status.textContent = name === 'sample' ? 'Sampling…' : 'Running…';
    // Some commands block the page, so let the browser paint the status first.
    await new Promise((resolve) => setTimeout(resolve, 20));
    const began = performance.now();
    try {
      await command.act(e);
      const ms = performance.now() - began;
      status.textContent = `${command.done} in ${ms < 10 ? `${ms.toFixed(1)} ms` : duration(ms)}`;
    } catch (err) {
      if (isAbort(err)) {
        status.textContent = run ? 'Sampling stopped. These are the results of the run before.' : 'Sampling stopped';
        reveal = false;
      } else {
        fail(command, err);
        status.textContent = '';
      }
    }
    for (const button of buttons) button.disabled = false;
    sample.disabled = blocked();
    setBusy(false);
    if (returnFocus) sample.focus();
    returnFocus = false;
    void measure();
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

  /** Notes what the editors hold, and offers to bring it back once something else is open. */
  const keepEdits = (): (() => void) => {
    if (!edited()) return () => {};
    const title = projects?.bar.name || original.title;
    const before = { ...workspace(), original, project: projects?.saved ?? null };
    return () => {
      const back = el('button', '', 'Bring back my changes');
      back.type = 'button';
      back.addEventListener('click', () => {
        notice.hidden = true;
        void (async () => {
          await load({ ...before.original, title });
          source.value = before.source;
          data.value = before.data;
          applySettings(before.settings);
          if (before.encodings) encodings = { value: before.encodings, from: before.data };
          importer.remember(before.encodings);
          attach(before.project, title);
          refresh();
        })();
      });
      const text = `Your changes to ${title} were not saved.`;
      // Keep a message about the thing that just opened.
      if (notice.hidden) announce('', el('p', '', text), back);
      else notice.firstElementChild?.append(el('p', '', text), back);
    };
  };

  const deselectExamples = () => {
    description.hidden = true;
    for (const b of examples) b.setAttribute('aria-pressed', 'false');
  };

  /** The address must not claim to hold a model that is no longer in the editors. */
  const forgetLink = () => {
    if (/^#v1(-raw)?=/.test(location.hash)) {
      history.replaceState(history.state, '', location.pathname + location.search);
    }
  };

  const choosePreset = async (preset: Preset) => {
    const offer = keepEdits();
    description.textContent = preset.description;
    description.hidden = false;
    notice.hidden = true;
    for (const b of examples) b.setAttribute('aria-pressed', String(b.dataset.preset === preset.id));
    forgetLink();
    const loading = load(fromPreset(preset));
    offer();
    await loading;
    attach(null, preset.title);
  };

  const openShared = async (model: SharedModel) => {
    const offer = keepEdits();
    deselectExamples();
    announce(
      '',
      el('strong', '', model.name ?? 'Shared model'),
      el('p', '', model.data ? 'Opened from a link with its data.' : 'Opened from a link without data.'),
      ...(model.note ? [el('p', '', ...withLinks(model.note))] : []),
      ...cameFrom(),
    );
    offer();
    await load({
      title: model.name ?? 'Shared model',
      source: model.source,
      data: model.data ? prettyJson(model.data) : '{}',
      scaleDims: null,
      note: model.note,
    });
    attach(null, model.name ?? 'Shared model');
  };

  /* ---------- projects ---------- */

  let projects: { bar: ReturnType<typeof projectBar>; saved: Project | null } | null = null;

  const attach = (project: Project | null, title: string) => {
    if (!projects) return;
    projects.saved = project;
    projects.bar.attach(project, title);
  };

  const workspace = (): Workspace => ({
    source: source.value,
    data: data.value,
    settings: settings(),
    ...(encodings?.from === data.value && { encodings: encodings.value }),
  });

  const openProject = async (project: Project) => {
    const offer = keepEdits();
    deselectExamples();
    forgetLink();
    notice.hidden = true;
    applySettings(project.settings);
    const loading = load({
      title: project.name,
      source: project.source,
      data: project.data,
      scaleDims: null,
      encodings: project.encodings,
    });
    offer();
    await loading;
    attach(project, project.name);
  };

  void openProjects().then((store) => {
    const bar = projectBar(part('projects'), store, {
      read: workspace,
      open: (project) => void openProject(project),
      create: () => {
        const offer = keepEdits();
        deselectExamples();
        forgetLink();
        notice.hidden = true;
        void load(STARTER).then(() => attach(null, STARTER.title));
        offer();
      },
      saved: (project) => {
        original = {
          title: project.name,
          source: project.source,
          data: project.data,
          scaleDims: original.scaleDims,
          encodings: project.encodings,
        };
        if (projects) projects.saved = project;
        deselectExamples();
        refresh();
      },
      removed: () => {
        if (projects) projects.saved = null;
      },
      fail: (title, reason) => announce('is-err', el('strong', '', title), el('p', '', reason)),
    });
    projects = { bar, saved: null };
    attach(null, original.title);
  });

  /* ---------- data files ---------- */

  const importer = dataImport(part('editors'), part<HTMLInputElement>('file'), part('import-report'), {
    async parse(text, columns) {
      if (!engine) throw new Error('The compiler is still loading. Import the file again in a moment.');
      const program = isStan(source.value)
        ? (await engine.importStan(source.value)).num_source
        : source.value;
      return engine.importTable(program, text, columns);
    },
    apply(next, labels) {
      const before = { data: data.value, encodings };
      data.value = prettyJson(next);
      encodings = labels ? { value: labels, from: data.value } : null;
      refresh();
      return () => {
        data.value = before.data;
        encodings = before.encodings;
        refresh();
      };
    },
  });

  /** Opens the model in the address. Returns false if there is none. */
  const followLink = async (): Promise<boolean> => {
    const { hash } = location;
    try {
      const model = await readLink(hash);
      // Another link may have arrived while this one was unpacked.
      if (!model || hash !== location.hash) return false;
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
        name: projects?.bar.name || original.title,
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
      if (next) void choosePreset(next);
    });
  }
  for (const button of actions) {
    button.addEventListener('click', () => void start(button.dataset.pgAction ?? ''));
  }
  scale.addEventListener('click', () => void start('scale'));
  reset.addEventListener('click', () => {
    if (!busy) void load(original).then(refresh);
  });
  share.addEventListener('click', () => void copyLink());
  for (const input of [source, data, sampler, chains, warmup, draws, seed, workers]) {
    input.addEventListener('input', refresh);
  }
  for (const input of [chains, warmup, draws, seed, workers]) {
    // Shows the number that a run will use.
    input.addEventListener('change', () => {
      input.value = String(setting(input, input === seed ? Number.MAX_SAFE_INTEGER : MAX_COUNT));
      refresh();
    });
  }
  source.addEventListener('input', () => importer.edited('model'));
  data.addEventListener('input', () => importer.edited('data'));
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
        const chosen = wantedSampler || sampler.value;
        sampler.replaceChildren(...samplers.map((s) => new Option(s.label, s.id)));
        if (samplers.some((s) => s.id === chosen)) sampler.value = chosen;
        workers.max = String(Math.max(1, loaded.cores));
        workers.value = workers.defaultValue = workers.max;
        workers.parentElement!.hidden = loaded.cores === 0;
        // Keep anything typed while the compiler was loading.
        refresh();
        showPredictive();
        void start('explain', false);
      },
      () => {
        status.textContent = 'Unavailable';
        strip.message('The compiler is not available.');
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
