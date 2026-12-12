import { describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalJson, checksumOf, PackageInvalidError } from "../../src/core/index.js";
import { fakes, mkApp, pkgInput } from "./helpers.js";

describe("canonical", () => {
  it("is key-order independent and stable", () => {
    expect(canonicalJson({ b: 1, a: { d: [2, { y: 1, x: undefined }], c: 1 } })).toBe('{"a":{"c":1,"d":[2,{"y":1}]},"b":1}');
    expect(checksumOf({ a: 1, b: 2 })).toBe(checksumOf({ b: 2, a: 1 }));
    expect(checksumOf({ a: 1 })).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("package validation", () => {
  const app = mkApp(fakes());
  const problems = (input: unknown): string[] => {
    try { app.createPackage(input); } catch (e) { expect(e).toBeInstanceOf(PackageInvalidError); expect((e as { code: string }).code).toBe("package_invalid"); return (e as PackageInvalidError).problems.map((p) => `${p.path}|${p.message}`); }
    throw new Error("expected failure");
  };
  it("accepts valid and stores checksum", () => {
    const p = app.createPackage(pkgInput());
    expect(p.packageId).toMatch(/^pkg_/);
    expect(p.checksum).toBe(checksumOf(p.content));
    expect(app.getPackage(p.packageId)).toEqual(p);
  });
  it("reports zod problems with paths", () => {
    expect(problems({ task: "" }).some((s) => s.startsWith("task|"))).toBe(true);
  });
  it("detects duplicate ids", () => {
    const i = pkgInput();
    const p = problems({ ...i, criteria: [...i.criteria, i.criteria[0]], artifacts: [...i.artifacts, i.artifacts[0]], evidence: [...i.evidence, i.evidence[0]], claims: [...i.claims, i.claims[0]] });
    for (const path of ["criteria[3].id", "artifacts[2].id", "evidence[1].id", "claims[1].id"]) expect(p.some((s) => s.startsWith(path))).toBe(true);
  });
  it("detects dangling refs and wrong roles", () => {
    const p = problems(pkgInput({
      claims: [{ id: "k1", text: "t", evidenceRefs: ["nope"] }],
      evidence: [{ id: "e1", description: "d", claimedOrigin: "human", artifactId: "ghost" }],
      verification: { scenario: "orders_cleanup_v1", sourceArtifactId: "out", cleanedArtifactId: "zzz", aggregatesArtifactId: "src" },
      previousPackageId: "pkg_missing",
    }));
    expect(p).toContain('claims[0].evidenceRefs[0]|evidence "nope" does not exist');
    expect(p.some((s) => s.startsWith("evidence[0].artifactId|"))).toBe(true);
    expect(p.some((s) => s.startsWith("verification.sourceArtifactId|") && s.includes("expected \"source_data\""))).toBe(true);
    expect(p.some((s) => s.startsWith("verification.cleanedArtifactId|") && s.includes("does not exist"))).toBe(true);
    expect(p.some((s) => s.startsWith("verification.aggregatesArtifactId|"))).toBe(true);
    expect(p.some((s) => s.startsWith("previousPackageId|"))).toBe(true);
  });
  it("requires reason for non-applicable criterion", () => {
    const i = pkgInput();
    const p = problems({ ...i, criteria: [{ ...i.criteria[2], notApplicableReason: undefined }] });
    expect(p.some((s) => s.includes("notApplicableReason"))).toBe(true);
  });
});

describe("storage", () => {
  it("packages are immutable (UPDATE/DELETE blocked)", () => {
    const dir = mkdtempSync(join(tmpdir(), "femida-"));
    const path = join(dir, "db.sqlite");
    const app = mkApp(fakes(), path);
    const p = app.createPackage(pkgInput());
    const raw = new DatabaseSync(path);
    expect(() => raw.exec(`UPDATE packages SET checksum='x' WHERE package_id='${p.packageId}'`)).toThrow(/immutable/);
    expect(() => raw.exec(`DELETE FROM packages WHERE package_id='${p.packageId}'`)).toThrow(/immutable/);
    raw.close();
  });
  it("detects checksum tampering on read", () => {
    const dir = mkdtempSync(join(tmpdir(), "femida-"));
    const path = join(dir, "db.sqlite");
    const app = mkApp(fakes(), path);
    const p = app.createPackage(pkgInput());
    const raw = new DatabaseSync(path);
    raw.exec("DROP TRIGGER packages_no_update");
    raw.exec(`UPDATE packages SET content = replace(content, 'clean orders', 'evil') WHERE package_id='${p.packageId}'`);
    raw.close();
    expect(() => app.getPackage(p.packageId)).toThrow(/checksum mismatch/);
  });
  it("revision creates a new linked package; previous untouched", () => {
    const app = mkApp(fakes());
    const a = app.createPackage(pkgInput());
    const b = app.revisePackage(a.packageId, pkgInput({ subject: "v2" }));
    expect(b.packageId).not.toBe(a.packageId);
    expect(b.previousPackageId).toBe(a.packageId);
    expect(b.content.previousPackageId).toBe(a.packageId);
    expect(app.getPackage(a.packageId)!.content.subject).toBe("agent did X");
    expect(app.listPackages().map((x) => x.packageId)).toEqual([a.packageId, b.packageId]);
    expect(() => app.revisePackage("pkg_nope", pkgInput())).toThrow(/does not exist/);
    expect(() => app.revisePackage(a.packageId, pkgInput({ previousPackageId: "other" }))).toThrow(/conflicts/);
  });
});
