---
title: Mathematical & Proof Reference
description: Admission conditions, fallback behavior, Lean 4 theorems and trust boundaries for Numenomics v0.11.0.
---

The [pipeline and sampler graphs](/docs/compiler/decision-graphs/) link each decision to its proof and source.

For v0.11.0 the proof inventory contains **4,802 audited declarations** (4,456 library and 346 plan declarations). Of these audited declarations, the comparator pins **1,757 theorems across 56 specifications**. The `plan_validator` suite checks **130 fixtures**.

For commands and artifact formats, see the [compiler guide](/docs/compiler/passes/) and [certificates](/docs/compiler/certificates/).

## Common Notation: `SoundRewrite`

Compiler passes operate on a constrained target measure $\mu$ on state space $X$, producing a reduced measure $\nu$ on space $Y$ together with a conditional reconstruction Markov kernel $K : Y \to \mathcal{P}(X)$. A rewrite is sound when drawing $y \sim \nu$ followed by $x \sim K(y, \cdot)$ reproduces $\mu$:

$$
\nu \gg\!= K = \mu, \qquad \text{with } K(y, X) = 1 \text{ for all } y \in Y.
$$

Because $K$ is a Markov kernel, sequential composition of sound rewrites is sound by associativity of kernel composition, and the normalizing constant (marginal likelihood) is preserved identically.

---

## 1. Compiler Passes

<a class="proof-anchor" id="static-checks"></a>

### Static checks

The model checker verifies named dimensions, stage dependencies and support expressions. For a lag $k$, the guard must imply $t \ge k$. These are checks on the input graph. No measure-preservation theorem is needed to reject an ill-typed graph.


The compiler executes a fixed pass sequence over `Model -> Density<Constrained> -> Density<Unconstrained> -> Program` (`crates/numenomics-passes/src/plan.rs`). Elimination passes (Passes 3 and 4) run before reparameterization passes (Pass 5), which run before support bijectors (Pass 6).

<a class="proof-anchor" id="pass-fp-stabilize"></a>

### 1.1 Floating-Point Expression Stabilization (Pass 1)

**Rule ID:** `fp_stabilize`

**Description & Mathematics.** Pass 1 rewrites ten overflow- and cancellation-prone scalar subexpressions into algebraically equivalent forms before lowering:

$$
\log(1 + e^x) \mapsto \operatorname{log1p\_exp}(x), \qquad \log \sigma(x) \mapsto -\operatorname{log1p\_exp}(-x), \qquad \log(1 - \sigma(x)) \mapsto -\operatorname{log1p\_exp}(x),
$$

$$
\log(e^a + e^b) \mapsto \max(a,b) + \operatorname{log1p\_exp}(-|a - b|), \qquad \log\!\big(p e^a + (1-p) e^b\big) \mapsto \operatorname{log\_mix}(p, a, b),
$$

together with `log_diff_exp`, `logit(x)`, `log1p(x)`, `cloglog_inv(x)`, and `expm1(x)`.

**Admission Conditions & Fallback.**
- Runs when `optimize >= 1` and `FpStabilize` is not ablated, iterating to a fixed point up to `MAX_FP_STABILIZE_ROUNDS = 8`.
- `log_mix` requires $p$ to be provably in $(0, 1)$ (constant in $(0,1)$, `sigmoid`, or `Interval(0,1)` state variable; unchecked data variables and `Scan`-shadowed variables are excluded) and aligned broadcast shapes.
- A bitwise-equality taint guard skips any expression reachable from `==` or `!=` comparisons so signed-zero differences (`+0.0` vs. `-0.0`) cannot alter branch outcomes.
- Unmatched or tainted expressions remain unchanged.

**Lean 4 Formalization & Scope.**
- [`NumenomicsPPL.soundRewrite_expr_congr`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Numerics/FpRewrite.lean#L35) (audited, full `SoundRewrite` lifting real-valued identities).
- [`Cascade.Certificates.FloatLibLogAddExp.logAddExp_b64_mixedError`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Certificates/FloatLibLogAddExp.lean#L174) (audited, IEEE-754 binary64 mixed rounding error bound for `logAddExp`).
- *Outside proof boundary:* Host Rust/C `libm` rounding beyond assumed contracts and expressions outside the finite binary64 range.

---

<a class="proof-anchor" id="pass-hmm-marginal"></a>

### 1.2 Discrete HMM Forward Marginalization & FFBS (Pass 3)

**Rule ID:** `hmm.forward_marginal`

**Description & Mathematics.** Given a discrete latent Markov chain $z_{0:T-1} \in \{0,\dots,K-1\}^T$ with initial distribution $\pi \in \Delta^{K-1}$, row-stochastic transition matrix $A \in (\Delta^{K-1})^K$, and conditionally independent emissions $p(y_t \mid z_t, \theta)$, Pass 3 sums out $z_{0:T-1}$ exactly via the forward recursion:

$$
\alpha_0(k) = \pi_k \, p(y_0 \mid z_0 = k, \theta), \qquad \alpha_t(k) = p(y_t \mid z_t = k, \theta) \sum_{j=0}^{K-1} \alpha_{t-1}(j) A_{jk},
$$

producing marginal likelihood $p(y_{0:T-1} \mid \theta) = \sum_{k=0}^{K-1} \alpha_{T-1}(k)$ in $O(T K^2)$ operations. After continuous parameters $\theta$ are sampled, Forward-Filtering Backward-Sampling (FFBS) reconstructs exact discrete trajectories:

$$
p(z_{T-1} = k \mid y, \theta) \propto \alpha_{T-1}(k), \qquad p(z_t = j \mid z_{t+1} = k, y, \theta) \propto \alpha_t(j) A_{jk}.
$$

**Admission Conditions & Fallback.**
- `optimize >= 3`, `z` has type `Finite(K)` on a `Seq` dimension `Time`.
- Unmodified `categorical(select(t == 0, pi, trans[z[t-1]]))` transition factor with `pi : simplex[K]` and `trans : simplex[K][K]`.
- Emission belongs to the supported family set (optionally with a data-stage `| mi(mask)` missingness mask), all scale/rate arguments are algebraically positive, at least one argument depends on `z[t]`, and `z` is not referenced outside the chain and its emission.
- *Fallback:* If preconditions fail, `z` remains in `state_vars`; continuous HMC lowering rejects uneliminated discrete parameters with a compile diagnostic.

**Lean 4 Formalization, Scope & Citations.**
- [`NumenomicsPPL.hmm_marginal_sound`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Discrete/HmmMarginal.lean#L357) (comparator-pinned: `PplDiscreteHmmMarginal.json`, full `SoundRewrite`).
- [`NumenomicsPPL.hmm_ffbs_factorization`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Discrete/HmmMarginal.lean#L521) (comparator-pinned: `PplDiscreteHmmMarginal.json`).
- *Citations:* Rabiner (1989), *A Tutorial on Hidden Markov Models*; Frühwirth-Schnatter (1994), *Data Augmentation and Dynamic Linear Models*.

---

<a class="proof-anchor" id="pass-logquad-collapse"></a>

### 1.3 Sufficient Statistics & `LogQuad` Gaussian Elimination (Passes 2 & 4a)

**Rule IDs:** `logquad.block_diag_eliminate`, `logquad.non_centered_block_diag_eliminate`, `logquad.multi_obs_block_diag_eliminate`, `logquad.block_diag_mv_eliminate`, `logquad.non_centered_block_diag_mv_eliminate`, `logquad.non_centered_2d_block_diag_eliminate`

**Description & Mathematics.** Pass 2 aggregates i.i.d. or indexed normal observations into per-group sufficient statistics $(n_g, \bar{y}_g, S_g)$ using West's weighted online recurrence. Pass 4a normalizes conditionally independent Gaussian blocks $x_g \in \mathbb{R}^k$ into quadratic log-densities

$$
\log p(x_g, y_g \mid \theta) = -\frac{1}{2} x_g^\top P_g x_g + b_g^\top x_g + c_g, \qquad P_g \succ 0,
$$

and integrates out $x_g$ analytically:

$$
\log \int_{\mathbb{R}^k} \exp\!\left(-\frac{1}{2} x_g^\top P_g x_g + b_g^\top x_g + c_g\right) dx_g = \frac{k}{2}\log(2\pi) - \frac{1}{2}\log\det P_g + \frac{1}{2} b_g^\top P_g^{-1} b_g + c_g.
$$

Conditional reconstruction draws $x_g \mid \theta, y_g \sim \mathcal{N}(P_g^{-1} b_g, P_g^{-1})$. Pass 4a runs six sub-passes in fixed order: 1D centered, 1D non-centered ($P_g = 1 + \tau^2 \sum \sigma_i^{-2} \ge 1$ for all real $\tau$), 1D multi-observation/masked affine-Gaussian (`| mi(mask)`), multivariate centered `BlockDiag(k)`, multivariate non-centered `BlockDiag(k)`, and two-dimensional non-centered blocks. The last rule (`logquad.non_centered_2d_block_diag_eliminate`) uses the multivariate non-centered theorem. For 1D centered blocks, the compiler emits a 25-word Tono Farkas certificate proving $\tau > 0, \sigma > 0, n_g \ge 0 \vdash \tau^{-2} + n_g \sigma^{-2} > 0$.

**Admission Conditions & Fallback.**
- Unconstrained real Gaussian latent block with strictly positive prior and observation scales, linear/affine Gaussian observation likelihood, and no references to the latent inside any scale, variance, or nonlinear factor (GDSEM/DFLVM coupling guard).
- *Fallback:* Ineligible blocks fall through to `DynamicBlock` (Pass 4d), Pass 5 reparameterization, or runtime Cascade Schur collapse; `explain()` logs the skip reason.

**Lean 4 Formalization, Scope & Citations.**
- [`NumenomicsPPL.logQuad_blockDiag_sound`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Gaussian/LogQuad.lean#L669) (comparator-pinned: `PplLogQuad.json`, full `SoundRewrite`).
- [`NumenomicsPPL.logQuad_blockDiag_mv_sound`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Gaussian/LogQuadMv.lean#L756), [`NumenomicsPPL.logQuad_nonCentered_blockDiag_sound`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Gaussian/LogQuadNonCentered.lean#L297), [`NumenomicsPPL.logQuad_nonCentered_blockDiag_mv_sound`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Gaussian/LogQuadNonCentered.lean#L752), [`NumenomicsPPL.logQuad_multiObsMasked_blockDiag_sound`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Gaussian/LogQuadMultiObsMasked.lean#L474) (audited, full `SoundRewrite`).
- *Citations:* West (1979), *Updating Mean and Variance Estimates*; Gelman et al. (2013), *Bayesian Data Analysis*.

---

<a class="proof-anchor" id="pass-dense-gp"></a>

### 1.4 Dense RBF Gaussian Process Marginalization (Pass 4b)

**Rule ID:** `pass4.dense_gp_marginal`

**Description & Mathematics.** For $f \sim \mathcal{N}(m, K)$ with $K = \alpha^2 R_\ell(X) + j I_N$ ($j > 0$) and $y \mid f \sim \mathcal{N}(f, \sigma^2 I_N)$, Pass 4b integrates out $f \in \mathbb{R}^N$ to obtain

$$
y \mid \theta \sim \mathcal{N}(m, K + \sigma^2 I_N), \qquad \log p(y \mid \theta) = -\frac{N}{2}\log(2\pi) - \frac{1}{2}\log\det(K + \sigma^2 I_N) - \frac{1}{2}(y - m)^\top (K + \sigma^2 I_N)^{-1} (y - m),
$$

and reconstructs conditional function draws via non-deduplicating Matheron updates:

$$
f \mid y, \theta = m + z_1 + K(K + \sigma^2 I_N)^{-1}\big(y - m - (z_1 + z_2)\big), \qquad z_1 \sim \mathcal{N}(0, K),\; z_2 \sim \mathcal{N}(0, \sigma^2 I_N).
$$

**Admission Conditions & Fallback.**
- Centered `mv_normal(m, rbf(X, alpha, ell) + diag(j, N))` with strictly positive data-stage scalar jitter $j$ added outside $\alpha^2$, data-stage inputs $X$, unmodified 1-to-1 normal observations with shared positive scalar $\sigma$, zero deterministic references to $f$, and a Tono positivity certificate.
- *Fallback:* Non-matching GPs emit `Refused` and pass to `KroneckerGp` (Pass 4c), runtime GP collapse, or Cascade `ESS + ASIS`. If Pass 5 renders any referenced hyperparameter unbindable, `compile_with_passes` rolls back `DenseGp`.

**Lean 4 Formalization, Scope & Citations.**
- [`NumenomicsPPL.denseGp_sound`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Gaussian/DenseGp.lean#L157) (comparator-pinned: `PplGaussianDenseGp.json`, full `SoundRewrite` including Matheron kernel).
- *Citations:* Rasmussen & Williams (2006), *Gaussian Processes for Machine Learning*; Wilson et al. (2020), *Efficiently Sampling Functions from Gaussian Process Posteriors*.

---

<a class="proof-anchor" id="pass-kronecker-gp"></a>

### 1.5 Separable 2D Kronecker GP Spectral Marginalization (Pass 4c)

**Rule ID:** `pass4.kronecker_gp_marginal`

**Description & Mathematics.** On a 2D Cartesian grid of size $n_1 \times n_2$ with separable covariance $K_1 \otimes K_2 + \sigma^2 I_{n_1 n_2}$, eigendecomposing $K_1 = Q_1 \Lambda_1 Q_1^\top$ and $K_2 = Q_2 \Lambda_2 Q_2^\top$ yields

$$
\log\det(K_1 \otimes K_2 + \sigma^2 I) = \sum_{i=1}^{n_1}\sum_{j=1}^{n_2} \log(\lambda_{1,i}\lambda_{2,j} + \sigma^2),
$$

$$
(y - m)^\top (K_1 \otimes K_2 + \sigma^2 I)^{-1} (y - m) = \sum_{i,j} \frac{\big((Q_1^\top R Q_2)_{ij}\big)^2}{\lambda_{1,i}\lambda_{2,j} + \sigma^2},
$$

where $R = \operatorname{mat}(y - m) \in \mathbb{R}^{n_1 \times n_2}$. Factorization costs $O(n_1^3 + n_2^3)$ and contraction costs $O(n_1 n_2 (n_1 + n_2))$ rather than $O((n_1 n_2)^3)$.

**Admission Conditions & Fallback.**
- Grid dimensions $n_1, n_2 \ge 1$ with $n_1 n_2 = N$, positive hyperparameters and observation noise $\sigma > 0$, data-stage inputs, and verified PSD axis kernels: `rbf`, `ou` (Matérn-1/2), `matern32`, `matern52` in arbitrary feature dimension $d$, or `periodic` on **strictly 1D** data inputs (higher-dimensional periodic inputs are declined as indefinite).
- *Fallback:* Declines with `Refused` on non-separable or unsupported kernels; rolls back automatically if Pass 5 invalidates hyperparameter bindability.

**Lean 4 Formalization, Scope & Citations.**
- [`NumenomicsPPL.kron_add_noise_quadForm`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Gaussian/KroneckerAlgebra.lean#L221), [`kron_add_noise_posDef`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Gaussian/KroneckerAlgebra.lean#L98), [`kron_add_noise_logDet`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Gaussian/KroneckerAlgebra.lean#L202), [`matern52Prior_posDef`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Gaussian/GpKernelPsd.lean#L743), [`periodicPrior_posDef`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Gaussian/GpKernelPsd.lean#L90) (comparator-pinned: `PplKroneckerAlgebra.json` and `PplGpKernelPsd.json`).
- [`NumenomicsPlan.DiffRef.checkKroneckerGp_admitted_iff`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/plan/NumenomicsPlan/Mcmc/DiffRef.lean#L1036) (`plan_validator check-structural`).
- *Scope boundary:* Partial proof — Lean proves strict SPD, spectral inverse, log-determinant, quadratic form, matrix-sandwich contraction, and kernel PSD/PD; composition with the spectral conditional draw kernel is trusted and checked numerically by `numenomics audit`.
- *Citations:* Saatçi (2012), *Scalable Inference for Structured Gaussian Process Models*; Rasmussen & Williams (2006).

---

<a class="proof-anchor" id="pass-dynamic-block-markov"></a>

### 1.6 Dynamic Sparse Gaussian Blocks, Markov Lifting & Schur/Woodbury (Pass 4d)

**Rule ID:** `pass4.dynamic_block_marginal`

**Description & Mathematics.** Pass 4d integrates out coupled Gaussian latent blocks $x \in \mathbb{R}^M$ whose sparse precision matrix $Q(\theta) \succ 0$ depends on surviving parameters $\theta$, including AR(1) and random-walk chains over `Seq` dimensions (whether written with `~ normal(...)` or `potential += normal_lpdf(...)`). Sparse Cholesky $Q(\theta) = L L^\top$ gives $\log\det Q(\theta) = 2\sum_i \log L_{ii}$, and the reverse-mode gradient uses Takahashi's selected inverse $Z = Q^{-1}|_{\operatorname{supp}(L)}$:

$$
\frac{\partial}{\partial \theta_j} \log p(y \mid \theta) = -\frac{1}{2}\operatorname{tr}\!\left(Z \frac{\partial Q}{\partial \theta_j}\right) - \frac{1}{2}\hat{x}^\top \frac{\partial Q}{\partial \theta_j} \hat{x} + \hat{x}^\top \frac{\partial b}{\partial \theta_j} + \frac{\partial c}{\partial \theta_j}.
$$

Conditional reconstruction solves $L^\top x = L^\top \hat{x} + z$, $z \sim \mathcal{N}(0, I_M)$. Separate `TridiagonalSsm` and `WoodburyMatVecDot` ($P \gg N$) formalizations cover $O(T)$ masked state-space chains and low-rank regression blocks.

**Admission Conditions & Fallback.**
- 1D real Gaussian latents with at least one dynamic feature (Markov prior, plate-varying parameter-dependent scale, or parameter-dependent design). Fixed-point pruning removes hyperparameter-feeding and scale-feeding latents (GDSEM guard).
- Cost gate B4 requires observations to be hoistable (or static $N \le 200$ without `MatVecDot`) and any dense `MatVecDot` dimension to satisfy $k \le 128$.
- *Fallback:* Static data-only designs defer to native `ModelGraph` Schur/Woodbury collapse; cost-gate rejections emit `Refused` and keep variables in the sampler.

**Lean 4 Formalization, Scope & Citations.**
- [`Cascade.Transforms.DynamicBlock.dynamicBlock_logMarginal_deriv`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Transforms/DynamicBlock.lean#L63), [`scaledDesign_precision`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Transforms/DynamicBlock.lean#L17), [`groupedDesign_precision`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Transforms/DynamicBlock.lean#L22), and [`TakahashiSelectedInverse.trace_mul_eq_sum_support`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Transforms/TakahashiSelectedInverse.lean#L411) (audited, partial proof for general `DynamicBlock`).
- Full `SoundRewrite` specializations: [`NumenomicsPPL.ssm_masked_collapse_sound`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Gaussian/TridiagonalSsm.lean#L1374) (`PplGaussianTridiagonalSsm.json`) and [`NumenomicsPPL.woodbury_matVecDot_sound`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Gaussian/WoodburyMatVecDot.lean#L650) (`PplGaussianWoodburyMatVecDot.json`).
- *Citations:* Takahashi, Fagan & Chen (1973), *Formation of a Sparse Bus Impedance Matrix*; Gelman et al. (2013).

---

<a class="proof-anchor" id="pass-conjugate"></a>

### 1.7 Non-Gaussian Conjugate Elimination (Pass 4e)

**Rule IDs:** `pass4.conjugate_beta_binomial`, `pass4.conjugate_gamma_poisson`, `pass4.conjugate_dirichlet_multinomial`

**Description & Mathematics.** Pass 4e integrates out three conjugate exponential-family pairs analytically and redraws posterior latents after sampling:

| Prior | Likelihood | Marginal | Conditional Redraw |
| :--- | :--- | :--- | :--- |
| $p \sim \operatorname{Beta}(\alpha, \beta)$ | $y_i \sim \operatorname{Binomial}(n_i, p)$ | $\operatorname{BetaBinomial}(n, \alpha, \beta)$ | $\operatorname{Beta}(\alpha + \sum y_i,\; \beta + \sum (n_i - y_i))$ |
| $\lambda \sim \operatorname{Gamma}(\alpha, \beta)$ | $y_i \sim \operatorname{Poisson}(e_i \lambda)$ | $\operatorname{NegBin}(\alpha, \beta / (\beta + \sum e_i))$ | $\operatorname{Gamma}(\alpha + \sum y_i,\; \beta + \sum e_i)$ |
| $p \sim \operatorname{Dirichlet}(\alpha)$ | $y \sim \operatorname{Multinomial}(p)$ | $\operatorname{DirichletMultinomial}(\alpha)$ | $\operatorname{Dirichlet}(\alpha + \sum y)$ |

**Admission Conditions & Fallback.**
- Natural unconstrained support only: `(0, 1)` for Beta, `(0, inf)` for Gamma (truncated supports such as `lower(1.0)` are rejected), `simplex[K]` ($K \ge 2$) for Dirichlet.
- Unmodified prior and likelihood factors, isolated fiber (no external factor or deterministic references), algebraically positive hyperparameters, and data-stage observations in domain. Plain link-free likelihoods only (`binomial_logit` and `poisson_log` do not match).
- *Fallback:* Non-matching latents remain in `state_vars` and receive Pass 6 support bijectors.

**Lean 4 Formalization, Scope & Citations.**
- [`NumenomicsPPL.betaBinom_plate_fiberwise_sound`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Passes/StructuralPasses.lean#L487), [`NumenomicsPPL.gammaPoisson_prod_fiberwise_sound`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Passes/StructuralPasses.lean#L826), [`NumenomicsPPL.dirichletMultinom_logDensity_factorization`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Passes/StructuralPasses.lean#L1022) (comparator-pinned: `PplStructuralPasses.json`).
- [`NumenomicsPlan.DiffRef.checkConjugateCollapse_admitted_iff`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/plan/NumenomicsPlan/Mcmc/DiffRef.lean#L762) (`plan_validator check-structural`).
- *Explicit trusted extensions:* Certificates append `+trusted:binomial_product_aggregation` (multi-observation Beta–Binomial), `+trusted:plate_fiberwise_composition` (plated Gamma–Poisson), and `+trusted:simplex_fiberwise_composition` (Dirichlet–Multinomial).
- *Citations:* Gelman et al. (2013), *Bayesian Data Analysis*.

---

<a class="proof-anchor" id="pass-circulant-gp"></a>

### 1.8 Circulant-Embedding Spectral GP Whitening (Pass 5)

**Rule ID:** `pass5.circulant_gp_whiten`

**Description & Mathematics.** For a surviving centered Gaussian process prior $f \sim \mathcal{N}(\mu, K(X; \alpha, \rho) + j I_D)$ on a strictly uniform 1D grid or 2D row-major tensor grid ($D \ge 32$ by default), Pass 5 (`crates/numenomics-passes/src/circulant_gp.rs`, dispatched at `crates/numenomics-passes/src/plan.rs#L1727`) embeds the stationary covariance matrix into a power-of-two circulant matrix $C = Q \operatorname{diag}(\lambda) Q^\top$ of size $M \ge D$ with strictly positive spectrum $\lambda > 0$. It introduces a standard-normal latent vector $w \sim \mathcal{N}(0, I_M)$ and replaces $f$ with the deterministic spectral map

$$
f = \mu + P_D Q \operatorname{diag}(\lambda^{1/2}) Q^\top w,
$$

where $P_D$ selects the physical prefix of length $D$, evaluating the pushforward in $O(M \log M)$ time via FFT with exact reverse-mode AD. Because it runs in Pass 5 after Pass 4 `DenseGp` and `KroneckerGp`, conjugate Gaussian GPs still receive closed-form marginalization while non-Gaussian GPs (such as Poisson or Bernoulli likelihoods) receive spectral whitening.

**Admission Conditions & Fallback.**
- Data-informed only (`compile_plan_with_data` / `--data`), not already eliminated or reserved by Passes 3–4.
- Physical dimension $D \ge \text{circulant\_gp\_min\_dim}$ (default `32`), strictly uniform 1D (`[D]` or `[D, 1]`) or 2D row-major tensor (`[N1*N2, 2]`) data-stage grid coordinates $X$.
- Supported stationary kernel: `rbf`, `matern32`, `matern52`, `ou`, or `periodic` (1D only; 2D periodic is declined).
- Algebraically positive hyperparameters, bindable prior mean and non-negative jitter, no cyclic references to $f$, and a compile-time probe finding a strictly positive-definite circulant embedding within `max_embed_dim_1d = 65536` or `max_embed_dim_2d = 1024` per axis.
- *Fallback:* Declined candidates record a `CirculantGpDeclineReason` and stay in their original parameterization, passing to downstream Pass 5 passes or runtime Cascade `ESS + ASIS`.

**Lean 4 Formalization, Scope & Citations.**
- [`NumenomicsPPL.circulantWhitening_posterior_soundRewrite`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Gaussian/CirculantSkewT.lean#L778) and [`NumenomicsPPL.circulantWhitening2D_cov_parity`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Gaussian/CirculantSkewT.lean#L865) (comparator-pinned: `PplCirculantSkewT.json`, full `SoundRewrite`). The Rust certificate string retains the namespace `NumenomicsPPL.V011CirculantSkewT`, while the current Lean declaration is in `NumenomicsPPL`.
- *Scope boundary:* Real-arithmetic covariance parity and posterior pushforward soundness; FFT floating-point rounding, compile-time eigenvalue probing, and reverse-mode AD are outside the Lean proof and checked by differential tests.
- *Citations:* Rasmussen & Williams (2006), *Gaussian Processes for Machine Learning*.

---

<a class="proof-anchor" id="pass-thin-qr"></a>

### 1.9 Automatic Stan-Scaled Thin-QR Orthogonalization (Pass 5a)

**Rule ID:** `pass5.thin_qr`

**Description & Mathematics.** For a data-stage regression design matrix $X \in \mathbb{R}^{N \times P}$ ($N \ge \max(P, 2)$) with thin QR decomposition $X = Q R$, Pass 5a applies the Stan-scaled orthogonalization

$$
Q^* = \sqrt{N - 1}\, Q, \qquad R^* = \frac{1}{\sqrt{N - 1}}\, R, \qquad \theta = R^* \beta, \qquad X\beta = Q^*\theta,
$$

sampling $\theta \in \mathbb{R}^P$, reconstructing $\beta = (R^*)^{-1}\theta$, and adding the exact constant log-Jacobian

$$
\log\left|\det\frac{\partial \beta}{\partial \theta}\right| = -\sum_{i=1}^{P} \log|R^*_{ii}|.
$$

**Admission Conditions & Fallback.**
- Data-informed only (`compile_plan_with_data` / `--data`).
- Full column rank with $N \ge \max(P, 2)$, $P \ge 2$, finite non-zero columns, and column-scaled condition number $\le 10^8$ (hard cap even when forced).
- Strictly non-hierarchical prior: declined if any prior or `potential` couples $\beta$ to another latent parameter (e.g., hierarchical scale $\tau$ or per-element regularized horseshoe scales $\tau \tilde{\lambda}_j$).
- Conditioning trigger (unless forced): fires only when $\max_{j \neq k} |\operatorname{corr}(X_j, X_k)| \ge 0.25$ or $\hat{\kappa}(X) \ge 5.0$.
- *Fallback:* Wide matrices ($N < P$), hierarchical priors, well-conditioned matrices, or data-free compiles skip or refuse `ThinQr` and keep $\beta$ in original coordinates.

**Lean 4 Formalization, Scope & Citations.**
- [`NumenomicsPPL.thinQR_soundRewrite`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Passes/StructuralPasses.lean#L1172) (comparator-pinned: `PplStructuralPasses.json`, full `SoundRewrite`).
- [`NumenomicsPlan.DiffRef.checkThinQr_admitted_iff`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/plan/NumenomicsPlan/Mcmc/DiffRef.lean#L842) (`plan_validator check-structural`).
- *Citations:* Stan Development Team (2024), *Stan Reference Manual: QR Reparameterization*.

---

<a class="proof-anchor" id="pass-helmert"></a>

### 1.10 Helmert Intercept-Mean & Zero-Mean Contrast Collapse (Passes 5b & 5c)

**Rule IDs:** `pass5.helmert_intercept_collapse`, `pass5.helmert_zero_mean`

**Description & Mathematics.** Let $H \in \mathbb{R}^{K \times (K-1)}$ be the orthonormal Helmert contrast matrix satisfying $H^\top H = I_{K-1}$ and $\mathbf{1}_K^\top H = 0$. Any isotropic normal vector $u \sim \mathcal{N}(0, \sigma^2 I_K)$ decomposes orthogonally into an independent group mean $\bar{u} \sim \mathcal{N}(0, \sigma^2 / K)$ and zero-sum contrasts $v = H^\top u \sim \mathcal{N}(0, \sigma^2 I_{K-1})$:

$$
u = \bar{u}\,\mathbf{1}_K + H v.
$$

- **Pass 5b (`helmert_intercept_collapse`):** When $\mu \sim \mathcal{N}(\mu_0, \tau_0^2)$ and $u \sim \mathcal{N}(0, \sigma^2 I_K)$ enter downstream terms solely as $\mu + u_g$, the compiler samples $\mu_{\text{eff}} = \mu + \bar{u} \sim \mathcal{N}(\mu_0, \tau_0^2 + \sigma^2/K)$ and $v \in \mathbb{R}^{K-1}$ (via Pass 6 `ZeroSum`), reducing dimension by 1, and redraws $\bar{u} \mid \mu_{\text{eff}}$ conditionally as a normal distribution.
- **Pass 5c (`helmert_zero_mean`):** When standalone $u \sim \mathcal{N}(0, \sigma^2 I_K)$ enters downstream terms solely as $u - \operatorname{mean}(u)$, $\bar{u}$ does not appear in the likelihood; the compiler samples $v \in \mathbb{R}^{K-1}$ and redraws $\bar{u} \sim \mathcal{N}(0, \sigma^2 / K)$ independently from its prior.

**Admission Conditions & Fallback.**
- $K \ge 2$, unmodified Gaussian prior(s) with positive bindable scalar scales, zero uncombined downstream uses, and no references in support bounds. Pass 5c requires Pass 6 `BijectorKind::ZeroSum` to be applied (`verify_bijectors` rejects un-charted `optimize = 5` plans).
- *Fallback:* Declined candidates remain in `state_vars` and fall through to Pass 5d (`PartialCenter` / `NonCenter`).

**Lean 4 Formalization, Scope & Citations.**
- [`NumenomicsPPL.helmert_interceptMean_collapse_fiberwise`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Passes/StructuralPasses.lean#L1438) (comparator-pinned: `PplStructuralPasses.json`, full prior-level `FiberwiseSoundRewrite`).
- [`NumenomicsPPL.helmert_isoGaussian_factorization`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Passes/StructuralPasses.lean#L1358) (comparator-pinned: `PplStructuralPasses.json`, partial proof of orthogonal prior factorization for Pass 5c).
- [`NumenomicsPlan.DiffRef.checkHelmertCollapse_admitted_iff`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/plan/NumenomicsPlan/Mcmc/DiffRef.lean#L890) (`plan_validator check-structural`, covering Pass 5b).
- *Citations:* Stan Development Team (2024); Gelman et al. (2013).

---

<a class="proof-anchor" id="pass-partial-non-center"></a>

### 1.11 Continuous Partial Centering & Hierarchical Non-Centering (Pass 5d)

**Rule IDs:** `pass5.partial_center`, `non_center_chart`

**Description & Mathematics.** For a hierarchical plate latent $\theta_g \sim \mathcal{N}(\mu, \sigma^2)$ with per-group centering exponent $\alpha_g \in [0, 1]$, Pass 5d reparameterizes

$$
\theta_g = \mu + \sigma^{\alpha_g} z_g, \qquad z_g \sim \mathcal{N}\!\big(0, \sigma^{2(1-\alpha_g)}\big), \qquad \log\left|\det\frac{\partial \theta}{\partial z}\right| = \sum_{g=1}^{G} \alpha_g \log \sigma.
$$

Setting $\alpha_g = 0$ recovers the centered parameterization; setting $\alpha_g = 1$ recovers full non-centering (`non_center_chart`). When data are supplied, `PartialCenter` estimates per-group empirical Fisher information $I_g$ and sets $\alpha_g = \operatorname{clamp}\big(1 / (1 + \hat{\tau}^2 I_g), 0, 1\big)$ (defaulting to $\alpha_g = 1$ if no grouped likelihood matches).

**Admission Conditions & Fallback.**
- Unconstrained real plate variable whose prior scale depends on a surviving latent parameter (funnel coupling), not eliminated or reserved by Passes 3–4.
- `PartialCenter` and `NonCenter` are mutually exclusive: `PartialCenter` runs when enabled and data are supplied; otherwise `NonCenter` runs with $\alpha = 1$.
- *Fallback:* Variables without latent-dependent prior scales remain unchanged.

**Lean 4 Formalization, Scope & Citations.**
- [`NumenomicsPPL.partialCenter_hierarchical_sound`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Passes/StructuralPasses.lean#L1705) (comparator-pinned: `PplStructuralPasses.json`, full `SoundRewrite`).
- [`NumenomicsPPL.nonCenter_sound`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Passes/NonCenter.lean#L181) (audited, full `SoundRewrite`).
- [`NumenomicsPlan.DiffRef.checkPartialCentering_admitted_iff`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/plan/NumenomicsPlan/Mcmc/DiffRef.lean#L939) (`plan_validator check-structural`).
- *Citations:* Papaspiliopoulos, Roberts & Sköld (2007), *A General Framework for the Parametrization of Hierarchical Models*; Yu & Meng (2011).

---

<a class="proof-anchor" id="pass-trunc-cens"></a>

### 1.12 Truncation & Censoring Modifiers (`| trunc`, `| cens`)

**Description & Mathematics.**
- **Truncation (`| trunc(L, U)`):** Restricts a base measure $\mu$ to $[L, U]$ with $\mu([L, U]) > 0$ by dividing the density by $\mu([L, U])$:
  $$
  \log p_{\text{trunc}}(y \mid \theta) = \log p(y \mid \theta) - \log Z_{\text{trunc}}(\theta),
  $$
  where $Z_{\text{trunc}} = F(U) - F(L)$ for continuous families and $Z_{\text{trunc}} = F(\lfloor U \rfloor) - F(\lceil L \rceil - 1)$ for discrete families on closed $[L, U]$. Values outside $[L, U]$ evaluate to $-\infty$ (`OutsideSupport`).
- **Censoring (`| cens(L, U)`):** Integrates out the unobserved latent value over the censoring region, adding $\log F(L)$ (left-censored), $\log(1 - F(U))$ (right-censored), or $\log(F(U) - F(L))$ (interval-censored).

**Admission Conditions & Fallback.**
- Normalization provenance (`audit_normalization_provenance`) rejects all factor modifiers (`| trunc`, `| cens`, `| weight`, `| mi`) from `ExactNorm` and tags the model `UpToConstant`. This prevents absolute marginal-likelihood publication while keeping posterior sampling exact.
- *Fallback:* Unsupported family/modifier combinations fail compilation cleanly.

**Lean 4 Formalization, Scope & Citations.**
- [`NumenomicsPPL.isProbabilityMeasure_truncatedMeasure`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Distributions/TruncCensSoundness.lean#L84), [`brms_lower_truncation_logDensity_shift`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Distributions/TruncCensSoundness.lean#L155), [`param_dependent_truncation_ratio_biased`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Distributions/TruncCensSoundness.lean#L249), [`rightCensored_marginalization_sound`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Distributions/TruncCensSoundness.lean#L418), [`leftCensored_marginalization_sound`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Distributions/TruncCensSoundness.lean#L434), [`intervalCensored_marginalization_sound`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Distributions/TruncCensSoundness.lean#L450) (comparator-pinned: `PplTruncCensSoundness.json`).
- *Scope boundary:* Discrete $\lceil L \rceil - 1$ / $\lfloor U \rfloor$ boundary arithmetic is verified in Rust differential tests against `numenomics-ref`.
- *Citations:* Bürkner (2017), *brms*; Gelman et al. (2013).

---

### 1.13 Implicit differentiation and grouped updates

For a residual $F(y,\theta)=0$ with invertible $F_y$, implicit differentiation gives $D_\theta y=-F_y^{-1}F_\theta$. For a cotangent $g$, solve $F_y^T v=g$ and return $-F_\theta^T v$. This is the local derivative at a regular solution. It does not establish convergence from a given initial guess.

[IftOtsuMultiGroup.lean](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Passes/IftOtsuMultiGroup.lean) covers the adjoint solve for `algebra_solver` (`ift_vjp_of_adjoint_solve`), stability results for `ode_bdf` (`bdf1_A_stable`, `bdf2_A_stable`, `bdf3_not_A_stable`), the Otsu variance decomposition and grouped rank-one updates (`rank1Batch_soundRewrite`).

## 2. Bijectors & Distributions

<a class="proof-anchor" id="bijectors-v010"></a>

### 2.1 Typed Support Bijectors (Pass 6)

Pass 6 maps every surviving constrained parameter from its constrained support to $\mathbb{R}^d$ once, adding the exact log-absolute-determinant Jacobian $\log|\det J(z)|$ (with analytic reverse-mode VJPs in `crates/numenomics-passes/src/runtime/bijectors.rs`):

| Support | Unconstrained Dim | Forward Map $x = T(z)$ | Log-Jacobian $\log\|\det J(z)\|$ |
| :--- | :--- | :--- | :--- |
| `lower(a)` | $1$ | $a + e^z$ | $z$ |
| `upper(b)` | $1$ | $b - e^z$ | $z$ |
| `interval(a, b)` | $1$ | $a + (b - a)\sigma(z)$ | $\log(b - a) + \log\sigma(z) + \log(1 - \sigma(z))$ |
| `ordered[K]` | $K$ | $x_0 = z_0,\; x_k = x_{k-1} + e^{z_k}$ | $\sum_{k=1}^{K-1} z_k$ |
| `positive_ordered[K]` | $K$ | $x_0 = e^{z_0},\; x_k = x_{k-1} + e^{z_k}$ | $\sum_{k=0}^{K-1} z_k$ |
| `zero_sum[K]` | $K - 1$ | $x = H z$ (orthonormal Helmert) | $0$ |
| `unit_vector[K]` | $K$ | $x = z / \|z\|_2$ with latent potential $-\tfrac{1}{2}\|z\|_2^2$ | $-\tfrac{1}{2}\|z\|_2^2$ (radial embedding) |
| `chol_cov[M, N]` | $MN - \tfrac{N(N-1)}{2}$ | $L_{ii} = e^{z_{ii}},\; L_{ij} = z_{ij}\;(i > j)$ | $\sum_{i=0}^{N-1} z_{ii}$ |
| `spd[D]` | $\tfrac{D(D+1)}{2}$ | $X = L(z) L(z)^\top$ | $D \log 2 + \sum_{i=0}^{D-1} (D - i + 1)\, z_{ii}$ |

`simplex[K]` (stick-breaking logit) and `chol_corr[D]` (LKJ Cholesky factor) follow the standard Stan parameterizations.

**Lean 4 Formalization, Scope & Citations.**
- 83 comparator-pinned theorems in `PplBijectors.json` ([`Bijectors/Library.lean`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Bijectors/Library.lean)): `posOrderedInv_posOrderedFwd`, `posOrderedJac_log_abs_det`, `helmertMatrix_isometry`, `platedZeroSumFwd_isometry`, `cholFactorInv_fwd`, `cholPackJac_log_abs_det_rect`, `spdBijectorJac_log_abs_det`, `unitVecProj_pushforward_orthogonal_invariant`, `vecLowerExpJac_log_abs_det`, `vecUpperNegExpJac_log_abs_det`, `vecIntervalLogitJac_log_abs_det`.
- *Scope boundary:* Existence and uniqueness of Cholesky factorization for arbitrary SPD matrices is not re-proved in the bijector library; Rust reverse-mode VJPs are verified by finite-difference and differential tests.
- *Citations:* Bartlett (1933); Muller (1959); Lewandowski, Kurowicka & Joe (2009); Stan Reference Manual (2024).

<a class="proof-anchor" id="distributions-v010"></a>

### 2.2 `CompiledDensity` Distributions, CDFs & Special Functions

Distribution families lower to `CompiledDensity` and are verified numerically against the independent `numenomics-ref` interpreter (`AUDIT_TOL = 1e-10`). `PplDistributions.json` pins 45 theorems ([`Distributions/Library.lean`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Distributions/Library.lean)) covering:
- `MvStudentT` vs. `MvStudentTChol` determinant, Mahalanobis form, and log-density equivalence (`mvStudentT_chol_logPdf_eq`).
- `BetaProportion(mu, kappa)` equivalence to `Beta(mu * kappa, (1 - mu) * kappa)` with exact mean and variance (`betaProportion_logPdf_eq`).
- Exact integral CDF/CCDF identities and tail-stable log-densities for `Logistic`, `Gumbel`, and `Pareto` (`logistic_cdf_eq`, `gumbel_cdf_eq`, `pareto_ccdf_eq`).
- Zero-inflated and hurdle count PMF normalization (`ziPmf_tsum_eq_one`, `hurdlePmf_tsum_eq_one`), paired with a counterexample showing that omitting the $1 - p(0)$ zero-truncation factor in a hurdle model yields total mass strictly less than 1 (`untruncatedHurdlePmf_tsum_ne_one`).
- *Scope boundary:* Special-function approximations (`inc_gamma`, `inc_beta`, `lgamma`, `erfcx`) in Rust are outside the Lean real-arithmetic proof and tested differentially.

---

### 2.3 Conformal maps and skew densities

[ConformalMobius.lean](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Bijectors/ConformalMobius.lean) proves the inverse identities `conformalMobius_left_inv` and `conformalMobius_right_inv` for a translation parameter inside the open unit ball.

[CirculantSkewT.lean](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Gaussian/CirculantSkewT.lean) also proves reflection, positivity, and normalization conditions for a skew tilt of a symmetric density (see [Section 1.8](#pass-circulant-gp) for the `pass5.circulant_gp_whiten` theorems in the same file).

## 3. Cascade Samplers & Diagnostics

<a class="proof-anchor" id="cascade-routing"></a>

### Reconstruction and kernel selection

When `reduced_dim == 0`, Cascade evaluates `log_density(&[])` once and draws exact conditional reconstructions (`Exact0D`). For `reduced_dim >= 1`, Cascade certifies a compiled density target, checks Stage-0 exact collapse and Layer-2 structural fast-paths, runs Phase-0 multi-start scouting and coordinate-symmetry folding, and dispatches to a specialized kernel or the `AdaptiveWalnuts` default.

<a class="proof-anchor" id="cascade-walnuts-nuts"></a>

### 3.1 Adaptive WALNUTS, NUTS & `OmelyanMn2` Symplectic Integrators

**Description & Mathematics.** `AdaptiveWalnuts` runs four warmup stages (Stages 0–2 adapt transports, mass matrix, and step size; Stage 3 freezes the metric permanently and adapts step size and integrator policy) followed by frozen production sampling.
- **WALNUTS micro-stepping:** Within each macro-step $h$, randomized dyadic micro-stepping tries $2^k$ leapfrog sub-steps ($k \le \min(\text{max\_halvings}, 10)$) with energy-error tolerance $\delta$ and symmetric energy guard $|H_{\text{end}} - H_{\text{start}}| \le B$.
- **`OmelyanMn2` 5-stage palindromic splitting:** For smooth dense-metric targets ($d \ge 64$), uses the minimum-norm second-order splitting with $\lambda = 0.1931833275037836$:
  $$
  \Phi_{\text{MN2}}(h) = D(\lambda h) \circ K\!\left(\tfrac{h}{2}\right) \circ D\big((1 - 2\lambda) h\big) \circ K\!\left(\tfrac{h}{2}\right) \circ D(\lambda h).
  $$

**Admission Conditions & Fallback.**
- Production WALNUTS disables (`halving_cap = 0`) only when all smooth-disable criteria hold (`v06_walnuts_smooth_disable`: zero late divergences, no active funnels/CondGaussian, no multi-copy symmetry, balanced tree depth, finite energy tails).
- Production `OmelyanMn2` requires `check_omelyan_mn2_production_gate`: frozen metric, symmetric $|\Delta H|$ guard, `max_dh > 0`, `num_steps >= 1`, unit stage weights, and `smooth_disable && halving_cap == 0`.
- *Fallback:* Whenever `check_omelyan_mn2_production_gate` rejects or WALNUTS activates, Cascade reverts to 1-stage `Leapfrog` and rescales step size by $0.5\times$. Chain initialization failure or `min_len < 2` abstains explicitly.

**Lean 4 Formalization, Scope & Citations.**
- [`Cascade.SkippingWalnuts.leapfrog_stopped_marginal_invariant_restrict`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Kernels/SkippingWalnuts.lean#L2823) (`SkippingWalnuts.json`, 120 theorems).
- [`Cascade.SkippingWalnutsGeneralMetric.omelyan_general_stopped_marginal_invariant_restrict`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Kernels/SkippingWalnutsGeneralMetric.lean#L1199) (`SkippingWalnutsGeneralMetric.json`, 46 theorems).
- [`NumenomicsPPL.omelyanMn2Rollout_hasFDerivAt_symplectic`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Kernels/OmelyanSymplectic.lean#L463), [`omelyanMn2Rollout_symGuard_integral_balance`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Kernels/OmelyanSymplectic.lean#L567) (`OmelyanSymplectic.json`, 32 theorems).
- [`NumenomicsPlan.DiffRef.checkOmelyanMn2Gate_admitted_iff`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/plan/NumenomicsPlan/Mcmc/DiffRef.lean#L1146), [`walnutsDeterministicStep_accepted_iff`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/plan/NumenomicsPlan/Mcmc/DiffRef.lean#L198), [`walnutsEnergyGuard_symm`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/plan/NumenomicsPlan/Mcmc/DiffRef.lean#L192).
- *Scope boundary:* Covers randomized WALNUTS micro-stepping (`walnuts_randomized = true`), general SPD inverse mass matrices, and fixed post-warmup tuning in exact real arithmetic; deterministic `ReversibilityRejected` paths and finite-precision rounding remain outside the kernel invariance theorem.
- *Citations:* Hoffman & Gelman (2014); Betancourt (2017); Bou-Rabee et al. (2025), *WALNUTS*; Omelyan, Mryglod & Folk (2003).

---

<a class="proof-anchor" id="cascade-ess-asis"></a>

### 3.2 Elliptical Slice Sampling + ASIS (`CascadeKernel::EssAsis`)

**Description & Mathematics.** For uncollapsed Gaussian processes (e.g., Poisson or Bernoulli likelihoods), Pass 2d alternates:
1. $n_f$ gradient-free Elliptical Slice Sampling (ESS) steps updating latent function $f \sim \mathcal{N}(\mu(\phi), \Sigma(\phi))$ along shifted ellipses $f'(\theta) = \mu + (f - \mu)\cos\theta + \nu\sin\theta$ ($\nu \sim \mathcal{N}(0, \Sigma)$) using Murray–Adams–MacKay bracket shrinkage.
2. Ancillarity-Sufficiency Interweaving (ASIS) updating hyperparameters $\phi$ in both centered coordinates $(f, \phi)$ and whitened non-centered coordinates $(z = L(\phi)^{-1}(f - \mu), \phi)$ via Vihola RAM.

**Admission Conditions & Fallback.**
- Compiler-verified uncollapsed GP with $4 \le \dim(f) \le 512$, $1 \le \dim(\phi) \le 8$, no unsupported modifiers, and 8-probe certification within $10^{-9}$.
- **Warmup-only selection gate:** Admits into production strictly if warmup mean ESS likelihood evaluations per step $\le 7.5$ (`7500 / 1000`) and $\max(\text{RAM}_{c}, \text{RAM}_{nc}) \ge 0.02$. Default `n_f_steps = 16`.
- *Fallback:* Declines during warmup fall through cleanly to standard Cascade routing. Production failures after warmup freezes the route, or post-sampling oracle audit failures, abstain explicitly (never re-routing, because state-dependent kernel switching breaks stationarity).

**Lean 4 Formalization, Scope & Citations.**
- [`NumenomicsPPL.shiftedEllipseRot_preserves_gaussJoint`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Kernels/EllipticalAsis.lean#L416), [`essShrinkSeq_shift_equivariance`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Kernels/EllipticalAsis.lean#L575), [`asisInterweaveKernel_soundRewrite`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Kernels/EllipticalAsis.lean#L765) (`EllipticalAsis.json`, 34 theorems).
- [`NumenomicsPPL.essAsisSharpnessGate_invariant`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Kernels/OmelyanSymplectic.lean#L695), [`stateDependentKernelSwitch_breaks_invariance`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Kernels/OmelyanSymplectic.lean#L734) (`OmelyanSymplectic.json`).
- [`NumenomicsPlan.DiffRef.selectEssAsisOrWalnuts_eq_essAsis_iff`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/plan/NumenomicsPlan/Mcmc/DiffRef.lean#L1090) (`plan_validator check-sampler-gates`).
- *Citations:* Murray, Adams & MacKay (2010), *Elliptical Slice Sampling*; Yu & Meng (2011), *ASIS*.

---

<a class="proof-anchor" id="cascade-frozen-imh"></a>

### 3.3 Frozen Defensive Student-t Mixture IMH (`CascadeKernel::FrozenStudentImh`)

**Description & Mathematics.** Uses a frozen defensive Student-$t$ mixture proposal $q(x) = \sum_k w_k q_k(x)$ with exact Metropolis–Hastings acceptance using the **full** mixture density:

$$
\alpha(x, x') = \min\!\left(1, \frac{\pi(x') q(x)}{\pi(x) q(x')}\right).
$$

When $q$ satisfies the uniform tail ratio floor $q(x) / \pi(x) \ge \delta > 0$, the transition kernel satisfies a Doeblin minorization and contracts in $L^1$ at geometric rate $(1 - \delta)^k$. Production applies pilot-calibrated thinning ($1 \dots 8$) interleaved with a state-independent mixture RWMH step every 16 draws.

**Admission Conditions & Fallback.**
- $d \le 96$, no pruned trap clusters (`!(n_raw >= 3 && n_pruned > 0)`).
- Two-radius affine radial score probe (doubling ratio $\le 1.35$, $\ge 3/4$ random hits, product-$t$ anisotropy guard, conservative $0.5 \le \nu_{\text{cons}} = 0.95 \hat{\nu} \le 12$), or clean low-D multimodal light tails ($d \le 16$, $\ge 2$ modes or symmetry orbit, $\nu = 30$ with 5% defensive $\nu = 3$).
- Far-shell normalized gradient residual $\le 0.25$ across shells $r_{\text{far}}, 4 r_{\text{far}}, 16 r_{\text{far}}$ and 96-draw held-out pilot acceptance $\ge 0.70$, relative ESS $\ge 0.35$, $\max w / \bar{w} \le 5.0$, and PSIS $\hat{k} \le 0.50$.
- *Fallback:* Any gate failure falls through to `RowMhmc`, `MultiChartBridge`, or `AdaptiveWalnuts`.

**Lean 4 Formalization, Scope & Citations.**
- [`NumenomicsPPL.frozenMixture_imh_detailed_balance`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Kernels/MixtureImh.lean#L101), [`doeblin_minorization_l1_geometric`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Kernels/MixtureImh.lean#L270) (`MixtureImh.json`, 12 theorems), and [`Cascade.Bridges.CrossFitBridgeAndImhThin.imh_thinned_iat_le_two`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Bridges/CrossFitBridgeAndImhThin.lean#L361) (audited).
- *Citations:* Owen & Zhou (2000); Vehtari et al. (2024), *PSIS*; Suwa & Todo (2010).

---

<a class="proof-anchor" id="cascade-row-mhmc"></a>

### 3.4 Random-Origin Split-Harmonic Windowed HMC (`CascadeKernel::RowMhmc`)

**Description & Mathematics.** Splits the Hamiltonian into an exact harmonic reference (mode-centered Gaussian with precision $A = a I + V \Lambda V^\top$, solved analytically in closed form) and a residual potential kick, selecting from a window of length $L$ whose origin is randomized uniformly over $\{0,\dots,L-1\}$ using antithetic weights $P^\eta_{ab} = w_b(1 - \eta \langle u_a, u_b \rangle)$.

**Admission Conditions & Fallback.**
- Unimodal targets with constant Hessian verified by Phase-0 scout ($1 \le d \le 1024$, 4-direction HVP constancy tolerance $5 \times 10^{-4}$, skew symmetry, far-shell linearity) and budget `v06_row_exact_hessian_affordable` ($\text{warm\_left} \ge \max(128, 2d + 128)$).
- Uses exact Hessian Cholesky whitening when global Gaussian discrepancy $\le 0.15$; otherwise fits DPLR harmonic directions (rank $\le 4$) gated by a 16-step retune acceptance floor ($\ge 0.40$).
- *Fallback:* Whitening failure or discrepancy $> 0.15$ falls through to Pathfinder/NUTS; DPLR acceptance $< 0.40$ reverts to isotropic harmonic splitting.

**Lean 4 Formalization, Scope & Citations.**
- [`Cascade.SplitHarmonicWindow.randomOriginWindow2_detailed_balance`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Kernels/SplitHarmonicWindow.lean#L498), [`fixedOriginWindow2_violates_detailed_balance`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Kernels/SplitHarmonicWindow.lean#L446) (`SplitHarmonicWindow.json`, 29 theorems).
- *Scope boundary:* Random-origin detailed balance is proved for $L = 2$ and finite antithetic variance dominance for all $L$; general-$L$ composed continuous-space invariance is tracked as an open challenge in `comparator/README.md`.
- *Citations:* Neal (1994), *An Improved Acceptance Procedure for the Hybrid Monte Carlo Algorithm*.

---

<a class="proof-anchor" id="cascade-mams-guard"></a>

### 3.5 Metropolis-Adjusted Microcanonical Sampler (MAMS)

**Description & Mathematics.** Integrates isokinetic dynamics on $\mathbb{R}^d \times S^{d-1}$ with unit-norm velocity $u \in S^{d-1}$, accepting proposals with Jacobian-weighted Metropolis–Hastings ratio and symmetric energy guard:

$$
|\Delta E| \le B \quad (B = 1000.0), \qquad |\eta_{\text{start}}| \le 16.0 \;\land\; |\eta_{\text{end}}| \le 16.0.
$$

**Routing Status & Fallback.**
- The ordinary fixed-horizon Cascade router does not select scalar MAMS. The standalone `run_mams_*` functions are separate from the four-lane route available with [`target_ess`](#target-ess).
- *Fallback:* $d = 1$ uses 1D leapfrog HMC; divergent proposals reject and negate velocity $u \leftarrow -u$ before partial spherical refresh.

**Lean 4 Formalization, Scope & Citations.**
- [`NumenomicsPPL.symGuardAccept_mams_detailed_balance`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Kernels/MamsGuard.lean#L692), [`asymGuardAccept_breaks_detailed_balance`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Kernels/MamsGuard.lean#L723) (`MamsGuard.json`, 26 theorems).
- `mamsMn2Rollout_symGuard_detailed_balance` extends the result to the symmetric guard on the MN2 rollout. The statement assumes the specified real-valued dynamics.
- *Citations:* Robnik et al. (2023); Robnik & Seljak (2025), *MAMS*; Omelyan, Mryglod & Folk (2003).

---

<a class="proof-anchor" id="cascade-basin-bridge-symmetry"></a>

### 3.6 Basin Exploration, Meng–Wong Bridge Evidence, Symmetry Folding & Transports

**Description & Mathematics.**
- **Basin exploration & Meng–Wong bridge:** For $1 \le d \le 80$ (unconditional) or $81 \le d \le 128$ (when Phase-0 flags multimodality; never for $d > 128$), explorers discover basins and weigh log-mass via the Meng–Wong bridge identity. A basin is dropped only when an anytime e-value certifies its mass lies $> 15.0$ nats below the whole-target lower bound at false-drop level $10^{-3}$.
- **Fail-closed bridge & calibration guards:** Single-chain basins without an independent pilot and fork-derived pairs pin $\text{upper} = +\infty$ (never dropped). Frozen-pilot bridges with collapsed overlap or upper gap $> 25$ nats reject to `None`. When uncalibrated wide-interval basins ($> 35$ nats) coexist with calibrated basins, `assign_chains` reserves at least $\lceil C/2 \rceil$ chains for calibrated basins.
- **Coordinate symmetry:** Discovers signed-permutation symmetries $g \in \mathcal{G}$ preserving $\pi$, folds equivalent basins during exploration, verifies invariance in Stage 1, and randomizes draws across $\mathcal{G}$ after sampling. Refutation restarts `run_cascade_core_mut` from scratch with `enable_symmetry = false` and a fresh seed.
- **Exact Stage-0 1D Squeeze Rejection & Layer-2 Transports:** On 1D/2D collapsed Gaussian cores passing 4 probes to $10^{-11}$, `SqueezeRejection1D` draws exact `TV = 0` samples with outward-rounded `[log_z_lb, log_z_ub]` enclosures. Layer-2 also provides certified triangular `transport.sparse_gaussian` (SV) and `transport.guarded_bym2` spatial transports.
- **Diagnostics & Evidence Publication:** Post-sampling audits verify up to 16 compiled draws per chain against the raw oracle (`LP_TOL = 1e-4`; failure discards draws and reruns black-box). Absolute `log_z` is published strictly when `NormalizationProvenance == Exact` and $\text{MCSE} < 0.3$. Convergence uses rank-normalized split-$\widehat{R}$ and bulk/tail ESS.

**Lean 4 Formalization, Scope & Citations.**
- [`Cascade.Transforms.BasinEvidence.log_mass_eq_bridge`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Transforms/BasinEvidence.lean#L219), [`wrong_drop_measure_le`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Transforms/BasinEvidence.lean#L799) (`BasinEvidence.json`, 42 theorems).
- [`Cascade.Transforms.CoordinateSymmetry.spread_restores_iff`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Transforms/CoordinateSymmetry.lean#L313) (`CoordinateSymmetry.json`, 24 theorems).
- [`Cascade.MultiChartTailBridge.modeJumpKernel_detailed_balance`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Bridges/MultiChartTailBridge.lean#L377) (`MultiChartTailBridge.json`, 24 theorems).
- [`Cascade.Transforms.SqueezeRejection.piecewise_squeeze_rejection_exact`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Transforms/SqueezeRejection.lean#L76), [`SparseGaussian.map_backSolve_joint`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Transforms/SparseGaussian.lean#L144), [`GuardedTransport.map_guardedSemi_joint`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Transforms/GuardedTransport.lean#L104) (audited).
- *Citations:* Meng & Wong (1996); Syed et al. (2022); Riebler et al. (2016), *BYM2*; Vehtari et al. (2021).

---

<a class="proof-anchor" id="target-ess"></a>

### 3.7 Adaptive horizons and nested diagnostics

With `target_ess`, a discarded pilot estimates effective samples per draw $r$. For $C$ chains, safety factor $s$ and target $T$, the planned length per chain is $\lceil sT/(Cr)\rceil$ subject to configured bounds. Diagnostics run after a complete chunk. By default an under-mixed chunk is discarded and the next horizon doubles. The optional geometric extension retains chunks and has a different stopping rule.

[TargetEssStopping.lean](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Stopping/TargetEssStopping.lean) proves `finite_martingale_optional_stopping` under its bounded stopping hypotheses. The identity `stopped_ratio_bias_covariance_identity` explains why dividing by a random length can introduce bias even when the stopped sum has mean zero.

Warmup can select `LockstepW4Mams` with $W=4$ lanes per superchain. The metric, step size and topology freeze before production. `lockstepW4_sharedWarmup_invariant` treats the product kernel conditional on the frozen choices. `mamsMn2Rollout_symGuard_detailed_balance` covers the guarded integrator. Nested $\widehat R$ compares variation between and within superchains. `nestedRhatSq_ge_one` bounds its square from below under the stated variance conditions. This diagnostic cannot certify convergence.

### 3.8 Learned proposals

[NeuralMcmc.lean](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/Cascade/Kernels/NeuralMcmc.lean) proves detailed balance for a proposal mixture with the specified reverse probability (`epistemicMixture_mh_detailed_balance`) and stationarity for independent multiple-try Metropolis (`imtmKernel_stationary`). `freezeGuard_householderHmc_invariant` conditions on the frozen preconditioner. Updating it from production draws can violate stationarity.

<a class="proof-anchor" id="pfn-v2"></a>

### 3.9 Predictive laws

For a symmetric block covariance with positive definite context block $A$ and Schur complement $S = D - B^\top A^{-1} B$, [PfnV2SchurMesa.lean](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Passes/PfnV2SchurMesa.lean) proves the block LDU congruence ([`schur_ldu_congruence`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Passes/PfnV2SchurMesa.lean#L1327)), block positive definiteness ([`symBlockMat_posDef_of_schur`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Passes/PfnV2SchurMesa.lean#L1351)), and determinant factorization ([`symBlockMat_det_eq_schur`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Passes/PfnV2SchurMesa.lean#L1418)). It also proves positive definiteness of the scale-mixture component covariance $\Sigma_e + \lambda \operatorname{diag}(\sigma^2)$ ([`schurCompCov_posDef`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Passes/PfnV2SchurMesa.lean#L1565)), row-permutation invariance of the weighted iteration ([`mesaIterate_perm_invariant`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Passes/PfnV2SchurMesa.lean#L313)), and the coupling change of variables ([`couplingLayer_soundRewrite`](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/src/NumenomicsPPL/Passes/PfnV2SchurMesa.lean#L1004)). These identities leave the statistical fit of [PFN v2](/docs/inference/pfn-v2/) to empirical evaluation.

## 4. Plan checks and trusted computing base

<a class="proof-anchor" id="plan-validator-tcb"></a>

### Reference predicates

[DiffRef.lean](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/plan/NumenomicsPlan/Mcmc/DiffRef.lean) relates executable decisions to their specifications. For example, `checkTargetEssGate_admitted_iff` characterizes the adaptive schedule gate, including frozen choices and the exclusion of mid-chunk decisions. [GpuArtifactRef.lean](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/lean/plan/NumenomicsPlan/Sbi/GpuArtifactRef.lean) proves `checkNumsbiArtifactContract_sound` for [SBI artifact evidence](/docs/inference/sbi/#artifact-and-training-backends).

The trusted computing base includes the Lean toolchain, dependencies, exporter, sandbox and verification scripts. The axiom audit allows `propext`, `Classical.choice` and `Quot.sound`. See [TRUSTED.md](https://github.com/Numenomics/pudding/blob/9de03da57ee1135a895d2e504d146e7632fd81d3/TRUSTED.md) for the assumptions.

The proofs apply to the mathematical definitions. Differential tests compare Rust with the reference predicates on finite inputs. Remaining assumptions include the translation to Rust, numerical operations outside proved error bounds, library functions and finite-precision randomness. A replayed certificate cannot establish finite-chain convergence.

---

## 5. References

- Bartlett, M. S. (1933). On the Theory of Statistical Regression. *Proceedings of the Royal Society of Edinburgh*, 53:260–283. [doi:10.1017/S0370164600015637](https://doi.org/10.1017/S0370164600015637)
- Betancourt, M. (2017). A Conceptual Introduction to Hamiltonian Monte Carlo. [arXiv:1701.02434](https://arxiv.org/abs/1701.02434)
- Bou-Rabee, N., Carpenter, B., Liu, S., & Oberdörster, S. (2025). The Within-Orbit Adaptive Leapfrog No-U-Turn Sampler (WALNUTS). [arXiv:2506.18746](https://arxiv.org/abs/2506.18746)
- Bürkner, P.-C. (2017). brms: An R Package for Bayesian Multilevel Models Using Stan. *Journal of Statistical Software*, 80(1):1–28. [doi:10.18637/jss.v080.i01](https://doi.org/10.18637/jss.v080.i01)
- Frühwirth-Schnatter, S. (1994). Data Augmentation and Dynamic Linear Models. *Journal of Time Series Analysis*, 15(2):183–202. [doi:10.1111/j.1467-9892.1994.tb00184.x](https://doi.org/10.1111/j.1467-9892.1994.tb00184.x)
- Gelman, A., Carlin, J. B., Stern, H. S., Dunson, D. B., Vehtari, A., & Rubin, D. B. (2013). *Bayesian Data Analysis* (3rd ed.). Chapman and Hall/CRC.
- Hoffman, M. D., & Gelman, A. (2014). The No-U-Turn Sampler: Adaptively Setting Path Lengths in Hamiltonian Monte Carlo. *JMLR*, 15(47):1593–1623. [jmlr.org](https://jmlr.org/papers/v15/hoffman14a.html)
- Lewandowski, D., Kurowicka, D., & Joe, H. (2009). Generating Random Correlation Matrices Based on Vines and Extended Onion Method. *Journal of Multivariate Analysis*, 100(9):1989–2001. [doi:10.1016/j.jmva.2009.04.008](https://doi.org/10.1016/j.jmva.2009.04.008)
- Meng, X.-L., & Wong, W. H. (1996). Simulating Ratios of Normalizing Constants via a Simple Identity. *Statistica Sinica*, 6(4):831–860.
- Muller, M. E. (1959). A Note on a Method for Generating Points Uniformly on N-Dimensional Spheres. *Communications of the ACM*, 2(4):19–20. [doi:10.1145/377939.377946](https://doi.org/10.1145/377939.377946)
- Murray, I., Adams, R. P., & MacKay, D. J. C. (2010). Elliptical Slice Sampling. *AISTATS*, PMLR 9:541–548. [arXiv:1001.0175](https://arxiv.org/abs/1001.0175)
- Neal, R. M. (1994). An Improved Acceptance Procedure for the Hybrid Monte Carlo Algorithm. *Journal of Computational Physics*, 111(1):194–203. [doi:10.1006/jcph.1994.1054](https://doi.org/10.1006/jcph.1994.1054)
- Omelyan, I. P., Mryglod, I. M., & Folk, R. (2003). Symplectic analytically integrable decomposition algorithms. *Computer Physics Communications*, 151(3):272–314. [doi:10.1016/S0010-4655(02)00754-3](https://doi.org/10.1016/S0010-4655(02)00754-3)
- Owen, A., & Zhou, Y. (2000). Safe and Effective Importance Sampling. *JASA*, 95(449):135–143. [doi:10.1080/01621459.2000.10473909](https://doi.org/10.1080/01621459.2000.10473909)
- Papaspiliopoulos, O., Roberts, G. O., & Sköld, M. (2007). A General Framework for the Parametrization of Hierarchical Models. *Statistical Science*, 22(1):59–73. [doi:10.1214/088342307000000014](https://doi.org/10.1214/088342307000000014)
- Rabiner, L. R. (1989). A Tutorial on Hidden Markov Models and Selected Applications in Speech Recognition. *Proceedings of the IEEE*, 77(2):257–286. [doi:10.1109/5.18626](https://doi.org/10.1109/5.18626)
- Rasmussen, C. E., & Williams, C. K. I. (2006). *Gaussian Processes for Machine Learning*. MIT Press.
- Riebler, A., Sørbye, S. H., Simpson, D., & Rue, H. (2016). An Intuitive Bayesian Spatial Model for Disease Mapping That Accounts for Scaling. *Statistical Methods in Medical Research*, 25(4):1145–1165. [doi:10.1177/0962280216660421](https://doi.org/10.1177/0962280216660421)
- Robnik, J., De Luca, G. B., Silverstein, E., & Seljak, U. (2023). Microcanonical Hamiltonian Monte Carlo. *JMLR*, 24(311):1–34. [arXiv:2212.08549](https://arxiv.org/abs/2212.08549)
- Robnik, J., & Seljak, U. (2025). Metropolis-Adjusted Microcanonical Hamiltonian Monte Carlo. [arXiv:2503.01707](https://arxiv.org/abs/2503.01707)
- Saatçi, Y. (2012). *Scalable Inference for Structured Gaussian Process Models*. PhD thesis, University of Cambridge.
- Stan Development Team (2024). *Stan Reference Manual: Constraint Transforms and QR Reparameterization*. [mc-stan.org](https://mc-stan.org/docs/reference-manual/transforms.html)
- Suwa, H., & Todo, S. (2010). Markov Chain Monte Carlo Method without Detailed Balance. *Physical Review Letters*, 105(12):120603. [doi:10.1103/PhysRevLett.105.120603](https://doi.org/10.1103/PhysRevLett.105.120603)
- Syed, S., Bouchard-Côté, A., Deligiannidis, G., & Doucet, A. (2022). Non-Reversible Parallel Tempering. *JRSS-B*, 84(2):321–350. [doi:10.1111/rssb.12464](https://doi.org/10.1111/rssb.12464)
- Takahashi, K., Fagan, J., & Chen, M.-S. (1973). Formation of a Sparse Bus Impedance Matrix and Its Application to Short Circuit Study. *8th PICA Conference Proceedings*, pp. 63–69.
- Vehtari, A., Gelman, A., Simpson, D., Carpenter, B., & Bürkner, P.-C. (2021). Rank-Normalization, Folding, and Localization: An Improved $\widehat{R}$ for Assessing Convergence of MCMC. *Bayesian Analysis*, 16(2):667–718. [doi:10.1214/20-BA1221](https://doi.org/10.1214/20-BA1221)
- Vehtari, A., Simpson, D., Gelman, A., Yao, Y., & Gabry, J. (2024). Pareto Smoothed Importance Sampling. *JMLR*, 25(72):1–58. [jmlr.org](https://jmlr.org/papers/v25/19-556.html)
- West, D. H. D. (1979). Updating Mean and Variance Estimates: An Improved Method. *Communications of the ACM*, 22(9):532–535. [doi:10.1145/359146.359153](https://doi.org/10.1145/359146.359153)
- Wilson, J. T., Borovitskiy, V., Terenin, A., Mostowsky, P., & Deisenroth, M. P. (2020). Efficiently Sampling Functions from Gaussian Process Posteriors. *ICML*, PMLR 119:10292–10302. [arXiv:2002.09309](https://arxiv.org/abs/2002.09309)
- Yu, Y., & Meng, X.-L. (2011). To Center or Not to Center: That Is Not the Question—An Ancillarity-Sufficiency Interweaving Strategy (ASIS). *JCGS*, 20(3):531–570. [doi:10.1198/jcgs.2011.203main](https://doi.org/10.1198/jcgs.2011.203main)
