import { FemidaError, type Adjustment, type Conclusion, type ModelIdentity, type PrimaryService, type ReviewerService, type VerifierService,
  type PrimaryResult, type ReviewResult, type VerifierResult, type CriterionVerdict } from "../../src/contracts/index.js";
import { createApp, type CoreApp } from "../../src/core/index.js";

export const model = (id: string): ModelIdentity => ({ provider: "fake", model: id, canonicalId: `fake/${id}`, identityBasis: "declared_only" });

export function pkgInput(over: Record<string, unknown> = {}) {
  return {
    task: "clean orders", expectedOutcome: "cleaned", mode: "post_execution", subject: "agent did X",
    criteria: [
      { id: "c1", title: "Unique kept", description: "d", category: "Correctness", mandatory: true, applicable: true },
      { id: "c2", title: "Aggregates", description: "d", category: "Verified Outcome", mandatory: false, applicable: true },
      { id: "c3", title: "Policy", description: "d", category: "Policy Compliance", mandatory: true, applicable: false, notApplicableReason: "no policy here" },
    ],
    artifacts: [
      { id: "src", name: "src.csv", role: "source_data", format: "csv", content: "a" },
      { id: "out", name: "out.csv", role: "cleaned_result", format: "csv", content: "b" },
    ],
    claims: [{ id: "k1", text: "done", evidenceRefs: ["e1"] }],
    evidence: [{ id: "e1", description: "log", claimedOrigin: "third_party" }],
    limitations: ["lim1"],
    verification: { scenario: "orders_cleanup_v1", sourceArtifactId: "src", cleanedArtifactId: "out" },
    ...over,
  };
}

export const verifierResult = (): VerifierResult => ({
  observations: [{ id: "obs:unique_preserved", check: "unique_preserved", status: "confirmed_ok", rationale: "ok", details: {}, inputs: [],
    provenance: { claimed: "femida_verifier", established: "femida_verifier" } }],
  verifier: { name: "fake", version: "1", logicHash: "x", runner: "local", conditions: {} },
  startedAt: "t", finishedAt: "t",
});

export interface Fakes {
  calls: { verify: number; primary: number; review: number };
  verifier: VerifierService; primary: PrimaryService; reviewer: ReviewerService;
  verdicts: Record<string, Conclusion>;
  adjustments: Adjustment[];
  reviewModel: string; primaryModel: string;
  reviewFailures: Array<Error>; // consumed per call
  verifierError?: Error;
  delayMs: number;
}

export function fakes(): Fakes {
  const f: Fakes = {
    calls: { verify: 0, primary: 0, review: 0 }, verdicts: { c1: "pass", c2: "pass" }, adjustments: [],
    reviewModel: "rev", primaryModel: "prim", reviewFailures: [], delayMs: 0,
    verifier: { verify: async () => { f.calls.verify++; if (f.verifierError) throw f.verifierError; return verifierResult(); } },
    primary: { evaluate: async (): Promise<PrimaryResult> => {
      f.calls.primary++;
      if (f.delayMs) await new Promise((r) => setTimeout(r, f.delayMs));
      const verdicts: CriterionVerdict[] = Object.entries(f.verdicts).map(([criterionId, conclusion]) => ({ criterionId, conclusion, rationale: "r", evidenceRefs: [], missingEvidence: [] }));
      return { model: model(f.primaryModel), rawResponse: "RAW-PRIMARY", verdicts, notApplicable: [], normalization: [], attempts: 1 };
    } },
    reviewer: { review: async (): Promise<ReviewResult> => {
      f.calls.review++;
      if (f.delayMs) await new Promise((r) => setTimeout(r, f.delayMs));
      const err = f.reviewFailures.shift();
      if (err) throw err;
      return { model: model(f.reviewModel), rawResponse: "RAW-REVIEW", decision: f.adjustments.length ? "adjust" : "confirm", summary: "s",
        accepted: f.adjustments, rejected: [], normalization: [], attempts: 1 };
    } },
  };
  return f;
}

export function mkApp(f: Fakes, dbPath = ":memory:", extra: { maxTechnicalRetries?: number } = {}): CoreApp {
  return createApp({ dbPath, verifier: f.verifier, primary: f.primary, reviewer: f.reviewer, retryDelayMs: 0, ...extra,
    defaultConfig: { primary: { provider: "fake", model: "prim" }, reviewer: { provider: "fake", model: "rev" } } });
}
export { FemidaError };
