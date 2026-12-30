---
title: Certificates & Lean 4
description: Untrusted optimizer, Lean 4 SoundRewrite theorems, 25-word Tono certificates, verification receipts, assumption ledgers, and zero-unsafe PPL crates.
---

The optimizer is untrusted. Every exact rewrite emits a `RewriteCertificate` bound by SHA-256 to its payload and checked deterministically by `numenomics-cert`.

## `SoundRewrite` in Lean 4

In `pudding/lean/src/NumenomicsPPL/`, every exact rewrite instantiates one measure-theoretic interface:

```lean
structure SoundRewrite (μ : Measure X) where
  ν : Measure Y
  K : Kernel Y X
  markov : IsMarkovKernel K
  sound  : ν.bind K = μ
```

- Pass composition is associativity of `bind`.
- `IsMarkovKernel K` preserves the normalizing constant (model evidence).
- `K` draws reconstructed constrained values from reduced draws.

## Verified rewrite theorems

Every pass that rewrites `Density<Constrained>` emits a `RewriteCertificate` checked by `numenomics-cert::verify_certificate` and grounded in a Lean 4 theorem under `pudding/lean/src/NumenomicsPPL/`:

| Pass | Rewrite | Rule ID | Lean 4 module and theorem |
| :--- | :--- | :--- | :--- |
| Pass 1 | Floating-point expression stabilization (overflow- and cancellation-safe identities) | `fp_stabilize` | `FpRewrite.lean`<br>`NumenomicsPPL.soundRewrite_expr_congr` |
| Pass 3 | Exact HMM forward discrete marginalization with FFBS reconstruction | `hmm.forward_marginal` | `HmmMarginal.lean`<br>`NumenomicsPPL.hmm_marginal_sound` |
| Pass 4 | 1D block-diagonal Gaussian elimination with Tono precision proof | `logquad.block_diag_eliminate` | `LogQuad.lean`<br>`NumenomicsPPL.logQuad_blockDiag_sound` |
| Pass 4 | Multivariate `BlockDiag(k)` varying-slopes Gaussian elimination | `logquad.block_diag_mv_eliminate` | `LogQuadMv.lean`<br>`NumenomicsPPL.logQuad_blockDiag_mv_sound` |
| Pass 4 | 1D non-centered (`z ~ normal(0, 1)`) block-diagonal Gaussian elimination | `logquad.non_centered_block_diag_eliminate` | `LogQuadNonCentered.lean`<br>`NumenomicsPPL.logQuad_nonCentered_blockDiag_sound` |
| Pass 4 | Multivariate `BlockDiag(k)` non-centered Gaussian elimination | `logquad.non_centered_block_diag_mv_eliminate` | `LogQuadNonCentered.lean`<br>`NumenomicsPPL.logQuad_nonCentered_blockDiag_mv_sound` |
| Pass 4 | 1D multi-observation affine-Gaussian elimination with `Stage::Data` `\| mi(mask)` missingness | `logquad.multi_obs_block_diag_eliminate` | `LogQuadMultiObsMasked.lean`<br>`NumenomicsPPL.logQuad_multiObsMasked_blockDiag_sound` |
| Pass 5 | Hierarchical Gaussian non-centering (`alpha = mu + tau * alpha_z`) | `non_center_chart` | `NonCenter.lean`<br>`NumenomicsPPL.nonCenter_sound` |

## Evidence tiers

```rust
enum Evidence {
    Proved { theorem, witness }, // Discharged by Lean 4 + replayed by numenomics-cert
    Tested { suite },            // Differential & analytic audit; refused under --certified
    Assumed { by },              // e.g. stan-import before independent discharge
}
```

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

`pudding/.github/workflows/verify-ppl.yml` splits proof checking across pull requests and `main`:

| Event | Job | Toolchain | Checks |
| :--- | :--- | :--- | :--- |
| `pull_request` | `slean-pr` | `vjeux/slean` matching `lean/lean-toolchain` (falls back to `leanprover/lean4` if unavailable or rate-limited) | Restores `slean-build-ppl-*` cache, runs `lake build NumenomicsPPL`, checks zero `sorry`/`admit`. |
| `push` (`main`) / `workflow_dispatch` | `lean-main` | `leanprover/lean4` (`lean/lean-toolchain`) | Runs `lake build NumenomicsPPL`, checks zero `sorry`/`admit`, and runs `#print axioms` via `NumenomicsPPL.Audit` asserting all 8 certified rewrite rules depend only on `propext`, `Classical.choice`, and `Quot.sound`. |

## Verification layers

1. Per-compile replay (`numenomics-cert`): Checks SHA-256 certificate digests and preconditions for all 8 certified rewrite rules on every compile.
2. Lean 4 replay (`pudding`): Proves the rewrite rules (`SoundRewrite`) and finite-precision leaf bounds (`FloatLib` / `bv_decide` / `grind`).
3. Differential oracle (`numenomics-ref`): Independent reference interpreter sharing no kernels with the optimizer, checked by `numenomics audit` and `numenomics bisect` (`AUDIT_TOL = 1e-10`).
4. `--certified` scope: Certifies that the compiled program evaluates the denoted measure within the listed leaf floating-point contracts on x86-64 Linux (other platforms are labeled `Tested`). It does not certify MCMC convergence or model fit.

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

- `proven` lists every replayed Pass 1 (`fp_stabilize`), Pass 3, Pass 4 (1D, multivariate `BlockDiag(k)`, non-centered, and multi-observation masked), and Pass 5 certificate.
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

`numenomics explain <file.num> [--data <data.json>] --mermaid` (and the `mermaid` field of `explain --json` / MCP `num_explain`) outputs a `flowchart LR` graph from `Model (orig_dim coords)` through each fired Pass 3–6 step to `ReducedPosterior (reduced_dim coords)` and `Reconstruction Kernel K(q, seed)`:

```bash
numenomics explain schools.num --data data.json --mermaid
```

## Zero-`unsafe` PPL invariant

`ppl_crates_contain_no_unsafe` fails CI if `unsafe {`, `unsafe fn`, `unsafe impl`, or `unsafe trait` appears under `src/**/*.rs` in any of the nine PPL crates (`numenomics-model`, `numenomics-syntax`, `numenomics-ref`, `numenomics-cert`, `numenomics-passes`, `numenomics-lower`, `numenomics-stan-import`, `numenomics-lsp`, `numenomics-cli`) or `bindings/numenomics-wasm/src/ppl.rs`.
