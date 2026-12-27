# Numenomics

[Numenomics](https://numenomics.com/) connects the apin arena, Inference Atlas, Cascade Benchmarks, research papers, and open-source repositories.

## Local preview

Serve `public/` with any static HTTP server. The home page and the error page need no build step. The docs under `/docs/` are built into `public/docs/` first:

```sh
npm --prefix docs ci
npm --prefix docs run build
```

```sh
python3 -m http.server 8000 --directory public
```

Open [the home page](http://localhost:8000/) or [the error page](http://localhost:8000/404.html). To test Cloudflare’s handling of missing URLs, run `npx wrangler dev` instead.

## Editing

- Colours and fonts live in [tokens.css](public/assets/tokens.css), which the landing page, the docs, the canvas, and the syntax themes all read. Do not write hex values anywhere else.
- [chrome.css](public/assets/chrome.css) styles the header and footer on every page. Keep the links in `public/index.html`, `public/404.html`, and `docs/src/components/SiteLinks.astro` in sync.
- The images in `public/assets/brand/` come from the painted logo in the [.github repository](https://github.com/Numenomics/.github/tree/main/assets/branding). The favicon is a crop of the shell. `docs/public/favicon.png` is a copy of `favicon-32.png`.
- `public/assets/mark.svg` is the previous logo. It stays for sibling sites that may still link to it.
- The example densities in `public/assets/density.js` illustrate geometry. Their vertical scales are independent. The directory works without JavaScript.
- The site follows system motion preferences. Color follows the system until a reader picks a theme, which the landing page and the docs share through `localStorage`. The self-hosted Alegreya and Alegreya Sans fonts come from apin. Their SIL Open Font License is in [OFL.txt](public/assets/fonts/OFL.txt).
- Check `node --check public/assets/density.js` and preview both color schemes at narrow and wide widths before publishing.

## Deployment

Cloudflare Workers serves `public/` directly on the custom domain `numenomics.com`. [The workflow](.github/workflows/deploy.yml) runs on pushes to `main` and manual dispatch. The deploy step runs only on `main` when both `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are configured as GitHub Actions secrets. [Wrangler](wrangler.toml) maps missing URLs to `public/404.html` with a 404 status.

## License

Licensed under the [Apache License, Version 2.0](LICENSE).
