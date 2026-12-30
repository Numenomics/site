import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isAbort, sampleChains, withPort, type ChainState, type Port, type Spawn } from './pool.ts';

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
  const { fit, draws } = await sampleChains(spawn, request, {
    workers: 2,
    signal: new AbortController().signal,
    onProgress: (states) => seen.push(states.map((s) => s[0]).join('')),
  });
  assert.equal(log.most, 2);
  assert.equal(log.live, 0);
  assert.deepEqual([...draws], [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5]);
  assert.deepEqual(log.combined, [...draws]);
  assert.deepEqual((fit as any).chains, [0, 1, 2, 3, 4]);
  assert.equal(seen[0], 'qqqqq');
  assert.equal(seen.at(-1), 'ddddd');
  assert.ok(seen.every((s) => s.split('r').length - 1 <= 2));
});

test('stop closes every worker at once and starts no more', async () => {
  const { spawn, log } = pool(() => new Promise(() => {}));
  const stop = new AbortController();
  let last: readonly ChainState[] = [];
  const run = sampleChains(spawn, request, {
    workers: 3,
    signal: stop.signal,
    onProgress: (states) => (last = [...states]),
  });
  await tick();
  assert.equal(log.live, 3);
  assert.deepEqual(last, ['running', 'running', 'running', 'queued', 'queued']);
  stop.abort();
  assert.equal(log.live, 0);
  await assert.rejects(run, isAbort);
  assert.equal(log.spawned, 3);
});

test('one failed chain stops the others and reports its own reason', async () => {
  const { spawn, log } = pool((index) =>
    index === 1 ? Promise.reject(new Error('bad data')) : new Promise(() => {}),
  );
  await assert.rejects(
    sampleChains(spawn, request, { workers: 5, signal: new AbortController().signal }),
    /bad data/,
  );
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
