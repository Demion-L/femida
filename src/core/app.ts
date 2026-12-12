import {
  FemidaError, type FemidaApp, type FinalReport, type PrimaryService, type ReviewerService, type RunConfig,
  type RunRecord, type StoredPackage, type VerifierService,
} from "../contracts/index.js";
import { Runner } from "./runner.js";
import { Store } from "./store.js";
import { validatePackage } from "./validate-package.js";

export interface CreateAppOptions {
  dbPath: string;
  verifier: VerifierService;
  primary: PrimaryService;
  reviewer: ReviewerService;
  defaultConfig: NonNullable<RunConfig>;
  /** Max extra attempts per stage for retryable technical errors (default 2, capped at 10). */
  maxTechnicalRetries?: number;
  /** Base backoff between technical retries in ms (default 200; linear). */
  retryDelayMs?: number;
}

export interface CoreApp extends FemidaApp {
  /** Waits for in-flight runs, then closes the database. */
  close(): Promise<void>;
}

export function createApp(opts: CreateAppOptions): CoreApp {
  const store = new Store(opts.dbPath);
  const runner = new Runner({
    store, verifier: opts.verifier, primary: opts.primary, reviewer: opts.reviewer,
    maxTechnicalRetries: Math.min(10, Math.max(0, opts.maxTechnicalRetries ?? 2)), retryDelayMs: opts.retryDelayMs ?? 200,
  });
  store.recoverInterrupted();

  const waiters = new Map<string, Array<() => void>>();
  const notify = (runId: string) => () => { for (const w of waiters.get(runId) ?? []) w(); waiters.delete(runId); };
  const isTerminal = (r: RunRecord | null): boolean => !!r && (r.state === "completed" || r.state === "failed");

  const create = (input: unknown): StoredPackage => {
    const content = validatePackage(input, (id) => store.packageExists(id));
    return store.insertPackage(content);
  };

  return {
    createPackage(input) { return create(input); },
    getPackage: (id) => store.getPackage(id),
    listPackages: () => store.listPackages(),
    revisePackage(previousPackageId, input) {
      if (!store.packageExists(previousPackageId)) throw new FemidaError("package_invalid", `previous package "${previousPackageId}" does not exist`);
      if (typeof input !== "object" || input === null || Array.isArray(input)) {
        return create(input); // yields precise zod problems
      }
      const given = (input as { previousPackageId?: unknown }).previousPackageId;
      if (given !== undefined && given !== previousPackageId) {
        throw new FemidaError("package_invalid", `previousPackageId in input ("${String(given)}") conflicts with revised package "${previousPackageId}"`);
      }
      return create({ ...(input as object), previousPackageId });
    },
    startRun(packageId, o) {
      const pkg = store.getPackage(packageId);
      if (!pkg) throw new FemidaError("package_invalid", `package "${packageId}" does not exist`);
      const key = o?.idempotencyKey;
      if (key !== undefined) {
        const existing = store.findRunByKey(packageId, key);
        if (existing) {
          const prev = store.getRun(existing)!;
          if (o?.config !== undefined && JSON.stringify(o.config) !== JSON.stringify(prev.config)) {
            throw new FemidaError("idempotency_conflict", `Idempotency key already used for run ${existing} with a different run config`);
          }
          return prev;
        }
      }
      const config = o?.config ?? opts.defaultConfig;
      const runId = store.createRun(pkg, config, key);
      const record = store.getRun(runId)!;
      setImmediate(() => runner.start(runId, notify(runId)));
      return record;
    },
    getRun: (id) => store.getRun(id),
    listRuns: (f) => store.listRuns(f?.packageId),
    async waitForRun(runId, timeoutMs = 30_000) {
      if (!store.getRun(runId)) throw new Error(`unknown run ${runId}`);
      const done = (): RunRecord | null => { const r = store.getRun(runId); return isTerminal(r) ? r : null; };
      const first = done();
      if (first) return first;
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`timeout waiting for run ${runId}`)), timeoutMs);
        const w = () => { clearTimeout(t); resolve(); };
        waiters.set(runId, [...(waiters.get(runId) ?? []), w]);
      });
      return store.getRun(runId)!;
    },
    getReport: (id): FinalReport | null => store.getRun(id)?.report ?? null,
    async close() { await runner.idle(); store.close(); },
  };
}
