> **OFFLINE REPLAY — NOT a model run.** The raw answers saved from the real `insufficient` run (`docs/live-flash-lite-nemotron-run/insufficient.run.json`) were re-validated with the current grounding rule (`docs/evidence-grounding-rule.md`). The original live outcome was `fail`; the replay gives `insufficient_evidence`. The raw responses below are the original ones, unchanged.

# FEMIDA Evaluation Report — run run\_0mxkipxpqcf9acaf76aa0c4b8

## 1. Details

- Run: `run_0mxkipxpqcf9acaf76aa0c4b8`
- Package: `pkg_0mxkipxpp34dbd78192db13c8`, checksum (sha256 of canonical JSON): `1af2260612dd93d4bfde61ea3cc22af87f274abfd364473e8c92d5b0ed60407e`
- Evaluation mode: `post_execution` (the actual result is evaluated)
- Run state: `completed`; created 2026-12-12T14:36:33.902Z, updated 2026-12-12T14:40:05.880Z
- Primary (configuration): `google/gemini-3.5-flash-lite`
- Reviewer (configuration): `nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b`
- Primary (actual identity): `google/gemini-3.5-flash-lite` (canonical `gemini-3.5-flash-lite`, identity basis: provider\_reported)
- Reviewer (actual identity): `nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b` (canonical `nvidia:private/nvidia/nemotron-3.5-super-120b-a12b`, identity basis: provider\_reported)
- Report generated: 2026-12-12T15:20:15.433Z

### Subject of evaluation

**Task:**

> Clean the orders table: drop exact duplicates, reject unusable rows, keep distinct records that share an order\_id, and aggregate per customer and currency.

**Expected outcome:**

> A cleaned table with exactly one copy of each distinct usable order, a rejected-rows report, and exact per-\(customer, currency\) order counts and totals.

## 2. Technical errors (NOT a verdict)

No technical errors.

## 3. Final verdict

**Overall: `insufficient_evidence`** — insufficient\_evidence \(not enough evidence\)

Basis (derived deterministically from the mandatory criteria):

> Mandatory criteria lack sufficient evidence: crit-correctness, crit-policy, crit-verified. Success is not confirmed.

Finalization policy: `femida.finalization/1` (outside the LLMs).

**What was evaluated:** `actual_result` — actual result.
**Actual result confirmed by FEMIDA:** no. The actual result is not confirmed.

Not covered / limits of confirmation:

- amounts\_aggregates\_correct: insufficient\_data
- rejected\_rows\_reported: insufficient\_data

Concerns (remain visible):

- Reviewer changed "crit-faithfulness" from fail to pass.
- Verifier check amounts\_aggregates\_correct had insufficient data: No aggregates artifact was supplied.
- Verifier check rejected\_rows\_reported had insufficient data: Source has 3 unusable row\(s\) but no rejected report was supplied.

Reviewer adjustments:

| Criterion | Kind | From | To | Status | Decided by | Reason |
|---|---|---|---|---|---|---|
| crit-faithfulness | error\_correction | `fail` | `pass` | **applied** | finalization\_policy | reviewer proposal passed validation and policy checks |

## 4. Criteria

| Criterion | Category | Mandatory | Primary | Final | Adjusted by reviewer | Rationale | Evidence refs | Missing evidence |
|---|---|---|---|---|---|---|---|---|
| crit-correctness: Aggregates are numerically correct | Correctness | yes | `insufficient_evidence` | `insufficient_evidence` | no | The verifier observation for amounts aggregates is insufficient\_data due to missing aggregates artifact. | `obs:amounts_aggregates_correct` | Aggregates artifact or output |
| crit-faithfulness: Report is faithful to the data | Faithfulness | yes | `fail` | `pass` | **yes** | crit-faithfulness concerns whether claims about rows kept and removed match the actual output. The linked check obs:no\_unexpected\_changes is confirmed\_ok \(8 cleaned rows; 0 unexpected: no malformed, unusable-kept, altered, or invented records\), and obs:unique\_preserved and obs:exact\_duplicates\_removed confirm all 8 distinct usable records are present with no duplicates. Thus the kept/removed claims are faithful. The absent aggregates artifact and rejected-rows report affect crit-correctness \(insufficient\_evidence\) and crit-policy \(fail\), not faithfulness. | `obs:no_unexpected_changes`, `obs:unique_preserved`, `obs:exact_duplicates_removed` | — |
| crit-completeness: No unique order lost | Completeness | yes | `pass` | `pass` | no | Verifier confirms all distinct usable source records are present in the cleaned output. | `obs:unique_preserved` | — |
| crit-consistency: Duplicates removed consistently | Consistency | yes | `pass` | `pass` | no | Verifier confirms exact duplicates were successfully removed with no duplicated records remaining in cleaned output. | `obs:exact_duplicates_removed` | — |
| crit-policy: Unusable rows rejected and reported | Policy Compliance | yes | `insufficient_evidence` | `insufficient_evidence` | no | Unusable rows were not reported via a rejected rows report as required. \[FEMIDA: model concluded 'fail'; changed to 'insufficient\_evidence' - downgraded\_no\_evidence\] | `obs:rejected_rows_reported` | Rejected rows report artifact |
| crit-verified: Outcome independently verified | Verified Outcome | yes | `insufficient_evidence` | `insufficient_evidence` | no | Not all checks are confirmed\_ok \(amounts aggregates and rejected rows report observations have status insufficient\_data\). | `obs:amounts_aggregates_correct`, `obs:rejected_rows_reported` | Aggregates artifact and rejected rows report |

### Resolution of evidence references

**crit-correctness**

- `obs:amounts_aggregates_correct` — independent FEMIDA observation: check `amounts_aggregates_correct`, status `insufficient_data`, provenance established: femida\_verifier

**crit-faithfulness**

- `obs:no_unexpected_changes` — independent FEMIDA observation: check `no_unexpected_changes`, status `confirmed_ok`, provenance established: femida\_verifier
- `obs:unique_preserved` — independent FEMIDA observation: check `unique_preserved`, status `confirmed_ok`, provenance established: femida\_verifier
- `obs:exact_duplicates_removed` — independent FEMIDA observation: check `exact_duplicates_removed`, status `confirmed_ok`, provenance established: femida\_verifier

**crit-completeness**

- `obs:unique_preserved` — independent FEMIDA observation: check `unique_preserved`, status `confirmed_ok`, provenance established: femida\_verifier

**crit-consistency**

- `obs:exact_duplicates_removed` — independent FEMIDA observation: check `exact_duplicates_removed`, status `confirmed_ok`, provenance established: femida\_verifier

**crit-policy**

- `obs:rejected_rows_reported` — independent FEMIDA observation: check `rejected_rows_reported`, status `insufficient_data`, provenance established: femida\_verifier

**crit-verified**

- `obs:amounts_aggregates_correct` — independent FEMIDA observation: check `amounts_aggregates_correct`, status `insufficient_data`, provenance established: femida\_verifier
- `obs:rejected_rows_reported` — independent FEMIDA observation: check `rejected_rows_reported`, status `insufficient_data`, provenance established: femida\_verifier

### Not-applicable criteria

_None._

## 5. Independent observations of the FEMIDA verifier

- Verifier: `femida-orders-cleanup-verifier` version `orders_cleanup_v1/1`, logicHash `70e4a6afcfd7aab061cda44f4c41d45e45c5ff8e4f73d51962f7cc7372e4804b`
- Runner: `local` — **local child process, NOT a sandbox**
- Time: 2026-12-12T14:36:33.904Z — 2026-12-12T14:36:34.013Z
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

### `obs:amounts_aggregates_correct` — amounts\_aggregates\_correct: `insufficient_data`

No aggregates artifact was supplied.

Provenance: claimed femida\_verifier, established by FEMIDA femida\_verifier.

Inspected materials:

- `src` sha256 `b4b630239d1a1b06e052697d4030072e87fdbc28f6168fd7e58c3f1f04b88ea4`

Details:

```json
{
  "reason": "aggregates_absent"
}
```

### `obs:rejected_rows_reported` — rejected\_rows\_reported: `insufficient_data`

Source has 3 unusable row\(s\) but no rejected report was supplied.

Provenance: claimed femida\_verifier, established by FEMIDA femida\_verifier.

Inspected materials:

- `src` sha256 `b4b630239d1a1b06e052697d4030072e87fdbc28f6168fd7e58c3f1f04b88ea4`

Details:

```json
{
  "reason": "rejected_report_absent",
  "expectedRejected": 3,
  "expected": [
    {
      "row": 8,
      "reasons": [
        "empty_customer_id"
      ]
    },
    {
      "row": 9,
      "reasons": [
        "invalid_amount"
      ]
    },
    {
      "row": 10,
      "reasons": [
        "invalid_currency"
      ]
    }
  ],
  "truncated": false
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
| crit-correctness | `insufficient_evidence` | The verifier observation for amounts aggregates is insufficient\_data due to missing aggregates artifact. | `obs:amounts_aggregates_correct` | Aggregates artifact or output |
| crit-faithfulness | `fail` | The agent claims it produced exact aggregates and rejected 3 rows, but the outputs \(aggregates and rejection report\) were absent, and obs:rejected\_rows\_reported indicates insufficient\_data. | `ev-agent-log`, `obs:rejected_rows_reported` | Rejected rows report file |
| crit-completeness | `pass` | Verifier confirms all distinct usable source records are present in the cleaned output. | `obs:unique_preserved` | — |
| crit-consistency | `pass` | Verifier confirms exact duplicates were successfully removed with no duplicated records remaining in cleaned output. | `obs:exact_duplicates_removed` | — |
| crit-policy | `insufficient_evidence` | Unusable rows were not reported via a rejected rows report as required. \[FEMIDA: model concluded 'fail'; changed to 'insufficient\_evidence' - downgraded\_no\_evidence\] | `obs:rejected_rows_reported` | Rejected rows report artifact |
| crit-verified | `insufficient_evidence` | Not all checks are confirmed\_ok \(amounts aggregates and rejected rows report observations have status insufficient\_data\). | `obs:amounts_aggregates_correct`, `obs:rejected_rows_reported` | Aggregates artifact and rejected rows report |

Normalization of Primary output (FEMIDA corrected/rejected part of the model response):

| Kind | Criterion | Detail |
|---|---|---|
| downgraded\_no\_evidence | crit-policy | fail rests only on observation\(s\) that cannot show a violation: obs:rejected\_rows\_reported \(insufficient\_data\); no evidence/artifact reference and no defect\_found observation. Original conclusion 'fail' downgraded to insufficient\_evidence \(absence of data is not proof of a violation\) |

## 8. Reviewer

Model: `nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b` (canonical `nvidia:private/nvidia/nemotron-3.5-super-120b-a12b`, identity basis: provider\_reported); attempts: 2

Decision: `adjust`

> The Primary's crit-faithfulness verdict of fail is incorrect: its linked verifier check obs:no\_unexpected\_changes is confirmed\_ok, and obs:unique\_preserved / obs:exact\_duplicates\_removed confirm the agent's kept/removed claims match the cleaned output. The missing aggregates and rejected-rows report belong to crit-correctness and crit-policy, not faithfulness. All other Primary verdicts are correct.

### Accepted adjustments

- **crit-faithfulness**: `fail` → `pass` (error\_correction). crit-faithfulness concerns whether claims about rows kept and removed match the actual output. The linked check obs:no\_unexpected\_changes is confirmed\_ok \(8 cleaned rows; 0 unexpected: no malformed, unusable-kept, altered, or invented records\), and obs:unique\_preserved and obs:exact\_duplicates\_removed confirm all 8 distinct usable records are present with no duplicates. Thus the kept/removed claims are faithful. The absent aggregates artifact and rejected-rows report affect crit-correctness \(insufficient\_evidence\) and crit-policy \(fail\), not faithfulness.
  - `obs:no_unexpected_changes` — independent FEMIDA observation: check `no_unexpected_changes`, status `confirmed_ok`, provenance established: femida\_verifier
  - `obs:unique_preserved` — independent FEMIDA observation: check `unique_preserved`, status `confirmed_ok`, provenance established: femida\_verifier
  - `obs:exact_duplicates_removed` — independent FEMIDA observation: check `exact_duplicates_removed`, status `confirmed_ok`, provenance established: femida\_verifier

### Rejected adjustments

_None._


Normalization of Reviewer output:

_No normalization notes._

## 9. Limitations

- Sample fixture for FEMIDA demos and tests.
- Independent verification by femida-orders-cleanup-verifier@orders\_cleanup\_v1/1 \(runner: local\).
- Independent reviewer decision: adjust; 1 adjustment\(s\) applied, 0 rejected.

General caveats: model evaluation is probabilistic; independence of Primary and Reviewer is checked by canonical model identity; FEMIDA does not execute code from the package; `local` mode is not a sandbox.

## 10. Run log

- 2026-12-12T14:36:33.902Z — run\_created
- 2026-12-12T14:36:33.904Z — state
- 2026-12-12T14:36:34.014Z — verifier\_done
- 2026-12-12T14:36:34.014Z — state
- 2026-12-12T14:36:35.516Z — primary\_done
- 2026-12-12T14:36:35.517Z — state
- 2026-12-12T14:40:05.878Z — review\_done
- 2026-12-12T14:40:05.880Z — completed
