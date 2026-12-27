---
title: Certificates & Lean 4
description: "Untrusted optimizer, 4 Lean 4 verified rewrite theorems, 2-tier slean/Lean 4 CI cadence, 25-word Tono binary proof certificates, Anneal verification receipts (--ndjson), Couplet assumption ledgers, Mermaid rewrite graphs, and the zero-unsafe PPL v2 invariant."
---

Numenomics flips the usual compiler trust boundary: **the optimizer is untrusted and certificate-emitting**. Every exact rewrite carries a `RewriteCertificate` bound by SHA-256 to its payload, checked deterministically by the small verifier in `numenomics-cert`.

## One Semantic Theorem (`SoundRewrite` in Lean 4)

In `pudding/lean/src/NumenomicsPPL/`, every exact rewrite instantiates one measure-theoretic interface:

```lean
structure SoundRewrite (μ : Measure X) where
  ν : Measure Y
  K : Kernel Y X
  markov : IsMarkovKernel K
  sound  : ν.bind K = μ
```

- Composition is associativity of `bind`.
- `IsMarkovKernel K` guarantees the normalizing constant (model evidence) is preserved exactly.
- Reconstruction draws back onto the original constrained variables via `K`.

## Four Lean 4 Verified Rewrite Theorems

Every pass that modifies a `Density<Constrained>` emits a `RewriteCertificate` verified by `numenomics-cert::verify_certificate` and grounded in a Lean 4 theorem under `pudding/lean/src/NumenomicsPPL/`:

| Pass | Rule ID | Lean 4 Module | Theorem | Rewrite |
| :--- | :--- | :--- | :--- | :--- |
| Pass 3 | `hmm.forward_marginal` | `HmmMarginal.lean` | `NumenomicsPPL.hmm_marginal_sound` | Exact HMM forward discrete marginalization with FFBS reconstruction |
| Pass 4 | `logquad.block_diag_eliminate` | `LogQuad.lean` | `NumenomicsPPL.logQuad_blockDiag_sound` | 1D block-diagonal Gaussian elimination with Tono precision proof |
| Pass 4 | `logquad.block_diag_mv_eliminate` | `LogQuadMv.lean` | `NumenomicsPPL.logQuad_blockDiag_mv_sound` | Multivariate `BlockDiag(k)` varying-slopes Gaussian elimination |
| Pass 5 | `non_center_chart` | `NonCenter.lean` | `NumenomicsPPL.nonCenter_sound` | Automatic hierarchical Gaussian non-centering (`alpha = mu + tau * alpha_z`) |

## Evidence Tiers

```rust
enum Evidence {
    Proved { theorem, witness }, // Discharged by Lean 4 + replayed by numenomics-cert
    Tested { suite },            // Differential & analytic audit; refused under --certified
    Assumed { by },              // e.g. stan-import before independent discharge
}
```

## The 25-Word Tono Binary Proof Certificate

For Pass 4 `LogQuad` / `BlockDiag` elimination, `numenomics-cert::tono` emits a canonical **25-word `i64` Tono certificate** (`emit_block_diag_precision_cert`) proving strict positivity of the collapsed block precision:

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
| `23..25` | `OP_ASSERT_GOAL` → verifies `fact 5` entails the target goal |

`replay_tono_cert(cert, &spec)` validates the entire certificate in `O(nodes)` time with zero search. Any header mismatch, truncation, trailing word, negative Farkas weight, integer overflow, or unsound premise is deterministically rejected with a `TonoError`.

## Two-Tier Lean 4 CI Cadence (`slean` PR / Lean 4 `main`)

`pudding/.github/workflows/verify-ppl.yml` splits formal verification into two CI tiers to keep pull requests fast without sacrificing authoritative Lean 4 checking:

| Event | Job | Toolchain | Verification |
| :--- | :--- | :--- | :--- |
| **`pull_request`** | `slean-pr` | **`vjeux/slean`** (pure-Rust Lean 4, matching `lean/lean-toolchain` with automatic fallback to stock `leanprover/lean4` if unavailable or rate-limited) | Restores `slean-build-ppl-*` cache, runs `lake build NumenomicsPPL`, and enforces 0 `sorry`/`admit`. |
| **`push` (`main`) / `workflow_dispatch`** | `lean-main` | Authoritative **`leanprover/lean4`** (`lean/lean-toolchain`) | Runs `lake build NumenomicsPPL`, enforces 0 `sorry`/`admit`, and runs `#print axioms` asserting all 4 core soundness theorems depend strictly on `propext`, `Classical.choice`, and `Quot.sound` (zero `sorryAx` or custom axioms). |

## Independent Verification Layers

1. **Per-compile replay (`numenomics-cert`)**: Verifies SHA-256 certificate digests and structural preconditions across all four theorem families on every compile.
2. **Lean 4 replay (`pudding`)**: Discharges universal rewrite rules (`SoundRewrite`) and finite-precision leaf bounds (`FloatLib` / `bv_decide` / `grind`).
3. **Differential oracle (`numenomics-ref`)**: Zero-shared-kernel Reference Interpreter checked by `numenomics audit` and `numenomics bisect` (`AUDIT_TOL = 1e-10`).
4. **Honest `--certified` boundary**: Certifies that the compiled program evaluates the denoted measure up to the listed leaf floating-point contracts (currently targeting **x86-64 Linux**; other platforms are labeled `Tested`). It makes no false claim about MCMC convergence or model adequacy.

## Anneal Verification Receipts (`numenomics-receipt/v1`)

`numenomics audit --receipt` (and MCP `num_audit`) emits a tamper-evident JSON verification receipt sealed with a canonical FIPS 180-4 SHA-256 digest (`receipt_digest`):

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

- `proven` records every replayed Pass 3, Pass 4 (`1D` and `BlockDiag(k)`), and Pass 5 rewrite certificate.
- `assumed` surfaces any rewrite carrying `Evidence::Assumed { by }` rather than silently treating it as proved.
- `receipt_digest` hashes the canonical encoding of `schema_version`, `model_name`, `model_hash`, `proven`, `assumed`, `all_certificates_verified`, and `max_diff`.

### Streaming Receipts (`--ndjson`)

For Tenet-style streaming consumption in CI logs and agents, pass `--ndjson` to `numenomics audit` (or `ndjson: true` to MCP `num_audit`) to emit newline-delimited JSON with a receipt header line followed by per-entry verification records:

```bash
numenomics audit schools.num --data data.json --ndjson
```

## Couplet Assumption Ledger (`numenomics-ledger/v1`)

Passing `--ledger <path.json>` reconciles the audit receipt against a persistent `numenomics.ledger.json` file to catch silent drift across revisions:

```bash
numenomics audit schools.num --data data.json --ledger numenomics.ledger.json --json
```

| `ledger_status` | Meaning |
| :--- | :--- |
| `NEW` | First time this model or assumption key is recorded in the ledger. |
| `ACCEPTED` | Key matches the recorded `model_hash` with no drift. |
| `REVISED` | `model_hash` changed since the ledger was last saved (updated on writeback). |

Entries are scoped per model (`<model>:<key>` or `<model>:model_hash` when `assumed` is empty), so a single ledger file can track an entire repository of `.num` models.

## Mermaid Rewrite Graph Export (`explain --mermaid`)

`numenomics explain <file.num> [--data <data.json>] --mermaid` (and the `mermaid` field of `explain --json` / MCP `num_explain`) renders a `flowchart LR` trace of the compiled rewrite pipeline from `Model (orig_dim coords)` through each fired Pass 3–6 step (with theorem name and short certificate digest) to `ReducedPosterior (reduced_dim coords)` and `Reconstruction Kernel K(q, seed)`.

```bash
numenomics explain schools.num --data data.json --mermaid
```

## Zero-`unsafe` PPL v2 Invariant

The `gate9_zero_unsafe_across_all_ppl_v2_crates` regression gate enforces **zero** `unsafe {`, `unsafe fn`, `unsafe impl`, or `unsafe trait` occurrences across `src/**/*.rs` in all nine PPL v2 crates (`numenomics-model`, `numenomics-syntax`, `numenomics-ref`, `numenomics-cert`, `numenomics-passes`, `numenomics-lower`, `numenomics-stan-import`, `numenomics-lsp`, `numenomics-cli`) plus `bindings/numenomics-wasm/src/ppl.rs`.
