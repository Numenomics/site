/**
 * The compiler and samplers, loaded once as WebAssembly. Methods take source text and return
 * parsed results, and throw an `Error` with the compiler's message when a call fails.
 *
 * Quick calls run on the page. Sampling, imports, and exports run in Web Workers if the browser
 * has them. Without workers, sampling blocks the page and there are no draws to export.
 */
import {
  checkDraws,
  connect,
  sampleChains,
  TrapError,
  withPort,
  type ChainRequest,
  type ChainEvent,
  type Port,
} from './pool.ts';
import type { Estimate } from './resources';
import type { TableImport } from './tabular';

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
  /**
   * Null if the build of the compiler cannot count them, and absent if the run did not use workers.
   * Read it with `treeDepthHits`.
   */
  max_treedepth_hits?: number | null;
  total_draws: number;
  summaries: ParamSummary[];
  chain_draws?: ParamTrace[];
  chain_draws_total_params?: number;
  /** Only when chains ran in workers, like the three fields below. */
  total_cpu_ms?: number | null;
  per_chain?: ChainDiagnostics[];
  param_names?: string[];
  /** The model name in the program. */
  model_name?: string;
  /** Workers return only draws, so `Engine.checks` adds these two after such a run. */
  ppc?: Ppc;
  loo?: Loo;
};

export type ChainDiagnostics = {
  chain_index: number;
  divergences: number;
  max_treedepth_hits?: number | null;
  n_evals: number;
  wall_ms: number | null;
  step_size: number | null;
  e_bfmi: number | null;
};

/** A run and every draw of it, by chain, then draw, then parameter. Null without workers. */
export type Sampled = { fit: SampleResult; draws: Float64Array<ArrayBuffer> | null };

export type SamplerInfo = {
  id: string;
  label: string;
  description: string;
  uses_warmup: boolean;
};

type Wasm = {
  default: (from: { module_or_path: WebAssembly.Module }) => Promise<unknown>;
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
  /** Runs in workers. It is here only to tell whether the build has it. */
  compute_predictive_checks?: unknown;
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

/** Prior simulation uses a fixed seed, so it gives the same draws every time. */
const PRIOR_SEED = 42n;

/** The most draws the compiler simulates for a prior predictive check. */
const PRIOR_DRAWS = 200;

export class Engine {
  readonly samplers: SamplerInfo[];
  /** False for bundles from before `prior_predictive_num`. */
  readonly simulatesPriors: boolean;
  /** False for bundles from before `compute_predictive_checks`. Only a newer build can run `checks`. */
  readonly checksDraws: boolean;
  /** How many chains the device can run at once. Zero if the browser has no Web Workers. */
  readonly cores: number;
  private loads = 0;
  private readonly entry: string;
  private readonly module: WebAssembly.Module;
  /** Set to null after a Wasm trap so the next call loads a fresh instance. */
  private wasm: Wasm | null;
  /** Answers short calls that would still make typing stutter. Null after a trap, or without workers. */
  private helper: Port | null;

  private constructor(entry: string, module: WebAssembly.Module, wasm: Wasm, helper: Port | null) {
    this.entry = entry;
    this.module = module;
    this.wasm = wasm;
    this.helper = helper;
    this.samplers = wasm.list_samplers ? JSON.parse(wasm.list_samplers()) : NUTS_ONLY;
    this.simulatesPriors = !!wasm.prior_predictive_num;
    this.checksDraws = !!wasm.compute_predictive_checks;
    this.cores = helper ? Math.max(1, navigator.hardwareConcurrency || 1) : 0;
  }

  static async load(entry: string): Promise<Engine> {
    const module = await compile(new URL('numenomics_wasm_bg.wasm', new URL(entry, location.href)));
    const [wasm, helper] = await Promise.all([
      instantiate(entry, module),
      // Old browsers and strict content policies refuse module workers.
      connect(workerUrl(entry), module).catch(() => null),
    ]);
    return new Engine(entry, module, wasm, helper);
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

  /** Data simulated from the priors alone, without sampling. */
  async priorPredictive(source: string, data: string): Promise<PriorPredictive> {
    return JSON.parse(
      await this.call((w) => {
        if (!w.prior_predictive_num) throw new Error('This build cannot simulate from the priors.');
        return w.prior_predictive_num(source, data, undefined, PRIOR_DRAWS, PRIOR_SEED);
      }),
    );
  }

  /** The size of a run, without sampling. Throws if the model or the data is not valid. */
  async estimate(
    source: string,
    data: string,
    { chains, warmup, draws }: Pick<ChainRequest, 'chains' | 'warmup' | 'draws'>,
  ): Promise<Estimate> {
    return JSON.parse(
      await this.quick('estimate_fit_resources', source, data, chains, draws, warmup),
    );
  }

  /** Fits CSV or TSV text to the data that the model declares. `columns` renames columns. */
  async importTable(
    source: string,
    text: string,
    columns: Record<string, string> = {},
  ): Promise<TableImport> {
    const map = Object.keys(columns).length ? JSON.stringify(columns) : undefined;
    return JSON.parse(await this.quick('parse_tabular_for_model', text, source, undefined, map));
  }

  /** Runs each chain in its own worker, at most `workers` at once. `signal` stops all of them. */
  async sample(
    request: ChainRequest,
    options: {
      workers: number;
      signal: AbortSignal;
      onProgress?: (event: ChainEvent) => void;
    },
  ): Promise<Sampled> {
    const made = await this.run(request, options);
    // Builds from before `compute_predictive_checks` report zero hits for every run.
    return this.checksDraws ? made : { ...made, fit: withoutTreeDepth(made.fit) };
  }

  private async run(
    request: ChainRequest,
    options: Parameters<Engine['sample']>[1],
  ): Promise<Sampled> {
    if (this.cores > 0) {
      const workers = Math.min(options.workers, this.cores);
      return sampleChains(this.spawn, request, { ...options, workers });
    }
    const { source, data, chains, warmup, draws, seed, sampler } = request;
    const fit = await this.call((w) =>
      w.sample_num(source, data, undefined, chains, warmup, draws, seed, sampler),
    );
    return { fit: JSON.parse(fit), draws: null };
  }

  /** The posterior predictive check and PSIS-LOO of the draws of a run. */
  async checks(
    request: ChainRequest,
    { fit, draws }: Sampled,
    signal: AbortSignal,
  ): Promise<Required<Pick<SampleResult, 'ppc' | 'loo'>>> {
    if (!draws) throw new Error('This run has no draws to check.');
    if (!this.checksDraws) {
      throw new Error('This build of the compiler cannot check the draws of a run.');
    }
    return checkDraws(this.spawn, request, { fit, draws }, signal);
  }

  /** A zip with the model, the data, every draw, and the diagnostics. */
  async bundle(
    { source, data }: Pick<ChainRequest, 'source' | 'data'>,
    { fit, draws }: Sampled,
    diagnostics: string,
    csv: boolean,
  ): Promise<Uint8Array<ArrayBuffer>> {
    if (!draws) throw new Error('This run has no draws to export.');
    return withPort(this.spawn, undefined, (port) =>
      port.call('bundle', {
        source,
        data,
        diagnostics,
        names: fit.param_names ?? [],
        draws,
        nChains: fit.chains,
        nDraws: fit.draws,
        csv,
      }),
    );
  }

  private readonly spawn = (signal?: AbortSignal): Promise<Port> =>
    connect(workerUrl(this.entry), this.module, signal);

  /** Calls an export that returns a string, in the helper worker if there is one. */
  private async quick(name: string, ...args: unknown[]): Promise<string> {
    if (this.cores === 0) {
      return this.call((w) => (w as unknown as Record<string, (...a: unknown[]) => string>)[name](...args));
    }
    const helper = (this.helper ??= await this.spawn());
    try {
      return await helper.call('text', { name, args });
    } catch (err) {
      if (err instanceof TrapError && this.helper === helper) this.helper = null;
      throw err;
    }
  }

  private async call(run: (wasm: Wasm) => string): Promise<string> {
    if (!this.wasm) {
      // Use a fresh URL so the browser creates a new module instance instead of returning a cached one.
      this.loads += 1;
      this.wasm = await instantiate(`${this.entry}?reload=${this.loads}`, this.module);
    }
    try {
      return run(this.wasm);
    } catch (err) {
      if (err instanceof WebAssembly.RuntimeError) {
        // A trap can corrupt Wasm linear memory, so discard this instance.
        this.wasm = null;
        throw new TrapError(err.message);
      }
      throw err instanceof Error ? err : new Error(String(err));
    }
  }
}

/** Marks the tree depth counts of a run and of its chains as unknown. */
const withoutTreeDepth = (fit: SampleResult): SampleResult => ({
  ...fit,
  max_treedepth_hits: null,
  ...(fit.per_chain && {
    per_chain: fit.per_chain.map((chain) => ({ ...chain, max_treedepth_hits: null })),
  }),
});

const workerUrl = (entry: string) => entry.replace(/[^/]*$/, 'num-worker.js');

/** Compiled once here and shared with the workers. */
async function compile(url: URL): Promise<WebAssembly.Module> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url.pathname}: ${response.status}`);
  // Streaming needs the right content type, which some local servers do not send.
  return response.headers.get('content-type')?.startsWith('application/wasm')
    ? WebAssembly.compileStreaming(response)
    : WebAssembly.compile(await response.arrayBuffer());
}

async function instantiate(entry: string, module: WebAssembly.Module): Promise<Wasm> {
  const wasm = (await import(/* @vite-ignore */ entry)) as Wasm;
  await wasm.default({ module_or_path: module });
  return wasm;
}
