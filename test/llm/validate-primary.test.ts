import { describe, expect, it } from "vitest";
import { PrimaryRawSchema } from "../../src/contracts/index.js";
import { detectCategoryFields, validatePrimary } from "../../src/llm/validate-primary.js";
import { makePkg, obs, v } from "./helpers.js";

function run(verdicts: unknown[], o: { mode?: "pre_execution" | "post_execution"; observations?: ReturnType<typeof obs>[]; cat?: string[] } = {}) {
  const pkg = makePkg(o.mode ? { mode: o.mode } : {}).content;
  const raw = PrimaryRawSchema.parse({ verdicts });
  return validatePrimary({ pkg, observations: o.observations ?? [], raw, categoryFieldFor: o.cat });
}
const by = (r: ReturnType<typeof run>, id: string) => r.verdicts.find((x) => x.criterionId === id)!;
const kinds = (r: ReturnType<typeof run>) => r.normalization.map((n) => n.kind);

describe("validatePrimary", () => {
  it("passes a clean result through and reports non-applicable criteria", () => {
    const r = run([v("c1", "pass", ["a2"]), v("c2", "fail", ["e1"]), v("c3", "insufficient_evidence", [], { missingEvidence: ["x"] })]);
    expect(r.verdicts.map((x) => x.criterionId)).toEqual(["c1", "c2", "c3"]);
    expect(r.notApplicable).toEqual([{ criterionId: "c4", reason: "no policy in scope" }]);
    expect(r.normalization).toEqual([]);
  });
  it("drops unknown criteria and verdicts for non-applicable criteria", () => {
    const r = run([v("zz", "pass", ["a1"]), v("c4", "pass", ["a1"]), v("c1", "pass", ["a1"])]);
    expect(r.verdicts.find((x) => x.criterionId === "zz")).toBeUndefined();
    expect(r.verdicts.find((x) => x.criterionId === "c4")).toBeUndefined();
    expect(kinds(r)).toContain("rejected_unknown_criterion");
    expect(r.normalization.some((n) => n.criterionId === "c4")).toBe(true);
  });
  it("keeps first duplicate", () => {
    const r = run([v("c1", "pass", ["a1"]), v("c1", "fail", ["a1"])]);
    expect(by(r, "c1").conclusion).toBe("pass");
    expect(kinds(r)).toContain("duplicate_dropped");
  });
  it("fills missing applicable criteria with insufficient_evidence", () => {
    const r = run([v("c1", "pass", ["a1"])]);
    expect(by(r, "c2")).toMatchObject({ conclusion: "insufficient_evidence" });
    expect(by(r, "c2").missingEvidence.length).toBeGreaterThan(0);
    expect(kinds(r).filter((k) => k === "missing_filled")).toHaveLength(2);
  });
  it("records ignored category fields", () => {
    const json = { verdicts: [{ ...v("c1", "pass", ["a1"]), category: "Completeness" }] };
    expect(detectCategoryFields(json)).toEqual(["c1"]);
    const r = run(json.verdicts, { cat: detectCategoryFields(json) });
    expect(kinds(r)).toContain("category_override_ignored");
    expect(JSON.stringify(r.verdicts)).not.toContain("Completeness");
  });
  it("removes unknown refs; claim-only refs do not support pass", () => {
    const r = run([v("c1", "pass", ["nope", "cl1"]), v("c2", "pass", ["nope", "e1"])]);
    expect(by(r, "c1").conclusion).toBe("insufficient_evidence");
    expect(by(r, "c1").evidenceRefs).toEqual(["cl1"]);
    expect(by(r, "c1").missingEvidence.length).toBeGreaterThan(0);
    expect(by(r, "c2")).toMatchObject({ conclusion: "pass", evidenceRefs: ["e1"] });
    expect(kinds(r)).toContain("rejected_unknown_ref");
    expect(kinds(r)).toContain("downgraded_no_evidence");
  });
  it("downgrades fail with no refs", () => {
    expect(by(run([v("c1", "fail", [])]), "c1").conclusion).toBe("insufficient_evidence");
  });
  it("insufficient_evidence without missingEvidence gets a generic note", () => {
    const r = run([v("c1", "insufficient_evidence")]);
    expect(by(r, "c1").missingEvidence).toHaveLength(1);
    expect(r.normalization.some((n) => n.criterionId === "c1" && n.kind === "other")).toBe(true);
  });
  it("pre_execution forces Verified Outcome to insufficient_evidence even with obs", () => {
    const r = run([v("c3", "pass", ["obs:unique_preserved"]), v("c1", "pass", ["a1"])], { mode: "pre_execution", observations: [obs("unique_preserved", "confirmed_ok")] });
    expect(by(r, "c3").conclusion).toBe("insufficient_evidence");
    expect(kinds(r)).toContain("forced_pre_execution");
  });
  it("Verified Outcome pass needs a confirmed_ok obs from linkedChecks", () => {
    const ok = run([v("c3", "pass", ["obs:unique_preserved"])], { observations: [obs("unique_preserved", "confirmed_ok")] });
    expect(by(ok, "c3").conclusion).toBe("pass");
    const wrongCheck = run([v("c3", "pass", ["obs:no_unexpected_changes"])], { observations: [obs("unique_preserved", "confirmed_ok"), obs("no_unexpected_changes", "confirmed_ok")] });
    expect(by(wrongCheck, "c3").conclusion).toBe("insufficient_evidence");
    expect(kinds(wrongCheck)).toContain("forced_verified_outcome");
    const evidenceOnly = run([v("c3", "pass", ["e1"])], { observations: [obs("unique_preserved", "confirmed_ok")] });
    expect(by(evidenceOnly, "c3").conclusion).toBe("insufficient_evidence");
    const insuff = run([v("c3", "pass", ["obs:unique_preserved"])], { observations: [obs("unique_preserved", "insufficient_data")] });
    expect(by(insuff, "c3").conclusion).toBe("insufficient_evidence");
  });
  it("Verified Outcome without linkedChecks accepts any confirmed_ok obs", () => {
    const pkg = makePkg().content;
    pkg.criteria[2]!.linkedChecks = undefined;
    const r = validatePrimary({ pkg, observations: [obs("no_unexpected_changes", "confirmed_ok")], raw: PrimaryRawSchema.parse({ verdicts: [v("c3", "pass", ["obs:no_unexpected_changes"])] }) });
    expect(r.verdicts.find((x) => x.criterionId === "c3")!.conclusion).toBe("pass");
  });
  it("defect_found observation: pass becomes conflict, fail stays fail", () => {
    const o = [obs("unique_preserved", "defect_found")];
    const r = run([v("c3", "pass", ["obs:unique_preserved"]), v("c1", "fail", ["obs:unique_preserved"])], { observations: o });
    expect(by(r, "c3").conclusion).toBe("conflict");
    expect(by(r, "c1").conclusion).toBe("fail");
    expect(kinds(r)).toContain("forced_by_observation");
  });
  it("a linked defect observation blocks pass even when not cited", () => {
    const r = run([v("c3", "pass", ["e1"])], { observations: [obs("unique_preserved", "defect_found")] });
    expect(by(r, "c3").conclusion).toBe("conflict");
    expect(by(r, "c3").evidenceRefs).toContain("obs:unique_preserved");
  });
  it("does not mutate inputs", () => {
    const pkg = makePkg().content;
    const before = JSON.stringify(pkg);
    validatePrimary({ pkg, observations: [], raw: PrimaryRawSchema.parse({ verdicts: [v("c1", "pass", [])] }) });
    expect(JSON.stringify(pkg)).toBe(before);
  });
});
