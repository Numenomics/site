---
title: Pass 0–6 Stack
description: The fixed, explainable compiler pipeline from ModelGraph v2 through sufficient stats, HMM marginalization, LogQuad elimination, non-centering, typed bijectors, and verification.
---

Numenomics compiles through a **fixed, predictable pass stack** over the three-level typed IR (`Model → Density<Frame> → Program`). Cost models choose *within* a pass—never via unpredictable global equality saturation.

## The Fixed Pass Pipeline

| Pass | Transformation | Basis |
| :---: | :--- | :--- |
| **Pass 0** | Dim, stage, support, plate checker, and generalized multi-lag Lyren `N30` sequence guards (`t >= k`); shape-independent CSE | By construction |
| **Pass 1–2** | `Set`-dimension symmetry folding, data-stage evaluation, and sufficient statistics collapse (`normal` iid observations → `LogQuad`) | By construction, cost-gated |
| **Pass 3** | Exact forward-algorithm discrete marginalization (`hmm.forward_marginal`) with FFBS reconstruction for `Finite(dim)` latents | Certified (Lean 4 `HmmMarginal.lean`) |
| **Pass 4** | Unified `LogQuad` / `BlockDiag` Gaussian marginalization (`10,003 → 3 → 10,003`) with explicit GDSEM/DFLVM latent-to-scale coupling guard | Certified (25-word Tono Farkas cert + Lean 4 `LogQuad.lean`) |
| **Pass 5** | Automatic non-centering (`non_center_chart`) `x = μ + σ^α · v` for *surviving* hierarchical funnels (e.g. logistic GLMM) | Certified (Lean 4 `NonCenter.lean`); `α` fitted at runtime |
| **Pass 6** | Typed support bijectors (`LowerExp`, `UpperNegExp`, `IntervalLogit`, `OrderedExp`, `Simplex`, `ZeroSum` isometric Helmert, `CholCorr`) with exact analytic reverse-mode VJPs | By construction, applied **exactly once** |
| **Pass 7** | Reverse-mode AD, plate batching, fused kernels (MLP/GEMM), SIMD dispatch into `Program` | Certified lowering |

> **Key rule:** Eliminate *before* reparameterizing. Pass 5 never non-centers a latent block that Pass 4 already eliminated analytically, and Pass 4 explicitly refuses latent-to-scale / heteroscedastic couplings (GDSEM/DFLVM) so nonlinear couplings stay exact.

## Pass Details

### Pass 0: Dim, Stage, Support & Multi-Lag `N30` Guards

Pass 0 statically verifies dimension alignment, data-vs-parameter staging, parameter support compatibility, and plate scoping. For sequential (`Seq`) dimensions, generalized multi-lag Lyren `N30` guards enforce `t >= k` whenever a lag-`k` reference indexes past the sequence start—turning out-of-bounds recurrence bugs into compile-time diagnostics.

### Pass 1–2: Sufficient Statistics Collapse

Independent identically distributed `normal` observations sharing a group index are collapsed into exact sufficient statistics (`Obs → School`) at data load and normalized directly into `LogQuad` factors before downstream elimination runs.

### Pass 3: Exact Discrete HMM Marginalization

Finite-discrete latent chains over `Seq` dimensions are summed out via the exact forward algorithm (`hmm.forward_marginal`), backed by the Lean 4 `HmmMarginal.lean` proof obligation. After sampling the continuous parameters, exact forward-filtering backward-sampling (FFBS) reconstructs discrete latent state trajectories.

### Pass 4: `LogQuad` / `BlockDiag` Gaussian Marginalization

Regression, hierarchical random effects, Gaussian processes, ICAR, and Kalman models all normalize into a single factor kind:

```text
LogQuad { block, P: LinOp, b, c }
```

With composable `LinOp` algebra:

```text
LinOp ::= Diag | Dense | Sparse | LowRank(U, D) | Kron | BlockDiag(dim, LinOp)
        | Kernel(k, x) | StateSpace(Seq) | Sum | Scale | Congruence(Aᵀ·A)
```

Positive definiteness follows algebraically from closure (`Sum`, `Congruence`, positive `Diag`) rather than probing a single point at the origin. On the 10,000-school benchmark, Pass 4 reduces `10,003 → 3` sampling dimensions and reconstructs all `10,003` coordinates conditionally after sampling. Each elimination emits a **25-word Tono Farkas certificate**, replayed by `numenomics-cert` and backed by Lean 4 `LogQuad.lean`. If a latent variable feeds into a non-location/scale expression (explicit GDSEM/DFLVM latent-to-scale coupling guard), Pass 4 cleanly skips elimination and records the reason in `explain()`.

### Pass 5: Automatic Non-Centering (`non_center_chart`)

For surviving hierarchical funnels that cannot be analytically marginalized (for example, logistic GLMMs), Pass 5 applies the automatic non-centering chart `non_center_chart` backed by Lean 4 `NonCenter.lean`.

### Pass 6: Typed Support Bijectors

Pass 6 maps `Density<Constrained> → Density<Unconstrained>` once using typed support bijectors with exact analytic reverse-mode VJPs and log-Jacobian adjustments:

- `LowerExp` / `UpperNegExp` / `IntervalLogit` for scalar bound constraints
- `OrderedExp` for ordered cutpoints
- `Simplex` for probability vectors
- `ZeroSum` isometric Helmert transform for sum-to-zero contrasts
- `CholCorr` for LKJ Cholesky correlation factors

## Transparent `explain()` Output

Every pass records whether it **FIRED**, **SKIPPED**, or was **REFUSED**, with source spans and certificate digests:

```text
$ numenomics explain schools.num --data schools.json

  10,003 → 3 sampling dimensions  (99.97% reduced)
  [pass 2] sufficient_stats     FIRED   (Obs=50,000 → School=10,000 normal iid → LogQuad)
  [pass 3] hmm.forward_marginal SKIPPED (no Finite(dim) discrete sequence latents)
  [pass 4] logquad.eliminate    FIRED   (alpha[School], solver=BlockDiag, tono_cert=25 words)
  [pass 5] non_center_chart     SKIPPED (alpha already eliminated)
  [pass 6] bijectors            FIRED   (tau: Exp, sigma: Exp)
  Execution: CPU · f64 · static batched reverse-AD · conditional reconstruction K enabled
```

Pass `--optimize <0..7>` to inspect any prefix of the stack, or run `numenomics bisect` to binary-search `optimize=0..6` against the zero-shared-kernel Reference Interpreter (`numenomics-ref`).

## Verification Loop

Numenomics ships an end-to-end verification loop directly in the CLI (and mirrored in Python and R bindings):

- **`numenomics audit`** — Replays rewrite certificates via `numenomics-cert` and runs a differential Bayes-factorization check against `numenomics-ref`.
- **`numenomics sbc`** — Built-in Simulation-Based Calibration combining Talts et al. (2018) rank uniformity, Säilynoja et al. (2022) / Modrák et al. (2023) simultaneous ECDF `log_gamma` (including derived `joint_log_lik`), and optional **Primed-Prior SBC** (`arXiv:2408.06504`) rejection bounds.
- **`numenomics loo`** — PSIS-LOO-CV leave-one-out predictive evaluation over persisted `.numfit` artifacts.
- **`numenomics priorsense`** — Power-scaling prior sensitivity diagnostics over persisted `.numfit` artifacts.

## Compile-Time vs. Cascade Runtime

Compile-time passes remove exact algebraic structure; **Cascade** remains essential for:

- Fitting partial non-centering exponents `α`, mass matrices, and step sizes.
- Discovering likelihood-induced funnels invisible in the prior graph.
- Handling `potential(...) += ...` escape hatches and black-box kernels.
- Navigating multimodal basins and heavy tails.
