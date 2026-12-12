/** FEMIDA-side validation of the Reviewer's single adjustment package. Pure. */
import type { Adjustment, CriterionVerdict, NormalizationNote, Observation, PackageInput, ReviewRaw, ReviewResult } from "../contracts/index.js";
import { applyRules, buildRefIndex, GENERIC_MISSING, splitRefs } from "./rules.js";

export interface ValidateReviewInput {
  pkg: PackageInput;
  observations: Observation[];
  raw: ReviewRaw;
  primaryVerdicts: CriterionVerdict[];
}

export type ValidatedReview = Pick<ReviewResult, "decision" | "summary" | "accepted" | "rejected" | "normalization">;

const KIND_TARGET: Partial<Record<Adjustment["kind"], Adjustment["proposedConclusion"]>> = {
  missed_violation: "fail", insufficient_evidence: "insufficient_evidence", unresolvable_conflict: "conflict",
};

export function validateReview(inp: ValidateReviewInput): ValidatedReview {
  const { pkg, observations, raw } = inp;
  const notes: NormalizationNote[] = [];
  const accepted: Adjustment[] = [];
  const rejected: ValidatedReview["rejected"] = [];
  const idx = buildRefIndex(pkg, observations);
  const crit = new Map(pkg.criteria.map((c) => [c.id, c]));
  const primary = new Map(inp.primaryVerdicts.map((v) => [v.criterionId, v]));

  if (raw.decision === "confirm") {
    if (raw.adjustments.length > 0) notes.push({ kind: "other", detail: `decision=confirm with ${raw.adjustments.length} adjustment(s); adjustments ignored` });
    return { decision: "confirm", summary: raw.summary, accepted, rejected, normalization: notes };
  }

  const touched = new Set<string>();
  for (const adj of raw.adjustments) {
    const reject = (reason: string) => rejected.push({ adjustment: adj, reason });
    const c = crit.get(adj.criterionId);
    if (!c) { reject("unknown criterion"); continue; }
    if (!c.applicable) { reject("criterion is not applicable (set by the human)"); continue; }
    const p = primary.get(c.id);
    if (!p) { reject("Primary has no verdict for this criterion"); continue; }
    if (touched.has(c.id)) { reject("more than one adjustment for the same criterion"); continue; }
    if (adj.originalConclusion !== p.conclusion) { reject(`originalConclusion '${adj.originalConclusion}' does not match the Primary's actual conclusion '${p.conclusion}'`); continue; }
    if (adj.proposedConclusion === adj.originalConclusion) { reject("proposedConclusion equals originalConclusion"); continue; }
    const target = KIND_TARGET[adj.kind];
    if (target && adj.proposedConclusion !== target) { reject(`kind '${adj.kind}' requires proposedConclusion '${target}'`); continue; }

    const split = splitRefs(adj.evidenceRefs, idx);
    for (const u of split.unknown) notes.push({ criterionId: c.id, kind: "rejected_unknown_ref", detail: `unknown evidence reference '${u.slice(0, 80)}' removed from adjustment` });
    const r = applyRules(pkg, c, adj.proposedConclusion, split.valid, idx);
    if (r.hits.length > 0) {
      for (const h of r.hits) notes.push({ criterionId: c.id, kind: h.kind, detail: `adjustment rejected: ${h.detail}` });
      reject(`proposal violates FEMIDA rules: ${r.hits.map((h) => h.kind).join(", ")}`);
      continue;
    }
    let missing = adj.missingEvidence;
    if (adj.proposedConclusion === "insufficient_evidence" && missing.length === 0) {
      missing = [GENERIC_MISSING];
      notes.push({ criterionId: c.id, kind: "other", detail: "insufficient_evidence adjustment without missingEvidence; generic note added" });
    }
    touched.add(c.id);
    accepted.push({ ...adj, evidenceRefs: split.valid, missingEvidence: missing });
  }

  if (accepted.length === 0) {
    notes.push({ kind: "other", detail: raw.adjustments.length === 0 ? "decision=adjust with no adjustments; reported as confirm" : "decision=adjust but no adjustment survived validation; reported as confirm" });
    return { decision: "confirm", summary: raw.summary, accepted, rejected, normalization: notes };
  }
  return { decision: "adjust", summary: raw.summary, accepted, rejected, normalization: notes };
}
