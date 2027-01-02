// npm run generate:proofs [-- --check]
// Derive the mechanical fields from NUMENOMICS_DIR and its pinned PUDDING_DIR.
// The catalog owns the descriptions, graph topology, proof scopes and release metadata.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, globSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const catalog = new URL('../src/data/verification-graph.json', import.meta.url);
const read = (file) => readFileSync(file, 'utf8');
const json = (file) => JSON.parse(read(file));

export function validateGraph(data) {
  for (const [id, theorem] of Object.entries(data.theorems)) assert.equal(theorem.id, id);
  const entries = new Set(data.entries.map(e => e.id));
  assert.equal(entries.size, data.entries.length, 'Duplicate entry');
  const ids = new Set();
  function references(item) {
    for (const id of item.theorem_ids) assert(Object.hasOwn(data.theorems, id), 'Unknown theorem ' + id);
    for (const id of item.citation_ids) assert(Object.hasOwn(data.citations, id), 'Unknown citation ' + id);
  }
  data.entries.forEach(references);
  for (const graph of Object.values(data.graphs)) {
    assert.equal(graph.source_commit, data.pins.numenomics_commit);
    const nodes = new Set(graph.nodes.map(n => n.id));
    for (const node of graph.nodes) {
      assert(!ids.has(node.id), 'Duplicate node ' + node.id);
      ids.add(node.id);
      assert(graph.stages.some(s => s.id === node.stage), 'Unknown stage ' + node.stage);
      assert(entries.has(node.entry_id), 'Unknown entry ' + node.entry_id);
      assert(node.rust_ref.includes('/blob/' + graph.source_commit + '/'), node.rust_ref);
      references(node);
    }
    for (const { from, to } of graph.edges) {
      assert(nodes.has(from) && nodes.has(to), 'Unknown endpoint ' + from + ' → ' + to);
    }
  }
}

export function certificates(source, theorems) {
  const variants = {};
  const rules = new Set();
  const names = new Map();
  for (const [, name, value] of source.matchAll(/^pub const ((?:RULE|THEOREM)_\w+):\s*&str\s*=\s*"([^"]+)";/gm)) {
    if (name.startsWith('RULE_')) {
      rules.add(value);
      continue;
    }
    names.set(name, value);
    const [base, suffix] = value.split('+trusted:');
    if (suffix) {
      assert(theorems.some(t => t.declaration === base), 'Unknown base ' + base);
      variants[name] = { base_declaration: base, trusted_suffix: suffix, full_string: value };
    } else {
      assert(theorems.some(t => t.cert_const === name && (t.cert_declaration ?? t.declaration) === value), 'Uncataloged ' + name);
    }
  }
  assert.equal(names.size + rules.size, source.match(/^pub const (?:RULE|THEOREM)_/gm)?.length,
    'Unparsed or duplicate certificate constants');
  for (const t of theorems) {
    if (t.cert_const) assert.equal(names.get(t.cert_const), t.cert_declaration ?? t.declaration, t.cert_const);
  }
  assert.deepEqual(rules, new Set(theorems.filter(t => t.cert_const && t.rule_id).map(t => t.rule_id)));
  return { variants, cert_theorem_constants: names.size, cert_rule_constants: rules.size };
}

function leanIndex(root) {
  const locations = new Map();
  const audits = new Map();
  const counts = {};
  for (const file of globSync('lean/{src,plan}/**/*.lean', { cwd: root }).sort()) {
    const stack = [];
    const library = file.replace(/^lean\/(src|plan)\//, '').replace(/\/?Audit\.lean$/, '').replaceAll('/', '.');
    const lines = read(join(root, file)).split('\n');
    for (const [i, line] of lines.entries()) {
      const printed = /^\s*#print\s+axioms\s+(\S+)/.exec(line);
      if (printed && file.endsWith('Audit.lean')) {
        audits.set(printed[1], file);
        counts[library] = (counts[library] ?? 0) + 1;
      }
      const match = /^\s*(namespace|end|(?:private |protected )?(?:theorem|lemma))\s+([\w'.]+)/.exec(line);
      if (!match) continue;
      const [, kind, name] = match;
      if (kind === 'namespace') stack.push(name);
      else if (kind === 'end') {
        if (stack.at(-1) === name) stack.pop();
      } else locations.set([...stack, name].join('.'), { file, line: i + 1 });
    }
  }
  return { locations, audits, counts };
}

function comparator(root) {
  const { specs, challenge_ref } = json(join(root, 'comparator/baseline.json'));
  const pinned = new Map();
  let local = 0;
  for (const [name, pin] of Object.entries(specs)) {
    const spec = json(join(root, 'comparator', name));
    const names = spec.theorem_names;
    assert.equal(names.length, pin.theorem_count, name);
    const hash = createHash('sha256').update(names.join('\n') + '\n').digest('hex');
    assert.equal(hash, pin.theorem_names_sha256, name);
    const revision = pin.challenge_ref ?? challenge_ref;
    if (revision === 'local') local++;
    else assert.match(revision, /^[a-f0-9]{40}$/, name);
    for (const theorem of names) pinned.set(theorem, { name, module: spec.challenge_module });
  }
  return { pinned, local, specs: Object.keys(specs).length };
}

export function generate(data, num, pudding) {
  validateGraph(data);
  const cert = join(num, 'crates/numenomics-cert/src');
  // Release previews can name an exact proof revision before the verifier pin lands.
  const commit = process.env.PUDDING_COMMIT ?? /PINNED_PUDDING_COMMIT:\s*&str\s*=\s*"([a-f0-9]{40})"/.exec(read(join(cert, 'plan_v3.rs')))?.[1];
  assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: pudding, encoding: 'utf8' }).trim(),
    commit, 'Pudding checkout must match the requested proof revision');
  data.tcb.source_doc = `https://github.com/Numenomics/pudding/blob/${commit}/TRUSTED.md`;
  const theorems = Object.values(data.theorems);
  const { variants, ...constants } = certificates(read(join(cert, 'cert.rs')), theorems);
  const { locations, audits, counts } = leanIndex(pudding);
  const { pinned, local, specs } = comparator(pudding);
  for (const t of theorems) {
    const loc = locations.get(t.declaration);
    assert(loc, 'Missing declaration ' + t.declaration);
    const audit_file = audits.get(t.declaration);
    assert(audit_file, 'Missing audit ' + t.declaration);
    const pin = pinned.get(t.declaration);
    Object.assign(t, loc, {
      github_url: `https://github.com/Numenomics/pudding/blob/${commit}/${loc.file}#L${loc.line}`,
      audit_file,
      comparator_pinned: !!pin,
      comparator_spec: pin?.name ?? null,
      comparator_challenge_module: pin?.module ?? null,
    });
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  // A fixture can appear in more than one test. Count cases in the validator's test list.
  const tests = read(join(pudding, 'lean/test_plan_validator/run_tests.sh'));
  data.trusted_variants = variants;
  // Release tags, the Rust source revision and the workflow receipt are editorial pins.
  data.pins.pudding_commit = commit;
  data.pins.lean_toolchain = read(join(pudding, 'lean/lean-toolchain')).trim();
  data.pins.counts = {
    audited_total: total,
    audited_lean_src: total - counts.NumenomicsPlan,
    audited_lean_plan: counts.NumenomicsPlan,
    audited_by_library: counts,
    comparator_specs: specs,
    comparator_pinned_theorems: pinned.size,
    comparator_local_pins: local,
    plan_validator_fixtures: tests.match(/^    \("/gm).length,
    ...constants,
    cataloged_theorems: theorems.length,
  };
  return data;
}

if (import.meta.main) {
  const num = resolve(process.env.NUMENOMICS_DIR ?? join(import.meta.dirname, '../../../numenomics'));
  const pudding = resolve(process.env.PUDDING_DIR ?? join(import.meta.dirname, '../../../pudding'));
  if (!existsSync(num) || !existsSync(pudding)) {
    console.log('generate-proofs: checkouts not present; keeping committed verification-graph.json');
  } else {
    const original = json(catalog);
    const next = generate(structuredClone(original), num, pudding);
    if (process.argv.includes('--check')) {
      assert.deepEqual(next.tcb, original.tcb);
      assert.deepEqual(next.pins, original.pins);
      assert.deepEqual(next.trusted_variants, original.trusted_variants);
      for (const [id, theorem] of Object.entries(next.theorems)) {
        assert.deepEqual(theorem, original.theorems[id]);
      }
    } else writeFileSync(catalog, JSON.stringify(next, null, 2) + '\n');
    console.log('generate-proofs: verified ' + next.pins.counts.cataloged_theorems + ' theorems');
  }
}
