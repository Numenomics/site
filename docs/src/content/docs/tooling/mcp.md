---
title: MCP Agent Server
description: Built-in zero-dependency JSON-RPC 2.0 MCP server (numenomics mcp) for coding and statistical research agents.
---

`numenomics mcp` (`crates/numenomics-cli/src/mcp.rs`) serves a zero-extra-dependency **JSON-RPC 2.0** Model Context Protocol server over stdio (`protocolVersion: "2024-11-05"`). Every tool accepts inline `.num` source text—no temp files required—and shares the exact backend builders used by the CLI `--json` flags.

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

## Core Inline Tools (Current v0.1)

| Tool | Purpose |
| :--- | :--- |
| **`num_check`** | Parse, lower, Pass-0 check, return canonical SHA-256 IR hash and structured `N00`–`N30` diagnostics (including `N30` JSON counterexamples). |
| **`num_fmt`** | Return canonically formatted `.num` source via `format_source`. |
| **`num_explain`** | Compile `CompiledPlan` and return dimension reduction (`10,003 → 3`), pass decisions (`FIRED`/`SKIPPED`/`REFUSED`), and certificate digests. |
| **`num_prior_predictive`** | Deterministic forward simulation from the immutable Level 1 `Model` via `RefInterpreter` / `PriorPredictive`. |
| **`num_sample`** | End-to-end compile, bind inline JSON data, sample with Cascade NUTS, reconstruct eliminated coordinates, and return summaries + timing. |
| **`num_audit`** | Replay proof certificates in `numenomics-cert` and run differential Bayes-factorization audit against `numenomics-ref`. |

## Recommended Agent Loop

1. Call `num_check` on draft `.num` source. If refused with `N30`, inspect `counterexample` and `missing_fact` and insert a dominating `select(...)` guard.
2. Call `num_explain` with representative dimension sizes to confirm Pass 4 `LogQuad`/`BlockDiag` elimination fired as intended (avoid manual non-centering when automatic elimination applies).
3. Call `num_prior_predictive` to sanity-check prior scales before fitting data.
4. Call `num_sample` to draw posteriors and inspect diagnostics, timings, and reconstructed variables.
5. Call `num_audit` to replay certificates and verify Bayes factorization against the independent Reference Interpreter.

## Planned Tooling Extensions (v0.2+)

To keep context windows lean as the tool surface expands (diagnostics, `.numfit` inspection, Stan/PyMC import, causal `do()` queries):

- **Progressive tool discovery**: Eager core tools paired with `num_tool_search` and `num_tool_call` so agents fetch rarely used schemas on demand.
- **Async sampling jobs**: Non-blocking `num_sample` returning a job ID polled via `num_job_status`, keyed by caller-supplied `clientRequestId` for idempotent retries.
- **`.numfit` artifact hygiene**: Persisting `model_hash`, metadata, posterior draws, and `explain()` plan together so `predict(fit, newdata)` never mismatches model versions.
