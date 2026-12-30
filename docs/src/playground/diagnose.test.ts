import assert from 'node:assert/strict';
import test from 'node:test';
import { convergence, coverage, describeCoverage, needsCare, within } from './diagnose.ts';
import type { ParamSummary } from './engine.ts';

const param = (fields: Partial<ParamSummary>): ParamSummary => ({
  name: 'mu', mean: 0, sd: 1, q05: -1.6, q50: 0, q95: 1.6, rhat: 1, ess_bulk: 400, ...fields,
});

test('a finite R̂ is judged against the limit', () => {
  assert.equal(convergence(param({ rhat: 1.01 })), 'ok');
  assert.equal(convergence(param({ rhat: 1.02 })), 'high');
});

test('no R̂ is harmless only for a constant', () => {
  // Chains stuck at 0 and 1 have an infinite R̂, which JSON cannot hold.
  const stuck = param({ rhat: null, mean: 0.5, sd: 0.5, q05: 0, q50: 0.5, q95: 1 });
  assert.equal(convergence(stuck), 'undefined');
  assert.ok(needsCare(stuck));
  const constant = param({ rhat: null, mean: 1, sd: 0, q05: 1, q50: 1, q95: 1 });
  assert.equal(convergence(constant), 'constant');
  assert.ok(!needsCare(constant));
});

test('rounding in the SD of equal draws does not hide or invent a constant', () => {
  const same = { rhat: null, q05: 0.1, q50: 0.1, q95: 0.1 };
  assert.equal(convergence(param({ ...same, mean: 0.10000000000000184, sd: 1.8e-15 })), 'constant');
  assert.equal(convergence(param({ ...same, mean: 0.1, sd: 1e-3 })), 'undefined');
  // Chains stuck very close together are still apart.
  assert.equal(
    convergence(param({ rhat: null, mean: 1e6, sd: 5e-7, q05: 1e6 - 5e-7, q95: 1e6 + 5e-7 })),
    'undefined',
  );
});

test('draws that are not finite need care', () => {
  assert.equal(convergence(param({ rhat: null, mean: null, sd: null })), 'undefined');
});

test('an observation without a full interval is neither inside nor outside', () => {
  assert.equal(within(1, 0, 2), true);
  assert.equal(within(3, 0, 2), false);
  assert.equal(within(1, null, 2), null);
  assert.equal(within(1, 0, NaN), null);
  assert.equal(within(null, 0, 2), null);
});

test('coverage leaves out and reports missing intervals', () => {
  const observed = [1, 5, 1, 1, 1, null];
  const lo = [0, 0, null, 0, NaN, 0];
  const hi = [2, 2, 2, Infinity, 2, 2];
  assert.deepEqual(coverage(observed, lo, hi), { inside: 1, counted: 2, unavailable: 3 });
});

test('coverage in words gives each interval its own total', () => {
  const full = { inside: 4, counted: 8, unavailable: 0 };
  assert.equal(
    describeCoverage(full, { inside: 7, counted: 8, unavailable: 0 }, '200 draws'),
    '4 of 8 observations are inside their 50% interval and 7 of 8 observations are inside their 90% interval, from 200 draws.',
  );
  assert.match(
    describeCoverage(full, { inside: 6, counted: 7, unavailable: 1 }, '200 draws'),
    /6 of 7 .* Not counted: 1 observation has no finite 90% interval\.$/,
  );
  const none = { inside: 0, counted: 0, unavailable: 8 };
  assert.equal(
    describeCoverage(none, none, '200 draws'),
    'No observation has a finite 50% interval and no observation has a finite 90% interval, from 200 draws. Not counted: 8 observations have no finite 50% or 90% interval.',
  );
});
