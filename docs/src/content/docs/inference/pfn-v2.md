---
title: PFN v2
description: Condition a frozen parameter model or fit a joint predictive law directly from context rows in Rust.
---

The Rust module `numenomics_sbi::pfn_v2` exposes two interfaces. Choose by the quantity you want to draw.

| Quantity | Interface | Required inputs |
| --- | --- | --- |
| Parameter vector $\theta$ given observations | `FrozenPfnV2::condition` | Frozen weights and a `VisiblePosteriorContext` with matching dimensions |
| Responses at query rows $X_*$ | `RawPredictivePfn::fit_law` | A `VisiblePredictiveRequest` and seed, with no pretrained weights |

Both run in pure Rust. The first amortizes inference across contexts. The second fits a predictive law to the supplied context on each call. The [SBI CLI](/docs/inference/sbi/) operates on a separate artifact format.

## Parameter posterior

Call `model.condition(&ctx, None)` for the default loop budget. The context contains row-major features and responses, with optional feature masks and group identifiers. The conditioned object provides `sample` and `log_prob`.

Looped Mesa-IRLS reuses the same weights across Newton updates. Each update recomputes the observation weights and solves a weighted system. Loop residuals measure the change during this calculation. They cannot establish that the posterior is calibrated.

The coupling flow feeds masked coordinates through `asinh` before computing bounded affine coupling scales $s$ and shifts $t$. Those bounds apply to $s$ and $t$, not to the transformed coordinates, which retain unbounded support. The inverse map and its log Jacobian give the density at a parameter query.

For split-conformal calibration, reserve examples before fitting and compute absolute base-space scores on that split. `exact_conformal_radius` uses their order statistics. `calibrate_split_conformal_tau` blends a quantile estimate with a root-mean-square estimate and clamps the result. The rank-based coverage statement assumes exchangeable calibration and test scores. It does not imply conditional coverage for every context or for the blended scale.

## Joint prediction without pretraining

Supply `x_ctx` with $n$ rows, a length-$n$ response vector `y_ctx`, and `x_query` with $m$ rows. Both matrices have the same positive feature count and use row-major order. Query responses are excluded. For example, to predict two future measurements together, supply both rows in one request and draw from the returned joint law.

- For continuous responses, `SchurStudentTLaw` computes the exact Schur-complement conditional covariance for context sizes up to `vfe_threshold` (default `512`) and switches to a Titsias VFE inducing-landmark approximation (`fit_vfe_large_n`) above that threshold, with a shared scale mixture for heavy tails. The optional bimodality test can select `BornRuleFtt` instead.
- With `binary = true`, `BinaryLaplaceLaw` uses a Laplace approximation for a logistic Gaussian process.

Use `joint_log_prob` for a response vector and `marginal_log_prob_all` for separate scores by query. Summing marginal scores generally loses dependence between rows. A normalized predictive law can still approximate the data-generating process poorly. A `PosteriorSampler` result, including the bagged martingale fallback, supports draws only.

[PfnV2SchurMesa.lean](https://github.com/Numenomics/pudding/blob/4167e7d734e5a146b9d780e775d8f76992c4199b/lean/src/NumenomicsPPL/Passes/PfnV2SchurMesa.lean) proves identities for the weighted updates, coupling maps and Schur complement. See the [proof scope](/docs/compiler/proof-reference/#pfn-v2) for the assumptions.
