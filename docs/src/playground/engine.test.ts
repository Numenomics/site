import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { Engine } from './engine.ts';
import { fitReport } from './resources.ts';

const page = globalThis as unknown as Record<string, unknown>;
const real = { fetch: globalThis.fetch, Worker: globalThis.Worker };
const request = { source: 'm', data: '{}', sampler: 'nuts', chains: 2, warmup: 1, draws: 1, seed: 1n };
const signal = new AbortController().signal;

/** What every build returns for two chains. In old builds the zeros are not counts. */
const fit = JSON.stringify({
  sampler: 'nuts',
  chains: 2,
  max_treedepth_hits: 0,
  per_chain: [0, 1].map((chain_index) => ({ chain_index, divergences: 0, max_treedepth_hits: 0 })),
});

/** A worker that samples one draw for each chain. */
class FakeWorker {
  onmessage: ((event: unknown) => void) | null = null;
  postMessage({ id, call, args }: { id?: number; call?: string; args?: any }) {
    const value =
      call === 'chain'
        ? { meta: { chain_index: args.index }, draws: Float64Array.of(args.index) }
        : { fit, draws: args?.draws };
    queueMicrotask(() => this.onmessage?.({ data: id === undefined ? { ready: true } : { id, value } }));
  }
  terminate() {}
}

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'num-engine-'));
  page.location = { href: 'https://example.com/' };
  // The smallest module there is: the magic number and the version.
  globalThis.fetch = async () => new Response(Uint8Array.of(0, 0x61, 0x73, 0x6d, 1, 0, 0, 0));
});
afterEach(async () => {
  Object.assign(globalThis, real);
  delete page.location;
  await rm(dir, { recursive: true });
});

/** Loads a build with the given exports, in a browser with or without Web Workers. */
async function load(exports: string, workers: boolean): Promise<Engine> {
  page.Worker = workers ? FakeWorker : undefined;
  const entry = join(dir, 'numenomics_wasm.mjs');
  await writeFile(
    entry,
    `export default async () => {};\nexport const sample_num = () => ${JSON.stringify(fit)};\n${exports}`,
  );
  return Engine.load(pathToFileURL(entry).href);
}

const hits = (result: { max_treedepth_hits?: unknown; per_chain?: { max_treedepth_hits?: unknown }[] }) => [
  result.max_treedepth_hits,
  ...result.per_chain!.map((c) => c.max_treedepth_hits),
];

for (const workers of [true, false]) {
  const where = workers ? 'with workers' : 'without workers';

  test(`the tree depth zeros of an old build are unknown, ${where}`, async () => {
    const engine = await load('', workers);
    assert.equal(engine.checksDraws, false);
    assert.equal(engine.cores > 0, workers);
    const made = await engine.sample(request, { workers: 2, signal });
    assert.deepEqual(hits(made.fit), [null, null, null]);
    // In `diagnostics.json` too.
    assert.deepEqual(hits(JSON.parse(fitReport(made.fit, { seed: 1 }))), [null, null, null]);
  });

  test(`the tree depth zeros of a current build are counts, ${where}`, async () => {
    const engine = await load('export const compute_predictive_checks = () => "";', workers);
    assert.equal(engine.checksDraws, true);
    const made = await engine.sample(request, { workers: 2, signal });
    assert.deepEqual(hits(made.fit), [0, 0, 0]);
    assert.deepEqual(hits(JSON.parse(fitReport(made.fit, { seed: 1 }))), [0, 0, 0]);
  });
}
