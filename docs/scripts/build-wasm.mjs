/**
 * Builds the playground's compiler from a `numenomics` checkout into `public/wasm/`.
 *
 *   npm run build:wasm -- <numenomics checkout>    (default: NUMENOMICS_DIR or ../../numenomics)
 *
 * `public/wasm/num-worker.js` is source and is in Git. The files written here are not.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const DOCS = join(import.meta.dirname, '..');
const OUT = join(DOCS, 'public/wasm');
const NUMENOMICS = resolve(
  process.argv[2] ?? process.env.NUMENOMICS_DIR ?? join(DOCS, '../../numenomics'),
);
const TARGET = 'wasm32-unknown-unknown';

/** Exports that the page and `num-worker.js` call. */
const EXPORTS = [
  'check_num',
  'combine_chain_fits',
  'compute_predictive_checks',
  'estimate_fit_resources',
  'explain_num',
  'export_fit_bundle_zip',
  'format_num',
  'import_stan_to_num',
  'list_samplers',
  'parse_tabular_for_model',
  'prior_predictive_num',
  'sample_num',
  'sample_num_chain',
];

const fail = (message) => {
  console.error(`build-wasm: ${message}`);
  process.exit(1);
};
const run = (command, args, cwd) => {
  const { status, error } = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (error) fail(`${command}: ${error.message}`);
  if (status !== 0) fail(`${command} failed`);
};

// The command must have the version of the library, or it refuses the module.
const lock = readFileSync(join(NUMENOMICS, 'Cargo.lock'), 'utf8');
const wanted = /name = "wasm-bindgen"\nversion = "(.*?)"/.exec(lock)?.[1];
const found = spawnSync('wasm-bindgen', ['--version'], { encoding: 'utf8' }).stdout?.trim().split(' ')[1];
if (found !== wanted) {
  fail(
    `needs wasm-bindgen ${wanted}, found ${found ?? 'none'}. Run: cargo install --locked wasm-bindgen-cli --version ${wanted}`,
  );
}

// Cargo reads `.cargo/config.toml`, which turns on `+simd128`, from the working directory. With
// `--manifest-path` from elsewhere it would build without SIMD and say nothing.
// The dist profile strips all custom sections, including target_features. Keep that
// section for the SIMD check, then remove the name section in wasm-bindgen.
run('cargo', [
  'rustc', '--locked', '--profile', 'dist', '-p', 'numenomics-wasm', '--target', TARGET,
  '--', '-C', 'strip=debuginfo',
], NUMENOMICS);
const target = process.env.CARGO_TARGET_DIR ?? 'target';
const built = resolve(NUMENOMICS, target, TARGET, 'dist/numenomics_wasm.wasm');

const features = WebAssembly.Module.customSections(
  new WebAssembly.Module(readFileSync(built)),
  'target_features',
);
if (!features.some((section) => Buffer.from(section).includes('simd128'))) {
  fail('the module was built without +simd128. Is RUSTFLAGS set? It overrides .cargo/config.toml.');
}
run('wasm-bindgen', ['--target', 'web', '--remove-name-section', '--out-dir', OUT, built], DOCS);

const wasm = join(OUT, 'numenomics_wasm_bg.wasm');
const { size } = statSync(wasm);
if (size >= 25 * 1024 * 1024) {
  fail(`${wasm} is ${size} bytes. Cloudflare Workers Static Assets requires a file smaller than 25 MiB.`);
}

const js = readFileSync(join(OUT, 'numenomics_wasm.js'), 'utf8');
const missing = EXPORTS.filter((name) => !js.includes(`export function ${name}(`));
if (missing.length) fail(`the module does not export ${missing.join(', ')}. Update the numenomics checkout.`);
console.log(`build-wasm: wrote ${OUT}`);
