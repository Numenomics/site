# Numenomics

[Numenomics](https://numenomics.com/) connects the apin arena, Inference Atlas, Cascade Benchmarks, research papers, and open-source repositories.

## Local preview

Serve `public/` with any static HTTP server. No build step or package installation is required.

```sh
python3 -m http.server 8000 --directory public
```

Open [the home page](http://localhost:8000/) or [the error page](http://localhost:8000/404.html). To test Cloudflare’s handling of missing URLs, run `npx wrangler dev` instead.

## Editing

- Keep the navigation in `public/index.html` and `public/404.html` in sync. Only the home page marks Numenomics as the current page.
- The example densities in `public/assets/density.js` illustrate geometry. Their vertical scales are independent. The directory works without JavaScript.
- The site follows system color and motion preferences. The self-hosted Alegreya and Alegreya Sans fonts come from apin. Their SIL Open Font License is in [OFL.txt](public/assets/fonts/OFL.txt).
- Check `node --check public/assets/density.js` and preview both color schemes at narrow and wide widths before publishing.

## Deployment

Cloudflare Workers serves `public/` directly on the custom domain `numenomics.com`. [The workflow](.github/workflows/deploy.yml) runs on pushes to `main` and manual dispatch. The deploy step runs only on `main` when both `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are configured as GitHub Actions secrets. [Wrangler](wrangler.toml) maps missing URLs to `public/404.html` with a 404 status.

## License

Licensed under the [Apache License, Version 2.0](LICENSE).
