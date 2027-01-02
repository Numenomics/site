import { renderToString } from 'katex';

// Work on math nodes before highlighting or measuring code and tables.
export function katexMath() {
  function render(node, ctx) {
    ctx.replaceNode(node, {
      type: 'html',
      value: renderToString(node.value, {
        displayMode: node.type === 'math',
        strict: 'error',
        throwOnError: true,
      }),
    });
  }
  return { name: 'katex-math', math: render, inlineMath: render };
}
