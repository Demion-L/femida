/**
 * FEMIDA shared contracts (v1). SINGLE SOURCE OF TRUTH for all streams.
 * Changes to this file must be coordinated through the integrator (see docs/contracts.md).
 */
import { z } from "zod";

export const CONTRACT_VERSION = "femida.contracts/1";

// ───────────── Criteria ─────────────
export const CATEGORIES = [
  "Correctness", "Faithfulness", "Completeness", "Consistency", "Policy Compliance", "Verified Outcome",
] as const;
export const CategorySchema = z.enum(CATEGORIES);
export type Category = z.infer<typeof CategorySchema>;

export const ModeSchema = z.enum(["pre_execution", "post_execution"]);
export type Mode = z.infer<typeof ModeSchema>;

/** Stable ids: letters, digits, `.`, `_`, `-`, `:`; 1..64 chars. */
export const IdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/, "invalid id");

export const CHECK_IDS = [
  "unique_preserved", "exact_duplicates_removed", "distinct_same_id_preserved",
  "amounts_aggregates_correct", "rejected_rows_reported", "no_unexpected_changes",
] as const;
export const CheckIdSchema = z.enum(CHECK_IDS);
export type CheckId = z.infer<typeof CheckIdSchema>;

export const CriterionSchema = z.object({
  id: IdSchema,
  title: z.string().min(1).max(200),
  description: z.string().min(1).max(4000),
  category: CategorySchema,
  mandatory: z.boolean(),
  /** Applicability is set by the human. If applicable=false, `reason` is required. */
  applicable: z.boolean(),
  notApplicableReason: z.string().max(1000).optional(),
  /** Optional human link to FEMIDA verifier checks that bear on this criterion. */
  linkedChecks: z.array(CheckIdSchema).optional(),
}).refine((c) => c.applicable || (c.notApplicableReason && c.notApplicableReason.trim().length > 0), {
  message: "notApplicableReason is required when applicable=false", path: ["notApplicableReason"],
});
export type Criterion = z.infer<typeof CriterionSchema>;

// ───────────── Artifacts, claims, evidence ─────────────
export const ArtifactRoleSchema = z.enum([
  "source_data",      // original orders table
  "cleaned_result",   // agent's cleaned table
  "aggregates",       // agent's aggregation output
  "rejected_report",  // agent's rejected rows report
  "other",
]);
export type ArtifactRole = z.infer<typeof ArtifactRoleSchema>;

export const ArtifactSchema = z.object({
  id: IdSchema,
  name: z.string().min(1).max(200),
  role: ArtifactRoleSchema,
  format: z.enum(["csv", "json", "text"]),
  /** UTF-8 text content. Max 5 MiB per artifact. */
  content: z.string().max(5 * 1024 * 1024),
});
export type Artifact = z.infer<typeof ArtifactSchema>;

export const ClaimSchema = z.object({
  id: IdSchema,
  text: z.string().min(1).max(4000),
  evidenceRefs: z.array(IdSchema).default([]),
});
export type Claim = z.infer<typeof ClaimSchema>;

/** Client-declared origin. NEVER proves independence by itself. */
export const ClaimedOriginSchema = z.enum(["agent_report", "human", "third_party", "tool_output", "unspecified"]);
export type ClaimedOrigin = z.infer<typeof ClaimedOriginSchema>;

export const EvidenceItemSchema = z.object({
  id: IdSchema,
  description: z.string().min(1).max(4000),
  claimedOrigin: ClaimedOriginSchema,
  /** Optional pointer to an artifact in the package holding the evidence text. */
  artifactId: IdSchema.optional(),
  content: z.string().max(100_000).optional(),
});
export type EvidenceItem = z.infer<typeof EvidenceItemSchema>;

/** Provenance known to FEMIDA. `established` is only ever set by FEMIDA trusted code, never by clients. */
export const ProvenanceSchema = z.object({
  claimed: ClaimedOriginSchema.or(z.literal("femida_verifier")),
  established: z.enum(["femida_verifier", "unestablished"]),
});
export type Provenance = z.infer<typeof ProvenanceSchema>;

/** Verifier request embedded in the package (trusted logic only; no user code is executed). */
export const VerificationRequestSchema = z.object({
  scenario: z.literal("orders_cleanup_v1"),
  sourceArtifactId: IdSchema,
  cleanedArtifactId: IdSchema,
  aggregatesArtifactId: IdSchema.optional(),
  rejectedArtifactId: IdSchema.optional(),
  /** Execution environment requested for this run. */
  environment: z.enum(["local", "sandcovery"]).default("local"),
});
export type VerificationRequest = z.infer<typeof VerificationRequestSchema>;

// ───────────── Evaluation package ─────────────
export const PackageInputSchema = z.object({
  task: z.string().min(1).max(8000),
  expectedOutcome: z.string().min(1).max(8000),
  mode: ModeSchema,
  criteria: z.array(CriterionSchema).min(1).max(100),
  artifacts: z.array(ArtifactSchema).max(50).default([]),
  /** Evaluated plan (pre_execution) or actual result description (post_execution). */
  subject: z.string().min(1).max(20000),
  claims: z.array(ClaimSchema).max(200).default([]),
  evidence: z.array(EvidenceItemSchema).max(200).default([]),
  limitations: z.array(z.string().max(2000)).max(50).default([]),
  /** Present => FEMIDA must run the independent verifier. */
  verification: VerificationRequestSchema.optional(),
  /** If set, this package is a revision of the previous package (new evaluation, linked). */
  previousPackageId: IdSchema.optional(),
});
export type PackageInput = z.infer<typeof PackageInputSchema>;

export const StoredPackageSchema = z.object({
  packageId: IdSchema,
  /** sha256 hex of canonical JSON of `content` (see core/canonical). */
  checksum: z.string().regex(/^[0-9a-f]{64}$/),
  createdAt: z.string(),
  previousPackageId: IdSchema.nullable(),
  content: PackageInputSchema,
});
export type StoredPackage = z.infer<typeof StoredPackageSchema>;

// ───────────── Observations ─────────────
export const ObservationStatusSchema = z.enum(["confirmed_ok", "defect_found", "insufficient_data", "check_error"]);
export type ObservationStatus = z.infer<typeof ObservationStatusSchema>;

export const VerifierIdentitySchema = z.object({
  name: z.string(),
  version: z.string(),
  /** sha256 of the verifier logic bundle actually executed. */
  logicHash: z.string(),
  runner: z.enum(["local", "sandcovery"]),
  /** Honest description of conditions, e.g. "local child process; NOT a sandbox". */
  conditions: z.record(z.string(), z.unknown()),
});
export type VerifierIdentity = z.infer<typeof VerifierIdentitySchema>;

export const ObservationSchema = z.object({
  /** `obs:<checkId>`; usable as an evidenceRef. */
  id: z.string().regex(/^obs:[a-z_]+$/),
  check: CheckIdSchema,
  status: ObservationStatusSchema,
  rationale: z.string().min(1),
  details: z.record(z.string(), z.unknown()),
  /** Artifacts examined with their sha256 (links to checked materials). */
  inputs: z.array(z.object({ artifactId: IdSchema, sha256: z.string() })),
  provenance: ProvenanceSchema,
});
export type Observation = z.infer<typeof ObservationSchema>;

export const CleanupResultSchema = z.object({
  attempted: z.boolean(),
  succeeded: z.boolean(),
  detail: z.string(),
});

export const VerifierResultSchema = z.object({
  observations: z.array(ObservationSchema),
  verifier: VerifierIdentitySchema,
  startedAt: z.string(),
  finishedAt: z.string(),
  /** Only for sandbox runs; failure of cleanup must be visible. */
  cleanup: CleanupResultSchema.optional(),
});
export type VerifierResult = z.infer<typeof VerifierResultSchema>;

// ───────────── Verdicts ─────────────
export const ConclusionSchema = z.enum(["pass", "fail", "insufficient_evidence", "conflict"]);
export type Conclusion = z.infer<typeof ConclusionSchema>;

/** Evidence reference: id of package evidence, artifact, claim, or `obs:*` observation. */
export const EvidenceRefSchema = z.string().min(1).max(80);

export const CriterionVerdictSchema = z.object({
  criterionId: IdSchema,
  conclusion: ConclusionSchema,
  rationale: z.string().min(1).max(4000),
  evidenceRefs: z.array(EvidenceRefSchema).default([]),
  missingEvidence: z.array(z.string().max(1000)).default([]),
});
export type CriterionVerdict = z.infer<typeof CriterionVerdictSchema>;

/** Raw model output for the Primary Evaluator (parsed, before FEMIDA validation). */
export const PrimaryRawSchema = z.object({ verdicts: z.array(CriterionVerdictSchema) });
export type PrimaryRaw = z.infer<typeof PrimaryRawSchema>;

export const NormalizationNoteSchema = z.object({
  criterionId: IdSchema.optional(),
  kind: z.enum(["rejected_unknown_criterion", "rejected_unknown_ref", "downgraded_no_evidence", "forced_by_observation",
    "forced_pre_execution", "forced_verified_outcome", "duplicate_dropped", "missing_filled", "category_override_ignored", "other"]),
  detail: z.string(),
});
export type NormalizationNote = z.infer<typeof NormalizationNoteSchema>;

export const ModelIdentitySchema = z.object({
  provider: z.string(),
  /** model name as requested */
  model: z.string(),
  /** canonical identity (resolved alias / digest / provider-reported model) used for independence checks */
  canonicalId: z.string(),
  /** how canonicalId was established */
  identityBasis: z.enum(["provider_reported", "digest", "alias_table", "declared_only"]),
});
export type ModelIdentity = z.infer<typeof ModelIdentitySchema>;

export const NotApplicableEntrySchema = z.object({ criterionId: IdSchema, reason: z.string() });

export const PrimaryResultSchema = z.object({
  model: ModelIdentitySchema,
  /** Raw model text, stored separately from validation result. */
  rawResponse: z.string(),
  /** Validated and normalised verdicts: exactly one per applicable criterion. */
  verdicts: z.array(CriterionVerdictSchema),
  notApplicable: z.array(NotApplicableEntrySchema),
  normalization: z.array(NormalizationNoteSchema),
  attempts: z.number().int().min(1),
});
export type PrimaryResult = z.infer<typeof PrimaryResultSchema>;

// ───────────── Review ─────────────
export const AdjustmentKindSchema = z.enum(["error_correction", "missed_violation", "insufficient_evidence", "unresolvable_conflict"]);
export type AdjustmentKind = z.infer<typeof AdjustmentKindSchema>;

export const AdjustmentSchema = z.object({
  criterionId: IdSchema,
  kind: AdjustmentKindSchema,
  originalConclusion: ConclusionSchema,
  proposedConclusion: ConclusionSchema,
  rationale: z.string().min(1).max(4000),
  evidenceRefs: z.array(EvidenceRefSchema).default([]),
  missingEvidence: z.array(z.string().max(1000)).default([]),
});
export type Adjustment = z.infer<typeof AdjustmentSchema>;

export const ReviewRawSchema = z.object({
  decision: z.enum(["confirm", "adjust"]),
  summary: z.string().max(4000).default(""),
  adjustments: z.array(AdjustmentSchema).default([]),
});
export type ReviewRaw = z.infer<typeof ReviewRawSchema>;

export const ReviewResultSchema = z.object({
  model: ModelIdentitySchema,
  rawResponse: z.string(),
  decision: z.enum(["confirm", "adjust"]),
  summary: z.string(),
  accepted: z.array(AdjustmentSchema),
  rejected: z.array(z.object({ adjustment: AdjustmentSchema, reason: z.string() })),
  normalization: z.array(NormalizationNoteSchema),
  attempts: z.number().int().min(1),
});
export type ReviewResult = z.infer<typeof ReviewResultSchema>;

// ───────────── Run state & errors ─────────────
export const RUN_STATES = [
  "queued", "verifying", "primary_evaluating", "reviewing", "completed", "failed",
] as const;
export const RunStateSchema = z.enum(RUN_STATES);
export type RunState = z.infer<typeof RunStateSchema>;

export const ERROR_CODES = [
  "package_invalid", "environment_unavailable", "verifier_failed", "provider_unavailable", "provider_auth_missing",
  "model_output_invalid", "reviewer_not_independent", "review_already_done", "cleanup_failed", "rate_limited", "idempotency_conflict", "internal",
] as const;
export const ErrorCodeSchema = z.enum(ERROR_CODES);
export const RunErrorSchema = z.object({
  code: ErrorCodeSchema,
  stage: RunStateSchema,
  message: z.string(),
  retryable: z.boolean(),
});
export type RunError = z.infer<typeof RunErrorSchema>;

export const RunConfigSchema = z.object({
  primary: z.object({ provider: z.string(), model: z.string() }),
  reviewer: z.object({ provider: z.string(), model: z.string() }),
}).optional();
export type RunConfig = z.infer<typeof RunConfigSchema>;

// ───────────── Final report ─────────────
export const OverallSchema = z.enum(["pass", "pass_with_concerns", "fail", "insufficient_evidence", "unresolved_conflict"]);
export const FINALIZATION_POLICY = { id: "femida.finalization", version: 1 } as const;

export const AppliedAdjustmentSchema = z.object({
  criterionId: IdSchema,
  kind: AdjustmentKindSchema,
  from: ConclusionSchema,
  to: ConclusionSchema,
  status: z.enum(["applied", "rejected"]),
  /** why applied / why rejected (by reviewer-stage validation or by the finalization policy) */
  reason: z.string(),
  decidedBy: z.enum(["review_validation", "finalization_policy"]),
});

export const FinalCriterionSchema = z.object({
  criterionId: IdSchema,
  title: z.string(),
  category: CategorySchema,
  mandatory: z.boolean(),
  applicable: z.boolean(),
  notApplicableReason: z.string().optional(),
  primaryConclusion: ConclusionSchema.optional(),
  finalConclusion: ConclusionSchema.optional(),
  adjustedByReviewer: z.boolean(),
  /** who determined finalConclusion */
  finalSource: z.enum(["primary", "reviewer", "policy"]).optional(),
  /** deterministic policy interventions on this criterion (empty if none) */
  policyNotes: z.array(z.string()).default([]),
  rationale: z.string().optional(),
  evidenceRefs: z.array(z.string()),
  missingEvidence: z.array(z.string()),
});

export const FinalReportSchema = z.object({
  runId: IdSchema,
  packageId: IdSchema,
  packageChecksum: z.string(),
  mode: ModeSchema,
  overall: OverallSchema,
  /** why overall is what it is, derived deterministically from mandatory criteria */
  overallBasis: z.string(),
  /** versioned finalization policy that produced `overall` (outside the LLMs) */
  policy: z.object({ id: z.string(), version: z.number().int() }),
  /** what was evaluated: only a plan/intent, or an actual result */
  subjectKind: z.enum(["intent_only", "actual_result"]),
  /** whether the ACTUAL result is confirmed by FEMIDA-established observations, and how far */
  outcome: z.object({
    confirmed: z.boolean(),
    scope: z.array(z.string()),
    notCovered: z.array(z.string()),
    note: z.string(),
  }),
  /** non-blocking issues that remain visible (optional criteria, check errors, reviewer disagreements ...) */
  concerns: z.array(z.string()),
  adjustments: z.array(AppliedAdjustmentSchema),
  criteria: z.array(FinalCriterionSchema),
  observations: z.array(ObservationSchema),
  /** evidence whose independence was established by FEMIDA vs only claimed */
  evidenceProvenance: z.array(z.object({ id: z.string(), claimed: z.string(), established: z.string() })),
  primaryModel: ModelIdentitySchema,
  reviewerModel: ModelIdentitySchema,
  reviewDecision: z.enum(["confirm", "adjust"]),
  limitations: z.array(z.string()),
  generatedAt: z.string(),
});
export type FinalReport = z.infer<typeof FinalReportSchema>;

// ───────────── Service interfaces (implemented by streams) ─────────────
export interface VerifierService {
  /** Runs trusted FEMIDA logic. Must throw VerifierError (code environment_unavailable) rather than downgrade. */
  verify(pkg: StoredPackage): Promise<VerifierResult>;
}

export interface EvaluatorInput {
  pkg: StoredPackage;
  observations: Observation[];
}
export interface PrimaryService {
  evaluate(input: EvaluatorInput, cfg: { provider: string; model: string }): Promise<PrimaryResult>;
}
export interface ReviewerInput extends EvaluatorInput {
  primary: PrimaryResult;
}
export interface ReviewerService {
  review(input: ReviewerInput, cfg: { provider: string; model: string }): Promise<ReviewResult>;
}

export class FemidaError extends Error {
  constructor(public code: z.infer<typeof ErrorCodeSchema>, message: string, public retryable = false) {
    super(message);
    this.name = "FemidaError";
  }
}

// ───────────── Application facade (implemented by core, consumed by API/UI/CLI) ─────────────
export const RunRecordSchema = z.object({
  runId: IdSchema,
  packageId: IdSchema,
  packageChecksum: z.string(),
  state: RunStateSchema,
  /** technical error (distinct from a substantive verdict) */
  error: RunErrorSchema.nullable(),
  config: z.object({
    primary: z.object({ provider: z.string(), model: z.string() }),
    reviewer: z.object({ provider: z.string(), model: z.string() }),
  }),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** append-only history of this run */
  events: z.array(z.object({ at: z.string(), kind: z.string(), detail: z.unknown() })),
  verifier: VerifierResultSchema.nullable(),
  primary: PrimaryResultSchema.nullable(),
  review: ReviewResultSchema.nullable(),
  report: FinalReportSchema.nullable(),
});
export type RunRecord = z.infer<typeof RunRecordSchema>;

export interface FemidaApp {
  /** Validates (refs, ids, criteria), stores immutably, returns stored package. Throws FemidaError(package_invalid). */
  createPackage(input: unknown): StoredPackage;
  getPackage(packageId: string): StoredPackage | null;
  listPackages(): Array<{ packageId: string; checksum: string; createdAt: string; previousPackageId: string | null; task: string }>;
  /** New package linked to previous; never mutates the previous one. */
  revisePackage(previousPackageId: string, input: unknown): StoredPackage;
  /** Creates a run record (state queued) and starts execution asynchronously. Idempotent per request key if given. */
  startRun(packageId: string, opts?: { config?: RunConfig; idempotencyKey?: string }): RunRecord;
  getRun(runId: string): RunRecord | null;
  listRuns(filter?: { packageId?: string }): RunRecord[];
  /** Resolves when the run reaches completed|failed (for tests/CLI). */
  waitForRun(runId: string, timeoutMs?: number): Promise<RunRecord>;
  getReport(runId: string): FinalReport | null;
}
