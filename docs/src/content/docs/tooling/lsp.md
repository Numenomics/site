---
title: LSP Server
description: Zero-dependency numenomics-lsp stdio server providing sub-5ms diagnostics, N30 counterexamples, formatting, and Pass 4 hover.
---

`numenomics-lsp` (`crates/numenomics-lsp`) is a zero-extra-dependency Language Server Protocol server communicating over stdio with standard `Content-Length` framing.

## Capabilities

| LSP Feature | Backing Crate | What You Get |
| :--- | :--- | :--- |
| **`didOpen` / `didChange` diagnostics** | `numenomics-syntax` + `numenomics-model` | Sub-5ms feedback with exact byte-span ranges, codes `N00`–`N30`, and structured `data` payloads containing `N30` JSON counterexamples (`{"Time": 0}`). |
| **`textDocument/formatting`** | `numenomics_syntax::format_source` | Canonical, idempotent `.num` formatting preserving IR hashes. |
| **`textDocument/hover`** | `numenomics-passes` | Rich Markdown hover cards showing dimension kinds, variable stages/supports, **Pass 4 `LogQuad`/`BlockDiag` elimination status**, and **Pass 6 bijectors**. |

## Supported Lifecycle & Requests

- `initialize` / `initialized` / `shutdown` / `exit`
- `textDocument/didOpen`, `textDocument/didChange`, `textDocument/didClose`
- `textDocument/formatting`
- `textDocument/hover`

## Editor Setup

Point any LSP client (VS Code, Positron, Neovim, Helix, Zed) at the `numenomics-lsp` binary over stdio.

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

## Hover Preview Example

Hovering over `alpha` in `schools.num` displays its declared type alongside its compiler fate:

```text
alpha: real[School] (Param)
Pass 4: ELIMINATED via logquad.eliminate (solver = BlockDiag, tono_cert = 25 words)
Reconstruction: exact conditional Gaussian kernel K(q, key)
```
