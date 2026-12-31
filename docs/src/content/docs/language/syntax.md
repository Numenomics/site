---
title: Syntax & Modules
description: Grammar, modules and submodels, observe, emit, potential, distribution modifiers, and built-in primitives.
---

`.num` is a pure, total, statically staged modeling language. Unlike Stan, it has no separate `data`, `parameters`, `transformed parameters`, `model`, or `generated quantities` blocks; the compiler infers staging and dependency order from declarations.

## Grammar

```text
File     := (module Path)? (import Path (as Ident)?)* ModelDef*
ModelDef := model Ident [DimList]? (ParamList)? { Stmt* }
DimParam := (set | seq)? Ident (: (set | seq | nested(Parent, map_var)))? (= Int)?
Param    := Ident : TypeExpr
TypeExpr := Support ([Dim, ...])?
Support  := real | positive | unit | int | bool
          | lower(Expr) | upper(Expr) | interval(Expr, Expr)
          | ordered[Dim] | positive_ordered[Dim] | simplex[Dim]
          | zero_sum[Dim] | unit_vector[Dim]
          | chol_corr[Dim] | chol_cov[M, N] | spd[Dim]
          | finite[Dim] | index[Dim]
Stmt     := LValue (: TypeExpr)? ~ Dist(Args) (| Modifier)?  // latent prior
          | observe Expr ~ Dist(Args) (| Modifier)?          // observed
          | Ident (: TypeExpr)? = Expr                       // bind or call
          | plate var in Dim { Stmt* }                       // parallel plate
          | emit Ident = Expr                                // Stage::Draw
          | return Expr                                      // submodel return
          | potential(v1, v2) += Expr                        // log-potential
Modifier := trunc(Bound, Bound) | cens(Bound, Bound)
          | mi(Expr) | weight(Expr)
Bound    := _ | Expr
Expr     := literals | ident | path.name | -e | !e | e op e | e[i, ...]
          | f(args) | submodel[Dim1, ...](args)
          | scan t in SeqDim init e0 with |carry| { body }
          | scan_all t in SeqDim init e0 with |carry| { body }
          | (ode_rk45 | ode_bdf)(y0, t0, ts) with |t, y| { rhs }
```

Comments use `//` for line comments and `/* ... */` for block comments. Binary operators are `||`, `&&`, `==`, `!=`, `<`, `<=`, `>`, `>=`, `+`, `-`, `*`, `/`, `@` (matrix multiplication or contraction), and `^` (right-associative).

A second bracket on a structured support adds plate dimensions: `positive_ordered[K][Group]` declares one ordered vector per group. See [Structured supports in plates](/docs/language/supports-and-stages/#structured-supports-in-plates).

Indexed deterministic assignment (`h[i] = expr`) is rejected with `N01`. Inline the expression inside `observe`, or bind a whole-tensor expression outside `plate`.

## Modules and submodels

A model ending with `return` is a reusable submodel. Each call site prefixes its internal parameters (`a.tau`, `a.alpha`, `b.tau`, `b.alpha`) so separate calls do not collide:

```num
module stats.priors

model varying_intercept[Group](mu: real) {
    tau: positive ~ half_normal(2)
    plate g in Group {
        alpha[g] ~ normal(mu, tau)
    }
    return alpha
}
```

```num
import stats.priors as p

model two_groups[G1, G2, Obs](
    g1: index[G1][Obs],
    g2: index[G2][Obs],
    y: real[Obs]
) {
    mu ~ normal(0, 5)
    sigma: positive ~ exponential(1)
    a = p.varying_intercept[G1](mu)
    b = p.varying_intercept[G2](0)
    plate i in Obs {
        observe y[i] ~ normal(a[g1[i]] + b[g2[i]], sigma)
    }
}
```

## `observe`, `emit`, and `potential`

- `observe expr ~ dist(...)`: Conditions the model on a `Stage::Data` or `Stage::Static` expression. Inside a `plate`, the observed expression must consume the enclosing plate index (`N16`).
- `emit name = expr`: Defines a generated quantity evaluated at `Stage::Draw` against the Level 1 `Model`. Pass 2 sufficient-statistic collapse and Pass 4 elimination do not invalidate `emit`. Random draws use `<dist>_rng(...)`, described below.
- `potential(v1, v2) += expr`: Adds an unnormalized log-density term with an explicit list of parameters it depends on. The compiler recognizes Gaussian terms written as `normal_lpdf(...)`, such as a random walk, and can treat them like a `~` statement. It leaves the parameters of any other term in the sampler.

### Random draws in `emit`

Add `_rng` to a distribution name to draw from it. All 62 built-in distributions have an `_rng` form, and most take the same arguments as the distribution. Four need one more argument:

- `multinomial_rng`, `multinomial_logit_rng`, and `dirichlet_multinomial_rng` also take the number of trials.
- `lkj_corr_chol_rng(Dim, eta)` also takes the dimension.

```num
model counts[Obs](y: int[Obs]) {
    rate: positive ~ gamma(2, 0.5)
    plate i in Obs {
        observe y[i] ~ poisson(rate)
    }
    emit y_new = poisson_rng(rate)
    emit wait = exponential_rng(rate)
}
```

`_rng` calls are allowed only inside `emit`. Anywhere else, they are an error.

## Distribution modifiers

Attach a modifier after `|` on any `~` or `observe` statement. Use `_` for an open bound in `trunc(lo, hi)` or `cens(lo, hi)`. Censoring integrates `P(lo <= Y <= hi)`: `cens(c, _)` is right-censoring (`Y >= c`, log-CCDF), `cens(_, c)` is left-censoring (`Y <= c`, log-CDF), and `cens(a, b)` is interval-censoring (`a <= Y <= b`).

```num
// Truncation on [0, 10] (use _ for one-sided bounds, e.g. trunc(0, _))
observe y[i] ~ normal(mu, sigma) | trunc(0, 10)

// Right censoring (Y >= censor_time[i], log P(Y >= censor_time[i]))
observe t[i] ~ exponential(rate) | cens(censor_time[i], _)

// Left censoring (Y <= limit[i], log P(Y <= limit[i]))
observe y[i] ~ normal(mu, sigma) | cens(_, limit[i])

// Interval censoring (lo[i] <= Y <= hi[i], log P(lo[i] <= Y <= hi[i]))
observe y[i] ~ normal(mu, sigma) | cens(lo[i], hi[i])

// Observation weights
observe y[i] ~ normal(mu, sigma) | weight(w[i])

// Missing-data indicator
observe y[i] ~ normal(mu, sigma) | mi(is_missing[i])
```

## Built-in distributions and functions

See [Functions & Distributions](/docs/reference/functions-and-distributions/) for every built-in distribution, function, covariance kernel, and support type.
