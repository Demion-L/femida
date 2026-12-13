<p align="center">
  <img src="docs/assets/femida-cover.png" alt="FEMIDA cover: golden scales of justice between four verified-document cards, with the title FEMIDA and the tagline Independent Evaluation for AI Agents" width="800">
</p>

# FEMIDA

FEMIDA independently evaluates the **intent and the actual results** of autonomous agents against human-defined criteria and evidence.
The question it answers: "Does the claimed result meet the requirements, and what supports that?". FEMIDA does not manage the executor,
does not fix its result, does not change the criteria, and does not treat the agent's own report as evidence.

First scenario: cleaning and aggregating an orders table (CSV/JSON) — `orders_cleanup_v1` (semantics: [docs/adr/001](docs/adr/001-orders-cleanup-semantics.md)).

**Public demo: <https://femida.onrender.com/>** — open it and click **Run demo**. The public demo uses **deterministic demonstration evaluators (rule engines), not live LLMs**; the independent verifier and the finalizer are the real FEMIDA code. It runs on a free Render instance, so the first request after idle may take about a minute, and stored data is not persistent (see [Public deployment](#public-deployment-protection)).

**Local demo:** `pnpm demo` starts the same offline demo (rule-based evaluators, clearly bannered); see [docs/DEMO.md](docs/DEMO.md) for the walkthrough and the saved real-model results.

## How it works

```mermaid
flowchart LR
  P["Evaluation package<br/>task, criteria, data, artifacts, claims"] --> V["Independent verifier<br/>FEMIDA code, 6 checks"]
  V --> A["Primary Evaluator<br/>verdict per criterion"]
  A --> R["Reviewer<br/>exactly one review"]
  R --> F["Finalizer<br/>policy femida.finalization/1"]
  F --> O["Verdict and report<br/>.json / .md"]
```

| Stage | Real mode | Demo mode (incl. the public demo) |
|---|---|---|
| Independent verifier | FEMIDA code | FEMIDA code (same) |
| Primary Evaluator | LLM #1 (`FEMIDA_PRIMARY`) | deterministic rule engine `demo:rule-primary-v1` |
| Reviewer (one pass) | a **different** LLM (`FEMIDA_REVIEWER`) | deterministic rule engine `demo:rule-reviewer-v1` |
| Finalizer | FEMIDA policy code, outside the LLMs | same |

1. **Evaluation package** (task, expected result, `pre_execution|post_execution` mode, criteria with category/required/applicability, data,
   artifacts, agent claims, evidence, constraints). Stored immutably with an id and sha256; an edit creates a new version linked to the previous one.
2. **Independent verifier** — FEMIDA checks the data itself (6 checks → `confirmed_ok | defect_found | insufficient_data | check_error`).
   Only trusted FEMIDA code is executed; code from the package is never run. Money uses exact integer arithmetic.
3. **Primary Evaluator** (LLM #1) — a verdict for each applicable criterion; the response is validated by FEMIDA (the raw response and its normalization are stored separately).
4. **Independent Reviewer** (a different LLM) — exactly one pass: confirms, or proposes a single batch of corrections. There is no second round.
5. **Finalizer** (policy `femida.finalization/1`, outside the LLMs): `pass | pass_with_concerns | fail | insufficient_evidence | unresolved_conflict`,
   plus `intent_only / actual_result`, whether the actual result is confirmed and to what extent; corrections are marked `applied/rejected` with a reason.

Evidence provenance declared by the client is **never** treated as established: only trusted FEMIDA code sets `established`.

## Running

Requires Node ≥ 24 and pnpm.

```bash
pnpm install
pnpm start                     # demo mode at http://127.0.0.1:8787  (UI + API)
pnpm check                     # typecheck + tests + build
```

Configuration is via environment variables, see [.env.example](.env.example). Data: SQLite `data/femida.db` (survives restarts on a machine with a persistent disk; **not** on the free Render instance, see below).

### Modes
| | demo | real |
|---|---|---|
| Evaluators | deterministic rule engine `demo:rule-primary-v1` / `demo:rule-reviewer-v1` — **not an LLM**; judges only from verifier observations | real LLMs: `FEMIDA_PRIMARY` / `FEMIDA_REVIEWER` = `provider:model` (anthropic, openai, google, ollama) |
| Network/keys | not needed | provider keys in env |
| Verifier, finalizer, storage | real | real |

In real mode the models must differ; two aliases of the same model are rejected (`reviewer_not_independent`).

### Three scenarios (via the UI: **Run demo** → pick a scenario; or the CLI)
```bash
export FEMIDA_URL=http://127.0.0.1:8787
for v in correct lossy insufficient; do   # good / buggy / insufficient
  curl -s $FEMIDA_URL/api/samples/$v > /tmp/$v.json
  pnpm cli run "$(pnpm -s cli submit /tmp/$v.json)" --wait; echo "exit=$?"
done
```
Expected: `correct` → `pass` (exit 0, result confirmed); `lossy` → `fail` (record A-3 lost, exit 1);
`insufficient` → `insufficient_evidence` (no aggregates/rejected rows, exit 3). Other samples: `bad_totals`, `id_collapsed`, `dup_kept`, `invented`, `unreported_rejects`, `plan` (pre_execution).
CLI exit codes: 0 pass/pass_with_concerns · 1 fail · 2 technical error · 3 insufficient_evidence/unresolved_conflict.

### API (brief)
`POST /api/packages` · `POST /api/packages/:id/revisions` · `POST /api/packages/:id/runs` (`Idempotency-Key`) · `GET /api/runs/:id` ·
`GET /api/runs/:id/report[.md|.json]` · `GET /api/meta` · `GET /api/samples/:variant`. Client: `src/api/client.ts`, CLI: `src/cli.ts`.
A technical error (`error.code`, status `failed`) is never disguised as a verdict.

### Using the API from another agent or application
The flow is: create a package → start a run → wait until `completed`/`failed` → fetch the report. Authentication is `Authorization: Bearer <token>` only when the server has `FEMIDA_API_TOKEN` set; the public demo does not require it (`GET /api/meta` → `authRequired`).

With curl (`$FEMIDA_URL` e.g. `https://femida.onrender.com`; add `-H "Authorization: Bearer $FEMIDA_API_TOKEN"` if the server needs a token):
```bash
curl -s $FEMIDA_URL/api/samples/correct > pkg.json                       # or your own PackageInput
PKG=$(curl -s -X POST $FEMIDA_URL/api/packages -H 'content-type: application/json' -d @pkg.json | jq -r .packageId)
RUN=$(curl -s -X POST $FEMIDA_URL/api/packages/$PKG/runs -H 'content-type: application/json' -H "Idempotency-Key: demo-$PKG" -d '{}' | jq -r .runId)
while :; do S=$(curl -s $FEMIDA_URL/api/runs/$RUN | jq -r .state); case $S in completed|failed) break;; esac; sleep 1; done
[ "$S" = completed ] || { echo "technical error (state=$S), not a verdict"; exit 2; }
curl -s $FEMIDA_URL/api/runs/$RUN/report | jq '{overall, overallBasis}'
curl -s $FEMIDA_URL/api/runs/$RUN/report.md
```

With the TypeScript client in this repo (`src/api/client.ts`). This is an **illustrative snippet, not a separate FEMIDA agent**: FEMIDA ships no such agent, only the HTTP API, this client and the CLI.
```ts
import { FemidaClient } from "./src/api/client.js";

const femida = new FemidaClient({ baseUrl: process.env.FEMIDA_URL, token: process.env.FEMIDA_API_TOKEN });

const input = await (await fetch(`${femida.baseUrl}/api/samples/correct`)).json(); // replace with your agent's PackageInput
const pkg = await femida.submitPackage(input);                                      // immutable, id + sha256
const run = await femida.startRun(pkg.packageId, { idempotencyKey: `job-${pkg.packageId}` });
const done = await femida.waitForRun(run.runId, { intervalMs: 1000, timeoutMs: 120_000 });

if (done.state === "failed") throw new Error(`technical error: ${done.error?.code}`); // not a verdict
const report = await femida.getReport(run.runId);
console.log(report.overall, report.outcome.confirmed);   // e.g. "pass" true
console.log(await femida.getReportMarkdown(run.runId));
```
`overall` is one of `pass | pass_with_concerns | fail | insufficient_evidence | unresolved_conflict`. The package contract is `PackageInput` in `src/contracts/index.ts`; the exact payload your agent should send for the supported scenario is shown by `GET /api/samples/<variant>`.

## Public deployment protection
`FEMIDA_API_TOKEN` is required when binding to a non-loopback address, with one explicit exception: `FEMIDA_ALLOW_OPEN_PUBLIC=1` allows an open server **in demo mode only** (the public demo works this way; real mode on a public address always requires the token, because open access would let anyone spend provider keys). Other protections: per-IP POST rate limit, caps on concurrent/hourly runs and package count,
request body limit, CSP, redaction of keys in errors/history/reports.

### Real run with two models
`FEMIDA_PRIMARY=anthropic:<model> FEMIDA_REVIEWER=openai:<model> scripts/real-two-model.sh` — starts the server in real mode on a free port,
runs `correct/lossy/insufficient` and checks the exit codes (0/1/3). Without keys/models it exits with code 2 before running; it downloads nothing.
Calls to anthropic/openai are billed by the provider; `google:<model>` (Gemini API, `GEMINI_API_KEY`/`GOOGLE_API_KEY`) can run on the free tier, subject to its rate limits. A run on a single model or with the demo provider is **not** a two-model check.

## Known limitations
- **Sandcovery** (optional): independent verifier execution in a Sandcovery VM inside a Docker container with `--network none`; enabled by the `SANDCOVERY_API_KEY` key. Without the key, or if the provider refuses, a run with `environment: "sandcovery"` ends as `failed` / `environment_unavailable` (no report, no fallback to local); the app and `local` mode work as before. Isolation limits are described in [docs/sandcovery.md](docs/sandcovery.md).
  `local` is a child process with Node permission-model limits, **not a sandbox**.
- The only verifier scenario is `orders_cleanup_v1`. A package without a verification request gets no FEMIDA observations: the demo evaluator returns `insufficient_evidence`, and a positive outcome does not count as confirmation of the result (`outcome.confirmed=false`).
- Demo evaluators are not LLMs; the reasoning quality in real mode depends on the chosen models. Small local models give weak verdicts — the finalizer does not let them override a defect found by the verifier.
- Blind preliminary analysis by the Reviewer is not implemented (out of MVP scope). Model identity is derived from aliases/provider response; independence is not proven for `declared_only` and is flagged with a warning.
- Repeating an `Idempotency-Key` with a different config returns 409 `idempotency_conflict`.
- Not closed after the security review: every package read re-verifies the checksum (expensive for ~20 MB packages), `GET /api/runs` has no pagination, rate limiting covers only POST and is in-memory, there is no `trustProxy` (behind a reverse proxy all clients share one limit), `*_BASE_URL`/`OLLAMA_HOST` are not validated (operator input), provider error text includes up to 300 characters of the upstream response, URLs in report.md are not neutralized. A public deployment needs an external layer (a reverse proxy with limits).
- Single process, SQLite; no horizontal scaling.
- The public demo at <https://femida.onrender.com/> runs on a free Render instance: the SQLite database is **not persisted** across restarts, redeploys or when the free service spins down, so packages, runs and reports created there can disappear at any time. Download anything you want to keep. It runs in demo mode with open access, so do not submit sensitive data.

## Development
`src/contracts` — single source of contracts · `src/core` — storage, orchestration, finalizer · `src/verifier` — independent verification ·
`src/llm` — providers, Primary, Reviewer · `src/api`, `src/ui`, `src/report` — HTTP, UI, reports · `src/demo` — demo provider.
Development governance is MONOLITH (`.monolith/`); it is not a runtime dependency.

License: MIT.
