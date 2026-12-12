/**
 * Offline: renders Markdown reports from ALREADY SAVED results with the existing report renderer. No model/provider/network calls.
 *  - docs/saved-reports/live-flash-lite-nemotron-<scenario>.md : the saved REAL run (Google gemini-3.5-flash-lite -> NVIDIA nemotron), unchanged data.
 *  - docs/saved-reports/offline-replay-insufficient-grounded.md : the saved raw answers of the real `insufficient` run re-validated under the
 *    current grounding rule (docs/evidence-grounding-rule.md). An OFFLINE REPLAY, not a model run.
 * Originals in docs/live-flash-lite-nemotron-run/ are only read.   Usage: pnpm tsx scripts/render-saved-reports.ts
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { PackageInputSchema, PrimaryRawSchema, ReviewRawSchema, RunRecordSchema, type StoredPackage } from "../src/contracts/index.js";
import { buildReport } from "../src/core/report-builder.js";
import { extractJson } from "../src/llm/parse.js";
import { validatePrimary } from "../src/llm/validate-primary.js";
import { validateReview } from "../src/llm/validate-review.js";
import { renderReportMarkdown } from "../src/report/markdown.js";
import { getSampleOrdersPackageInput } from "../src/verifier/fixtures/orders.js";

const dir = "docs/live-flash-lite-nemotron-run";
const out = "docs/saved-reports";
mkdirSync(out, { recursive: true });
const pkgFor = (scenario: string, packageId: string): StoredPackage =>
  ({ packageId, checksum: "0".repeat(64), createdAt: "2026-12-12T00:00:00Z", previousPackageId: null, content: PackageInputSchema.parse(getSampleOrdersPackageInput(scenario as never)) });

for (const scenario of ["correct", "lossy", "insufficient"]) {
  const saved = JSON.parse(readFileSync(`${dir}/${scenario}.run.json`, "utf8"));
  const run = RunRecordSchema.parse(saved.run);
  const banner = `> **SAVED RESULT of a REAL run (2026-12-12), rendered offline from \`${dir}/${scenario}.run.json\`.** Primary: google/gemini-3.5-flash-lite, Reviewer: nvidia/nemotron-3.5-super-vl-120b-a12b. Expected: ${saved.expected}; actual: ${run.report?.overall}. Not a current run; no model was called to produce this file.\n\n`;
  writeFileSync(`${out}/live-flash-lite-nemotron-${scenario}.md`, banner + renderReportMarkdown(run, pkgFor(scenario, run.packageId)));
}

// offline replay of the saved `insufficient` raw answers under the current rules
const saved = JSON.parse(readFileSync(`${dir}/insufficient.run.json`, "utf8"));
const run = RunRecordSchema.parse(saved.run);
const pkg = pkgFor("insufficient", run.packageId);
const observations = run.verifier!.observations;
const prim = validatePrimary({ pkg: pkg.content, observations, raw: PrimaryRawSchema.parse(extractJson(run.primary!.rawResponse)) });
const primary = { ...run.primary!, ...prim };
const rev = validateReview({ pkg: pkg.content, observations, raw: ReviewRawSchema.parse(extractJson(run.review!.rawResponse)), primaryVerdicts: prim.verdicts });
const review = { ...run.review!, ...rev };
const report = buildReport({ runId: run.runId, pkg, verifier: run.verifier, primary, review });
const replay = { ...run, primary, review, report };
const banner = `> **OFFLINE REPLAY — NOT a model run.** The raw answers saved from the real \`insufficient\` run (\`${dir}/insufficient.run.json\`) were re-validated with the current grounding rule (\`docs/evidence-grounding-rule.md\`). The original live outcome was \`fail\`; the replay gives \`${report.overall}\`. The raw responses below are the original ones, unchanged.\n\n`;
writeFileSync(`${out}/offline-replay-insufficient-grounded.md`, banner + renderReportMarkdown(RunRecordSchema.parse(replay), pkg));
console.log("rendered", report.overall);
