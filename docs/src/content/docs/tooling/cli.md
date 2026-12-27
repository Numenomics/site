---
title: CLI Reference
description: Unified zero-extra-dependency numenomics CLI commands (check, fmt, explain, sample, audit, bisect, mcp) and --json output.
---

The `numenomics` CLI (`crates/numenomics-cli`) provides a single zero-C++ entry point for validating, formatting, explaining, sampling, auditing, and serving `.num` models.

## Subcommands

```text
numenomics <COMMAND> [OPTIONS]

COMMANDS:
    check   <file.num> [--model <name>] [--json]
    fmt     <file.num> [--check] [--write]
    explain <file.num> [--model <name>] [--data <data.json>] [--optimize <0..7>] [--json]
    sample  <file.num> --data <data.json> [--model <name>] [--chains N] [--warmup N] [--draws N] [--seed S] [--json]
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

```sh
numenomics fmt --check schools.num   # CI check (exit non-zero if unformatted)
numenomics fmt --write schools.num   # Format in place (idempotent)
```

Formatter round-trips are guaranteed to preserve byte-identical `Model` IR content hashes.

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

### Verify Certificates & Oracle (`audit` and `bisect`)

```sh
numenomics audit schools.num --data schools.json --json
numenomics bisect schools.num --data schools.json --json
```

- `audit` replays proof certificates in `numenomics-cert` and checks Bayes factorization (`log p_joint ≈ log p_marg + log p_cond`, `AUDIT_TOL = 1e-10`) against `numenomics-ref`.
- `bisect` sweeps `--optimize 0..=6` automatically to isolate the exact pass responsible for any numerical discrepancy.
