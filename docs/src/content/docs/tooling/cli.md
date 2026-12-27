---
title: CLI Reference
description: "Unified zero-extra-dependency numenomics CLI commands (check, fmt, explain, sample, predict, sbc, audit, bisect, doc, bench, mcp), Prior/Posterior SBC, linpred/epred/predict, speedup receipts, and --json/--ndjson output."
---

The `numenomics` CLI (`crates/numenomics-cli`) provides a single zero-C++ entry point for validating, formatting, explaining, sampling, calibrating, auditing, and serving `.num` models.

## Subcommands

```text
numenomics <COMMAND> [OPTIONS]

COMMANDS:
    check   <file.num> [--model <name>] [--json]
    fmt     <file.num|dir|->... [--stdin] [--check] [--write] [--json]
    explain <file.num> [--model <name>] [--data <data.json>] [--optimize <0..7>] [--json]
    sample  <file.num> --data <data.json> [--model <name>] [--chains N] [--warmup N] [--draws N] [--seed S] [--save-fit <path.numfit>] [--json]
    predict <fit.numfit> --newdata <new.json> --kind linpred|epred|predict [--json]
    sbc     <file.num> --data <data.json> [--model <name>] [--mode prior|posterior] [--primed <bounds.json>] [--sims N] [--chains N] [--warmup N] [--draws N] [--seed S] [--json]
    audit   <file.num> --data <data.json> [--model <name>] [--receipt] [--ndjson] [--ledger <path.json>] [--json]
    bisect  <file.num> --data <data.json> [--model <name>] [--json]
    doc     [topic] [--json]
    bench   <file.num> --data <data.json> [--iters N] [--card] [--svg <path>] [--json]
    mcp     Serve JSON-RPC 2.0 MCP tools over stdio
```

## Common Workflows

### Validate & Hash (`check`)

```sh
numenomics check schools.num
numenomics check schools.num --model schools --json
```

Parses, lowers, runs Pass 0 validation (including `N30` sequence index guards), and emits the canonical SHA-256 `Model` IR content hash—or structured JSON error diagnostics on failure.

### Canonical Formatting (`fmt`)

`numenomics fmt` follows `gofmt` / `ruff format` ergonomics for single files, recursive directories, and stdin pipes:

```sh
# Print formatted output for a single file or stdin
numenomics fmt schools.num
cat schools.num | numenomics fmt -
cat schools.num | numenomics fmt --stdin --check --json

# Check or rewrite entire directories recursively (deterministic sorted order)
numenomics fmt models/ --check
numenomics fmt models/ --check --json
numenomics fmt models/ --write
numenomics fmt a.num b.num --write --json
```

- Directory traversal recursively discovers `*.num` files and skips `.git`, `target`, `node_modules`, `.astro`, and hidden dot-directories.
- Multiple files or directories require `--check` or `--write` so large trees are never dumped accidentally to stdout.
- `--json` emits `{ "ok": true|false, "checked": N, "changed": M, "files": [...] }` for CI gates and coding agents.
- Formatter round-trips are guaranteed to preserve byte-identical `Model` IR content hashes.

### Inspect Rewrites (`explain`)

```sh
numenomics explain schools.num --data schools.json
numenomics explain schools.num --data schools.json --optimize 4 --json
```

Prints sampling dimension reduction, every fired/skipped/refused pass (`sufficient_stats`, `logquad.eliminate`, `non_center_chart`, `bijectors`), certificate digests, and execution tier.

### Sample Posterior (`sample`)

```sh
numenomics sample schools.num --data schools.json --chains 4 --warmup 500 --draws 500 --seed 42 --json
```

Compiles, binds JSON data, runs Cascade sampling, reconstructs eliminated variables back onto their original names, and prints posterior summaries and timings.

### Posterior Predictions (`predict`: `linpred` / `epred` / `predict`)

```sh
numenomics predict fit.numfit --newdata new.json --kind linpred
numenomics predict fit.numfit --newdata new.json --kind epred --json
numenomics predict fit.numfit --newdata new.json --kind predict --json
```

Computes out-of-sample draws from a saved `.numfit` artifact using the standard three-part predictive trinity (also available as R `posterior_linpred` / `posterior_epred` / `posterior_predict` and Python `fit.posterior_linpred` / `fit.posterior_epred` / `fit.posterior_predict`):

| `--kind` | Quantity | Noise & Link |
| :--- | :--- | :--- |
| **`linpred`** | Link-scale linear predictor $\eta$ | Pre-inverse-link linear predictor without observation noise. |
| **`epred`** | Expected response $\mathbb{E}[y \mid \theta]$ | Response-scale expectation $g^{-1}(\eta)$, noise-free (no observation draw noise). |
| **`predict`** | Posterior predictive draws $y^{\text{new}} \sim p(y \mid \theta)$ | Response-scale draws including full likelihood observation noise. |

### Simulation-Based Calibration (`sbc`)

```sh
# Prior SBC (default), optionally restricted with --primed bounds (arXiv:2408.06504)
numenomics sbc schools.num --data schools.json --mode prior --sims 24 --chains 2 --warmup 80 --draws 80 --seed 42
numenomics sbc schools.num --data schools.json --mode prior --primed bounds.json --sims 48 --json

# Data-conditioned Posterior SBC (Säilynoja, Bürkner, Vehtari 2025)
numenomics sbc schools.num --data schools.json --mode posterior --sims 24 --chains 2 --warmup 80 --draws 80 --seed 42 --json
```

Runs **Simulation-Based Calibration** combining Talts / Säilynoja / Modrák rank-uniformity tests (`log_gamma`, 50%/90% coverage, contraction, and `joint_log_lik` checks) with two calibration modes:

- **`--mode prior`** (default): draws parameters from the prior, simulates synthetic datasets, and refits to verify prior-to-posterior calibration. Supports optional **`--primed`** bounds for **Primed-Prior SBC** (arXiv:2408.06504) over bounded parameter regions (also configurable via `primedBounds` in MCP `num_sbc`).
- **`--mode posterior`**: runs data-conditioned **Posterior SBC** (Säilynoja, Bürkner, Vehtari 2025)—conditioning on the real observed data $y_{\text{obs}}$, drawing $\theta^* \sim p(\theta \mid y_{\text{obs}})$, simulating replicated data $y_{\text{rep}}$, and refitting the augmented posterior $p(\theta \mid y_{\text{obs}}, y_{\text{rep}})$.

Also verifies Pass 4 rewrite certificates and exits non-zero when calibration fails.

### Verify Certificates & Oracle (`audit` and `bisect`)

```sh
numenomics audit schools.num --data schools.json --json
numenomics audit schools.num --data schools.json --ndjson
numenomics bisect schools.num --data schools.json --json
```

- `audit` replays proof certificates in `numenomics-cert` and checks Bayes factorization (`log p_joint ≈ log p_marg + log p_cond`, `AUDIT_TOL = 1e-10`) against `numenomics-ref`.
- `audit --ndjson` streams **Tenet-style newline-delimited JSON (NDJSON) verification receipts**—one header line followed by per-entry lines—so CI pipelines and agents can consume or archive receipts incrementally.
- `bisect` sweeps `--optimize 0..=6` automatically to isolate the exact pass responsible for any numerical discrepancy.

### Offline Language Reference (`doc`)

```sh
numenomics doc
numenomics doc syntax
numenomics doc passes --json
```

Serves a compact, offline, agent- and human-readable `.num` language reference compiled directly into the `numenomics` binary (inspired by `kova doc` — see RFC-002 Wave 2). No network access or external docs checkout is required.

Available topics: `overview`, `syntax`, `distributions`, `passes`, `diagnostics`, `workflow`, and `importers`.

- Omitting `[topic]` prints the `overview` topic (or index of topics).
- Passing `--json` returns structured JSON for coding agents and scripts (also exposed via the deferred MCP tool `num_doc`).

### Verifiable Speedup Receipts (`bench`)

```sh
numenomics bench schools.num --data schools.json --iters 1000 --card
numenomics bench schools.num --data schools.json --iters 1000 --card --svg schools-receipt.svg
numenomics bench schools.num --data schools.json --iters 1000 --json
```

Benchmarks unoptimized (`optimize=0`) versus fully optimized (`optimize=6`) execution over `--iters N` iterations and emits a **verifiable `numenomics speedup receipt`** (inspired by `bloodrust`'s `card --svg` workflow — see RFC-002 Wave 2) pairing median timings with live `RefInterpreter` parity verification, certificate counts, hardware tag, and an exact reproduction command:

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

- `--card` prints the formatted terminal receipt card.
- `--svg <path>` writes a self-contained SVG speedup receipt card suitable for PRs, docs, and benchmarks.
- `--json` emits the raw machine-readable receipt payload (timings, speedup ratio, parity status, certificate count, hardware tag, and `repro` command) for CI gates.
