---
title: Diagnostics (N00–N30)
description: Complete compiler, lowering, and Pass 0 error code reference including N30 unguarded sequence index JSON counterexamples.
---

Every diagnostic emitted by `numenomics check --json` and `numenomics-lsp` carries a stable code (`N00`–`N30`), exact source byte span, and human-readable remediation message.

## Parse & Lowering Errors (`N00`–`N02`)

| Code | Stage | Meaning |
| :---: | :--- | :--- |
| **`N00`** | Lexer | Unexpected character, malformed literal, or unterminated comment/string. |
| **`N01`** | Parser | Syntax error (including unsupported indexed deterministic assignment `h[i] = expr`). |
| **`N02`** | Lowerer | Module resolution failure, missing import/submodel, or lowering error. |

## Pass 0 Static Check Errors (`N10`–`N25`)

| Code | `CheckErrorKind` | Meaning & Fix |
| :---: | :--- | :--- |
| **`N10`** | `SetIndexRead` | Attempted to read the numeric value of a `Set` plate index (e.g., `g + 1` or `t == 0`). Declare `seq Time` if order matters. |
| **`N11`** | `DimMismatch` | Broadcasting across distinct `DimId`s even when sizes match. Use matching dim names or `expand(expr, Dim)`. |
| **`N12`** | `ExpectedSeqDim` | `scan` / `scan_all` or sequence operation applied to a non-`Seq` dimension. |
| **`N13`** | `InvalidNestedDim` | `nested(Parent, map_var)` `IndexMap` domain or codomain mismatch. |
| **`N14`** | `StageViolation` | Violated `Static < Data < Param < Draw` (e.g., `Param` in observed value or `Draw` in density factor). |
| **`N15`** | `CyclicSupport` | Circular dependency among variable `Support` bound expressions. |
| **`N16`** | `PlateMismatch` | `observe` or latent factor failed to consume enclosing plate dimensions exactly. |
| **`N17`** | `TypeMismatch` | Type or dtype mismatch (e.g., non-boolean condition in `select`). |
| **`N18`** | `InvalidDist` | Unknown distribution, wrong arity, or invalid argument shape/support. |
| **`N20`** | `UnknownRef` | Reference to an undefined `DimId`, `VarId`, or `ExprId`. |
| **`N21`** | `DuplicateName` | Duplicate dimension or variable name in the same scope. |
| **`N22`** | `InvalidContract` | Invalid `Contract` / matmul axis labeling or `DimId` conflict. |
| **`N23`** | `InvalidGather` | Invalid `Gather` target dimension or index type. |
| **`N24`** | `InvalidReduce` | Invalid `Reduce` dimension list. |
| **`N25`** | `InvalidLinOp` | Invalid `LinOp` shape or dimension specification. |

## `N30` — Unguarded Sequence Index (`UnguardedIndex`)

Inspired by Lyren-style flow-sensitive refinement facts, Pass 0 proves that sequence lag accesses stay in bounds **without user annotations**. Writing an unguarded lag inside `plate t in Time`:

```num
// Missing guard: fails at t = 0
z[t]: finite[State] ~ categorical(trans[z[t - 1]])
```

is refused deterministically with a machine-readable JSON counterexample:

```json
{
  "status": "refused",
  "code": "N30",
  "kind": "UnguardedIndex",
  "counterexample": { "Time": 0 },
  "missing_fact": "1 <= Time"
}
```

### Fix

Guard the lag branch with `select(t == 0, ...)`, which establishes the dominating refinement fact `1 <= Time` for the `else` branch:

```num
z[t]: finite[State] ~ categorical(select(t == 0, pi, trans[z[t - 1]]))
```
