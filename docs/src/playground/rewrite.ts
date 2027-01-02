import { onWidth } from './chart.ts';
import { el, plural, svg } from './dom.ts';
import type { ExplainResult } from './engine';

// The compiler emits one directed chain. Reject unfamiliar graphs as a whole
// rather than showing a plausible but incomplete sequence of rewrites.
export function parseChain(source: string): string[][] | undefined {
  const [header, ...lines] = source.trim().split(/\r?\n/);
  if (!/^flowchart\s+LR$/.test(header.trim())) return;
  const nodes = new Map<string, string[]>();
  const next = new Map<string, string>();
  const targets = new Set<string>();
  for (const line of lines.map((s) => s.trim()).filter(Boolean)) {
    const node = /^(\w+)\["(.+)"\]$/.exec(line);
    if (node) {
      const parts = node[2].split(/<br\s*\/?>/i).map((s) => s.trim());
      if (!parts[0] || nodes.has(node[1])) return;
      nodes.set(node[1], parts);
      continue;
    }
    const edge = /^(\w+)\s*-->\s*(\w+)$/.exec(line);
    if (!edge || next.has(edge[1]) || targets.has(edge[2])) return;
    next.set(edge[1], edge[2]);
    targets.add(edge[2]);
  }
  if (nodes.size < 2 || next.size !== nodes.size - 1) return;
  let id = [...nodes.keys()].find((key) => !targets.has(key));
  const chain: string[][] = [];
  while (id) {
    const label = nodes.get(id);
    if (!label) return;
    chain.push(label);
    id = next.get(id);
  }
  if (chain.length === nodes.size) return chain;
}

export function rewriteChain(result: ExplainResult): string[][] {
  return parseChain(result.mermaid ?? '') ?? [
    [result.model_name, plural(result.orig_dim, 'dimension')],
    ...result.decisions.filter((d) => d.status === 'fired').map((d) => [
      `Pass ${d.pass}: ${d.rule}`,
      d.certificate_digest?.slice(0, 8) || d.reason,
    ]),
    ['Sampler input', plural(result.reduced_dim, 'dimension')],
  ];
}

type Measure = (text: string) => number;

// Prefer breaks between words or theorem components.
function wrap(text: string, width: number, measure: Measure): string[] {
  const lines: string[] = [];
  let line = '';
  for (const char of text) {
    if (measure(line + char) > width) {
      const end = Math.max(line.lastIndexOf(' '), line.lastIndexOf('_'), line.lastIndexOf('.'));
      const cut = end > line.length / 2 ? end + 1 : line.length;
      lines.push(line.slice(0, cut).trimEnd());
      line = line.slice(cut);
    }
    if (line || char !== ' ') line += char;
  }
  if (line.trim()) lines.push(line.trim());
  return lines;
}

export function drawChain(chain: string[][], width: number, measure: Measure): SVGElement {
  const gap = 32;
  const cols = width >= 480 ? 2 : 1;
  const w = (width - 2 - gap * (cols - 1)) / cols;
  const graph = svg('svg', {
    role: 'img',
    'aria-label': chain.map((label) => label.join(', ')).join(' → '),
    width,
  });
  const steps = chain.map((parts) => {
    const [title, ...notes] = parts;
    const lines = [
      ...wrap(title.replaceAll(' -> ', ' → '), w - 24, measure).map((s) => svg('text', {}, s)),
      ...notes.flatMap((note) => wrap(note, w - 24, (s) => s.length * 8))
        .map((s) => svg('text', { class: 'proof' }, s)),
    ];
    return { lines, height: 24 + lines.length * 19 };
  });

  // Alternate row direction so every edge connects adjacent boxes.
  let y = 1;
  for (let i = 0; i < steps.length; i += cols) {
    const row = steps.slice(i, i + cols);
    const h = Math.max(...row.map((step) => step.height));
    const reverse = (i / cols) % 2 === 1;
    row.forEach(({ lines, height }, j) => {
      const x = 1 + (reverse ? cols - 1 - j : j) * (w + gap);
      const terminal = i + j === 0 || i + j === steps.length - 1;
      const group = svg('g', { transform: `translate(${x} ${y})` },
        svg('rect', { width: w, height: h, rx: 4, class: terminal ? 'terminal' : 'pass' }),
      );
      lines.forEach((line, k) => {
        line.setAttribute('x', '12');
        line.setAttribute('y', String((h - height) / 2 + 26 + k * 19));
        group.append(line);
      });
      graph.append(group);
      if (i + j === steps.length - 1) return;
      const down = j === cols - 1;
      graph.append(svg('path', {
        transform: down ? `translate(${x + w / 2} ${y + h}) rotate(90)`
          : `translate(${reverse ? x : x + w} ${y + h / 2}) rotate(${reverse ? 180 : 0})`,
        d: 'M1 0H30 M24 -4L30 0L24 4',
      }));
    });
    y += h + gap;
  }
  graph.setAttribute('height', String(y - gap + 1));
  return graph;
}

export function rewriteGraph(result: ExplainResult): HTMLElement {
  const box = el('div', 'num-pg-rewrite');
  const chain = rewriteChain(result);
  const context = document.createElement('canvas').getContext('2d');
  onWidth(box, 0, (width) => {
    if (context) context.font = getComputedStyle(box).font;
    const measure = (s: string) => context?.measureText(s).width ?? s.length * 15;
    box.replaceChildren(drawChain(chain, Math.max(240, width), measure));
  });
  return box;
}
