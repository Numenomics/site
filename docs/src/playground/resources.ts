/** What a sampling run costs and what it leaves behind, in words. */
import type { SampleResult } from './engine';

export type Estimate = {
  model_hash: string;
  param_count: number;
  reduced_dim: number;
  n_chains: number;
  n_draws: number;
  warmup: number;
  draw_buffer_bytes: number;
  arrow_bundle_bytes_est: number;
  within_safe_bounds: boolean;
  warning_tier: 'ok' | 'caution' | 'high' | 'critical';
};

export function bytes(count: number): string {
  if (count < 1024) return `${count} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = count / 1024;
  let unit = 0;
  // 1023.5 would round up to 1024.
  while (value >= 1023.5 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 9.95 ? value.toFixed(1).replace(/\.0$/, '') : value.toFixed(0)} ${units[unit]}`;
}

export function duration(ms: number): string {
  if (ms < 1000) return `${ms.toFixed(0)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 9950 ? 1 : 0)} s`;
  const minutes = Math.round(ms / 60_000);
  return minutes < 60 ? `${minutes} min` : `${(minutes / 60).toFixed(1)} h`;
}

/** How long one chain of a past run took. */
export type Pace = {
  /** The model, data, and sampler that the pace is for. */
  key: string;
  msPerStep: number;
};

export function pace(key: string, chainMs: (number | null)[], steps: number): Pace | null {
  const known = chainMs.filter((ms): ms is number => typeof ms === 'number' && Number.isFinite(ms));
  if (known.length === 0 || steps <= 0) return null;
  return { key, msPerStep: known.reduce((a, b) => a + b, 0) / known.length / steps };
}

/** Wall time when `workers` chains run at once and the others wait. */
export const expectedMs = (e: Estimate, { msPerStep }: Pace, workers: number): number =>
  Math.ceil(e.n_chains / Math.max(1, workers)) * (e.warmup + e.n_draws) * msPerStep;

/** `4 × 2,000 · 12 params · 768 KB draws`, with the time once a run has shown the pace. */
export function describe(e: Estimate, wallMs: number | null): string {
  return [
    `${e.n_chains.toLocaleString()} × ${e.n_draws.toLocaleString()}`,
    `${e.param_count.toLocaleString()} param${e.param_count === 1 ? '' : 's'}`,
    `${bytes(e.draw_buffer_bytes)} draws`,
    ...(wallMs === null ? [] : [wallMs < 1000 ? 'under 1 s' : `about ${duration(wallMs)}`]),
  ].join(' · ');
}

export function advice(e: Estimate): string {
  if (!e.within_safe_bounds) {
    return 'This run does not fit in the memory of a browser tab. Lower Chains, Warmup, or Draws to sample.';
  }
  return {
    ok: '',
    caution: 'This run can take a while.',
    high: 'This is a large run. It can take minutes and slow this device.',
    critical: 'This run comes close to the memory limit of a browser tab. Save your project first.',
  }[e.warning_tier];
}

/** `Chain 1/4 done · 2/4 running`. */
export function progress(states: readonly ('queued' | 'running' | 'done')[]): string {
  const count = (state: string) => states.filter((s) => s === state).length;
  const total = states.length;
  if (count('done') === total) return 'Combining chains';
  return [
    `Chain ${count('done')}/${total} done`,
    `${count('running')}/${total} running`,
    ...(count('queued') ? [`${count('queued')} queued`] : []),
  ].join(' · ');
}

export type Reader = { id: string; label: string; code: string };

/** One line that opens the draws of a fit bundle in each language. */
export const READERS: Reader[] = [
  {
    id: 'python',
    label: 'Python',
    code: 'import pyarrow as pa; draws = pa.ipc.open_file("draws.arrow").read_pandas()',
  },
  { id: 'r', label: 'R', code: 'draws <- arrow::read_ipc_file("draws.arrow")' },
  { id: 'julia', label: 'Julia', code: 'using Arrow, DataFrames; draws = DataFrame(Arrow.Table("draws.arrow"))' },
];

/**
 * Left out of `diagnostics.json`: `draws.arrow` has every draw, not only the sample that the plots
 * use, and the compiler does not count tree depth hits yet, so its zeros would look like a pass.
 */
const NOT_REPORTED = new Set([
  'chain_draws',
  'chain_draws_total_params',
  'chain_draws_truncated',
  'max_treedepth_hits',
]);

/** The text of `diagnostics.json`. */
export const fitReport = (
  fit: SampleResult,
  extra: { seed: number; dim_encodings?: Record<string, string[]> },
): string =>
  JSON.stringify({ ...fit, ...extra }, (key, value) => (NOT_REPORTED.has(key) ? undefined : value), 2);
