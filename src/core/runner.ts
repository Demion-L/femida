import {
  FemidaError, PrimaryResultSchema, ReviewResultSchema, VerifierResultSchema, type EvaluatorInput, type PrimaryResult,
  type PrimaryService, type ReviewerService, type RunState, type StoredPackage, type VerifierResult, type VerifierService,
} from "../contracts/index.js";
import { buildReport } from "./report-builder.js";
import type { Store } from "./store.js";

export interface RunnerDeps {
  store: Store;
  verifier: VerifierService;
  primary: PrimaryService;
  reviewer: ReviewerService;
  maxTechnicalRetries: number;
  retryDelayMs: number;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export class Runner {
  /** in-process guards: runs executing / runs whose reviewer stage was ever entered */
  private executing = new Map<string, Promise<void>>();
  private reviewEntered = new Set<string>();
  constructor(private d: RunnerDeps) {}

  /** Starts execution at most once per run in this process. */
  start(runId: string, onTerminal: () => void): void {
    if (this.executing.has(runId)) return;
    const p = this.execute(runId).catch((e) => {
      this.d.store.failRun(runId, { code: "internal", stage: "queued", message: `unhandled: ${String(e)}`, retryable: false });
    }).finally(() => { this.executing.delete(runId); onTerminal(); });
    this.executing.set(runId, p);
  }
  async idle(): Promise<void> { await Promise.all([...this.executing.values()]); }

  /** Calls fn with bounded retries; only FemidaError with retryable=true (and not environment_unavailable) is retried. */
  private async attempt<T>(runId: string, stage: RunState, fn: () => Promise<T>): Promise<T> {
    for (let n = 0; ; n++) {
      try { return await fn(); } catch (e) {
        const retryable = e instanceof FemidaError && e.retryable && e.code !== "environment_unavailable";
        this.d.store.event(runId, "attempt_failed", { stage, attempt: n + 1, code: e instanceof FemidaError ? e.code : "internal", message: String((e as Error)?.message ?? e), retryable });
        if (!retryable || n >= this.d.maxTechnicalRetries) throw e;
        if (this.d.retryDelayMs > 0) await sleep(this.d.retryDelayMs * (n + 1));
      }
    }
  }

  private async execute(runId: string): Promise<void> {
    const { store } = this.d;
    let stage: RunState = "queued";
    try {
      const run = store.getRun(runId);
      if (!run || run.state !== "queued") return;
      const pkg = store.getPackage(run.packageId);
      if (!pkg) throw new FemidaError("internal", "package missing");
      if (pkg.checksum !== run.packageChecksum) throw new FemidaError("internal", "package checksum differs from run record");

      // independence pre-flight (authoritative check on canonical ids follows the review)
      const { primary: pc, reviewer: rc } = run.config;
      if (pc.provider === rc.provider && pc.model === rc.model) {
        throw new FemidaError("reviewer_not_independent", `reviewer config equals primary config (${pc.provider}/${pc.model})`);
      }

      let verifier: VerifierResult | null = null;
      if (pkg.content.verification) {
        stage = "verifying"; store.setState(runId, stage);
        verifier = VerifierResultSchema.parse(await this.attempt(runId, stage, () => this.d.verifier.verify(pkg)));
        store.saveVerifier(runId, verifier);
      } else store.event(runId, "verifier_skipped", { reason: "package has no verification request" });
      const input: EvaluatorInput = { pkg, observations: verifier?.observations ?? [] };

      stage = "primary_evaluating"; store.setState(runId, stage);
      const primary = await this.attempt(runId, stage, async () => parsePrimary(await this.d.primary.evaluate(input, pc)));
      store.savePrimary(runId, primary);

      stage = "reviewing"; store.setState(runId, stage);
      if (store.hasReview(runId) || this.reviewEntered.has(runId)) {
        throw new FemidaError("review_already_done", "a review pass already exists for this run");
      }
      this.reviewEntered.add(runId);
      const review = await this.attempt(runId, stage, async () => {
        const r = ReviewResultSchema.safeParse(await this.d.reviewer.review({ ...input, primary }, rc));
        if (!r.success) throw new FemidaError("model_output_invalid", `reviewer result invalid: ${r.error.message}`);
        return r.data;
      });
      if (review.model.canonicalId === primary.model.canonicalId) {
        throw new FemidaError("reviewer_not_independent", `reviewer model ${review.model.canonicalId} is the same as primary model`);
      }
      store.saveReview(runId, review);
      store.completeRun(runId, buildReport({ runId, pkg, verifier, primary, review }));
    } catch (e) {
      const fe = e instanceof FemidaError ? e : null;
      store.failRun(runId, {
        code: fe?.code ?? (stage === "verifying" ? "verifier_failed" : "internal"),
        stage, message: String((e as Error)?.message ?? e), retryable: fe ? fe.retryable && fe.code !== "environment_unavailable" : false,
      });
    }
  }
}

function parsePrimary(x: unknown): PrimaryResult {
  const r = PrimaryResultSchema.safeParse(x);
  if (!r.success) throw new FemidaError("model_output_invalid", `primary result invalid: ${r.error.message}`);
  return r.data;
}
export type { StoredPackage };
