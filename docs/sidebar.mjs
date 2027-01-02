/** Page order for the sidebar and, through `routes`, for llms.txt. */
export const sidebar = [
  {
    label: 'Start Here',
    items: [
      { label: 'Overview', slug: 'index' },
      { label: 'Quickstart', slug: 'quickstart' },
      { label: 'AI Agents & MCP', slug: 'agents' },
      { label: 'Playground', slug: 'playground' },
      { label: 'Coming from Other PPLs', slug: 'coming-from-other-ppls' },
    ],
  },
  {
    label: 'Gallery',
    items: [
      { label: 'All Examples', slug: 'gallery' },
      { label: 'Hidden Regimes', slug: 'gallery/hidden-regimes' },
      { label: 'Varying Slopes', slug: 'gallery/varying-slopes' },
      { label: 'Nested Groups', slug: 'gallery/nested-groups' },
      { label: 'Noisy & Missing Data', slug: 'gallery/noisy-and-missing-data' },
      { label: 'Full Workflow', slug: 'gallery/full-workflow' },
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
    label: 'Inference',
    items: [
      { label: 'Simulation-Based Inference', slug: 'inference/sbi' },
      { label: 'PFN v2', slug: 'inference/pfn-v2' },
    ],
  },
  {
    label: 'Reference',
    items: [
      { label: 'Functions & Distributions', slug: 'reference/functions-and-distributions' },
      { label: 'CLI & Language APIs', slug: 'reference/bindings-api' },
    ],
  },
  {
    label: 'Compiler & Verification',
    items: [
      { label: 'Compiler Pipeline', slug: 'compiler/passes' },
      { label: 'Certificates & Lean 4', slug: 'compiler/certificates' },
      { label: 'Mathematical & Proof Reference', slug: 'compiler/proof-reference' },
      { label: 'Pipeline & Sampler Graphs', slug: 'compiler/decision-graphs' },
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
];

export const routes = sidebar.flatMap((group) => group.items.map((item) => item.slug));
