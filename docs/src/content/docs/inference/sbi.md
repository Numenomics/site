---
title: Simulation-Based Inference
description: Fit, verify and query a .numsbi/v1 posterior using paired simulations.
---

Use simulation-based inference (SBI) when a simulator can generate observations $y$ for a parameter vector $\theta$, but evaluating the likelihood is impractical. Prism fits an approximation $q(\theta\mid y)$ from paired simulations. One fit can serve multiple observations generated under the same assumptions.

If you can evaluate the target density and need draws for a particular data set, [Cascade](/docs/compiler/passes/#handoff-to-cascade) can sample that target directly. SBI adds approximation error from training and depends on how well the simulation bank covers the observation.

## Fit and query a posterior

For dense input, put two matrices in `train.json`. Row $i$ of `theta` holds the parameters used to generate row $i$ of `y`. The two matrices must have the same number of rows. The optional `supports` field describes parameter supports. The CLI also accepts structured observations with variable numbers of rows per simulation.

```bash
numenomics sbi fit --data train.json --out model.numsbi.json
numenomics sbi verify model.numsbi.json
numenomics sbi diagnose model.numsbi.json --obs obs.json
numenomics sbi sample model.numsbi.json --obs obs.json --draws 1000
numenomics sbi log-prob model.numsbi.json --obs obs.json --theta theta.json
```

For a dense model, `obs.json` contains one observation vector. The query in `theta.json` can be a vector or a matrix with one vector per row. `sample` returns conditional draws. `log-prob` requires a normalized posterior and rejects a sampler-only artifact.

`verify` checks the artifact contract. Use `diagnose` to inspect held-out calibration, stacking weights and the observation's out-of-distribution score. A valid artifact can still be poorly calibrated for a particular observation.

| Command | Result |
| --- | --- |
| `numenomics sbi compare` | Fits candidate models and compares them at the observation. If all models reject the observation as out of distribution, the result suppresses Bayes factors. |
| `numenomics sbi escalate` | Chooses a route from the supplied diagnostics and likelihood availability. The output is an `sbi-policy/v1` descriptor. |
| `numenomics sbi verify-policy` | Checks a `non_fm` or `escalation` descriptor offline. |

## Artifact and training backends

The `.numsbi/v1` JSON envelope contains `provenance` and a `payload` of type `Prism` or `GraphIr`. Provenance records the model, simulator version, backend, precision and parity evidence. The pure-Rust inference runtime evaluates supported exports on the CPU without the training framework.

`numenomics sbi fit` fits a CPU `f64` portfolio. The separate `numsbi-train` binary uses Burn with the `ndarray` CPU backend by default or the `wgpu` or `cuda` feature. Its training bank has a separate schema with explicit dimensions, modality and bounds.

```bash
numsbi-train --input bank.json --output model.numsbi.json --report report.json
numenomics sbi verify model.numsbi.json
```

For GPU exports, inspect the comparisons with CPU `f64` for log densities or sample maps and the gradient parity receipt. The latter records operator and full-batch checks, nonfinite counts and maximum relative error. [GpuArtifactRef.lean](https://github.com/Numenomics/pudding/blob/4167e7d734e5a146b9d780e775d8f76992c4199b/lean/plan/NumenomicsPlan/Sbi/GpuArtifactRef.lean) specifies the checks on reported evidence, including rejection of missing parity runs and unsupported capability claims. It does not execute the training kernels.

## Language bindings

| Interface | Load or verify | Draw and score |
| --- | --- | --- |
| Python | `verify_artifact(path)`, `Prism.load(path)` | `model.sample(y_obs)`, `model.log_prob(y_obs, theta)` |
| R | `sbi_verify(artifact)` | `sbi_sample(artifact, obs)`, `sbi_log_prob(artifact, obs, theta)` |
| Julia | `sbi_verify(artifact_json)`, `sbi_load(artifact_json)` | `sbi_sample(model, obs)`, `sbi_log_prob(model, obs, theta)` |
| WebAssembly | `sbi_verify_json` | `sbi_sample_json`, `sbi_log_prob_json` |

See the [CLI and binding signatures](/docs/reference/bindings-api/#sbi). For joint predictions at new feature rows, see [PFN v2](/docs/inference/pfn-v2/).
