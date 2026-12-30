/** What a sampling run costs and what it leaves behind, in words. */
import type { SampleResult } from './engine';
import type { Tally } from './pool';
import type { Encodings } from './tabular';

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

/**
 * What a chain keeps apart from its draws: its record on the page, the JSON that takes it to the
 * compiler, and the copy the compiler reads it into. Each chain repeats all parameter names.
 */
const CHAIN_BYTES = 8 * 1024;
const CHAIN_NAME_BYTES = 160;
/** A running worker: its own JavaScript engine and WebAssembly memory. */
const WORKER_BYTES = 16 * 1024 ** 2;

/** The compiler combines all draws and chain records in one memory, and refuses more than this. */
const MAX_COMBINED_BYTES = 1024 ** 3;
/** About what a browser gives to one tab. */
const MAX_TAB_BYTES = 4 * 1024 ** 3;

export type Load = { tier: Estimate['warning_tier'] | 'blocked'; overheadBytes: number };

/** The compiler's estimate counts only draws and steps. This adds the cost of chains and workers. */
export function assess(e: Estimate, workers: number): Load {
  const records = e.n_chains * (CHAIN_BYTES + CHAIN_NAME_BYTES * e.param_count);
  const running = Math.min(workers, e.n_chains) * WORKER_BYTES;
  const combined = e.draw_buffer_bytes + records;
  const overheadBytes = records + running;
  if (
    !e.within_safe_bounds ||
    combined > MAX_COMBINED_BYTES ||
    combined + running > MAX_TAB_BYTES
  ) {
    return { tier: 'blocked', overheadBytes };
  }
  const tiers = ['ok', 'caution', 'high', 'critical'] as const;
  // The same limits as the compiler has for draws alone.
  const own = [32, 128, 512].filter((mb) => combined >= mb * 1024 ** 2).length;
  return { tier: tiers[Math.max(own, tiers.indexOf(e.warning_tier))], overheadBytes };
}

export const advice = (tier: Load['tier']): string =>
  ({
    ok: '',
    caution: 'This run can take a while.',
    high: 'This is a large run. It can take minutes and slow this device.',
    critical: 'This run comes close to the memory limit of a browser tab. Save your project first.',
    blocked:
      'This run does not fit in the memory of a browser tab. Lower Chains, Warmup, or Draws to sample.',
  })[tier];

/** `Chain 1/4 done · 2/4 running`. */
export function progress({ queued, running, done, failed, total }: Readonly<Tally>): string {
  if (done === total) return 'Combining chains';
  const count = (n: number) => n.toLocaleString();
  return [
    `Chain ${count(done)}/${count(total)} done`,
    `${count(running)}/${count(total)} running`,
    ...(queued ? [`${count(queued)} queued`] : []),
    ...(failed ? [`${count(failed)} failed`] : []),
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

/** Where the posterior predictive check and PSIS-LOO of a run come from. */
export type ChecksProvenance = {
  /** `same_fit` came with the draws. The other two sampled again with the same settings. */
  source: 'same_fit' | 'exact_rerun' | 'separate_cascade_run';
  /** Whether they were computed from the draws in `draws.arrow`. */
  matches_exported_draws: boolean;
};

export function checksProvenance(sampler: string, reran: boolean): ChecksProvenance {
  if (!reran) return { source: 'same_fit', matches_exported_draws: true };
  // Cascade seeds its chains differently when they share a worker. NUTS and MAMS do not.
  return sampler === 'cascade'
    ? { source: 'separate_cascade_run', matches_exported_draws: false }
    : { source: 'exact_rerun', matches_exported_draws: true };
}

/** What readers of the checks must know, or null if they describe the draws of the run. */
export const provenanceNote = ({ source }: ChecksProvenance): string | null =>
  source === 'separate_cascade_run'
    ? 'From a separate Cascade run with the same settings, not from the draws in Summary, Traces, or the fit bundle. Small differences are expected.'
    : null;

/** The text of `diagnostics.json`. The provenance is there only if the checks are. */
export const fitReport = (
  fit: SampleResult,
  extra: { seed: number; encodings?: Encodings; provenance: ChecksProvenance },
): string =>
  JSON.stringify(
    {
      ...fit,
      seed: extra.seed,
      ...((fit.ppc || fit.loo) && { predictive_checks_provenance: extra.provenance }),
      ...(extra.encodings && {
        dim_encodings: extra.encodings.dims,
        group_encodings: extra.encodings.variables,
      }),
    },
    (key, value) => (NOT_REPORTED.has(key) ? undefined : value),
    2,
  );
