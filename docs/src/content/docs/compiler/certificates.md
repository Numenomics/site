---
title: Certificates & Lean 4
description: Rewrite evidence, inference plans, plan_validator, verification receipts, and assumption ledgers.
---

The compiler proposes a rewrite. `numenomics-cert` checks its preconditions and the SHA-256 digest binding the certificate to its payload. The [proof reference](/docs/compiler/proof-reference/) gives each theorem's hypotheses and identifies any steps that remain trusted. A `+trusted:` suffix on a theorem identifier records such a step.

## Evidence tiers

```rust
enum Evidence {
    Proved { theorem, witness_hash }, // Lean 4 theorem + certificate replayed by numenomics-cert
    Tested { suite },                // Differential and analytic tests
    Assumed { by },                  // e.g. stan-import before independent discharge
}
```

## Inference plans (`inference-plan/v3`)

`numenomics plan` writes the full inference plan as JSON: the target, each elimination, the sampler, and the outputs. `explain --plan-json` and `sample --plan-json` write the same document. None of them sample.

```bash
numenomics plan schools.num --data schools.json > plan.json
```

```json
{
  "schema": "inference-plan/v3",
  "nodes": [
    { "op": "Target", "name": "schools", "dim": 11, "norm": "ExactNorm" },
    { "op": "Eliminate", "measure": 0, "kept_dim": 3, "pass": "LogQuad", "...": "..." },
    { "op": "Sample", "measure": 1, "n_chains": 4, "kernel": "AdaptiveWalnuts" }
  ],
  "outputs": [2],
  "schedule": { "status": "UNVALIDATED", "certificates_verified": 1, "...": "..." }
}
```

`status` stays `UNVALIDATED` because the CLI does not run Lean. To validate a plan, use `plan_validator`, a Lean 4 program in `Numenomics/pudding`. It returns a receipt with the status `ACCEPTED` or `REJECTED`.

| Command | Input |
| :--- | :--- |
| `check-plan` | `inference-plan/v3`, from `--format plan` |
| `check-contract` | `contract-program/v3`, from `--format contract` |
| `check-rewrite` | Plans before and after the rewrites, from `--format rewrite-pair` |

The example omits fields. A validator receipt applies to the submitted document. The [reference predicates](/docs/compiler/proof-reference/#plan-validator-tcb) specify which inputs the checkers accept.

## 25-word Tono binary proof certificate

For Pass 4 `LogQuad` / `BlockDiag` elimination, `numenomics-cert::tono` emits a 25-word `i64` Tono certificate (`emit_block_diag_precision_cert`) proving strict positivity of the collapsed block precision:

```text
tau > 0, sigma > 0, n_g >= 0  |-  1/tau^2 + n_g/sigma^2 > 0
```

| Words | Content |
| :--- | :--- |
| `0..4` | Header: `TONO_MAGIC`, `TONO_VERSION`, `num_vars = 5`, `num_nodes = 7` |
| `4..10` | `OP_ASSUME` premises: `fact 0: tau > 0`, `fact 1: sigma > 0`, `fact 2: n_g >= 0` |
| `10..13` | `OP_POS_INV_SQ` → `fact 3: 1/tau^2 > 0` |
| `13..17` | `OP_NONNEG_DIV_SQ` → `fact 4: n_g/sigma^2 >= 0` |
| `17..23` | `OP_FARKAS_COMBINE` → `fact 5: 1 * fact_3 + 1 * fact_4 > 0` |
| `23..25` | `OP_ASSERT_GOAL` → checks that `fact 5` entails the target goal |

`replay_tono_cert(cert, &spec)` checks the certificate in `O(nodes)` time without search. Header mismatches, truncation, trailing words, negative Farkas weights, integer overflow, and invalid premises fail with `TonoError`.

## Lean verification

Pudding's [verify.yml](https://github.com/Numenomics/pudding/blob/4167e7d734e5a146b9d780e775d8f76992c4199b/.github/workflows/verify.yml) builds the libraries, checks the axiom inventory and runs the plan validator tests. It checks the full comparator manifest on pull requests and replays affected specifications against pinned challenge statements. Main branch runs replay the full set.

The weekly or manually triggered [paranoid.yml](https://github.com/Numenomics/pudding/blob/4167e7d734e5a146b9d780e775d8f76992c4199b/.github/workflows/paranoid.yml) replays exported proofs with six kernels (Lean default, Lean paranoid, lean4lean, nanoda, con-leche and con-ron). It divides Cascade into six groups for replay (kernels, transforms, bridges, certificates, metrics and other modules). It also runs mutation tests to check that invalid changes are rejected.

## Independent auditability

- [Lean 4 proofs and trusted computing base (`TRUSTED.md`)](https://github.com/Numenomics/pudding/blob/4167e7d734e5a146b9d780e775d8f76992c4199b/TRUSTED.md): Axiom inventory, proof architecture, and independent verification instructions in `Numenomics/pudding`.
- [BridgeStan parity receipts (`parity_receipts.json`)](https://github.com/Numenomics/apin/blob/main/models/num/parity_receipts.json): Recorded numerical parity checks between `.num` models and BridgeStan references in `Numenomics/apin`.

## Verification receipts (`numenomics-receipt/v1`)

`numenomics audit --receipt` (and MCP `num_audit`) writes a JSON receipt sealed with a canonical FIPS 180-4 SHA-256 digest (`receipt_digest`):

```bash
numenomics audit schools.num --data data.json --receipt --json
```

```json
{
  "schema_version": "numenomics-receipt/v1",
  "model_name": "schools",
  "model_hash": "<64-char sha256 hex>",
  "proven": [
    {
      "pass": 4,
      "rule": "logquad.block_diag_eliminate",
      "theorem": "NumenomicsPPL.logQuad_blockDiag_sound",
      "cert_digest": "<64-char sha256 hex>"
    }
  ],
  "assumed": [],
  "all_certificates_verified": true,
  "max_diff": 0.0,
  "receipt_digest": "<64-char sha256 hex>"
}
```

- `proven` lists every replayed Pass 1 (`fp_stabilize`), Pass 3, Pass 4, and Pass 5 certificate.
- `assumed` lists any rewrite carrying `Evidence::Assumed { by }`.
- `receipt_digest` hashes the canonical encoding of `schema_version`, `model_name`, `model_hash`, `proven`, `assumed`, `all_certificates_verified`, and `max_diff`.

Pass `--ndjson` to `numenomics audit` (or `ndjson: true` to MCP `num_audit`) to stream newline-delimited JSON with a header line followed by per-entry records:

```bash
numenomics audit schools.num --data data.json --ndjson
```

## Assumption ledger (`numenomics-ledger/v1`)

Pass `--ledger <path.json>` to reconcile a receipt against a persistent `numenomics.ledger.json` file and detect changes across revisions:

```bash
numenomics audit schools.num --data data.json --ledger numenomics.ledger.json --json
```

| `ledger_status` | Meaning |
| :--- | :--- |
| `NEW` | First time this model or assumption key is recorded in the ledger. |
| `ACCEPTED` | Key matches the recorded `model_hash`. |
| `REVISED` | `model_hash` changed since the previous write; updated on writeback. |

Entries are scoped per model (`<model>:<key>`, or `<model>:model_hash` when `assumed` is empty), so one ledger file can track an entire repository.

## Zero-`unsafe` PPL invariant

`ppl_crates_contain_no_unsafe` fails CI if `unsafe {`, `unsafe fn`, `unsafe impl`, or `unsafe trait` appears under `src/**/*.rs` in any of the nine PPL crates (`numenomics-model`, `numenomics-syntax`, `numenomics-ref`, `numenomics-cert`, `numenomics-passes`, `numenomics-lower`, `numenomics-stan-import`, `numenomics-lsp`, `numenomics-cli`) or `bindings/numenomics-wasm/src/ppl.rs`.
