import { createHash } from "node:crypto";
import {
  FemidaError, PackageInputSchema,
  type FemidaApp, type FinalReport, type PackageInput, type RunConfig, type RunRecord, type StoredPackage,
} from "../../src/contracts/index.js";

export const model = (m: string) => ({ provider: "p", model: m, canonicalId: `p/${m}`, identityBasis: "declared_only" as const });

export function samplePackage(over: Partial<PackageInput> = {}): PackageInput {
  return {
    task: "Clean orders", expectedOutcome: "No duplicates", mode: "post_execution",
    criteria: [
      { id: "c1", title: "Unique preserved", description: "all unique orders kept", category: "Correctness", mandatory: true, applicable: true },
      { id: "c2", title: "Style", description: "n/a here", category: "Completeness", mandatory: false, applicable: false, notApplicableReason: "no style rules" },
    ],
    artifacts: [{ id: "src", name: "orders.csv", role: "source_data", format: "csv", content: "order_id\n1\n" }],
    subject: "Agent cleaned the table", claims: [{ id: "cl1", text: "I removed dups", evidenceRefs: ["ev1"] }],
    evidence: [{ id: "ev1", description: "agent log", claimedOrigin: "agent_report" }],
    limitations: ["small sample"],
    ...over,
  } as PackageInput;
}

export type Outcome = "pass" | "fail" | "error";

/** In-memory FemidaApp. Runs finish after `delayMs` with the outcome selected by `nextOutcome`. */
export class FakeApp implements FemidaApp {
  packages = new Map<string, StoredPackage>();
  runs = new Map<string, RunRecord>();
  keys = new Map<string, string>();
  nextOutcome: Outcome = "pass";
  delayMs = 5;
  private n = 0;
  startRunCalls: Array<{ packageId: string; opts: unknown }> = [];
  throwOnStart: FemidaError | null = null;

  private store(input: unknown, prev: string | null): StoredPackage {
    const r = PackageInputSchema.safeParse(input);
    if (!r.success) throw new FemidaError("package_invalid", "invalid");
    const packageId = `pkg-${++this.n}`;
    const sp: StoredPackage = {
      packageId, checksum: createHash("sha256").update(JSON.stringify(r.data)).digest("hex"),
      createdAt: new Date().toISOString(), previousPackageId: prev, content: r.data,
    };
    this.packages.set(packageId, sp);
    return sp;
  }
  createPackage(input: unknown) { return this.store(input, null); }
  getPackage(id: string) { return this.packages.get(id) ?? null; }
  listPackages() {
    return [...this.packages.values()].map((p) => ({ packageId: p.packageId, checksum: p.checksum, createdAt: p.createdAt, previousPackageId: p.previousPackageId, task: p.content.task }));
  }
  revisePackage(prev: string, input: unknown) {
    if (!this.packages.has(prev)) throw new FemidaError("package_invalid", "no previous");
    return this.store(input, prev);
  }
  startRun(packageId: string, opts: { config?: RunConfig; idempotencyKey?: string } = {}): RunRecord {
    this.startRunCalls.push({ packageId, opts });
    if (this.throwOnStart) throw this.throwOnStart;
    const pkg = this.packages.get(packageId);
    if (!pkg) throw new FemidaError("package_invalid", "unknown package");
    if (opts.idempotencyKey) {
      const ex = this.keys.get(`${packageId}:${opts.idempotencyKey}`);
      if (ex) return this.runs.get(ex) as RunRecord;
    }
    const runId = `run-${++this.n}`;
    const now = new Date().toISOString();
    const run: RunRecord = {
      runId, packageId, packageChecksum: pkg.checksum, state: "queued", error: null,
      config: opts.config ?? { primary: { provider: "p", model: "a" }, reviewer: { provider: "p", model: "b" } },
      createdAt: now, updatedAt: now, events: [{ at: now, kind: "queued", detail: null }],
      verifier: null, primary: null, review: null, report: null,
    };
    this.runs.set(runId, run);
    if (opts.idempotencyKey) this.keys.set(`${packageId}:${opts.idempotencyKey}`, runId);
    const outcome = this.nextOutcome;
    setTimeout(() => this.finish(run, pkg, outcome), this.delayMs);
    return run;
  }
  private finish(run: RunRecord, pkg: StoredPackage, outcome: Outcome) {
    run.updatedAt = new Date().toISOString();
    if (outcome === "error") {
      run.state = "failed";
      run.error = { code: "provider_unavailable", stage: "primary_evaluating", message: "provider down", retryable: true };
      return;
    }
    const concl = outcome === "pass" ? "pass" : "fail";
    const obs = { id: "obs:unique_preserved", check: "unique_preserved" as const, status: outcome === "pass" ? "confirmed_ok" as const : "defect_found" as const,
      rationale: "checked", details: { missing: 0 }, inputs: [{ artifactId: "src", sha256: "ab" }], provenance: { claimed: "femida_verifier" as const, established: "femida_verifier" as const } };
    run.verifier = { observations: [obs], verifier: { name: "v", version: "1", logicHash: "h", runner: "local", conditions: { sandbox: false } }, startedAt: run.createdAt, finishedAt: run.updatedAt };
    const verdict = { criterionId: "c1", conclusion: concl as "pass" | "fail", rationale: "because", evidenceRefs: ["obs:unique_preserved", "ev1"], missingEvidence: [] };
    run.primary = { model: model("a"), rawResponse: "{}", verdicts: [verdict], notApplicable: [{ criterionId: "c2", reason: "no style rules" }], normalization: [], attempts: 1 };
    run.review = { model: model("b"), rawResponse: "{}", decision: "confirm", summary: "ok", accepted: [], rejected: [], normalization: [], attempts: 1 };
    const report: FinalReport = {
      runId: run.runId, packageId: run.packageId, packageChecksum: run.packageChecksum, mode: pkg.content.mode, overall: concl,
      overallBasis: "mandatory criterion c1 " + concl, policy: { id: "femida.finalization", version: 1 }, subjectKind: "actual_result",
      outcome: { confirmed: outcome === "pass", scope: outcome === "pass" ? ["unique_preserved (obs:unique_preserved)"] : [], notCovered: [], note: "test" }, concerns: [], adjustments: [],
      criteria: [
        { criterionId: "c1", title: "Unique preserved", category: "Correctness", mandatory: true, applicable: true, primaryConclusion: concl, finalConclusion: concl, adjustedByReviewer: false, policyNotes: [], rationale: "because", evidenceRefs: ["obs:unique_preserved", "ev1"], missingEvidence: [] },
        { criterionId: "c2", title: "Style", category: "Completeness", mandatory: false, applicable: false, notApplicableReason: "no style rules", adjustedByReviewer: false, policyNotes: [], evidenceRefs: [], missingEvidence: [] },
      ],
      observations: [obs], evidenceProvenance: [{ id: "ev1", claimed: "agent_report", established: "unestablished" }, { id: "obs:unique_preserved", claimed: "femida_verifier", established: "femida_verifier" }],
      primaryModel: model("a"), reviewerModel: model("b"), reviewDecision: "confirm", limitations: ["small sample"], generatedAt: run.updatedAt,
    };
    run.report = report;
    run.state = "completed";
  }
  getRun(id: string) { return this.runs.get(id) ?? null; }
  listRuns(f?: { packageId?: string }) { return [...this.runs.values()].filter((r) => !f?.packageId || r.packageId === f.packageId); }
  async waitForRun(id: string, timeoutMs = 5000): Promise<RunRecord> {
    const end = Date.now() + timeoutMs;
    for (;;) {
      const r = this.runs.get(id);
      if (!r) throw new Error("no run");
      if (r.state === "completed" || r.state === "failed") return r;
      if (Date.now() > end) throw new Error("timeout");
      await new Promise((x) => setTimeout(x, 2));
    }
  }
  getReport(id: string) { return this.runs.get(id)?.report ?? null; }
}
