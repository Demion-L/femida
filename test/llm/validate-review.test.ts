import { describe, expect, it } from "vitest";
import { ReviewRawSchema, type CriterionVerdict } from "../../src/contracts/index.js";
import { validateReview } from "../../src/llm/validate-review.js";
import { makePkg, obs } from "./helpers.js";

const pv = (criterionId: string, conclusion: CriterionVerdict["conclusion"]): CriterionVerdict => ({ criterionId, conclusion, rationale: "r", evidenceRefs: ["a1"], missingEvidence: [] });
const primary = [pv("c1", "pass"), pv("c2", "fail"), pv("c3", "insufficient_evidence")];
const adj = (o: Record<string, unknown>) => ({ criterionId: "c1", kind: "error_correction", originalConclusion: "pass", proposedConclusion: "fail", rationale: "x", evidenceRefs: ["a2"], missingEvidence: [], ...o });
function run(adjustments: unknown[], o: { decision?: string; mode?: "pre_execution" | "post_execution"; observations?: ReturnType<typeof obs>[] } = {}) {
  return validateReview({
    pkg: makePkg(o.mode ? { mode: o.mode } : {}).content, observations: o.observations ?? [], primaryVerdicts: primary,
    raw: ReviewRawSchema.parse({ decision: o.decision ?? "adjust", summary: "s", adjustments }),
  });
}

describe("validateReview", () => {
  it("accepts a valid adjustment", () => {
    const r = run([adj({})]);
    expect(r.decision).toBe("adjust");
    expect(r.accepted).toHaveLength(1);
  });
  it("rejects unknown / non-applicable criteria", () => {
    const r = run([adj({ criterionId: "nope" }), adj({ criterionId: "c4" })]);
    expect(r.rejected.map((x) => x.reason)).toEqual(expect.arrayContaining([expect.stringContaining("unknown"), expect.stringContaining("not applicable")]));
    expect(r.decision).toBe("confirm");
  });
  it("rejects wrong originalConclusion and unchanged proposals", () => {
    const r = run([adj({ originalConclusion: "fail" }), adj({ criterionId: "c2", originalConclusion: "fail", proposedConclusion: "fail" })]);
    expect(r.accepted).toHaveLength(0);
    expect(r.rejected).toHaveLength(2);
  });
  it("allows one adjustment per criterion", () => {
    const r = run([adj({}), adj({ proposedConclusion: "conflict", kind: "unresolvable_conflict" })]);
    expect(r.accepted).toHaveLength(1);
    expect(r.rejected[0]!.reason).toContain("more than one");
  });
  it("rejects (does not downgrade) proposed pass/fail without valid refs", () => {
    const r = run([adj({ evidenceRefs: ["nope", "cl1"] })]);
    expect(r.accepted).toHaveLength(0);
    expect(r.rejected[0]!.reason).toContain("downgraded_no_evidence");
  });
  it("removes unknown refs from accepted adjustments", () => {
    const r = run([adj({ evidenceRefs: ["nope", "a2"] })]);
    expect(r.accepted[0]!.evidenceRefs).toEqual(["a2"]);
    expect(r.normalization.some((n) => n.kind === "rejected_unknown_ref")).toBe(true);
  });
  it("enforces kind/target consistency", () => {
    expect(run([adj({ kind: "missed_violation", proposedConclusion: "conflict" })]).accepted).toHaveLength(0);
  });
  it("adds generic missingEvidence for insufficient_evidence proposals", () => {
    const r = run([adj({ kind: "insufficient_evidence", proposedConclusion: "insufficient_evidence", evidenceRefs: [] })]);
    expect(r.accepted[0]!.missingEvidence).toHaveLength(1);
  });
  it("enforces Verified Outcome and defect observation rules", () => {
    expect(run([adj({ criterionId: "c3", originalConclusion: "insufficient_evidence", proposedConclusion: "pass", evidenceRefs: ["e1"] })]).accepted).toHaveLength(0);
    const ok = run([adj({ criterionId: "c3", originalConclusion: "insufficient_evidence", proposedConclusion: "pass", evidenceRefs: ["obs:unique_preserved"] })], { observations: [obs("unique_preserved", "confirmed_ok")] });
    expect(ok.accepted).toHaveLength(1);
    const d2 = run([adj({ criterionId: "c3", originalConclusion: "insufficient_evidence", proposedConclusion: "pass", evidenceRefs: ["e1"] })], { observations: [obs("unique_preserved", "defect_found")] });
    expect(d2.accepted).toHaveLength(0);
    expect(d2.normalization.some((n) => n.kind === "forced_by_observation")).toBe(true);
    const d3 = run([adj({ criterionId: "c2", originalConclusion: "fail", proposedConclusion: "pass", evidenceRefs: ["obs:unique_preserved"] })], { observations: [obs("unique_preserved", "defect_found")] });
    expect(d3.accepted).toHaveLength(0);
  });
  it("pre_execution: Verified Outcome cannot move off insufficient_evidence", () => {
    const r = run([adj({ criterionId: "c3", originalConclusion: "insufficient_evidence", proposedConclusion: "fail", evidenceRefs: ["a1"] })], { mode: "pre_execution" });
    expect(r.accepted).toHaveLength(0);
  });
  it("confirm with adjustments ignores them; adjust with none accepted reports confirm", () => {
    const c = run([adj({})], { decision: "confirm" });
    expect(c).toMatchObject({ decision: "confirm", accepted: [] });
    expect(c.normalization).toHaveLength(1);
    const a = run([], { decision: "adjust" });
    expect(a.decision).toBe("confirm");
    expect(a.normalization).toHaveLength(1);
  });
});
