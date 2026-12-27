---
title: CLI Reference
description: Unified zero-extra-dependency numenomics CLI commands (check, fmt, explain, sample, sbc, audit, bisect, mcp) and --json output.
---

The `numenomics` CLI (`crates/numenomics-cli`) provides a single zero-C++ entry point for validating, formatting, explaining, sampling, calibrating, auditing, and serving `.num` models.

## Subcommands

```text
numenomics <COMMAND> [OPTIONS]

COMMANDS:
    check   <file.num> [--model <name>] [--json]
    fmt     <file.num|dir|->... [--stdin] [--check] [--write] [--json]
    explain <file.num> [--model <name>] [--data <data.json>] [--optimize <0..7>] [--json]
    sample  <file.num> --data <data.json> [--model <name>] [--chains N] [--warmup N] [--draws N] [--seed S] [--json]
    sbc     <file.num> --data <data.json> [--model <name>] [--sims N] [--chains N] [--warmup N] [--draws N] [--seed S] [--json]
    audit   <file.num> --data <data.json> [--model <name>] [--json]
    bisect  <file.num> --data <data.json> [--model <name>] [--json]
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

### Simulation-Based Calibration (`sbc`)

```sh
numenomics sbc schools.num --data schools.json --sims 24 --chains 2 --warmup 80 --draws 80 --seed 42
numenomics sbc schools.num --data schools.json --sims 48 --json
```

Runs **Simulation-Based Calibration** combining Talts / Säilynoja / Modrák rank-uniformity tests (`log_gamma`, 50%/90% coverage, contraction, and `joint_log_lik` checks) with **Primed-Prior SBC** (arXiv:2408.06504) support for bounded parameter regions (configurable via `primedBounds` in MCP `num_sbc`). Also verifies Pass 4 rewrite certificates and exits non-zero when calibration fails.

### Verify Certificates & Oracle (`audit` and `bisect`)

```sh
numenomics audit schools.num --data schools.json --json
numenomics bisect schools.num --data schools.json --json
```

- `audit` replays proof certificates in `numenomics-cert` and checks Bayes factorization (`log p_joint ≈ log p_marg + log p_cond`, `AUDIT_TOL = 1e-10`) against `numenomics-ref`.
- `bisect` sweeps `--optimize 0..=6` automatically to isolate the exact pass responsible for any numerical discrepancy.
