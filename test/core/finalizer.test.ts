import { describe, expect, it } from "vitest";
import type { Adjustment, Conclusion, Observation, StoredPackage } from "../../src/contracts/index.js";
import { finalize } from "../../src/core/index.js";
import { model, pkgInput } from "./helpers.js";

type Crit = { id: string; category?: string; mandatory?: boolean; linkedChecks?: string[] };
const obs = (check: string, status: Observation["status"], established: "femida_verifier" | "unestablished" = "femida_verifier"): Observation => ({
  id: `obs:${check}`, check: check as Observation["check"], status, rationale: `${check} ${status}`, details: {}, inputs: [], provenance: { claimed: "femida_verifier", established } });

function run(opts: { mode?: "pre_execution" | "post_execution"; criteria: Crit[]; verdicts: Record<string, [Conclusion, string[]?]>; observations?: Observation[]; accepted?: Adjustment[]; rejected?: Array<{ adjustment: Adjustment; reason: string }> }) {
  const criteria = opts.criteria.map((c) => ({ id: c.id, title: c.id, description: "d", category: c.category ?? "Correctness", mandatory: c.mandatory ?? true, applicable: true, linkedChecks: c.linkedChecks }));
  const pkg = { packageId: "p", checksum: "a".repeat(64), createdAt: "t", previousPackageId: null,
    content: pkgInput({ mode: opts.mode ?? "post_execution", criteria }) } as unknown as StoredPackage;
  return finalize({ pkg, verifier: opts.observations ? { observations: opts.observations, verifier: { name: "v", version: "1", logicHash: "h", runner: "local", conditions: {} }, startedAt: "t", finishedAt: "t" } : null,
    primary: { model: model("p"), rawResponse: "", verdicts: Object.entries(opts.verdicts).map(([criterionId, [conclusion, refs]]) => ({ criterionId, conclusion, rationale: "r", evidenceRefs: refs ?? ["e1"], missingEvidence: [] })), notApplicable: [], normalization: [], attempts: 1 },
    review: { model: model("r"), rawResponse: "", decision: opts.accepted?.length ? "adjust" : "confirm", summary: "", accepted: opts.accepted ?? [], rejected: opts.rejected ?? [], normalization: [], attempts: 1 } });
}
const adj = (criterionId: string, from: Conclusion, to: Conclusion, refs: string[] = ["e1"]): Adjustment =>
  ({ criterionId, kind: "error_correction", originalConclusion: from, proposedConclusion: to, rationale: "adj", evidenceRefs: refs, missingEvidence: [] });

describe("finalization policy femida.finalization/1", () => {
  it("clean pass without concerns", () => {
    const f = run({ criteria: [{ id: "a" }], verdicts: { a: ["pass"] } });
    expect(f.overall).toBe("pass");
    expect(f.concerns).toEqual([]);
  });
  it("a mandatory failure excludes any positive outcome, optional concerns stay visible", () => {
    const f = run({ criteria: [{ id: "a" }, { id: "b", mandatory: false }], verdicts: { a: ["fail"], b: ["fail"] } });
    expect(f.overall).toBe("fail");
    expect(f.concerns.join()).toContain('"b"');
  });
  it("optional failure => pass_with_concerns", () => {
    expect(run({ criteria: [{ id: "a" }, { id: "b", mandatory: false }], verdicts: { a: ["pass"], b: ["fail"] } }).overall).toBe("pass_with_concerns");
  });
  it("insufficient evidence on a mandatory criterion never yields success", () => {
    expect(run({ criteria: [{ id: "a" }], verdicts: { a: ["insufficient_evidence"] } }).overall).toBe("insufficient_evidence");
  });
  it("mandatory conflict => unresolved_conflict (and fail still beats it)", () => {
    expect(run({ criteria: [{ id: "a" }], verdicts: { a: ["conflict"] } }).overall).toBe("unresolved_conflict");
    expect(run({ criteria: [{ id: "a" }, { id: "b" }], verdicts: { a: ["conflict"], b: ["fail"] } }).overall).toBe("fail");
  });
  it("independent defect cannot be overridden: primary pass is forced to fail", () => {
    const f = run({ criteria: [{ id: "a", linkedChecks: ["unique_preserved"] }], verdicts: { a: ["pass", ["obs:unique_preserved"]] }, observations: [obs("unique_preserved", "defect_found")] });
    expect(f.overall).toBe("fail");
    expect(f.criteria[0]).toMatchObject({ finalConclusion: "fail", finalSource: "policy" });
    expect(f.criteria[0]!.policyNotes[0]).toMatch(/cannot be overridden/);
  });
  it("model conflict caused by a verifier defect resolves to fail, not a soft conflict", () => {
    const f = run({ criteria: [{ id: "a", linkedChecks: ["unique_preserved"] }], verdicts: { a: ["conflict"] }, observations: [obs("unique_preserved", "defect_found")] });
    expect(f.overall).toBe("fail");
  });
  it("reviewer upgrade to pass over a verifier defect is rejected with a reason", () => {
    const f = run({ criteria: [{ id: "a", linkedChecks: ["unique_preserved"] }], verdicts: { a: ["fail", ["obs:unique_preserved"]] },
      observations: [obs("unique_preserved", "defect_found")], accepted: [adj("a", "fail", "pass", ["obs:unique_preserved"])] });
    expect(f.overall).toBe("fail");
    expect(f.adjustments).toEqual([expect.objectContaining({ status: "rejected", decidedBy: "finalization_policy" })]);
    expect(f.adjustments[0]!.reason).toMatch(/non-vacuous|independent defect/);
  });
  it("reviewer upgrade to pass without any evidence is rejected: role alone is not evidence", () => {
    const f = run({ criteria: [{ id: "a" }], verdicts: { a: ["fail"] }, accepted: [adj("a", "fail", "pass", [])] });
    expect(f.overall).toBe("fail");
    expect(f.adjustments[0]).toMatchObject({ status: "rejected" });
  });
  it("overturning a primary fail with client-supplied evidence alone is rejected", () => {
    const f = run({ criteria: [{ id: "a" }], verdicts: { a: ["fail"] }, accepted: [adj("a", "fail", "pass", ["e1"])] });
    expect(f.overall).toBe("fail");
    expect(f.adjustments[0]).toMatchObject({ status: "rejected" });
  });
  it("reviewer upgrade backed by a FEMIDA confirmed_ok observation is applied and marked", () => {
    const f = run({ criteria: [{ id: "a" }], verdicts: { a: ["fail"] }, observations: [obs("unique_preserved", "confirmed_ok")], accepted: [adj("a", "fail", "pass", ["obs:unique_preserved"])] });
    expect(f.criteria[0]).toMatchObject({ finalConclusion: "pass", finalSource: "reviewer", adjustedByReviewer: true });
    expect(f.adjustments[0]).toMatchObject({ status: "applied" });
    expect(f.overall).toBe("pass_with_concerns");
  });
  it("reviewer downgrade and review-stage rejections are both recorded", () => {
    const rejected = [{ adjustment: adj("a", "pass", "fail", ["zzz"]), reason: "unknown evidence ref zzz" }];
    const f = run({ criteria: [{ id: "a" }, { id: "b" }], verdicts: { a: ["pass"], b: ["pass"] }, accepted: [adj("b", "pass", "fail")], rejected });
    expect(f.overall).toBe("fail");
    expect(f.adjustments.map((a) => `${a.criterionId}:${a.status}:${a.decidedBy}`).sort()).toEqual(["a:rejected:review_validation", "b:applied:finalization_policy"]);
  });
  it("duplicate and mismatched adjustments are rejected, not silently dropped", () => {
    const f = run({ criteria: [{ id: "a" }], verdicts: { a: ["pass"] }, accepted: [adj("a", "pass", "fail"), adj("a", "pass", "insufficient_evidence"), adj("a", "fail", "pass")] });
    expect(f.adjustments.filter((a) => a.status === "rejected")).toHaveLength(2);
    expect(f.overall).toBe("fail");
  });
  it("pre_execution: intent only, Verified Outcome cannot pass, outcome never confirmed", () => {
    const f = run({ mode: "pre_execution", criteria: [{ id: "a" }, { id: "v", category: "Verified Outcome" }], verdicts: { a: ["pass"], v: ["pass"] }, observations: [obs("unique_preserved", "confirmed_ok")] });
    expect(f.subjectKind).toBe("intent_only");
    expect(f.outcome.confirmed).toBe(false);
    expect(f.overall).toBe("insufficient_evidence");
  });
  it("Verified Outcome pass needs a cited FEMIDA-established confirmed_ok observation", () => {
    const base = { criteria: [{ id: "v", category: "Verified Outcome", linkedChecks: ["unique_preserved"] }] };
    expect(run({ ...base, verdicts: { v: ["pass", ["e1"]] }, observations: [obs("unique_preserved", "confirmed_ok")] }).overall).toBe("insufficient_evidence");
    const ok = run({ ...base, verdicts: { v: ["pass", ["obs:unique_preserved"]] }, observations: [obs("unique_preserved", "confirmed_ok")] });
    expect(ok.overall).toBe("pass");
    expect(ok.outcome).toMatchObject({ confirmed: true });
    expect(ok.outcome.scope[0]).toContain("unique_preserved");
  });
  it("positive result without FEMIDA observations is not an outcome confirmation", () => {
    const f = run({ criteria: [{ id: "a" }], verdicts: { a: ["pass"] } });
    expect(f.subjectKind).toBe("actual_result");
    expect(f.outcome.confirmed).toBe(false);
    expect(f.outcome.notCovered.join()).toMatch(/without any FEMIDA-established/);
  });
  it("verifier check_error / failed cleanup / unlinked defect keep a pass from being clean", () => {
    expect(run({ criteria: [{ id: "a" }], verdicts: { a: ["pass"] }, observations: [obs("unique_preserved", "check_error")] }).overall).toBe("pass_with_concerns");
  });
  it("a defect tied to no applicable criterion cannot be dismissed: overall fail, outcome not confirmed", () => {
    const f = run({ criteria: [{ id: "a" }], verdicts: { a: ["pass"] }, observations: [obs("unique_preserved", "defect_found"), obs("rejected_rows_reported", "confirmed_ok")] });
    expect(f.overall).toBe("fail");
    expect(f.outcome.confirmed).toBe(false);
  });
  it("a defect bearing only on an optional criterion keeps the outcome unconfirmed", () => {
    const f = run({ criteria: [{ id: "a" }, { id: "o", mandatory: false, linkedChecks: ["unique_preserved"] }], verdicts: { a: ["pass"], o: ["pass"] },
      observations: [obs("unique_preserved", "defect_found"), obs("rejected_rows_reported", "confirmed_ok")] });
    expect(f.overall).toBe("pass_with_concerns");
    expect(f.outcome.confirmed).toBe(false);
  });
  it("vacuous observations confirm nothing", () => {
    const vac = { ...obs("distinct_same_id_preserved", "confirmed_ok"), details: { vacuous: true } };
    const f = run({ criteria: [{ id: "v", category: "Verified Outcome", linkedChecks: ["distinct_same_id_preserved"] }], verdicts: { v: ["pass", ["obs:distinct_same_id_preserved"]] }, observations: [vac] });
    expect(f.overall).toBe("insufficient_evidence");
    expect(f.outcome.confirmed).toBe(false);
  });
  it("no mandatory applicable criteria => insufficient_evidence", () => {
    expect(run({ criteria: [{ id: "a", mandatory: false }], verdicts: { a: ["pass"] } }).overall).toBe("insufficient_evidence");
  });
});
