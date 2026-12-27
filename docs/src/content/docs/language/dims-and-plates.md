---
title: Dims, Plates & Scan
description: Set, Seq, and Nested dimensions, DimId-identity broadcasting, plates, and scan over sequences.
---

Dimensions in `.num` are types, not array labels. Each dimension has a unique `DimId` and a `DimKind`:

```rust
enum DimKind {
    Set,                                   // index value unreadable -> permutation symmetry by typing
    Seq,                                   // ordered -> scan / HMM / state-space allowed
    Nested { parent: DimId, map: IndexMap },
}
```

## Dimension kinds

| Kind | Declaration | Semantics | Compiler passes enabled |
| :--- | :--- | :--- | :--- |
| `Set` (default) | `School` or `set School` | Unordered index set. Reading the integer value (`g + 1`, `g == 0`) fails with `N10` (`SetIndexRead`). | Pass 1 permutation symmetry folding; Pass 2 and Pass 4 group collapse. |
| `Seq` | `seq Time` | Ordered integer sequence `0..T`. Allows lag arithmetic guarded by `select`. | `scan`, `scan_all`, HMM forward-backward (Pass 3), AR and state-space models. |
| `Nested` | `Obs: nested(County, county)` | Binds a validated `IndexMap` into the dimension type. | Group indexing checks and Pass 2 group aggregation. |

## `DimId` broadcasting

Broadcasting matches `DimId` identity, not numeric size or axis position.

- Adding `a: real[A]` and `b: real[B]` fails with `N11` (`DimMismatch`), even when `|A| == |B|`.
- Introduce new dimensions explicitly with `plate` or `expand(expr, Dim)`.
- This prevents accidental outer-product broadcasting such as `(N,) + (N, 1) → (N, N)`.

## `plate` and unindexed arrays

Every `observe` inside a `plate` must consume the enclosing plate index (`N16` `PlateMismatch`):

```num
plate g in School {
    alpha[g] ~ normal(mu, tau)
}
plate i in Obs {
    observe y[i] ~ normal(alpha[school[i]], sigma)
}
```

For i.i.d. parameter arrays without per-element indexing, an unindexed declaration lifts non-event dimensions into plates:

```num
w1: real[In, H] ~ normal(0, 1)
b1: real[H] ~ normal(0, 1)
```

## `scan` and `scan_all`

Use `scan` to return the final state of a recurrence over a `seq` dimension, or `scan_all` to return every step indexed by that dimension:

```num
model ar1[seq Time](
    y: real[Time]
) {
    phi: interval(-1, 1) ~ uniform(-1, 1)
    sigma: positive ~ half_normal(1)
    x0 ~ normal(0, 1)
    plate t in Time {
        eps[t] ~ normal(0, sigma)
    }
    x = scan_all t in Time init x0 with |prev| { phi * prev + eps[t] }
    plate t in Time {
        observe y[t] ~ normal(x[t], sigma)
    }
}
```

Applying `scan` or `scan_all` to a `Set` dimension fails at Pass 0 with `N12` (`ExpectedSeqDim`). Indexing a lag such as `z[t - 1]` without a dominating guard fails with `N30` (`UnguardedIndex`) and counterexample `{"Time": 0}`.
