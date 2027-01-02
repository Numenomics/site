---
title: Certificates & Lean 4
description: The 20 certified rewrite rules and their Lean 4 theorems, inference plans, plan_validator, verification receipts, and assumption ledgers.
---

The optimizer is untrusted. Every compiler rewrite emits a `RewriteCertificate` bound by SHA-256 to its payload and checked deterministically by `numenomics-cert`. Each certificate names a Lean 4 theorem. For most rules, that theorem covers the whole rewrite. For four, it covers [one part of the calculation](#what-each-theorem-proves).

See the [plan validator and trusted computing base](/docs/compiler/proof-reference/#plan-validator-tcb) or inspect [certificate replay](/docs/compiler/decision-graphs/#node=c_replay_provenance).

## `SoundRewrite` in Lean 4

`SoundRewrite` states that a rewrite preserves the original measure `μ`. Drawing from the reduced measure `ν` and then from the reconstruction kernel `K` gives `μ` again:

```lean
structure SoundRewrite (μ : Measure X) (ν : Measure Y) (K : Kernel Y X) : Prop where
  markov : IsMarkovKernel K
  sound  : ν.bind K = μ
```

- Pass composition is associativity of `bind`.
- `IsMarkovKernel K` preserves the normalizing constant (model evidence).
- `K` draws reconstructed constrained values from reduced draws.

## Verified rewrite theorems

`numenomics-cert` defines 20 certified rewrite rules, and each names a Lean 4 theorem in `Numenomics/pudding`. The compiler applies 18 of them and emits a `RewriteCertificate` that `verify_certificate` checks. Cascade applies the other two while it samples.

### Compiler rules

| Pass | Rewrite | Rule ID | Lean 4 module and theorem |
| :--- | :--- | :--- | :--- |
| Pass 1 | Floating-point expression stabilization (overflow- and cancellation-safe identities) | `fp_stabilize` | `FpRewrite.lean`<br>`NumenomicsPPL.soundRewrite_expr_congr` |
| Pass 3 | Exact HMM forward discrete marginalization with FFBS reconstruction | `hmm.forward_marginal` | `HmmMarginal.lean`<br>`NumenomicsPPL.hmm_marginal_sound` |
| Pass 4 | 1D block-diagonal Gaussian elimination with Tono precision proof | `logquad.block_diag_eliminate` | `LogQuad.lean`<br>`NumenomicsPPL.logQuad_blockDiag_sound` |
| Pass 4 | Multivariate `BlockDiag(k)` varying-slopes Gaussian elimination | `logquad.block_diag_mv_eliminate` | `LogQuadMv.lean`<br>`NumenomicsPPL.logQuad_blockDiag_mv_sound` |
| Pass 4 | 1D non-centered (`z ~ normal(0, 1)`) block-diagonal Gaussian elimination | `logquad.non_centered_block_diag_eliminate` | `LogQuadNonCentered.lean`<br>`NumenomicsPPL.logQuad_nonCentered_blockDiag_sound` |
| Pass 4 | Multivariate `BlockDiag(k)` non-centered Gaussian elimination | `logquad.non_centered_block_diag_mv_eliminate` | `LogQuadNonCentered.lean`<br>`NumenomicsPPL.logQuad_nonCentered_blockDiag_mv_sound` |
| Pass 4 | 1D multi-observation affine-Gaussian elimination with `Stage::Data` `\| mi(mask)` missingness | `logquad.multi_obs_block_diag_eliminate` | `LogQuadMultiObsMasked.lean`<br>`NumenomicsPPL.logQuad_multiObsMasked_blockDiag_sound` |
| Pass 4 | Gaussian process with an RBF kernel and normal noise | `pass4.dense_gp_marginal` | `DenseGp.lean`<br>`NumenomicsPPL.denseGp_sound` |
| Pass 4 | Gaussian process on a two-dimensional grid | `pass4.kronecker_gp_marginal` | `KroneckerGpV010.lean`<br>`NumenomicsPPL.kron_add_noise_quadForm` |
| Pass 4 | Sparse Gaussian blocks and Gaussian Markov chains | `pass4.dynamic_block_marginal` | `DynamicBlock.lean`<br>`Cascade.Transforms.DynamicBlock.dynamicBlock_logMarginal_deriv` |
| Pass 4 | Beta-binomial conjugacy | `pass4.conjugate_beta_binomial` | `V010StructuralPasses.lean`<br>`NumenomicsPPL.betaBinom_plate_fiberwise_sound` |
| Pass 4 | Gamma-Poisson conjugacy | `pass4.conjugate_gamma_poisson` | `V010StructuralPasses.lean`<br>`NumenomicsPPL.gammaPoisson_prod_fiberwise_sound` |
| Pass 4 | Dirichlet-multinomial conjugacy | `pass4.conjugate_dirichlet_multinomial` | `V010StructuralPasses.lean`<br>`NumenomicsPPL.dirichletMultinom_logDensity_factorization` |
| Pass 5 | Orthogonal basis for regression coefficients | `pass5.thin_qr` | `V010StructuralPasses.lean`<br>`NumenomicsPPL.thinQR_soundRewrite` |
| Pass 5 | Collapse of an intercept and a group mean | `pass5.helmert_intercept_collapse` | `V010StructuralPasses.lean`<br>`NumenomicsPPL.helmert_interceptMean_collapse_fiberwise` |
| Pass 5 | Zero-mean contrast collapse for `u - mean(u)` | `pass5.helmert_zero_mean` | `V010StructuralPasses.lean`<br>`NumenomicsPPL.helmert_isoGaussian_factorization` |
| Pass 5 | Partial centering with one exponent per group | `pass5.partial_center` | `V010StructuralPasses.lean`<br>`NumenomicsPPL.partialCenter_hierarchical_sound` |
| Pass 5 | Hierarchical Gaussian non-centering (`alpha = mu + tau * alpha_z`) | `non_center_chart` | `NonCenter.lean`<br>`NumenomicsPPL.nonCenter_sound` |

`pass5.thin_qr` and `pass5.partial_center` can run only [when you supply data](/docs/compiler/passes/#pass-5-reparameterization). This holds for the CLI, Python, R, Julia, MCP, WebAssembly, and Rust.

### Cascade rules

| Change of variables | Rule ID | Lean 4 module and theorem |
| :--- | :--- | :--- |
| Sparse Gaussian whitening | `transport.sparse_gaussian` | `SparseGaussian.lean`<br>`Cascade.Transforms.SparseGaussian.map_backSolve_joint` |
| Guarded transport for BYM2 spatial models | `transport.guarded_bym2` | `GuardedTransport.lean`<br>`Cascade.Transforms.GuardedTransport.map_guardedSemi_joint` |

### What each theorem proves

| Scope | Rules |
| :--- | :--- |
| Full `SoundRewrite`, including reconstruction | The other 14 compiler rules, subject to the trusted steps below |
| Change of variables that preserves the joint measure | `transport.sparse_gaussian`, `transport.guarded_bym2` |
| One part of the calculation | `pass4.kronecker_gp_marginal`, `pass4.dynamic_block_marginal`, `pass4.conjugate_dirichlet_multinomial`, `pass5.helmert_zero_mean` |

The four partial theorems prove these identities:

- `kron_add_noise_quadForm`: the quadratic form in the Gaussian density on the grid.
- `dynamicBlock_logMarginal_deriv`: the derivative of the log marginal density.
- `dirichletMultinom_logDensity_factorization`: the factorization of the log density.
- `helmert_isoGaussian_factorization`: the orthogonal factorization of an isotropic normal prior into an independent group mean and zero-sum Helmert contrasts.

For these rules, the step from the identity to the full rewrite, including reconstruction, is trusted. Only the Dirichlet-multinomial certificate marks this step with a tag. `numenomics audit` tests the compiled result of every rule numerically.

### Trusted steps

Some conjugate rewrites include a step that Lean does not prove. The certificate adds a `+trusted:` suffix to the theorem name and names that step:

| Rule | Proved in Lean | Trusted step |
| :--- | :--- | :--- |
| `pass4.conjugate_beta_binomial` | One binomial observation per probability | `binomial_product_aggregation`, for several observations per probability |
| `pass4.conjugate_gamma_poisson` | A single rate | `plate_fiberwise_composition`, for rates in a plate |
| `pass4.conjugate_dirichlet_multinomial` | Factorization of the log density | `simplex_fiberwise_composition`, always |

## Evidence tiers

```rust
enum Evidence {
    Proved { theorem, witness_hash }, // Lean 4 theorem + certificate replayed by numenomics-cert
    Tested { suite },                // Differential and analytic tests
    Assumed { by },                  // e.g. stan-import before independent discharge
}
```

## Inference plans (`inference-plan/v3`)

`numenomics plan` writes the full inference plan as JSON: the target, each elimination, the sampler, and the outputs. `explain --plan-json` and `sample --plan-json` write the same document. None of them sample.

```bash
numenomics plan schools.num --data schools.json > plan.json
```

```json
{
  "schema": "inference-plan/v3",
  "nodes": [
    { "op": "Target", "name": "schools", "dim": 11, "norm": "ExactNorm" },
    { "op": "Eliminate", "measure": 0, "kept_dim": 3, "pass": "LogQuad", "...": "..." },
    { "op": "Sample", "measure": 1, "n_chains": 4, "kernel": "AdaptiveWalnuts" }
  ],
  "outputs": [2],
  "schedule": { "status": "UNVALIDATED", "certificates_verified": 1, "...": "..." }
}
```

`status` stays `UNVALIDATED` because the CLI does not run Lean. To validate a plan, use `plan_validator`, a Lean 4 program in `Numenomics/pudding`. It returns a receipt with the status `ACCEPTED` or `REJECTED`.

| Command | Input |
| :--- | :--- |
| `check-plan` | `inference-plan/v3`, from `--format plan` |
| `check-contract` | `contract-program/v3`, from `--format contract` |
| `check-rewrite` | Plans before and after the rewrites, from `--format rewrite-pair` |

### Comparing Rust with Lean

`DiffRef.lean` contains reference checkers for structural rewrites, normalization rules, sampler choices, and the WALNUTS kernel. Lean proves that each checker accepts exactly the cases its specification allows. CI runs the Rust checks on many cases and compares every answer with the Lean checker.

This tests that Rust and Lean agree. It is not a proof that the Rust code is correct.

## 25-word Tono binary proof certificate

For Pass 4 `LogQuad` / `BlockDiag` elimination, `numenomics-cert::tono` emits a 25-word `i64` Tono certificate (`emit_block_diag_precision_cert`) proving strict positivity of the collapsed block precision:

```text
tau > 0, sigma > 0, n_g >= 0  |-  1/tau^2 + n_g/sigma^2 > 0
```

| Words | Content |
| :--- | :--- |
| `0..4` | Header: `TONO_MAGIC`, `TONO_VERSION`, `num_vars = 5`, `num_nodes = 7` |
| `4..10` | `OP_ASSUME` premises: `fact 0: tau > 0`, `fact 1: sigma > 0`, `fact 2: n_g >= 0` |
| `10..13` | `OP_POS_INV_SQ` → `fact 3: 1/tau^2 > 0` |
| `13..17` | `OP_NONNEG_DIV_SQ` → `fact 4: n_g/sigma^2 >= 0` |
| `17..23` | `OP_FARKAS_COMBINE` → `fact 5: 1 * fact_3 + 1 * fact_4 > 0` |
| `23..25` | `OP_ASSERT_GOAL` → checks that `fact 5` entails the target goal |

`replay_tono_cert(cert, &spec)` checks the certificate in `O(nodes)` time without search. Header mismatches, truncation, trailing words, negative Farkas weights, integer overflow, and invalid premises fail with `TonoError`.

## Two-tier Lean 4 CI (`slean` and `lean4`)

The library contains 5,024 audited Lean 4 declarations at [`Numenomics/pudding@8c71b251`](https://github.com/Numenomics/pudding/tree/8c71b251326b3822e9315233c6a683b9f505a550). They depend only on Lean's three standard axioms: `propext`, `Classical.choice`, and `Quot.sound`.

`pudding/.github/workflows/verify-ppl.yml` splits proof checking across pull requests and `main`:

| Event | Job | Toolchain | Checks |
| :--- | :--- | :--- | :--- |
| `pull_request` | `slean-pr` | `vjeux/slean` matching `lean/lean-toolchain` (falls back to `leanprover/lean4` if unavailable or rate-limited) | Restores the `slean-build-ppl-*` cache, then runs the checks below. |
| `push` (`main`) / `workflow_dispatch` | `lean-main` | `leanprover/lean4` (`lean/lean-toolchain`) | Runs the checks below. |

Both jobs:

- Build `NumenomicsPPL`, `NumenomicsPlan`, and `plan_validator`.
- Run `plan_validator` on its test plans.
- Reject any `sorry` or `admit`.
- Print the axioms of the audited theorems and reject any other than the three standard ones.

## Verification layers

1. Per-compile replay (`numenomics-cert`): Checks the SHA-256 digest and preconditions of every certificate on every compile.
2. Lean 4 replay (`pudding`): Proves the theorem named by each rule, within [the scope listed above](#what-each-theorem-proves), and finite-precision leaf bounds (`FloatLib`).
3. Differential oracle (`numenomics-ref`): Independent reference interpreter sharing no kernels with the optimizer, checked by `numenomics audit` and `numenomics bisect` (`AUDIT_TOL = 1e-10`).

These layers check the rewrites and the compiled log density. They do not certify MCMC convergence or model fit.

## Independent auditability

- [Lean 4 proofs and trusted computing base (`TRUSTED.md`)](https://github.com/Numenomics/pudding/blob/main/TRUSTED.md): Axiom inventory, proof architecture, and independent verification instructions in `Numenomics/pudding`.
- [BridgeStan parity receipts (`parity_receipts.json`)](https://github.com/Numenomics/apin/blob/main/models/num/parity_receipts.json): Recorded numerical parity checks between `.num` models and BridgeStan references in `Numenomics/apin`.

## Verification receipts (`numenomics-receipt/v1`)

`numenomics audit --receipt` (and MCP `num_audit`) writes a JSON receipt sealed with a canonical FIPS 180-4 SHA-256 digest (`receipt_digest`):

```bash
numenomics audit schools.num --data data.json --receipt --json
```

```json
{
  "schema_version": "numenomics-receipt/v1",
  "model_name": "schools",
  "model_hash": "<64-char sha256 hex>",
  "proven": [
    {
      "pass": 4,
      "rule": "logquad.block_diag_eliminate",
      "theorem": "NumenomicsPPL.logQuad_blockDiag_sound",
      "cert_digest": "<64-char sha256 hex>"
    }
  ],
  "assumed": [],
  "all_certificates_verified": true,
  "max_diff": 0.0,
  "receipt_digest": "<64-char sha256 hex>"
}
```

- `proven` lists every replayed Pass 1 (`fp_stabilize`), Pass 3, Pass 4, and Pass 5 certificate.
- `assumed` lists any rewrite carrying `Evidence::Assumed { by }`.
- `receipt_digest` hashes the canonical encoding of `schema_version`, `model_name`, `model_hash`, `proven`, `assumed`, `all_certificates_verified`, and `max_diff`.

Pass `--ndjson` to `numenomics audit` (or `ndjson: true` to MCP `num_audit`) to stream newline-delimited JSON with a header line followed by per-entry records:

```bash
numenomics audit schools.num --data data.json --ndjson
```

## Assumption ledger (`numenomics-ledger/v1`)

Pass `--ledger <path.json>` to reconcile a receipt against a persistent `numenomics.ledger.json` file and detect changes across revisions:

```bash
numenomics audit schools.num --data data.json --ledger numenomics.ledger.json --json
```

| `ledger_status` | Meaning |
| :--- | :--- |
| `NEW` | First time this model or assumption key is recorded in the ledger. |
| `ACCEPTED` | Key matches the recorded `model_hash`. |
| `REVISED` | `model_hash` changed since the previous write; updated on writeback. |

Entries are scoped per model (`<model>:<key>`, or `<model>:model_hash` when `assumed` is empty), so one ledger file can track an entire repository.

## Rewrite graph export (`explain --mermaid`)

`numenomics explain <file.num> [--data <data.json|csv|tsv|parquet>] --mermaid` (and the `mermaid` field of `explain --json` / MCP `num_explain`) outputs a `flowchart LR` graph from `Model (orig_dim coords)` through each fired Pass 3–6 step to `ReducedPosterior (reduced_dim coords)` and `Reconstruction Kernel K(q, seed)`:

```bash
numenomics explain schools.num --data data.json --mermaid
```

## Zero-`unsafe` PPL invariant

`ppl_crates_contain_no_unsafe` fails CI if `unsafe {`, `unsafe fn`, `unsafe impl`, or `unsafe trait` appears under `src/**/*.rs` in any of the nine PPL crates (`numenomics-model`, `numenomics-syntax`, `numenomics-ref`, `numenomics-cert`, `numenomics-passes`, `numenomics-lower`, `numenomics-stan-import`, `numenomics-lsp`, `numenomics-cli`) or `bindings/numenomics-wasm/src/ppl.rs`.
