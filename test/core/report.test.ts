import { describe, expect, it } from "vitest";
import type { Adjustment, Conclusion, StoredPackage } from "../../src/contracts/index.js";
import { buildReport } from "../../src/core/index.js";
import { model, pkgInput, verifierResult } from "./helpers.js";

type C = Conclusion;
const crit = (id: string, mandatory: boolean, applicable = true) => ({ id, title: id, description: "d", category: "Correctness" as const, mandatory, applicable, ...(applicable ? {} : { notApplicableReason: "n/a because" }) });
const adj = (criterionId: string, o: C, p: C): Adjustment => ({ criterionId, kind: "error_correction", originalConclusion: o, proposedConclusion: p, rationale: "adj", evidenceRefs: ["obs:x"], missingEvidence: [] });

function run(criteria: ReturnType<typeof crit>[], verdicts: Record<string, C>, accepted: Adjustment[] = [], withVerifier = false) {
  const pkg = { packageId: "pkg_1", checksum: "a".repeat(64), createdAt: "t", previousPackageId: null,
    content: { ...pkgInput(), criteria, verification: withVerifier ? { scenario: "orders_cleanup_v1", sourceArtifactId: "s", cleanedArtifactId: "c" } : undefined, artifacts: [], claims: [], evidence: [{ id: "e1", description: "d", claimedOrigin: "human" }], limitations: ["L"] } } as unknown as StoredPackage;
  return buildReport({ runId: "run_1", pkg, verifier: withVerifier ? verifierResult() : null,
    primary: { model: model("p"), rawResponse: "", verdicts: Object.entries(verdicts).map(([criterionId, conclusion]) => ({ criterionId, conclusion, rationale: "pr", evidenceRefs: [], missingEvidence: [] })), notApplicable: [], normalization: [], attempts: 1 },
    review: { model: model("r"), rawResponse: "", decision: accepted.length ? "adjust" : "confirm", summary: "", accepted, rejected: [], normalization: [], attempts: 1 } });
}

describe("report derivation", () => {
  const table: Array<{ name: string; v: Record<string, C>; adj?: Adjustment[]; overall: string }> = [
    { name: "all pass", v: { m1: "pass", m2: "pass", o: "pass" }, overall: "pass" },
    { name: "mandatory fail beats conflict", v: { m1: "fail", m2: "conflict", o: "pass" }, overall: "fail" },
    { name: "conflict beats insufficient", v: { m1: "conflict", m2: "insufficient_evidence", o: "pass" }, overall: "unresolved_conflict" },
    { name: "insufficient", v: { m1: "pass", m2: "insufficient_evidence", o: "pass" }, overall: "insufficient_evidence" },
    { name: "optional fail stays visible as a concern", v: { m1: "pass", m2: "pass", o: "fail" }, overall: "pass_with_concerns" },
    { name: "reviewer downgrades pass->fail", v: { m1: "pass", m2: "pass", o: "pass" }, adj: [adj("m1", "pass", "fail")], overall: "fail" },
    { name: "reviewer upgrade to pass with a dangling evidence ref is rejected by policy", v: { m1: "fail", m2: "pass", o: "pass" }, adj: [adj("m1", "fail", "pass")], overall: "fail" },
    { name: "adjustment on optional doesn't change overall", v: { m1: "pass", m2: "pass", o: "pass" }, adj: [adj("o", "pass", "fail")], overall: "pass_with_concerns" },
    { name: "mismatched original ignored", v: { m1: "pass", m2: "pass", o: "pass" }, adj: [adj("m1", "fail", "insufficient_evidence")], overall: "pass_with_concerns" },
  ];
  for (const t of table) it(t.name, () => {
    const r = run([crit("m1", true), crit("m2", true), crit("o", false)], t.v, t.adj);
    expect(r.overall).toBe(t.overall);
    expect(r.overallBasis.length).toBeGreaterThan(5);
  });

  it("marks adjusted criteria, keeps primary conclusion and uses adjustment rationale", () => {
    const r = run([crit("m1", true)], { m1: "pass" }, [adj("m1", "pass", "fail")]);
    expect(r.criteria[0]).toMatchObject({ primaryConclusion: "pass", finalConclusion: "fail", adjustedByReviewer: true, rationale: "adj", evidenceRefs: ["obs:x"] });
    expect(r.reviewDecision).toBe("adjust");
    expect(r.limitations.some((l: string) => l.includes("decision: adjust"))).toBe(true);
  });
  it("no mandatory applicable criteria => insufficient_evidence", () => {
    const r = run([crit("o", false), crit("m", true, false)], { o: "pass" });
    expect(r.overall).toBe("insufficient_evidence");
    expect(r.overallBasis).toMatch(/No mandatory applicable/);
    expect(r.criteria[1]).toMatchObject({ applicable: false, notApplicableReason: "n/a because", mandatory: true});
    expect(r.criteria[1]!.finalConclusion).toBeUndefined();
  });
  it("non-applicable mandatory criterion does not affect overall", () => {
    expect(run([crit("m1", true), crit("m2", true, false)], { m1: "pass" }).overall).toBe("pass");
  });
  it("missing primary verdict => insufficient_evidence", () => {
    const r = run([crit("m1", true)], {});
    expect(r.overall).toBe("insufficient_evidence");
    expect(r.limitations.some((l: string) => l.includes("No primary verdict"))).toBe(true);
  });
  it("limitations and provenance", () => {
    const a = run([crit("m1", true)], { m1: "pass" });
    expect(a.limitations).toContain("L");
    expect(a.limitations.some((l: string) => l.includes("No independent verification performed"))).toBe(true);
    expect(a.limitations).toContain("Independent reviewer confirmed the primary verdicts.");
    expect(a.evidenceProvenance).toEqual([{ id: "e1", claimed: "human", established: "unestablished" }]);
    const b = run([crit("m1", true)], { m1: "pass" }, [], true);
    expect(b.observations).toHaveLength(1);
    expect(b.limitations.some((l: string) => l.includes("No independent verification"))).toBe(false);
    expect(b.primaryModel.canonicalId).toBe("fake/p");
    expect(b.reviewerModel.canonicalId).toBe("fake/r");
  });
});
