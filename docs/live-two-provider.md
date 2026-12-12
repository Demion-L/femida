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
| correct | pass | **pass** (completed, result confirmed). Primary: 6/6 criteria `pass`; Reviewer: `confirm`, no adjustments proposed (0 accepted / 0 rejected). Primary took 2 provider attempts (the first got HTTP 503, the second succeeded; `calls.json`). |
| lossy | fail | **not evaluated** — technical failure at `primary_evaluating`: Google HTTP 429/503 (see breakdown below). No verdict exists. |
| insufficient | insufficient_evidence | **not evaluated** — same technical failure (Google HTTP 429/503). No verdict exists. |

A later single attempt for `lossy` and `insufficient` (after ~4 min) failed the same way (HTTP 429 and HTTP 503 "model is currently experiencing high demand").
I stopped there: no further retries, no paid tier, no model switching. The failed runs are kept as evidence; a technical failure is not a verdict.

Durations / usage (correct): Primary 71.9 s, 3497 input / 3308 output tokens (output includes thinking tokens if reported); Reviewer 10.3 s, 4083 input / 1572 output tokens;
run total ≈ 83.5 s wall. Failed scenarios: no usage (calls rejected within ~0.1–1 s). Each failed scenario made **9** rejected HTTP calls per run (3 provider-level attempts × 3 stage-level attempts, retries multiplied), i.e. **18 per scenario over the two runs**; per `calls.json` the rejected calls were: first run lossy 5×503 + 4×429, insufficient 9×429, correct 1×503 (then success); second run lossy 5×503 + 4×429, insufficient 8×429 + 1×503.

## What this does and does not show
- Shown: one real Google→NVIDIA cycle completed end to end on the `correct` sample (verifier → Primary → single Reviewer → deterministic finalizer) with the verdict matching expectation.
- Not shown: behaviour on `lossy` / `insufficient`; any Reviewer adjustment behaviour (none occurred); reliability or calibration of either model. n = 1.
- (Superseded by the retry-budget fix, see `docs/retry-budget.md`: later runs record quota details.) The 429 detail was truncated to 300 characters by the existing error mapping, so which quota (RPM/TPM/RPD) was exceeded is not recorded.

> Correction (2026-12-12, by `calls.json`): an earlier summary said the first failure on `correct` was HTTP 429 and that there were ~19 rejected calls per scenario; the raw data show HTTP 503 and 9 per run (18 per scenario over two runs). Raw result files were not modified.

## Third attempt, with the single retry budget (`docs/live-two-provider-run-fixed/`)
Only `lossy` and `insufficient`, one cycle each, after the fix in `docs/retry-budget.md`. Same models. Both **failed technically at `primary_evaluating`**; no verdicts, so neither scenario is verified.
- lossy: 3 HTTP calls to Google — HTTP 503 `UNAVAILABLE` ("model is currently experiencing high demand"), then 2 timeouts after 120 s. 245 s wall.
- insufficient: 3 HTTP calls — timeout (120 s), then 2× HTTP 503 `UNAVAILABLE`. 125 s wall.
- Total: **6 HTTP calls** (was up to 9 per scenario). NVIDIA was never reached (Primary produced nothing).
- Cause known from the provider's responses: Google model capacity (503) and unresponsiveness (timeouts) for `gemma-4-26b-a4b-it`; no quota violation (429) occurred in this attempt, so no quota data was returned. Earlier 429s (see above) carried no retained quota details because they predate the diagnostics fix.
- Stopped here per instructions: no further retries, no other model, no paid tier.
