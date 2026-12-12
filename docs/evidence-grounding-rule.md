# Grounding rule for `fail` (Primary conclusions and Reviewer proposals)

Defect found in live run #2 (`docs/live-flash-lite-nemotron.md`): `src/llm/rules.ts` accepted `fail` with *any* valid evidence/artifact/observation reference. Primary cited only
`obs:rejected_rows_reported` whose status was `insufficient_data` ("could not verify: no report supplied"), so a mandatory `fail` was admitted on mere lack of data and the
deterministic finalizer produced overall `fail` instead of `insufficient_evidence`.

Rule (applies to Primary verdicts and Reviewer adjustments, via the shared `applyRules`): a `fail` stands only if its references include at least one of
- an **evidence** or **artifact** reference (other valid evidence of a violation keeps its force), or
- an **observation with status `defect_found`**.
References to observations that only say `insufficient_data` / `check_error`, or `confirmed_ok`, and claim ids, cannot support `fail`. Such a `fail` is changed to `insufficient_evidence`
with a `downgraded_no_evidence` normalization note stating the original conclusion, the references used with their statuses, and the reason; the model's rationale gets a
"model concluded 'fail'; changed to 'insufficient_evidence'" line. The raw model response is stored unchanged. A Reviewer proposal violating the rule is rejected with the same note.

Not changed: criteria, finalizer policy (a proven mandatory fail still gives overall `fail`, and insufficiency elsewhere does not hide it), the one-pass Reviewer, `pass`/`conflict` rules.
Distinction kept: an artifact not given to the evaluator is not proof that the executor failed to produce it; proving that needs positive evidence.

Limit: the rule is structural (what is cited), not semantic. A `fail` that cites an evidence/artifact id for the wrong reason still passes it (e.g. live run #2's `crit-faithfulness` cited `ev-agent-log`).

Offline verification (no API calls): `test/llm/ungrounded-fail.test.ts` replays the saved raw answers (`test/fixtures/insufficient-live-flash-lite.json`, copied from the live run, which is unchanged):
`crit-policy` becomes `insufficient_evidence` and the report overall becomes `insufficient_evidence`. This is a replay, **not** a new live run.
