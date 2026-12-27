---
title: Pass 0–6 Stack
description: The fixed, explainable compiler pipeline from ModelGraph v2 through sufficient stats, LogQuad elimination, non-centering, and bijectors.
---

Numenomics compiles through a **fixed, predictable pass stack** over the three-level typed IR (`Model → Density<Frame> → Program`). Cost models choose *within* a pass—never via unpredictable global equality saturation.

## The Fixed Pass Pipeline

| Pass | Transformation | Basis |
| :---: | :--- | :--- |
| **Pass 0** | Dim, stage, support, plate, and `N30` guard validation; shape-independent CSE | By construction |
| **Pass 1** | `Set`-dimension symmetry folding; plate factorization | By construction (typing) |
| **Pass 2** | Data-stage evaluation, unique-row and `sufficient_stats` reduction (`Obs → School`) | By construction, cost-gated |
| **Pass 3** | Finite-discrete elimination (`Table` + `Seq` → exact HMM forward-backward) | By construction, treewidth-gated |
| **Pass 4** | Unified `LogQuad` elimination + solver selection (`BlockDiag` / Schur / Woodbury / Kalman / Cholesky) | Certified (`tono_cert`, 25 words) |
| **Pass 5** | Automatic non-centering chart `x = μ + σ^α · v` for *surviving* location-scale latents | Edge by construction; `α` fitted at runtime |
| **Pass 6** | Support bijectors (`Density<Constrained> → Density<Unconstrained>`), applied **exactly once** | By construction |
| **Pass 7** | Reverse-mode AD, plate batching, fused kernels (MLP/GEMM), SIMD dispatch into `Program` | Certified lowering |

> **Key rule:** Eliminate *before* reparameterizing. Pass 5 never non-centers a latent block that Pass 4 already eliminated analytically.

## Unified `LogQuad` Normal Form

Regression, hierarchical random effects, Gaussian processes, ICAR, and Kalman models all normalize into a single factor kind:

```text
LogQuad { block, P: LinOp, b, c }
```

With composable `LinOp` algebra:

```text
LinOp ::= Diag | Dense | Sparse | LowRank(U, D) | Kron | BlockDiag(dim, LinOp)
        | Kernel(k, x) | StateSpace(Seq) | Sum | Scale | Congruence(Aᵀ·A)
```

Positive definiteness follows algebraically from closure (`Sum`, `Congruence`, positive `Diag`) rather than probing a single point at the origin.

## Transparent `explain()` Output

Every pass records whether it **FIRED**, **SKIPPED**, or was **REFUSED**, with source spans and certificate digests:

```text
$ numenomics explain schools.num --data schools.json

  10,003 → 3 sampling dimensions  (99.97% reduced)
  [pass 2] sufficient_stats   FIRED   (Obs=50,000 → School=10,000 sufficient stats at data load)
  [pass 4] logquad.eliminate  FIRED   (alpha[School], solver=BlockDiag, tono_cert=25 words)
  [pass 5] non_center_chart   SKIPPED (alpha already eliminated)
  [pass 6] bijectors          FIRED   (tau: Exp, sigma: Exp)
  Execution: CPU · f64 · static batched reverse-AD · conditional reconstruction K enabled
```

Pass `--optimize <0..7>` to inspect any prefix of the stack, or run `numenomics bisect` to binary-search `optimize=0..6` against the zero-shared-kernel Reference Interpreter (`numenomics-ref`).

## Compile-Time vs. Cascade Runtime

Compile-time passes remove exact algebraic structure; **Cascade** remains essential for:

- Fitting partial non-centering exponents `α`, mass matrices, and step sizes.
- Discovering likelihood-induced funnels invisible in the prior graph.
- Handling `potential(...) += ...` escape hatches and black-box kernels.
- Navigating multimodal basins and heavy tails.
