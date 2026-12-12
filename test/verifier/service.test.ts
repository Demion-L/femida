import { describe, expect, it } from "vitest";
import { CHECK_IDS, FemidaError, StoredPackageSchema, VerifierResultSchema } from "../../src/contracts/index.js";
import type { StoredPackage } from "../../src/contracts/index.js";
import { createVerifier } from "../../src/verifier/index.js";
import { getSampleOrdersPackageInput } from "../../src/verifier/fixtures/orders.js";
import { FakeSandboxProvider } from "./helpers.js";

function pkg(variant: Parameters<typeof getSampleOrdersPackageInput>[0], environment: "local" | "sandcovery" = "local"): StoredPackage {
  const content = getSampleOrdersPackageInput(variant);
  content.verification = { ...content.verification!, environment };
  return StoredPackageSchema.parse({ packageId: "p1", checksum: "0".repeat(64), createdAt: new Date().toISOString(), previousPackageId: null, content });
}

describe("local runner via child process", () => {
  it("produces six observations with honest conditions", async () => {
    const res = await createVerifier().verify(pkg("lossy"));
    expect(VerifierResultSchema.safeParse(res).success).toBe(true);
    expect(res.observations.map((o) => o.check)).toEqual([...CHECK_IDS]);
    expect(res.observations.find((o) => o.check === "unique_preserved")!.status).toBe("defect_found");
    expect(res.verifier).toMatchObject({ runner: "local", version: "orders_cleanup_v1/1" });
    expect(res.verifier.logicHash).toMatch(/^[0-9a-f]{64}$/);
    expect(res.verifier.conditions).toMatchObject({ kind: "local-child-process", sandbox: false });
    expect(res.cleanup).toBeUndefined();
  });
  it("kills on timeout", async () => {
    await expect(createVerifier({ local: { timeoutMs: 1 } }).verify(pkg("correct"))).rejects.toMatchObject({ code: "verifier_failed" });
  });
  it("enforces output cap", async () => {
    await expect(createVerifier({ local: { maxOutputBytes: 100 } }).verify(pkg("correct"))).rejects.toMatchObject({ code: "verifier_failed" });
  });
  it("rejects a package without verification", async () => {
    const p = pkg("correct");
    delete p.content.verification;
    await expect(createVerifier().verify(p)).rejects.toBeInstanceOf(FemidaError);
  });
});

describe("sandcovery runner", () => {
  it("is explicitly unavailable when not configured (no local fallback)", async () => {
    const err = await createVerifier({ env: {} }).verify(pkg("correct", "sandcovery")).catch((e) => e);
    expect(err).toBeInstanceOf(FemidaError);
    expect(err.code).toBe("environment_unavailable");
    expect(err.message).toMatch(/not configured/);
  });
  it("is unavailable when provider says so", async () => {
    const prov = new FakeSandboxProvider({ available: { ok: false, reason: "quota exhausted" } });
    const err = await createVerifier({ sandboxProvider: prov }).verify(pkg("correct", "sandcovery")).catch((e) => e);
    expect(err.code).toBe("environment_unavailable");
    expect(err.message).toMatch(/quota exhausted/);
    expect(prov.calls).toEqual(["available"]);
  });
  it("runs the bundle via provider and stores cleanup", async () => {
    const prov = new FakeSandboxProvider();
    const res = await createVerifier({ sandboxProvider: prov }).verify(pkg("invented", "sandcovery"));
    expect(prov.calls).toEqual(["available", "run", "cleanup"]);
    expect(res.verifier.runner).toBe("sandcovery");
    expect(res.cleanup).toEqual({ attempted: true, succeeded: true, detail: "fake sandbox destroyed" });
    expect(res.observations.find((o) => o.check === "no_unexpected_changes")!.status).toBe("defect_found");
    const local = await createVerifier().verify(pkg("invented"));
    expect(res.verifier.logicHash).toBe(local.verifier.logicHash);
    expect(res.observations).toEqual(local.observations);
  });
  it("records failed cleanup and still returns observations", async () => {
    const prov = new FakeSandboxProvider({ cleanup: { succeeded: false, detail: "sandbox leaked" } });
    const res = await createVerifier({ sandboxProvider: prov }).verify(pkg("correct", "sandcovery"));
    expect(res.cleanup).toEqual({ attempted: true, succeeded: false, detail: "sandbox leaked" });
    expect(res.observations).toHaveLength(6);
  });
  it("cleanup that throws is recorded as failed", async () => {
    const res = await createVerifier({ sandboxProvider: new FakeSandboxProvider({ cleanup: "throw" }) }).verify(pkg("correct", "sandcovery"));
    expect(res.cleanup).toMatchObject({ attempted: true, succeeded: false });
    expect(res.cleanup!.detail).toMatch(/exploded/);
  });
  it("calls cleanup even when run fails", async () => {
    const prov = new FakeSandboxProvider({ runFails: true });
    const err = await createVerifier({ sandboxProvider: prov }).verify(pkg("correct", "sandcovery")).catch((e) => e);
    expect(err.code).toBe("verifier_failed");
    expect(prov.calls).toEqual(["available", "run", "cleanup"]);
  });
});
