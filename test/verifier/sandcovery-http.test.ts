import { describe, expect, it } from "vitest";
import { FemidaError, StoredPackageSchema } from "../../src/contracts/index.js";
import type { StoredPackage } from "../../src/contracts/index.js";
import { createVerifier } from "../../src/verifier/index.js";
import { createSandcoveryHttpProvider } from "../../src/verifier/runners/sandcovery-http.js";
import { runChecks } from "../../src/verifier/logic.js";
import { getSampleOrdersPackageInput } from "../../src/verifier/fixtures/orders.js";

// All tests here use a STUBBED fetch: they verify the REST contract/lifecycle, not real execution.
const KEY = "ak_test_SECRET_VALUE_123";
const ID = "sbx_0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";

function pkg(): StoredPackage {
  const content = getSampleOrdersPackageInput("invented");
  content.verification = { ...content.verification!, environment: "sandcovery" };
  return StoredPackageSchema.parse({ packageId: "p1", checksum: "0".repeat(64), createdAt: new Date().toISOString(), previousPackageId: null, content });
}

interface Call { method: string; path: string; headers: Record<string, string>; body?: string }
type Handler = (c: Call) => { status: number; body?: unknown } | Error;

function stub(handler: Handler) {
  const calls: Call[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    const body = init?.body instanceof Uint8Array ? new TextDecoder().decode(init.body) : (init?.body as string | undefined);
    const c: Call = { method: init?.method ?? "GET", path: u.pathname + u.search, headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)), body };
    calls.push(c);
    const r = handler(c);
    if (r instanceof Error) throw r;
    return new Response(r.body === undefined ? "" : JSON.stringify(r.body), { status: r.status });
  }) as unknown as typeof fetch;
  return { f, calls };
}

const sandbox = (status: string, extra: Record<string, unknown> = {}) => ({ id: ID, status, provider: "ec2", region: "us-east-1", vcpu: 2, memory_mib: 4096, egress: { mode: "allow_all" }, end_reason: null, ...extra });
const observationsJson = () => JSON.stringify({ observations: runChecks({ scenario: "orders_cleanup_v1", sourceArtifactId: "source", cleanedArtifactId: "cleaned" } as never, {} as never) });

function happy(over: Partial<{ execs: (cmd: string) => { exit_code: number; stdout: string; stderr?: string }; del: number; createStatus: number }> = {}): Handler {
  let polls = 0;
  return (c) => {
    if (c.method === "POST" && c.path === "/api/v1/sandboxes") return over.createStatus && over.createStatus !== 201 ? { status: over.createStatus, body: { message: "credit balance too low" } } : { status: 201, body: sandbox("creating") };
    if (c.method === "GET" && c.path === `/api/v1/sandboxes/${ID}`) return { status: 200, body: sandbox(++polls >= 2 ? "running" : "creating") };
    if (c.method === "PUT") return { status: 200, body: { name: "x" } };
    if (c.method === "POST" && c.path.endsWith("/exec")) {
      const cmd = JSON.parse(c.body!).command as string;
      const r = over.execs ? over.execs(cmd) : { exit_code: 0, stdout: "" };
      return { status: 200, body: { duration_ms: 5, stderr: "", ...r } };
    }
    if (c.method === "DELETE") return { status: over.del ?? 200, body: sandbox("destroyed") };
    return { status: 500 };
  };
}

const mk = (h: Handler, extra: Partial<Parameters<typeof createSandcoveryHttpProvider>[0]> = {}) => {
  const s = stub(h);
  const verifier = () => createVerifier({ sandboxProvider: () => createSandcoveryHttpProvider({ apiKey: KEY, fetch: s.f, sleep: async () => undefined, pollIntervalMs: 0, ...extra }) });
  return { s, verifier };
};

describe("Sandcovery REST adapter (stubbed fetch, NOT a live run)", () => {
  it("creates, waits for running, uploads, runs in a no-network container, destroys, records provenance", async () => {
    const { s, verifier } = mk(happy({ execs: (cmd) => ({ exit_code: 0, stdout: cmd.startsWith("docker run") ? observationsJson() : "" }) }));
    const res = await verifier().verify(pkg());
    expect(res.verifier.runner).toBe("sandcovery");
    expect(res.verifier.conditions).toMatchObject({ sandboxId: ID, sandboxProvider: "ec2", vmEgress: "allow_all", container: { network: "none" } });
    expect(res.cleanup).toMatchObject({ attempted: true, succeeded: true });
    const create = s.calls[0]!;
    expect(create.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(create.headers["idempotency-key"]).toBeTruthy();
    expect(JSON.parse(create.body!)).toMatchObject({ slug: "ec2/2x4", docker: true });
    expect(JSON.parse(create.body!)).not.toHaveProperty("egress"); // no unsupported claim of network deny at VM level
    const run = s.calls.map((c) => c.body ?? "").find((b) => b.includes("docker run"))!;
    expect(run).toContain("--network none");
    expect(s.calls.filter((c) => c.method === "PUT").some((c) => c.path.includes("input.json"))).toBe(true);
    expect(s.calls.filter((c) => c.method === "DELETE")).toHaveLength(1);
    expect(s.calls.at(-1)!.method).toBe("DELETE");
    expect(JSON.stringify(res)).not.toContain(KEY);
  });

  it("without a key: unavailable, no network call, no fallback", async () => {
    const s = stub(() => ({ status: 500 }));
    const err = await createVerifier({ env: {} }).verify(pkg()).catch((e) => e);
    expect(err).toBeInstanceOf(FemidaError);
    expect(err.code).toBe("environment_unavailable");
    expect(s.calls).toHaveLength(0);
  });

  it("provider refuses create (402): environment_unavailable with the reason, nothing to destroy", async () => {
    const { s, verifier } = mk(happy({ createStatus: 402 }));
    const err = await verifier().verify(pkg()).catch((e) => e);
    expect(err.code).toBe("environment_unavailable");
    expect(err.message).toMatch(/402/);
    expect(err.message).toMatch(/credit balance/);
    expect(s.calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("network error on create: unavailable, key never leaks into the message", async () => {
    const { verifier } = mk(() => new Error(`connect failed with ${KEY}`));
    const err = await verifier().verify(pkg()).catch((e) => e);
    expect(err.code).toBe("environment_unavailable");
    expect(err.message).not.toContain(KEY);
  });

  it("failure after the sandbox exists (image pull) still destroys it", async () => {
    const { s, verifier } = mk(happy({ execs: (cmd) => (cmd.startsWith("docker pull") ? { exit_code: 1, stdout: "", stderr: "denied" } : { exit_code: 0, stdout: "" }) }));
    const err = await verifier().verify(pkg()).catch((e) => e);
    expect(err.code).toBe("environment_unavailable");
    expect(err.message).toMatch(/cleanup: ok/);
    expect(s.calls.filter((c) => c.method === "DELETE")).toHaveLength(1);
  });

  it("non-zero container exit is verifier_failed, never a pass; sandbox destroyed", async () => {
    const { s, verifier } = mk(happy({ execs: (cmd) => (cmd.startsWith("docker run") ? { exit_code: 2, stdout: "", stderr: "boom" } : { exit_code: 0, stdout: "" }) }));
    const err = await verifier().verify(pkg()).catch((e) => e);
    expect(err.code).toBe("verifier_failed");
    expect(s.calls.filter((c) => c.method === "DELETE")).toHaveLength(1);
  });

  it("garbage stdout is rejected, not turned into observations", async () => {
    const { verifier } = mk(happy({ execs: (cmd) => ({ exit_code: 0, stdout: cmd.startsWith("docker run") ? "not json" : "" }) }));
    const err = await verifier().verify(pkg()).catch((e) => e);
    expect(err.code).toBe("verifier_failed");
  });

  it("failed destroy is reported honestly (TTL fallback), not hidden", async () => {
    const { s, verifier } = mk(happy({ del: 500, execs: (cmd) => ({ exit_code: 0, stdout: cmd.startsWith("docker run") ? observationsJson() : "" }) }));
    const res = await verifier().verify(pkg());
    expect(res.cleanup?.succeeded).toBe(false);
    expect(res.cleanup?.detail).toMatch(/TTL/);
    expect(s.calls.filter((c) => c.method === "DELETE")).toHaveLength(3);
  });

  it("rejects non-https base URL", () => {
    expect(() => createSandcoveryHttpProvider({ apiKey: KEY, baseUrl: "http://example.com/api/v1" })).toThrow(/https/);
  });
});

describe("sandbox TTL cap (owner test-mode limit)", () => {
  it.each([[undefined, 300], [900, 300], [10, 60], [120, 120]])("ttlSeconds=%s -> requested %s", async (ttl, want) => {
    const { s, verifier } = mk(happy({ execs: (cmd) => ({ exit_code: 0, stdout: cmd.startsWith("docker run") ? observationsJson() : "" }) }), ttl === undefined ? {} : { ttlSeconds: ttl });
    await verifier().verify(pkg());
    const create = s.calls.find((c) => c.method === "POST" && c.path === "/api/v1/sandboxes")!;
    expect(JSON.parse(create.body!).ttl_seconds).toBe(want);
  });
});
