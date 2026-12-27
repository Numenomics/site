import { readFileSync } from 'node:fs';
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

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
  markdown: {
    shikiConfig: {
      langs: [numGrammar, stanGrammar],
    },
  },
  integrations: [
    starlight({
      title: 'Numenomics PPL',
      description:
        'Structure-preserving, formally verified probabilistic programming language (.num) with certified Pass 4 LogQuad/BlockDiag elimination.',
      logo: {
        src: './src/assets/mark.svg',
        alt: 'Numenomics',
      },
      favicon: '/assets/mark.svg',
      customCss: ['./src/styles/custom.css'],
      expressiveCode: {
        themes: ['github-dark-default', 'github-light-default'],
        shiki: {
          langs: [numGrammar, stanGrammar],
        },
      },
      social: [
        {
          icon: 'github',
          label: 'GitHub',
          href: 'https://github.com/Numenomics',
        },
      ],
      head: [
        {
          tag: 'link',
          attrs: {
            rel: 'alternate',
            type: 'text/plain',
            href: 'https://numenomics.com/llms.txt',
            title: 'LLM Index',
          },
        },
      ],
      sidebar: [
        {
          label: 'Start Here',
          items: [
            { label: 'Overview', slug: 'index' },
            { label: 'Quickstart', slug: 'quickstart' },
            { label: 'Rosetta Stone', slug: 'rosetta-stone' },
            { label: 'Playground', slug: 'playground' },
          ],
        },
        {
          label: 'Language (.num)',
          items: [
            { label: 'Syntax & Modules', slug: 'language/syntax' },
            { label: 'Dims, Plates & Scan', slug: 'language/dims-and-plates' },
            { label: 'Supports & Stages', slug: 'language/supports-and-stages' },
            { label: 'Custom Extensions', slug: 'language/custom-extensions' },
          ],
        },
        {
          label: 'Compiler & Verification',
          items: [
            { label: 'Pass 0–6 Stack', slug: 'compiler/passes' },
            { label: 'Certificates & Lean 4', slug: 'compiler/certificates' },
            { label: 'Diagnostics (N00–N30)', slug: 'compiler/diagnostics' },
          ],
        },
        {
          label: 'Tooling & Agents',
          items: [
            { label: 'CLI Reference', slug: 'tooling/cli' },
            { label: 'LSP Server', slug: 'tooling/lsp' },
            { label: 'MCP Agent Server', slug: 'tooling/mcp' },
          ],
        },
        {
          label: 'Agent Feeds',
          items: [
            { label: 'llms.txt', link: 'https://numenomics.com/llms.txt' },
            { label: 'llms-full.txt', link: 'https://numenomics.com/llms-full.txt' },
          ],
        },
      ],
    }),
  ],
});
