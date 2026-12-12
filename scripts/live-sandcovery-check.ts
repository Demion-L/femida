/**
 * ONE bounded LIVE run of the FEMIDA verifier in Sandcovery (real VM, real Docker). Not part of `pnpm check`.
 * Requires SANDCOVERY_API_KEY in the environment (never printed). Creates one sandbox (default ec2/2x4, TTL 300s) and destroys it.
 * Usage: SANDCOVERY_API_KEY=... pnpm tsx scripts/live-sandcovery-check.ts [out.json]
 * On provider refusal it records the reason and exits 3; it does not retry or explore the service.
 */
import { writeFileSync } from "node:fs";
import { FemidaError, StoredPackageSchema } from "../src/contracts/index.js";
import { createVerifier } from "../src/verifier/index.js";
import { getSampleOrdersPackageInput } from "../src/verifier/fixtures/orders.js";

const out = process.argv[2] ?? "sandcovery-live-result.json";
if (!process.env.SANDCOVERY_API_KEY?.trim()) {
  console.error("SANDCOVERY_API_KEY is not set: live run NOT performed.");
  process.exit(2);
}
const content = getSampleOrdersPackageInput("invented");
content.verification = { ...content.verification!, environment: "sandcovery" };
const pkg = StoredPackageSchema.parse({ packageId: "live-check", checksum: "0".repeat(64), createdAt: new Date().toISOString(), previousPackageId: null, content });

const t0 = Date.now();
try {
  const live = await createVerifier({ env: process.env }).verify(pkg);
  const local = await createVerifier().verify({ ...pkg, content: { ...content, verification: { ...content.verification!, environment: "local" } } });
  const same = JSON.stringify(live.observations.map((o) => [o.check, o.status])) === JSON.stringify(local.observations.map((o) => [o.check, o.status]));
  const rec = { kind: "live", at: new Date().toISOString(), wallMs: Date.now() - t0, statusesMatchLocal: same, logicHashMatchesLocal: live.verifier.logicHash === local.verifier.logicHash, result: live };
  writeFileSync(out, JSON.stringify(rec, null, 2));
  console.log(JSON.stringify({ ok: true, wallMs: rec.wallMs, statuses: live.observations.map((o) => `${o.check}=${o.status}`), statusesMatchLocal: same, cleanup: live.cleanup, conditions: live.verifier.conditions }, null, 2));
} catch (e) {
  const fe = e instanceof FemidaError ? e : undefined;
  const rec = { kind: "live", at: new Date().toISOString(), wallMs: Date.now() - t0, ok: false, code: fe?.code ?? "error", message: String((e as Error)?.message ?? e).replace(process.env.SANDCOVERY_API_KEY!, "[redacted]") };
  writeFileSync(out, JSON.stringify(rec, null, 2));
  console.error(JSON.stringify(rec, null, 2));
  process.exit(3);
}
