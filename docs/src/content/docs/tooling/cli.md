---
title: CLI Reference
description: Commands, flags, and data.json format for the numenomics CLI (check, fmt, explain, sample, predict, loo, loo-compare, priorsense, sbc, audit, bisect, import-stan, doc, bench, mcp).
---

`numenomics` (`crates/numenomics-cli`) validates, formats, explains, samples, calibrates, audits, imports, benchmarks, and serves `.num` models without a C++ toolchain. Pass `--version` to print the installed version.

## Subcommands

```text
numenomics <COMMAND> [OPTIONS]

COMMANDS:
    doc         [topic] [--json]
    check       <file.num> [--model <name>] [--json]
    fmt         <file.num|dir|->... [--stdin] [--check] [--write] [--json]
    explain     <file.num> [--model <name>] [--data <data.json>] [--optimize <0..7>] [--mermaid] [--json]
    bench       <file.num> --data <data.json> [--model <name>] [--iters N] [--card] [--svg <path>] [--json]
    sample      <file.num> --data <data.json> [--model <name>] [--chains N] [--warmup N] [--draws N] [--seed S] [--save-fit <path.numfit>] [--json]
    predict     <fit.numfit> --newdata <data.json> [--kind linpred|epred|predict] [--allow-new-levels|--no-allow-new-levels] [--seed S] [--json]
    loo         <fit.numfit> --data <data.json> [--json]
    loo-compare <fit1.numfit> <fit2.numfit>... [--data <data.json>] [--names <a,b,...>] [--loos <loos.json>] [--json]
    priorsense  <fit.numfit> --data <data.json> [--alpha 1.05] [--json]
    sbc         <file.num> --data <data.json> [--model <name>] [--mode prior|posterior] [--posterior] [--primed <bounds.json>] [--sims N] [--chains N] [--warmup N] [--draws N] [--seed S] [--cache-dir <dir>] [--no-cache] [--json]
    audit       <file.num> --data <data.json> [--model <name>] [--receipt] [--ndjson] [--ledger <path.json>] [--json]
    bisect      <file.num> --data <data.json> [--model <name>] [--json]
    import-stan <file.stan> [--model <name>] [--module <name>] [--json]
    mcp         Serve JSON-RPC 2.0 MCP tools over stdio (NDJSON)
```

## `data.json` format

Commands that accept `--data` or `--newdata` read a JSON object matching the model's declared dimensions and inputs:

- `"dims"`: Object mapping dynamic dimension names to non-negative integers (for example, `"dims": { "Group": 6, "K": 2, "Obs": 18 }`). Top-level integer keys matching dynamic dimension names are also accepted when no data variable shares that name.
- Data arrays: 1D arrays use standard JSON arrays. Two-dimensional and higher-rank tensors (such as `X: real[Obs, K]`) accept nested ND JSON arrays directly (for example, `[[1.0, -1.2], [1.0, 0.1], ...]`), and flattened 1D **row-major** arrays are also supported.
- Index variables (`index[Dim]`): Zero-based integers in `0..|Dim|-1`.

```json
{
  "dims": { "Group": 2, "K": 2, "Obs": 4 },
  "X": [[1.0, -1.2], [1.0, 0.1], [1.0, -0.9], [1.0, 0.4]],
  "group": [0, 0, 1, 1],
  "y": [2.95, 1.65, 1.61, 1.16]
}
```

## `check`

```sh
numenomics check schools.num
numenomics check schools.num --model schools --json
```

Parses, lowers, runs Pass 0 validation (including `N30` sequence index guards), and prints the SHA-256 `Model` IR content hash, or JSON diagnostics on failure.

## `fmt`

Formats single files, directories, or stdin:

```sh
# Print formatted output for a file or stdin
numenomics fmt schools.num
cat schools.num | numenomics fmt -
cat schools.num | numenomics fmt --stdin --check --json

# Check or rewrite directories in sorted order
numenomics fmt models/ --check
numenomics fmt models/ --check --json
numenomics fmt models/ --write
numenomics fmt a.num b.num --write --json
```

- Directory scans match `*.num` recursively and skip `.git`, `target`, `node_modules`, `.astro`, and hidden directories.
- Passing multiple files or directories requires `--check` or `--write`.
- `--json` returns `{ "ok": true|false, "checked": N, "changed": M, "files": [...] }`.
- Formatting preserves the `Model` IR content hash.

## `explain`

```sh
numenomics explain schools.num --data schools.json
numenomics explain schools.num --data schools.json --optimize 4 --mermaid --json
```

Prints sampling dimension reduction, each pass decision (`sufficient_stats`, `logquad.eliminate`, `non_center_chart`, `bijectors`), certificate digests, and execution tier.

## `sample`

```sh
numenomics sample schools.num --data schools.json --chains 4 --warmup 500 --draws 500 --seed 42 --save-fit schools.numfit --json
```

Compiles the model, binds JSON data, runs Cascade sampling, reconstructs eliminated variables under their original names, and prints posterior summaries and timings.

## `predict`

```sh
numenomics predict fit.numfit --newdata new.json --kind linpred
numenomics predict fit.numfit --newdata new.json --kind epred --json
numenomics predict fit.numfit --newdata new.json --kind predict --json
```

Computes out-of-sample draws from a saved `.numfit` file. The same three quantities are exposed in R (`posterior_linpred`, `posterior_epred`, `posterior_predict`) and Python (`fit.posterior_linpred`, `fit.posterior_epred`, `fit.posterior_predict`):

| `--kind` | Quantity | Scale and noise |
| :--- | :--- | :--- |
| `linpred` | Linear predictor $\eta$ | Link scale, without observation noise. |
| `epred` | Expected response $\mathbb{E}[y \mid \theta]$ | Response scale $g^{-1}(\eta)$, without observation noise. |
| `predict` | Posterior predictive draws $y^{\text{new}} \sim p(y \mid \theta)$ | Response scale, including observation noise. |

## `loo`, `loo-compare`, and `priorsense`

```sh
numenomics loo fit.numfit --data schools.json --json
numenomics loo-compare a.numfit b.numfit --data schools.json --names a,b
numenomics priorsense fit.numfit --data schools.json --alpha 1.05 --json
```

- `loo` computes PSIS-LOO-CV and WAIC (`elpd_loo`, `p_loo`, Pareto $k$ diagnostics) from a `.numfit` artifact and data.
- `loo-compare` ranks fits of the same data by `elpd_loo`, reporting paired differences, standard errors, and stacking weights. Pass `--loos <loos.json>` to compare saved LOO results.
- `priorsense` computes Kallioinen et al. (2024) power-scaling prior and likelihood sensitivity diagnostics via importance weighting.

## `sbc`

```sh
# Prior SBC (default), optionally with --primed bounds (arXiv:2408.06504)
numenomics sbc schools.num --data schools.json --mode prior --sims 24 --chains 2 --warmup 80 --draws 80 --seed 42
numenomics sbc schools.num --data schools.json --mode prior --primed bounds.json --sims 48 --json

# Data-conditioned Posterior SBC (Säilynoja, Bürkner, Vehtari 2025)
numenomics sbc schools.num --data schools.json --mode posterior --sims 24 --chains 2 --warmup 80 --draws 80 --seed 42 --json
```

Runs Simulation-Based Calibration with Talts, Säilynoja, and Modrák rank-uniformity tests (`log_gamma`, 50% and 90% coverage, contraction, and `joint_log_lik`):

- `--mode prior` (default): Draws parameters from the prior, simulates synthetic datasets, and refits to test prior-to-posterior calibration. Add `--primed <bounds.json>` (mapping parameter names to `[lo, hi]` intervals) for Primed-Prior SBC (`arXiv:2408.06504`).
- `--mode posterior` (or `--posterior`): Runs data-conditioned Posterior SBC (Säilynoja, Bürkner, Vehtari 2025) by drawing $\theta^* \sim p(\theta \mid y_{\text{obs}})$, simulating $y_{\text{rep}}$, and refitting $p(\theta \mid y_{\text{obs}}, y_{\text{rep}})$.
- `--cache-dir <dir>`: Overrides the SBC report cache directory (default `$XDG_CACHE_HOME/numenomics/sbc`, else `~/.cache/numenomics/sbc`).
- `--no-cache`: Recomputes SBC simulations without reading or writing the report cache.

`sbc` also checks Pass 4 rewrite certificates and exits non-zero if calibration fails.

## `audit` and `bisect`

```sh
numenomics audit schools.num --data schools.json --json
numenomics audit schools.num --data schools.json --receipt --ndjson
numenomics bisect schools.num --data schools.json --json
```

- `audit` replays proof certificates in `numenomics-cert` and checks Bayes factorization (`log p_joint ≈ log p_marg + log p_cond`, `AUDIT_TOL = 1e-10`) against `numenomics-ref`.
- `audit --ndjson` streams newline-delimited JSON verification receipts with one header line followed by per-entry lines.
- `bisect` sweeps `--optimize 0..=6` to isolate the pass responsible for a numerical discrepancy.

## `import-stan`

```sh
numenomics import-stan schools.stan --module demo.schools --model schools
numenomics import-stan schools.stan --json
```

Translates supported Stan and `brms` `.stan` models into canonical `.num` source on stdout (or a JSON document with `--json`) without C++ or `stanc`. Redirect stdout (`> schools.num`) to save the generated file.

## `doc`

```sh
numenomics doc
numenomics doc syntax
numenomics doc passes --json
```

Prints the offline `.num` language reference compiled into the binary. Topics are `overview`, `syntax`, `distributions`, `passes`, `diagnostics`, `workflow`, and `importers`. Omitting `[topic]` prints `overview`; `--json` returns structured output (also exposed as MCP tool `num_doc`).

## `bench`

```sh
numenomics bench schools.num --data schools.json --iters 1000 --card
numenomics bench schools.num --data schools.json --iters 1000 --card --svg schools-receipt.svg
numenomics bench schools.num --data schools.json --iters 1000 --json
```

Benchmarks `optimize=0` against `optimize=6` over `--iters N` iterations and produces a speedup receipt containing median timings, `RefInterpreter` parity status, certificate count, hardware tag, and reproduction command:

```text
┌─ numenomics speedup receipt ──────────────────────────────────────────┐
│ model:       schools (sha256: <model_hash>)                           │
│ optimize=0:  median <t0> ms   (dims: <d0>, RefInterpreter parity N/A) │
│ optimize=6:  median <t6> ms   (dims: <d6>, certs verified: <k>/<k>)   │
│ speedup:     <t0/t6>x         parity: PASS (RefInterpreter, tol 1e-10)│
│ hardware:    <os/arch/cpu>                                            │
│ repro:       numenomics bench schools.num --data schools.json ...     │
└───────────────────────────────────────────────────────────────────────┘
```

- `--card` prints the terminal receipt.
- `--svg <path>` writes a standalone SVG receipt.
- `--json` prints the raw JSON payload.
