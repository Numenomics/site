---
title: Custom Extensions
description: "Three-tier extensibility model in Numenomics (.num): hygienic submodels and potential, pure user-defined fn/dist/ODEs, and host kernels with Evidence::Assumed provenance."
---

Numenomics separates modeling expressiveness from soundness claims using a **three-tier extensibility model**. Each tier trades automatic algebraic rewrites for greater generality while keeping provenance explicit in the `Model` IR and `explain()` output.

| Tier | Construct | Provenance | Typical Use |
| :--- | :--- | :--- | :--- |
| **Tier 1** | Hygienic submodels (`model ... { return ... }`) & `potential(params...) += expr` | Full compiler checks on submodels; zero rewrite claims on `potential` | Reusable hierarchical priors, custom pairwise factors, soft constraints |
| **Tier 2** | Pure user-defined `fn`, custom `dist ... \|y\| { ... }`, symbolic `ode_rk45` / `ode_bdf` with `\|t, y\| { ... }` | Total, pure, differentiable `.num` IR lowered through Passes 0–6 | Domain link/response functions, `bayesfam`-style custom families, custom ODE systems |
| **Tier 3** | Custom host kernels via `ExprKind::Call` | Explicitly tagged `Evidence::Assumed` | External C/Rust/GPU physics simulators, black-box likelihoods, legacy numerical routines |

## Tier 1: Hygienic Submodels & Scoped `potential`

### Reusable Submodels

Any `model` with a `return` expression behaves as a hygienic submodel. Every call site automatically namespaces its internal parameters (`a.tau`, `a.alpha`, `b.tau`, `b.alpha`) so multiple instantiations never collide and remain fully eligible for Pass 2 sufficient-statistic collapse and Pass 4 `LogQuad`/`BlockDiag` elimination:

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

### Explicitly Scoped `potential`

When a log-density term cannot be expressed as a standard generative `~` factor, use `potential(params...) += expr`. Listing the exact variable scope tells Pass 0 and Pass 4 which parameters depend on the term so the compiler refuses invalid eliminations instead of silently dropping dependencies:

```num
model soft_sum[K](y: real[K]) {
    plate k in K {
        theta[k] ~ normal(0, 5)
        observe y[k] ~ normal(theta[k], 1)
    }
    // Zero rewrite claims over the declared scope.
    potential(theta) += -0.5 * square(sum(theta))
}
```

## Tier 2: Pure User-Defined `fn`, Custom `dist`, and Symbolic ODEs

Tier 2 extensions stay inside the pure, total, statically-staged `.num` IR so they can be parsed, formatted, type-checked, differentiated, and audited without leaving the language.

> **Status note:** Tier 2 syntax (`fn`, `dist ... |y| { ... }`, and closure-based `ode_rk45`/`ode_bdf` with `|t, y| { ... }`) is being rolled out in the Numenomics PPL language track. Check `num_capabilities` or `numenomics check` for support in your installed binary.

### Pure User-Defined Functions (`fn`)

Use `fn` to factor pure deterministic transformations reused across priors, likelihoods, and `emit` quantities:

```num
fn hill_response(x: real, ec50: positive, n: positive) -> real {
    return x^n / (ec50^n + x^n)
}
```

Because `fn` bodies are pure and total (no hidden RNG, no mutation, no unbounded recursion), they preserve static stage checking and exact automatic differentiation.

### Custom Distribution Families (`dist`)

Define `bayesfam`-style likelihood and prior families directly in `.num` with a bound observation parameter `|y|`. Custom distributions plug directly into `~`, `observe`, and modifiers such as `| weight(...)` and `| mi(...)`:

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

### User-Defined Symbolic ODEs (`ode_rk45` / `ode_bdf`)

For dynamical systems beyond the built-in ODE kernels, pass the vector field as a symbolic closure `|t, y| { ... }` to the explicit Runge-Kutta (`ode_rk45`) or stiff backward-differentiation (`ode_bdf`) solver:

```num
ode_rk45(y0, t0, ts, theta, |t, y| {
    // Symbolic RHS evaluated inside the IR for exact sensitivities
    ...
})
```

Keeping the right-hand side inside the IR lets the compiler derive consistent forward/adjoint sensitivities and hash the full dynamics into the `Model` content hash.

## Tier 3: Custom Host Kernels (`ExprKind::Call`)

When you genuinely must call external code—a legacy Fortran/C++ PDE solver, a GPU surrogate, or a specialized host library—register it as a host kernel lowered through `ExprKind::Call`.

- **Explicit provenance:** Any factor touching a host kernel is tagged **`Evidence::Assumed`** in the compiler plan, certificates, and `explain()` report.
- **Safe degradation:** Pass 4 skips certified analytic elimination over variables coupled to an opaque `ExprKind::Call` node, keeping uninvolved subgraphs eligible for exact reduction.
- **Verification contract:** Because `numenomics-cert` cannot inspect host machine code, verify Tier 3 integrations empirically with `numenomics sbc` (including Primed-Prior SBC) and `numenomics audit` checks on the surrounding pure-IR structure.

## Choosing the Right Tier

1. Start with **Tier 1** (`model ... { return ... }`) for hierarchical reuse—you keep full certification and automatic dimension collapse.
2. Move to **Tier 2** (`fn`, `dist`, symbolic `ode_rk45`/`ode_bdf`) when you need new mathematical primitives that should still type-check, differentiate, and hash cleanly inside `.num`.
3. Use `potential(params...) += expr` (**Tier 1 escape hatch**) for one-off unnormalized log-factors with explicit parameter dependencies.
4. Reserve **Tier 3** (`ExprKind::Call`, `Evidence::Assumed`) for opaque external simulators that cannot live in `.num`.
