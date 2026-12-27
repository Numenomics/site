/** Builds the playground's result panels. Every function returns a detached element. */
import type {
  Diagnostic,
  ExplainResult,
  ParamSummary,
  SampleResult,
  StanImport,
} from './engine';

type Tone = 'ok' | 'warn' | 'err';

const num = (value: number | null, digits: number): string =>
  typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : '—';

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

function svg(tag: string, attrs: Record<string, string | number>, text = ''): SVGElement {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  node.textContent = text;
  return node;
}

const pill = (text: string, tone?: Tone) =>
  el('span', tone ? `num-pg-pill is-${tone}` : 'num-pg-pill', text);

const details = (summary: string, ...body: (Node | string)[]) =>
  el('details', 'num-pg-details', el('summary', '', summary), ...body);

export const message = (text: string) => el('p', 'num-pg-message', text);

export const code = (text: string) => el('pre', 'num-pg-code', el('code', '', text));

export const raw = (value: unknown) =>
  details('Raw JSON', code(JSON.stringify(value, null, 2)));

export function failure(text: string): HTMLElement {
  return el(
    'div',
    'num-pg-card is-err',
    el('strong', '', 'Error'),
    el('p', '', text),
  );
}

export function checked(result: {
  model_name?: string | null;
  hash?: string | null;
  params?: number;
  factors?: number;
}): HTMLElement {
  return el(
    'div',
    'num-pg-card is-ok',
    el('strong', '', `${result.model_name ?? 'Model'} is valid`),
    el(
      'div',
      'num-pg-pills',
      pill(`${result.params ?? 0} parameters`),
      pill(`${result.factors ?? 0} factors`),
      pill(`hash ${(result.hash ?? '').slice(0, 10)}`),
    ),
  );
}

export function diagnostic(diag: Diagnostic): HTMLElement {
  const card = el(
    'div',
    'num-pg-card is-err',
    el('div', 'num-pg-pills', pill(diag.code ?? 'Error', 'err'), el('strong', '', diag.kind ?? '')),
    el('p', '', diag.message ?? ''),
  );
  if (diag.counterexample) {
    card.append(el('p', '', 'Fails at ', el('code', '', JSON.stringify(diag.counterexample))));
  }
  if (diag.missing_fact) {
    card.append(el('p', '', 'Required guard: ', el('code', '', diag.missing_fact)));
  }
  return card;
}

export function imported(
  result: StanImport,
  note = 'Translated to .num before running.',
): HTMLElement {
  const card = el(
    'div',
    'num-pg-card',
    el('strong', '', 'Translated from Stan'),
    el('p', '', note),
  );
  if (result.warnings.length > 0) {
    card.append(el('ul', '', ...result.warnings.map((w) => el('li', '', w))));
  }
  return card;
}

/** Shared headline: how many dimensions are left to sample. */
export function dimensions(
  result: Pick<
    ExplainResult & SampleResult,
    'orig_dim' | 'reduced_dim' | 'certificates_verified' | 'model_hash'
  >,
  ...extra: Node[]
): HTMLElement {
  const { orig_dim: before, reduced_dim: after, certificates_verified: certs } = result;
  const headline =
    after < before
      ? `${before.toLocaleString()} → ${after.toLocaleString()} dimensions`
      : `${before.toLocaleString()} dimensions`;
  return el(
    'div',
    'num-pg-card is-ok',
    el('strong', 'num-pg-headline', headline),
    el(
      'div',
      'num-pg-pills',
      ...(certs > 0 ? [pill(`${certs} certificate${certs === 1 ? '' : 's'} verified`, 'ok')] : []),
      ...extra,
      pill(`hash ${result.model_hash.slice(0, 10)}`),
    ),
  );
}

export function pipeline(result: ExplainResult): HTMLElement {
  const stage = (title: string, meta: string) =>
    el('li', '', el('strong', '', title), el('span', '', meta));
  const card = el(
    'div',
    'num-pg-pipeline',
    el('h3', '', 'Compiler passes'),
    el(
      'ol',
      '',
      stage(result.model_name, `${result.orig_dim.toLocaleString()} dimensions`),
      ...result.decisions
        .filter((d) => d.status === 'fired')
        .map((d) =>
          stage(
            `Pass ${d.pass}: ${d.rule}`,
            d.certificate_digest ? `certificate ${d.certificate_digest.slice(0, 8)}` : d.reason,
          ),
        ),
      stage('Sampler input', `${result.reduced_dim.toLocaleString()} dimensions`),
    ),
  );
  if (result.receipt) {
    card.append(
      details(
        'Certificates',
        el(
          'ul',
          '',
          ...result.receipt.proven.map((p) =>
            el('li', '', el('code', '', p.theorem), ` (${p.rule}, ${p.cert_digest.slice(0, 8)})`),
          ),
          el('li', '', `Receipt ${result.receipt.receipt_digest}`),
        ),
      ),
    );
  }
  if (result.mermaid) card.append(details('Mermaid graph source', code(result.mermaid)));
  return card;
}

const SAMPLER_LABELS: Record<string, string> = {
  nuts: 'NUTS',
  cascade: 'Cascade',
  mams: 'MAMS',
};

export function posterior(result: SampleResult): HTMLElement[] {
  const divergences = pill(
    `${result.divergences} divergence${result.divergences === 1 ? '' : 's'}`,
    result.divergences > 0 ? 'warn' : 'ok',
  );
  const samplerPill = result.sampler
    ? [pill(SAMPLER_LABELS[result.sampler] ?? result.sampler)]
    : [];
  const chart = intervals(result.summaries);
  return [
    dimensions(result, ...samplerPill, pill(`${result.total_draws.toLocaleString()} draws`), divergences),
    ...(chart ? [chart] : []),
    summaryTable(result),
  ];
}

function intervals(summaries: ParamSummary[]): HTMLElement | null {
  // A constant, such as a fixed corner of a Cholesky factor, has no interval to draw.
  const rows = summaries.flatMap(({ name, q05, q50, q95 }) =>
    q05 !== null && q50 !== null && q95 !== null && q95 > q05 ? [{ name, q05, q50, q95 }] : [],
  );
  if (rows.length === 0) return null;

  const lo = Math.min(...rows.map((r) => r.q05));
  const hi = Math.max(...rows.map((r) => r.q95));
  const pad = (hi - lo) * 0.06;
  // 12px monospace is about 7.3 units per character.
  const left = Math.min(200, 14 + 7.3 * Math.max(...rows.map((r) => r.name.length)));
  const width = 420;
  const right = width - 14;
  const rowHeight = 24;
  const bottom = 10 + rows.length * rowHeight;
  const x = (v: number) => left + ((v - lo + pad) / (hi - lo + 2 * pad)) * (right - left);
  const line = (x1: number, y1: number, x2: number, y2: number, className: string) =>
    svg('line', { x1, y1, x2, y2, class: className });

  const chart = svg('svg', {
    viewBox: `0 0 ${width} ${bottom + 24}`,
    class: 'num-pg-svg',
    role: 'img',
    'aria-label': '90% posterior intervals',
  });
  if (lo < 0 && hi > 0) chart.append(line(x(0), 8, x(0), bottom, 'is-zero'));
  rows.forEach((r, i) => {
    const y = 10 + i * rowHeight + rowHeight / 2;
    chart.append(
      svg('text', { x: left - 8, y: y + 4, 'text-anchor': 'end' }, r.name),
      line(x(r.q05), y, x(r.q95), y, 'is-interval'),
      svg('circle', { cx: x(r.q50), cy: y, r: 4 }),
    );
  });
  chart.append(line(left, bottom + 2, right, bottom + 2, 'is-axis'));
  [lo, (lo + hi) / 2, hi].forEach((v, i) =>
    chart.append(
      svg(
        'text',
        { x: x(v), y: bottom + 19, 'text-anchor': ['start', 'middle', 'end'][i] },
        v.toFixed(1).replace(/^-0\.0$/, '0.0'),
      ),
    ),
  );
  return el('div', '', el('h3', '', 'Median and 90% interval'), chart);
}

function summaryTable(result: SampleResult): HTMLElement {
  const shown = result.summaries.length;
  const title =
    result.total_params > shown
      ? `Summaries (first ${shown} of ${result.total_params.toLocaleString()})`
      : 'Summaries';
  const row = (s: ParamSummary) => {
    const rhat = el('td', '', num(s.rhat, 3));
    if (s.rhat !== null && s.rhat > 1.05) rhat.classList.add('is-warn');
    return el(
      'tr',
      '',
      el('th', '', s.name),
      ...[s.mean, s.sd, s.q05, s.q50, s.q95].map((v) => el('td', '', num(v, 2))),
      rhat,
      // Constants have no effective sample size.
      el('td', '', s.rhat === null ? '—' : num(s.ess_bulk, 0)),
    );
  };
  return el(
    'div',
    'num-pg-table',
    el('h3', '', title),
    el(
      'table',
      '',
      el(
        'thead',
        '',
        el(
          'tr',
          '',
          ...['', 'mean', 'sd', '5%', '50%', '95%', 'R-hat', 'ESS'].map((h) => el('th', '', h)),
        ),
      ),
      el('tbody', '', ...result.summaries.map(row)),
    ),
  );
}
