import type {
  Conclusion, FinalReport, PrimaryResult, ReviewResult, StoredPackage, VerifierResult,
} from "../contracts/index.js";

type FinalCriterion = FinalReport["criteria"][number];

export interface BuildReportInput {
  runId: string;
  pkg: StoredPackage;
  verifier: VerifierResult | null;
  primary: PrimaryResult;
  review: ReviewResult;
  now?: Date;
}

export function deriveOverall(criteria: FinalCriterion[]): { overall: FinalReport["overall"]; basis: string } {
  const m = criteria.filter((c) => c.mandatory && c.applicable);
  if (m.length === 0) {
    return { overall: "insufficient_evidence", basis: "No mandatory applicable criteria exist, so no pass can be established." };
  }
  const ids = (k: Conclusion): string => m.filter((c) => c.finalConclusion === k).map((c) => c.criterionId).join(", ");
  for (const [k, text] of [["fail", "failed"], ["conflict", "in conflict"], ["insufficient_evidence", "lacking sufficient evidence"]] as const) {
    if (m.some((c) => c.finalConclusion === k)) {
      return { overall: k, basis: `Mandatory criteria ${text}: ${ids(k)}.` };
    }
  }
  return { overall: "pass", basis: `All ${m.length} mandatory applicable criteria passed.` };
}

export function buildReport(i: BuildReportInput): FinalReport {
  const { pkg, primary, review, verifier } = i;
  const limitations = [...pkg.content.limitations];
  const pv = new Map(primary.verdicts.map((v) => [v.criterionId, v]));
  const accepted = new Map<string, (typeof review.accepted)[number]>();
  for (const a of review.accepted) {
    const base = pv.get(a.criterionId);
    if (!base) {
      limitations.push(`Reviewer adjustment for "${a.criterionId}" ignored: no primary verdict for that criterion.`);
    } else if (base.conclusion !== a.originalConclusion) {
      limitations.push(`Reviewer adjustment for "${a.criterionId}" ignored: its original conclusion "${a.originalConclusion}" does not match primary "${base.conclusion}".`);
    } else if (accepted.has(a.criterionId)) {
      limitations.push(`Duplicate reviewer adjustment for "${a.criterionId}" ignored (first accepted one applied).`);
    } else accepted.set(a.criterionId, a);
  }

  const criteria: FinalCriterion[] = pkg.content.criteria.map((c) => {
    const head = { criterionId: c.id, title: c.title, category: c.category, mandatory: c.mandatory };
    if (!c.applicable) {
      return { ...head, applicable: false, notApplicableReason: c.notApplicableReason, adjustedByReviewer: false, evidenceRefs: [], missingEvidence: [] };
    }
    const p = pv.get(c.id);
    const adj = accepted.get(c.id);
    if (!p) {
      limitations.push(`No primary verdict for applicable criterion "${c.id}"; treated as insufficient_evidence.`);
      return { ...head, applicable: true, finalConclusion: "insufficient_evidence", adjustedByReviewer: false,
        rationale: "No primary verdict was produced for this criterion.", evidenceRefs: [], missingEvidence: ["primary verdict"] };
    }
    if (adj) {
      return { ...head, applicable: true, primaryConclusion: p.conclusion, finalConclusion: adj.proposedConclusion, adjustedByReviewer: true,
        rationale: adj.rationale, evidenceRefs: adj.evidenceRefs, missingEvidence: adj.missingEvidence };
    }
    return { ...head, applicable: true, primaryConclusion: p.conclusion, finalConclusion: p.conclusion, adjustedByReviewer: false,
      rationale: p.rationale, evidenceRefs: p.evidenceRefs, missingEvidence: p.missingEvidence };
  });

  const observations = verifier?.observations ?? [];
  if (!pkg.content.verification || !verifier) {
    limitations.push("No independent verification performed: the package contained no verification request, so there are no FEMIDA observations.");
  } else {
    limitations.push(`Independent verification by ${verifier.verifier.name}@${verifier.verifier.version} (runner: ${verifier.verifier.runner}).`);
    if (verifier.cleanup && !verifier.cleanup.succeeded) limitations.push(`Verifier cleanup failed: ${verifier.cleanup.detail}`);
  }
  limitations.push(review.decision === "confirm"
    ? "Independent reviewer confirmed the primary verdicts."
    : `Independent reviewer adjusted verdicts: ${accepted.size} accepted, ${review.rejected.length} rejected.`);
  if (review.rejected.length && review.decision === "confirm") limitations.push(`${review.rejected.length} reviewer adjustment(s) were rejected.`);

  const evidenceProvenance = [
    ...pkg.content.evidence.map((e) => ({ id: e.id, claimed: e.claimedOrigin, established: "unestablished" })),
    ...observations.map((o) => ({ id: o.id, claimed: o.provenance.claimed, established: o.provenance.established })),
  ];
  const { overall, basis } = deriveOverall(criteria);
  return {
    runId: i.runId, packageId: pkg.packageId, packageChecksum: pkg.checksum, mode: pkg.content.mode,
    overall, overallBasis: basis, criteria, observations, evidenceProvenance,
    primaryModel: primary.model, reviewerModel: review.model, reviewDecision: review.decision,
    limitations, generatedAt: (i.now ?? new Date()).toISOString(),
  };
}
