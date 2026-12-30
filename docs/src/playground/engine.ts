/**
 * The compiler and samplers, loaded once as WebAssembly. Methods take source text and return
 * parsed results, and throw an `Error` with the compiler's message when a call fails.
 */

export type Diagnostic = {
  kind?: string;
  code?: string;
  span?: string;
  message?: string;
  missing_fact?: string;
  counterexample?: Record<string, unknown>;
};

export type CheckResult = {
  ok: boolean;
  hash?: string | null;
  model_name?: string | null;
  dims?: string[];
  params?: number;
  factors?: number;
  emits?: number;
  diagnostics: Diagnostic[];
};

export type ExplainResult = {
  model_name: string;
  model_hash: string;
  orig_dim: number;
  reduced_dim: number;
  certificates_verified: number;
  explain_text: string;
  mermaid?: string;
  receipt?: {
    all_certificates_verified: boolean;
    receipt_digest: string;
    proven: { rule: string; theorem: string; cert_digest: string }[];
  };
  decisions: {
    pass: number;
    rule: string;
    status: string;
    reason: string;
    certificate_digest?: string | null;
  }[];
};

export type StanImport = { num_source: string; warnings: string[] };

export type ParamSummary = {
  name: string;
  mean: number | null;
  sd: number | null;
  q05: number | null;
  q50: number | null;
  q95: number | null;
  rhat: number | null;
  ess_bulk: number;
  /** Missing in bundles from before the inspection payloads. */
  ess_tail?: number;
  mcse?: number | null;
};

/** JSON has no NaN or infinity, so values that are not finite arrive as null. */
type Values = (number | null)[];

/** Draws of one scalar parameter, by chain. Long chains keep evenly spaced draws. */
export type ParamTrace = { name: string; chains: Values[] };

/** Simulated data beside the observed data, both in the order of the observations. */
export type PredictiveObservable = {
  name: string;
  observed: Values;
  n_obs: number;
  q05: Values;
  q25: Values;
  q50: Values;
  q75: Values;
  q95: Values;
  sample_draws: Values[];
  obs_truncated: boolean;
};

export type Ppc = {
  available: boolean;
  reason?: string;
  n_draws_used: number;
  observables: PredictiveObservable[];
};

export type Loo = {
  available: boolean;
  reason?: string;
  elpd_loo?: number;
  se_elpd_loo?: number;
  p_loo?: number;
  waic?: number;
  max_pareto_k?: number;
  n_obs: number;
  n_draws: number;
  pareto_k: Values;
  pareto_k_truncated: boolean;
  k_counts: { good: number; ok: number; bad: number; very_bad: number };
};

export type PriorPredictive = { n_draws: number; observables: PredictiveObservable[] };

export type SampleResult = {
  model_hash: string;
  sampler?: string;
  orig_dim: number;
  reduced_dim: number;
  total_params: number;
  certificates_verified: number;
  chains: number;
  draws: number;
  divergences: number;
  total_draws: number;
  summaries: ParamSummary[];
  /** Missing in bundles from before the inspection payloads, like the fields below. */
  chain_draws?: ParamTrace[];
  chain_draws_total_params?: number;
  ppc?: Ppc;
  loo?: Loo;
};

export type SamplerInfo = {
  id: string;
  label: string;
  description: string;
  uses_warmup: boolean;
};

export type SampleOptions = { sampler: string; chains: number; warmup: number; draws: number };

type Wasm = {
  default: () => Promise<unknown>;
  check_num: (source: string) => string;
  format_num: (source: string) => string;
  explain_num: (source: string, data: string, model: undefined, optimize: number) => string;
  import_stan_to_num: (source: string) => string;
  list_samplers?: () => string;
  sample_num: (
    source: string,
    data: string,
    model: undefined,
    chains: number,
    warmup: number,
    draws: number,
    seed: bigint,
    sampler: string,
  ) => string;
  prior_predictive_num?: (
    source: string,
    data: string,
    model: undefined,
    draws: number,
    seed: bigint,
  ) => string;
};

// Bundles from before the sampler option always run NUTS.
const NUTS_ONLY: SamplerInfo[] = [
  { id: 'nuts', label: 'NUTS', description: 'No-U-Turn sampler.', uses_warmup: true },
];

/** A fixed seed, so a run gives the same draws every time. */
const SEED = 42n;

/** The most draws the compiler simulates for a prior predictive check. */
const PRIOR_DRAWS = 200;

export class Engine {
  readonly samplers: SamplerInfo[];
  /** False for bundles from before `prior_predictive_num`. */
  readonly simulatesPriors: boolean;
  private loads = 0;

  private constructor(
    private readonly entry: string,
    /** Set to null after a Wasm trap so the next call loads a fresh instance. */
    private wasm: Wasm | null,
  ) {
    this.samplers = wasm?.list_samplers ? JSON.parse(wasm.list_samplers()) : NUTS_ONLY;
    this.simulatesPriors = !!wasm?.prior_predictive_num;
  }

  static async load(entry: string): Promise<Engine> {
    return new Engine(entry, await instantiate(entry));
  }

  async check(source: string): Promise<CheckResult> {
    return JSON.parse(await this.call((w) => w.check_num(source)));
  }

  async format(source: string): Promise<string> {
    return this.call((w) => w.format_num(source));
  }

  async explain(source: string, data: string): Promise<ExplainResult> {
    return JSON.parse(await this.call((w) => w.explain_num(source, data, undefined, 6)));
  }

  async importStan(source: string): Promise<StanImport> {
    return JSON.parse(await this.call((w) => w.import_stan_to_num(source)));
  }

  async sample(source: string, data: string, o: SampleOptions): Promise<SampleResult> {
    return JSON.parse(
      await this.call((w) =>
        w.sample_num(source, data, undefined, o.chains, o.warmup, o.draws, SEED, o.sampler),
      ),
    );
  }

  /** Data simulated from the priors alone, without sampling. */
  async priorPredictive(source: string, data: string): Promise<PriorPredictive> {
    return JSON.parse(
      await this.call((w) => {
        if (!w.prior_predictive_num) throw new Error('This build cannot simulate from the priors.');
        return w.prior_predictive_num(source, data, undefined, PRIOR_DRAWS, SEED);
      }),
    );
  }

  private async call(run: (wasm: Wasm) => string): Promise<string> {
    if (!this.wasm) {
      // Use a fresh URL so the browser creates a new module instance instead of returning a cached one.
      this.loads += 1;
      this.wasm = await instantiate(`${this.entry}?reload=${this.loads}`);
    }
    try {
      return run(this.wasm);
    } catch (err) {
      if (err instanceof WebAssembly.RuntimeError) {
        // A trap can corrupt Wasm linear memory, so discard this instance.
        this.wasm = null;
        throw new Error(
          `The WebAssembly module trapped (${err.message}). Run again to load a fresh instance.`,
        );
      }
      throw err instanceof Error ? err : new Error(String(err));
    }
  }
}

async function instantiate(entry: string): Promise<Wasm> {
  const wasm = (await import(/* @vite-ignore */ entry)) as Wasm;
  await wasm.default();
  return wasm;
}
