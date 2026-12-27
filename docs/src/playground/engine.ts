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
};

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
};

// Bundles from before the sampler option always run NUTS.
const NUTS_ONLY: SamplerInfo[] = [
  { id: 'nuts', label: 'NUTS', description: 'No-U-Turn sampler.', uses_warmup: true },
];

/** A fixed seed, so a run gives the same draws every time. */
const SEED = 42n;

export class Engine {
  private loads = 0;

  private constructor(
    private readonly entry: string,
    private wasm: Wasm,
  ) {}

  static async load(entry: string): Promise<Engine> {
    return new Engine(entry, await instantiate(entry));
  }

  samplers(): SamplerInfo[] {
    return this.wasm.list_samplers ? JSON.parse(this.wasm.list_samplers()) : NUTS_ONLY;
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

  private async call(run: (wasm: Wasm) => string): Promise<string> {
    try {
      return run(this.wasm);
    } catch (err) {
      if (err instanceof WebAssembly.RuntimeError) {
        // A trap can leave the module's memory in a bad state, so start a fresh copy.
        this.loads += 1;
        this.wasm = await instantiate(`${this.entry}?reload=${this.loads}`);
        throw new Error(
          `The WebAssembly module trapped (${err.message}) and has been reloaded. Try running again.`,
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
