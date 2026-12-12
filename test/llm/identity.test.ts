import { describe, expect, it } from "vitest";
import { FemidaError } from "../../src/contracts/index.js";
import { assertIndependent, checkIndependence, declaredIdentity, digestIdentity, registerAlias, reportedIdentity } from "../../src/llm/identity.js";

describe("identity", () => {
  it("collapses dated snapshots and -latest aliases", () => {
    const ids = ["claude-sonnet-4-5", "claude-sonnet-4-5-20250929", "claude-sonnet-4-5-latest", "anthropic/claude-sonnet-4-5"].map((m) => declaredIdentity("anthropic", m));
    expect(new Set(ids.map((i) => i.canonicalId)).size).toBe(1);
    expect(ids[0]!.identityBasis).toBe("alias_table");
    expect(declaredIdentity("openai", "gpt-4o-2024-08-06").canonicalId).toBe(declaredIdentity("openai", "gpt-4o").canonicalId);
    expect(declaredIdentity("openai", "gpt-4o-mini").canonicalId).not.toBe(declaredIdentity("openai", "gpt-4o").canonicalId);
    expect(declaredIdentity("anthropic", "claude-3-5-sonnet-20241022").canonicalId).toBe(declaredIdentity("anthropic", "claude-3-5-sonnet-latest").canonicalId);
  });
  it("unknown models are declared_only", () => {
    expect(declaredIdentity("openai", "my-local-model")).toMatchObject({ identityBasis: "declared_only", canonicalId: "openai:my-local-model" });
  });
  it("rejects two aliases of one model, accepts different models", () => {
    const a = declaredIdentity("anthropic", "claude-sonnet-4-5");
    const b = declaredIdentity("anthropic", "claude-sonnet-4-5-20250929");
    expect(checkIndependence(a, b).independent).toBe(false);
    expect(() => assertIndependent(a, b)).toThrowError(FemidaError);
    try { assertIndependent(a, b); } catch (e) { expect((e as FemidaError).code).toBe("reviewer_not_independent"); }
    expect(checkIndependence(a, declaredIdentity("openai", "gpt-4o")).independent).toBe(true);
  });
  it("same digest under two tags is the same model", () => {
    const a = digestIdentity("ollama", "m:latest", "sha256:ABC");
    const b = digestIdentity("ollama", "m:7b", "abc");
    expect(checkIndependence(a, b).independent).toBe(false);
  });
  it("same family different size is independent with a caveat; declared_only pair is flagged", () => {
    const a = digestIdentity("ollama", "qwen2.5-coder:7b", "aa");
    const b = digestIdentity("ollama", "qwen2.5-coder:1.5b", "bb");
    const r = checkIndependence(a, b);
    expect(r.independent).toBe(true);
    expect(r.caveats.join()).toContain("same_family");
    const d = checkIndependence(declaredIdentity("openai", "foo"), declaredIdentity("openai", "bar"));
    expect(d.independent).toBe(true);
    expect(d.caveats.join()).toContain("identity_unproven");
    expect(checkIndependence(declaredIdentity("openai", "foo"), declaredIdentity("openai", "FOO")).independent).toBe(false);
  });
  it("provider-reported name upgrades basis; digest is kept", () => {
    const d = declaredIdentity("openai", "gpt-4o");
    expect(reportedIdentity("openai", "gpt-4o", "gpt-4o-2024-08-06", d)).toMatchObject({ identityBasis: "provider_reported", canonicalId: "gpt-4o" });
    expect(reportedIdentity("openai", "x", "y", digestIdentity("ollama", "x", "aa")).identityBasis).toBe("digest");
    expect(reportedIdentity("openai", "x", undefined, d)).toBe(d);
  });
  it("alias table is extensible", () => {
    registerAlias({ pattern: /^acme-(\w+)(?:-v\d+)?$/, canonical: (m) => `acme-${m[1]}`, family: "acme" });
    expect(declaredIdentity("acme", "acme-big-v2").canonicalId).toBe(declaredIdentity("acme", "acme-big").canonicalId);
  });
});
