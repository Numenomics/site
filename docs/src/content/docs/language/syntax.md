---
title: Syntax & Modules
description: Blockless .num grammar, hygienic modules/imports, observe, emit, potential, and planned v0.2 modifiers.
---

`.num` is a **pure, total, statically-staged** probabilistic modeling language. It intentionally omits Stan's `data` / `parameters` / `transformed parameters` / `model` / `generated quantities` block split—staging and dependency order are inferred from declarations.

## Grammar Overview

```text
File     := (module Path)? (import Path (as Ident)?)* ModelDef*
ModelDef := model Ident [DimList]? (ParamList)? { Stmt* }
DimParam := (set | seq)? Ident (: (set | seq | nested(Parent, map_var)))? (= Int)?
Param    := Ident : TypeExpr
TypeExpr := Support ([Dim, ...])?
Support  := real | positive | unit | int | bool
          | lower(Expr) | upper(Expr) | interval(Expr, Expr)
          | ordered[Dim] | simplex[Dim] | zero_sum[Dim]
          | chol_corr[Dim] | spd[Dim] | finite[Dim] | index[Dim]
Stmt     := LValue (: TypeExpr)? ~ Dist(Args)          // latent prior
          | observe Expr ~ Dist(Args)                   // observed likelihood
          | Ident (: TypeExpr)? = Expr                  // deterministic bind or submodel call
          | plate var in Dim { Stmt* }                  // parallel plate
          | emit Ident = Expr                           // generated quantity (Stage::Draw)
          | return Expr                                 // submodel return value
          | potential(v1, v2) += Expr                   // explicit log-potential escape hatch
Expr     := literals | ident | path.name | -e | !e | e op e | e[i, ...]
          | f(args) | submodel[Dim1, ...](args)
          | scan t in SeqDim init e0 with |carry| { body }
          | scan_all t in SeqDim init e0 with |carry| { body }
```

Comments support `// line` and `/* block */`. Binary operators: `||`, `&&`, `==`, `!=`, `<`, `<=`, `>`, `>=`, `+`, `-`, `*`, `/`, `@` (matmul/contract), and `^` (right-associative).

## Hygienic Modules & Submodels

A model with a `return` expression acts as a reusable submodel. Each call site namespaces all internal latents automatically (`a.tau`, `a.alpha`, `b.tau`, `b.alpha`) so multiple instantiations never collide:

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

- **`observe expr ~ dist(...)`**: Conditions the generative `Model` on `Stage::Data` or `Stage::Static` values. Inside a `plate`, the observed expression must consume the enclosing plate index (`N16`).
- **`emit name = expr`**: Declares a generated quantity evaluated at `Stage::Draw` against the immutable Level 1 `Model`. Never invalidated by Pass 2 sufficient-statistic collapse or Pass 4 analytic elimination.
- **`potential(v1, v2) += expr`**: Explicit unnormalized log-potential escape hatch declaring the exact variable scope it touches, with zero structural rewrite claims.

## Built-in Distributions & Primitives

- **Distributions**: `normal`, `half_normal`, `student_t`, `half_student_t`, `cauchy`, `half_cauchy`, `exponential`, `gamma`, `inv_gamma`, `beta`, `uniform`, `log_normal`, `bernoulli`, `bernoulli_logit`, `binomial`, `binomial_logit`, `poisson`, `poisson_log`, `categorical`, `categorical_logit`, `dirichlet`, `mv_normal`, `mv_normal_chol`, `mv_normal_prec`, `lkj_corr_chol`.
- **Pointwise**: `exp`, `log`, `log1p`, `sqrt`, `abs`, `tanh`, `sigmoid` (`inv_logit`), `softplus`, `logit`, `sin`, `cos`, `square`, `inv`, `relu`.
- **Control & Reductions**: `select(cond, then_expr, else_expr)`, `sum`, `prod`, `log_sum_exp`, `mean`, `max`, `min`, `dot`, `zeros`, `ones`, `expand`.
- **Structured SPD `LinOp`s**: `rbf`, `matern32`, `matern52`, `linear_kernel`, `diag`, `dense` (composable with `+` and scalar `*`).

## Planned v0.2 Modifiers: `trunc`, `cens`, `mi`

The following applied-workflow primitives from RFC-001 are **planned for v0.2** and are **not** yet accepted by the v0.1 parser:

```num
// Truncation (planned v0.2 -> numerically stable lcdf / lccdf)
observe y[i] ~ normal(mu, sigma) | trunc(0, 10)

// Censoring (planned v0.2)
observe t[i] ~ exponential(rate) | cens(right = censor_time[i])

// Typed missing-value imputation (planned v0.2)
y_obs = mi(y, is_missing)
observe y_obs[i] ~ normal(mu, sigma)
```

> **Rule of thumb:** Avoid indexed deterministic assignment (`h[i] = expr`), which fails with `N01`. Inline expressions inside `observe` or bind whole-tensor expressions outside `plate`.
