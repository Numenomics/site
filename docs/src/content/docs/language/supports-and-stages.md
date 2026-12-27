---
title: Supports & Stages
description: Evaluation stages (Static, Data, Param, Draw), parameter supports, constrained/unconstrained frames, and finite discrete latents.
---

Every expression and variable in `ModelGraph` v2 carries a static type:

```rust
struct Ty {
    dtype: Dtype,
    dims: Vec<DimId>,
    support: Support,
    stage: Stage,
}
```

## Evaluation stages

```text
Static  <  Data  <  Param  <  Draw
```

| Stage | Contents | Permitted positions |
| :--- | :--- | :--- |
| `Static` | Compile-time constants and literal dimensions | Supports, priors, data, likelihoods, `emit` |
| `Data` | Bound model inputs (`school`, `X`, `y`) | Pass 2 data folding, `observe` values, likelihood arguments |
| `Param` | Unknown continuous or discrete latent variables | Pure density factors (no RNG) |
| `Draw` | Post-sampling generated quantities (`emit`) | Output only, never inside density factors |

Violating stage order (for example, placing a `Param` or `Draw` value on the left side of `observe`, or reading an `emit` variable in a prior) fails Pass 0 with `N14` (`StageViolation`).

## Supports

Supports determine the Pass 6 bijector mapping `Density<Constrained> → Density<Unconstrained>`:

| Support | Domain | Bijector |
| :--- | :--- | :--- |
| `real` | $\mathbb{R}$ | Identity |
| `positive` | $(0, \infty)$ | `Exp` |
| `unit` | $(0, 1)$ | `Sigmoid` |
| `lower(lo)` | $(\text{lo}, \infty)$ | Shifted `Exp` |
| `upper(hi)` | $(-\infty, \text{hi})$ | Reflected `Exp` |
| `interval(lo, hi)` | $(\text{lo}, \text{hi})$ | Scaled `Sigmoid` |
| `ordered[Dim]` | $c_1 < \dots < c_K$ | Cumulative `Exp` |
| `simplex[Dim]` | $\sum p_k = 1,\; p_k > 0$ | Simplex transform |
| `zero_sum[Dim]` | $\sum x_k = 0$ | Sum-to-zero isometric map |
| `chol_corr[Dim]` | Cholesky factor of a correlation matrix | Correlation factor transform |
| `spd[Dim]` | Symmetric positive-definite matrix | SPD Cholesky factor |
| `finite[Dim]` | $\{0, \dots, |Dim|-1\}$ | Eliminated in Pass 3 (no bijector) |
| `index[Dim]` | Validated data index into `Dim` | Checked once at data load |

Cyclic dependencies among support bounds (such as `a: lower(b)` and `b: upper(a)`) fail Pass 0 with `N15` (`CyclicSupport`).

## Constrained and unconstrained frames

In Level 2 IR (`Density<Frame>`), the coordinate frame is a Rust type parameter rather than a runtime flag. Only a `Bijector` in Pass 6 adds a Jacobian log-determinant, so missing or duplicate Jacobians cannot be constructed.

## Discrete latent variables (`finite[Dim]`)

Declare finite discrete latent variables directly:

```num
z[t]: finite[State] ~ categorical(select(t == 0, pi, trans[z[t - 1]]))
observe y[t] ~ normal(mu[z[t]], sigma)
```

Pass 3 sums out finite discrete variables via the exact forward algorithm within a treewidth budget, or refuses and names the offending clique. Conditional discrete states are drawn after continuous sampling via exact forward-filtering backward-sampling (FFBS).
