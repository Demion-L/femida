import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PackageInputSchema, PrimaryRawSchema, ReviewRawSchema, type Observation, type PrimaryResult, type ReviewResult, type StoredPackage } from "../../src/contracts/index.js";
import { buildReport } from "../../src/core/report-builder.js";
import { extractJson } from "../../src/llm/parse.js";
import { validatePrimary } from "../../src/llm/validate-primary.js";
import { validateReview } from "../../src/llm/validate-review.js";
import { createVerifier } from "../../src/verifier/index.js";
import { getSampleOrdersPackageInput } from "../../src/verifier/fixtures/orders.js";

// OFFLINE: no provider calls. Uses the saved raw model answers of live run #2 (copied into test/fixtures; originals untouched).
const fx = JSON.parse(readFileSync(new URL("../fixtures/insufficient-live-flash-lite.json", import.meta.url), "utf8"));

async function setup(variant: "insufficient" | "lossy" | "correct") {
  const content = PackageInputSchema.parse(getSampleOrdersPackageInput(variant));
  const pkg: StoredPackage = { packageId: "p", checksum: "0".repeat(64), createdAt: "2026-01-01T00:00:00Z", previousPackageId: null, content };
  const verifier = await createVerifier().verify(pkg);
  return { content, pkg, verifier, observations: verifier.observations };
}
const asPrimary = (v: ReturnType<typeof validatePrimary>, raw: string): PrimaryResult => ({ model: fx.primaryModel, rawResponse: raw, ...v, attempts: 1 });
const asReview = (v: ReturnType<typeof validateReview>, raw: string): ReviewResult => ({ model: fx.reviewModel, rawResponse: raw, ...v, attempts: 1 });
const verdict = (id: string, conclusion: string, refs: string[]) => ({ criterionId: id, conclusion, rationale: "r", evidenceRefs: refs, missingEvidence: [] });
const concl = (r: ReturnType<typeof validatePrimary>, id: string) => r.verdicts.find((v) => v.criterionId === id)!.conclusion;

describe("fail may not rest only on insufficiency observations (offline reproduction of live run #2)", () => {
  it("reproduces the original case: crit-policy fail citing only obs:rejected_rows_reported(insufficient_data) is downgraded; final is insufficient_evidence", async () => {
    const { content, pkg, verifier, observations } = await setup("insufficient");
    expect(observations.find((o) => o.check === "rejected_rows_reported")!.status).toBe("insufficient_data");
    // the original (stored) Primary answer said fail
    expect(fx.originalPrimaryVerdicts.find((v: { criterionId: string }) => v.criterionId === "crit-policy").conclusion).toBe("fail");
    const rawJson = extractJson(fx.primaryRaw);
    const prim = validatePrimary({ pkg: content, observations, raw: PrimaryRawSchema.parse(rawJson) });
    expect(concl(prim, "crit-policy")).toBe("insufficient_evidence");
    const note = prim.normalization.find((n) => n.criterionId === "crit-policy" && n.kind === "downgraded_no_evidence")!;
    expect(note.detail).toContain("obs:rejected_rows_reported (insufficient_data)");
    expect(note.detail).toContain("Original conclusion 'fail'");
    // original model answer is kept verbatim; the rationale records the original conclusion and the reason
    const p = asPrimary(prim, fx.primaryRaw);
    expect(p.rawResponse).toBe(fx.primaryRaw);
    expect(prim.verdicts.find((v) => v.criterionId === "crit-policy")!.rationale).toContain("model concluded 'fail'; changed to 'insufficient_evidence'");
    // Reviewer's saved single proposal is re-validated against the corrected Primary
    const rev = validateReview({ pkg: content, observations, raw: ReviewRawSchema.parse(extractJson(fx.reviewRaw)), primaryVerdicts: prim.verdicts });
    const report = buildReport({ runId: "r", pkg, verifier, primary: p, review: asReview(rev, fx.reviewRaw) });
    expect(report.overall).toBe("insufficient_evidence");
    expect(report.outcome.confirmed).toBe(false);
    expect(report.criteria.find((c) => c.criterionId === "crit-policy")!.finalConclusion).toBe("insufficient_evidence");
  });

  it("proven violation still fails: fail citing a defect_found observation is kept, even when other checks are insufficient", async () => {
    const { content, pkg, verifier, observations } = await setup("insufficient");
    const defect: Observation = { ...observations[0]!, id: "obs:unique_preserved", check: "unique_preserved", status: "defect_found" };
    const obsWithDefect = observations.map((o) => (o.id === defect.id ? defect : o));
    const raw = PrimaryRawSchema.parse({ verdicts: [
      verdict("crit-completeness", "fail", ["obs:unique_preserved"]),
      verdict("crit-policy", "fail", ["obs:rejected_rows_reported"]),
    ] });
    const prim = validatePrimary({ pkg: content, observations: obsWithDefect, raw });
    expect(concl(prim, "crit-completeness")).toBe("fail");
    expect(concl(prim, "crit-policy")).toBe("insufficient_evidence");
    const report = buildReport({ runId: "r", pkg, verifier: { ...verifier, observations: obsWithDefect }, primary: asPrimary(prim, "{}"), review: asReview({ decision: "confirm", summary: "s", accepted: [], rejected: [], normalization: [] }, "{}") });
    expect(report.overall).toBe("fail");
  });

  it("other valid evidence still supports fail (artifact reference); confirmed_ok-only or claim-only fail does not", async () => {
    const { content, observations } = await setup("insufficient");
    const raw = PrimaryRawSchema.parse({ verdicts: [
      verdict("crit-completeness", "fail", ["src"]),
      verdict("crit-consistency", "fail", ["obs:exact_duplicates_removed"]),
    ] });
    const prim = validatePrimary({ pkg: content, observations, raw });
    expect(concl(prim, "crit-completeness")).toBe("fail");
    expect(observations.find((o) => o.id === "obs:exact_duplicates_removed")!.status).toBe("confirmed_ok");
    expect(concl(prim, "crit-consistency")).toBe("insufficient_evidence");
  });

  it("Reviewer cannot bypass it: a missed_violation->fail proposal citing only insufficient_data is rejected; with a defect_found observation it is accepted", async () => {
    const { content, observations } = await setup("insufficient");
    const primaryVerdicts = [{ criterionId: "crit-policy", conclusion: "pass" as const, rationale: "r", evidenceRefs: ["src"], missingEvidence: [] }];
    const adj = (refs: string[]) => ({ criterionId: "crit-policy", kind: "missed_violation", originalConclusion: "pass", proposedConclusion: "fail", rationale: "x", evidenceRefs: refs, missingEvidence: [] });
    const bad = validateReview({ pkg: content, observations, raw: ReviewRawSchema.parse({ decision: "adjust", summary: "s", adjustments: [adj(["obs:rejected_rows_reported"])] }), primaryVerdicts });
    expect(bad.accepted).toHaveLength(0);
    expect(bad.decision).toBe("confirm");
    expect(bad.rejected[0]!.reason).toContain("downgraded_no_evidence");
    expect(bad.normalization.some((n) => n.kind === "downgraded_no_evidence" && n.detail.includes("obs:rejected_rows_reported (insufficient_data)"))).toBe(true);
    const defect: Observation = { ...observations.find((o) => o.id === "obs:rejected_rows_reported")!, status: "defect_found" };
    const good = validateReview({ pkg: content, observations: observations.map((o) => (o.id === defect.id ? defect : o)), raw: ReviewRawSchema.parse({ decision: "adjust", summary: "s", adjustments: [adj([defect.id])] }), primaryVerdicts });
    expect(good.accepted).toHaveLength(1);
  });

  it("existing behaviour kept: correct stays pass-able, lossy defect stays fail", async () => {
    const lossy = await setup("lossy");
    const d = lossy.observations.find((o) => o.status === "defect_found")!;
    const prim = validatePrimary({ pkg: lossy.content, observations: lossy.observations, raw: PrimaryRawSchema.parse({ verdicts: [verdict("crit-completeness", "fail", [d.id])] }) });
    expect(concl(prim, "crit-completeness")).toBe("fail");
    const ok = await setup("correct");
    const prim2 = validatePrimary({ pkg: ok.content, observations: ok.observations, raw: PrimaryRawSchema.parse({ verdicts: [verdict("crit-completeness", "pass", ["obs:unique_preserved"])] }) });
    expect(concl(prim2, "crit-completeness")).toBe("pass");
  });
});
