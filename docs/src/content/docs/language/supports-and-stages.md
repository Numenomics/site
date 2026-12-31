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
| `real` | `ℝ` | Identity |
| `positive` | `(0, ∞)` | `Exp` |
| `unit` | `(0, 1)` | `Sigmoid` |
| `lower(lo)` | `(lo, ∞)` | Shifted `Exp` |
| `upper(hi)` | `(-∞, hi)` | Reflected `Exp` |
| `interval(lo, hi)` | `(lo, hi)` | Scaled `Sigmoid` |
| `ordered[Dim]` | `c_1 < … < c_K` | Cumulative `Exp` |
| `positive_ordered[Dim]` | `0 < c_1 < … < c_K` | Cumulative `Exp` from zero |
| `simplex[Dim]` | `Σ p_k = 1`, `p_k > 0` | Simplex transform |
| `zero_sum[Dim]` | `Σ x_k = 0` | Sum-to-zero isometric map |
| `unit_vector[Dim]` | `‖x‖ = 1` | Normalized Gaussian vector |
| `chol_corr[Dim]` | Cholesky factor of a correlation matrix | Correlation factor transform |
| `chol_cov[M, N]` | `M × N` lower-triangular Cholesky factor of a covariance matrix, `N ≤ M` | `Exp` on the diagonal |
| `spd[Dim]` | Symmetric positive-definite matrix | `L Lᵀ` with `Exp` on the diagonal of `L` |
| `finite[Dim]` | `{0, …, \|Dim\| - 1}` | Eliminated in Pass 3 (no bijector) |
| `index[Dim]` | Validated data index into `Dim` | Checked once at data load |

`chol_cov[Dim]` is short for the square factor `chol_cov[Dim, Dim]`.

### Structured supports in plates

Put a structured support inside a plate, or add the plate dimension in a second bracket. Both forms declare one constrained value per group:

```num
model group_supports[Group, K, Item, Factor]() {
    // One vector per group, written with a second bracket.
    cut: positive_ordered[K][Group] ~ normal(1, 2)
    // A rectangular Cholesky factor for a factor model.
    loadings: chol_cov[Item, Factor] ~ normal(0, 1)
    plate g in Group {
        mix[g]: simplex[K] ~ dirichlet(ones(K))
        effect[g]: zero_sum[K] ~ normal(0, 1)
        // flat() gives a uniform distribution on the sphere.
        direction[g]: unit_vector[K] ~ flat()
    }
}
```

This works for `ordered`, `positive_ordered`, `simplex`, `zero_sum`, `unit_vector`, `chol_corr`, `chol_cov`, and `spd`.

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
