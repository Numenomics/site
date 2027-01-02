import temml from 'temml';

// Work on math nodes before highlighting or measuring code and tables.
export function temmlMath() {
  function render(node, ctx) {
    const display = node.type === 'math';
    const mathml = temml.renderToString(node.value, {
      displayMode: display,
      annotate: true,
      xml: false,
      strict: true,
      throwOnError: true,
      trust: false,
    });
    // A long display equation scrolls sideways in its own box instead of widening the page.
    const value = display ? `<div class="math-display">${mathml}</div>` : mathml;
    ctx.replaceNode(node, { type: 'html', value });
  }
  return { name: 'temml-math', math: render, inlineMath: render };
}
