/** One set of axes, drawn at the size it is shown so text and hairlines stay sharp. */
import { el, svg } from './dom.ts';

export type Axis = {
  domain: readonly [number, number];
  label: string;
  /** Tick values. Round numbers in the domain by default. */
  ticks?: number[];
  whole?: boolean;
};

/** Converts data values to pixels and holds the edges of the plotting area. */
export type Frame = {
  x: (value: number) => number;
  y: (value: number) => number;
  left: number;
  right: number;
  top: number;
  bottom: number;
};

export type Reading = {
  title: string;
  rows: { label: string; value: string; color?: string }[];
  /** Data values to mark on the crosshair. */
  marks?: { y: number; color?: string }[];
};

export type Plot = {
  /** Describes the plot to screen readers. */
  label: string;
  height?: number;
  x: Axis;
  y: Axis;
  /** Marks are clipped to the plotting area. */
  draw: (frame: Frame) => Node[];
  /** `at` holds the x positions that can be read, in ascending order. */
  hover: { at: number[]; read: (index: number) => Reading };
};

export function plot(spec: Plot): HTMLElement {
  const { height = 220, hover } = spec;
  const tip = el('div', 'num-pg-tip');
  tip.hidden = true;
  tip.setAttribute('aria-live', 'polite');
  const figure = el('div', 'num-pg-plot', tip);
  figure.tabIndex = 0;
  figure.setAttribute('role', 'group');
  figure.setAttribute('aria-label', `${spec.label}. Use the left and right arrow keys to read values.`);

  let frame: Frame | null = null;
  let cursor: SVGElement | null = null;
  let index = -1;

  const render = (width: number) => {
    const drawn = axes(spec, width, height);
    frame = drawn.frame;
    cursor = svg('g', { class: 'num-pg-cursor' });
    drawn.node.append(cursor);
    figure.querySelector('svg')?.remove();
    figure.prepend(drawn.node);
    if (index >= 0) show(index);
  };

  const show = (next: number) => {
    if (!frame || !cursor || hover.at.length === 0) return;
    index = Math.max(0, Math.min(hover.at.length - 1, next));
    const reading = hover.read(index);
    const { y, top, bottom, left, right } = frame;
    const x = Math.max(left, Math.min(right, frame.x(hover.at[index])));
    cursor.replaceChildren(
      svg('line', { x1: x, x2: x, y1: top, y2: bottom }),
      ...(reading.marks ?? [])
        .filter((m) => Number.isFinite(m.y) && y(m.y) >= top - 1 && y(m.y) <= bottom + 1)
        .map((m) => svg('circle', { cx: x, cy: y(m.y), r: 4, style: `fill: ${m.color ?? ''}` })),
    );
    tip.replaceChildren(
      el('p', '', reading.title),
      ...reading.rows.map(({ label, value, color }) => {
        const key = el('i');
        if (color) key.style.background = color;
        return el('div', '', key, el('strong', '', value), el('span', '', label));
      }),
    );
    tip.hidden = false;
    // Keep the reading beside the crosshair, on whichever side has room.
    const gap = 12;
    const space = figure.clientWidth - tip.offsetWidth;
    const after = x + gap;
    tip.style.left = `${Math.max(0, after <= space ? after : x - gap - tip.offsetWidth)}px`;
  };

  const hide = () => {
    index = -1;
    tip.hidden = true;
    cursor?.replaceChildren();
  };

  const track = (event: PointerEvent) => {
    if (!frame) return;
    const at = event.clientX - figure.getBoundingClientRect().left;
    show(nearest(hover.at, (value) => frame!.x(value), at));
  };
  figure.addEventListener('pointermove', track);
  figure.addEventListener('pointerdown', track);
  figure.addEventListener('pointerleave', hide);
  figure.addEventListener('blur', hide);
  figure.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') return hide();
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    show(index < 0 ? (step > 0 ? 0 : hover.at.length - 1) : index + step);
  });

  onWidth(figure, height, render);
  return figure;
}

/** Calls `render` when `box` is first shown and whenever its width changes. */
export function onWidth(box: HTMLElement, height: number, render: (width: number) => void): void {
  let shown = 0;
  new ResizeObserver(([entry]) => {
    // A hidden panel reports a width of zero.
    const width = Math.floor(entry.contentRect.width);
    if (width === 0 || width === shown) return;
    shown = width;
    render(width);
  }).observe(box);
  // Hold the space, so nothing below moves when the drawing arrives.
  box.style.minHeight = `${height}px`;
}

let clips = 0;

function axes(spec: Plot, width: number, height: number): { node: SVGElement; frame: Frame } {
  const yTicks = spec.y.ticks ?? ticks(spec.y.domain, 5, spec.y.whole);
  const yText = labels(yTicks);
  // 12px Alegreya Sans digits are about 6.2px wide.
  const left = 12 + 6.2 * Math.max(...yText.map((t) => t.length));
  const right = width - 8;
  const top = 24;
  const bottom = height - 38;
  const xTicks = spec.x.ticks ?? ticks(spec.x.domain, Math.max(2, width / 90), spec.x.whole);
  const xText = labels(xTicks);
  const scale = ([lo, hi]: readonly [number, number], from: number, to: number) => (v: number) =>
    from + ((v - lo) / (hi - lo)) * (to - from);
  const x = scale(spec.x.domain, left, right);
  const y = scale(spec.y.domain, bottom, top);
  const frame = { x, y, left, right, top, bottom };

  clips += 1;
  const clip = `num-pg-clip-${clips}`;
  const node = svg(
    'svg',
    { width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': spec.label },
    svg(
      'clipPath',
      { id: clip },
      // Leave room for marks that sit on the top or bottom edge.
      svg('rect', { x: left, y: top - 5, width: right - left, height: bottom - top + 10 }),
    ),
    ...yTicks.map((v) => svg('line', { class: 'is-grid', x1: left, x2: right, y1: y(v), y2: y(v) })),
    svg('g', { 'clip-path': `url(#${clip})` }, ...spec.draw(frame)),
    svg('line', { class: 'is-axis', x1: left, x2: right, y1: bottom, y2: bottom }),
    ...yTicks.map((v, i) =>
      svg('text', { x: left - 7, y: y(v) + 4, 'text-anchor': 'end' }, yText[i]),
    ),
    ...xTicks.map((v, i) => {
      const at = x(v);
      const anchor = at > right - 14 ? 'end' : at < left + 6 ? 'start' : 'middle';
      return svg('text', { x: at, y: bottom + 16, 'text-anchor': anchor }, xText[i]);
    }),
    svg('text', { class: 'is-title', x: 0, y: 12 }, spec.y.label),
    svg('text', { class: 'is-title', x: right, y: height - 5, 'text-anchor': 'end' }, spec.x.label),
  );
  return { node, frame };
}

/** SVG path through data points. A missing value breaks the line. */
export function path(points: Iterable<readonly [number, number]>, { x, y }: Frame): string {
  let d = '';
  let pen = 'M';
  for (const [a, b] of points) {
    if (!Number.isFinite(a) || !Number.isFinite(b)) {
      pen = 'M';
      continue;
    }
    d += `${pen}${x(a).toFixed(1)} ${y(b).toFixed(1)}`;
    pen = 'L';
  }
  return d;
}

/** Corner points of the ECDF of `sorted` between `lo` and `hi`. */
export function* steps(sorted: number[], lo: number, hi: number): Generator<[number, number]> {
  let share = 0;
  yield [lo, 0];
  for (let i = 0; i < sorted.length; i += 1) {
    if (sorted[i + 1] === sorted[i]) continue;
    const next = (i + 1) / sorted.length;
    yield [sorted[i], share];
    yield [sorted[i], next];
    share = next;
  }
  yield [Math.max(hi, sorted[sorted.length - 1]), 1];
}

/** `values` with a margin, or a range around the value when there is only one. */
export function extent(values: Iterable<number>, margin = 0.05): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  if (lo > hi) return [0, 1];
  const pad = (hi - lo) * margin || Math.abs(lo) * 0.1 || 1;
  return [lo - pad, hi + pad];
}

function ticks([lo, hi]: readonly [number, number], count: number, whole = false): number[] {
  const rough = (hi - lo) / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  let step = power * ([1, 2, 5, 10].find((m) => m * power >= rough) ?? 10);
  if (whole) step = Math.max(1, Math.round(step));
  const first = Math.ceil(lo / step - 1e-9);
  const last = Math.floor(hi / step + 1e-9);
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => (first + i) * step);
}

/** Tick text with the fewest decimals that tell the ticks apart. */
function labels(values: number[]): string[] {
  const big = Math.max(...values.map(Math.abs));
  if (big >= 1e6 || (big > 0 && big < 1e-4)) {
    return values.map((v) => (v === 0 ? '0' : v.toExponential(1)));
  }
  for (let digits = 0; digits < 7; digits += 1) {
    if (values.every((v) => Math.abs(Number(v.toFixed(digits)) - v) < 1e-9 * Math.max(1, big))) {
      return values.map((v) => (v === 0 ? 0 : v).toFixed(digits));
    }
  }
  return values.map((v) => v.toPrecision(3));
}

function nearest(values: number[], x: (value: number) => number, target: number): number {
  let lo = 0;
  let hi = values.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (x(values[mid]) < target) lo = mid;
    else hi = mid;
  }
  return Math.abs(x(values[hi]) - target) < Math.abs(x(values[lo]) - target) ? hi : lo;
}
