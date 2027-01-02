export function setupGraph(root: HTMLElement) {
  const window = root.ownerDocument.defaultView!;
  const { location, history } = window;
  const graphs = [...root.querySelectorAll<HTMLElement>('[data-graph]')];
  const links = [...root.querySelectorAll<HTMLAnchorElement>('nav a')];
  const nodes = [...root.querySelectorAll<SVGAElement>('[data-node]')];

  function select(node: SVGAElement) {
    const graph = node.closest<HTMLElement>('[data-graph]')!;
    const id = node.dataset.node!;
    graphs.forEach((g, i) => {
      g.hidden = g !== graph;
      links[i].setAttribute('aria-current', String(g === graph));
    });
    for (const step of nodes) step.setAttribute('aria-current', String(step === node));
    const markers = graph.querySelectorAll('marker');
    for (const edge of graph.querySelectorAll<SVGGElement>('.edge')) {
      const active = edge.dataset.from === id || edge.dataset.to === id;
      edge.classList.toggle('connected', active);
      const marker = markers[active ? 1 : 0];
      edge.querySelector('path')!.setAttribute('marker-end', 'url(#' + marker.id + ')');
    }
    for (const article of root.querySelectorAll('article')) article.hidden = article.id !== 'node=' + id;
    graph.querySelector('.inspector')!.scrollTop = 0;
    const box = graph.querySelector('.drawing')!;
    const rect = node.getBoundingClientRect();
    const bounds = box.getBoundingClientRect();
    if (rect.top < bounds.top || rect.bottom > bounds.bottom) {
      box.scrollTop += rect.top - bounds.top - (box.clientHeight - rect.height) / 2;
    }
  }

  function restore() {
    select(nodes.find(n => '#node=' + n.dataset.node === location.hash) ?? nodes[0]);
  }
  function activate(node: SVGAElement) {
    const hash = '#node=' + node.dataset.node;
    if (hash !== location.hash) history.pushState(null, '', hash);
    select(node);
  }
  for (const link of [...links, ...nodes]) {
    link.addEventListener('click', (event) => {
      if (event instanceof window.MouseEvent && (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) return;
      event.preventDefault();
      activate(nodes.find(n => '#node=' + n.dataset.node === link.getAttribute('href'))!);
    });
  }
  for (const node of nodes) {
    node.addEventListener('focus', () => {
      if (node.matches(':focus-visible') && node.getAttribute('aria-current') !== 'true') {
        history.replaceState(null, '', '#node=' + node.dataset.node);
        select(node);
      }
    });
    node.addEventListener('keydown', (event) => {
      const delta = ({ ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 } as Record<string, number>)[event.key];
      if (!delta && event.key !== ' ' && event.key !== 'Enter') return;
      event.preventDefault();
      const group = nodes.filter(n => n.ownerSVGElement === node.ownerSVGElement);
      const target = group.at((group.indexOf(node) + (delta ?? 0)) % group.length)!;
      activate(target);
      target.focus();
    });
  }
  root.classList.add('interactive');
  restore();
  if (location.hash.startsWith('#node=')) {
    const initialHash = location.hash;
    let interacted = false;
    const markInteracted = () => { interacted = true; };
    for (const ev of ['pointerdown', 'wheel', 'touchstart', 'keydown'] as const) {
      window.addEventListener(ev, markInteracted, { once: true, passive: true });
    }
    const align = () => {
      if (!interacted && location.hash === initialHash) root.scrollIntoView?.({ block: 'start' });
    };
    if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(align);
    else align();
    if (root.ownerDocument.readyState !== 'complete') {
      window.addEventListener('load', () => window.setTimeout(align, 0), { once: true });
    }
  }
  window.addEventListener('hashchange', restore);
}
