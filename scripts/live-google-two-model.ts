/**
 * ONE LIVE two-model cycle per scenario (correct / lossy / insufficient): Primary -> single Reviewer -> deterministic finalizer.
 * Real FEMIDA pipeline (local verifier, real mode, real providers). NOT part of `pnpm check`. Never prints keys.
 *   FEMIDA_PRIMARY=google:<model> FEMIDA_REVIEWER=google:<model> pnpm tsx scripts/live-google-two-model.ts [outDir]
 * Free-tier only: this script has no billing path. Every provider call is recorded (duration, usage, reported model); each scenario is run
 * exactly once (technical retries inside FEMIDA are bounded by the product). A provider refusal is recorded as such; nothing is retried by this script.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { build } from "../src/main.js";
import { loadConfig } from "../src/config.js";
import { createProviderRegistry } from "../src/llm/index.js";
import type { LlmProvider } from "../src/llm/types.js";
import { getSampleOrdersPackageInput } from "../src/verifier/fixtures/orders.js";

const outDir = process.argv[2] ?? "docs/live-google-run";
if (!(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY)) { console.error("GEMINI_API_KEY / GOOGLE_API_KEY not set: live run NOT performed."); process.exit(2); }
mkdirSync(outDir, { recursive: true });

const calls: Array<Record<string, unknown>> = [];
let scenario = "";
const real = createProviderRegistry(process.env).get("google");
const recording: LlmProvider = {
  id: "google",
  identify: (m) => real.identify(m),
  async complete(a) {
    const t = Date.now();
    const rec: Record<string, unknown> = { scenario, model: a.model, at: new Date(t).toISOString() };
    try {
      const r = await real.complete(a);
      Object.assign(rec, { ok: true, durationMs: Date.now() - t, reportedModel: r.reportedModel ?? null, usage: r.usage ?? null, outputChars: r.text.length });
      return r;
    } catch (e) {
      Object.assign(rec, { ok: false, durationMs: Date.now() - t, error: String((e as Error).message).slice(0, 300) });
      throw e;
    } finally { calls.push(rec); }
  },
};

const config = loadConfig({ ...process.env, FEMIDA_MODE: "real", FEMIDA_DB: join(mkdtempSync(join(tmpdir(), "femida-live-")), "live.db"), FEMIDA_PORT: "0" });
const { app, config: cfg } = build(config, process.env, [recording]);
const expected: Record<string, string> = { correct: "pass", lossy: "fail", insufficient: "insufficient_evidence" };
const summary: Array<Record<string, unknown>> = [];
for (const name of ["correct", "lossy", "insufficient"] as const) {
  scenario = name;
  const t0 = Date.now();
  const pkg = app.createPackage(getSampleOrdersPackageInput(name));
  const run = app.startRun(pkg.packageId);
  const done = await app.waitForRun(run.runId, 20 * 60_000);
  const report = app.getReport(done.runId);
  const row = { scenario: name, expected: expected[name], state: done.state, overall: done.report?.overall ?? null, error: done.error ?? null, wallMs: Date.now() - t0 };
  summary.push(row);
  writeFileSync(join(outDir, `${name}.run.json`), JSON.stringify({ ...row, run: done, report }, null, 2));
  console.log(JSON.stringify(row));
}
writeFileSync(join(outDir, "calls.json"), JSON.stringify(calls, null, 2));
writeFileSync(join(outDir, "summary.json"), JSON.stringify({ at: new Date().toISOString(), primary: cfg.primary, reviewer: cfg.reviewer, summary }, null, 2));
await app.close();
