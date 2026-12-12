# Live two-provider run: Google (Primary) + NVIDIA Build (Reviewer) — 2026-12-12

Single experiment on free endpoints; it checks that the cycle works, **not** evaluator quality or calibration. Local verifier (no Sandcovery).
Script: `scripts/live-google-two-model.ts`. Raw results: `docs/live-two-provider-run/` (first run), `docs/live-two-provider-run-retry/` (one later attempt for the two scenarios that failed);
each has `summary.json`, `<scenario>.run.json` (full run record + report), `calls.json` (every provider call: duration, usage, reported model, error).

| | Provider | Requested model | Reported by the API | Identity basis |
|---|---|---|---|---|
| Primary | `google` (Gemini API, native generateContent) | `gemma-4-26b-a4b-it` | `gemma-4-26b-a4b-it` | provider_reported |
| Reviewer | `nvidia` (NVIDIA Build, OpenAI-compatible protocol; **not** OpenAI) | `nvidia/nemotron-3.5-super-vl-120b-a12b` | `private/nvidia/nemotron-3.5-super-120b-a12b` | provider_reported |

Canonical ids differ (`google:gemma-4-26b-a4b-it` vs `nvidia:private/nvidia/nemotron-3.5-super-120b-a12b`), providers differ. FEMIDA still lists caveats
`identity_weak` / `family_unknown`: distinct names and providers are evidence of distinctness, not proof about the underlying weights.

## Results
| Scenario | Expected | Outcome |
|---|---|---|
| correct | pass | **pass** (completed, result confirmed). Primary: 6/6 criteria `pass`; Reviewer: `confirm`, no adjustments proposed (0 accepted / 0 rejected). Primary took 2 provider attempts (first got HTTP 429, second succeeded). |
| lossy | fail | **not evaluated** — technical failure at `primary_evaluating`: Google HTTP 429 (free-tier quota exceeded). No verdict exists. |
| insufficient | insufficient_evidence | **not evaluated** — same technical failure (HTTP 429). No verdict exists. |

A later single attempt for `lossy` and `insufficient` (after ~4 min) failed the same way (HTTP 429 and HTTP 503 "model is currently experiencing high demand").
I stopped there: no further retries, no paid tier, no model switching. The failed runs are kept as evidence; a technical failure is not a verdict.

Durations / usage (correct): Primary 71.9 s, 3497 input / 3308 output tokens (output includes thinking tokens if reported); Reviewer 10.3 s, 4083 input / 1572 output tokens;
run total ≈ 83.5 s wall. Failed scenarios: no usage (calls rejected within ~0.1–1 s; ~19 rejected calls per scenario because FEMIDA's bounded technical retries fire in quick succession).

## What this does and does not show
- Shown: one real Google→NVIDIA cycle completed end to end on the `correct` sample (verifier → Primary → single Reviewer → deterministic finalizer) with the verdict matching expectation.
- Not shown: behaviour on `lossy` / `insufficient`; any Reviewer adjustment behaviour (none occurred); reliability or calibration of either model. n = 1.
- The 429 detail is truncated to 300 characters by the existing error mapping, so which quota (RPM/TPM/RPD) was exceeded is not recorded.
