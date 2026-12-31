/** Builds the compiler's result panels. Every function returns a detached element. */
import { onWidth } from './chart.ts';
import { el, svg } from './dom.ts';
import type {
  Diagnostic,
  ExplainResult,
  ParamSummary,
  StanImport,
} from './engine';

type Tone = 'ok' | 'warn' | 'err';

const pill = (text: string, tone?: Tone) =>
  el('span', tone ? `num-pg-pill is-${tone}` : 'num-pg-pill', text);

const details = (summary: string, ...body: (Node | string)[]) =>
  el('details', 'num-pg-details', el('summary', '', summary), ...body);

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

/** How many dimensions are left to sample. */
export function dimensions(result: ExplainResult): HTMLElement {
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

/** Median and 90% interval of each parameter on one axis, or null if there is none to draw. */
export function intervals(summaries: ParamSummary[]): HTMLElement | null {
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
  const rowHeight = 24;
  const bottom = 10 + rows.length * rowHeight;
  const height = bottom + 24;
  const draw = (width: number) => {
    const right = width - 14;
    const x = (v: number) => left + ((v - lo + pad) / (hi - lo + 2 * pad)) * (right - left);
    const line = (x1: number, y1: number, x2: number, y2: number, className: string) =>
      svg('line', { x1, y1, x2, y2, class: className });

    const chart = svg('svg', {
      width,
      height,
      viewBox: `0 0 ${width} ${height}`,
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
    return chart;
  };
  const box = el('div');
  onWidth(box, height, (width) => box.replaceChildren(draw(width)));
  return el('div', '', el('h3', '', 'Median and 90% interval'), box);
}
