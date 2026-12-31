---
title: CLI Reference
description: Commands, flags, and data formats (JSON, CSV, TSV, Parquet) for the numenomics CLI, from check and explain to sample, optimize, laplace, pathfinder, plan, and import-stan.
---

`numenomics` (`crates/numenomics-cli`) validates, formats, explains, samples, calibrates, audits, imports, benchmarks, and serves `.num` models without a C++ toolchain. Pass `--version` to print the installed version.

## Subcommands

```text
numenomics <COMMAND> [OPTIONS]

COMMANDS:
    doc         [topic] [--json]
    check       <file.num> [--model <name>] [--json]
    fmt         <file.num|dir|->... [--stdin] [--check] [--write] [--json]
    explain     <file.num> [--model <name>] [--data <data>] [--optimize <0..7>] [--ablate-pass <name>] [--mermaid] [--plan-json] [--json]
    plan        <file.num> [--model <name>] [--data <data>] [--optimize <0..7>] [--ablate-pass <name>] [--chains N] [--engine cascade|nuts] [--output-contract independent-batch|integral-estimate] [--kernel hmc|adaptive-walnuts|mams] [--format plan|contract|rewrite-pair] [--json]
    bench       <file.num> --data <data> [--model <name>] [--ablate-pass <name>] [--iters N] [--card] [--svg <path>] [--json]
    sample      <file.num> --data <data> [--model <name>] [--engine cascade|nuts|pathfinder|laplace|optimize] [--ablate-pass <name>] [--chains N] [--warmup N] [--draws N] [--seed S] [--save-fit <path.numfit>] [--plan-json] [--json]
    optimize    <file.num> --data <data> [--model <name>] [--jacobian|--no-jacobian] [--max-iters N] [--grad-tol T] [--seed S] [--json]
    laplace     <file.num> --data <data> [--model <name>] [--draws N] [--max-iters N] [--grad-tol T] [--seed S] [--save-fit <path.numfit>] [--json]
    pathfinder  <file.num> --data <data> [--model <name>] [--paths N] [--draws N] [--draws-per-path N] [--max-evals-per-path N] [--seed S] [--save-fit <path.numfit>] [--json]
    predict     <fit.numfit> --newdata <data> [--kind linpred|epred|predict] [--allow-new-levels|--no-allow-new-levels] [--seed S] [--json]
    loo         <fit.numfit> --data <data.json> [--json]
    loo-compare <fit1.numfit> <fit2.numfit>... [--data <data.json>] [--names <a,b,...>] [--loos <loos.json>] [--json]
    priorsense  <fit.numfit> --data <data.json> [--alpha 1.05] [--json]
    sbc         <file.num> --data <data.json> [--model <name>] [--mode prior|posterior] [--posterior] [--primed <bounds.json>] [--sims N] [--chains N] [--warmup N] [--draws N] [--seed S] [--cache-dir <dir>] [--no-cache] [--json]
    audit       <file.num> --data <data.json> [--model <name>] [--receipt] [--ndjson] [--ledger <path.json>] [--json]
    bisect      <file.num> --data <data.json> [--model <name>] [--json]
    import-stan <file.stan> [-o|--out <file.num>] [--model <name>] [--module <name>] [--json]
    mcp         Serve JSON-RPC 2.0 MCP tools over stdio (NDJSON)
```

`<data>` is a JSON, CSV, TSV, or Parquet file.

## Data files

`--data` and `--newdata` choose the format from the file extension:

| Extension | Format |
| :--- | :--- |
| `.csv` | Comma-separated table with a header row |
| `.tsv`, `.tab` | Tab-separated table with a header row |
| `.parquet`, `.pq` | Parquet table |
| `.json` | JSON object |

For any other extension, a file that starts with the bytes `PAR1` is read as Parquet. Everything else is read as JSON.

### JSON

A JSON file holds one object matching the model's declared dimensions and inputs:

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

### CSV, TSV, and Parquet

A table has one row per observation and one column per data input. Column names match the names in the model, and the dimension sizes come from the table:

```csv
school,y
Ash,9.1
Ash,7.4
Birch,4.8
Birch,6.2
```

```sh
numenomics sample schools.num --data schools.csv --save-fit schools.numfit
numenomics predict schools.numfit --newdata new_schools.csv
```

- Text and categorical columns are encoded only for inputs declared `index[Group][Obs]`. Each distinct label gets a zero-based integer, and the same table always gives the same integers.
- Text in a `real`, `positive`, `int`, `bool`, or design-matrix column is an error. Numenomics does not build contrasts, so add indicator columns yourself.
- A design matrix `X: real[Obs, K]` reads one column per predictor, named `X[0]`, `X_0`, or `X.0`.
- Empty tables, duplicate or empty headers, and missing, `NaN`, or infinite values are errors. For missing data, pass a filled value and a `bool` column for `| mi(...)`.
- The fit file stores the labels. `predict` uses the same integers and adds unseen labels at the end. The outcome column can be left out of `--newdata`.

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
numenomics explain schools.num --data schools.json --ablate-pass logquad
```

Prints the reduction in sampling dimensions, the decision of each [compiler pass](/docs/compiler/passes/), certificate digests, and the execution tier.

### Turn off a pass

`--ablate-pass <name>` disables one pass so that you can measure its effect. Repeat the flag to disable several. `explain`, `plan`, `bench`, and `sample` accept it.

| Stage | Names |
| :--- | :--- |
| Affine preprocessing | `affine_peel` |
| Pass 1 | `fp_stabilize` |
| Pass 3 | `hmm` |
| Pass 4 | `logquad`, `dense_gp`, `kronecker_gp`, `dynamic_block`, `markov`, `conjugate` |
| Pass 5 | `thin_qr`, `helmert_collapse`, `partial_center`, `non_center` |
| Evaluation | `hoist_inv_div`, `sparse_rows`, `batched_mv_normal`, `check_elision` |

## `plan`

```sh
numenomics plan schools.num --data schools.json
numenomics plan schools.num --data schools.json --format rewrite-pair
```

Prints the inference plan as JSON without sampling. A Lean 4 program, [`plan_validator`](/docs/compiler/certificates/#inference-plans-inference-planv3), can check the result.

| `--format` | Output | `plan_validator` command |
| :--- | :--- | :--- |
| `plan` (default) | `inference-plan/v3` graph of elimination and sampling steps | `check-plan` |
| `contract` | `contract-program/v3` program with explicit buffers | `check-contract` |
| `rewrite-pair` | Plans before and after the rewrites | `check-rewrite` |

- `--output-contract integral-estimate` (or `--evidence`) adds a step that estimates the model evidence.
- `--contract` and `--rewrite-pair` are short forms of `--format`.
- `explain --plan-json` and `sample --plan-json` print the same `inference-plan/v3` document. `sample --plan-json` does not sample.

## `sample`

```sh
numenomics sample schools.num --data schools.json --chains 4 --warmup 500 --draws 500 --seed 42 --save-fit schools.numfit --json
```

Compiles the model, binds the data, runs Cascade, reconstructs eliminated variables under their original names, and prints posterior summaries and timings.

`--engine` (or its alias `--mode`) selects the inference engine:

| Engine | Method |
| :--- | :--- |
| `cascade` (default) | Cascade, which chooses its sampling kernel for the model |
| `nuts` | No-U-Turn Sampler |
| `pathfinder` | Multi-path Pathfinder approximation |
| `laplace` | Gaussian approximation at the posterior mode |
| `optimize` | Mode of the [reduced posterior](#optimize-laplace-and-pathfinder) |

## `optimize`, `laplace`, and `pathfinder`

```sh
numenomics optimize schools.num --data schools.json
numenomics laplace schools.num --data schools.json --draws 1000 --save-fit laplace.numfit
numenomics pathfinder schools.num --data schools.json --paths 4 --draws 1000 --save-fit pathfinder.numfit
```

These commands give a fast approximation. They run on the reduced model, after the compiler has integrated out the variables it can eliminate. Use `sample` for final results.

- `optimize` finds the mode of the reduced posterior with L-BFGS. By default it maximizes the density on the unconstrained scale. `--no-jacobian` maximizes it on the constrained scale, which gives a penalized maximum-likelihood estimate.
- `optimize` does not optimize eliminated variables. It draws them once from their conditional distribution at the mode, so their values change with `--seed`. In `schools.num`, `mu`, `tau`, and `sigma` are the mode, and each `alpha` is a random draw. To optimize every variable together, turn off elimination with `--ablate-pass` in `sample --engine optimize`.
- `laplace` fits a Gaussian at the mode and draws from it.
- `pathfinder` runs several optimization paths, fits a Gaussian along each, and resamples the draws by importance. It reports `pareto_k`. A value above 0.7 means that the approximation is poor.
- `laplace` and `pathfinder` write `.numfit` files that `predict`, `loo`, and `priorsense` can read.

## `predict`

```sh
numenomics predict fit.numfit --newdata new.json --kind linpred
numenomics predict fit.numfit --newdata new.json --kind epred --json
numenomics predict fit.numfit --newdata new.csv --kind predict --json
```

Computes out-of-sample draws from a saved `.numfit` file. The same three quantities are exposed in R (`posterior_linpred`, `posterior_epred`, `posterior_predict`) and Python (`fit.posterior_linpred`, `fit.posterior_epred`, `fit.posterior_predict`):

| `--kind` | Quantity | Scale and noise |
| :--- | :--- | :--- |
| `linpred` | Linear predictor `η` | Link scale, without observation noise. |
| `epred` | Expected response `E[y \| θ]` | Response scale `g⁻¹(η)`, without observation noise. |
| `predict` | Posterior predictive draws `y_new ~ p(y \| θ)` | Response scale, including observation noise. |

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
numenomics import-stan schools.stan -o schools.num --module demo.schools --model schools
numenomics import-stan schools.stan --json
```

Translates supported Stan and `brms` `.stan` models into canonical `.num` source without C++ or `stanc`. `-o` (or `--out`) names the output file. Without it, the source goes to stdout. `--json` prints a JSON document.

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

Times gradient evaluations for the original and the compiled model, and prints a receipt:

```text
numenomics speedup receipt
model       schools (2b66d7273640)
dims        11 -> 3  (72.73% reduced)
before        0.754 us/grad  (optimize=0, 11d)
after         0.520 us/grad  (optimize=6, 3d)
  1.45x faster (wall median, 1000 iters)
parity PASS (max_diff 2.8e-14)   certs 1 VERIFIED   hardware linux-x86_64
reproduce: numenomics bench schools.num --data schools.json --iters 1000 --card
```

- `before` and `after` are median times per gradient, in microseconds. They depend on your hardware.
- `max_diff` is the largest difference from the reference interpreter.
- `certs` is the number of certificates replayed.

- `--card` prints the terminal receipt.
- `--svg <path>` writes a standalone SVG receipt.
- `--json` prints the raw JSON payload.
