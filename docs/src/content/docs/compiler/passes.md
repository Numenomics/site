---
title: Compiler Pipeline
description: "Compiler passes over ModelGraph v2: static checks, sufficient statistics, HMM marginalization, Gaussian, Gaussian-process, and conjugate elimination, reparameterization, bijectors, and lowering."
---

Numenomics compiles models through a fixed pass stack over a three-level typed IR (`Model → Density<Frame> → Program`). Cost models decide within a pass rather than running global equality saturation.

See the [mathematical definitions and admission conditions](/docs/compiler/proof-reference/#pass-fp-stabilize) or follow the [compiler pipeline](/docs/compiler/decision-graphs/#node=c_parse_check).

## Pass overview

| Pass | Transformation | Basis |
| :--- | :--- | :--- |
| Pass 0 | Dimension, stage, support, and plate checks; multi-lag Lyren `N30` sequence guards (`t >= k`); shape-independent CSE | By construction |
| Pass 1–2 | Floating-point expression stabilization (`fp_stabilize`), `Set` symmetry folding, data-stage evaluation, and sufficient statistics collapse (`normal` i.i.d. observations → `LogQuad`) | Certified (Lean 4 `FpRewrite.lean`); sufficient stats by construction, cost-gated |
| Pass 3 | Exact forward-algorithm discrete marginalization (`hmm.forward_marginal`) with FFBS reconstruction for `Finite(dim)` latents | Certified (Lean 4 `HmmMarginal.lean`) |
| Pass 4 | `LogQuad` / `BlockDiag` Gaussian marginalization (1D, multivariate `BlockDiag(k)`, non-centered, and multi-observation affine-Gaussian with `\| mi(mask)`) with GDSEM/DFLVM latent-to-scale coupling guard | Certified (Tono Farkas cert + Lean 4 `LogQuad.lean`, `LogQuadMv.lean`, `LogQuadNonCentered.lean`, `LogQuadMultiObsMasked.lean`) |
| Pass 4 | Gaussian-process marginalization (`dense_gp`, `kronecker_gp`), sparse Gaussian blocks and Markov chains (`dynamic_block`) | Certified (Lean 4 `DenseGp.lean`, `KroneckerGpV010.lean`, `DynamicBlock.lean`), with [partial proofs](/docs/compiler/certificates/#what-each-theorem-proves) for `kronecker_gp` and `dynamic_block`; cost-gated |
| Pass 4 | Conjugate elimination for beta-binomial, gamma-Poisson, and Dirichlet-multinomial pairs | Certified (Lean 4 `V010StructuralPasses.lean`), with [stated trusted steps](/docs/compiler/certificates/#trusted-steps) |
| Pass 5 | Non-centering (`non_center_chart`), intercept collapse (`helmert_collapse`), and zero-mean contrast collapse (`helmert_zero_mean`) for surviving hierarchical effects; `thin_qr` and `partial_center` when you supply data | Certified (Lean 4 `NonCenter.lean`, `V010StructuralPasses.lean`), with a [partial proof](/docs/compiler/certificates/#what-each-theorem-proves) for `helmert_zero_mean` |
| Pass 6 | Typed support bijectors (`LowerExp`, `UpperNegExp`, `IntervalLogit`, `OrderedExp`, `PositiveOrdered`, `Simplex`, `ZeroSum` isometric Helmert, `UnitVector`, `CholCorr`, `SpdChol`, `Spd`) with analytic reverse-mode VJPs | By construction, applied once |
| Pass 7 | Reverse-mode AD, plate batching, conditional `select` branches, bounded `scan_all` recurrences, fused kernels (MLP/GEMM), and SIMD dispatch into `Program` | Lowering |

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

The rules below run after `LogQuad`, in the order listed. Each one integrates out variables exactly, and the compiler draws them again after sampling.

#### Gaussian processes: `dense_gp` and `kronecker_gp`

`dense_gp` integrates out a latent function `f ~ mv_normal(zeros(N), K)` with a normal likelihood. It applies when:

- `K` is an `rbf` covariance over data inputs, plus a positive constant on the diagonal.
- Each latent value has one observation.
- The observation noise is one shared scale.

```num
model smooth[N](x: real[N], y: real[N]) {
    amp: positive ~ half_normal(2)
    len: positive ~ log_normal(0, 1)
    sigma: positive ~ half_normal(1)
    K = rbf(x, amp, len) + diag(1e-6, N)
    f: real[N] ~ mv_normal(zeros(N), K)
    plate i in N {
        observe y[i] ~ normal(f[i], sigma)
    }
}
```

With 20 inputs, sampling drops from 23 dimensions to 3. For any other Gaussian-process pattern, `explain` prints `REFUSED` and the reason.

`kronecker_gp` handles a process on a two-dimensional grid whose covariance is `kron(K1, K2)` plus observation noise. It factors each axis separately, so the cost is `O(n1³ + n2³)` instead of `O((n1 · n2)³)`. The axis kernels can be `rbf`, Ornstein-Uhlenbeck, Matérn 3/2, Matérn 5/2, or a one-dimensional periodic kernel.

#### Sparse Gaussian blocks and Markov chains: `dynamic_block`

`dynamic_block` integrates out Gaussian effects whose precision depends on parameters that stay in the sampler, such as groups with their own noise scale. It uses a sparse Cholesky factorization.

It also integrates out Gaussian random walks and first-order autoregressive chains over a `seq` dimension. Both ways of writing the chain work:

```num
model walk[seq Time = 40](y: real[Time]) {
    step: positive ~ half_normal(1)
    noise: positive ~ half_normal(1)
    plate t in Time {
        x[t] ~ normal(select(t == 0, 0, x[t - 1]), step)
        observe y[t] ~ normal(x[t], noise)
    }
}
```

```num
model walk_potential[seq Time = 40](y: real[Time]) {
    step: positive ~ half_normal(1)
    noise: positive ~ half_normal(1)
    x: real[Time] ~ flat()
    plate t in Time {
        potential(x, step) += normal_lpdf(x[t], select(t == 0, 0.0, x[t - 1]), step)
        observe y[t] ~ normal(x[t], noise)
    }
}
```

Both models sample 2 dimensions instead of 42. The rule applies only when elimination is likely to be faster. It refuses dense blocks with more than 128 coefficients, and it refuses models where a latent effect enters its own noise scale.

#### Conjugate pairs: `conjugate`

| Prior | Likelihood | Marginal |
| :--- | :--- | :--- |
| `p ~ beta(a, b)` | `y ~ binomial(n, p)` | Beta-binomial |
| `rate ~ gamma(a, b)` | `y ~ poisson(rate)` or `y ~ poisson(exposure * rate)` | Negative binomial |
| `p ~ dirichlet(a)` | `y ~ multinomial(p)` | Dirichlet-multinomial |

The eliminated variable can appear only in that prior and its likelihood. Use the plain distributions: `binomial_logit` and `poisson_log` do not match.

### Pass 5: reparameterization

Pass 5 improves the geometry of effects that Pass 4 could not integrate out, such as those in a logistic GLMM.

- `non_center_chart` rewrites `u[g] ~ normal(mu, tau)` as `mu + tau * z[g]`.
- `helmert_collapse` handles `mu + u[g]` when `mu` and `u` both have normal priors. The intercept and the group mean are hard to tell apart, so the compiler samples their sum and zero-sum group contrasts. It draws `mu` again after sampling, which removes one sampling dimension.
- `helmert_zero_mean` handles a vector `u[g] ~ normal(0, sigma)` that enters the rest of the model only through `u - mean(u)`. Because the group mean does not enter the likelihood, the compiler samples `u` in zero-sum contrasts (`zero_sum`), which removes one sampling dimension, and draws the mean from its prior afterward.

Two more rules read the data to decide what to do. They can run whenever you supply data, from the CLI, Python, R, Julia, MCP, WebAssembly, or Rust. If you compile a model without data, for example with `numenomics explain` and no `--data`, the compiler skips them. In Rust, pass the data to `compile_plan_for_data`.

- `thin_qr` replaces the coefficients of a regression with a full-rank design matrix by coefficients on an orthogonal basis. It applies to correlated predictors, in an `observe` statement or in `potential(...) += normal_lpdf(...)`. It skips hierarchical priors and well-conditioned matrices.
- `partial_center` chooses an exponent between 0 (centered) and 1 (non-centered) for each group from the information in its data.

### Pass 6: typed support bijectors

Pass 6 maps `Density<Constrained> → Density<Unconstrained>` once, with analytic reverse-mode VJPs and log-Jacobian adjustments:

- `LowerExp`, `UpperNegExp`, and `IntervalLogit` for scalar bounds
- `OrderedExp` for `ordered` cutpoints and `PositiveOrdered` for `positive_ordered` vectors
- `Simplex` for probability vectors
- `ZeroSum` isometric Helmert transform for sum-to-zero contrasts
- `UnitVector` for points on a sphere
- `CholCorr` for LKJ Cholesky correlation factors
- `SpdChol` for `chol_cov[M, N]` covariance factors, including rectangular ones
- `Spd` for `spd` matrices, built as `L Lᵀ`

All structured supports also work [inside plates](/docs/language/supports-and-stages/#structured-supports-in-plates).

## `explain()` output

Each pass reports `FIRED`, `SKIPPED`, or `REFUSED`, along with source spans and certificate digests:

```text
$ numenomics explain schools.num --data schools.json

Model: schools (optimize=6)
  11 → 3 sampling dimensions  (72.73% reduced)
  [pass 2] sufficient_stats FIRED   (Obs → School sufficient stats at data load)
  [pass 4] logquad.block_diag_eliminate FIRED   (alpha[School], solver=BlockDiag, cert=Proved@1e0ed0)
  [pass 5] non_center_chart SKIPPED (alpha already eliminated by Pass 4)
  [pass 6] bijectors FIRED   (tau: Exp, sigma: Exp)
  Model hash: 2b66d7273640 · Execution: CPU · f64 · exact conditional reconstruction enabled
```

Three options help you study the pipeline:

- `--optimize <0..7>` stops after a given pass. `numenomics bisect` tests each level from 0 to 6 against `numenomics-ref`.
- [`--ablate-pass <name>`](/docs/tooling/cli/#turn-off-a-pass) turns off one pass and keeps the rest.
- [`numenomics plan`](/docs/tooling/cli/#plan), or `--plan-json` on `explain` and `sample`, prints the whole inference plan as JSON.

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
- Integrating out remaining conditionally Gaussian blocks at runtime, including groups coupled to shared global parameters and repeated observation cells.
- Sampling models with external host kernels or `potential(...) += ...` terms that the compiler does not recognize.
- Sampling Gaussian processes that Pass 4 cannot integrate out, such as those with a count or binary likelihood.
- Exploring multimodal posteriors (up to 128 dimensions) and heavy tails.

### Gaussian processes with other likelihoods (ESS + ASIS)

For a latent Gaussian process that stays in the sampler, Cascade can combine two methods:

- Elliptical slice sampling (ESS) updates the latent function. It needs no gradients.
- Ancillarity-sufficiency interweaving (ASIS) updates the covariance parameters in centered and non-centered form in turn.

Cascade considers this for models with 4 to 512 latent values and 1 to 8 covariance parameters. It decides during warmup. If ESS needs more than 7.5 likelihood evaluations per update on average, Cascade uses its standard sampler instead.
