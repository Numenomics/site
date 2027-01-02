import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { markdownToHtml } from 'satteri';
import { mathCharacters, subsetMathFont } from '../plugins/math-font.mjs';
import { temmlMath } from '../plugins/temml-math.mjs';
import { certificates, validateGraph } from '../scripts/generate-proofs.mjs';
import data from '../src/data/verification-graph.json' with { type: 'json' };

const render = (source) => markdownToHtml(source, {
  features: { math: true },
  mdastPlugins: [temmlMath()],
}).html;

test('math renders native MathML with display wrapper only for blocks', () => {
  const html = render('$x + h + \\alpha < y$\n\n$$\nx^2\n$$');
  assert.equal(html.match(/<math[\s>]/g).length, 2);
  assert.equal(html.match(/class="math-display"/g).length, 1);
  assert.equal(html.match(/display="block"/g).length, 1);
  assert.match(html, /<annotation encoding="application\/x-tex">x\^2<\/annotation>/);
  assert.doesNotMatch(html, /katex/i);
  assert.throws(() => render('$\\invalidcommand$'));
  assert.throws(() => render('$\\htmlClass{x}{y}$'));
});

test('mathCharacters excludes annotations, decodes entities, and adds auto-italic glyphs', () => {
  const html = render('$x + h + \\alpha < \\mathrm{d}$');
  const chars = mathCharacters(html);
  assert(chars.has('x') && chars.has('𝑥'));
  assert(chars.has('h') && chars.has('ℎ'));
  assert(chars.has('α') && chars.has('𝛼'));
  assert(chars.has('<'));
  assert(chars.has('d') && !chars.has('𝑑'));
  assert(!chars.has('\\'));
});

test('subsetMathFont writes a compact WOFF2 subset of STIX Two Math', async () => {
  const source = readFileSync(new URL('../src/content/docs/compiler/proof-reference.md', import.meta.url), 'utf8');
  const chars = mathCharacters(render(source));
  const font = await subsetMathFont(chars);
  assert.equal(font.subarray(0, 4).toString('ascii'), 'wOF2');
  assert(font.length > 0 && font.length < 150_000, `unexpected subset size ${font.length}`);
});

test('shell variables and R field access remain literal', () => {
  const html = render('default $XDG_CACHE_HOME/numenomics/sbc\n\n```r\nfit$draws\nfit$summary\n```');
  assert.doesNotMatch(html, /<math[\s>]/);
  assert.doesNotMatch(html, /katex/i);
  assert.match(html, /\$XDG_CACHE_HOME/);
  assert.match(html, /fit\$draws/);
});

test('every reference section has one anchor and all display equations render', () => {
  const source = readFileSync(new URL('../src/content/docs/compiler/proof-reference.md', import.meta.url), 'utf8');
  const html = render(source);
  for (const entry of data.entries) assert.equal(html.split('id="' + entry.id + '"').length, 2);
  assert.equal(html.match(/class="math-display"/g).length, source.match(/^ *\$\$$/gm).length / 2);
  assert.doesNotMatch(html, /katex/i);
});

test('graph endpoints and catalog references resolve', () => {
  validateGraph(data);
  assert.deepEqual(Object.values(data.graphs).map(g => [g.stages.length, g.nodes.length, g.edges.length]),
    [[5, 14, 13], [5, 13, 17]]);
  for (const key of ['entry_id', 'theorem_ids', 'citation_ids']) {
    const copy = structuredClone(data);
    copy.graphs.cascade.nodes[0][key] = key === 'entry_id' ? 'missing' : ['missing'];
    assert.throws(() => validateGraph(copy), /Unknown/);
  }
  for (const [id, t] of Object.entries(data.theorems)) {
    assert.equal(t.id, id);
    assert(t.github_url.endsWith('/' + data.pins.pudding_commit + '/' + t.file + '#L' + t.line));
    assert.equal(t.comparator_pinned, !!t.comparator_spec);
  }
});

test('certificate variants require a cataloged base and preserve trusted suffixes', () => {
  const source = 'pub const THEOREM_A: &str =\n "A.sound";\npub const THEOREM_B: &str = "A.sound+trusted:lift";';
  const catalog = [{ cert_const: 'THEOREM_A', declaration: 'A.sound' }];
  const result = certificates(source, catalog);
  assert.equal(result.variants.THEOREM_B.trusted_suffix, 'lift');
  assert.throws(() => certificates(source.replace('A.sound+', 'B.sound+'), catalog), /Unknown base/);
  assert.throws(() => certificates(source.replace('THEOREM_A', 'THEOREM_C'), catalog), /Uncataloged/);
});

test('all graph nodes have a pinned Rust source and each trusted variant links to a base', () => {
  for (const graph of Object.values(data.graphs)) {
    for (const node of graph.nodes) assert.match(node.rust_ref, /\.rs#L\d+$/);
  }
  for (const variant of Object.values(data.trusted_variants)) {
    assert(Object.values(data.theorems).some(t => t.declaration === variant.base_declaration));
    assert.equal(variant.full_string, variant.base_declaration + '+trusted:' + variant.trusted_suffix);
  }
});
