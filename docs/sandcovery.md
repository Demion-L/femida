# Sandcovery: optional independent verifier execution

Status: **adapter implemented** (`src/verifier/runners/sandcovery-http.ts`, REST `https://www.sandcovery.com/api/v1`). It is tested against stubbed `fetch`
(`test/verifier/sandcovery-http.test.ts`) — that checks the contract and lifecycle, **not** real execution. The result of a live run is in the
"Live run" section below. Sandcovery is not needed for the MVP: `local` mode works without it.

## How it works
Enabled by a `verification.environment: "sandcovery"` request and the `SANDCOVERY_API_KEY` key (optionally `SANDCOVERY_SLUG`, default `ec2/2x4`;
`SANDCOVERY_IMAGE`, default `node:24-alpine`). Exactly one sandbox is created per verifier run:
1. `POST /sandboxes` (`slug`, `docker: true`, `ttl_seconds` 300 (capped at 300 in test mode), `Idempotency-Key`), then wait for `status: running`;
2. upload the bundle files and `input.json` (`PUT /files/content`), `docker pull`;
3. `docker run --rm -i --network none --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 128 --memory 1g` with a read-only directory;
4. stdout is parsed by the same `parseObservations` as for `local`; the bundle's `logicHash` matches the local one;
5. `DELETE /sandboxes/{id}` **always**, on success and on any error (3 attempts; 404 counts as "already deleted"). If deletion fails, this is visible in
   `cleanup.succeeded=false` and in the error text; the safety net is the sandbox TTL (300 s), after which the provider destroys the VM, though it may be billed until then.

## Provenance of results
`verifier.conditions` of every result records: `kind: sandcovery`, `sandboxId`, provider/region/VM size, VM egress mode, container parameters,
exec duration, TTL. Observations contain the sha256 of the inspected artifacts; `logicHash` shows exactly which code was executed. The key is never stored or
printed (errors are scrubbed of the key value).

## What happens when it is unavailable
No key, or a provider refusal (402/403/429/5xx, network, image not pulled) → the run ends as `failed` with `error.code = environment_unavailable`, stage `verifying`,
with the reason in the message; a report is **not** produced and the result is **not** replaced by a successful or local one. The app and `local` runs keep working.
An error from the container itself (non-zero exit, invalid output) → `verifier_failed`. Mandatory criteria without observations cannot be confirmed:
lack of evidence stays lack of evidence (the finalization policy was not changed).

## Actual isolation limits (no embellishment)
- The external VM is created with the provider's default egress policy, **`allow_all`**; `deny_all` is not available at the provider level. Egress is intentionally
  not passed in the request, so as not to claim something that is not there.
- `--network none` disables the network **only for the container**. Docker on a provider VM is container isolation, not a micro-VM; FEMIDA has not independently verified its strength.
- Only trusted FEMIDA logic is executed (code from the package is not run in any mode).
- The VM and image are fetched from the external network; sandbox creation is billed to the key owner's account. No payments or purchases were connected; set `spend_limit`
  and `max_concurrent_sandboxes` on the key.
- `local` remains a child process with limits and is **not** a sandbox.

## Live run
`pnpm tsx scripts/live-sandcovery-check.ts [out.json]` — one bounded run (one VM, then deletion). It is not part of `pnpm check`.

## Live run (2026-12-12)

One bounded run of `scripts/live-sandcovery-check.ts` (ec2/2x4, TTL 300 s): VM `sbx_01a26a5e-…` was created, the FEMIDA verifier ran in
`docker run --network none` on the `invented` sample, and the VM was destroyed (DELETE 200; subsequent GET: `end_reason=destroyed`). The check statuses matched
local mode (5× confirmed_ok, `no_unexpected_changes=defect_found` — expected for the sample). Result: `docs/sandcovery-live-result.json`.
Limits: VM egress is `allow_all`; isolation is Docker on a provider VM, not independently verified by FEMIDA; a single run — robustness and concurrency were not tested.
