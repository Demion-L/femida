/** Public-run protection: bounded concurrency, bounded runs per hour, bounded stored packages. Wraps a FemidaApp; never touches verdicts. */
import { FemidaError, type FemidaApp } from "./contracts/index.js";

export interface GuardLimits {
  /** Max runs not yet completed/failed at once. */
  maxConcurrentRuns: number;
  /** Max runs started per rolling hour (idempotent replays do not count). */
  maxRunsPerHour: number;
  /** Max stored packages (0 = unlimited). */
  maxPackages: number;
}

export function guardApp<T extends FemidaApp>(app: T, limits: GuardLimits, now: () => number = Date.now): T {
  const starts: number[] = [];
  const rl = (msg: string) => new FemidaError("rate_limited", msg, true);
  const countPackage = () => {
    if (limits.maxPackages > 0 && app.listPackages().length >= limits.maxPackages) throw rl(`package store limit reached (${limits.maxPackages})`);
  };
  return Object.assign(Object.create(Object.getPrototypeOf(app)) as T, app, {
    createPackage(input: unknown) { countPackage(); return app.createPackage(input); },
    revisePackage(prev: string, input: unknown) { countPackage(); return app.revisePackage(prev, input); },
    startRun(packageId: string, o?: Parameters<FemidaApp["startRun"]>[1]) {
      const existing = o?.idempotencyKey ? app.listRuns({ packageId }).find((r) => r.events.some((e) => e.kind === "run_created" && (e.detail as { idempotencyKey?: string } | null)?.idempotencyKey === o.idempotencyKey)) : undefined;
      if (existing) return existing;
      const t = now();
      while (starts.length && t - starts[0]! > 3_600_000) starts.shift();
      const active = app.listRuns().filter((r) => r.state !== "completed" && r.state !== "failed").length;
      if (active >= limits.maxConcurrentRuns) throw rl(`too many runs in progress (${active}/${limits.maxConcurrentRuns}); retry later`);
      if (starts.length >= limits.maxRunsPerHour) throw rl(`hourly run limit reached (${limits.maxRunsPerHour})`);
      const run = app.startRun(packageId, o);
      starts.push(t);
      return run;
    },
  });
}
