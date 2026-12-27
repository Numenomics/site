---
title: Certificates & Lean 4
description: Untrusted optimizer, 25-word Tono binary proof certificates, SoundRewrite Lean 4 replay in pudding, and the --certified boundary.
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

## Independent Verification Layers

1. **Per-compile replay (`numenomics-cert`)**: Verifies SHA-256 certificate digests and structural preconditions on every compile.
2. **Lean 4 replay (`pudding`)**: Discharges universal rewrite rules (`SoundRewrite`) and finite-precision leaf bounds (`FloatLib` / `bv_decide` / `grind`).
3. **Differential oracle (`numenomics-ref`)**: Zero-shared-kernel Reference Interpreter checked by `numenomics audit` and `numenomics bisect` (`AUDIT_TOL = 1e-10`).
4. **Honest `--certified` boundary**: Certifies that the compiled program evaluates the denoted measure up to the listed leaf floating-point contracts (currently targeting **x86-64 Linux**; other platforms are labeled `Tested`). It makes no false claim about MCMC convergence or model adequacy.
