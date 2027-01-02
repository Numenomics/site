/**
 * Ships STIX Two Math subsetted to the glyphs used in the site's MathML.
 *
 * After a build it reads every page's MathML, keeps only those characters (with the
 * OpenType MATH table, stylistic sets, and size variants they reference) and writes one
 * small WOFF2 to `<outDir>/fonts/math.woff2`, which `src/styles/custom.css` loads at
 * `<base>/fonts/math.woff2`. The dev server serves the full font at the same URL.
 */
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import subsetFont from 'subset-font';

const source = fileURLToPath(
  new URL('../src/assets/stix-two-math/STIXTwoMath-Regular.woff2', import.meta.url),
);
const licenseSource = fileURLToPath(
  new URL('../src/assets/stix-two-math/OFL.txt', import.meta.url),
);
const relativeOutput = join('fonts', 'math.woff2');
const relativeLicenseOutput = join('fonts', 'OFL.txt');

export function mathFont() {
  return {
    name: 'math-font',
    hooks: {
      'astro:config:setup': ({ config, updateConfig }) => {
        const base = (config.base ?? '').replace(/\/$/, '');
        const devAddress = `${base}/fonts/math.woff2`;
        const devLicenseAddress = `${base}/fonts/OFL.txt`;
        updateConfig({
          vite: {
            plugins: [
              {
                name: 'math-font-dev',
                configureServer(server) {
                  server.middlewares.use((request, response, next) => {
                    const pathname = request.url?.split('?')[0];
                    if (pathname === devAddress || pathname === '/fonts/math.woff2') {
                      response.setHeader('content-type', 'font/woff2');
                      void readFile(source).then((font) => response.end(font), next);
                      return;
                    }
                    if (pathname === devLicenseAddress || pathname === '/fonts/OFL.txt') {
                      response.setHeader('content-type', 'text/plain; charset=utf-8');
                      void readFile(licenseSource).then((text) => response.end(text), next);
                      return;
                    }
                    return next();
                  });
                },
              },
            ],
          },
        });
      },
      'astro:build:done': async ({ dir, logger }) => {
        const out = fileURLToPath(dir);
        const pages = (await readdir(out, { recursive: true })).filter((file) =>
          file.endsWith('.html'),
        );
        const characters = new Set();
        for (const page of pages) {
          for (const character of mathCharacters(await readFile(join(out, page), 'utf8'))) {
            characters.add(character);
          }
        }
        if (characters.size === 0) return;
        const font = await subsetMathFont(characters);
        await mkdir(join(out, 'fonts'), { recursive: true });
        await writeFile(join(out, relativeOutput), font);
        await copyFile(licenseSource, join(out, relativeLicenseOutput));
        logger.info(`${characters.size} characters, ${(font.length / 1024).toFixed(1)} KiB`);
      },
    },
  };
}

/** Subsets STIX Two Math to the given set or string of characters as WOFF2. */
export async function subsetMathFont(characters) {
  const text = [...new Set(characters)].sort().join('');
  return subsetFont(await readFile(source), text, { targetFormat: 'woff2' });
}

/** The characters a browser draws for the MathML in a page, LaTeX annotations left out. */
export function mathCharacters(html) {
  const characters = new Set();
  for (const [math] of html.matchAll(/<math[\s>][\s\S]*?<\/math>/g)) {
    const shown = math.replace(/<annotation[\s\S]*?<\/annotation>/g, '');
    // A single-letter <mi> without mathvariant is drawn from the italic block (MathML Core).
    for (const [, letter] of shown.matchAll(/<mi(?:\s(?![^>]*mathvariant)[^>]*)?>([^<]*)<\/mi>/g)) {
      const text = decode(letter ?? '');
      if (Array.from(text).length === 1) characters.add(italic(text));
    }
    for (const character of decode(shown.replace(/<[^>]*>/g, ''))) characters.add(character);
  }
  return characters;
}

function decode(text) {
  const named = new Map([
    ['lt', '<'],
    ['gt', '>'],
    ['amp', '&'],
    ['quot', '"'],
    ['apos', "'"],
    ['nbsp', '\u00a0'],
  ]);
  return text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (entity, body) => {
    if (body[0] !== '#') return named.get(body) ?? entity;
    return String.fromCodePoint(
      Number.parseInt(body.slice(body[1] === 'x' ? 2 : 1), body[1] === 'x' ? 16 : 10),
    );
  });
}

/** The math-auto italic of a Latin or Greek letter, after the table in MathML Core. */
function italic(letter) {
  const code = letter.codePointAt(0) ?? 0;
  const special = new Map([
    [0x68, 0x210e],
    [0x131, 0x1d6a4],
    [0x237, 0x1d6a5],
    [0x3f4, 0x1d6f3],
    [0x2207, 0x1d6fb],
    [0x2202, 0x1d715],
    [0x3f5, 0x1d716],
    [0x3d1, 0x1d717],
    [0x3f0, 0x1d718],
    [0x3d5, 0x1d719],
    [0x3f1, 0x1d71a],
    [0x3d6, 0x1d71b],
  ]);
  const ranges = [
    [0x41, 0x5a, 0x1d434],
    [0x61, 0x7a, 0x1d44e],
    [0x391, 0x3a9, 0x1d6e2],
    [0x3b1, 0x3c9, 0x1d6fc],
  ];
  const range = ranges.find(([first, last]) => code >= first && code <= last);
  const mapped = special.get(code) ?? (range ? code - range[0] + range[2] : code);
  return String.fromCodePoint(mapped);
}

export default mathFont;
