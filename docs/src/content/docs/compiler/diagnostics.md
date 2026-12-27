---
title: Diagnostics (N00–N30)
description: Compiler, lowering, and Pass 0 diagnostic codes, including N30 sequence-index counterexamples.
---

Every diagnostic emitted by `numenomics check --json` and `numenomics-lsp` includes a stable code (`N00`–`N30`), source byte span, and remediation message.

## Parse and lowering errors (`N00`–`N02`)

| Code | Stage | Meaning |
| :---: | :--- | :--- |
| `N00` | Lexer | Unexpected character, malformed literal, or unterminated comment or string. |
| `N01` | Parser | Syntax error, including indexed deterministic assignment `h[i] = expr`. |
| `N02` | Lowerer | Module resolution failure, missing import or submodel, or lowering error. |

## Pass 0 static check errors (`N10`–`N25`)

| Code | `CheckErrorKind` | Meaning |
| :---: | :--- | :--- |
| `N10` | `SetIndexRead` | Read the numeric value of a `Set` plate index (such as `g + 1` or `t == 0`). Declare `seq Time` if order is required. |
| `N11` | `DimMismatch` | Broadcast across distinct `DimId`s even when sizes match. Use matching dimension names or `expand(expr, Dim)`. |
| `N12` | `ExpectedSeqDim` | Applied `scan`, `scan_all`, or a sequence operation to a non-`Seq` dimension. |
| `N13` | `InvalidNestedDim` | `nested(Parent, map_var)` `IndexMap` domain or codomain mismatch. |
| `N14` | `StageViolation` | Violated `Static < Data < Param < Draw` (for example, `Param` on the left side of `observe`, or `Draw` inside a density factor). |
| `N15` | `CyclicSupport` | Circular dependency among variable `Support` bound expressions. |
| `N16` | `PlateMismatch` | `observe` or latent factor did not consume the enclosing plate dimensions. |
| `N17` | `TypeMismatch` | Type or dtype mismatch (such as a non-boolean condition in `select`). |
| `N18` | `InvalidDist` | Unknown distribution, wrong arity, or invalid argument shape or support. |
| `N20` | `UnknownRef` | Reference to an undefined `DimId`, `VarId`, or `ExprId`. |
| `N21` | `DuplicateName` | Duplicate dimension or variable name in the same scope. |
| `N22` | `InvalidContract` | Invalid `Contract` or matmul axis labeling, or `DimId` conflict. |
| `N23` | `InvalidGather` | Invalid `Gather` target dimension or index type. |
| `N24` | `InvalidReduce` | Invalid `Reduce` dimension list. |
| `N25` | `InvalidLinOp` | Invalid `LinOp` shape or dimension specification. |

## `N30`: unguarded sequence index (`UnguardedIndex`)

Pass 0 uses flow-sensitive refinement facts to prove that sequence lag accesses stay in bounds. An unguarded lag inside `plate t in Time`:

```num
// Missing guard: fails at t = 0
z[t]: finite[State] ~ categorical(trans[z[t - 1]])
```

fails with a JSON counterexample:

```json
{
  "status": "refused",
  "code": "N30",
  "kind": "UnguardedIndex",
  "counterexample": { "Time": 0 },
  "missing_fact": "1 <= Time"
}
```

Guard the lag branch with `select(t == 0, ...)`, which establishes `1 <= Time` for the `else` branch:

```num
z[t]: finite[State] ~ categorical(select(t == 0, pi, trans[z[t - 1]]))
```
