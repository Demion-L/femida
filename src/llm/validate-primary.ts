/** FEMIDA-side validation/normalisation of raw Primary output. Pure. rawResponse is never touched here. */
import type { CriterionVerdict, NormalizationNote, Observation, PackageInput, PrimaryRaw, PrimaryResult } from "../contracts/index.js";
import { applyRules, buildRefIndex, clip, GENERIC_MISSING, splitRefs } from "./rules.js";

export interface ValidatePrimaryInput {
  pkg: PackageInput;
  observations: Observation[];
  raw: PrimaryRaw;
  /** criterionIds for which the model's raw JSON carried a `category` field (ignored; see detectCategoryFields). */
  categoryFieldFor?: string[];
}

export type ValidatedPrimary = Pick<PrimaryResult, "verdicts" | "notApplicable" | "normalization">;

/** Finds verdict objects in the raw parsed JSON that carry a `category` field. */
export function detectCategoryFields(json: unknown): string[] {
  const out: string[] = [];
  const vs = (json as { verdicts?: unknown })?.verdicts;
  if (Array.isArray(vs)) for (const v of vs) {
    if (v && typeof v === "object" && "category" in v && typeof (v as { criterionId?: unknown }).criterionId === "string") out.push((v as { criterionId: string }).criterionId);
  }
  return out;
}

export function validatePrimary(inp: ValidatePrimaryInput): ValidatedPrimary {
  const { pkg, observations, raw } = inp;
  const notes: NormalizationNote[] = [];
  const idx = buildRefIndex(pkg, observations);
  const crit = new Map(pkg.criteria.map((c) => [c.id, c]));
  const chosen = new Map<string, CriterionVerdict>();

  for (const id of new Set(inp.categoryFieldFor ?? [])) {
    notes.push({ criterionId: id, kind: "category_override_ignored", detail: "model supplied a category field; category is fixed by the human criteria and was ignored" });
  }

  for (const v of raw.verdicts) {
    const c = crit.get(v.criterionId);
    if (!c) { notes.push({ criterionId: v.criterionId.slice(0, 64), kind: "rejected_unknown_criterion", detail: `verdict for unknown criterion '${v.criterionId}' dropped` }); continue; }
    if (!c.applicable) { notes.push({ criterionId: c.id, kind: "other", detail: "verdict for a criterion the human marked not applicable dropped" }); continue; }
    if (chosen.has(c.id)) { notes.push({ criterionId: c.id, kind: "duplicate_dropped", detail: "duplicate verdict dropped; first kept" }); continue; }

    const split = splitRefs(v.evidenceRefs, idx);
    for (const u of split.unknown) notes.push({ criterionId: c.id, kind: "rejected_unknown_ref", detail: `unknown evidence reference '${u.slice(0, 80)}' removed` });
    const r = applyRules(pkg, c, v.conclusion, split.valid, idx);
    for (const h of r.hits) notes.push({ criterionId: c.id, kind: h.kind, detail: h.detail });

    let rationale = v.rationale;
    if (r.conclusion !== v.conclusion) rationale = clip(`${rationale}\n[FEMIDA: model concluded '${v.conclusion}'; changed to '${r.conclusion}' - ${r.hits.map((h) => h.kind).join(", ")}]`, 4000);
    let missing = v.missingEvidence;
    if (r.conclusion === "insufficient_evidence" && missing.length === 0) {
      missing = [GENERIC_MISSING];
      notes.push({ criterionId: c.id, kind: "other", detail: "insufficient_evidence without missingEvidence; generic note added" });
    }
    chosen.set(c.id, { criterionId: c.id, conclusion: r.conclusion, rationale, evidenceRefs: r.refs, missingEvidence: missing });
  }

  const verdicts: CriterionVerdict[] = [];
  const notApplicable: PrimaryResult["notApplicable"] = [];
  for (const c of pkg.criteria) {
    if (!c.applicable) { notApplicable.push({ criterionId: c.id, reason: c.notApplicableReason ?? "" }); continue; }
    const v = chosen.get(c.id);
    if (v) { verdicts.push(v); continue; }
    notes.push({ criterionId: c.id, kind: "missing_filled", detail: "model returned no verdict for this applicable criterion; filled with insufficient_evidence" });
    verdicts.push({
      criterionId: c.id, conclusion: "insufficient_evidence", evidenceRefs: [],
      rationale: "FEMIDA: the model returned no verdict for this criterion.",
      missingEvidence: ["A model verdict for this criterion"],
    });
  }
  return { verdicts, notApplicable, normalization: notes };
}
