---
title: MCP Agent Server
description: Built-in JSON-RPC 2.0 MCP server (numenomics mcp) over NDJSON stdio with 6 eager and 12 deferred tools, async sampling, num_predict, num_loo_compare, and num_doc.
---

`numenomics mcp` (`crates/numenomics-cli/src/mcp.rs`) serves a JSON-RPC 2.0 Model Context Protocol server over stdio (`protocolVersion: "2024-11-05"`). Every tool accepts inline `.num` source text, uses the same backend as the CLI `--json` commands, and returns structured results with `next` hints.

To connect Claude Code, Codex, Cursor, or another client, follow the [AI Agents & MCP Quickstart](/docs/agents/). This page is the full reference.

## Framing and client configuration

`numenomics mcp` uses strict **single-line NDJSON** framing over stdio: send one complete JSON-RPC 2.0 object per newline (`\n`). LSP-style `Content-Length` headers are not accepted and return JSON-RPC error `-32700` (parse error).

```json
{
  "mcpServers": {
    "numenomics": {
      "command": "numenomics",
      "args": ["mcp"]
    }
  }
}
```

## Tool discovery (6 eager, 12 deferred)

`tools/list` returns six eager tools, including `num_tool_search` and `num_tool_call` for discovering and calling twelve deferred tools on demand. Direct `tools/call` works for all eighteen tools.

### Eager tools (`tools/list`)

| Tool | Function |
| :--- | :--- |
| `num_check` | Parse and Pass 0 check inline `.num` source. Returns the SHA-256 IR hash or `N00`–`N30` diagnostics (including `N30` counterexamples). |
| `num_explain` | Compile through Passes 0–6 with certificate replay. Returns dimension counts (`10,003 → 3`), pass decisions (`fired`, `skipped`, `refused`), `mermaid` rewrite graph, `mv_eliminations`, certificate digests, and compile time. |
| `num_sample` | Compile the model and sample it with Cascade in `wait` or `async` mode, with optional `clientRequestId` deduplication, `timeoutMs` wait limit (max `45000` ms), and `fitPath` JSON output. |
| `num_job_status` | Query an async `num_sample` job by `jobId` (`running`, `completed`, `failed`, or `cancelled`), summaries, elapsed time, and `next` hints. |
| `num_tool_search` | Search tool schemas by keyword (`query`). `tier` is `"lazy"` (deferred tools, the default), `"eager"`, or `"all"`. |
| `num_tool_call` | Call any eager or deferred tool by exact `name` and `arguments`. |

### Deferred tools

| Tool | Function |
| :--- | :--- |
| `num_fmt` | Format inline `.num` source via `format_source`. |
| `num_doc` | Return built-in offline `.num` docs (`topic`: `"overview" \| "syntax" \| "distributions" \| "passes" \| "diagnostics" \| "workflow" \| "importers"`). |
| `num_prior_predictive` | Run deterministic `PriorPredictive` forward simulation from inline `.num` source, data, and `seed`. |
| `num_predict` | Compute out-of-sample draws from a `.numfit` file (`fitPath`, `newdata`, `kind`: `"linpred" \| "epred" \| "predict"`, `allowNewLevels`). |
| `num_loo` | Compute PSIS-LOO-CV and WAIC (`elpd_loo`, `p_loo`, `pointwise_elpd`, Pareto `k`) from a `.numfit` file (`fitPath`) or inline `fitJson` and data. |
| `num_loo_compare` | Compare multiple fitted models by PSIS-LOO `elpd_diff`, paired `se_diff`, and Yao et al. (2018) Bayesian stacking weights from `fits` (+ `data`) or precomputed `loos`. |
| `num_priorsense` | Compute Kallioinen et al. (2024) power-scaling prior and likelihood sensitivity diagnostics by importance weighting from a `.numfit` file (`fitPath`) or inline `fitJson` and data. |
| `num_sbc` | Run Prior SBC (`mode: "prior"`, with optional `primedBounds` `{ "param": [lo, hi] }` for `arXiv:2408.06504`) or Posterior SBC (`mode: "posterior"`). Returns `log_gamma`, coverage, contraction, certificate count, and `passed`. |
| `num_audit` | Replay rewrite certificates in `numenomics-cert` and check Bayes factorization against `numenomics-ref`. Pass `ndjson: true` to return streaming NDJSON receipts under `ndjson`. |
| `num_import_stan` | Translate Stan or `brms` `.stan` source into `.num` and `ModelGraph` v2 IR without C++ or `stanc`. Tags provenance as `Evidence::Assumed`. |
| `num_job_cancel` | Request cancellation of a running `num_sample` job by `jobId`. |
| `num_capabilities` | Return supported passes (`0`–`6`), all 62 distributions, importers (`stan`, `brms`), tool tiers, and runtime limits. |

## `data` payload, async sampling, idempotency, and `fitPath`

Every `data` (or `newdata`) argument is a JSON object with [the same layout as a JSON data file](/docs/tooling/cli/#json). The MCP tools do not read CSV or Parquet files. In the object, include a `"dims"` object for dynamic dimension sizes, use zero-based integers for `index[Dim]` arrays, and pass 2D or higher-rank tensors either as nested ND JSON arrays or as flattened row-major 1D arrays.

`num_sample` always uses Cascade. For another engine, run [`numenomics sample --engine`](/docs/tooling/cli/#sample) in a shell. The tool accepts four execution options:

- `mode`: Controls waiting, not the engine. `"wait"` (default) blocks up to `timeoutMs` and returns the completed fit, or returns the running `jobId` if sampling exceeds the timeout. `"async"` returns `jobId` immediately.
- `timeoutMs`: Maximum wait time in milliseconds (clamped to `45000` ms).
- `clientRequestId`: Idempotency key so retried calls deduplicate (`"deduplicated": true`) instead of starting duplicate MCMC runs.
- `fitPath`: Path for writing a JSON fit artifact containing `model`, `model_hash`, dimension counts, summaries, and reconstructed draws (`fitPath` and `fitBytes` are echoed in the response).

```json
{
  "name": "num_sample",
  "arguments": {
    "source": "model schools[School, Obs](...) { ... }",
    "data": { "dims": { "School": 8, "Obs": 24 }, "school": [...], "y": [...] },
    "chains": 4,
    "warmup": 500,
    "draws": 500,
    "mode": "wait",
    "timeoutMs": 15000,
    "clientRequestId": "schools-run-1",
    "fitPath": "./artifacts/schools.numfit.json"
  }
}
```

## Typical call sequence

1. Call `num_check` on draft `.num` source. On `N30`, inspect `counterexample` and `missing_fact` and add a dominating `select(...)` guard.
2. Call `num_explain` with representative dimensions to check whether Pass 4 `LogQuad`/`BlockDiag` elimination fired.
3. Call `num_prior_predictive` or `num_sbc` via `num_tool_call` to check prior scales and calibration.
4. Call `num_sample` with `clientRequestId` (and optional `fitPath` and `timeoutMs`). If `"state": "running"`, check with `num_job_status` or cancel with `num_job_cancel`.
5. Call `num_audit` via `num_tool_call` to replay proof certificates and check Bayes factorization against `numenomics-ref`.
