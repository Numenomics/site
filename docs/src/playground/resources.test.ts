import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SampleResult } from './engine.ts';
import { advice, bytes, describe, duration, expectedMs, fitReport, pace, progress, type Estimate } from './resources.ts';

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

test('only a run outside the safe bounds says that it cannot start', () => {
  assert.equal(advice(estimate), '');
  assert.match(advice({ ...estimate, warning_tier: 'critical' }), /close to the memory limit/);
  assert.match(
    advice({ ...estimate, warning_tier: 'critical', within_safe_bounds: false }),
    /does not fit/,
  );
});

test('progress counts chains', () => {
  assert.equal(progress(['done', 'running', 'running', 'queued']), 'Chain 1/4 done · 2/4 running · 1 queued');
  assert.equal(progress(['done', 'done']), 'Combining chains');
});

test('the report leaves out plot draws and the tree depth count', () => {
  const fit = {
    chains: 1,
    chain_draws: [],
    max_treedepth_hits: 0,
    per_chain: [{ chain_index: 0, max_treedepth_hits: 0, e_bfmi: 1 }],
  } as unknown as SampleResult;
  assert.deepEqual(JSON.parse(fitReport(fit, { seed: 7, dim_encodings: { G: ['a'] } })), {
    chains: 1,
    per_chain: [{ chain_index: 0, e_bfmi: 1 }],
    seed: 7,
    dim_encodings: { G: ['a'] },
  });
});
