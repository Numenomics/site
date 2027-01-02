import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setupGraph } from '../src/scripts/decision-graph.ts';
import { Window } from 'happy-dom';

test('a fragment selects its graph, inspector and adjacent edges', (t) => {
  const window = new Window({ url: 'https://numenomics.com/docs/compiler/decision-graphs/#node=b' });
  t.after(() => window.happyDOM.close());
  const { document, location } = window;
  function graph(ids) {
    return `<section data-graph>
      <div class="drawing"><svg>
        <marker id="normal"></marker><marker id="active"></marker>
        ${ids.map(id => `<a data-node="${id}" href="#node=${id}"></a>`).join('')}
        ${ids.slice(1).map((id, i) => `<g class="edge" data-from="${ids[i]}" data-to="${id}"><path/></g>`).join('')}
      </svg></div>
      <div class="inspector">${ids.map(id => `<article id="node=${id}"></article>`).join('')}</div>
    </section>`;
  }
  document.body.innerHTML = `<div class="decisions">
    <nav><a href="#node=a">Compiler</a><a href="#node=b">Cascade</a></nav>
    ${graph(['a'])}${graph(['b','c','d'])}</div>`;
  setupGraph(document.querySelector('.decisions'));
  const current = () => document.querySelector('article:not([hidden])').id;
  assert.equal(current(), 'node=b');
  assert.equal(document.querySelector('nav [aria-current=true]').textContent, 'Cascade');
  assert.equal(document.querySelectorAll('.connected').length, 1);
  function key(id, key) {
    document.querySelector('[data-node=' + id + ']').dispatchEvent(new window.KeyboardEvent('keydown', { key }));
  }
  key('b', 'ArrowDown');
  assert.equal(current(), 'node=c');
  assert.equal(location.hash, '#node=c');
  assert.equal(document.querySelectorAll('.connected').length, 2);
  key('d', ' ');
  assert.equal(current(), 'node=d');
  key('b', 'Enter');
  assert.equal(current(), 'node=b');
  document.querySelector('nav a').click();
  assert.equal(current(), 'node=a');
  assert.equal(location.hash, '#node=a');
});
