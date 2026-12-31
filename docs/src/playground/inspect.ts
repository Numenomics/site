/** The inspection panels for one sampling run. Every function returns detached elements. */
import { extent, path, plot, steps, type Frame, type Reading } from './chart.ts';
import {
  convergence,
  coverage,
  describeCoverage,
  needsCare,
  noTreeDepth,
  RHAT_LIMIT,
  treeDepthHits,
  within,
} from './diagnose.ts';
import { choice, dropdown, el, message, num, plural, svg } from './dom.ts';
import type { ChainDiagnostics, Loo, ParamSummary, ParamTrace, PredictiveObservable, SampleResult } from './engine';
import { duration } from './resources.ts';
import { ascending, ecdf, quantile, rankEcdf } from './stats.ts';
import { intervals } from './views.ts';

export type Run = SampleResult & { wall_ms: number };

/** What the reader has picked. It carries over from one run to the next. */
export type Choices = {
  parameter: string;
  curve: 'rank' | 'marginal';
  /** The chain to bring forward, if any. */
  chain: number | null;
  observable: string;
};

export const freshChoices = (): Choices => ({
  parameter: '',
  curve: 'rank',
  chain: null,
  observable: '',
});

const K_LIMIT = 0.7;

export const summaryNeedsCare = (run: Run): boolean =>
  run.divergences > 0 || !!treeDepthHits(run.sampler, run) || run.summaries.some(needsCare);

export const looNeedsCare = ({ loo }: Run): boolean =>
  !!loo?.available && loo.k_counts.bad + loo.k_counts.very_bad > 0;

/* ---------- shared pieces ---------- */

const warning = (title: string, ...body: string[]) =>
  el('div', 'num-pg-card is-warn', el('strong', '', title), ...body.map((t) => el('p', '', t)));

const heading = (text: string, ...aside: (Node | string)[]) =>
  el('div', 'num-pg-heading', el('h3', '', text), ...aside);

const key = (className: string, text: string) =>
  el('span', 'num-pg-key', el('i', className), text);

const unavailable = (title: string, reason: string | undefined, hint: string) =>
  el(
    'div',
    'num-pg-empty',
    el('strong', '', title),
    ...(reason ? [el('p', '', sentence(reason))] : []),
    el('p', '', hint),
  );

/** The compiler's reasons are lower-case fragments with Markdown code marks. */
const sentence = (text: string): string => {
  const clean = text.trim().replaceAll('`', '');
  return `${clean[0]?.toUpperCase() ?? ''}${clean.slice(1)}${/[.!?]$/.test(clean) ? '' : '.'}`;
};

const OLD_BUNDLE = 'This build of the compiler does not return it. Reload the page to get the current one.';

/** A model can have thousands of parameters, and drawing a row for each would freeze the page. */
const MAX_ROWS = 200;
const MAX_INTERVALS = 40;
/** More chains than this are neither readable in one plot nor quick to draw. */
const MAX_PLOTTED_CHAINS = 64;

/** `a`, `a and b`, or `a, b and 3 more`. */
function list(items: (string | number)[], limit = 6): string {
  const shown = items.slice(0, limit).map(String);
  if (items.length > limit) shown.push(`${items.length - limit} more`);
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
}

/* ---------- summary ---------- */

/** A dash in place of a number. The reason shows on hover and is what screen readers say. */
function missing(reason: string): HTMLElement {
  const dash = el('span', '', '—');
  dash.setAttribute('role', 'img');
  dash.setAttribute('aria-label', reason);
  dash.title = reason;
  return dash;
}

const treeDepthCell = (
  sampler: Run['sampler'],
  counts: Pick<Run, 'max_treedepth_hits'>,
): Node | string =>
  treeDepthHits(sampler, counts)?.toLocaleString() ?? missing(noTreeDepth(sampler, counts));

const SAMPLERS: Record<string, string> = { nuts: 'NUTS', cascade: 'Cascade', mams: 'MAMS' };

export function summary(run: Run): Node[] {
  const { orig_dim: before, reduced_dim: after, sampler = 'nuts', divergences } = run;
  const deep = treeDepthHits(run.sampler, run);
  const fact = (term: string, value: Node | string, className = '') =>
    el('div', className, el('dt', '', term), el('dd', '', value));
  const facts = el(
    'dl',
    'num-pg-facts',
    fact('Sampler', SAMPLERS[sampler] ?? sampler),
    fact('Chains × draws', `${run.chains} × ${run.draws.toLocaleString()}`),
    fact('Wall time', duration(run.wall_ms)),
    fact('Divergences', divergences.toLocaleString(), divergences > 0 ? 'is-warn' : ''),
    fact('Max tree depth hits', treeDepthCell(run.sampler, run), deep ? 'is-warn' : ''),
    fact(
      'Dimensions',
      after < before ? `${before.toLocaleString()} → ${after.toLocaleString()}` : `${before.toLocaleString()}`,
    ),
    fact('Certificates', `${run.certificates_verified} verified`),
  );
  const notes: string[] = [];
  if (divergences > 0) {
    notes.push(
      `${plural(divergences, 'divergent transition')} can bias these estimates. Raise Warmup or reparameterize the model.`,
    );
  }
  if (deep) {
    notes.push(
      `${plural(deep, 'transition')} stopped at the maximum tree depth, so the chains move slowly. Check the ESS, then raise Draws or reparameterize the model.`,
    );
  }
  const slow = run.summaries.filter((s) => convergence(s) === 'high');
  if (slow.length > 0) {
    notes.push(
      `R̂ is above ${RHAT_LIMIT} for ${list(slow.map((s) => s.name))}. Raise Draws, then check the traces.`,
    );
  }
  const unknown = run.summaries.filter((s) => convergence(s) === 'undefined');
  if (unknown.length > 0) {
    notes.push(
      `R̂ is not finite for ${list(unknown.map((s) => s.name))}, although the draws are not constant. Chains can be stuck at different values, so do not use these estimates. Check the traces, then raise Warmup or reparameterize the model.`,
    );
  }
  const chart = intervals(run.summaries.slice(0, MAX_INTERVALS));
  return [
    facts,
    ...(notes.length ? [warning('Check this run before you use it', ...notes)] : []),
    table(run),
    ...(chart ? [chart] : []),
    ...(run.per_chain ? [perChain(run.per_chain, run.sampler)] : []),
  ];
}

/** How each chain went. One slow chain, or one with its own step size, can explain a high R̂. */
function perChain(chains: ChainDiagnostics[], sampler: Run['sampler']): HTMLElement {
  const head = [
    'Chain',
    'Time',
    'Divergences',
    'Max tree depth hits',
    'Step size',
    'Gradients',
    'E-BFMI',
  ].map((text) => {
    const cell = el('th', '', text);
    cell.scope = 'col';
    return cell;
  });
  const rows = chains.slice(0, MAX_ROWS).map((c) => {
    const name = el('th', '', `Chain ${c.chain_index + 1}`);
    name.scope = 'row';
    return el(
      'tr',
      '',
      name,
      el('td', '', c.wall_ms === null ? '—' : duration(c.wall_ms)),
      el('td', c.divergences > 0 ? 'is-warn' : '', c.divergences.toLocaleString()),
      el('td', treeDepthHits(sampler, c) ? 'is-warn' : '', treeDepthCell(sampler, c)),
      el('td', '', num(c.step_size, 3)),
      el('td', '', c.n_evals.toLocaleString()),
      el('td', '', num(c.e_bfmi, 2)),
    );
  });
  const scroller = el(
    'div',
    'num-pg-table',
    el('table', '', el('thead', '', el('tr', '', ...head)), el('tbody', '', ...rows)),
  );
  scroller.tabIndex = 0;
  scroller.setAttribute('role', 'region');
  scroller.setAttribute('aria-label', 'Chains');
  return el('div', '', heading('Chains'), scroller);
}

const COLUMNS = ['Parameter', 'Mean', 'SD', '5%', '50%', '95%', 'R̂', 'Bulk-ESS', 'Tail-ESS', 'MCSE'];

function table({ summaries: all, total_params: total }: Run): HTMLElement {
  const summaries = all.slice(0, MAX_ROWS);
  const row = (s: ParamSummary) => {
    // Enough decimals to see the spread of a parameter with a small scale.
    const digits = s.sd ? Math.min(5, Math.max(2, 1 - Math.floor(Math.log10(s.sd)))) : 2;
    const state = convergence(s);
    // A constant has no R̂ and no sample size.
    const size = (ess: number | undefined) => (state === 'constant' ? '—' : num(ess, 0));
    const rhat = el(
      'td',
      needsCare(s) ? 'is-warn' : '',
      state === 'undefined' ? 'Not finite' : num(s.rhat, 3),
    );
    const name = el('th', '', s.name);
    name.scope = 'row';
    return el(
      'tr',
      '',
      name,
      ...[s.mean, s.sd, s.q05, s.q50, s.q95].map((v) => el('td', '', num(v, digits))),
      rhat,
      el('td', '', size(s.ess_bulk)),
      el('td', '', size(s.ess_tail)),
      el('td', '', num(s.mcse, digits + 1)),
    );
  };
  const head = COLUMNS.map((text) => {
    const cell = el('th', '', text);
    cell.scope = 'col';
    return cell;
  });
  const aside =
    total > summaries.length
      ? [el('span', '', `First ${summaries.length} of ${total.toLocaleString()} parameters`)]
      : [];
  const scroller = el(
    'div',
    'num-pg-table',
    el('table', '', el('thead', '', el('tr', '', ...head)), el('tbody', '', ...summaries.map(row))),
  );
  // Focusable, so the keyboard can scroll it on a narrow screen.
  scroller.tabIndex = 0;
  scroller.setAttribute('role', 'region');
  scroller.setAttribute('aria-label', 'Posterior summary');
  return el('div', '', heading('Posterior summary', ...aside), scroller);
}

/* ---------- traces and rank ECDF ---------- */

const chainColor = (chain: number) => `var(--num-chain-${(chain % 8) + 1})`;

export function traces(run: Run, choices: Choices): Node[] {
  const plotted = Math.min(run.chains, MAX_PLOTTED_CHAINS);
  const all = run.chain_draws?.map((p) => ({ ...p, chains: p.chains.slice(0, plotted) }));
  if (!all) return [unavailable('No draws to plot', undefined, OLD_BUNDLE)];
  if (all.length === 0) return [unavailable('No draws to plot', undefined, 'This model has no parameters.')];

  if (!all.some((p) => p.name === choices.parameter)) choices.parameter = all[0].name;
  if (choices.chain !== null && choices.chain >= plotted) choices.chain = null;

  const trace = el('div');
  const mixing = el('div');
  const stats = el('span', 'num-pg-muted');
  const draw = () => {
    const parameter = all.find((p) => p.name === choices.parameter) ?? all[0];
    const s = run.summaries.find((x) => x.name === parameter.name);
    stats.textContent =
      s && convergence(s) !== 'constant'
        ? `R̂ ${s.rhat === null ? 'not finite' : num(s.rhat, 3)}, Bulk-ESS ${num(s.ess_bulk, 0)}, Tail-ESS ${num(s.ess_tail, 0)}`
        : '';
    trace.replaceChildren(...tracePlot(run, parameter, choices));
    const curves = choices.curve === 'rank' ? rankPlot : marginalPlot;
    mixing.replaceChildren(...curves(parameter, choices));
  };
  const curve = choice(
    'Curve',
    [
      ['rank', 'Rank-ECDF difference'],
      ['marginal', 'Marginal ECDF'],
    ],
    choices.curve,
    (next) => {
      choices.curve = next;
      draw();
    },
  );

  const legend = el('div', 'num-pg-legend');
  legend.setAttribute('role', 'group');
  legend.setAttribute('aria-label', 'Bring one chain forward');
  const chips = Array.from({ length: plotted }, (_, chain) => {
    const line = el('i');
    line.style.background = chainColor(chain);
    const chip = el('button', '', line, `Chain ${chain + 1}`);
    chip.type = 'button';
    chip.setAttribute('aria-pressed', String(choices.chain === chain));
    chip.addEventListener('click', () => {
      choices.chain = choices.chain === chain ? null : chain;
      chips.forEach((c, i) => c.setAttribute('aria-pressed', String(choices.chain === i)));
      draw();
    });
    return chip;
  });
  legend.append(...chips);

  const total = run.chain_draws_total_params ?? all.length;
  draw();
  return [
    el(
      'div',
      'num-pg-controls',
      dropdown('Parameter', all.map((p) => p.name), choices.parameter, (name) => {
        choices.parameter = name;
        draw();
      }),
      stats,
    ),
    ...(total > all.length
      ? [message(`The list has the first ${all.length} of ${total.toLocaleString()} parameters.`)]
      : []),
    ...(plotted < run.chains
      ? [message(`The plots have the first ${plotted} of ${run.chains.toLocaleString()} chains. R̂ and ESS use all of them.`)]
      : []),
    legend,
    trace,
    el('div', '', heading('Mixing across chains', curve), mixing),
  ];
}

/** Chain lines, with the chosen chain last so it is on top. */
function chainLines(count: number, focus: number | null, d: (chain: number) => string): SVGElement[] {
  const order = Array.from({ length: count }, (_, i) => i);
  if (focus !== null) order.push(...order.splice(focus, 1));
  return order.map((chain) =>
    svg('path', {
      class: focus === null || focus === chain ? 'is-chain' : 'is-chain is-dim',
      d: d(chain),
      style: `stroke: ${chainColor(chain)}`,
    }),
  );
}

const readable = (value: number | null): string =>
  value === null ? 'missing' : Number(value.toPrecision(4)).toString();

function tracePlot(run: Run, { name, chains }: ParamTrace, { chain: focus }: Choices): Node[] {
  const kept = chains[0].length;
  // The compiler returns evenly spaced draws when a run is long. Show their true positions.
  const position = Array.from({ length: kept }, (_, i) =>
    kept < run.draws ? Math.floor((i * (run.draws - 1)) / Math.max(1, kept - 1)) + 1 : i + 1,
  );
  const values = (chain: number) => chains[chain].map((v) => v ?? NaN);
  const node = plot({
    label: `Trace of ${name}`,
    x: { domain: [1, Math.max(2, run.draws)], label: 'Draw after warmup', whole: true },
    y: { domain: extent(chains.flatMap((_, c) => values(c))), label: name },
    draw: (f) =>
      chainLines(chains.length, focus, (c) => path(values(c).map((v, i) => [position[i], v]), f)),
    hover: {
      at: position,
      read: (i) => ({
        title: `Draw ${position[i].toLocaleString()}`,
        rows: chains.map((draws, c) => ({
          label: `Chain ${c + 1}`,
          value: readable(draws[i]),
          color: chainColor(c),
        })),
        marks: chains.map((draws, c) => ({ y: draws[i] ?? NaN, color: chainColor(c) })),
      }),
    },
  });
  const aside =
    kept < run.draws
      ? [el('span', '', `${kept} evenly spaced draws of ${run.draws.toLocaleString()} per chain`)]
      : [];
  return [heading('Trace', ...aside), node];
}

function rankPlot({ name, chains }: ParamTrace, { chain: focus }: Choices): Node[] {
  if (chains.length < 2) {
    return [message('Rank comparison needs two or more chains. Raise Chains and sample again.')];
  }
  const finite = chains.map((draws) => draws.filter((v): v is number => v !== null));
  if (finite.some((draws, c) => draws.length < chains[c].length)) {
    return [message('Some draws are not finite, so they cannot be ranked.')];
  }
  if (finite.every((draws) => draws.every((v) => v === finite[0][0]))) {
    return [message(`${name} is constant, so there is nothing to compare.`)];
  }
  const { rank, difference, lower, upper } = rankEcdf(finite);
  const outside = difference.flatMap((d, c) =>
    d.some((v, j) => v < lower[j] - 1e-9 || v > upper[j] + 1e-9) ? [c + 1] : [],
  );
  const reach = 1.15 * Math.max(...[lower, upper, ...difference].flat().map(Math.abs));
  const signed = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(3)}`;
  const node = plot({
    label: `Rank ECDF difference of ${name} for each chain`,
    x: { domain: [0, 1], label: 'Fractional rank' },
    y: { domain: [-reach, reach], label: 'ECDF difference' },
    draw: (f) => [
      svg('path', { class: 'is-band', d: ribbon(rank, lower, upper, f) }),
      svg('line', { class: 'is-zero', x1: f.left, x2: f.right, y1: f.y(0), y2: f.y(0) }),
      ...chainLines(chains.length, focus, (c) =>
        path([[0, 0], ...difference[c].map((v, j) => [rank[j], v] as [number, number])], f),
      ),
    ],
    hover: {
      at: rank,
      read: (j) => ({
        title: `Fractional rank ${rank[j].toFixed(2)}`,
        rows: [
          ...difference.map((d, c) => ({
            label: `Chain ${c + 1}`,
            value: signed(d[j]),
            color: chainColor(c),
          })),
          { label: 'Band', value: `${signed(lower[j])} to ${signed(upper[j])}` },
        ],
        marks: difference.map((d, c) => ({ y: d[j], color: chainColor(c) })),
      }),
    },
  });
  const verdict =
    outside.length === 0
      ? 'Every chain stays inside the band, as expected when the chains sample the same distribution.'
      : `${outside.length === 1 ? 'Chain' : 'Chains'} ${list(outside, 8)} ${outside.length === 1 ? 'leaves' : 'leave'} the band, so the chains may not agree yet.`;
  return [
    node,
    message(verdict),
    el(
      'p',
      'num-pg-muted',
      'The band covers all curves at once with about 95% probability if draws are independent. Autocorrelated draws can cross it more often. ',
      cite('Säilynoja et al. (2022)', 'https://doi.org/10.1007/s11222-022-10090-6'),
    ),
  ];
}

function cite(text: string, href: string): HTMLElement {
  const link = el('a', '', text);
  link.href = href;
  return link;
}

function ribbon(at: number[], lower: number[], upper: number[], f: Frame): string {
  const edge = (values: number[]) => at.map((x, i) => [x, values[i]] as [number, number]);
  const back = path([...edge(lower)].reverse(), f).replace('M', 'L');
  return `${path([[0, 0], ...edge(upper)], f)}${back}Z`;
}

function marginalPlot({ name, chains }: ParamTrace, { chain: focus }: Choices): Node[] {
  const sorted = chains.map((draws) => ascending(draws.filter((v): v is number => v !== null)));
  if (sorted.some((draws) => draws.length === 0)) {
    return [message('Some chains have no finite draws, so there is no ECDF to plot.')];
  }
  const domain = extent(sorted.flatMap((s) => [s[0], s[s.length - 1]]), 0.02);
  const at = grid(domain);
  return [
    plot({
      label: `Marginal ECDF of ${name} for each chain`,
      x: { domain, label: name },
      y: { domain: [0, 1], label: 'Share of draws at or below' },
      draw: (f) => chainLines(chains.length, focus, (c) => path(steps(sorted[c], ...domain), f)),
      hover: {
        at,
        read: (i) => ({
          title: `${name} = ${readable(at[i])}`,
          rows: sorted.map((s, c) => ({
            label: `Chain ${c + 1}`,
            value: ecdf(s, at[i]).toFixed(3),
            color: chainColor(c),
          })),
          marks: sorted.map((s, c) => ({ y: ecdf(s, at[i]), color: chainColor(c) })),
        }),
      },
    }),
    message('Curves that lie on top of each other mean the chains agree on this parameter.'),
  ];
}

const grid = ([lo, hi]: readonly [number, number], n = 200): number[] =>
  Array.from({ length: n + 1 }, (_, i) => lo + ((hi - lo) * i) / n);

/* ---------- predictive checks ---------- */

/** The panel below the prior/posterior switch, for either kind of predictive draws. */
export function predictive(
  kind: 'prior' | 'posterior',
  draws: number,
  observables: PredictiveObservable[],
  choices: Choices,
): Node[] {
  if (observables.length === 0) {
    return [unavailable('Nothing to compare', undefined, 'The model has no observe statements.')];
  }
  if (!observables.some((o) => o.name === choices.observable)) {
    choices.observable = observables[0].name;
  }
  const panel = el('div', `num-pg-stack is-${kind}`);
  const draw = () => {
    const shown = observables.find((o) => o.name === choices.observable) ?? observables[0];
    panel.replaceChildren(...comparison(kind, draws, shown));
  };
  draw();
  if (observables.length === 1) return [panel];
  return [
    el(
      'div',
      'num-pg-controls',
      dropdown('Observable', observables.map((o) => o.name), choices.observable, (name) => {
        choices.observable = name;
        draw();
      }),
    ),
    panel,
  ];
}

export const noPosteriorPredictive = (reason: string | undefined, old: boolean): Node =>
  unavailable(
    'No posterior predictive check for this model',
    reason,
    old
      ? OLD_BUNDLE
      : 'The check simulates new data from each observe statement, so the likelihood must be a built-in distribution.',
  );

function comparison(kind: string, draws: number, o: PredictiveObservable): Node[] {
  const shown = o.q50.length;
  const notes = o.obs_truncated
    ? [message(`Both plots use the first ${shown} of ${o.n_obs.toLocaleString()} observations.`)]
    : [];
  return [...notes, ecdfOverlay(kind, o), intervalPlot(kind, draws, o)];
}

const finiteValues = (values: (number | null)[]) =>
  ascending(values.filter((v): v is number => v !== null));

function ecdfOverlay(kind: string, o: PredictiveObservable): HTMLElement {
  const observed = finiteValues(o.observed);
  const simulated = o.sample_draws.map(finiteValues).filter((s) => s.length > 0);
  const title = heading(
    `Distribution of ${o.name}`,
    ...(observed.length ? [key('is-observed', 'Observed')] : []),
    key('is-simulated', `${plural(simulated.length, `${kind} draw`)}`),
  );
  if (simulated.length === 0) {
    return el('div', '', title, message('Every simulated value is infinite or undefined.'));
  }
  // A few extreme simulated values would squeeze everything else into one pixel.
  const pooled = ascending(simulated.flatMap((s) => Array.from(s)));
  const [lo, hi] = [quantile(pooled, 0.01), quantile(pooled, 0.99)];
  const ends = observed.length ? [observed[0], observed[observed.length - 1]] : [];
  const domain = extent([lo, hi, ...ends]);
  const cut = pooled[0] < domain[0] || pooled[pooled.length - 1] > domain[1];
  const at = grid(domain);
  const node = plot({
    label: `ECDF of ${o.name}, observed and simulated from the ${kind}`,
    height: 230,
    x: { domain, label: o.name },
    y: { domain: [0, 1], label: 'Share of observations at or below' },
    draw: (f) => [
      ...simulated.map((s) =>
        svg('path', { class: 'is-simulated', d: path(steps(s, ...domain), f) }),
      ),
      ...(observed.length
        ? [svg('path', { class: 'is-observed', d: path(steps(observed, ...domain), f) })]
        : []),
    ],
    hover: {
      at,
      read: (i): Reading => {
        const shares = simulated.map((s) => ecdf(s, at[i]));
        const mine = ecdf(observed, at[i]);
        return {
          title: `${o.name} ≤ ${readable(at[i])}`,
          rows: [
            ...(observed.length
              ? [{ label: 'Observed', value: mine.toFixed(2), color: 'var(--num-ink)' }]
              : []),
            {
              label: 'Simulated',
              value: `${Math.min(...shares).toFixed(2)} to ${Math.max(...shares).toFixed(2)}`,
              color: 'var(--pg-draw)',
            },
          ],
          marks: observed.length ? [{ y: mine, color: 'var(--num-ink)' }] : [],
        };
      },
    },
  });
  return el(
    'div',
    '',
    title,
    node,
    ...(cut ? [el('p', 'num-pg-muted', 'The axis leaves out the most extreme simulated values.')] : []),
  );
}

function intervalPlot(kind: string, draws: number, o: PredictiveObservable): HTMLElement {
  const n = o.q50.length;
  const observed = o.observed.filter((y) => y !== null).length;
  const half = coverage(o.observed, o.q25, o.q75);
  const most = coverage(o.observed, o.q05, o.q95);
  const node = plot({
    label: `Observed ${o.name} and ${kind} predictive intervals by observation`,
    height: 250,
    x: { domain: [-0.5, n - 0.5], label: 'Observation index', whole: true },
    y: { domain: extent([o.q05, o.q95, o.observed].flat().map((v) => v ?? NaN)), label: o.name },
    draw: (f) => {
      const slot = (f.right - f.left) / n;
      const bar = (i: number, lo: number | null, hi: number | null, className: string, width: number) =>
        lo === null || hi === null
          ? []
          : [
              svg('line', {
                class: className,
                x1: f.x(i),
                x2: f.x(i),
                y1: f.y(lo),
                y2: f.y(hi),
                'stroke-width': Math.max(0.6, Math.min(width, slot * 0.7)).toFixed(1),
              }),
            ];
      const radius = Math.max(1.4, Math.min(4, slot * 0.35));
      const indexes = Array.from({ length: n }, (_, i) => i);
      return [
        ...indexes.flatMap((i) => [
          ...bar(i, o.q05[i], o.q95[i], 'is-outer', 4),
          ...bar(i, o.q25[i], o.q75[i], 'is-inner', 14),
        ]),
        ...indexes.flatMap((i) => {
          const y = o.observed[i];
          if (y == null) return [];
          const hit = within(y, o.q05[i], o.q95[i]);
          const className = `is-point${hit === null ? ' is-unknown' : hit ? '' : ' is-outside'}`;
          const dense = radius < 2.5 ? ' is-dense' : '';
          return [svg('circle', { class: className + dense, cx: f.x(i), cy: f.y(y), r: radius })];
        }),
      ];
    },
    hover: {
      at: Array.from({ length: n }, (_, i) => i),
      read: (i) => {
        const range = (lo: number | null, hi: number | null) => `${readable(lo)} to ${readable(hi)}`;
        const y = o.observed[i];
        return {
          title: `Observation ${i}`,
          rows: [
            ...(y != null ? [{ label: 'Observed', value: readable(y), color: 'var(--num-ink)' }] : []),
            { label: 'Median', value: readable(o.q50[i]) },
            { label: '50% interval', value: range(o.q25[i], o.q75[i]) },
            { label: '90% interval', value: range(o.q05[i], o.q95[i]) },
          ],
          marks: [],
        };
      },
    },
  });
  return el(
    'div',
    '',
    heading(
      'Predictive intervals',
      ...(observed ? [key('is-point', 'Observed'), key('is-point is-outside', 'Outside 90%')] : []),
      ...(most.unavailable.length ? [key('is-point is-unknown', 'No 90% interval')] : []),
      key('is-inner', '50%'),
      key('is-outer', '90%'),
    ),
    node,
    message(
      observed
        ? describeCoverage(half, most, plural(draws, `${kind} draw`))
        : `No observed values for ${o.name} are in the data, so only the ${plural(draws, `${kind} draw`)} are shown.`,
    ),
  );
}

/* ---------- PSIS-LOO ---------- */

const K_CLASSES = [
  { id: 'good', label: 'Good', range: 'k̂ ≤ 0.5' },
  { id: 'ok', label: 'OK', range: '0.5 to 0.7' },
  { id: 'bad', label: 'Bad', range: '0.7 to 1.0' },
  { id: 'very_bad', label: 'Very bad', range: 'k̂ > 1.0' },
] as const;

/** A k̂ that is not finite counts as very bad, as it does in the compiler. */
const kClass = (k: number | null) =>
  k === null || k > 1 ? 'very_bad' : k > K_LIMIT ? 'bad' : k > 0.5 ? 'ok' : 'good';

export function loo(run: Run): Node[] {
  const result = run.loo;
  if (!result) return [unavailable('No PSIS-LOO for this run', undefined, OLD_BUNDLE)];
  if (!result.available) {
    return [
      unavailable(
        'No PSIS-LOO for this model',
        result.reason,
        'PSIS-LOO needs the log likelihood of each observation, which the compiler reads from observe statements. Rewrite a likelihood added with potential as observe to get it.',
      ),
    ];
  }
  const { k_counts: counts, n_obs: n } = result;
  const flagged = counts.bad + counts.very_bad;
  const figure = (term: Node | string, value: string, note = '') =>
    el('div', '', el('dt', '', term), el('dd', '', value, ...(note ? [el('small', '', note)] : [])));

  const elpd = el(
    'div',
    flagged ? 'num-pg-elpd is-warn' : 'num-pg-elpd',
    el(
      'p',
      '',
      el('span', '', 'elpd_loo'),
      el('strong', '', num(result.elpd_loo, 1), el('small', '', ` ± ${num(result.se_elpd_loo, 1)} SE`)),
      flagged ? el('em', '', 'Unreliable, see the k̂ counts') : '',
    ),
    el(
      'table',
      'num-pg-counts',
      el('caption', '', 'Pareto k̂ counts'),
      el(
        'tbody',
        '',
        ...K_CLASSES.map(({ id, label, range }) => {
          const name = el('th', '', el('i', `is-${id}`), label);
          name.scope = 'row';
          const hot = counts[id] > 0 && (id === 'bad' || id === 'very_bad');
          return el('tr', hot ? 'is-hot' : '', name, el('td', '', range), el('td', '', counts[id].toLocaleString()));
        }),
      ),
    ),
  );

  return [
    ...(flagged ? [looWarning(result)] : []),
    elpd,
    el(
      'dl',
      'num-pg-facts',
      figure('p_loo', num(result.p_loo, 1)),
      figure('WAIC', num(result.waic, 1)),
      figure('n_obs', n.toLocaleString()),
      figure('Largest k̂', num(result.max_pareto_k, 2)),
      figure('Draws used', result.n_draws.toLocaleString()),
    ),
    paretoPlot(result),
  ];
}

function looWarning({ k_counts, n_obs, pareto_k }: Loo): HTMLElement {
  const flagged = k_counts.bad + k_counts.very_bad;
  const which = pareto_k.flatMap((k, i) => (k === null || k > K_LIMIT ? [i] : []));
  const card = warning(
    `Do not rely on this elpd_loo: k̂ is above ${K_LIMIT} for ${flagged.toLocaleString()} of ${plural(n_obs, 'observation')}`,
    `The posterior changes too much when ${which.length === 1 ? `observation ${which[0]} is` : `any one of observations ${list(which)} is`} left out, so importance sampling cannot estimate it. WAIC has the same weakness.`,
    'This is common when a parameter depends on a single observation, such as one school per group. Refit without each flagged observation, or use K-fold cross-validation, before you compare models.',
  );
  card.setAttribute('role', 'alert');
  return card;
}

function paretoPlot({ pareto_k: ks, pareto_k_truncated, n_obs }: Loo): HTMLElement {
  const finite = ks.filter((k): k is number => k !== null);
  const highest = Math.max(1.1, ...finite.map((k) => k * 1.08));
  const lowest = Math.min(0, ...finite.map((k) => k * 1.1));
  // A k̂ that is not finite sits on the top edge.
  const height = (k: number | null) => k ?? highest;
  const flagged = ks.flatMap((k, i) => (k === null || k > K_LIMIT ? [i] : []));
  const above = [2, 5, 10, 20, 50].find((step) => highest / step <= 4) ?? 100;
  const ticks = [0, 0.5, 0.7, 1];
  for (let v = above; v < highest; v += above) ticks.push(v);
  const node = plot({
    label: 'Pareto k̂ by observation, with limits at 0.5, 0.7 and 1.0',
    height: 260,
    x: { domain: [-0.5, ks.length - 0.5], label: 'Observation index', whole: true },
    // On a tall axis the labels of 0.5, 0.7 and 1.0 would touch, so keep only 0.7.
    y: {
      domain: [lowest, highest],
      label: 'Pareto k̂',
      ticks: highest - lowest > 3 ? ticks.filter((t) => t !== 0.5 && t !== 1) : ticks,
    },
    draw: (f) => {
      const slot = (f.right - f.left) / ks.length;
      const radius = Math.max(1.5, Math.min(4.5, slot * 0.4));
      const limit = (k: number) =>
        svg('line', { class: `is-limit-${k * 10}`, x1: f.left, x2: f.right, y1: f.y(k), y2: f.y(k) });
      return [
        ...[0.5, 0.7, 1].map(limit),
        ...ks.flatMap((k, i) => {
          const [x, y] = [f.x(i), f.y(height(k))];
          const name = kClass(k);
          return [
            // Stems this close together would be a solid block.
            ...(slot > 4 ? [svg('line', { class: 'is-stem', x1: x, x2: x, y1: f.y(0), y2: y })] : []),
            svg('circle', { class: `is-${name}`, cx: x, cy: y, r: radius }),
          ];
        }),
        // Name the flagged observations while there is room.
        ...(flagged.length <= 12 && slot > 16
          ? flagged.map((i) =>
              svg('text', { x: f.x(i) + radius + 3, y: f.y(height(ks[i])) + 4 }, String(i)),
            )
          : []),
      ];
    },
    hover: {
      at: ks.map((_, i) => i),
      read: (i) => {
        const { label } = K_CLASSES.find((c) => c.id === kClass(ks[i]))!;
        return {
          title: `Observation ${i}`,
          rows: [{ label: `k̂, ${label.toLowerCase()}`, value: ks[i] === null ? 'not finite' : num(ks[i], 3) }],
          marks: [],
        };
      },
    },
  });
  return el(
    'div',
    'num-pg-pareto',
    heading('Pareto k̂ by observation'),
    node,
    ...(pareto_k_truncated
      ? [message(`The plot has the first ${ks.length.toLocaleString()} of ${n_obs.toLocaleString()} observations.`)]
      : []),
    el(
      'p',
      'num-pg-muted',
      'k̂ measures how much one observation moves the posterior. Lines mark 0.5, 0.7 and 1.0. Above 0.7 the estimate for that observation is not reliable.',
    ),
  );
}
