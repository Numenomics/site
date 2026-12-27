---
title: Supports & Stages
description: Static/Data/Param/Draw evaluation stages, typed Support expressions, Finite(dim) discrete latents, and frame safety.
---

Every expression and variable in `ModelGraph` v2 carries a complete static type:

```rust
struct Ty {
    dtype: Dtype,
    dims: Vec<DimId>,
    support: Support,
    stage: Stage,
}
```

## Four Ordered Evaluation Stages

```text
Static  <  Data  <  Param  <  Draw
```

| Stage | Meaning | Allowed In |
| :--- | :--- | :--- |
| **`Static`** | Compile-time constants and literal dimensions | Everything (supports, priors, data, likelihoods, `emit`) |
| **`Data`** | Bound model inputs (`school`, `X`, `y`) | Data-stage folding (Pass 2), `observe` values, likelihood args |
| **`Param`** | Unknown continuous or discrete latent variables | Density factors (must be pure, no RNG) |
| **`Draw`** | Post-sampling generated quantities (`emit`) | Output only — never allowed inside density factors |

Violating stage monotonicity (for example, placing a `Param` or `Draw` expression as the observed value of `observe`, or reading a `Draw` quantity inside a prior) fails Pass 0 with **`N14` (`StageViolation`)**.

## Support Expressions

Supports are semantic types that drive Pass 6 bijectors (`Density<Constrained> → Density<Unconstrained>`) **exactly once**:

| Support | Meaning | Bijector |
| :--- | :--- | :--- |
| `real` | Unconstrained $\mathbb{R}$ | Identity |
| `positive` | $(0, \infty)$ | `Exp` |
| `unit` | $(0, 1)$ | `Sigmoid` |
| `lower(lo)` | $(\text{lo}, \infty)$ | Shifted `Exp` |
| `upper(hi)` | $(-\infty, \text{hi})$ | Reflected `Exp` |
| `interval(lo, hi)` | $(\text{lo}, \text{hi})$ | Scaled `Sigmoid` |
| `ordered[Dim]` | Strictly increasing vector $c_1 < \dots < c_K$ | Cumulative `Exp` |
| `simplex[Dim]` | Probability vector $\sum p_k = 1, p_k > 0$ | Simplex transform |
| `zero_sum[Dim]` | Centered vector $\sum x_k = 0$ | Sum-to-zero isometric map |
| `chol_corr[Dim]` | Cholesky factor of correlation matrix | Correlation factor transform |
| `spd[Dim]` | Symmetric positive-definite matrix | SPD Cholesky factor |
| `finite[Dim]` | Discrete latent in $\{0, \dots, |Dim|-1\}$ | Eliminated in Pass 3 (never bijected) |
| `index[Dim]` | Validated data index into `Dim` | Checked once at data load |

Cyclic dependencies among support bound expressions (e.g., `a: lower(b)` and `b: upper(a)`) are rejected at Pass 0 with **`N15` (`CyclicSupport`)**.

## Typed Frames: `Constrained` vs. `Unconstrained`

In Level 2 IR (`Density<Frame>`), the coordinate frame is encoded in the Rust **type system**, not a boolean flag. Only a typed `Bijector` in Pass 6 can emit a Jacobian log-determinant, making missing or double Jacobians unrepresentable.

## First-Class `finite[Dim]` Discrete Latents

Discrete variables are declared directly rather than hand-marginalized:

```num
z[t]: finite[State] ~ categorical(select(t == 0, pi, trans[z[t - 1]]))
observe y[t] ~ normal(mu[z[t]], sigma)
```

Pass 3 eliminates finite discrete latents analytically via exact sum-product / HMM forward-backward within an explicit treewidth budget—or refuses explicitly naming the offending clique. Reconstruction draws discrete states back via exact conditional FFBS.
