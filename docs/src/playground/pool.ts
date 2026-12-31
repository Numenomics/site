/**
 * Runs the compiler in Web Workers. `connect` starts one worker, and `sampleChains` runs one
 * worker for each chain, at most `workers` at a time, and combines what they return.
 */
import type { Loo, Ppc, SampleResult } from './engine';

export type ChainRequest = {
  source: string;
  data: string;
  sampler: string;
  chains: number;
  warmup: number;
  draws: number;
  seed: bigint;
};

/** Written by the compiler for one chain and read back by it. The page needs only these fields. */
export type ChainMeta = {
  chain_index: number;
  n_draws: number;
  n_params: number;
  diagnostics: { divergences: number; wall_ms: number | null };
};

type Calls = {
  text: { args: { name: string; args: unknown[] }; value: string };
  chain: {
    args: Omit<ChainRequest, 'chains'> & { index: number };
    value: { meta: ChainMeta; draws: Float64Array<ArrayBuffer> };
  };
  combine: {
    args: { draws: Float64Array<ArrayBuffer>; metas: ChainMeta[] };
    value: { fit: string; draws: Float64Array<ArrayBuffer> };
  };
  bundle: {
    args: {
      source: string;
      data: string;
      diagnostics: string;
      names: string[];
      draws: Float64Array<ArrayBuffer>;
      nChains: number;
      nDraws: number;
      csv: boolean;
    };
    value: Uint8Array<ArrayBuffer>;
  };
};

export interface Port {
  call<K extends keyof Calls>(
    name: K,
    args: Calls[K]['args'],
    transfer?: Transferable[],
  ): Promise<Calls[K]['value']>;
  /** Stops the worker at once, even inside a call. Calls that have not settled reject. */
  terminate(): void;
}

/** Starts a worker. It has no compiler until the promise resolves. `signal` closes it before that. */
export type Spawn = (signal?: AbortSignal) => Promise<Port>;

export const isAbort = (err: unknown): boolean => (err as Error | null)?.name === 'AbortError';

const stopped = () => new DOMException('Stopped.', 'AbortError');

/**
 * Starts the worker script at `url` with a compiled module. Rejects if the browser refuses. Until
 * the worker is ready, `signal` terminates it at once.
 */
export function connect(
  url: string,
  module: WebAssembly.Module,
  signal?: AbortSignal,
): Promise<Port> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(stopped());
    const worker = new Worker(url, { type: 'module' });
    const waiting = new Map<number, { resolve: (v: never) => void; reject: (e: Error) => void }>();
    let calls = 0;
    let dead: Error | null = null;

    const abort = () => stop(stopped());
    const stop = (reason: Error) => {
      dead ??= reason;
      signal?.removeEventListener('abort', abort);
      worker.terminate();
      for (const call of waiting.values()) call.reject(dead);
      waiting.clear();
      reject(dead);
    };
    const port: Port = {
      call: (name, args, transfer = []) =>
        new Promise((done, failed) => {
          if (dead) return failed(dead);
          const id = (calls += 1);
          waiting.set(id, { resolve: done as (v: never) => void, reject: failed });
          try {
            worker.postMessage({ id, call: name, args }, transfer);
          } catch (err) {
            waiting.delete(id);
            failed(err as Error);
          }
        }),
      terminate: () => stop(stopped()),
    };
    worker.onerror = (event) => {
      event.preventDefault?.();
      stop(new Error(event.message || 'The worker did not start.'));
    };
    worker.onmessage = ({ data }) => {
      if (data.id === undefined) {
        if (!data.ready) return stop(new Error(data.error));
        signal?.removeEventListener('abort', abort);
        return resolve(port);
      }
      const call = waiting.get(data.id);
      waiting.delete(data.id);
      if (data.error === undefined) return call?.resolve(data.value as never);
      call?.reject(data.trapped ? new TrapError(data.error) : new Error(data.error));
      // A trap can corrupt the memory of the instance.
      if (data.trapped) stop(new Error('The worker was closed after a WebAssembly trap.'));
    };
    signal?.addEventListener('abort', abort);
    try {
      worker.postMessage({ module });
    } catch (err) {
      // Without this the worker would stay alive with nothing to do.
      stop(err as Error);
    }
  });
}

/** The WebAssembly instance crashed, for example because it ran out of memory. */
export class TrapError extends Error {
  constructor(reason: string) {
    super(`The WebAssembly module trapped (${reason}). Run again to load a fresh instance.`);
  }
}

export type ChainState = 'queued' | 'running' | 'done' | 'failed';

/** How many chains are in each state. */
export type Tally = Record<ChainState, number> & { readonly total: number };

/** One chain that changed state, and the counts after it. */
export type ChainEvent = { index: number; state: ChainState; tally: Readonly<Tally> };

/** Counts chains as they change state. A change costs the same however many chains there are. */
export function chainTally(total: number) {
  const tally: Tally = { queued: total, running: 0, done: 0, failed: 0, total };
  return {
    tally: tally as Readonly<Tally>,
    move(from: ChainState, to: ChainState) {
      tally[from] -= 1;
      tally[to] += 1;
    },
  };
}

/** Runs `use` with a worker of its own and closes the worker after. `signal` closes it early. */
export async function withPort<T>(
  spawn: Spawn,
  signal: AbortSignal | undefined,
  use: (port: Port) => Promise<T>,
): Promise<T> {
  if (signal?.aborted) throw stopped();
  let port: Port | null = null;
  let abort = () => {};
  const aborted = new Promise<never>((_, reject) => {
    abort = () => {
      port?.terminate();
      reject(stopped());
    };
  });
  // The race below reports this. Nothing listens once the race is over.
  aborted.catch(() => {});
  signal?.addEventListener('abort', abort);
  try {
    const started = spawn(signal).then((p) => {
      port = p;
      // Stop can arrive while the worker starts.
      if (signal?.aborted) p.terminate();
      return p;
    });
    return await Promise.race([started.then(use), aborted]);
  } finally {
    signal?.removeEventListener('abort', abort);
    (port as Port | null)?.terminate();
  }
}

export type PoolFit = { fit: SampleResult; draws: Float64Array<ArrayBuffer> };

/**
 * Samples every chain in a worker of its own. If one chain fails or `signal` aborts, all workers
 * stop and the promise rejects.
 */
export async function sampleChains(
  spawn: Spawn,
  { chains, ...request }: ChainRequest,
  options: {
    workers: number;
    signal: AbortSignal;
    /** Called for each change, with the same `tally` object every time. */
    onProgress?: (event: ChainEvent) => void;
  },
): Promise<PoolFit> {
  const { signal, onProgress } = options;
  const { tally, move } = chainTally(chains);
  const metas: ChainMeta[] = [];
  let all: Float64Array<ArrayBuffer> | null = null;
  let next = 0;

  // Stops every lane, for the reader or because one chain failed.
  const halt = new AbortController();
  const abort = () => halt.abort();
  if (signal.aborted) abort();
  signal.addEventListener('abort', abort);
  const mark = (index: number, from: ChainState, state: ChainState) => {
    move(from, state);
    onProgress?.({ index, state, tally });
  };
  /** Takes chains from the queue until it is empty. */
  const lane = async () => {
    while (next < chains) {
      const index = next;
      next += 1;
      mark(index, 'queued', 'running');
      const { meta, draws } = await withPort(spawn, halt.signal, (port) =>
        port.call('chain', { ...request, index }),
      ).catch((err) => {
        if (!isAbort(err)) mark(index, 'running', 'failed');
        throw err;
      });
      // Copy each chain into place as it arrives, so its own buffer can be freed.
      all ??= new Float64Array(draws.length * chains);
      if (draws.length * chains !== all.length) {
        throw new Error(`Chain ${index + 1} returned a different number of draws from the others.`);
      }
      all.set(draws, index * draws.length);
      metas[index] = meta;
      mark(index, 'running', 'done');
    }
  };
  const lanes = Array.from({ length: Math.max(1, Math.min(options.workers, chains)) }, lane);
  try {
    await Promise.all(lanes);
  } catch (err) {
    abort();
    await Promise.allSettled(lanes);
    throw err;
  } finally {
    signal.removeEventListener('abort', abort);
  }
  const flat = all!;
  const combined = await withPort(spawn, signal, (port) =>
    port.call('combine', { draws: flat, metas }, [flat.buffer]),
  );
  return { fit: JSON.parse(combined.fit), draws: combined.draws };
}

/**
 * The posterior predictive check and PSIS-LOO of the draws that `sampleChains` returned. Nothing
 * is sampled again. The page keeps its draws, and the worker gets a copy.
 */
export async function checkDraws(
  spawn: Spawn,
  { source, data, seed }: Pick<ChainRequest, 'source' | 'data' | 'seed'>,
  { fit, draws }: PoolFit,
  signal: AbortSignal,
): Promise<{ ppc: Ppc; loo: Loo }> {
  const text = await withPort(spawn, signal, (port) =>
    port.call('text', {
      name: 'compute_predictive_checks',
      args: [source, data, JSON.stringify(fit), draws, seed],
    }),
  );
  const { posterior_predictive: ppc, loo } = JSON.parse(text);
  return { ppc, loo };
}
