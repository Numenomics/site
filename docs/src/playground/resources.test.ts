import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SampleResult } from './engine.ts';
import { chainTally } from './pool.ts';
import {
  advice,
  assess,
  bytes,
  checksProvenance,
  describe,
  duration,
  expectedMs,
  fitReport,
  pace,
  progress,
  provenanceNote,
  type Estimate,
} from './resources.ts';

const estimate: Estimate = {
  model_hash: 'h',
  param_count: 12,
  reduced_dim: 3,
  n_chains: 4,
  n_draws: 2000,
  warmup: 1000,
  draw_buffer_bytes: 768_000,
  arrow_bundle_bytes_est: 836_096,
  within_safe_bounds: true,
  warning_tier: 'ok',
};

test('sizes and times are short', () => {
  assert.deepEqual([0, 1023, 1536, 768_000, 1024 ** 2 - 1, 1024 ** 3].map(bytes), [
    '0 B', '1023 B', '1.5 KB', '750 KB', '1 MB', '1 GB',
  ]);
  assert.deepEqual([12, 1500, 59_000, 90_000, 5_400_000].map(duration), ['12 ms', '1.5 s', '59 s', '2 min', '1.5 h']);
  assert.equal(describe(estimate, null), '4 × 2,000 · 12 params · 750 KB draws');
  assert.equal(describe(estimate, 300), '4 × 2,000 · 12 params · 750 KB draws · under 1 s');
});

test('time scales with steps and with chains that wait for a worker', () => {
  const p = pace('k', [900, 1100, null], 1000)!;
  assert.equal(p.msPerStep, 1);
  assert.equal(expectedMs(estimate, p, 4), 3000);
  assert.equal(expectedMs(estimate, p, 3), 6000);
  assert.equal(pace('k', [null], 1000), null);
});

test('chains and workers count toward the size of a run', () => {
  assert.equal(assess(estimate, 4).tier, 'ok');
  assert.equal(assess({ ...estimate, warning_tier: 'high' }, 4).tier, 'high');
  assert.equal(assess({ ...estimate, within_safe_bounds: false }, 4).tier, 'blocked');
  // One draw for each chain is almost no draws, but every chain still has a record.
  const wide = (n_chains: number): Estimate => ({
    ...estimate,
    n_chains,
    n_draws: 1,
    draw_buffer_bytes: n_chains * 12 * 8,
  });
  assert.equal(assess(wide(100), 4).tier, 'ok');
  assert.equal(assess(wide(20_000), 4).tier, 'high');
  assert.equal(assess(wide(200_000), 4).tier, 'blocked');
  // Waiting chains have no worker yet.
  const [two, four] = [assess(estimate, 2), assess(estimate, 4)].map((l) => l.overheadBytes);
  assert.equal(four - two, 2 * 16 * 1024 ** 2);
  assert.equal(assess(estimate, 100).overheadBytes, four);
  assert.equal(assess(wide(10_000), 1000).tier, 'blocked');
  assert.match(advice('blocked'), /does not fit/);
  assert.equal(advice('ok'), '');
});

test('progress counts chains', () => {
  const { tally, move } = chainTally(4);
  move('queued', 'running');
  move('queued', 'running');
  move('running', 'done');
  assert.equal(progress(tally), 'Chain 1/4 done · 1/4 running · 2 queued');
  move('running', 'failed');
  assert.equal(progress(tally), 'Chain 1/4 done · 0/4 running · 2 queued · 1 failed');
  assert.equal(progress({ queued: 0, running: 0, done: 2, failed: 0, total: 2 }), 'Combining chains');
});

const fit = {
  chains: 1,
  chain_draws: [],
  max_treedepth_hits: 0,
  per_chain: [{ chain_index: 0, max_treedepth_hits: 0, e_bfmi: 1 }],
} as unknown as SampleResult;

test('the report leaves out plot draws and the tree depth count', () => {
  const encodings = { dims: { G: ['a'] }, variables: { g: ['a'] } };
  const provenance = checksProvenance('nuts', true);
  assert.deepEqual(JSON.parse(fitReport(fit, { seed: 7, encodings, provenance })), {
    chains: 1,
    per_chain: [{ chain_index: 0, e_bfmi: 1 }],
    seed: 7,
    dim_encodings: { G: ['a'] },
    group_encodings: { g: ['a'] },
  });
});

test('the report says which draws the predictive checks describe', () => {
  const checked = { ...fit, ppc: { available: true }, loo: { available: true } } as SampleResult;
  const from = (sampler: string, reran: boolean) =>
    JSON.parse(fitReport(checked, { seed: 7, provenance: checksProvenance(sampler, reran) }))
      .predictive_checks_provenance;
  assert.deepEqual(from('cascade', true), {
    source: 'separate_cascade_run',
    matches_exported_draws: false,
  });
  for (const sampler of ['nuts', 'mams']) {
    assert.deepEqual(from(sampler, true), { source: 'exact_rerun', matches_exported_draws: true });
  }
  assert.deepEqual(from('cascade', false), { source: 'same_fit', matches_exported_draws: true });
  assert.match(provenanceNote(checksProvenance('cascade', true))!, /separate Cascade run/);
  assert.equal(provenanceNote(checksProvenance('nuts', true)), null);
});
