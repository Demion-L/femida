import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { createServer } from "../../src/api/server.js";
import { FemidaClient, FemidaClientError } from "../../src/api/client.js";
import { runCli } from "../../src/cli.js";
import { FakeApp, samplePackage } from "./fake-app.js";

let app: FakeApp;
let srv: FastifyInstance;
let url: string;
let dir: string;
const TOKEN = "tok-123";

beforeAll(async () => {
  app = new FakeApp();
  srv = createServer(app, { apiToken: TOKEN });
  await srv.listen({ port: 0, host: "127.0.0.1" });
  url = `http://127.0.0.1:${(srv.server.address() as AddressInfo).port}`;
  dir = mkdtempSync(join(tmpdir(), "femida-cli-"));
  writeFileSync(join(dir, "pkg.json"), JSON.stringify(samplePackage()));
  writeFileSync(join(dir, "bad.json"), JSON.stringify({ task: "" }));
});
afterAll(async () => { await srv.close(); });

function cli(args: string[], token: string | undefined = TOKEN) {
  const out: string[] = []; const err: string[] = [];
  const env: Record<string, string | undefined> = { FEMIDA_URL: url, FEMIDA_TOKEN: token };
  return runCli(args, env, { out: (s) => out.push(s), err: (s) => err.push(s) }).then((code) => ({ code, out: out.join("\n"), err: err.join("\n") }));
}

describe("FemidaClient", () => {
  it("round-trips against a real server and sends the token", async () => {
    const c = new FemidaClient({ baseUrl: url, token: TOKEN });
    expect((await c.health()).status).toBe("ok");
    const p = await c.submitPackage(samplePackage());
    const run = await c.startRun(p.packageId, { idempotencyKey: "abc" });
    const again = await c.startRun(p.packageId, { idempotencyKey: "abc" });
    expect(again.runId).toBe(run.runId);
    const done = await c.waitForRun(run.runId, { intervalMs: 5, timeoutMs: 5000 });
    expect(done.state).toBe("completed");
    expect((await c.getReport(run.runId)).overall).toBe("pass");
    expect(await c.getReportMarkdown(run.runId)).toContain("Итоговый вердикт");
    expect((await c.listRuns()).length).toBeGreaterThan(0);
    expect((await c.listPackages()).length).toBeGreaterThan(0);
  });
  it("raises typed errors incl. problem list, 401 and network failure", async () => {
    const c = new FemidaClient({ baseUrl: url, token: TOKEN });
    await expect(c.submitPackage({ task: "" })).rejects.toMatchObject({ status: 400, code: "package_invalid", message: expect.stringContaining("task") });
    await expect(new FemidaClient({ baseUrl: url }).listPackages()).rejects.toMatchObject({ status: 401, code: "unauthorized" });
    await expect(new FemidaClient({ baseUrl: "http://127.0.0.1:1" }).health()).rejects.toBeInstanceOf(FemidaClientError);
  });
});

describe("CLI exit codes", () => {
  it("submit -> run --wait pass => 0", async () => {
    app.nextOutcome = "pass";
    const s = await cli(["submit", join(dir, "pkg.json")]);
    expect(s.code).toBe(0);
    const id = s.out.trim();
    const r = await cli(["run", id, "--wait"]);
    expect(r.code).toBe(0);
    const runId = r.out.trim();
    const st = await cli(["status", runId]);
    expect(st.code).toBe(0);
    expect(st.out).toContain("overall pass");
    const md = await cli(["report", runId]);
    expect(md.code).toBe(0);
    expect(md.out).toContain("Итоговый вердикт");
    const js = await cli(["report", runId, "--format", "json"]);
    expect(JSON.parse(js.out).overall).toBe("pass");
    const l = await cli(["list"]);
    expect(l.out).toContain(runId);
    expect((await cli(["list", "--packages"])).out).toContain(id);
  });
  it("overall fail => 1", async () => {
    app.nextOutcome = "fail";
    const id = (await cli(["submit", join(dir, "pkg.json")])).out.trim();
    const r = await cli(["run", id, "--wait"]);
    expect(r.code).toBe(1);
  });
  it("insufficient/conflict => 3", async () => {
    app.nextOutcome = "pass";
    const id = (await cli(["submit", join(dir, "pkg.json")])).out.trim();
    const runId = (await cli(["run", id])).out.trim();
    await app.waitForRun(runId);
    app.getRun(runId)!.report!.overall = "insufficient_evidence";
    expect((await cli(["status", runId])).code).toBe(3);
    app.getRun(runId)!.report!.overall = "unresolved_conflict";
    expect((await cli(["report", runId, "--format", "json"])).code).toBe(3);
  });
  it("technical failure => 2 and clearly labelled", async () => {
    app.nextOutcome = "error";
    const id = (await cli(["submit", join(dir, "pkg.json")])).out.trim();
    const r = await cli(["run", id, "--wait"]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("technical error [provider_unavailable]");
    const rep = await cli(["report", r.out.trim()]);
    expect(rep.code).toBe(2);
    expect(rep.err).toContain("report_not_available");
  });
  it("invalid package / bad token / unknown command / missing args => 2", async () => {
    const bad = await cli(["submit", join(dir, "bad.json")]);
    expect(bad.code).toBe(2);
    expect(bad.err).toContain("task");
    expect((await cli(["list"], "wrong")).code).toBe(2);
    expect((await cli(["frobnicate"])).code).toBe(2);
    expect((await cli(["status"])).code).toBe(2);
    expect((await cli(["submit", join(dir, "nonexistent.json")])).code).toBe(2);
    expect((await cli(["report", "x", "--format", "pdf"])).code).toBe(2);
  });
});
