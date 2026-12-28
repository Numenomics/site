---
title: Compiler Pipeline
description: "Compiler passes over ModelGraph v2: static checks, sufficient statistics, HMM marginalization, LogQuad elimination, non-centering, bijectors, and lowering."
---

Numenomics compiles models through a fixed pass stack over a three-level typed IR (`Model → Density<Frame> → Program`). Cost models decide within a pass rather than running global equality saturation.

## Pass overview

| Pass | Transformation | Basis |
| :---: | :--- | :--- |
| Pass 0 | Dimension, stage, support, and plate checks; multi-lag Lyren `N30` sequence guards (`t >= k`); shape-independent CSE | By construction |
| Pass 1–2 | Floating-point expression stabilization (`fp_stabilize`), `Set` symmetry folding, data-stage evaluation, and sufficient statistics collapse (`normal` i.i.d. observations → `LogQuad`) | Certified (Lean 4 `FpRewrite.lean`); sufficient stats by construction, cost-gated |
| Pass 3 | Exact forward-algorithm discrete marginalization (`hmm.forward_marginal`) with FFBS reconstruction for `Finite(dim)` latents | Certified (Lean 4 `HmmMarginal.lean`) |
| Pass 4 | `LogQuad` / `BlockDiag` Gaussian marginalization (1D, multivariate `BlockDiag(k)`, non-centered, and multi-observation affine-Gaussian with `\| mi(mask)`) with GDSEM/DFLVM latent-to-scale coupling guard | Certified (Tono Farkas cert + Lean 4 `LogQuad.lean`, `LogQuadMv.lean`, `LogQuadNonCentered.lean`, `LogQuadMultiObsMasked.lean`) |
| Pass 5 | Automatic non-centering (`non_center_chart`) `x = μ + σ^α · v` for surviving hierarchical funnels (such as logistic GLMMs) | Certified (Lean 4 `NonCenter.lean`); `α` fitted at runtime |
| Pass 6 | Typed support bijectors (`LowerExp`, `UpperNegExp`, `IntervalLogit`, `OrderedExp`, `Simplex`, `ZeroSum` isometric Helmert, `CholCorr`) with analytic reverse-mode VJPs | By construction, applied once |
| Pass 7 | Reverse-mode AD, plate batching, fused kernels (MLP/GEMM), and SIMD dispatch into `Program` | Lowering |

Elimination runs before reparameterization. Pass 5 skips latent blocks that Pass 4 already eliminated, and Pass 4 skips latent-to-scale or heteroscedastic couplings (GDSEM/DFLVM) so nonlinear couplings stay exact.

## Pass details

### Pass 0: static checks and multi-lag `N30` guards

Pass 0 verifies dimension alignment, data and parameter staging, support compatibility, and plate scoping. For `Seq` dimensions, multi-lag Lyren `N30` guards check `t >= k` whenever a lag-`k` reference indexes backward, rejecting unguarded recurrences at compile time.

### Pass 1–2: stabilization and sufficient statistics

Pass 1 applies certified floating-point stabilization (`fp_stabilize`, backed by `FpRewrite.lean`) to replace overflow- and cancellation-prone expressions with numerically stable equivalents. Pass 2 collapses independent identically distributed `normal` observations sharing a group index into sufficient statistics (`Obs → School`) at data load and normalizes them into `LogQuad` factors before Pass 4 runs.

### Pass 3: discrete HMM marginalization

Finite discrete chains over `Seq` dimensions are marginalized by the exact forward algorithm (`hmm.forward_marginal`), backed by `HmmMarginal.lean`. After continuous parameters are sampled, forward-filtering backward-sampling (FFBS) draws exact conditional discrete trajectories.

### Pass 4: `LogQuad` / `BlockDiag` Gaussian marginalization

Regression, hierarchical random effects, Gaussian processes, ICAR, and Kalman models normalize to one quadratic log-density form:

```text
LogQuad { block, P: LinOp, b, c }
```

Precision operators compose over a typed `LinOp` algebra:

```text
LinOp ::= Diag | Dense | Sparse | LowRank(U, D) | Kron | BlockDiag(dim, LinOp)
        | Kernel(k, x) | StateSpace(Seq) | Sum | Scale | Congruence(Aᵀ·A)
```

Positive definiteness is proved by algebraic closure (`Sum`, `Congruence`, positive `Diag`) rather than numerical probing at a single point. On the 10,000-school hierarchy, Pass 4 reduces `10,003` sampling coordinates to `3` and draws conditional values for all `10,003` coordinates after sampling. Pass 4 handles 1D and multivariate `BlockDiag(k)` elimination in both centered and non-centered coordinates, as well as multi-observation affine-Gaussian elimination with `Stage::Data` `| mi(mask)` missingness masks. Eliminations emit certificates replayed by `numenomics-cert` (including a 25-word Tono Farkas precision proof for 1D centered blocks) and backed by Lean 4 theorems in `LogQuad.lean`, `LogQuadMv.lean`, `LogQuadNonCentered.lean`, and `LogQuadMultiObsMasked.lean`. If a latent variable enters a scale or nonlinear variance expression (the GDSEM/DFLVM coupling guard), Pass 4 skips elimination and records the reason in `explain()`.

### Pass 5: automatic non-centering (`non_center_chart`)

For surviving hierarchical funnels that cannot be integrated out analytically (for example, logistic GLMMs), Pass 5 applies `non_center_chart`, backed by `NonCenter.lean`.

### Pass 6: typed support bijectors

Pass 6 maps `Density<Constrained> → Density<Unconstrained>` once, with analytic reverse-mode VJPs and log-Jacobian adjustments:

- `LowerExp`, `UpperNegExp`, and `IntervalLogit` for scalar bounds
- `OrderedExp` for ordered cutpoints
- `Simplex` for probability vectors
- `ZeroSum` isometric Helmert transform for sum-to-zero contrasts
- `CholCorr` for LKJ Cholesky correlation factors

## `explain()` output

Each pass reports `FIRED`, `SKIPPED`, or `REFUSED`, along with source spans and certificate digests:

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

Use `--optimize <0..7>` to inspect any prefix of the stack, or run `numenomics bisect` to binary-search `optimize=0..6` against `numenomics-ref`.

## Verification commands

The CLI, Python bindings, and R bindings expose four verification checks:

- `numenomics audit`: Replays rewrite certificates in `numenomics-cert` and checks Bayes factorization against `numenomics-ref`.
- `numenomics sbc`: Runs Simulation-Based Calibration combining Talts et al. (2018) rank uniformity, Säilynoja et al. (2022) / Modrák et al. (2023) simultaneous ECDF `log_gamma` (including `joint_log_lik`), and optional Primed-Prior SBC (`arXiv:2408.06504`) bounds.
- `numenomics loo`: Computes PSIS-LOO-CV leave-one-out predictive accuracy from `.numfit` artifacts.
- `numenomics priorsense`: Computes power-scaling prior sensitivity diagnostics from `.numfit` artifacts.

## Compile-time passes and Cascade runtime

Compile-time passes remove exact algebraic structure. The Cascade runtime handles the rest:

- Fitting partial non-centering exponents `α`, mass matrices, and step sizes.
- Detecting likelihood-induced funnels not visible in the prior graph.
- Sampling models with `potential(...) += ...` terms or external host kernels.
- Exploring multimodal posteriors and heavy tails.
