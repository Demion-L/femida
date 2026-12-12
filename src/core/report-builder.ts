import { FINALIZATION_POLICY, type FinalReport, type PrimaryResult, type ReviewResult, type StoredPackage, type VerifierResult } from "../contracts/index.js";
import { finalize } from "./finalizer.js";

export interface BuildReportInput {
  runId: string;
  pkg: StoredPackage;
  verifier: VerifierResult | null;
  primary: PrimaryResult;
  review: ReviewResult;
  now?: Date;
}

export function buildReport(i: BuildReportInput): FinalReport {
  const { pkg, primary, review, verifier } = i;
  const fin = finalize({ pkg, verifier, primary, review });
  const limitations = [...pkg.content.limitations, ...fin.notes];
  const observations = verifier?.observations ?? [];
  if (!pkg.content.verification || !verifier) {
    limitations.push("No independent verification performed: the package contained no verification request, so there are no FEMIDA observations.");
  } else {
    limitations.push(`Independent verification by ${verifier.verifier.name}@${verifier.verifier.version} (runner: ${verifier.verifier.runner}).`);
    if (verifier.cleanup && !verifier.cleanup.succeeded) limitations.push(`Verifier cleanup failed: ${verifier.cleanup.detail}`);
  }
  const nApplied = fin.adjustments.filter((a) => a.status === "applied").length;
  const nRejected = fin.adjustments.filter((a) => a.status === "rejected").length;
  limitations.push(review.decision === "confirm" && nRejected === 0
    ? "Independent reviewer confirmed the primary verdicts."
    : `Independent reviewer decision: ${review.decision}; ${nApplied} adjustment(s) applied, ${nRejected} rejected.`);

  const evidenceProvenance = [
    ...pkg.content.evidence.map((e) => ({ id: e.id, claimed: e.claimedOrigin, established: "unestablished" })),
    ...observations.map((o) => ({ id: o.id, claimed: o.provenance.claimed, established: o.provenance.established })),
  ];
  return {
    runId: i.runId, packageId: pkg.packageId, packageChecksum: pkg.checksum, mode: pkg.content.mode,
    overall: fin.overall, overallBasis: fin.overallBasis, policy: { ...FINALIZATION_POLICY }, subjectKind: fin.subjectKind,
    outcome: fin.outcome, concerns: fin.concerns, adjustments: fin.adjustments, criteria: fin.criteria, observations, evidenceProvenance,
    primaryModel: primary.model, reviewerModel: review.model, reviewDecision: review.decision,
    limitations, generatedAt: (i.now ?? new Date()).toISOString(),
  };
}
