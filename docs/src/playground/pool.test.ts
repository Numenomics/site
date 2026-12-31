import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  chainTally,
  checkDraws,
  connect,
  isAbort,
  sampleChains,
  withPort,
  type Port,
  type Spawn,
  type Tally,
} from './pool.ts';

const request = { source: 'm', data: '{}', sampler: 'nuts', chains: 5, warmup: 1, draws: 2, seed: 1n };
const tick = () => new Promise((resolve) => setTimeout(resolve, 1));

/** Workers that answer when `release` lets them, and record what happened to them. */
function pool(chain?: (index: number) => Promise<Float64Array<ArrayBuffer>>) {
  const log = { live: 0, most: 0, spawned: 0, combined: [] as number[] };
  const spawn: Spawn = async () => {
    log.live += 1;
    log.spawned += 1;
    log.most = Math.max(log.most, log.live);
    let open = true;
    let kill = (_: Error) => {};
    const killed = new Promise<never>((_, reject) => (kill = reject));
    killed.catch(() => {});
    const answer = async (name: string, args: any): Promise<any> => {
      if (name === 'combine') {
        log.combined = [...args.draws];
        return { fit: JSON.stringify({ chains: args.metas.map((m: any) => m.chain_index) }), draws: args.draws };
      }
      const draws = chain ? await chain(args.index) : Float64Array.of(args.index, args.index + 0.5);
      return { meta: { chain_index: args.index }, draws };
    };
    return {
      call: (name, args) => Promise.race([answer(name, args), killed]),
      terminate() {
        if (open) log.live -= 1;
        open = false;
        kill(new DOMException('Stopped.', 'AbortError'));
      },
    } as Port;
  };
  return { spawn, log };
}

test('queues chains above the limit and keeps the draws in chain order', async () => {
  // Later chains finish first.
  const { spawn, log } = pool(async (index) => {
    await new Promise((resolve) => setTimeout(resolve, 12 - 2 * index));
    return Float64Array.of(index, index + 0.5);
  });
  const seen: string[] = [];
  const states = Array(5).fill('q');
  const { fit, draws } = await sampleChains(spawn, request, {
    workers: 2,
    signal: new AbortController().signal,
    onProgress({ index, state, tally }) {
      states[index] = state[0];
      seen.push(states.join(''));
      // The counts agree with the states after every change.
      for (const name of ['queued', 'running', 'done', 'failed'] as const) {
        assert.equal(tally[name], states.filter((s) => s === name[0]).length);
      }
    },
  });
  assert.equal(log.most, 2);
  assert.equal(log.live, 0);
  assert.deepEqual([...draws], [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5]);
  assert.deepEqual(log.combined, [...draws]);
  assert.deepEqual((fit as any).chains, [0, 1, 2, 3, 4]);
  assert.equal(seen[0], 'rqqqq');
  assert.equal(seen.length, 10);
  assert.equal(seen.at(-1), 'ddddd');
  assert.ok(seen.every((s) => s.split('r').length - 1 <= 2));
});

test('stop closes every worker at once and starts no more', async () => {
  const { spawn, log } = pool(() => new Promise(() => {}));
  const stop = new AbortController();
  let last: Tally | null = null;
  const run = sampleChains(spawn, request, {
    workers: 3,
    signal: stop.signal,
    onProgress: ({ tally }) => (last = { ...tally }),
  });
  await tick();
  assert.equal(log.live, 3);
  assert.deepEqual(last, { queued: 2, running: 3, done: 0, failed: 0, total: 5 });
  stop.abort();
  assert.equal(log.live, 0);
  await assert.rejects(run, isAbort);
  assert.equal(log.spawned, 3);
});

test('one failed chain stops the others and reports its own reason', async () => {
  const { spawn, log } = pool((index) =>
    index === 1 ? Promise.reject(new Error('bad data')) : new Promise(() => {}),
  );
  let last: Tally | null = null;
  await assert.rejects(
    sampleChains(spawn, request, {
      workers: 5,
      signal: new AbortController().signal,
      onProgress: ({ tally }) => (last = { ...tally }),
    }),
    /bad data/,
  );
  assert.deepEqual(last, { queued: 0, running: 4, done: 0, failed: 1, total: 5 });
  assert.equal(log.live, 0);
});

test('stop while a worker starts still closes it', async () => {
  const { spawn, log } = pool();
  const stop = new AbortController();
  const slow: Spawn = async () => {
    await tick();
    return spawn();
  };
  const run = withPort(slow, stop.signal, async () => 1);
  stop.abort();
  await assert.rejects(run, isAbort);
  await tick();
  await tick();
  assert.equal(log.spawned, 1);
  assert.equal(log.live, 0);
});

test('chains of different lengths are refused', async () => {
  const { spawn } = pool(async (index) => new Float64Array(index === 3 ? 1 : 2));
  await assert.rejects(
    sampleChains(spawn, request, { workers: 1, signal: new AbortController().signal }),
    /Chain 4 returned a different number/,
  );
});

test('predictive checks read the combined draws and sample nothing', async () => {
  const { spawn: sampling } = pool();
  const signal = new AbortController().signal;
  const run = await sampleChains(sampling, request, { workers: 2, signal });
  const calls: unknown[][] = [];
  let closed = 0;
  const spawn: Spawn = async () =>
    ({
      async call(name: string, args: { name: string; args: unknown[] }) {
        calls.push([name, args.name, ...args.args]);
        return JSON.stringify({ posterior_predictive: { n_draws_used: 10 }, loo: { n_obs: 8 } });
      },
      terminate: () => (closed += 1),
    }) as unknown as Port;
  assert.deepEqual(await checkDraws(spawn, request, run, signal), {
    ppc: { n_draws_used: 10 },
    loo: { n_obs: 8 },
  });
  assert.equal(calls.length, 1);
  const [call, name, source, data, fit, draws, seed] = calls[0];
  assert.deepEqual([call, name, source, data, seed], ['text', 'compute_predictive_checks', 'm', '{}', 1n]);
  assert.deepEqual(JSON.parse(fit as string), run.fit);
  // The very array that the fit bundle exports, which is still on the page.
  assert.equal(draws, run.draws);
  assert.equal(run.draws.length, 10);
  assert.equal(closed, 1);
});

test('counts of many chains never look at the other chains', async () => {
  const chains = 20_000;
  const { tally, move } = chainTally(chains);
  for (let i = 0; i < chains; i += 1) move('queued', 'running');
  for (let i = 0; i < chains; i += 1) move('running', 'done');
  assert.deepEqual(tally, { queued: 0, running: 0, done: chains, failed: 0, total: chains });

  const { spawn } = pool();
  let events = 0;
  const seen = new Set<object>();
  await sampleChains(spawn, { ...request, chains }, {
    workers: 8,
    signal: new AbortController().signal,
    onProgress(event) {
      events += 1;
      // One object with five counts, and nothing that grows with the number of chains.
      seen.add(event.tally);
      if (events === 1) assert.deepEqual(Object.keys(event), ['index', 'state', 'tally']);
    },
  });
  assert.equal(events, 2 * chains);
  assert.equal(seen.size, 1);
  assert.deepEqual([...seen], [tally]);
});

/** Stands in for the browser's `Worker` while `use` runs. */
async function withWorker(
  options: { refuse?: boolean; ready?: boolean },
  use: (log: { made: number; terminated: number }) => Promise<void>,
) {
  const log = { made: 0, terminated: 0 };
  class FakeWorker {
    onmessage: ((event: unknown) => void) | null = null;
    onerror = null;
    constructor() {
      log.made += 1;
    }
    postMessage() {
      if (options.refuse) throw new DOMException('cannot be cloned', 'DataCloneError');
      if (options.ready) queueMicrotask(() => this.onmessage?.({ data: { ready: true } }));
    }
    terminate() {
      log.terminated += 1;
    }
  }
  const before = globalThis.Worker;
  globalThis.Worker = FakeWorker as unknown as typeof Worker;
  try {
    await use(log);
  } finally {
    globalThis.Worker = before;
  }
}

const module = {} as WebAssembly.Module;

test('a worker that cannot be sent the module is closed', () =>
  withWorker({ refuse: true }, async (log) => {
    await assert.rejects(connect('w.js', module), /cannot be cloned/);
    assert.deepEqual(log, { made: 1, terminated: 1 });
  }));

test('stop closes a worker that never becomes ready', () =>
  withWorker({}, async (log) => {
    const stop = new AbortController();
    const run = withPort((signal) => connect('w.js', module, signal), stop.signal, async () => 1);
    assert.deepEqual(log, { made: 1, terminated: 0 });
    stop.abort();
    // At once, before any promise settles.
    assert.equal(log.terminated, 1);
    await assert.rejects(run, isAbort);
    await assert.rejects(connect('w.js', module, stop.signal), isAbort);
    assert.equal(log.made, 1);
  }));

test('after the start, only the owner of a worker closes it', () =>
  withWorker({ ready: true }, async (log) => {
    const stop = new AbortController();
    const port = await connect('w.js', module, stop.signal);
    stop.abort();
    assert.equal(log.terminated, 0);
    port.terminate();
    assert.equal(log.terminated, 1);
  }));
