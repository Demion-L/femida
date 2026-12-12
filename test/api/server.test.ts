import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { FemidaError } from "../../src/contracts/index.js";
import { createServer } from "../../src/api/server.js";
import { FakeApp, samplePackage } from "./fake-app.js";

let app: FakeApp;
let srv: FastifyInstance;
beforeEach(async () => { app = new FakeApp(); srv = createServer(app, { uiDir: new URL("../../src/ui/public", import.meta.url).pathname }); await srv.ready(); });
afterEach(async () => { await srv.close(); });

async function mkPkg() {
  const r = await srv.inject({ method: "POST", url: "/api/packages", payload: samplePackage() });
  return r.json() as { packageId: string };
}

describe("packages", () => {
  it("creates, lists, gets, revises", async () => {
    const r = await srv.inject({ method: "POST", url: "/api/packages", payload: samplePackage() });
    expect(r.statusCode).toBe(201);
    const p = r.json();
    expect(p.checksum).toMatch(/^[0-9a-f]{64}$/);
    expect((await srv.inject("/api/packages")).json()).toHaveLength(1);
    expect((await srv.inject(`/api/packages/${p.packageId}`)).json().packageId).toBe(p.packageId);
    const rev = await srv.inject({ method: "POST", url: `/api/packages/${p.packageId}/revisions`, payload: samplePackage({ task: "v2" }) });
    expect(rev.statusCode).toBe(201);
    expect(rev.json().previousPackageId).toBe(p.packageId);
  });
  it("400 with precise problem list on invalid package", async () => {
    const r = await srv.inject({ method: "POST", url: "/api/packages", payload: { task: "", criteria: [{ id: "bad id" }] } });
    expect(r.statusCode).toBe(400);
    const b = r.json();
    expect(b.error.code).toBe("package_invalid");
    const paths = b.error.problems.map((p: { path: string }) => p.path);
    expect(paths).toContain("task");
    expect(paths).toContain("criteria.0.id");
    expect(paths).toContain("mode");
    expect(b.verdict).toBeUndefined();
  });
  it("maps FemidaError(package_invalid) from the app to 400", async () => {
    app.createPackage = () => { throw new FemidaError("package_invalid", "dangling evidence ref x"); };
    const r = await srv.inject({ method: "POST", url: "/api/packages", payload: samplePackage() });
    expect(r.statusCode).toBe(400);
    expect(r.json().error.message).toContain("dangling");
  });
  it("404 for unknown package and revision of unknown", async () => {
    expect((await srv.inject("/api/packages/nope")).statusCode).toBe(404);
    expect((await srv.inject({ method: "POST", url: "/api/packages/nope/revisions", payload: samplePackage() })).statusCode).toBe(404);
    expect((await srv.inject({ method: "POST", url: "/api/packages/nope/runs", payload: {} })).statusCode).toBe(404);
  });
  it("rejects malformed JSON with 400 and no internals", async () => {
    const r = await srv.inject({ method: "POST", url: "/api/packages", payload: "{oops", headers: { "content-type": "application/json" } });
    expect(r.statusCode).toBe(400);
    expect(r.json().error.code).toBe("bad_request");
  });
});

describe("runs and reports", () => {
  it("starts run 202, reads it, and serves the reports once completed", async () => {
    const p = await mkPkg();
    const r = await srv.inject({ method: "POST", url: `/api/packages/${p.packageId}/runs`, payload: {} });
    expect(r.statusCode).toBe(202);
    const run = r.json();
    expect(run.state).toBe("queued");
    const early = await srv.inject(`/api/runs/${run.runId}/report`);
    expect(early.statusCode).toBe(409);
    expect(early.json().run.state).toBe("queued");
    expect(early.json().overall).toBeUndefined();
    await app.waitForRun(run.runId);
    const full = (await srv.inject(`/api/runs/${run.runId}`)).json();
    expect(full.primary.verdicts).toHaveLength(1);
    expect(full.review.decision).toBe("confirm");
    expect((await srv.inject("/api/runs")).json()).toHaveLength(1);
    expect((await srv.inject(`/api/runs?packageId=${p.packageId}`)).json()).toHaveLength(1);
    expect((await srv.inject(`/api/runs?packageId=zzz`)).json()).toHaveLength(0);
    const rep = await srv.inject(`/api/runs/${run.runId}/report`);
    expect(rep.statusCode).toBe(200);
    expect(rep.json().overall).toBe("pass");
    const md = await srv.inject(`/api/runs/${run.runId}/report.md`);
    expect(md.headers["content-type"]).toContain("text/markdown");
    expect(md.headers["content-disposition"]).toContain("attachment");
    expect(md.body).toContain("Итоговый вердикт");
    expect(md.body).toContain("agent log"); // evidence resolved via package
    const js = await srv.inject(`/api/runs/${run.runId}/report.json`);
    expect(js.headers["content-disposition"]).toContain(".json");
    expect(JSON.parse(js.body).runId).toBe(run.runId);
  });
  it("failed run: 409 carries technical error, never a verdict", async () => {
    app.nextOutcome = "error";
    const p = await mkPkg();
    const run = (await srv.inject({ method: "POST", url: `/api/packages/${p.packageId}/runs`, payload: {} })).json();
    await app.waitForRun(run.runId);
    for (const suffix of ["report", "report.md", "report.json"]) {
      const r = await srv.inject(`/api/runs/${run.runId}/${suffix}`);
      expect(r.statusCode).toBe(409);
      expect(r.json().run.error.code).toBe("provider_unavailable");
      expect(r.json().run.state).toBe("failed");
      expect(r.json().overall).toBeUndefined();
    }
  });
  it("404 for unknown run and its reports", async () => {
    for (const u of ["/api/runs/x", "/api/runs/x/report", "/api/runs/x/report.md"]) expect((await srv.inject(u)).statusCode).toBe(404);
  });
  it("idempotency: header and body key", async () => {
    const p = await mkPkg();
    const a = await srv.inject({ method: "POST", url: `/api/packages/${p.packageId}/runs`, payload: {}, headers: { "idempotency-key": "k1" } });
    const b = await srv.inject({ method: "POST", url: `/api/packages/${p.packageId}/runs`, payload: {}, headers: { "idempotency-key": "k1" } });
    expect(a.json().runId).toBe(b.json().runId);
    expect((app.startRunCalls[0]?.opts as { idempotencyKey: string }).idempotencyKey).toBe("k1");
    const c = await srv.inject({ method: "POST", url: `/api/packages/${p.packageId}/runs`, payload: { idempotencyKey: "k2" } });
    const d = await srv.inject({ method: "POST", url: `/api/packages/${p.packageId}/runs`, payload: { idempotencyKey: "k2" } });
    expect(c.json().runId).toBe(d.json().runId);
    expect(c.json().runId).not.toBe(a.json().runId);
  });
  it("passes config through and works with no body", async () => {
    const p = await mkPkg();
    const config = { primary: { provider: "x", model: "m1" }, reviewer: { provider: "y", model: "m2" } };
    await srv.inject({ method: "POST", url: `/api/packages/${p.packageId}/runs`, payload: { config } });
    expect((app.startRunCalls[0]?.opts as { config: unknown }).config).toEqual(config);
    const r = await srv.inject({ method: "POST", url: `/api/packages/${p.packageId}/runs` });
    expect(r.statusCode).toBe(202);
  });
});

describe("error mapping", () => {
  const cases: Array<[FemidaError["code"], number]> = [
    ["package_invalid", 400], ["environment_unavailable", 503], ["verifier_failed", 500], ["provider_unavailable", 502],
    ["provider_auth_missing", 503], ["model_output_invalid", 502], ["reviewer_not_independent", 409],
    ["review_already_done", 409], ["cleanup_failed", 500], ["internal", 500],
  ];
  for (const [code, status] of cases) {
    it(`${code} -> ${status}`, async () => {
      const p = await mkPkg();
      app.throwOnStart = new FemidaError(code, "boom", true);
      const r = await srv.inject({ method: "POST", url: `/api/packages/${p.packageId}/runs`, payload: {} });
      expect(r.statusCode).toBe(status);
      expect(r.json()).toEqual({ error: { code, message: "boom", retryable: true } });
    });
  }
  it("unknown exceptions give generic 500 without leaking message", async () => {
    app.listPackages = () => { throw new Error("secret /etc/passwd"); };
    const r = await srv.inject("/api/packages");
    expect(r.statusCode).toBe(500);
    expect(r.body).not.toContain("secret");
  });
  it("body limit is about 20 MiB", async () => {
    const big = "x".repeat(21 * 1024 * 1024);
    const r = await srv.inject({ method: "POST", url: "/api/packages", payload: JSON.stringify({ big }), headers: { "content-type": "application/json" } });
    expect(r.statusCode).toBe(413);
    expect(r.json().error.code).toBe("payload_too_large");
  });
});

describe("meta, health, samples, static", () => {
  it("health and meta", async () => {
    expect((await srv.inject("/api/health")).json().status).toBe("ok");
    const m = (await srv.inject("/api/meta")).json();
    expect(m.contractVersion).toBe("femida.contracts/1");
    expect(m.scenarios).toContain("orders_cleanup_v1");
    expect(m.categories).toContain("Verified Outcome");
    expect(m.checkIds).toContain("unique_preserved");
    expect(m.environments.map((e: { id: string }) => e.id)).toEqual(["local", "sandcovery"]);
  });
  it("samples: 404 samples unavailable when the module cannot load", async () => {
    const s = createServer(app, { loadSamples: async () => { throw new Error("nope"); } });
    const r = await s.inject("/api/samples/good");
    expect(r.statusCode).toBe(404);
    expect(r.json().error.message).toBe("samples unavailable");
    await s.close();
  });
  it("samples: serves fixtures and validates the variant name", async () => {
    const s = createServer(app, { loadSamples: async () => ({ getSampleOrdersPackageInput: (v: string) => samplePackage({ task: v }) }) });
    const r = await s.inject("/api/samples/good");
    expect(r.statusCode).toBe(200);
    expect(r.json().task).toBe("good");
    expect((await s.inject("/api/samples/..%2Fx")).statusCode).toBe(404);
    await s.close();
  });
  it("serves the UI index", async () => {
    const r = await srv.inject("/");
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toContain("text/html");
  });
  it("unknown api route is JSON 404", async () => {
    const r = await srv.inject("/api/nothing");
    expect(r.statusCode).toBe(404);
    expect(r.json().error.code).toBe("not_found");
  });
});

describe("auth", () => {
  let s: FastifyInstance;
  beforeEach(() => { s = createServer(app, { apiToken: "s3cret", uiDir: new URL("../../src/ui/public", import.meta.url).pathname }); });
  afterEach(async () => { await s.close(); });
  it("health is open; api requires bearer", async () => {
    expect((await s.inject("/api/health")).statusCode).toBe(200);
    for (const h of [{}, { authorization: "Bearer wrong" }, { authorization: "s3cret" }, { authorization: "Bearer s3cret2" }]) {
      const r = await s.inject({ url: "/api/packages", headers: h });
      expect(r.statusCode).toBe(401);
      expect(r.json().error.code).toBe("unauthorized");
    }
    expect((await s.inject({ url: "/api/packages", headers: { authorization: "Bearer s3cret" } })).statusCode).toBe(200);
    expect((await s.inject({ method: "POST", url: "/api/packages", payload: samplePackage() })).statusCode).toBe(401);
    expect(app.packages.size).toBe(0);
  });
  it("static UI stays reachable without a token", async () => {
    expect((await s.inject("/")).statusCode).toBe(200);
  });
  it("meta reports authRequired", async () => {
    const r = await s.inject({ url: "/api/meta", headers: { authorization: "Bearer s3cret" } });
    expect(r.json().authRequired).toBe(true);
  });
});
