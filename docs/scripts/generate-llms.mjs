import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DOCS_SRC = join(__dirname, '..', 'src', 'content', 'docs');
const PUBLIC_ROOT = join(__dirname, '..', '..', 'public');
const OUT_DOCS = join(PUBLIC_ROOT, 'docs');
const SITE_ORIGIN = 'https://numenomics.com';

const ROUTE_ORDER = [
  'index',
  'quickstart',
  'rosetta-stone',
  'playground',
  'language/syntax',
  'language/dims-and-plates',
  'language/supports-and-stages',
  'language/custom-extensions',
  'compiler/passes',
  'compiler/certificates',
  'compiler/diagnostics',
  'tooling/cli',
  'tooling/lsp',
  'tooling/mcp',
];

function walkDocs(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...walkDocs(full));
    } else if (entry.endsWith('.md') || entry.endsWith('.mdx')) {
      results.push(full);
    }
  }
  return results;
}

function parseFrontmatter(raw) {
  if (!raw.startsWith('---')) {
    return { meta: {}, body: raw };
  }
  const end = raw.indexOf('\n---', 3);
  if (end === -1) {
    return { meta: {}, body: raw };
  }
  const header = raw.slice(3, end).trim();
  const body = raw.slice(end + 4).replace(/^\r?\n/, '');
  const meta = {};
  for (const line of header.split(/\r?\n/)) {
    const match = /^([a-zA-Z_][a-zA-Z0-9_]*):\s*(.+)$/.exec(line);
    if (match) {
      meta[match[1]] = match[2].trim().replace(/^['"]|['"]$/g, '');
    }
  }
  return { meta, body };
}

function dedent(text) {
  const lines = text.replace(/^\r?\n/, '').replace(/\s+$/, '').split(/\r?\n/);
  const indents = lines
    .filter((l) => l.trim().length > 0)
    .map((l) => (/^\s*/.exec(l)?.[0].length ?? 0));
  const minIndent = indents.length > 0 ? Math.min(...indents) : 0;
  return lines.map((l) => l.slice(minIndent)).join('\n');
}

function convertMdxToMarkdown(body, meta) {
  let out = body;

  // Strip ESM imports / exports at top-level.
  out = out.replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '');
  out = out.replace(/^export\s+[\s\S]*?;?\s*$/gm, '');

  // Convert <TabItem label="...">...</TabItem> to clean Markdown subheadings.
  out = out.replace(
    /<TabItem\s+[^>]*label="([^"]+)"[^>]*>([\s\S]*?)<\/TabItem>/g,
    (_, label, inner) => `\n#### ${label}\n\n${dedent(inner)}\n`,
  );

  // Unwrap <Tabs ...>...</Tabs>.
  out = out.replace(/<Tabs[^>]*>/g, '');
  out = out.replace(/<\/Tabs>/g, '');

  // Convert Starlight <Aside type="..." title="...">...</Aside> to blockquotes.
  out = out.replace(
    /<Aside\s+([^>]*)>([\s\S]*?)<\/Aside>/g,
    (_, attrs, inner) => {
      const titleMatch = /title="([^"]+)"/.exec(attrs);
      const typeMatch = /type="([^"]+)"/.exec(attrs);
      const heading = titleMatch?.[1] ?? (typeMatch?.[1] ? typeMatch[1].toUpperCase() : 'NOTE');
      const cleaned = dedent(inner)
        .split(/\r?\n/)
        .map((line) => (line.trim() ? `> ${line}` : '>'))
        .join('\n');
      return `\n> **${heading}**\n${cleaned}\n`;
    },
  );

  // Convert <Card title="...">...</Card> and <LinkCard ... />.
  out = out.replace(
    /<Card\s+[^>]*title="([^"]+)"[^>]*>([\s\S]*?)<\/Card>/g,
    (_, title, inner) => `\n- **${title}**: ${dedent(inner).replace(/\s+/g, ' ').trim()}\n`,
  );
  out = out.replace(/<CardGrid[^>]*>|<\/CardGrid>/g, '');
  out = out.replace(
    /<LinkCard\s+([^>]*)\/>/g,
    (_, attrs) => {
      const title = /title="([^"]+)"/.exec(attrs)?.[1] ?? 'Link';
      const href = /href="([^"]+)"/.exec(attrs)?.[1] ?? '';
      const desc = /description="([^"]+)"/.exec(attrs)?.[1] ?? '';
      const fullHref = href.startsWith('/') ? `${SITE_ORIGIN}${href}` : href;
      return `- [${title}](${fullHref})${desc ? `: ${desc}` : ''}`;
    },
  );

  // Replace self-closing interactive playground component with a concise Markdown note.
  out = out.replace(
    /<NumPlayground\s*\/>/g,
    `> Interactive browser playground: [${SITE_ORIGIN}/docs/playground/](${SITE_ORIGIN}/docs/playground/). Includes 7 presets: \`schools.num\`, \`schools_logit.num\`, \`hmm.num\`, \`hmm_n30.num\`, \`custom_dist.num\`, \`schools.stan\`, and \`radon.num\`.`,
  );

  // Strip remaining JSX/HTML wrapper tags while preserving inner text.
  out = out.replace(/<\/?(?:div|span|section|article)[^>]*>/g, '');

  // Collapse excessive blank lines.
  out = out.replace(/\n{3,}/g, '\n\n').trim();

  const title = meta.title ? `# ${meta.title}\n\n` : '';
  const desc = meta.description ? `> ${meta.description}\n\n` : '';
  return `${title}${desc}${out}\n`;
}

function routeFromFile(filePath) {
  const rel = relative(DOCS_SRC, filePath).split(sep).join('/');
  return rel.replace(/\.(md|mdx)$/, '');
}

function sortPages(a, b) {
  const ai = ROUTE_ORDER.indexOf(a.route);
  const bi = ROUTE_ORDER.indexOf(b.route);
  if (ai !== -1 && bi !== -1) return ai - bi;
  if (ai !== -1) return -1;
  if (bi !== -1) return 1;
  return a.route.localeCompare(b.route);
}

const files = walkDocs(DOCS_SRC);
const pages = files
  .map((filePath) => {
    const raw = readFileSync(filePath, 'utf8');
    const { meta, body } = parseFrontmatter(raw);
    const route = routeFromFile(filePath);
    const htmlUrl =
      route === 'index'
        ? `${SITE_ORIGIN}/docs/`
        : `${SITE_ORIGIN}/docs/${route}/`;
    const mdUrl = `${SITE_ORIGIN}/docs/${route}.md`;
    const markdown = convertMdxToMarkdown(body, meta);
    return {
      route,
      title: meta.title ?? route,
      description: meta.description ?? '',
      htmlUrl,
      mdUrl,
      markdown,
    };
  })
  .sort(sortPages);

// 1. Emit raw .md mirrors under site/public/docs/<route>.md
for (const page of pages) {
  const outPath = join(OUT_DOCS, `${page.route}.md`);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, page.markdown, 'utf8');
}

// 2. Emit site/public/llms.txt
const llmsIndexLines = [
  '# Numenomics PPL (`.num`)',
  '',
  '> Probabilistic programming language backed by Rust (`ModelGraph` v2), certified Pass 4 `LogQuad`/`BlockDiag` elimination, and an independent reference interpreter.',
  '',
  'Full corpus: ' + `${SITE_ORIGIN}/llms-full.txt`,
  '',
  '## Docs',
  '',
  ...pages.map(
    (p) =>
      `- [${p.title}](${p.mdUrl})${p.description ? `: ${p.description}` : ''} ([HTML](${p.htmlUrl}))`,
  ),
  '',
  '## Quick Grammar Reference (`.num`)',
  '',
  '```text',
  'File     := (module Path)? (import Path (as Ident)?)* ModelDef*',
  'ModelDef := model Ident [DimList]? (ParamList)? { Stmt* }',
  'DimParam := (set | seq)? Ident (: (set | seq | nested(Parent, map_var)))? (= Int)?',
  'Param    := Ident : TypeExpr',
  'TypeExpr := Support ([Dim, ...])?',
  'Support  := real | positive | unit | int | bool',
  '          | lower(Expr) | upper(Expr) | interval(Expr, Expr)',
  '          | ordered[Dim] | simplex[Dim] | zero_sum[Dim]',
  '          | chol_corr[Dim] | spd[Dim] | finite[Dim] | index[Dim]',
  'Stmt     := LValue (: TypeExpr)? ~ Dist(Args) (| Modifier)?',
  '          | observe Expr ~ Dist(Args) (| Modifier)?',
  '          | Ident (: TypeExpr)? = Expr',
  '          | plate var in Dim { Stmt* }',
  '          | emit Ident = Expr',
  '          | return Expr',
  '          | potential(v1, v2) += Expr',
  'Modifier := trunc(Bound, Bound) | cens(Bound, Bound) | mi(Expr) | weight(Expr)',
  'Bound    := _ | Expr',
  'Expr     := literals | ident | path.name | -e | !e | e op e | e[i, ...]',
  '          | f(args) | submodel[Dim1, ...](args)',
  '          | scan t in SeqDim init e0 with |carry| { body }',
  '          | scan_all t in SeqDim init e0 with |carry| { body }',
  '          | (ode_rk45 | ode_bdf)(y0, t0, ts) with |t, y| { rhs }',
  '```',
  '',
  '## Notes for Agents',
  '',
  '- Write centered parameterizations (`alpha[g] ~ normal(mu, tau)`); Pass 4 eliminates `BlockDiag` Gaussian effects and checks a 25-word Tono proof certificate.',
  '- Declare `seq Time` for ordered dimensions and guard lags with `select(t == 0, init, trans[z[t - 1]])` to avoid `N30` (`UnguardedIndex`).',
  '- In `data.json` (and MCP `data` payloads), pass dynamic dimension sizes under `"dims"`, zero-based integers for `index[Dim]`, and either nested ND JSON arrays or flattened row-major 1D arrays for 2D+ tensors.',
  '- Every CLI command accepts `--json`; `numenomics mcp` serves JSON-RPC 2.0 over strict single-line NDJSON stdio (not `Content-Length` headers).',
  '- Trailing `|` modifiers use 2-arg bounds with `_` for open ends: `| trunc(lo, hi)`, `| cens(lo, hi)` integrating P(lo <= Y <= hi) (`cens(c, _)` = right-censored Y >= c; `cens(_, c)` = left-censored Y <= c), `| weight(w)`, and `| mi(is_missing)`.',
  '',
];

mkdirSync(PUBLIC_ROOT, { recursive: true });
writeFileSync(join(PUBLIC_ROOT, 'llms.txt'), llmsIndexLines.join('\n'), 'utf8');

// 3. Emit site/public/llms-full.txt
const fullCorpus = [
  '# Numenomics PPL (`.num`) — Full Documentation Corpus',
  '',
  `Canonical HTML docs: ${SITE_ORIGIN}/docs/`,
  `Index feed: ${SITE_ORIGIN}/llms.txt`,
  '',
  ...pages.flatMap((p) => [
    '---',
    '',
    `<!-- source: ${p.mdUrl} -->`,
    '',
    p.markdown.trim(),
    '',
  ]),
].join('\n');

writeFileSync(join(PUBLIC_ROOT, 'llms-full.txt'), fullCorpus, 'utf8');

console.log(
  `generate-llms: emitted ${pages.length} .md mirrors, public/llms.txt, and public/llms-full.txt (${Buffer.byteLength(fullCorpus, 'utf8')} bytes)`,
);
