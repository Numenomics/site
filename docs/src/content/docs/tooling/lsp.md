---
title: LSP Server
description: numenomics-lsp stdio server for .num diagnostics, N30 counterexamples, formatting, and Pass 4 hover information.
---

`numenomics-lsp` (`crates/numenomics-lsp`) is a Language Server Protocol server over stdio using standard `Content-Length` framing.

## Features

| Request / notification | Crate | Output |
| :--- | :--- | :--- |
| `didOpen`, `didChange` diagnostics | `numenomics-syntax`, `numenomics-model` | Diagnostics in under 5 ms with byte-span ranges, codes `N00`–`N30`, and `data` payloads containing `N30` counterexamples (`{"Time": 0}`). |
| `textDocument/formatting` | `numenomics_syntax::format_source` | Idempotent `.num` formatting that preserves the IR hash. |
| `textDocument/hover` | `numenomics-passes` | Dimension kinds, variable stages and supports, Pass 4 `LogQuad`/`BlockDiag` elimination status, and Pass 6 bijectors. |

Supported lifecycle methods: `initialize`, `initialized`, `shutdown`, `exit`, `textDocument/didOpen`, `textDocument/didChange`, `textDocument/didClose`, `textDocument/formatting`, and `textDocument/hover`.

## Editor setup

Point your editor's LSP client (VS Code, Positron, Neovim, Helix, or Zed) at `numenomics-lsp` over stdio.

### Neovim (`nvim-lspconfig` / `vim.lsp.config`)

```lua
vim.lsp.config('numenomics', {
  cmd = { 'numenomics-lsp' },
  filetypes = { 'num' },
  root_markers = { 'Cargo.toml', '.git' },
})
vim.lsp.enable('numenomics')
```

### Helix (`languages.toml`)

```toml
[[language]]
name = "num"
scope = "source.num"
file-types = ["num"]
comment-token = "//"
language-servers = ["numenomics-lsp"]

[language-server.numenomics-lsp]
command = "numenomics-lsp"
```

## Hover output

Hovering over `alpha` in `schools.num` returns Markdown showing its type, support/stage/role, and Pass 4 status:

````markdown
```num
var alpha: real[School]
```
support: `Real`, stage: `Param`, role: `param`

⚡ Automatically eliminated by Pass 4 (LogQuad / BlockDiag, Proved@a1b2c3)
- Pass 2 sufficient stats: `Obs` → `School`
- Exact conditional reconstruction enabled
````
