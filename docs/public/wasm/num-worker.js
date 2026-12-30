/**
 * Runs `numenomics-wasm` off the page. The page starts one of these for each chain, so a chain
 * never blocks the page or another chain, and `terminate()` stops it at once.
 *
 * The first message is `{ module }`, a compiled `WebAssembly.Module` that all workers share, and
 * the answer is `{ ready }` or `{ error }`. Every later message is `{ id, call, args }`, and the
 * answer is `{ id, value }` or `{ id, error, trapped }`. Draws move back without a copy.
 */
import init, * as wasm from './numenomics_wasm.js';

const calls = {
  /** Any export that takes plain values and returns a string. */
  text: ({ name, args }) => [wasm[name](...args)],

  chain({ source, data, sampler, index, warmup, draws, seed }) {
    const began = performance.now();
    const fit = wasm.sample_num_chain(source, data, undefined, index, warmup, draws, seed, sampler);
    try {
      const meta = JSON.parse(fit.metadata_json);
      // Wasm has no clock, so the time is measured here.
      meta.diagnostics.wall_ms = performance.now() - began;
      const values = fit.take_draws();
      return [{ meta, draws: values }, [values.buffer]];
    } finally {
      fit.free();
    }
  },

  /** Takes the draws of all chains and hands them back, so there is only one copy on the page. */
  combine({ draws, metas }) {
    const fit = wasm.combine_chain_fits(draws, JSON.stringify(metas));
    return [{ fit, draws }, [draws.buffer]];
  },

  bundle({ source, data, diagnostics, names, draws, nChains, nDraws, csv }) {
    const zip = wasm.export_fit_bundle_zip(
      source,
      data,
      diagnostics,
      JSON.stringify(names),
      draws,
      nChains,
      nDraws,
      csv,
    );
    return [zip, [zip.buffer]];
  },
};

self.onmessage = async ({ data: message }) => {
  if (message.module) {
    try {
      await init({ module_or_path: message.module });
      self.postMessage({ ready: true });
    } catch (err) {
      self.postMessage({ error: String(err?.message ?? err) });
    }
    return;
  }
  const { id, call, args } = message;
  try {
    const [value, transfer = []] = calls[call](args);
    self.postMessage({ id, value }, transfer);
  } catch (err) {
    const trapped = err instanceof WebAssembly.RuntimeError;
    self.postMessage({ id, error: String(err?.message ?? err), trapped });
  }
};
