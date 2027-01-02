// Generates src/content/docs/reference/*.md from the numenomics source tree.
//
//   npm run generate:reference            rewrite the pages
//   npm run generate:reference -- --check fail if the committed pages are stale
//
// The source is read from ../../../numenomics, or from $NUMENOMICS_DIR. Without a checkout the
// committed pages are kept, so the site builds on its own. Every name found in the source needs
// a description, either from its doc comment or from the tables below; a missing one is an error.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = process.env.NUMENOMICS_DIR ?? join(HERE, '..', '..', '..', 'numenomics');
const OUT = join(HERE, '..', 'src', 'content', 'docs', 'reference');
const CHECK = process.argv.includes('--check');

if (!existsSync(join(SRC, 'crates', 'numenomics-syntax'))) {
  console.log(`generate-reference: no numenomics checkout at ${SRC}; keeping the committed pages`);
  process.exit(0);
}

const fail = (message) => {
  throw new Error(`generate-reference: ${message}`);
};
const read = (path) => readFileSync(join(SRC, path), 'utf8');

/** Text between two markers; both must exist. */
function between(text, start, end, what) {
  const a = text.indexOf(start);
  if (a === -1) fail(`${what}: \`${start}\` not found`);
  const b = text.indexOf(end, a + start.length);
  if (b === -1) fail(`${what}: \`${end}\` not found`);
  return text.slice(a + start.length, b);
}

/** All matches of `re`; none at all means the source has changed shape. */
function matches(text, re, what) {
  const found = [...text.matchAll(re)];
  if (found.length === 0) fail(`${what}: no match for ${re}`);
  return found;
}

/** Looks up `key`, and marks it used so that stale entries are reported. */
function describer(table, what) {
  const unused = new Set(Object.keys(table));
  return {
    get(key) {
      if (!(key in table)) fail(`${what} \`${key}\` has no description`);
      unused.delete(key);
      return table[key];
    },
    done() {
      if (unused.size) fail(`${what}: described but not in the source: ${[...unused].join(', ')}`);
    },
  };
}

const cell = (text) => text.replaceAll('|', '\\|');
const table = (head, rows) =>
  [head, head.map(() => '---'), ...rows].map((r) => `| ${r.map(cell).join(' | ')} |`).join('\n');
const code = (text) => `\`${text}\``;
const sentence = (text) => {
  const t = text.trim();
  return /[.!?]$/.test(t) ? t : `${t}.`;
};
const camel = (variant) => variant.trim();

// ---------------------------------------------------------------------------
// Distributions
// ---------------------------------------------------------------------------

const DISTRIBUTIONS = {
  'Continuous, whole real line': {
    normal: ['Normal. `sigma` is a standard deviation.', 'real'],
    student_t: ['Student-t with `nu` degrees of freedom, location `mu`, scale `sigma`.', 'real'],
    cauchy: ['Cauchy with location and scale.', 'real'],
    laplace: ['Laplace (double exponential) with scale `b`.', 'real'],
    asym_laplace: ['Asymmetric Laplace for quantile regression at quantile `p`.', 'real'],
    skew_normal: ['Skew-normal with location `xi`, scale `omega`, shape `alpha`.', 'real'],
    exgaussian: ['Normal plus an independent exponential.', 'real'],
    gen_extreme_value: ['Generalized extreme value with shape `xi`.', 'depends on `xi`'],
    logistic: ['Logistic with location `mu` and scale `s`.', 'real'],
    gumbel: ['Gumbel (maximum extreme value) with location `mu` and scale `beta`.', 'real'],
    von_mises: ['Circular normal with concentration `kappa`.', 'angle in radians'],
  },
  'Continuous, positive': {
    half_normal: ['Normal(0, `sigma`) folded to positive values.', '> 0'],
    half_student_t: ['Student-t centered at 0, folded to positive values.', '> 0'],
    half_cauchy: ['Cauchy centered at 0, folded to positive values.', '> 0'],
    exponential: ['Exponential with a rate (mean `1 / rate`).', '> 0'],
    gamma: ['Gamma with shape `alpha` and rate `beta`.', '> 0'],
    inv_gamma: ['Inverse gamma with shape `alpha` and scale `beta`.', '> 0'],
    log_normal: ['Log-normal; `mu` and `sigma` are on the log scale.', '> 0'],
    weibull: ['Weibull with shape `alpha` and scale `sigma`.', '> 0'],
    scaled_inv_chi_square: ['Scaled inverse chi-square with scale `s`.', '> 0'],
    beta_prime: ['Beta prime.', '> 0'],
    frechet: ['Fréchet with shape `alpha` and scale `sigma`.', '> 0'],
    pareto: ['Pareto (type I) with minimum `m` and shape `alpha`.', '>= `m`'],
    gompertz: ['Gompertz survival time.', '> 0'],
    inv_gaussian: ['Inverse Gaussian with mean `mu` and shape `lambda`.', '> 0'],
    shifted_lognormal: ['Log-normal shifted by the non-decision time `ndt`.', '> `ndt`'],
    wiener: [
      'First-passage time at the upper boundary: separation `alpha`, non-decision time `tau`, bias `beta`, drift `delta`.',
      '> `tau`',
    ],
  },
  'Continuous, bounded': {
    beta: ['Beta.', '(0, 1)'],
    beta_proportion: ['Beta with mean `mu` and precision `kappa`.', '(0, 1)'],
    kumaraswamy: ['Kumaraswamy.', '(0, 1)'],
    uniform: ['Uniform.', '(`lo`, `hi`)'],
  },
  'Binary and binomial': {
    bernoulli: ['Bernoulli with a probability.', '0, 1'],
    bernoulli_logit: ['Bernoulli with log-odds `eta`.', '0, 1'],
    binomial: ['Successes in `n` trials with probability `p`.', '0 to `n`'],
    binomial_logit: ['Successes in `n` trials with log-odds `eta`.', '0 to `n`'],
    beta_binomial: ['Binomial with a beta-distributed probability.', '0 to `n`'],
    beta_binomial_logit: ['Beta-binomial with log-odds `eta` and precision `phi`.', '0 to `n`'],
  },
  Counts: {
    poisson: ['Poisson with mean `lambda`.', '0, 1, 2, …'],
    poisson_log: ['Poisson with log mean `eta`.', '0, 1, 2, …'],
    neg_binomial_2: ['Negative binomial with mean `mu` and dispersion `phi`.', '0, 1, 2, …'],
    neg_binomial_2_log: ['Negative binomial with log mean `eta`.', '0, 1, 2, …'],
    zero_inflated_poisson: ['Poisson with an extra probability `theta` of 0.', '0, 1, 2, …'],
    zero_inflated_neg_binomial: ['`neg_binomial_2` with an extra probability `theta` of 0.', '0, 1, 2, …'],
    hurdle_poisson: ['0 with probability `theta`, else a Poisson count above 0.', '0, 1, 2, …'],
    hurdle_neg_binomial: ['0 with probability `theta`, else a `neg_binomial_2` count above 0.', '0, 1, 2, …'],
  },
  'Categorical and ordinal': {
    categorical: ['Category with probabilities `probs` (a simplex).', '0 to K-1'],
    categorical_logit: ['Category with unnormalized log-probabilities.', '0 to K-1'],
    multinomial: ['Count vector with probabilities `probs`.', '`int[K]`'],
    multinomial_logit: ['Count vector with unnormalized log-probabilities.', '`int[K]`'],
    dirichlet_multinomial: ['Multinomial with Dirichlet-distributed probabilities.', '`int[K]`'],
    ordered_logistic: ['Cumulative logit with ordered cutpoints `c`.', '0 to K'],
    ordered_probit: ['Cumulative probit with ordered cutpoints `c`.', '0 to K'],
    ordered_sratio: ['Stopping ratio with cutpoints `c`.', '0 to K'],
    ordered_cratio: ['Continuation ratio with cutpoints `c`.', '0 to K'],
    ordered_acat: ['Adjacent category with cutpoints `c`.', '0 to K'],
  },
  'Vectors and matrices': {
    dirichlet: ['Dirichlet with concentrations `alpha`.', '`simplex[K]`'],
    mv_normal: ['Multivariate normal with a covariance matrix or kernel.', '`real[D]`'],
    mv_normal_chol: ['Multivariate normal with a lower Cholesky factor of the covariance.', '`real[D]`'],
    mv_normal_prec: ['Multivariate normal with a precision matrix.', '`real[D]`'],
    mv_student_t: ['Multivariate Student-t with `nu` degrees of freedom and a scale matrix.', '`real[D]`'],
    mv_student_t_chol: ['Multivariate Student-t with a lower Cholesky factor of the scale matrix.', '`real[D]`'],
    lkj_corr_chol: ['LKJ prior on the Cholesky factor of a correlation matrix.', '`chol_corr[D]`'],
  },
};

function distributions() {
  const src = read('crates/numenomics-model/src/factor.rs');
  const enumBody = between(src, 'pub enum DistFamily {', '\n}', 'DistFamily');
  const signatures = new Map(
    matches(enumBody, /\/\/\/ `([a-z0-9_]+)\(([^)]*)\)`[^\n]*\n\s*(\w+),/g, 'DistFamily').map((m) => [
      m[1],
      { args: m[2], variant: camel(m[3]) },
    ]),
  );
  const names = matches(
    between(src, 'pub fn from_name(name: &str) -> Option<Self> {', '_ => None', 'from_name'),
    /"([a-z0-9_]+)" => Some\(Self::(\w+)\)/g,
    'from_name',
  );
  const arity = new Map();
  const arityBody = between(src, 'pub const fn arity(self) -> usize {', '\n    }', 'arity');
  for (const [, variants, n] of matches(arityBody, /((?:\s*\|?\s*Self::\w+)+)\s*=> (\d+)/g, 'arity')) {
    for (const [, v] of variants.matchAll(/Self::(\w+)/g)) arity.set(v, Number(n));
  }
  const described = describer(
    Object.assign({}, ...Object.values(DISTRIBUTIONS)),
    'distribution',
  );
  for (const [, name, variant] of names) {
    described.get(name);
    const sig = signatures.get(name);
    if (!sig || sig.variant !== variant) fail(`distribution \`${name}\` has no documented signature`);
    if (sig.args.split(',').length !== arity.get(variant)) {
      fail(`distribution \`${name}\`: signature (${sig.args}) disagrees with arity ${arity.get(variant)}`);
    }
  }
  described.done();
  const sections = Object.entries(DISTRIBUTIONS).map(([title, group]) => {
    const rows = Object.entries(group).map(([name, [about, support]]) => [
      code(`${name}(${signatures.get(name).args})`),
      about,
      support,
    ]);
    return `### ${title}\n\n${table(['Distribution', 'Description', 'Values'], rows)}`;
  });
  return { count: names.length, text: sections.join('\n\n') };
}

// ---------------------------------------------------------------------------
// Functions
// ---------------------------------------------------------------------------

/** Functions handled one by one in `lower_call`. */
const SPECIAL = {
  zeros: ['Arrays and linear algebra', 'zeros(Dim, ...)', 'Array of zeros.'],
  ones: ['Arrays and linear algebra', 'ones(Dim, ...)', 'Array of ones.'],
  expand: ['Arrays and linear algebra', 'expand(x, Dim)', 'Repeats `x` along a new dimension.'],
  dot: ['Arrays and linear algebra', 'dot(a, b)', 'Dot product; the same as `a @ b`.'],
  transpose: ['Arrays and linear algebra', 'transpose(m)', 'Swaps the two dimensions of a matrix.'],
  diag: [
    'Arrays and linear algebra',
    'diag(v)',
    'Diagonal matrix of a vector. For a scalar, name the dimension: `diag(s, Dim)`.',
  ],
  kron: [
    'Arrays and linear algebra',
    'kron(A, B)',
    'Kronecker product of two structured covariance matrices, such as kernels, for a Gaussian process on a grid.',
  ],
  dense: ['Arrays and linear algebra', 'dense(m)', 'Uses a square matrix as a covariance or precision.'],
  vec_like: [
    'Arrays and linear algebra',
    'vec_like(template, e0, e1, ...)',
    'Vector with the dimension of `template`, built from scalars.',
  ],
  select: [
    'Control flow',
    'select(cond, a, b)',
    '`a` where `cond` holds, else `b`. The other branch is never evaluated, so it can guard `t - 1`.',
  ],
  softmax: ['Elementwise', 'softmax(v)', 'Normalizes a vector to a simplex: `exp(v - log_sum_exp(v))`.'],
  pow: ['Elementwise', 'pow(x, y)', '`x` to the power `y`; the same as `x ^ y`.'],
  bessel_ive: ['Elementwise', 'bessel_ive(v, x)', 'Modified Bessel function of the first kind of order `v`, scaled by `exp(-abs(x))`.'],
  hypot: ['Elementwise', 'hypot(x, y)', '`sqrt(x ^ 2 + y ^ 2)`, computed without overflow.'],
  log_add_exp: ['Elementwise', 'log_add_exp(a, b)', '`log(exp(a) + exp(b))`, computed stably.'],
  log_diff_exp: ['Elementwise', 'log_diff_exp(a, b)', '`log(exp(a) - exp(b))` for `a >= b`, computed stably.'],
  log_mix: ['Elementwise', 'log_mix(p, lp1, lp2)', 'Log density of a two-part mixture with weight `p`.'],
};

const UNARY = {
  exp: 'Exponential.',
  log: 'Natural logarithm.',
  log1p: '`log(1 + x)`, accurate near 0.',
  sqrt: 'Square root.',
  abs: 'Absolute value.',
  tanh: 'Hyperbolic tangent.',
  sigmoid: 'Logistic function, `1 / (1 + exp(-x))`.',
  softplus: '`log(1 + exp(x))`.',
  log1p_exp: 'The same as `softplus`.',
  logit: '`log(x / (1 - x))`.',
  sin: 'Sine.',
  cos: 'Cosine.',
  atan: 'Inverse tangent.',
  expm1: '`exp(x) - 1`, accurate near 0.',
  lgamma: 'Log of the gamma function.',
  normal_cdf: 'Standard normal CDF.',
  phi_approx: 'Fast logistic approximation to the standard normal CDF.',
  erfcx: 'Scaled complementary error function, `exp(x^2) * erfc(x)`.',
  log_bessel_i0: 'Log of the modified Bessel function of order 0.',
  cauchit_inv: 'Inverse Cauchy link, `0.5 + atan(x) / pi`.',
  cloglog_inv: 'Inverse complementary log-log link, `1 - exp(-exp(x))`.',
  tan_half_inv: 'Inverse tan-half link, `2 * atan(x)`.',
  square: '`x ^ 2`.',
  inv: '`1 / x`.',
  relu: '`max(0, x)` for one number.',
  floor: 'Largest integer that is not above `x`.',
  ceil: 'Smallest integer that is not below `x`.',
};

const REDUCTIONS = {
  sum: 'Sum.',
  prod: 'Product.',
  log_sum_exp: '`log(sum(exp(x)))`, computed stably.',
  mean: 'Arithmetic mean.',
  max: 'Largest element.',
  min: 'Smallest element.',
};

const KERNELS = {
  rbf: ['x, alpha, ell', 'Squared exponential.'],
  matern32: ['x, alpha, ell', 'Matérn 3/2.'],
  matern52: ['x, alpha, ell', 'Matérn 5/2.'],
  ou: ['x, alpha, ell', 'Ornstein-Uhlenbeck (Matérn 1/2).'],
  periodic: ['x, alpha, ell, period', 'Periodic.'],
  linear_kernel: ['x, alpha', 'Linear (dot product).'],
};

/** `LinalgKernel` in the model crate. Signatures and argument counts come from the source. */
const LINALG = {
  cholesky: 'Lower Cholesky factor `L`, with `A = L @ transpose(L)`.',
  solve_lower: 'Solves `L @ x = b` for a lower-triangular `L`. `b` is a vector or a matrix.',
  lower_self_transpose: '`L @ transpose(L)`, reading only the lower triangle of `L`.',
  eigenvalues_sym: 'Eigenvalues of a symmetric matrix, in ascending order.',
  eigenvectors_sym: 'Orthonormal eigenvectors of a symmetric matrix, one per column.',
  log_determinant: 'Log determinant of a symmetric positive definite matrix.',
  quad_form: '`transpose(B) @ A @ B`, for a vector or matrix `B`.',
  tcrossprod: '`A @ transpose(A)`.',
  crossprod: '`transpose(A) @ A`.',
  diag_pre_multiply: '`diag(v) @ M`: scales row `i` of `M` by `v[i]`.',
  diag_post_multiply: '`M @ diag(v)`: scales column `j` of `M` by `v[j]`.',
  trace: 'Sum of the diagonal of a square matrix.',
  diagonal: 'Diagonal of a square matrix, as a vector.',
  cumulative_sum: 'Running sums of a vector.',
  variance: 'Sample variance of all elements, with divisor `max(n - 1, 1)`. A single element gives 0.',
  sd: 'Sample standard deviation of all elements: the square root of `variance(x)`. A single element gives 0.',
};

const LPDFS = {
  normal_lpdf: 'Normal log density, summed over matching dimensions.',
  mv_normal_lpdf: 'Multivariate normal with covariance `Sigma`.',
  mv_normal_chol_lpdf: 'Multivariate normal with Cholesky factor `L`.',
  mv_student_t_lpdf: 'Multivariate Student-t.',
  mv_student_t_chol_lpdf: 'Multivariate Student-t with Cholesky factor `L`.',
  mv_normal_mix_lpdf: 'Mixture of multivariate normals.',
  mv_student_t_mix_lpdf: 'Mixture of multivariate Student-t distributions.',
  wiener_lccdf:
    'Log probability that a Wiener process has reached neither boundary by time `y`, for right-censored response times.',
};

const ODES = {
  ode_rk45_lotka_volterra: 'Lotka-Volterra predator and prey model.',
  ode_rk45_sir: 'SIR epidemic model.',
  ode_rk45_one_comp_mm: 'One-compartment model with Michaelis-Menten elimination.',
  ode_bdf_two_pool: 'Two-pool model, solved with the stiff solver.',
};

const SUPPORTS = {
  real: ['real', 'Any real number. The default.'],
  positive: ['positive', 'Greater than 0; short for `lower(0)`.'],
  unit: ['unit', 'Between 0 and 1; short for `interval(0, 1)`.'],
  int: ['int', 'Integer data.'],
  bool: ['bool', 'True or false data.'],
  lower: ['lower(lo)', 'Greater than `lo`.'],
  upper: ['upper(hi)', 'Less than `hi`.'],
  interval: ['interval(lo, hi)', 'Between `lo` and `hi`.'],
  ordered: ['ordered[Dim]', 'Strictly increasing vector.'],
  positive_ordered: ['positive_ordered[Dim]', 'Strictly increasing vector of positive numbers.'],
  simplex: ['simplex[Dim]', 'Positive vector that sums to 1.'],
  zero_sum: ['zero_sum[Dim]', 'Vector that sums to 0.'],
  chol_corr: ['chol_corr[Dim]', 'Cholesky factor of a correlation matrix.'],
  chol_cov: [
    'chol_cov[M, N]',
    'Cholesky factor of a covariance matrix: `M` rows, `N` columns, positive diagonal. `chol_cov[M]` is square.',
  ],
  spd: ['spd[Dim]', 'Symmetric positive definite matrix.'],
  unit_vector: ['unit_vector[Dim]', 'Vector of length 1.'],
  finite: ['finite[Dim]', 'Discrete latent parameter from 0 to size - 1.'],
  index: ['index[Dim]', 'Zero-based integer data indexing into `Dim`.'],
};

const MODIFIERS = {
  trunc: ['trunc(lo, hi)', 'Truncates and renormalizes the distribution.'],
  cens: ['cens(lo, hi)', 'Integrates the probability that the value lies in `[lo, hi]`.'],
  mi: ['mi(is_missing)', 'Treats flagged observations as missing latent values. Also allowed on a data argument.'],
  weight: ['weight(w)', 'Multiplies the log likelihood by `w`.'],
};

/** Names in a Rust `match` whose arms are `"a" | "b" => Some(...)`. */
const armNames = (body, what) =>
  matches(body, /((?:"\w+"(?:\s*\|\s*)?)+)\s*=> Some\(/g, what).map((m) =>
    [...m[1].matchAll(/"(\w+)"/g)].map((n) => n[1]),
  );

const withAliases = ([name, ...aliases], about) =>
  aliases.length ? `${about} Also spelled ${aliases.map(code).join(', ')}.` : about;

function functions() {
  const lower = between(
    read('crates/numenomics-syntax/src/lower.rs'),
    'fn lower_call(',
    'fn resolve_fn(',
    'lower_call',
  );
  const expr = read('crates/numenomics-model/src/expr.rs');
  const parser = read('crates/numenomics-syntax/src/parser.rs');

  const special = describer(SPECIAL, 'function');
  const specialNames = matches(lower, /name == "(\w+)"/g, 'special functions').map((m) => m[1]);
  specialNames.push(between(expr, 'VEC_LIKE_KERNEL: &str = "', '"', 'vec_like'));
  const specials = [...new Set(specialNames)].map((n) => special.get(n));
  special.done();
  const ofGroup = (group) => specials.filter((s) => s[0] === group).map((s) => [code(s[1]), s[2]]);

  const group = (start, descriptions, what, render) => {
    const d = describer(descriptions, what);
    const rows = armNames(between(lower, start, '_ => None', what), what).map((names) =>
      render(names, d.get(names[0])),
    );
    d.done();
    return rows;
  };
  const reductions = group('Reductions:', REDUCTIONS, 'reduction', (n, about) => [
    code(`${n[0]}(x, Dim, ...)`),
    withAliases(n, about),
  ]);
  const kernels = group('if let Some(kernel) = match name {', KERNELS, 'kernel', (n, [args, about]) => [
    code(`${n[0]}(${args})`),
    withAliases(n, about),
  ]);
  const unary = group('// Unary pointwise math primitives', UNARY, 'elementwise function', (n, about) => [
    code(`${n[0]}(x)`),
    withAliases(n, about),
  ]);

  const kernelArity = between(expr, 'pub const fn param_count(self) -> usize {', '\n    }', 'param_count');
  const variants = new Map(
    matches(lower, /"(\w+)"(?: \| "\w+")* => Some\(GpKernel::(\w+)\)/g, 'kernels').map((m) => [m[1], m[2]]),
  );
  for (const [name, [args]] of Object.entries(KERNELS)) {
    const arm = kernelArity.split('\n').find((l) => new RegExp(`Self::${variants.get(name)}\\b`).test(l));
    const expected = Number(/=> (\d+)/.exec(arm ?? '')?.[1]) + 1;
    if (args.split(',').length !== expected) fail(`kernel \`${name}\` takes ${expected} arguments`);
  }

  const density = between(expr, 'impl DensityKernel {', '\n}\n', 'DensityKernel');
  const lpdf = describer(LPDFS, 'log density');
  const lpdfSig = new Map(
    matches(density, /Self::(\w+) => "(\([^"]*\))"/g, 'log density signatures').map((m) => [m[1], m[2]]),
  );
  const lpdfs = matches(density, /"(\w+)" => Some\(Self::(\w+)\)/g, 'log densities').map((m) => [
    code(m[1] + (lpdfSig.get(m[2]) ?? fail(`\`${m[1]}\` has no signature`))),
    lpdf.get(m[1]),
  ]);
  lpdf.done();

  const linalgImpl = between(expr, 'impl LinalgKernel {', '\n}\n', 'LinalgKernel');
  const linalgDesc = describer(LINALG, 'linear algebra function');
  /** Values of a `const fn` whose arms are `Self::A | Self::B => value`. */
  const linalgArms = (fnName, value) =>
    new Map(
      matches(
        between(linalgImpl, `pub const fn ${fnName}(self)`, '\n    }', fnName),
        new RegExp(`((?:\\s*\\|?\\s*Self::\\w+)+)\\s*=> ${value}`, 'g'),
        fnName,
      ).flatMap((m) => [...m[1].matchAll(/Self::(\w+)/g)].map((v) => [v[1], m[2]])),
    );
  const linalgSig = linalgArms('signature', '"(\\([^"]*\\))"');
  const linalgArity = linalgArms('arity', '(\\d+)');
  const linalg = matches(linalgImpl, /"(\w+)" => Some\(Self::(\w+)\)/g, 'linear algebra functions').map(
    ([, name, variant]) => {
      const sig = linalgSig.get(variant) ?? fail(`\`${name}\` has no signature`);
      if (sig.split(',').length !== Number(linalgArity.get(variant))) {
        fail(`\`${name}\`: signature ${sig} disagrees with arity ${linalgArity.get(variant)}`);
      }
      return [code(name + sig), linalgDesc.get(name)];
    },
  );
  linalgDesc.done();

  const odeDesc = describer(ODES, 'ODE kernel');
  const odeConsts = matches(
    between(expr, 'pub fn is_ode_kernel(', '\n}', 'is_ode_kernel'),
    /ODE_\w+/g,
    'ODE kernels',
  ).map((m) => m[0]);
  const odes = odeConsts.map((c) => {
    const name = new RegExp(`${c}: &str = "(\\w+)"`).exec(expr)?.[1] ?? fail(`${c} not found`);
    return [code(`${name}(y0, t0, ts, theta)`), odeDesc.get(name)];
  });
  odeDesc.done();

  const supportDesc = describer(SUPPORTS, 'support');
  const supportBody = between(parser, 'fn parse_type_expr_inner(', 'other =>', 'supports');
  const supportNames = new Set(
    matches(supportBody, /"([a-z_]+)"(?=\s*(?:\||=>))/g, 'supports').map((m) => m[1]),
  );
  const supports = [...supportNames].map((n) => {
    const [sig, about] = supportDesc.get(n);
    return [code(sig), about];
  });
  supportDesc.done();

  const modifierDesc = describer(MODIFIERS, 'modifier');
  const modifierBody = between(parser, 'fn parse_dist_modifiers(', 'other =>', 'modifiers');
  const modifiers = matches(modifierBody, /"(\w+)" => \{/g, 'modifiers').map((m) => {
    const [sig, about] = modifierDesc.get(m[1]);
    return [code(`| ${sig}`), about];
  });
  modifierDesc.done();

  const fn = (rows) => table(['Function', 'Description'], rows);
  return {
    count: unary.length + reductions.length + kernels.length + specials.length + linalg.length + lpdfs.length + odes.length,
    supports: table(['Type', 'Meaning'], supports),
    modifiers: table(['Modifier', 'Effect'], modifiers),
    text: `### Elementwise

These apply to each element of an array.

${fn([...unary, ...ofGroup('Elementwise')])}

### Reductions

Passing \`x\` alone reduces over every dimension. Pass dimension names to reduce over specific axes, as in \`sum(x, Group)\`.

${fn(reductions)}

### Control flow

${fn([
  ...ofGroup('Control flow'),
  [code('scan t in Time init e0 with |s| { ... }'), 'Folds state along a `seq` dimension and returns the final value.'],
  [code('scan_all t in Time init e0 with |s| { ... }'), 'Folds state along a `seq` dimension and returns the state at every step.'],
])}

### Arrays and linear algebra

${fn([...ofGroup('Arrays and linear algebra'), ...linalg])}

### Covariance kernels

Each kernel returns a covariance matrix over the first dimension of \`x\` for use in \`mv_normal\`. \`alpha\` is the marginal standard deviation and \`ell\` is the length scale. Kernels can be added and scaled.

${fn(kernels)}

### Algebraic and ODE solvers

${fn([
  [code('algebra_solver(y_guess) with |y| { ... }'), 'Solves for a zero of the residual vector starting at `y_guess`. Also spelled `algebra_solver_newton`.'],
  [code('ode_rk45(y0, t0, ts) with |t, y| { ... }'), 'Explicit Runge-Kutta (RK45) solver for an inline ODE system.'],
  [code('ode_bdf(y0, t0, ts) with |t, y| { ... }'), 'Implicit BDF solver for a stiff inline ODE system.'],
  ...odes,
])}

### Log densities

For use in \`potential\` statements and custom distributions.

${fn(lpdfs)}

### Random draws

Inside \`emit\`, add \`_rng\` to a distribution name to draw from it: \`emit y_rep = normal_rng(mu, sigma)\`.`,
  };
}

// ---------------------------------------------------------------------------
// Host APIs
// ---------------------------------------------------------------------------

const squash = (text) => text.replace(/\s+/g, ' ').replace(/([([]) /g, '$1').replace(/,? ([)\]])/g, '$1').trim();
/** First sentence of a doc comment, without rustdoc, roxygen or Julia link markup. */
const summary = (doc) => {
  const text = squash(doc.split(/\n\s*\n/)[0])
    .replace(/\[`([^`\]]+)`\](?:\([^)]*\)|\(@ref\))?/g, '`$1`')
    .replace(/\\(?:code|link)\{([^}]*)\}/g, '`$1`')
    .replace(/\[(\w+)\(\)\]/g, '`$1()`');
  return sentence(/^.*?[.!?](?=\s+[A-Z`]|$)/.exec(text)?.[0] ?? text);
};
const item = (signature, about) => `- ${code(squash(signature))}: ${about}`;

function cli() {
  const src = read('crates/numenomics-cli/src/help.rs');
  const shared = new Map(
    matches(src, /const (\w+): \(&str, &str\) = \(\s*"([^"]+)",\s*"([^"]+)",?\s*\);/g, 'shared CLI options').map(
      (m) => [m[1], [m[2], m[3]]],
    ),
  );
  const body = between(src, 'const COMMANDS: &[CommandHelp] = &[', '\n];', 'COMMANDS');
  const commands = body.split('CommandHelp {').slice(1);
  if (commands.length === 0) fail('no CLI commands found');
  return commands
    .map((block) => {
      const str = (field) =>
        new RegExp(`${field}:\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(block)?.[1] ?? fail(`CLI ${field} missing`);
      const options = between(block, 'options: &[', '\n    }', 'CLI options');
      const rows = [
        ...options.matchAll(/\(\s*"((?:[^"\\]|\\.)*)",\s*"((?:[^"\\]|\\.)*)",?\s*\)|\b([A-Z][A-Z0-9_]{3,})\b(?=\s*[,\]])/g),
      ].map((m) => {
        const [flag, about] = m[3] ? (shared.get(m[3]) ?? fail(`CLI option ${m[3]}`)) : [m[1], m[2]];
        return [code(flag), sentence(about.replaceAll('\\"', '"'))];
      });
      const flags = rows.length ? `\n\n${table(['Option', 'Meaning'], rows)}` : '';
      return `### \`${str('name')}\`\n\n${sentence(str('about'))}\n\n\`\`\`sh\n${`numenomics ${str('name')} ${str('synopsis')}`.trim()}\n\`\`\`${flags}`;
    })
    .join('\n\n');
}

/** `def`s and classes of a Python file at one indentation, with their docstrings. */
function pythonDefs(text, indent) {
  const re = new RegExp(
    `^((?: {${indent}}@\\w+(?:\\.\\w+)?\\n)*) {${indent}}def (\\w+)\\(([\\s\\S]*?)\\)(?: -> ([^\\n]+?))?:\\n(?:\\s*(?:r)?"""([\\s\\S]*?)""")?`,
    'gm',
  );
  return [...text.matchAll(re)].map((m) => ({
    property: m[1].includes('@property'),
    name: m[2],
    args: squash(m[3]).replace(/^(?:self|cls)(?:, )?/, ''),
    doc: m[5],
  }));
}

function python() {
  const dir = 'bindings/numenomics-py/numenomics';
  const exported = matches(
    between(read(`${dir}/__init__.py`), '__all__ = [', ']', '__all__'),
    /"(\w+)"/g,
    '__all__',
  ).map((m) => m[1]);
  const ppl = read(`${dir}/ppl.py`);
  const files = ['ppl', 'arviz', 'import_pymc', 'import_numpyro', 'jax_backend', 'tabular', 'sbi'].map((f) => read(`${dir}/${f}.py`));
  const defs = new Map(files.flatMap((f) => pythonDefs(f, 0)).map((d) => [d.name, d]));
  const entry = describer(
    {
      model: 'Starts a model. Use it as a context manager.',
      export_num: 'Returns the `.num` source of a model.',
      import_stan: '',
      from_pymc: '',
      from_numpyro: '',
      lower_numpyro: '',
      sample_jax: '',
      sample_num: 'Fits a model. `mode` selects Cascade, NUTS, or an approximation, and the result is a `NumFit`.',
      optimize_num: 'Finds the posterior mode (MAP), or the penalized maximum likelihood estimate with `jacobian=False`.',
      laplace_num: 'Draws from a normal approximation at the posterior mode.',
      pathfinder_num: 'Draws from a multi-path Pathfinder approximation, resampled by importance.',
      loo_compare: '',
      compare_models: '',
      escalate: '',
      verify_artifact: '',
      verify_policy: '',
      to_arviz: '',
      is_tabular: 'Tests whether an object is a table that `prepare_tabular_data` accepts.',
      prepare_tabular_data: '',
    },
    'Python function',
  );
  const lower = exported.filter((n) => /^[a-z]/.test(n));
  const maths = [];
  const entries = [];
  for (const name of lower) {
    if (name === 'sbi') {
      entries.push(item('sbi', 'Simulation-based inference module. Use Prism for fitting and conditioning.'));
      continue;
    }
    if (name === 'sample' && /^sample = sample_num$/m.test(ppl)) {
      entries.push(item('sample', 'Alias for `sample_num`.'));
      continue;
    }
    const def = defs.get(name) ?? fail(`Python \`${name}\` is exported but not defined`);
    if (!def.doc && name !== 'model' && name !== 'export_num') {
      maths.push(name);
      continue;
    }
    if (['diag', 'zeros', 'ones', 'select', 'dot', 'rbf', 'exp', 'log', 'tanh', 'sigmoid'].includes(name)) {
      maths.push(name);
      continue;
    }
    entries.push(item(`${name}(${def.args})`, entry.get(name) || summary(def.doc)));
  }
  entry.done();
  const methods = (cls) => {
    const body = between(`${ppl}\n\n\nclass `, `\nclass ${cls}`, '\n\n\n', cls);
    const found = pythonDefs(body, 4).filter((d) => !d.name.startsWith('_'));
    if (found.length === 0) fail(`Python class ${cls} has no methods`);
    return found;
  };
  const own = {
    dim_set: 'Declares an unordered dimension.',
    dim_seq: 'Declares an ordered dimension.',
    dim_nested: 'Declares a dimension nested in another.',
    data: 'Declares a data argument.',
    rv: 'Declares a latent parameter with a prior.',
    bind: 'Names an expression.',
    observe: 'Conditions on data.',
    potential: 'Adds a log density term.',
    emit: 'Adds a generated quantity.',
    plate: 'Repeats a block over a dimension.',
    export_num: 'Returns the `.num` source.',
  };
  const list = (cls) =>
    methods(cls)
      .filter((d) => !d.property)
      .map((d) =>
        item(
          `${d.name}(${d.args})`,
          own[d.name] ?? (d.doc ? summary(d.doc) : fail(`Python ${cls}.${d.name} has no description`)),
        ),
      )
      .join('\n');
  const props = methods('NumFit').filter((d) => d.property).map((d) => code(d.name));
  const upper = exported.filter((n) => /^[A-Z]/.test(n));
  const dists = upper.filter((n) => new RegExp(`^def ${n}\\([^\\n]*-> Dist:`, 'm').test(ppl));
  const types = upper.filter(
    (n) => new RegExp(`^def ${n}\\([^\\n]*-> TypeSpec:|^${n}(?:: \\w+)? = TypeSpec`, 'm').test(ppl),
  );
  if (!dists.length || !types.length) fail('Python distributions or types not found');
  return `### Module functions

${entries.join('\n')}

### Building a model

Methods of the object returned by \`model()\`:

${list('ModelBuilder')}

- Types: ${types.map(code).join(', ')}
- Distributions: ${dists.map(code).join(', ')}
- Expression functions: ${maths.map(code).join(', ')}

### \`NumFit\`

\`sample()\` returns a \`NumFit\`:

${list('NumFit')}

Properties: ${props.join(', ')}.`;
}

function r() {
  const ns = read('bindings/numenomics-r/NAMESPACE');
  const names = matches(ns, /^export\((\w+)\)/gm, 'R exports').map((m) => m[1]);
  const files = ['ppl', 'posterior', 'numenomics', 'brms', 'stan_compile', 'stanfit', 'tabular', 'sbi', 'rethinking'].map((f) =>
    read(`bindings/numenomics-r/R/${f}.R`),
  );
  const found = new Map();
  for (const text of files) {
    for (const m of text.matchAll(/((?:^#'[^\n]*\n)+)^(\w+) <- function\(/gm)) {
      let depth = 1;
      let end = m.index + m[0].length;
      const start = end;
      while (depth > 0) {
        const ch = text[end++];
        if (ch === undefined) fail(`R \`${m[2]}\`: unbalanced signature`);
        if (ch === '(') depth += 1;
        if (ch === ')') depth -= 1;
      }
      const title = m[1].split('\n').map((l) => l.replace(/^#' ?/, '')).join('\n').trim();
      found.set(m[2], { args: text.slice(start, end - 1), title });
    }
  }
  const groups = { 'Models in `.num`': [], 'Stan and `brms`': [], 'Rethinking': [], 'Simulation-based inference': [] };
  for (const name of names) {
    const def = found.get(name) ?? fail(`R \`${name}\` is exported but has no documented definition`);
    const stan = /stan|brm|golden/.test(name) && !['import_stan', 'brms_to_num'].includes(name);
    groups[name.includes('ulam') ? 'Rethinking' : name.includes('sbi') ? 'Simulation-based inference' : stan ? 'Stan and `brms`' : 'Models in `.num`'].push(
      item(`${name}(${def.args})`, summary(def.title.replace(/^@\w+\s+/, ''))),
    );
  }
  const text = Object.entries(groups).map(([t, items]) => `### ${t}\n\n${items.join('\n')}`);
  const methods = matches(ns, /^S3method\(([\w:]+), (numfit)\)/gm, 'R methods').map((m) => code(`${m[1]}()`));
  return `${text.join('\n\n')}\n\nFits also work with ${methods.join(', ')}.`;
}

function julia() {
  const main = read('bindings/julia/src/Numenomics.jl');
  const exported = matches(
    between(main, '\nexport ', '\n\n', 'Julia exports').replace(/#[^\n]*/g, ''),
    /[\w!]+/g,
    'Julia exports',
  ).map((m) => m[0]);
  const text = main + ['ppl', 'tabular', 'sbi'].map((f) => read(`bindings/julia/src/${f}.jl`)).join('\n');
  const docs = new Map();
  for (const m of text.matchAll(/^"""\n((?: {4}[^\n]+\n)+)([\s\S]*?)"""/gm)) {
    const signature = squash(m[1]);
    const name = /^(?:struct )?([\w!]+)/.exec(signature)?.[1];
    if (!name) continue;
    // A function can have several documented methods. List each one.
    const methods = docs.get(name) ?? [];
    if (!methods.some((d) => d.signature === signature)) methods.push({ signature, doc: m[2] });
    docs.set(name, methods);
  }
  const undocumented = describer(
    {
      run_nuts: 'Samples a registered log density with NUTS.',
      run_importance: 'Runs importance sampling on a registered log density.',
    },
    'Julia function',
  );
  const functionsOut = [];
  const types = [];
  const constants = [];
  for (const name of exported) {
    if (/^[A-Z][A-Z0-9_]+$/.test(name)) {
      constants.push(code(name));
    } else if (/^[A-Z]/.test(name)) {
      types.push(code(name));
    } else {
      const methods = docs.get(name) ?? fail(`Julia \`${name}\` is exported but has no docstring`);
      for (const d of methods) {
        functionsOut.push(item(d.signature, d.doc.trim() ? summary(d.doc) : undocumented.get(name)));
      }
    }
  }
  undocumented.done();
  const fits = docs.get('summary') ?? fail('Julia summary has no docstring');
  for (const fit of fits) functionsOut.push(item(fit.signature, summary(fit.doc)));
  return `${functionsOut.join('\n')}\n\nExported types: ${types.join(', ')}.\n\nExported constants: ${constants.join(', ')}.`;
}

const WASM_TYPES = {
  '&str': 'string',
  String: 'string',
  bool: 'boolean',
  usize: 'number',
  u8: 'number',
  u32: 'number',
  u64: 'bigint',
  '&[f64]': 'Float64Array',
  'Vec<u8>': 'Uint8Array',
  ChainFitTypedResult: 'ChainFitTypedResult',
};

function wasm() {
  const src = ['ppl', 'export', 'tabular', 'sbi']
    .map((file) => read(`bindings/numenomics-wasm/src/${file}.rs`))
    .join('\n');
  const re = /((?:^\/\/\/[^\n]*\n)+)^#\[wasm_bindgen\]\n(?:#\[[^\n]*\]\n)*pub fn (\w+)\(([\s\S]*?)\) -> (?:Result<(.+), JsValue>|(\w+)) \{/gm;
  return matches(src, re, 'WASM exports')
    .map((m) => {
      const parsed = m[3]
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean)
        .map((a) => {
          const [name, ty] = a.split(/:\s*/);
          const inner = /^Option<(.+)>$/.exec(ty)?.[1];
          const js = WASM_TYPES[inner ?? ty] ?? fail(`WASM type ${ty}`);
          return { name, optional: Boolean(inner), js };
        });
      const args = parsed.map(({ name, optional, js }, idx) => {
        if (!optional) return `${name}: ${js}`;
        const hasRequiredAfter = parsed.slice(idx + 1).some((next) => !next.optional);
        return hasRequiredAfter ? `${name}: ${js} | null | undefined` : `${name}?: ${js}`;
      });
      const doc = m[1].replace(/^\/\/\/ ?/gm, '');
      const result = WASM_TYPES[m[4] ?? m[5]] ?? fail(`WASM type ${m[4] ?? m[5]}`);
      return item(`${m[2]}(${args.join(', ')}): ${result}`, summary(doc));
    })
    .join('\n');
}

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------

const NOTE = '<!-- Generated by scripts/generate-reference.mjs. Do not edit by hand. -->';
const dists = distributions();
const fns = functions();

const pages = {
  'functions-and-distributions.md': `---
title: Functions & Distributions
description: Every built-in distribution, function, support type, and modifier in the .num language.
---

${NOTE}

Built-in distributions, modifiers, support types, and functions extracted from the compiler source. To define your own, see [Custom Extensions](/docs/language/custom-extensions/).

## Distributions

Use a distribution after \`~\`, as in \`mu ~ normal(0, 5)\`. Arguments are positional.

${dists.text}

## Modifiers

Append a modifier after a distribution: \`observe y[i] ~ normal(mu, sigma) | trunc(0, _)\`. Use \`_\` for an open bound.

${fns.modifiers}

## Types and supports

Declare a type after a colon: \`tau: positive ~ half_normal(5)\`. Add dimensions in brackets: \`y: real[Obs]\`. Samplers run in unconstrained coordinates; Pass 6 applies the support bijector and its log-Jacobian adjustment automatically.

${fns.supports}

## Functions

${fns.text}
`,
  'bindings-api.md': `---
title: CLI & Language APIs
description: Commands and functions of the Numenomics CLI, Python, R, Julia, and browser packages.
---

${NOTE}

Public CLI commands and package APIs extracted from the source tree. See the [Quickstart](/docs/quickstart/) for an end-to-end walkthrough.

## CLI

${cli()}

## Python

${python()}

## R

${r()}

## Julia

${julia()}

## Browser (WebAssembly)

WebAssembly exports used by the [Playground](/docs/playground/). Functions that return a string return JSON, except \`format_num\`, which returns formatted \`.num\` source. \`ChainFitTypedResult\` has \`metadata_json\` and \`take_draws()\`, which returns the draws as a \`Float64Array\`, one row for each draw.

${wasm()}
`,
};

let stale = 0;
mkdirSync(OUT, { recursive: true });
for (const [name, text] of Object.entries(pages)) {
  const path = join(OUT, name);
  const current = existsSync(path) ? readFileSync(path, 'utf8') : '';
  if (current === text) continue;
  stale += 1;
  if (CHECK) console.error(`generate-reference: ${name} is stale`);
  else writeFileSync(path, text, 'utf8');
}
if (CHECK && stale) process.exit(1);
console.log(
  `generate-reference: ${dists.count} distributions, ${fns.count} functions; ${stale} page(s) ${CHECK ? 'stale' : 'updated'}`,
);
