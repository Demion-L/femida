/**
 * LIVE check (not part of vitest): runs Primary then Reviewer against a real local Ollama.
 *   pnpm tsx scripts/live-llm-check.ts [variant] [primaryModel] [reviewerModel]
 * Env: OLLAMA_HOST (default http://localhost:11434), TIMEOUT_MS (default 600000).
 * Uses the real FEMIDA verifier (local runner) for observations and the sample orders package.
 * Output: JSON report on stdout (raw responses included). Exit 0 on a structurally valid result, 2 on an honest technical error.
 */
import { FemidaError, PackageInputSchema, type StoredPackage } from "../src/contracts/index.js";
import { createPrimary, createReviewer, createProviderRegistry } from "../src/llm/index.js";

const variant = process.argv[2] ?? "lossy";
const primaryModel = process.argv[3] ?? "qwen2.5-coder:7b";
const reviewerModel = process.argv[4] ?? "qwen2.5-coder:1.5b";
const timeoutMs = Number(process.env.TIMEOUT_MS ?? 600_000);

async function loadPackage(): Promise<{ pkg: StoredPackage; observations: Awaited<ReturnType<ReturnType<typeof import("../src/verifier/index.js").createVerifier>["verify"]>>["observations"] }> {
  const mod = await import("../src/verifier/index.js");
  const content = PackageInputSchema.parse(mod.getSampleOrdersPackageInput(variant as never));
  const pkg: StoredPackage = { packageId: "live-sample", checksum: "0".repeat(64), createdAt: new Date().toISOString(), previousPackageId: null, content };
  const observations = content.verification ? (await mod.createVerifier().verify(pkg)).observations : [];
  return { pkg, observations };
}

const t0 = Date.now();
const { pkg, observations } = await loadPackage();
const providers = createProviderRegistry(process.env);
const deps = { providers, timeoutMs };
const report: Record<string, unknown> = { variant, primaryModel, reviewerModel, observations: observations.map((o) => `${o.id}=${o.status}`) };
try {
  const primary = await createPrimary(deps).evaluate({ pkg, observations }, { provider: "ollama", model: primaryModel });
  report.primary = primary;
  report.primarySeconds = (Date.now() - t0) / 1000;
  const t1 = Date.now();
  const review = await createReviewer(deps).review({ pkg, observations, primary }, { provider: "ollama", model: reviewerModel });
  report.review = review;
  report.reviewSeconds = (Date.now() - t1) / 1000;
  console.log(JSON.stringify(report, null, 2));
} catch (e) {
  report.error = e instanceof FemidaError ? { code: e.code, retryable: e.retryable, message: e.message } : { message: String(e) };
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = 2;
}
