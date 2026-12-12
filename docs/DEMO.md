# FEMIDA demo guide

What the audience should take away: FEMIDA receives an agent's result and human criteria, **independently checks the data**, gets a Primary assessment, runs **one** review by a different evaluator, and
produces the final verdict by **program rules**. It does not run the executor, does not fix its result, and does not treat "done" as evidence.

## 1. Start (demo mode, fully offline)
```bash
pnpm install
pnpm demo                      # http://127.0.0.1:8787   (UI + API, fresh database data/demo.db)
# if 8787 is busy:  FEMIDA_PORT=8799 pnpm demo
```
`pnpm demo` = `FEMIDA_MODE=demo`, no external LLM calls, `SANDCOVERY_API_KEY` is removed from the process, so nothing leaves the machine. A short **Demo mode** bar stays visible in the UI (its *Details* link explains the limits):
**the Primary and Reviewer in this mode are deterministic rule engines (`demo:rule-*`), not LLMs.** The independent verifier (data checks) and the finalizer are the real FEMIDA code.
(Verified command: `FEMIDA_PORT=<free port> pnpm demo`, opened in a real browser; this checkout's first demo start also exposed and fixed a missing `data/` directory.)

## 2. Live route in the browser (about 6 minutes)
Same steps for each scenario: **Run demo → click the scenario → watch the progress → read the verdict and key facts → open *Details* and click an evidence link → Download report (menu: .md or .json).** The package is created and the run started for you (both stay in *Packages* and *Run history*). Other entry points: **Import JSON** (file or pasted text → *Check package* → *Run evaluation*) and **Advanced setup** (the full manual editor, including the other sample variants).

| # | Scenario (sample) | Say | What to point at | Expected |
|---|---|---|---|---|
| 1 | *Correct result* | "The agent says it is done. FEMIDA does not take its word." | Stepper (Queued → Verification → Primary → Reviewer → Completed); *Independent verifier observations* all `confirmed_ok`; *Scope of confirmation*; provenance table: the agent log is `unestablished`, only `femida_verifier` observations are established | **pass**, result confirmed |
| 2 | *Data loss* | "A unique order disappeared." | Result `fail` with the reason sentence; the row `crit-completeness` → click `obs:unique_preserved`: it jumps to the observation (`defect_found`, "1 of 8 distinct usable source records are missing", sha256 of both tables) | **fail** (mandatory criteria `crit-completeness`, `crit-verified`), not confirmed |
| 3 | *Insufficient evidence* | "Source and cleaned tables are given, but no aggregates and no rejected-rows report. Is that a violation? Not proven — it is missing evidence." | `Not covered`, the *Missing* column ("supply the artifacts it needs"), observations `insufficient_data` with "No aggregates artifact was supplied" | **insufficient_evidence**: not confirmed, and different from case 2 (proven defect) |

Extra (1 minute): **technical error vs verdict.** Advanced setup → Sample `insufficient` → Load → set *Execution environment* to `sandcovery` → Save → Start. With no Sandcovery key the run ends `failed`:
a red "Technical error (this is NOT a substantive verdict)" box (`environment_unavailable`, stage `verifying`) and no report. FEMIDA does not fall back to local silently. In *Run history* it shows as `technical error`, not as a result.

Where each layer is visible on a run page: **Primary raw model response** (details, unchanged), **Primary normalization** / **Reviewer response normalization** (what FEMIDA changed and why),
**Accepted / Rejected adjustments** (the single Reviewer pass), and **Final report** (finalizer decision, policy `femida.finalization/1`, "outside the LLMs").
In demo mode the rule-based Reviewer agrees with the rule-based Primary, so no adjustments appear — use section 3 to show a real adjustment.

## 3. Saved results of REAL runs (read-only, not live)
Nothing here is produced during the demo; open the files. Do not present them as one story.

| What | Where | Honest label |
|---|---|---|
| Three real cycles, Google `gemini-3.5-flash-lite` (Primary) → NVIDIA `nemotron-3.5-super-vl-120b-a12b` (Reviewer), 2026-12-12 | `docs/live-flash-lite-nemotron.md`; raw data `docs/live-flash-lite-nemotron-run/`; readable reports `docs/saved-reports/live-flash-lite-nemotron-{correct,lossy,insufficient}.md` | `correct` → pass, `lossy` → fail, **`insufficient` → fail (wrong; expected `insufficient_evidence`)**. In `insufficient` the Reviewer really changed `crit-faithfulness` fail → pass, but did not challenge the unjustified `crit-policy` fail. n = 1 per scenario, no calibration. |
| Same `insufficient` answers re-validated under the corrected grounding rule | `docs/evidence-grounding-rule.md`, test `test/llm/ungrounded-fail.test.ts`, report `docs/saved-reports/offline-replay-insufficient-grounded.md` | **Offline replay, no model was called.** Result `insufficient_evidence`. It is not a new live experiment. |
| Earlier pair Gemma-4 → Nemotron | `docs/live-two-provider.md` | only `correct` finished (pass); `lossy`/`insufficient` blocked by Google 429/503 — a technical failure, no verdict. |

The `saved-reports/*.md` files are regenerated offline from the saved JSON with `pnpm demo:reports` (existing report renderer; originals only read).

## 4. Limits to state out loud
- Demo evaluators are rules, not LLMs; they show the pipeline and the finalizer, not model quality.
- Real-model evidence is small (n = 1 per scenario, one pair, one wrong verdict that led to a rule fix); no calibration, no claim of general reliability.
- Verifier runs locally (a child process with limits, **not** a sandbox). A Sandcovery VM run was checked once separately (`docs/sandcovery.md`); the demo does not use it.
- One scenario family only (`orders_cleanup_v1`). Local, single-process; no public deployment was done.
