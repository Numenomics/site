---
title: Dims, Plates & Scan
description: Typed Set, Seq, and Nested dimensions, DimId-identity broadcasting, and functional scan over sequences.
---

In `.num`, dimensions are **first-class types** rather than untyped metadata labels. Every dimension carries a unique `DimId` and a `DimKind`:

```rust
enum DimKind {
    Set,                                   // index value unreadable -> permutation symmetry by typing
    Seq,                                   // ordered -> scan / HMM / state-space allowed
    Nested { parent: DimId, map: IndexMap },
}
```

## Three Dimension Kinds

| Kind | Declaration | Meaning | Unlocks |
| :--- | :--- | :--- | :--- |
| **`Set`** (default) | `School` or `set School` | Unordered index set. Reading numeric values (`g + 1`, `g == 0`) fails with `N10` (`SetIndexRead`). | Pass 1 permutation symmetry folding; Pass 2/4 group collapse. |
| **`Seq`** | `seq Time` | Strictly ordered integer sequence `0..T`. Allows lag arithmetic guarded by `select`. | `scan`, `scan_all`, HMM forward-backward (Pass 3), AR/state-space models. |
| **`Nested`** | `Obs: nested(County, county)` | Binds a validated `IndexMap` directly into the dimension type. | Safe group indexing and automatic Pass 2 group aggregation. |

## Strict `DimId`-Identity Broadcasting

Broadcasting compares **`DimId` identity**, never tensor shape or axis position:

- Adding `a: real[A]` and `b: real[B]` is rejected with **`N11` (`DimMismatch`)** even if `|A| == |B|`.
- New dimensions appear explicitly via `plate` or `expand(expr, Dim)`.
- This completely eliminates the classic `(N,) + (N, 1) → (N, N)` silent likelihood bug.

## `plate` vs. Unindexed Tensor Declarations

Every `observe` inside a `plate` must consume the enclosing plate index (`N16` `PlateMismatch`).

```num
plate g in School {
    alpha[g] ~ normal(mu, tau)
}
plate i in Obs {
    observe y[i] ~ normal(alpha[school[i]], sigma)
}
```

For i.i.d. parameter arrays without per-element indexing, unindexed declarations lift non-event dimensions into plates automatically:

```num
w1: real[In, H] ~ normal(0, 1)
b1: real[H] ~ normal(0, 1)
```

## Functional `scan` and `scan_all`

Ordered state transitions over `seq` dimensions use `scan` (final carry) or `scan_all` (all steps as a tensor indexed by `Time`):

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

Applying `scan` or `scan_all` to a `Set` dimension fails at Pass 0 with **`N12` (`ExpectedSeqDim`)**. Using a lag expression like `z[t - 1]` without a dominating guard fails with **`N30` (`UnguardedIndex`)** and a JSON counterexample `{"Time": 0}`.
