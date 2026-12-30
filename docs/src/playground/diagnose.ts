/** What the numbers of a run mean. The panels in `inspect.ts` show these verdicts. */
import type { ParamSummary, PredictiveObservable } from './engine';

export const RHAT_LIMIT = 1.01;

/**
 * - `ok`: R̂ is at or below the limit.
 * - `high`: R̂ is above the limit.
 * - `constant`: every draw is the same, such as a fixed corner of a Cholesky factor. It has no R̂.
 * - `undefined`: the draws differ or are not all finite, but there is no finite R̂. Chains stuck at
 *   different values have an infinite R̂, which arrives as null.
 */
export type Convergence = 'ok' | 'high' | 'constant' | 'undefined';

export function convergence(s: ParamSummary): Convergence {
  if (s.rhat !== null) return s.rhat > RHAT_LIMIT ? 'high' : 'ok';
  return isConstant(s) ? 'constant' : 'undefined';
}

/** The SD of equal draws can be a rounding error above zero, because their mean is rounded. */
function isConstant({ mean, sd, q05, q95 }: ParamSummary): boolean {
  if (sd === null || mean === null) return false;
  return sd === 0 || (q05 !== null && q05 === q95 && sd <= 1e-11 * Math.abs(mean));
}

export const needsCare = (s: ParamSummary): boolean =>
  ['high', 'undefined'].includes(convergence(s));

type Values = PredictiveObservable['observed'];

/** Where an observation is, or null if it or an end of its interval is missing. */
export function within(y: number | null | undefined, lo: number | null, hi: number | null): boolean | null {
  if (![y, lo, hi].every(Number.isFinite)) return null;
  return y! >= lo! && y! <= hi!;
}

export type Coverage = {
  inside: number;
  /** Observations that have a finite interval, so `inside` is out of these. */
  counted: number;
  /** Observations left out because an end of their interval is missing. */
  unavailable: number;
};

/** How many observed values are inside their interval. Missing observations are not in any count. */
export function coverage(observed: Values, lo: Values, hi: Values): Coverage {
  const total: Coverage = { inside: 0, counted: 0, unavailable: 0 };
  observed.forEach((y, i) => {
    if (!Number.isFinite(y)) return;
    const hit = within(y, lo[i], hi[i]);
    if (hit === null) total.unavailable += 1;
    else total.counted += 1;
    if (hit) total.inside += 1;
  });
  return total;
}

/** Coverage of the 50% and 90% intervals in words, with the observations that were left out. */
export function describeCoverage(half: Coverage, most: Coverage, source: string): string {
  const share = (c: Coverage, level: string) =>
    c.counted
      ? `${c.inside} of ${c.counted} observations are inside their ${level} interval`
      : `no observation has a finite ${level} interval`;
  const left = (count: number, level: string) =>
    `${count} ${count === 1 ? 'observation has' : 'observations have'} no finite ${level} interval`;
  const text = `${share(half, '50%')} and ${share(most, '90%')}, from ${source}.`;
  const missing =
    half.unavailable === most.unavailable
      ? half.unavailable
        ? [left(half.unavailable, '50% or 90%')]
        : []
      : [
          ...(half.unavailable ? [left(half.unavailable, '50%')] : []),
          ...(most.unavailable ? [left(most.unavailable, '90%')] : []),
        ];
  return [
    text[0].toUpperCase() + text.slice(1),
    ...(missing.length ? [`Not counted: ${missing.join(', and ')}.`] : []),
  ].join(' ');
}
