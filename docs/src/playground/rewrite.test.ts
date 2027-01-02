import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';
import type { ExplainResult } from './engine';
import { drawChain, parseChain, rewriteChain } from './rewrite.ts';

const source = `flowchart LR
  Model["schools (11 coords)"]
  P4_1["Pass 4: LogQuad 1D alpha<br/>NumenomicsPPL.logQuad_blockDiag_sound (054d92e2)"]
  Model --> P4_1
  P6_2["Pass 6: Bijectors (2 transforms)"]
  P4_1 --> P6_2
  Reduced["ReducedPosterior (11 -> 3 coords)"]
  P6_2 --> Reduced
`;

const plain: ExplainResult = {
  model_name: 'plain', orig_dim: 1, reduced_dim: 1, model_hash: 'abc',
  certificates_verified: 0, decisions: [], explain_text: '1 → 1 sampling dimensions',
};

test('reads the compiler chain, including proof and digest', () => {
  assert.deepEqual(parseChain(source), [
    ['schools (11 coords)'],
    ['Pass 4: LogQuad 1D alpha', 'NumenomicsPPL.logQuad_blockDiag_sound (054d92e2)'],
    ['Pass 6: Bijectors (2 transforms)'],
    ['ReducedPosterior (11 -> 3 coords)'],
  ]);
});

test('follows edges independently of declaration order and accepts alternate breaks', () => {
  const graph = 'flowchart LR\r\n B["end"]\r\n A-->B\r\n A["a [label]<br />proof<BR>digest"]';
  assert.deepEqual(parseChain(graph), [['a [label]', 'proof', 'digest'], ['end']]);
});

test('no fired passes connects the two endpoints directly, with or without source', () => {
  assert.deepEqual(parseChain('flowchart LR\nA["plain"]\nB["output"]\nA --> B'), [['plain'], ['output']]);
  assert.deepEqual(rewriteChain(plain), [['plain', '1 dimension'], ['Sampler input', '1 dimension']]);
});

test('rejects broken, disconnected, branching and cyclic graphs and uses fired decisions', () => {
  for (const mermaid of [
    '', 'garbage', source.replace('Model --> P4_1', 'Model --> Missing'),
    source + 'Model --> Reduced', source + 'Reduced --> Model', source + 'Model["again"]',
    source + 'Z["isolated"]', source + 'Z["loop"]\nZ --> Z', source.replace('P4_1[', 'P4_1('),
  ]) {
    assert.equal(parseChain(mermaid), undefined);
    const chain = rewriteChain({ ...plain, mermaid, decisions: [
      { pass: 1, status: 'skipped', rule: 'unused', reason: 'skip' },
      { pass: 2, status: 'fired', rule: 'stats', reason: 'loaded' },
      { pass: 4, status: 'fired', rule: 'collapse', reason: '', certificate_digest: '0123456789' },
    ] });
    assert.deepEqual(chain.slice(1, -1), [['Pass 2: stats', 'loaded'], ['Pass 4: collapse', '01234567']]);
  }
});

test('SVG keeps text inert, wraps identifiers and connects rows on desktop and mobile', async () => {
  const window = new Window();
  const page = globalThis as unknown as Record<string, unknown>;
  page.document = window.document;
  try {
    const chain = parseChain(source)!;
    const digest = 'abcdef01'.repeat(12);
    chain.splice(2, 0, ['<script>test</script>', digest]);
    for (const width of [526, 324]) {
      const graph = drawChain(chain, width, (s) => s.length * 9);
      assert.equal(graph.namespaceURI, 'http://www.w3.org/2000/svg');
      assert.equal(graph.getAttribute('role'), 'img');
      assert.match(graph.getAttribute('aria-label')!, /schools.*LogQuad.*Bijectors.*ReducedPosterior/);
      assert.equal(graph.querySelector('script'), null);
      assert.doesNotMatch(graph.textContent!, /<br/);
      assert.equal(graph.querySelectorAll('rect').length, 5);
      assert.equal(graph.querySelectorAll('path').length, 4);
      const proof = graph.querySelectorAll('g')[2].querySelectorAll('.proof');
      assert.ok(proof.length > 1);
      assert.equal([...proof].map((t) => t.textContent).join(''), digest);
      const arrows = [...graph.querySelectorAll('path')].map((p) => p.getAttribute('transform')!.split('rotate')[1]);
      assert.deepEqual(arrows, width === 526 ? ['(0)', '(90)', '(180)', '(90)'] : Array(4).fill('(90)'));
    }
  } finally {
    delete page.document;
    await window.happyDOM.close();
  }
});
