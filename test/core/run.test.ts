import { describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FemidaError } from "../../src/contracts/index.js";
import { fakes, mkApp, pkgInput } from "./helpers.js";

describe("run orchestration", () => {
  it("happy path: returns queued immediately, stores stages separately, builds report", async () => {
    const f = fakes(); const app = mkApp(f);
    const p = app.createPackage(pkgInput());
    const r = app.startRun(p.packageId);
    expect(r.state).toBe("queued");
    expect(f.calls.verify).toBe(0);
    const done = await app.waitForRun(r.runId);
    expect(done.state).toBe("completed");
    expect(done.error).toBeNull();
    expect(done.verifier!.observations).toHaveLength(1);
    expect(done.primary!.rawResponse).toBe("RAW-PRIMARY");
    expect(done.review!.rawResponse).toBe("RAW-REVIEW");
    expect(done.events.map((e) => e.kind)).toContain("review_done");
    const rep = app.getReport(r.runId)!;
    expect(rep.overall).toBe("pass_with_concerns");
    expect(rep.concerns.some((c) => c.includes("c2"))).toBe(true);
    expect(rep.packageChecksum).toBe(p.checksum);
    expect(rep.evidenceProvenance).toContainEqual({ id: "e1", claimed: "third_party", established: "unestablished" });
    expect(rep.evidenceProvenance).toContainEqual({ id: "obs:unique_preserved", claimed: "femida_verifier", established: "femida_verifier" });
    expect(rep.criteria.find((c) => c.criterionId === "c3")).toMatchObject({ applicable: false, notApplicableReason: "no policy here" });
    expect(app.listRuns({ packageId: p.packageId })).toHaveLength(1);
    await app.close();
  });

  it("no verification => no verifier call, report says so", async () => {
    const f = fakes(); const app = mkApp(f);
    const p = app.createPackage(pkgInput({ verification: undefined }));
    const done = await app.waitForRun(app.startRun(p.packageId).runId);
    expect(done.state).toBe("completed");
    expect(f.calls.verify).toBe(0);
    expect(done.verifier).toBeNull();
    expect(done.report!.observations).toEqual([]);
    expect(done.report!.limitations.some((l) => l.includes("No independent verification performed"))).toBe(true);
  });

  it("idempotent + concurrent starts yield one run and one review", async () => {
    const f = fakes(); f.delayMs = 20; const app = mkApp(f);
    const p = app.createPackage(pkgInput());
    const rs = Array.from({ length: 5 }, () => app.startRun(p.packageId, { idempotencyKey: "k" }));
    expect(new Set(rs.map((r) => r.runId)).size).toBe(1);
    await app.waitForRun(rs[0]!.runId);
    expect(f.calls.review).toBe(1);
    expect(f.calls.primary).toBe(1);
    // replay after completion
    const again = app.startRun(p.packageId, { idempotencyKey: "k" });
    expect(again.runId).toBe(rs[0]!.runId);
    await new Promise((r) => setTimeout(r, 30));
    expect(f.calls.review).toBe(1);
    // different key => different run, own review
    const other = await app.waitForRun(app.startRun(p.packageId, { idempotencyKey: "k2" }).runId);
    expect(other.runId).not.toBe(rs[0]!.runId);
    expect(f.calls.review).toBe(2);
  });

  it("reusing an idempotency key with a different run config is a conflict, not a silent replay", async () => {
    const f = fakes(); const app = mkApp(f);
    const p = app.createPackage(pkgInput());
    const a = { primary: { provider: "fake", model: "m1" }, reviewer: { provider: "fake", model: "m2" } };
    const first = app.startRun(p.packageId, { idempotencyKey: "kc", config: a });
    expect(app.startRun(p.packageId, { idempotencyKey: "kc", config: a }).runId).toBe(first.runId);
    expect(() => app.startRun(p.packageId, { idempotencyKey: "kc", config: { ...a, reviewer: { provider: "fake", model: "m3" } } })).toThrow(/different run config/);
    await app.waitForRun(first.runId);
  });

  it("DB rejects a second review row for a run", async () => {
    const dir = mkdtempSync(join(tmpdir(), "femida-")); const path = join(dir, "d.sqlite");
    const app = mkApp(fakes(), path);
    const p = app.createPackage(pkgInput());
    const run = await app.waitForRun(app.startRun(p.packageId).runId);
    const raw = new DatabaseSync(path);
    expect(() => raw.exec(`INSERT INTO review_results(run_id,result_json) VALUES('${run.runId}','{}')`)).toThrow(/UNIQUE|constraint/i);
    expect(() => raw.exec(`DELETE FROM run_events WHERE run_id='${run.runId}'`)).toThrow(/append-only/);
    raw.close();
  });

  it("retries reviewer technical failure within bounds; failed attempt is not a review", async () => {
    const f = fakes();
    f.reviewFailures = [new FemidaError("provider_unavailable", "x", true), new FemidaError("provider_unavailable", "x", true)];
    const app = mkApp(f);
    const p = app.createPackage(pkgInput());
    const ok = await app.waitForRun(app.startRun(p.packageId).runId);
    expect(ok.state).toBe("completed");
    expect(f.calls.review).toBe(3);
    expect(ok.events.filter((e) => e.kind === "attempt_failed")).toHaveLength(2);

    const g = fakes();
    g.reviewFailures = Array.from({ length: 5 }, () => new FemidaError("provider_unavailable", "down", true));
    const app2 = mkApp(g);
    const bad = await app2.waitForRun(app2.startRun(app2.createPackage(pkgInput()).packageId).runId);
    expect(g.calls.review).toBe(3); // 1 + maxTechnicalRetries(2)
    expect(bad).toMatchObject({ state: "failed", review: null, report: null, error: { code: "provider_unavailable", stage: "reviewing", retryable: true } });
    expect(bad.primary).not.toBeNull();
  });

  it("non-retryable error is not retried", async () => {
    const f = fakes(); f.reviewFailures = [new FemidaError("model_output_invalid", "bad", false)];
    const app = mkApp(f);
    const r = await app.waitForRun(app.startRun(app.createPackage(pkgInput()).packageId).runId);
    expect(f.calls.review).toBe(1);
    expect(r.error?.code).toBe("model_output_invalid");
  });

  it("maxTechnicalRetries=0 disables retry", async () => {
    const f = fakes(); f.reviewFailures = [new FemidaError("provider_unavailable", "x", true)];
    const app = mkApp(f, ":memory:", { maxTechnicalRetries: 0 });
    const r = await app.waitForRun(app.startRun(app.createPackage(pkgInput()).packageId).runId);
    expect(f.calls.review).toBe(1);
    expect(r.state).toBe("failed");
  });

  it("rejects non-independent reviewer (canonical id) and same config", async () => {
    const f = fakes(); f.reviewModel = "prim"; // different config, same canonicalId
    const app = mkApp(f);
    const p = app.createPackage(pkgInput());
    const r = await app.waitForRun(app.startRun(p.packageId, { config: { primary: { provider: "fake", model: "prim" }, reviewer: { provider: "fake", model: "alias" } } }).runId);
    expect(r).toMatchObject({ state: "failed", review: null, error: { code: "reviewer_not_independent", retryable: false } });
    const g = fakes(); const app2 = mkApp(g);
    const r2 = await app2.waitForRun(app2.startRun(app2.createPackage(pkgInput()).packageId, { config: { primary: { provider: "fake", model: "m" }, reviewer: { provider: "fake", model: "m" } } }).runId);
    expect(r2.error?.code).toBe("reviewer_not_independent");
    expect(g.calls.primary + g.calls.review + g.calls.verify).toBe(0);
  });

  it("environment_unavailable fails run, no fallback, no retry, no primary/review", async () => {
    const f = fakes(); f.verifierError = new FemidaError("environment_unavailable", "no sandcovery", true);
    const app = mkApp(f);
    const r = await app.waitForRun(app.startRun(app.createPackage(pkgInput()).packageId).runId);
    expect(r).toMatchObject({ state: "failed", error: { code: "environment_unavailable", stage: "verifying", retryable: false } });
    expect(f.calls).toEqual({ verify: 1, primary: 0, review: 0 });
  });

  it("unknown verifier error => verifier_failed", async () => {
    const f = fakes(); f.verifierError = new Error("boom");
    const app = mkApp(f);
    const r = await app.waitForRun(app.startRun(app.createPackage(pkgInput()).packageId).runId);
    expect(r.error).toMatchObject({ code: "verifier_failed", stage: "verifying" });
  });

  it("startRun on unknown package throws", () => {
    expect(() => mkApp(fakes()).startRun("pkg_x")).toThrow(/does not exist/);
  });
});

describe("restart persistence", () => {
  it("history survives reopen; interrupted runs fail with retryable internal", async () => {
    const dir = mkdtempSync(join(tmpdir(), "femida-")); const path = join(dir, "d.sqlite");
    const f = fakes();
    const app = mkApp(f, path);
    const p = app.createPackage(pkgInput());
    const done = await app.waitForRun(app.startRun(p.packageId).runId);
    // simulate a crash: a run stuck in reviewing
    f.delayMs = 5000;
    const stuck = app.startRun(p.packageId);
    await new Promise((r) => setTimeout(r, 50));
    expect(app.getRun(stuck.runId)!.state).toBe("primary_evaluating");
    // reopen without closing the first handle (as after crash)
    const app2 = mkApp(fakes(), path);
    expect(app2.getPackage(p.packageId)).toEqual(p);
    const d2 = app2.getRun(done.runId)!;
    expect(d2.state).toBe("completed");
    expect(d2.report).toEqual(done.report);
    expect(d2.primary!.rawResponse).toBe("RAW-PRIMARY");
    expect(d2.events).toEqual(done.events);
    const s2 = app2.getRun(stuck.runId)!;
    expect(s2).toMatchObject({ state: "failed", error: { code: "internal", message: "interrupted by restart", retryable: true, stage: "primary_evaluating" } });
    expect(s2.events.some((e) => e.kind === "failed")).toBe(true);
    expect(app2.listRuns()).toHaveLength(2);
    await app2.close();
  });
});

describe("Store on a fresh checkout", () => {
  it("creates the parent directory of a file database", async () => {
    const { mkdtempSync, existsSync, rmSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const base = mkdtempSync(join(tmpdir(), "femida-store-"));
    const db = join(base, "nested", "dir", "x.db");
    const app = mkApp(fakes(), db);
    await app.close();
    expect(existsSync(db)).toBe(true);
    rmSync(base, { recursive: true, force: true });
  });
});
