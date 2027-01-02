import { readFileSync } from 'node:fs';
import { satteri } from '@astrojs/markdown-satteri';
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import codeThemes from './code-themes.mjs';
import { mathFont } from './plugins/math-font.mjs';
import { temmlMath } from './plugins/temml-math.mjs';
import { wideCode, wideContent } from './plugins/wide-content.mjs';
import { sidebar } from './sidebar.mjs';

const numGrammar = JSON.parse(
  readFileSync(new URL('./grammars/num.tmLanguage.json', import.meta.url), 'utf8'),
);
const stanGrammar = JSON.parse(
  readFileSync(new URL('./grammars/stan.tmLanguage.json', import.meta.url), 'utf8'),
);

export default defineConfig({
  site: 'https://numenomics.com',
  base: '/docs',
  outDir: '../public/docs',
  trailingSlash: 'always',
  // Fetch a page when a link is hovered or focused, and in browsers with speculation rules,
  // render it too. The playground waits until it is shown before it loads WebAssembly.
  prefetch: { prefetchAll: true, defaultStrategy: 'hover' },
  experimental: { clientPrerender: true },
  markdown: {
    processor: satteri({
      features: { math: true },
      mdastPlugins: [temmlMath()],
      hastPlugins: [wideContent()],
    }),
    shikiConfig: {
      langs: [numGrammar, stanGrammar],
    },
  },
  integrations: [
    starlight({
      title: 'Numenomics PPL',
      description:
        'Probabilistic programming language (.num) with static dimension checking, exact elimination passes, and proof certificates.',
      // Starlight prefixes the base path, so this resolves to /docs/favicon.png.
      favicon: '/favicon.png',
      customCss: [
        '../public/assets/tokens.css',
        '../public/assets/chrome.css',
        './src/styles/custom.css',
        './src/styles/tables.css',
      ],
      components: {
        Header: './src/components/Header.astro',
        Footer: './src/components/Footer.astro',
        MarkdownContent: './src/components/MarkdownContent.astro',
        MobileMenuFooter: './src/components/MobileMenuFooter.astro',
      },
      // Missing docs pages fall through to the shared /404.html, which has full navigation.
      disable404Route: true,
      expressiveCode: {
        themes: codeThemes,
        plugins: [wideCode()],
        // Commands wrap, so every flag is visible. Programs and output keep their lines.
        defaultProps: {
          overridesByLang: { 'sh,bash': { wrap: true, hangingIndent: 2 } },
        },
        styleOverrides: {
          borderColor: 'var(--num-line)',
          borderRadius: '4px',
          codeLineHeight: '1.6',
          frames: { frameBoxShadowCssValue: 'none' },
        },
        shiki: {
          langs: [numGrammar, stanGrammar],
        },
      },
      head: [
        // The two fonts every page needs. Without this they wait for the stylesheet.
        ...['alegreya-sans-400', 'alegreya-roman'].map((font) => ({
          tag: 'link',
          attrs: {
            rel: 'preload',
            href: `/assets/fonts/${font}.woff2`,
            as: 'font',
            type: 'font/woff2',
            crossorigin: true,
          },
        })),
        {
          tag: 'link',
          attrs: { rel: 'apple-touch-icon', href: '/assets/brand/apple-touch-icon.png' },
        },
        {
          tag: 'meta',
          attrs: { property: 'og:image', content: 'https://numenomics.com/assets/brand/og.png' },
        },
        {
          tag: 'link',
          attrs: {
            rel: 'alternate',
            type: 'text/plain',
            href: 'https://numenomics.com/llms.txt',
            title: 'LLM Documentation',
          },
        },
      ],
      sidebar,
    }),
    mathFont(),
  ],
});
