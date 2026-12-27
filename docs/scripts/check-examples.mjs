/**
 * Checks the models in the docs.
 *
 * Always: each gallery file appears unchanged on a gallery page, and the playground examples
 * match the copy that numenomics-wasm tests. With the `numenomics` CLI (on PATH, or at
 * NUMENOMICS_BIN): every complete model in the docs passes `check`, and every gallery model
 * passes `explain` and `audit` on its data.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DOCS = join(import.meta.dirname, '..');
const PAGES = join(DOCS, 'src/content/docs');
const GALLERY = join(DOCS, 'public/gallery');
const NUMENOMICS = process.env.NUMENOMICS_DIR ?? join(DOCS, '../../numenomics');
const CLI = process.env.NUMENOMICS_BIN ?? 'numenomics';

const read = (path) => readFileSync(path, 'utf8');
const problems = [];

const dedent = (text) => {
  const lines = text.split('\n');
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.search(/\S/)));
  return lines.map((l) => l.slice(indent)).join('\n').trim() + '\n';
};

const blocks = readdirSync(PAGES, { recursive: true })
  .filter((name) => /\.mdx?$/.test(name))
  .flatMap((page) =>
    [...read(join(PAGES, page)).matchAll(/^[ \t]*```num\n([\s\S]*?)^[ \t]*```/gm)].map((m) => ({
      page,
      source: dedent(m[1]),
    })),
  );

const galleryModels = readdirSync(GALLERY).filter((f) => f.endsWith('.num'));
for (const file of galleryModels) {
  const source = read(join(GALLERY, file));
  const linked = blocks.some((b) => b.page.startsWith('gallery') && b.source === source);
  const variant = !existsSync(dataFor(file, true));
  if (!linked && !variant) problems.push(`gallery/${file}: no gallery page shows this exact model`);
}

const presetCopy = join(NUMENOMICS, 'bindings/numenomics-wasm/playground/presets.json');
if (existsSync(presetCopy) && read(presetCopy) !== read(join(DOCS, 'src/data/playground-presets.json'))) {
  problems.push(`src/data/playground-presets.json differs from ${presetCopy}`);
}

/** `radon.num` uses `radon.json`; a variant such as `crops_pooled.num` may share `crops.json`. */
function dataFor(file, exact = false) {
  const own = join(GALLERY, file.replace(/\.num$/, '.json'));
  return exact || existsSync(own) ? own : join(GALLERY, `${file.split('_')[0]}.json`);
}

const run = (label, ...args) => {
  const result = spawnSync(CLI, args, { encoding: 'utf8' });
  if (result.status !== 0) problems.push(`${label}: ${(result.stderr || result.stdout).trim()}`);
};

if (spawnSync(CLI, ['--version']).status === 0) {
  const dir = mkdtempSync(join(tmpdir(), 'num-docs-'));
  // Models that import a module only make sense inside a project that has it.
  const complete = blocks.filter((b) => /^model \w+/m.test(b.source) && !/^import /m.test(b.source));
  complete.forEach(({ page, source }, i) => {
    const file = join(dir, `block_${i}.num`);
    writeFileSync(file, source);
    run(`${page}: ${/^model \w+/m.exec(source)[0]}`, 'check', file);
  });
  rmSync(dir, { recursive: true });
  for (const file of galleryModels) {
    const args = [join(GALLERY, file), '--data', dataFor(file)];
    run(`gallery/${file} explain`, 'explain', ...args);
    run(`gallery/${file} audit`, 'audit', ...args);
  }
  console.log(`check-examples: ran ${complete.length} page models and ${galleryModels.length} gallery models`);
} else {
  console.log(`check-examples: no \`${CLI}\` command, so models were not compiled`);
}

for (const problem of problems) console.error(`\n${problem}`);
process.exitCode = problems.length > 0 ? 1 : 0;
