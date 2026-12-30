# Numenomics

[Numenomics](https://numenomics.com/) hosts the landing page and Numenomics PPL docs, and links to apin, Inference Atlas, Evaluation, and research papers.

## Local preview

Serve `public/` with any static HTTP server. The home page and the error page need no build step. The docs under `/docs/` are built into `public/docs/` first:

```sh
npm --prefix docs ci
npm --prefix docs run build
```

The playground needs the compiler as WebAssembly. Build it from a [numenomics](https://github.com/Numenomics/numenomics) checkout before the docs. The files are not in Git, apart from the worker script `docs/public/wasm/num-worker.js`:

```sh
npm --prefix docs run build:wasm -- /path/to/numenomics
```

```sh
python3 -m http.server 8000 --directory public
```

Open [the home page](http://localhost:8000/) or [the error page](http://localhost:8000/404.html). To test Cloudflare’s handling of missing URLs, run `npx wrangler dev` instead.

## Editing

- Colors and fonts live in [tokens.css](public/assets/tokens.css), which the landing page, docs, and syntax themes share. Do not write hex values anywhere else.
- [chrome.css](public/assets/chrome.css) styles the header and footer on every page. Keep the links in `public/index.html`, `public/404.html`, and `docs/src/components/SiteLinks.astro` in sync, and the footer links in those two pages and `docs/src/components/Footer.astro`.
- The images in `public/assets/brand/` come from the painted logo in the [.github repository](https://github.com/Numenomics/.github/tree/main/assets/branding). The favicon is a crop of the shell. `docs/public/favicon.png` is a copy of `favicon-32.png`.
- `public/assets/mark.svg` is the previous logo. It stays for sibling sites that may still link to it.
- [gallery.js](public/assets/gallery.js) switches between the example models on the landing page. Without JavaScript, every model and the directory stay visible.
- Docs pages have two widths: the page column, and one wider width for tables and code that need it. [wide-content.mjs](docs/plugins/wide-content.mjs) picks the width of each block during the build and sets how table columns wrap. [tables.css](docs/src/styles/tables.css) styles the tables. Write plain Markdown tables. After you change the plugin, build with `npx astro build --force`, because Astro caches rendered pages.
- [generate-llms.mjs](docs/scripts/generate-llms.mjs) writes `llms.txt`, `llms-full.txt`, and a `.md` copy of each page after the docs build. The quickstart at the top of `llms.txt` is the text of [agents.mdx](docs/src/content/docs/agents.mdx), so edit it there.
- The site follows system motion preferences. Color follows the system until a reader picks a theme, which the landing page and the docs share through `localStorage`. The self-hosted Alegreya and Alegreya Sans fonts come from apin. Their SIL Open Font License is in [OFL.txt](public/assets/fonts/OFL.txt).
- Run `node --check public/assets/gallery.js && node --check public/assets/theme.js` and preview both color schemes at narrow and wide widths before publishing.

## Deployment

Cloudflare Workers serves `public/` directly on the custom domain `numenomics.com`. [The workflow](.github/workflows/deploy.yml) runs on pushes to `main` and manual dispatch. The deploy step runs only on `main` when both `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are configured as GitHub Actions secrets. [Wrangler](wrangler.toml) maps missing URLs to `public/404.html` with a 404 status.

## License

Licensed under the [Apache License, Version 2.0](LICENSE).
