# ADR-001 — Semantics of the `orders_cleanup_v1` scenario (frozen before implementation)

Status: accepted for MVP (decided by the implementing agent; owner may revise). Verifier logic version: `orders_cleanup_v1/1`.

## Input records
Source and results are CSV (RFC-4180, first row header, UTF-8, `,` delimiter) or JSON (array of flat objects).
Required fields: `order_id`, `customer_id`, `amount`, `currency`. Other fields are carried and compared as strings.
All values are handled as **strings**; surrounding ASCII/Unicode whitespace is trimmed ("normalised record"). That trim is the ONLY allowed transformation of a kept record
(plus: `amount` may be rewritten to a numerically equal decimal, e.g. `10.5` -> `10.50`; comparison of amounts is numeric on exact minor units).
JSON values: strings/numbers; numbers are converted with their JSON literal text (no float arithmetic); null/objects/arrays => row unusable.

## Unusable (rejected) rows — expected by FEMIDA
A source row is unusable iff any of: `order_id` empty after trim; `customer_id` empty; `amount` is not a decimal matching
`^\d+(\.\d{1,2})?$` (non-negative, ≤2 fractional digits, no sign/exponent/thousands separators); `currency` not matching `^[A-Z]{3}$`;
a required field is missing; CSV row has a wrong column count.
Rows are identified by **1-based data-row index in the source** (header excluded; JSON: array index+1). The agent's rejected report identifies rows by `row` (index) and/or `order_id`; the check matches by row index when present, otherwise by (order_id + full record).

## Exact duplicate
Two usable rows are exact duplicates iff, after trimming, ALL fields (same field set, field values equal as strings, except `amount` compared numerically) are equal. Exactly one representative (the first by source order) must be kept.
Same `order_id` with ANY differing field => **distinct** records; all must be kept (never collapse by ID alone).

## Expected cleaned set
multiset-free set E = distinct normalised usable rows. Agent's cleaned output C is compared as a multiset of normalised rows:
- missing = E \ C (lost unique orders)  → `unique_preserved`, `distinct_same_id_preserved` (if the lost record shares order_id with another source row)
- surplus duplicates = C has a record more than once → `exact_duplicates_removed`
- unexpected = C \ E (added, altered, or an unusable row kept) → `no_unexpected_changes`

## Aggregation
Group key = (`customer_id`, `currency`) over E. For each group: `order_count` (int) and `total_amount` (exact decimal, 2 fractional digits).
Agent's aggregates (CSV/JSON with `customer_id`,`currency`,`order_count`,`total_amount`) must equal the expected exactly; missing/extra/wrong groups => defect.
Money uses BigInt minor units. Supported range: amount ≤ 15 integer digits; a total may reach 10^21 minor units (BigInt, no limit in practice).
Input outside the supported range (more than 15 integer digits) => the row is NOT silently handled: the check returns `insufficient_data` with `out_of_range` detail (never rounding).

## Rejected report
Expected rejected set R = unusable source rows. Agent report must list every row in R (no omissions) and must not list usable rows; extra/missing => defect.
If no rejected artifact is supplied while R is non-empty => `insufficient_data`? NO: => `defect_found` only if the package claims it provides a report; if the artifact is absent => `insufficient_data` ("no rejected report supplied").

## Observation statuses
confirmed_ok / defect_found / insufficient_data (needed artifact absent or unparseable-by-contract data, out of range) / check_error (verifier fault).
Unparseable *agent output* (cleaned table cannot be parsed) = `defect_found` for the check; unparseable *source* = `insufficient_data`.

## Check ids
unique_preserved, exact_duplicates_removed, distinct_same_id_preserved, amounts_aggregates_correct, rejected_rows_reported, no_unexpected_changes.

## Environments
`local`: trusted FEMIDA logic in a child process with time/memory limits. NOT a sandbox; reported as `runner: "local"`, conditions say so.
`sandcovery`: isolated execution; if not configured/available => `FemidaError(environment_unavailable)`; never falls back to local. Cleanup result is stored.
No user code from a package is ever executed.

## Provenance rule
Client `claimedOrigin` is stored as `claimed`; `established` is `unestablished` for all client evidence. Only FEMIDA verifier observations (`obs:*`) carry `established: femida_verifier`.
"Verified Outcome" may be `pass` only if at least one `obs:*` with `confirmed_ok` is cited (post_execution only).
