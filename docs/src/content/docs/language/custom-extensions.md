---
title: Custom Extensions
description: "Three extensibility tiers in .num: submodels and potential, pure user-defined fn/dist/ODEs, and external host kernels with Evidence::Assumed provenance."
---

`.num` separates custom modeling constructs into three tiers so the compiler can record exact provenance in the `Model` IR and `explain()` output.

| Tier | Constructs | Provenance | Uses |
| :--- | :--- | :--- | :--- |
| Tier 1 | Submodels (`model ... { return ... }`) and `potential(params...) += expr` | Full certification on submodels; on `potential`, only recognized `normal_lpdf(...)` terms are rewritten | Reusable hierarchical priors, pairwise factors, soft constraints |
| Tier 2 | Pure `fn`, custom `dist ... \|y\| { ... }`, symbolic `ode_rk45` / `ode_bdf` with `with \|t, y\| { ... }` | Pure, total, differentiable `.num` IR compiled through Passes 0–6 | Link functions, custom distribution families, ODE systems |
| Tier 3 | Host kernels via `ExprKind::Call` | Tagged `Evidence::Assumed` | External C, Rust, or GPU simulators and black-box likelihoods |

## Tier 1: Submodels and `potential`

Any `model` with a `return` statement acts as a submodel. Each call site namespaces its internal parameters (`a.tau`, `a.alpha`, `b.tau`, `b.alpha`) so multiple calls stay separate and remain eligible for Pass 2 and Pass 4:

```num
model varying_intercept[Group](mu: real) {
    tau: positive ~ half_normal(2)
    plate g in Group {
        alpha[g] ~ normal(mu, tau)
    }
    return alpha
}

model crossed[G1, G2, Obs](
    g1: index[G1][Obs],
    g2: index[G2][Obs],
    y: real[Obs]
) {
    mu ~ normal(0, 5)
    sigma: positive ~ exponential(1)
    a = varying_intercept[G1](mu)
    b = varying_intercept[G2](0)
    plate i in Obs {
        observe y[i] ~ normal(a[g1[i]] + b[g2[i]], sigma)
    }
}
```

For an unnormalized log-density term that does not fit a `~` distribution, use `potential(params...) += expr`. Listing the parameter scope tells Pass 0 and Pass 4 which variables depend on the term so invalid eliminations are rejected:

```num
model soft_sum[K](y: real[K]) {
    plate k in K {
        theta[k] ~ normal(0, 5)
        observe y[k] ~ normal(theta[k], 1)
    }
    // The compiler keeps theta in the sampler.
    potential(theta) += -0.5 * square(sum(theta))
}
```

## Tier 2: `fn`, `dist`, and symbolic ODEs

Tier 2 constructs remain inside `.num` IR, so they are formatted, type-checked, differentiated, and hashed with the rest of the model.

> Tier 2 syntax (`fn`, `dist ... |y| { ... }`, and closure-based `ode_rk45` / `ode_bdf` with `with |t, y| { ... }`) is part of the Numenomics PPL language track. Run `numenomics check` or `num_capabilities` to confirm support in your installed binary.

### Pure functions (`fn`)

Use `fn` for pure deterministic helpers shared across priors, likelihoods, and `emit`:

```num
fn hill_response(x: real, ec50: positive, n: positive) -> real {
    return x^n / (ec50^n + x^n)
}
```

Because `fn` bodies have no RNG, mutation, or unbounded recursion, they keep static stage checking and exact reverse-mode derivatives.

### Custom distributions (`dist`)

Define custom log-densities with a bound observation parameter `|y|`. Custom distributions work in `~` and `observe`:

```num
dist skew_logistic(mu: real, sigma: positive, alpha: positive) |y| {
    z = (y - mu) / sigma
    return log(alpha) - log(sigma) - z - (alpha + 1) * softplus(-z)
}

model custom_reg[Obs](x: real[Obs], y: real[Obs]) {
    a ~ normal(0, 5)
    b ~ normal(0, 2)
    sigma: positive ~ exponential(1)
    alpha: positive ~ log_normal(0, 0.5)
    plate i in Obs {
        observe y[i] ~ skew_logistic(a + b * x[i], sigma, alpha)
    }
}
```

### Symbolic ODEs (`ode_rk45` / `ode_bdf`)

Pass the initial 1D state vector (`y0: real[State]`), start time (`t0`), and output times (`ts`) as three positional arguments, followed by `with |t, y| { ... }` for the vector field:

```num
// Explicit Runge-Kutta (ode_rk45) or stiff BDF (ode_bdf); y0 has type real[State]
sol = ode_rk45(y0, t0, ts) with |t, y| {
    -k * y
}
```

Parameters such as `k` are captured from the enclosing model scope. Keeping the right-hand side inside the IR lets the compiler derive forward and adjoint sensitivities and include the dynamics in the `Model` content hash.

## Tier 3: Host kernels (`ExprKind::Call`)

External C, Fortran, Rust, or GPU routines can be registered as host kernels lowered through `ExprKind::Call`:

- Any factor calling a host kernel is tagged `Evidence::Assumed` in the compiler plan, certificates, and `explain()` output.
- Pass 4 skips certified elimination for parameters coupled to an `ExprKind::Call` node, while leaving uncoupled subgraphs eligible.
- Because `numenomics-cert` does not inspect host machine code, verify Tier 3 models empirically with `numenomics sbc` and `numenomics audit`.

## Summary

1. Use Tier 1 submodels (`model ... { return ... }`) for reusable hierarchical blocks that retain certified elimination.
2. Use Tier 2 (`fn`, `dist`, `ode_rk45` / `ode_bdf`) for custom math that should stay inside the IR.
3. Use `potential(params...) += expr` for one-off unnormalized log-factors with explicit parameter scope.
4. Use Tier 3 (`ExprKind::Call`, `Evidence::Assumed`) only for external code that cannot be written in `.num`.
