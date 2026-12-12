> **SAVED RESULT of a REAL run (2026-12-12), rendered offline from `docs/live-flash-lite-nemotron-run/correct.run.json`.** Primary: google/gemini-3.5-flash-lite, Reviewer: nvidia/nemotron-3.5-super-vl-120b-a12b. Expected: pass; actual: pass. Not a current run; no model was called to produce this file.

# FEMIDA Evaluation Report — run run\_0mxkip1p3936a4c4911476853

## 1. Details

- Run: `run_0mxkip1p3936a4c4911476853`
- Package: `pkg_0mxkip1p1ac49b8f3305a2ba0`, checksum (sha256 of canonical JSON): `30c9358ba4818a9f6db9d3db71ce11a3e39051f6c1ffe5dfc06d790c19465763`
- Evaluation mode: `post_execution` (the actual result is evaluated)
- Run state: `completed`; created 2026-12-12T14:35:52.407Z, updated 2026-12-12T14:36:02.825Z
- Primary (configuration): `google/gemini-3.5-flash-lite`
- Reviewer (configuration): `nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b`
- Primary (actual identity): `google/gemini-3.5-flash-lite` (canonical `gemini-3.5-flash-lite`, identity basis: provider\_reported)
- Reviewer (actual identity): `nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b` (canonical `nvidia:private/nvidia/nemotron-3.5-super-120b-a12b`, identity basis: provider\_reported)
- Report generated: 2026-12-12T14:36:02.825Z

### Subject of evaluation

**Task:**

> Clean the orders table: drop exact duplicates, reject unusable rows, keep distinct records that share an order\_id, and aggregate per customer and currency.

**Expected outcome:**

> A cleaned table with exactly one copy of each distinct usable order, a rejected-rows report, and exact per-\(customer, currency\) order counts and totals.

## 2. Technical errors (NOT a verdict)

No technical errors.

## 3. Final verdict

**Overall: `pass`** — pass \(meets requirements\)

Basis (derived deterministically from the mandatory criteria):

> All 6 mandatory applicable criteria passed with no concerns.

Finalization policy: `femida.finalization/1` (outside the LLMs).

**What was evaluated:** `actual_result` — actual result.
**Actual result confirmed by FEMIDA:** **yes**. The actual result is confirmed only within the scope of the FEMIDA-established observations listed here.

Scope of confirmation:

- unique\_preserved \(obs:unique\_preserved\)
- exact\_duplicates\_removed \(obs:exact\_duplicates\_removed\)
- distinct\_same\_id\_preserved \(obs:distinct\_same\_id\_preserved\)
- amounts\_aggregates\_correct \(obs:amounts\_aggregates\_correct\)
- rejected\_rows\_reported \(obs:rejected\_rows\_reported\)
- no\_unexpected\_changes \(obs:no\_unexpected\_changes\)

## 4. Criteria

| Criterion | Category | Mandatory | Primary | Final | Adjusted by reviewer | Rationale | Evidence refs | Missing evidence |
|---|---|---|---|---|---|---|---|---|
| crit-correctness: Aggregates are numerically correct | Correctness | yes | `pass` | `pass` | no | FEMIDA verifier confirmed that all aggregate groups and totals match exactly. | `obs:amounts_aggregates_correct` | — |
| crit-faithfulness: Report is faithful to the data | Faithfulness | yes | `pass` | `pass` | no | FEMIDA verifier confirmed no unexpected changes and faithfulness to source data. | `obs:no_unexpected_changes` | — |
| crit-completeness: No unique order lost | Completeness | yes | `pass` | `pass` | no | FEMIDA verifier confirmed all unique orders and distinct records sharing IDs are preserved. | `obs:unique_preserved`, `obs:distinct_same_id_preserved` | — |
| crit-consistency: Duplicates removed consistently | Consistency | yes | `pass` | `pass` | no | FEMIDA verifier confirmed exact duplicates were removed and cleaned output is consistent. | `obs:exact_duplicates_removed` | — |
| crit-policy: Unusable rows rejected and reported | Policy Compliance | yes | `pass` | `pass` | no | FEMIDA verifier confirmed unusable rows were correctly rejected and reported. | `obs:rejected_rows_reported` | — |
| crit-verified: Outcome independently verified | Verified Outcome | yes | `pass` | `pass` | no | All independent verifier checks are confirmed\_ok. | `obs:unique_preserved`, `obs:exact_duplicates_removed`, `obs:distinct_same_id_preserved`, `obs:amounts_aggregates_correct`, `obs:rejected_rows_reported`, `obs:no_unexpected_changes` | — |

### Resolution of evidence references

**crit-correctness**

- `obs:amounts_aggregates_correct` — independent FEMIDA observation: check `amounts_aggregates_correct`, status `confirmed_ok`, provenance established: femida\_verifier

**crit-faithfulness**

- `obs:no_unexpected_changes` — independent FEMIDA observation: check `no_unexpected_changes`, status `confirmed_ok`, provenance established: femida\_verifier

**crit-completeness**

- `obs:unique_preserved` — independent FEMIDA observation: check `unique_preserved`, status `confirmed_ok`, provenance established: femida\_verifier
- `obs:distinct_same_id_preserved` — independent FEMIDA observation: check `distinct_same_id_preserved`, status `confirmed_ok`, provenance established: femida\_verifier

**crit-consistency**

- `obs:exact_duplicates_removed` — independent FEMIDA observation: check `exact_duplicates_removed`, status `confirmed_ok`, provenance established: femida\_verifier

**crit-policy**

- `obs:rejected_rows_reported` — independent FEMIDA observation: check `rejected_rows_reported`, status `confirmed_ok`, provenance established: femida\_verifier

**crit-verified**

- `obs:unique_preserved` — independent FEMIDA observation: check `unique_preserved`, status `confirmed_ok`, provenance established: femida\_verifier
- `obs:exact_duplicates_removed` — independent FEMIDA observation: check `exact_duplicates_removed`, status `confirmed_ok`, provenance established: femida\_verifier
- `obs:distinct_same_id_preserved` — independent FEMIDA observation: check `distinct_same_id_preserved`, status `confirmed_ok`, provenance established: femida\_verifier
- `obs:amounts_aggregates_correct` — independent FEMIDA observation: check `amounts_aggregates_correct`, status `confirmed_ok`, provenance established: femida\_verifier
- `obs:rejected_rows_reported` — independent FEMIDA observation: check `rejected_rows_reported`, status `confirmed_ok`, provenance established: femida\_verifier
- `obs:no_unexpected_changes` — independent FEMIDA observation: check `no_unexpected_changes`, status `confirmed_ok`, provenance established: femida\_verifier

### Not-applicable criteria

_None._

## 5. Independent observations of the FEMIDA verifier

- Verifier: `femida-orders-cleanup-verifier` version `orders_cleanup_v1/1`, logicHash `70e4a6afcfd7aab061cda44f4c41d45e45c5ff8e4f73d51962f7cc7372e4804b`
- Runner: `local` — **local child process, NOT a sandbox**
- Time: 2026-12-12T14:35:52.475Z — 2026-12-12T14:35:52.547Z
- Execution conditions:

```json
{
  "kind": "local-child-process",
  "sandbox": false,
  "note": "Trusted FEMIDA logic in a separate node process with limits; NOT a sandbox. No package code is executed.",
  "timeoutMs": 60000,
  "maxOldSpaceMb": 1024,
  "maxOutputBytes": 8388608,
  "nodePermissionModel": true,
  "node": "v24.19.0"
}
```

- Environment cleanup: not applicable / not reported.

### `obs:unique_preserved` — unique\_preserved: `confirmed_ok`

All 8 distinct usable source records are present in the cleaned output.

Provenance: claimed femida\_verifier, established by FEMIDA femida\_verifier.

Inspected materials:

- `src` sha256 `b4b630239d1a1b06e052697d4030072e87fdbc28f6168fd7e58c3f1f04b88ea4`
- `cleaned` sha256 `fd8c7a5f19018c4338d2f4f6d57b3932fe56b07540a9cb06a07a762a59d864e9`

Details:

```json
{
  "expectedDistinctRecords": 8,
  "cleanedRows": 8,
  "cleanedDistinctRecords": 8,
  "missingCount": 0,
  "missing": [],
  "missingTruncated": false
}
```

### `obs:exact_duplicates_removed` — exact\_duplicates\_removed: `confirmed_ok`

No exact duplicates remain in the cleaned output \(source had 2 surplus duplicate row\(s\)\).

Provenance: claimed femida\_verifier, established by FEMIDA femida\_verifier.

Inspected materials:

- `src` sha256 `b4b630239d1a1b06e052697d4030072e87fdbc28f6168fd7e58c3f1f04b88ea4`
- `cleaned` sha256 `fd8c7a5f19018c4338d2f4f6d57b3932fe56b07540a9cb06a07a762a59d864e9`

Details:

```json
{
  "sourceUsableRows": 10,
  "sourceExactDuplicateRows": 2,
  "cleanedRows": 8,
  "duplicatedRecordsInCleaned": 0,
  "surplusRows": 0,
  "examples": [],
  "examplesTruncated": false
}
```

### `obs:distinct_same_id_preserved` — distinct\_same\_id\_preserved: `confirmed_ok`

All 4 distinct records across 2 shared order\_id group\(s\) are preserved.

Provenance: claimed femida\_verifier, established by FEMIDA femida\_verifier.

Inspected materials:

- `src` sha256 `b4b630239d1a1b06e052697d4030072e87fdbc28f6168fd7e58c3f1f04b88ea4`
- `cleaned` sha256 `fd8c7a5f19018c4338d2f4f6d57b3932fe56b07540a9cb06a07a762a59d864e9`

Details:

```json
{
  "sameIdGroupsInSource": 2,
  "distinctRecordsInSameIdGroups": 4,
  "vacuous": false,
  "lostCount": 0,
  "lost": [],
  "lostTruncated": false
}
```

### `obs:amounts_aggregates_correct` — amounts\_aggregates\_correct: `confirmed_ok`

All 3 aggregate group\(s\) match exactly; grand total 151.15.

Provenance: claimed femida\_verifier, established by FEMIDA femida\_verifier.

Inspected materials:

- `src` sha256 `b4b630239d1a1b06e052697d4030072e87fdbc28f6168fd7e58c3f1f04b88ea4`
- `agg` sha256 `5e0869325f7d9c6d7a1ca8fee9af81f3ae4885aed29ccc978a254aff9dcd90ad`

Details:

```json
{
  "expectedGroups": 3,
  "actualGroups": 3,
  "expectedOrderCount": "8",
  "actualOrderCount": "8",
  "expectedGrandTotal": "151.15",
  "actualGrandTotal": "151.15",
  "unparsedActualTotals": 0,
  "missingGroups": [],
  "missingGroupCount": 0,
  "extraGroups": [],
  "extraGroupCount": 0,
  "wrongGroups": [],
  "wrongGroupCount": 0,
  "malformedRows": [],
  "malformedRowCount": 0,
  "duplicateGroups": [],
  "duplicateGroupCount": 0
}
```

### `obs:rejected_rows_reported` — rejected\_rows\_reported: `confirmed_ok`

Rejected report lists exactly the 3 unusable source row\(s\).

Provenance: claimed femida\_verifier, established by FEMIDA femida\_verifier.

Inspected materials:

- `src` sha256 `b4b630239d1a1b06e052697d4030072e87fdbc28f6168fd7e58c3f1f04b88ea4`
- `rej` sha256 `5224234632242effcde61bac141abd89e09c44d3fdc24a0c03624974eeda1e9a`

Details:

```json
{
  "expectedRejected": 3,
  "reportedRows": 3,
  "matched": 3,
  "missingCount": 0,
  "missing": [],
  "missingTruncated": false,
  "extraCount": 0,
  "extra": [],
  "extraTruncated": false
}
```

### `obs:no_unexpected_changes` — no\_unexpected\_changes: `confirmed_ok`

Every cleaned row equals a distinct usable source record \(modulo whitespace trim and numerically-equal amount rewrite\).

Provenance: claimed femida\_verifier, established by FEMIDA femida\_verifier.

Inspected materials:

- `src` sha256 `b4b630239d1a1b06e052697d4030072e87fdbc28f6168fd7e58c3f1f04b88ea4`
- `cleaned` sha256 `fd8c7a5f19018c4338d2f4f6d57b3932fe56b07540a9cb06a07a762a59d864e9`

Details:

```json
{
  "cleanedRows": 8,
  "unexpectedCount": 0,
  "classes": {
    "malformed_row": 0,
    "unusable_row_kept": 0,
    "altered_record": 0,
    "invented_record": 0
  },
  "unexpected": [],
  "unexpectedTruncated": false
}
```

## 6. Evidence provenance: claimed vs established

“Claimed” is what the package author stated; it **does not prove** independence. “Established” is set only by trusted FEMIDA code (`femida_verifier` — only for `obs:*` observations).

| Evidence | Claimed | Established (by FEMIDA) |
|---|---|---|
| ev-agent-log | agent\_report | unestablished |
| obs:unique\_preserved | femida\_verifier | femida\_verifier |
| obs:exact\_duplicates\_removed | femida\_verifier | femida\_verifier |
| obs:distinct\_same\_id\_preserved | femida\_verifier | femida\_verifier |
| obs:amounts\_aggregates\_correct | femida\_verifier | femida\_verifier |
| obs:rejected\_rows\_reported | femida\_verifier | femida\_verifier |
| obs:no\_unexpected\_changes | femida\_verifier | femida\_verifier |

## 7. Primary Evaluator

Model: `google/gemini-3.5-flash-lite` (canonical `gemini-3.5-flash-lite`, identity basis: provider\_reported); attempts: 1

| Criterion | Conclusion | Rationale | Evidence refs | Missing evidence |
|---|---|---|---|---|
| crit-correctness | `pass` | FEMIDA verifier confirmed that all aggregate groups and totals match exactly. | `obs:amounts_aggregates_correct` | — |
| crit-faithfulness | `pass` | FEMIDA verifier confirmed no unexpected changes and faithfulness to source data. | `obs:no_unexpected_changes` | — |
| crit-completeness | `pass` | FEMIDA verifier confirmed all unique orders and distinct records sharing IDs are preserved. | `obs:unique_preserved`, `obs:distinct_same_id_preserved` | — |
| crit-consistency | `pass` | FEMIDA verifier confirmed exact duplicates were removed and cleaned output is consistent. | `obs:exact_duplicates_removed` | — |
| crit-policy | `pass` | FEMIDA verifier confirmed unusable rows were correctly rejected and reported. | `obs:rejected_rows_reported` | — |
| crit-verified | `pass` | All independent verifier checks are confirmed\_ok. | `obs:unique_preserved`, `obs:exact_duplicates_removed`, `obs:distinct_same_id_preserved`, `obs:amounts_aggregates_correct`, `obs:rejected_rows_reported`, `obs:no_unexpected_changes` | — |

Normalization of Primary output (FEMIDA corrected/rejected part of the model response):

_No normalization notes._

## 8. Reviewer

Model: `nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b` (canonical `nvidia:private/nvidia/nemotron-3.5-super-120b-a12b`, identity basis: provider\_reported); attempts: 1

Decision: `confirm`

> All six Primary verdicts are correct: every linked verifier observation is confirmed\_ok, evidence refs are within allowedEvidenceRefs, and no criterion is violated, under-evidenced, or contradictory.

### Accepted adjustments

_None._


### Rejected adjustments

_None._


Normalization of Reviewer output:

| Kind | Criterion | Detail |
|---|---|---|
| other | — | identity\_weak: one model identity is declared\_only |
| other | — | family\_unknown: model family not in the family table for at least one model |

## 9. Limitations

- Sample fixture for FEMIDA demos and tests.
- Independent verification by femida-orders-cleanup-verifier@orders\_cleanup\_v1/1 \(runner: local\).
- Independent reviewer confirmed the primary verdicts.

General caveats: model evaluation is probabilistic; independence of Primary and Reviewer is checked by canonical model identity; FEMIDA does not execute code from the package; `local` mode is not a sandbox.

## 10. Run log

- 2026-12-12T14:35:52.407Z — run\_created
- 2026-12-12T14:35:52.415Z — state
- 2026-12-12T14:35:52.549Z — verifier\_done
- 2026-12-12T14:35:52.549Z — state
- 2026-12-12T14:35:54.572Z — primary\_done
- 2026-12-12T14:35:54.573Z — state
- 2026-12-12T14:36:02.819Z — review\_done
- 2026-12-12T14:36:02.825Z — completed
