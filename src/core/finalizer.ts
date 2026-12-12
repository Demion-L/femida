/**
 * Finalization policy femida.finalization/1 — deterministic, outside any LLM.
 *
 * Inputs: stored package, verifier observations, validated primary verdicts, validated review.
 * The reviewer is not right because of its role: each accepted adjustment is re-checked here and is
 * either `applied` or `rejected` with a reason. A relevant independent defect (obs defect_found on a
 * check linked to the criterion, or cited by it) can never be overridden by either model.
 */
import {
  FINALIZATION_POLICY, type AppliedAdjustmentSchema, type Conclusion, type Criterion, type FinalReport, type Observation,
  type PrimaryResult, type ReviewResult, type StoredPackage, type VerifierResult,
} from "../contracts/index.js";
import type { z } from "zod";

type FinalCriterion = FinalReport["criteria"][number];
type AppliedAdjustment = z.infer<typeof AppliedAdjustmentSchema>;

export interface FinalizeInput {
  pkg: StoredPackage;
  verifier: VerifierResult | null;
  primary: PrimaryResult;
  review: ReviewResult;
}

export interface Finalization {
  overall: FinalReport["overall"];
  overallBasis: string;
  subjectKind: FinalReport["subjectKind"];
  outcome: FinalReport["outcome"];
  concerns: string[];
  adjustments: AppliedAdjustment[];
  criteria: FinalCriterion[];
  notes: string[];
}

const isFemidaObs = (o: Observation): boolean => o.provenance.established === "femida_verifier";

/** An observation that is true only because there was nothing to check (no shared ids / no unusable rows) confirms nothing. */
function isVacuous(o: Observation): boolean {
  if (o.details.vacuous === true) return true;
  return o.check === "rejected_rows_reported" && o.details.expectedRejected === 0 && o.details.reportedRows === 0;
}
const isConfirming = (o: Observation): boolean => isFemidaObs(o) && o.status === "confirmed_ok" && !isVacuous(o);

function relevantObs(c: Criterion, byId: Map<string, Observation>, cited: string[]): Observation[] {
  const linked = (c.linkedChecks ?? []).map((k) => byId.get(`obs:${k}`));
  const citedObs = cited.map((r) => byId.get(r));
  return [...new Map([...linked, ...citedObs].filter((o): o is Observation => !!o).map((o) => [o.id, o])).values()];
}

export function finalize(i: FinalizeInput): Finalization {
  const { pkg, primary, review } = i;
  const observations = i.verifier?.observations ?? [];
  const byId = new Map(observations.map((o) => [o.id, o]));
  const notes: string[] = [];
  const adjustments: AppliedAdjustment[] = [];
  const pv = new Map(primary.verdicts.map((v) => [v.criterionId, v]));
  const criteriaById = new Map(pkg.content.criteria.map((c) => [c.id, c]));

  // 1. decide reviewer adjustments
  const applied = new Map<string, (typeof review.accepted)[number]>();
  for (const r of review.rejected) {
    adjustments.push({ criterionId: r.adjustment.criterionId, kind: r.adjustment.kind, from: r.adjustment.originalConclusion,
      to: r.adjustment.proposedConclusion, status: "rejected", reason: r.reason, decidedBy: "review_validation" });
  }
  for (const a of review.accepted) {
    const base = pv.get(a.criterionId);
    const c = criteriaById.get(a.criterionId);
    const rej = (reason: string) => adjustments.push({ criterionId: a.criterionId, kind: a.kind, from: a.originalConclusion,
      to: a.proposedConclusion, status: "rejected", reason, decidedBy: "finalization_policy" });
    if (!base || !c || !c.applicable) { rej("no primary verdict exists for this criterion (or it is not applicable)"); continue; }
    if (base.conclusion !== a.originalConclusion) { rej(`stated original conclusion "${a.originalConclusion}" differs from the primary conclusion "${base.conclusion}"`); continue; }
    if (applied.has(a.criterionId)) { rej("duplicate adjustment for the same criterion; the first accepted one is kept"); continue; }
    if (a.proposedConclusion === "pass" && a.proposedConclusion !== base.conclusion) {
      const strong = a.evidenceRefs.filter((r) => byId.has(r) || pkg.content.evidence.some((e) => e.id === r) || pkg.content.artifacts.some((x) => x.id === r));
      if (strong.length === 0) { rej("an upgrade to pass needs at least one evidence/artifact/observation reference; the reviewer's role alone is not evidence"); continue; }
      if ((base.conclusion === "fail" || base.conclusion === "conflict") && !a.evidenceRefs.some((r) => { const o = byId.get(r); return !!o && isConfirming(o); })) {
        rej(`overturning a primary ${base.conclusion} needs a non-vacuous confirmed_ok observation established by FEMIDA; client-supplied evidence alone cannot do it`); continue;
      }
      if (relevantObs(c, byId, a.evidenceRefs).some((o) => o.status === "defect_found")) {
        rej("an upgrade to pass contradicts an independent defect observation relevant to this criterion"); continue;
      }
    }
    applied.set(a.criterionId, a);
    adjustments.push({ criterionId: a.criterionId, kind: a.kind, from: a.originalConclusion, to: a.proposedConclusion, status: "applied",
      reason: "reviewer proposal passed validation and policy checks", decidedBy: "finalization_policy" });
  }

  // 2. per-criterion final conclusions
  const criteria: FinalCriterion[] = pkg.content.criteria.map((c) => {
    const head = { criterionId: c.id, title: c.title, category: c.category, mandatory: c.mandatory };
    if (!c.applicable) {
      return { ...head, applicable: false, notApplicableReason: c.notApplicableReason, adjustedByReviewer: false, policyNotes: [], evidenceRefs: [], missingEvidence: [] };
    }
    const p = pv.get(c.id);
    if (!p) {
      notes.push(`No primary verdict for applicable criterion "${c.id}"; treated as insufficient_evidence.`);
      return { ...head, applicable: true, finalConclusion: "insufficient_evidence" as const, finalSource: "policy" as const, adjustedByReviewer: false,
        policyNotes: ["no primary verdict was produced"], rationale: "No primary verdict was produced for this criterion.", evidenceRefs: [], missingEvidence: ["primary verdict"] };
    }
    const adj = applied.get(c.id);
    let conclusion: Conclusion = adj ? adj.proposedConclusion : p.conclusion;
    let refs = adj ? adj.evidenceRefs : p.evidenceRefs;
    let missing = adj ? adj.missingEvidence : p.missingEvidence;
    let rationale = adj ? adj.rationale : p.rationale;
    let source: "primary" | "reviewer" | "policy" = adj ? "reviewer" : "primary";
    const policyNotes: string[] = [];

    const force = (to: Conclusion, why: string, extraMissing: string[] = []) => {
      if (conclusion !== to) {
        policyNotes.push(`${conclusion} -> ${to}: ${why}`);
        conclusion = to; source = "policy";
        if (extraMissing.length) missing = [...missing, ...extraMissing];
      }
    };

    if (pkg.content.mode === "pre_execution" && c.category === "Verified Outcome") {
      force("insufficient_evidence", "pre_execution evaluates intent only; an actual outcome cannot be confirmed", ["the actual executed result and its independent verification"]);
    } else {
      const obs = relevantObs(c, byId, refs);
      const defects = obs.filter((o) => o.status === "defect_found");
      if (defects.length > 0 && conclusion !== "fail") {
        force("fail", `independent defect observation(s) ${defects.map((d) => d.id).join(", ")} cannot be overridden by a model`);
        refs = [...new Set([...refs, ...defects.map((d) => d.id)])];
      }
      if (conclusion === "pass" && c.category === "Verified Outcome") {
        const allowed = obs.filter((o) => isConfirming(o) && refs.includes(o.id) && (!c.linkedChecks || c.linkedChecks.includes(o.check)));
        if (allowed.length === 0) force("insufficient_evidence", "Verified Outcome needs a relevant confirmed_ok observation established by FEMIDA and cited by the verdict", ["independent confirmation of the actual outcome"]);
      }
    }
    return { ...head, applicable: true, primaryConclusion: p.conclusion, finalConclusion: conclusion, finalSource: source, adjustedByReviewer: source === "reviewer",
      policyNotes, rationale, evidenceRefs: refs, missingEvidence: missing };
  });

  // 3. overall
  const mand = criteria.filter((c) => c.mandatory && c.applicable);
  const ids = (k: Conclusion) => mand.filter((c) => c.finalConclusion === k).map((c) => c.criterionId).join(", ");
  const concerns: string[] = [];
  for (const c of criteria) {
    if (!c.applicable) continue;
    if (!c.mandatory && c.finalConclusion !== "pass") concerns.push(`Optional criterion "${c.criterionId}" is ${c.finalConclusion}.`);
    if (c.finalSource === "policy" && c.policyNotes.length) concerns.push(`Policy changed "${c.criterionId}": ${c.policyNotes.join("; ")}`);
    if (c.adjustedByReviewer) concerns.push(`Reviewer changed "${c.criterionId}" from ${c.primaryConclusion} to ${c.finalConclusion}.`);
  }
  for (const a of adjustments.filter((x) => x.status === "rejected")) concerns.push(`Reviewer adjustment on "${a.criterionId}" (${a.from} -> ${a.to}) was rejected: ${a.reason}.`);
  for (const o of observations) {
    if (o.status === "check_error") concerns.push(`Verifier check ${o.check} errored: ${o.rationale}`);
    if (o.status === "insufficient_data") concerns.push(`Verifier check ${o.check} had insufficient data: ${o.rationale}`);
    if (o.status === "defect_found") {
      const linked = pkg.content.criteria.some((c) => c.applicable && ((c.linkedChecks ?? []).includes(o.check) || criteria.find((f) => f.criterionId === c.id)?.evidenceRefs.includes(o.id)));
      if (!linked) concerns.push(`Independent defect ${o.id} is not tied to any applicable criterion but remains a defect: ${o.rationale}`);
    }
  }
  if (i.verifier?.cleanup && !i.verifier.cleanup.succeeded) concerns.push(`Verifier environment cleanup failed: ${i.verifier.cleanup.detail}`);
  const defects = observations.filter((o) => o.status === "defect_found");
  const bearsOnMandatory = (o: Observation): boolean => pkg.content.criteria.some((c) => c.applicable && c.mandatory && (c.linkedChecks ?? []).includes(o.check));
  const bearsOnAny = (o: Observation): boolean => pkg.content.criteria.some((c) => c.applicable && (c.linkedChecks ?? []).includes(o.check));
  // a defect tied to no applicable criterion cannot be dismissed: it bears on every mandatory criterion
  const unlinkedDefects = defects.filter((o) => !bearsOnAny(o));
  const optionalOnlyDefects = defects.filter((o) => bearsOnAny(o) && !bearsOnMandatory(o));

  let overall: FinalReport["overall"];
  let basis: string;
  if (mand.length === 0) { overall = "insufficient_evidence"; basis = "No mandatory applicable criteria exist, so no pass can be established."; }
  else if (unlinkedDefects.length > 0 && !mand.some((c) => c.finalConclusion === "fail")) {
    overall = "fail"; basis = `Independent defect(s) ${unlinkedDefects.map((o) => o.id).join(", ")} are not tied to any applicable criterion and cannot be dismissed; they bear on all mandatory criteria.`;
  }
  else if (mand.some((c) => c.finalConclusion === "fail")) { overall = "fail"; basis = `Mandatory criteria failed: ${ids("fail")}. A mandatory failure excludes any positive outcome.`; }
  else if (mand.some((c) => c.finalConclusion === "conflict")) { overall = "unresolved_conflict"; basis = `Mandatory criteria remain in unresolved conflict: ${ids("conflict")}.`; }
  else if (mand.some((c) => c.finalConclusion === "insufficient_evidence")) { overall = "insufficient_evidence"; basis = `Mandatory criteria lack sufficient evidence: ${ids("insufficient_evidence")}. Success is not confirmed.`; }
  else if (concerns.length > 0) { overall = "pass_with_concerns"; basis = `All ${mand.length} mandatory applicable criteria passed, with ${concerns.length} concern(s) that remain visible.`; }
  else { overall = "pass"; basis = `All ${mand.length} mandatory applicable criteria passed with no concerns.`; }

  // 4. subject kind and outcome confirmation
  const subjectKind: FinalReport["subjectKind"] = pkg.content.mode === "pre_execution" ? "intent_only" : "actual_result";
  const okChecks = observations.filter(isConfirming);
  const positive = overall === "pass" || overall === "pass_with_concerns";
  const confirmed = subjectKind === "actual_result" && positive && okChecks.length > 0 && defects.length === 0 && !observations.some((o) => o.status === "check_error");
  const notCovered: string[] = [];
  for (const o of observations.filter((o) => !isConfirming(o))) notCovered.push(`${o.check}: ${o.status === "confirmed_ok" ? "confirmed_ok but vacuous (nothing to check)" : o.status}`);
  if (optionalOnlyDefects.length) concerns.push(`Independent defect(s) ${optionalOnlyDefects.map((o) => o.id).join(", ")} bear only on optional criteria; the outcome is not confirmed.`);
  for (const c of criteria.filter((c) => c.applicable && c.finalConclusion === "pass")) {
    if (!c.evidenceRefs.some((r) => byId.get(r)?.provenance.established === "femida_verifier")) notCovered.push(`criterion ${c.criterionId}: passed without any FEMIDA-established observation (relies on provided material only)`);
  }
  const note = subjectKind === "intent_only"
    ? "Only the plan/intent was evaluated (pre_execution); no actual result is confirmed."
    : confirmed
      ? "The actual result is confirmed only within the scope of the FEMIDA-established observations listed here."
      : positive ? "No FEMIDA-established observation confirms the actual result; the positive outcome rests on provided material only."
        : "The actual result is not confirmed.";
  const outcome = { confirmed, scope: confirmed ? okChecks.map((o) => `${o.check} (${o.id})`) : [], notCovered, note };

  return { overall, overallBasis: basis, subjectKind, outcome, concerns, adjustments, criteria, notes };
}

export { FINALIZATION_POLICY };
