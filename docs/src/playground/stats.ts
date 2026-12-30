/** Order statistics behind the inspection plots. */

/** Share of `sorted` at or below `x`. */
export function ecdf(sorted: number[], x: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] <= x) lo = mid + 1;
    else hi = mid;
  }
  return sorted.length ? lo / sorted.length : 0;
}

/** Linear-interpolation quantile of `sorted`. */
export function quantile(sorted: number[], p: number): number {
  const at = p * (sorted.length - 1);
  const below = Math.floor(at);
  const next = Math.min(below + 1, sorted.length - 1);
  return sorted[below] + (at - below) * (sorted[next] - sorted[below]);
}

export const ascending = (values: Iterable<number>): number[] =>
  Float64Array.from(values).sort() as unknown as number[];

/** Fractional ranks at which the rank ECDFs and their band are evaluated. */
export type RankEcdf = {
  /** Fractional rank among the pooled draws, in (0, 1]. */
  rank: number[];
  /** For each chain, its ECDF at each rank minus the value expected under perfect mixing. */
  difference: number[][];
  /** Simultaneous 95% limits for `difference` over all ranks and chains. */
  lower: number[];
  upper: number[];
};

/**
 * Multiple-sample rank ECDF comparison of Säilynoja, Bürkner and Vehtari (2022),
 * "Graphical test for discrete uniformity and its applications in goodness-of-fit evaluation
 * and multiple sample comparison". Every chain must have the same number of draws.
 */
export function rankEcdf(chains: number[][]): RankEcdf {
  const nChains = chains.length;
  const nDraws = chains[0].length;
  const total = nChains * nDraws;
  const random = mulberry32(1);
  // Equal values get random order. Otherwise a discrete parameter looks like bad mixing.
  const pooled = chains
    .flatMap((draws, chain) => draws.map((value) => ({ value, chain, tie: random() })))
    .sort((a, b) => a.value - b.value || a.tie - b.tie);

  const cuts = cutpoints(nChains, nDraws);
  const counts = countsAt(
    pooled.map((d) => d.chain),
    cuts,
    nChains,
  );
  const [lower, upper] = simultaneousBand(nChains, nDraws);
  return {
    rank: cuts.map((s) => s / total),
    difference: counts.map((chain) => chain.map((c, j) => c / nDraws - cuts[j] / total)),
    lower,
    upper,
  };
}

const LEVEL = 0.95;
const SIMULATIONS = 1000;
const bands = new Map<string, [number[], number[]]>();

function cutpoints(nChains: number, nDraws: number): number[] {
  const n = Math.min(nDraws, 100);
  return Array.from({ length: n }, (_, j) => Math.floor(((j + 1) * nDraws * nChains) / n));
}

/** How many of each chain's draws are among the `cuts[j]` lowest-ranked. */
function countsAt(labels: ArrayLike<number>, cuts: number[], nChains: number): number[][] {
  const seen = new Array<number>(nChains).fill(0);
  const counts = seen.map(() => new Array<number>(cuts.length));
  let i = 0;
  cuts.forEach((cut, j) => {
    for (; i < cut; i += 1) seen[labels[i]] += 1;
    for (let c = 0; c < nChains; c += 1) counts[c][j] = seen[c];
  });
  return counts;
}

/**
 * With perfect mixing, the number of a chain's draws among the `s` lowest is hypergeometric.
 * Simulated permutations of the chain labels give the pointwise level at which the limits hold
 * for every rank and chain at once.
 */
function simultaneousBand(nChains: number, nDraws: number): [number[], number[]] {
  const key = `${nChains}x${nDraws}`;
  const cached = bands.get(key);
  if (cached) return cached;

  const total = nChains * nDraws;
  const cuts = cutpoints(nChains, nDraws);
  const cdf = cuts.map((s) => hypergeometricCdf(nDraws, total - nDraws, s));
  const random = mulberry32(2);
  const labels = Uint8Array.from({ length: total }, (_, i) => i % nChains);
  const levels: number[] = [];
  for (let m = 0; m < SIMULATIONS; m += 1) {
    for (let i = total - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [labels[i], labels[j]] = [labels[j], labels[i]];
    }
    let level = 1;
    for (const chain of countsAt(labels, cuts, nChains)) {
      chain.forEach((count, j) => {
        const below = cdf[j][count];
        const above = 1 - (count > 0 ? cdf[j][count - 1] : 0);
        level = Math.min(level, 2 * below, 2 * above);
      });
    }
    levels.push(level);
  }
  const level = quantile(ascending(levels), 1 - LEVEL);
  const limit = (p: number) =>
    cuts.map((s, j) => cdf[j].findIndex((mass) => mass >= p) / nDraws - s / total);
  const band: [number[], number[]] = [limit(level / 2), limit(1 - level / 2)];
  bands.set(key, band);
  return band;
}

/** P(X <= k) for k = 0..marked, drawing `drawn` from `marked + unmarked` items. */
function hypergeometricCdf(marked: number, unmarked: number, drawn: number): number[] {
  const all = marked + unmarked;
  const logFactorial = new Float64Array(all + 1);
  for (let i = 1; i <= all; i += 1) logFactorial[i] = logFactorial[i - 1] + Math.log(i);
  const choose = (n: number, k: number) =>
    k < 0 || k > n ? -Infinity : logFactorial[n] - logFactorial[k] - logFactorial[n - k];
  let mass = 0;
  const cdf = Array.from({ length: marked + 1 }, (_, k) => {
    mass += Math.exp(choose(marked, k) + choose(unmarked, drawn - k) - choose(all, drawn));
    return Math.min(1, mass);
  });
  // Rounding can leave the last value just under 1, where no quantile would find it.
  cdf[marked] = 1;
  return cdf;
}

/** Small seeded generator, so the same draws always give the same plot. */
function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
