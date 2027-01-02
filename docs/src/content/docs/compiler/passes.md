---
title: Compiler Pipeline
description: Inspect compiler decisions, verify rewrites and identify which parameters Cascade samples.
---

Pass 0 checks dimensions, stages, supports, plates and sequence indices. The compiler then runs six passes on the checked model. Pass 7 lowers the resulting density to an executable program.

| Pass | Operation | Effect on sampling |
| --- | --- | --- |
| 1 | Stabilize floating-point expressions | Change how the density is evaluated. |
| 2 | Evaluate data expressions and collect sufficient statistics | Replace repeated observations with group summaries where possible. |
| 3 | Marginalize finite hidden Markov chains | Reconstruct discrete paths after sampling. |
| 4 | Integrate eligible Gaussian blocks, Gaussian processes and conjugate pairs | Remove those variables from the continuous state. |
| 5 | Reparameterize surviving blocks | Change coordinates or remove redundant directions. |
| 6 | Apply support bijectors and Jacobian adjustments | Supply unconstrained coordinates to the sampler. |

Follow the [compiler decisions](/docs/compiler/decision-graphs/#node=c_parse_check) or consult the [admission conditions and proofs](/docs/compiler/proof-reference/#pass-fp-stabilize).

## Inspect a compilation

Supply the same data used for sampling. Thin QR and partial centering depend on the bound data.

```bash
numenomics explain schools.num --data schools.json
numenomics explain schools.num --data schools.json --mermaid
numenomics plan schools.num --data schools.json > plan.json
```

In Python, `model.explain(data)` returns the report as a dictionary. The CLI's `--mermaid` option prints a flowchart of the rewrites. Read the decisions in order. For example, when pass 4 integrates out a group effect, pass 5 skips non-centering that effect.

Use [`--ablate-pass`](/docs/tooling/cli/#turn-off-a-pass) to disable one pass. Use `--optimize` to select an optimization level from 0 to 7.

## Verification commands

```bash
numenomics audit schools.num --data schools.json --receipt --json
numenomics bisect schools.num --data schools.json
```

`audit` replays the certificates and compares the compiled density with the reference interpreter. `bisect` compares optimization levels to localize a discrepancy. See [certificates and receipts](/docs/compiler/certificates/) for the evidence recorded by these checks.

Use `numenomics sbc` for simulation-based calibration. For a saved fit, `numenomics loo` estimates leave-one-out predictive accuracy and `numenomics priorsense` measures sensitivity to the prior.

## Handoff to Cascade

If the reduced dimension is zero, the runtime reconstructs draws directly. Otherwise Cascade receives the reduced density and its gradient. It can identify further conditional structure, choose a sampler during warmup and adapt its metric and step size. For example, a binary likelihood can leave a latent Gaussian process in the state for an elliptical slice update.

After sampling, reconstruction restores eliminated variables in the model's coordinates. See the [Cascade decision graph](/docs/compiler/decision-graphs/#node=k_entry_0d) for the routes and fallback conditions.
