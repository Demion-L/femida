# Live two-provider run #2: Google gemini-3.5-flash-lite (Primary) + NVIDIA nemotron (Reviewer) — 2026-12-12

New pair; **unrelated** to the earlier Gemma/Nemotron results (`docs/live-two-provider.md`, left unchanged). One cycle per scenario, local verifier, free endpoints, retry budget ≤3 HTTP calls per model stage (`docs/retry-budget.md`).
Raw data: `docs/live-flash-lite-nemotron-run/` (`summary.json`, `<scenario>.run.json`, `calls.json`). n=1 per scenario; this checks the cycle, not evaluator quality or calibration.

| | Provider | Requested | Reported by API | Identity basis |
|---|---|---|---|---|
| Primary | `google` | `gemini-3.5-flash-lite` (metadata check: available, `generateContent`) | `gemini-3.5-flash-lite` | provider_reported |
| Reviewer | `nvidia` (OpenAI-compatible protocol, not OpenAI) | `nvidia/nemotron-3.5-super-vl-120b-a12b` | `private/nvidia/nemotron-3.5-super-120b-a12b` | provider_reported |

Different providers and canonical ids; FEMIDA still reports `identity_weak` / `family_unknown` caveats (names/providers indicate, not prove, distinct weights).

| Scenario | Expected | Actual | Match | Primary (verdicts) | Reviewer | HTTP calls (google/nvidia) | Wall |
|---|---|---|---|---|---|---|---|
| correct | pass | **pass** (confirmed) | yes | 6/6 pass | confirm, 0 adjustments | 1 / 1 | 10.4 s |
| lossy | fail | **fail** (not confirmed) | yes | crit-faithfulness, crit-completeness, crit-verified = fail; others pass | confirm, 0 adjustments | 1 / 1 | 31.1 s |
| insufficient | insufficient_evidence | **fail** (not confirmed) | **NO** | crit-correctness, crit-verified = insufficient_evidence; crit-faithfulness, crit-policy = fail; completeness, consistency = pass | adjust: crit-faithfulness fail→pass (accepted) | 1 / 2 (first nvidia call timed out at 120 s, second succeeded) | 212.0 s |

Usage (input/output tokens): correct — google 3496/524, nvidia 4014/963; lossy — google 3529/254, nvidia 3947/3149; insufficient — google 3175/353, nvidia 3736/10922 (the timed-out call has none).
Total HTTP calls: 7 (max 3 per stage respected).

## The unexpected verdict (insufficient → fail)
Not an integration error; the pipeline behaved as designed on what the models said:
- The verifier observed `amounts_aggregates_correct` and `rejected_rows_reported` as `insufficient_data` (no aggregates / rejected report supplied) — correct.
- Primary judged the mandatory criterion `crit-policy` ("unusable rows rejected and reported") as **fail** ("rejected rows report not supplied") instead of `insufficient_evidence`.
  Arguably a missing report is lack of evidence, not proof of violation, so this looks like a Primary judgement error (single sample; no claim about its general behaviour).
- Reviewer corrected a different criterion (`crit-faithfulness` fail→pass: its linked check `no_unexpected_changes` is confirmed_ok) and did not challenge `crit-policy`. One review only, by design, so there was no second pass.
- The deterministic finalizer then applied the unchanged policy: any mandatory `fail` ⇒ overall `fail`, with concerns listing the two insufficient verifier checks. Criteria and policy were not altered to obtain the expected outcome, and the scenario was not rerun.
- Consequence: the pair's cycle completed technically; correctness of this particular evaluation does not match the expected outcome.

## Limits
Single run per scenario; no calibration; the expected outcomes are the project's sample expectations, not ground truth about evaluator reliability. Local verifier only.
