import assert from 'node:assert/strict';
import test from 'node:test';
import { ascending, ecdf, quantile, rankEcdf } from './stats.ts';

let state = 12345;
const uniform = () => {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return state / 2 ** 32;
};
const chains = (n: number, draws: number, value: (chain: number) => number) =>
  Array.from({ length: n }, (_, c) => Array.from({ length: draws }, () => value(c)));
const outside = ({ difference, lower, upper }: ReturnType<typeof rankEcdf>) =>
  difference.some((d) => d.some((v, j) => v < lower[j] - 1e-9 || v > upper[j] + 1e-9));

test('ECDF and quantiles', () => {
  const sorted = ascending([3, 1, 2, 2]);
  assert.deepEqual([0.9, 1, 2, 2.5, 3].map((x) => ecdf(sorted, x)), [0, 0.25, 0.75, 0.75, 1]);
  assert.deepEqual([0, 0.5, 1].map((p) => quantile(sorted, p)), [1, 2, 3]);
});

/** How many of 400 runs with four agreeing chains leave the band. */
const misses = (value: () => number) =>
  Array.from({ length: 400 }).filter(() => outside(rankEcdf(chains(4, 100, value)))).length;

// Binomial(400, 0.05) is within 5..36 with probability above 0.999.
test('the band holds about 95% of well-mixed runs', () => {
  const count = misses(uniform);
  assert.ok(count >= 5 && count <= 36, `${count} of 400 left the band`);
});

test('ties do not count as bad mixing', () => {
  const count = misses(() => Math.round(uniform()));
  assert.ok(count >= 5 && count <= 36, `${count} of 400 left the band`);
});

test('a shifted chain leaves the band', () => {
  assert.ok(outside(rankEcdf(chains(4, 250, (c) => uniform() + (c === 2 ? 0.3 : 0)))));
});

test('each curve ends at zero and the band holds zero', () => {
  for (const [n, draws] of [[2, 10], [8, 125], [4, 250]]) {
    const { rank, difference, lower, upper } = rankEcdf(chains(n, draws, uniform));
    assert.equal(rank.at(-1), 1);
    assert.ok(difference.every((d) => Math.abs(d.at(-1)!) < 1e-12));
    assert.ok(lower.every((v, j) => v <= 1e-9 && upper[j] >= -1e-9));
  }
});
