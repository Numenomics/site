---
title: MCP Agent Server
description: "Built-in zero-dependency JSON-RPC 2.0 MCP server (numenomics mcp) with progressive 6-eager/11-deferred tool discovery, async sampling jobs, num_predict, num_doc, and actionable next hints."
---

`numenomics mcp` (`crates/numenomics-cli/src/mcp.rs`) serves a zero-extra-dependency **JSON-RPC 2.0** Model Context Protocol server over stdio (`protocolVersion: "2024-11-05"`). Every tool accepts inline `.num` source text—no temp files required—shares the exact backend builders used by the CLI `--json` flags, and returns structured responses paired with actionable **`next`** hints.

## Client Configuration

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

## Progressive Tool Discovery (6 Eager + 11 Deferred)

To keep agent context windows lean, `tools/list` exposes a **6-tool eager core** plus `num_tool_search` and `num_tool_call` to discover and invoke **11 deferred tools** on demand. Direct `tools/call` remains supported for all 17 tools.

### Eager Core Tools (`tools/list`)

| Tool | Purpose |
| :--- | :--- |
| **`num_check`** | Parse and Pass-0 validate inline `.num` source. Returns canonical SHA-256 hash or structured `N00`–`N30` diagnostics (including `N30` JSON counterexamples). |
| **`num_explain`** | Compile through Passes 0–6 with certificate replay. Returns dimension collapse (`10,003 → 3`), pass decisions (`fired`/`skipped`/`refused`), certificate digests, and compile time. |
| **`num_sample`** | Compile and run Cascade NUTS sampling in `wait` or `async` mode with optional `clientRequestId` deduplication, `timeoutMs` bounded wait (max `45000` ms), and `fitPath` JSON artifact offloading. |
| **`num_job_status`** | Inspect an async `num_sample` job by `jobId` (`running`, `completed`, `failed`, or `cancelled`) plus compact summaries, elapsed time, and `next` guidance. |
| **`num_tool_search`** | Search deferred (or eager/all) tool schemas by keyword (`query`, `tier`). |
| **`num_tool_call`** | Invoke any Numenomics MCP tool (eager or deferred) by exact `name` and `arguments`. |

### Deferred Tools (via `num_tool_search` / `num_tool_call` or direct `tools/call`)

| Tool | Purpose |
| :--- | :--- |
| **`num_fmt`** | Canonically format inline `.num` source via `format_source`. |
| **`num_doc`** | Serve built-in offline `.num` language docs directly from the binary (`topic`: `"overview" \| "syntax" \| "distributions" \| "passes" \| "diagnostics" \| "workflow" \| "importers"`). |
| **`num_prior_predictive`** | Deterministic `PriorPredictive` forward simulation over inline `.num` source and data (`seed`). |
| **`num_predict`** | Generate out-of-sample draws from a persisted `.numfit` artifact (`fitPath`, `newdata`, `kind`: `"linpred" \| "epred" \| "predict"`, `allowNewLevels`). |
| **`num_loo`** | Compute PSIS-LOO-CV and WAIC (`elpd_loo`, `p_loo`, Pareto `k` diagnostics) directly from a persisted `.numfit` artifact and data. |
| **`num_priorsense`** | Compute Kallioinen et al. (2024) power-scaling prior/likelihood sensitivity (`priorsense`) diagnostics via importance weighting. |
| **`num_sbc`** | Run Simulation-Based Calibration with `mode: "prior" \| "posterior"` (Talts / Säilynoja / Modrák + Primed-Prior SBC 2408.06504 via optional `primedBounds` map `{ "param": [lo, hi] }`, or data-conditioned Posterior SBC). Returns per-quantity `log_gamma`, coverage, contraction, certificate count, and `passed`. |
| **`num_audit`** | Replay rewrite certificates via `numenomics-cert` and run differential Bayes-factorization checks against `numenomics-ref`. Pass `ndjson: true` to include Tenet-style streaming NDJSON verification receipt output under `ndjson`. |
| **`num_import_stan`** | Translate Stan or `brms` `.stan` source into canonical `.num` and `ModelGraph` v2 IR without C++ or `stanc`. Tags provenance as `Evidence::Assumed`. |
| **`num_job_cancel`** | Request best-effort cancellation for a running `num_sample` job by `jobId`. |
| **`num_capabilities`** | Return supported `.num` capabilities, compiler passes (`0`–`6`), built-in distributions, importers (`stan`, `brms`, `pymc`), tool tiers, and runtime limits in one compact object. |

## Async Sampling, Idempotency & `fitPath`

`num_sample` accepts four workflow parameters designed for reliable agent execution:

- **`mode`**: `"wait"` (default) blocks up to `timeoutMs` and returns the completed fit—or falls back to returning the running `jobId` if sampling exceeds the timeout. `"async"` returns `jobId` immediately.
- **`timeoutMs`**: Maximum wait window in milliseconds (clamped to `45000` ms).
- **`clientRequestId`**: Optional caller-supplied idempotency key so retried calls deduplicate cleanly (`"deduplicated": true`) instead of launching duplicate MCMC runs.
- **`fitPath`**: Optional path where the server writes a compact JSON artifact containing `model`, `model_hash`, dimension counts, summaries, and reconstructed draws (`fitPath` and `fitBytes` are echoed in the response).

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

## Recommended Agent Loop

1. Call **`num_check`** on draft `.num` source. Follow `next` hints—if refused with `N30`, inspect `counterexample` and `missing_fact` and insert a dominating `select(...)` guard.
2. Call **`num_explain`** with representative dimension sizes to confirm Pass 4 `LogQuad`/`BlockDiag` elimination fired as intended.
3. Optionally discover and call **`num_prior_predictive`** or **`num_sbc`** (via `num_tool_call`) to validate prior scales and calibration (including `primedBounds` for Primed-Prior SBC).
4. Call **`num_sample`** with a `clientRequestId` (and optional `fitPath` / `timeoutMs`). If it returns `"state": "running"`, inspect with **`num_job_status`** (or abort with **`num_job_cancel`**).
5. Call **`num_audit`** via `num_tool_call` to replay proof certificates and confirm Bayes factorization against the independent Reference Interpreter.
