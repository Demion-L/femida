import { createHash, timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import Fastify, { type FastifyInstance, type FastifyReply } from "fastify";
import fastifyStatic from "@fastify/static";
import {
  CATEGORIES, CHECK_IDS, CONTRACT_VERSION, FemidaError, PackageInputSchema, RUN_STATES,
  type FemidaApp, type RunConfig,
} from "../contracts/index.js";
import { z } from "zod";
import { mapError, zodProblems } from "./errors.js";
import { renderReportMarkdown } from "../report/markdown.js";

export interface ServerOptions {
  apiToken?: string;
  uiDir?: string;
  /** Informational only (shown in /api/meta). */
  defaultModels?: { primary?: { provider: string; model: string }; reviewer?: { provider: string; model: string } };
  /** Override for tests; defaults to lazily importing ../verifier/fixtures/index.js. */
  loadSamples?: () => Promise<{ getSampleOrdersPackageInput(variant: string): unknown }>;
  logger?: boolean;
  /** Max mutating (POST) API requests per client IP per minute. 0/undefined = unlimited. */
  rateLimitPerMinute?: number;
  /** Informational: "demo" (rule-based evaluators, not LLMs) or "real". Shown in /api/meta. */
  mode?: "demo" | "real";
}

const ModelRefStrict = z.object({ provider: z.string().regex(/^[a-z0-9_-]{1,32}$/), model: z.string().regex(/^[A-Za-z0-9._:\/@-]{1,100}$/) }).strict();
const RunConfigStrict = z.object({ primary: ModelRefStrict, reviewer: ModelRefStrict }).strict();
const BODY_LIMIT = 20 * 1024 * 1024;
const SAMPLE_VARIANT = /^[A-Za-z0-9_-]{1,40}$/;

function digest(s: string): Buffer {
  return createHash("sha256").update(s).digest();
}
function tokenOk(provided: string, expected: string): boolean {
  return timingSafeEqual(digest(provided), digest(expected));
}

async function defaultLoadSamples() {
  const spec = "../verifier/fixtures/index.js";
  return (await import(spec)) as { getSampleOrdersPackageInput(variant: string): unknown };
}

export function createServer(app: FemidaApp, opts: ServerOptions = {}): FastifyInstance {
  const server = Fastify({ bodyLimit: BODY_LIMIT, logger: opts.logger ?? false });

  // ── error mapping (technical errors never share a shape with verdicts) ──
  server.setErrorHandler((err, _req, reply) => {
    const m = mapError(err);
    if (m.status >= 500) server.log.error({ code: m.body.error.code }, "request failed");
    void reply.status(m.status).send(m.body);
  });
  server.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith("/api/")) {
      void reply.status(404).send({ error: { code: "not_found", message: "route not found", retryable: false } });
    } else {
      void reply.status(404).type("text/plain").send("Not found");
    }
  });

  server.addHook("onSend", async (req, reply) => {
    reply.header("x-content-type-options", "nosniff");
    if (!req.url.startsWith("/api/")) {
      reply.header("content-security-policy", "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    }
  });

  // Percent-encoded paths could address /api/* while evading prefix-based hooks (e.g. /%61pi/...). No legitimate route needs them.
  server.addHook("onRequest", async (req, reply) => {
    if ((req.url.split("?")[0] ?? "").includes("%")) {
      return reply.status(400).send({ error: { code: "bad_request", message: "percent-encoded paths are not accepted", retryable: false } });
    }
    return;
  });

  // ── per-IP rate limit on mutating requests (public-deployment protection) ──
  if (opts.rateLimitPerMinute && opts.rateLimitPerMinute > 0) {
    const limit = opts.rateLimitPerMinute;
    const hits = new Map<string, { start: number; n: number }>();
    server.addHook("onRequest", async (req, reply) => {
      if (req.method !== "POST" || !req.url.startsWith("/api/")) return;
      const now = Date.now();
      if (hits.size > 10_000) for (const [k, v] of hits) if (now - v.start > 60_000) hits.delete(k);
      const h = hits.get(req.ip);
      if (!h || now - h.start >= 60_000) { hits.set(req.ip, { start: now, n: 1 }); return; }
      if (++h.n > limit) {
        reply.header("retry-after", String(Math.max(1, Math.ceil((60_000 - (now - h.start)) / 1000))));
        return reply.status(429).send({ error: { code: "rate_limited", message: `more than ${limit} write requests per minute from this client`, retryable: true } });
      }
      return;
    });
  }

  // ── optional bearer auth ──
  if (opts.apiToken) {
    const expected = opts.apiToken;
    server.addHook("onRequest", async (req, reply) => {
      const path = req.url.split("?")[0] ?? "";
      if (!path.startsWith("/api/") || path === "/api/health") return;
      const h = req.headers.authorization ?? "";
      const m = /^Bearer (.+)$/.exec(h);
      if (!m || !tokenOk(m[1] as string, expected)) {
        reply.header("www-authenticate", 'Bearer realm="femida"');
        return reply.status(401).send({ error: { code: "unauthorized", message: "valid bearer token required", retryable: false } });
      }
      return;
    });
  }

  const notFound = (reply: FastifyReply, what: string) =>
    reply.status(404).send({ error: { code: "not_found", message: `${what} not found`, retryable: false } });

  /** Pre-validate for a precise problem list; the original body is then passed to the app. */
  const prevalidate = (body: unknown, reply: FastifyReply): boolean => {
    const r = PackageInputSchema.safeParse(body);
    if (!r.success) {
      void reply.status(400).send({ error: { code: "package_invalid", message: "package validation failed", retryable: false, problems: zodProblems(r.error) } });
      return false;
    }
    return true;
  };

  server.get("/api/health", async () => ({ status: "ok", contract: CONTRACT_VERSION }));

  server.get("/api/meta", async () => ({
    contractVersion: CONTRACT_VERSION,
    scenarios: ["orders_cleanup_v1"],
    categories: CATEGORIES,
    checkIds: CHECK_IDS,
    environments: [
      { id: "local", note: "trusted FEMIDA logic in a child process; NOT a sandbox" },
      { id: "sandcovery", note: "isolated execution; unavailable => run fails, never falls back to local" },
    ],
    modes: ["pre_execution", "post_execution"],
    runStates: RUN_STATES,
    artifactRoles: ["source_data", "cleaned_result", "aggregates", "rejected_report", "other"],
    claimedOrigins: ["agent_report", "human", "third_party", "tool_output", "unspecified"],
    authRequired: Boolean(opts.apiToken),
    defaultModels: opts.defaultModels ?? null,
    mode: opts.mode ?? null,
    modeNote: opts.mode === "demo" ? "DEMO: evaluators are deterministic rule engines, not LLMs" : null,
  }));

  server.get<{ Params: { variant: string } }>("/api/samples/:variant", async (req, reply) => {
    const variant = req.params.variant;
    if (!SAMPLE_VARIANT.test(variant)) return notFound(reply, "sample");
    let mod: { getSampleOrdersPackageInput(v: string): unknown };
    try {
      mod = await (opts.loadSamples ?? defaultLoadSamples)();
      if (typeof mod.getSampleOrdersPackageInput !== "function") throw new Error("no export");
    } catch {
      return reply.status(404).send({ error: { code: "samples_unavailable", message: "samples unavailable", retryable: false } });
    }
    try {
      return mod.getSampleOrdersPackageInput(variant);
    } catch {
      return notFound(reply, "sample");
    }
  });

  // ── packages ──
  server.post("/api/packages", async (req, reply) => {
    if (!prevalidate(req.body, reply)) return reply;
    return reply.status(201).send(app.createPackage(req.body));
  });
  server.get("/api/packages", async () => app.listPackages());
  server.get<{ Params: { id: string } }>("/api/packages/:id", async (req, reply) => {
    const p = app.getPackage(req.params.id);
    return p ?? notFound(reply, "package");
  });
  server.post<{ Params: { id: string } }>("/api/packages/:id/revisions", async (req, reply) => {
    if (!app.getPackage(req.params.id)) return notFound(reply, "package");
    if (!prevalidate(req.body, reply)) return reply;
    return reply.status(201).send(app.revisePackage(req.params.id, req.body));
  });

  // ── runs ──
  server.post<{ Params: { id: string }; Body: { config?: RunConfig; idempotencyKey?: string } | null }>(
    "/api/packages/:id/runs",
    async (req, reply) => {
      if (!app.getPackage(req.params.id)) return notFound(reply, "package");
      const body = (req.body ?? {}) as { config?: RunConfig; idempotencyKey?: unknown };
      if (typeof body !== "object" || Array.isArray(body)) throw new FemidaError("package_invalid", "body must be an object");
      if (body.config !== undefined) {
        const c = RunConfigStrict.safeParse(body.config);
        if (!c.success) return reply.status(400).send({ error: { code: "package_invalid", message: "invalid run config", retryable: false, problems: zodProblems(c.error) } });
      }
      if (body.idempotencyKey !== undefined && (typeof body.idempotencyKey !== "string" || body.idempotencyKey.length > 200)) {
        return reply.status(400).send({ error: { code: "package_invalid", message: "idempotencyKey must be a string of at most 200 characters", retryable: false } });
      }
      const hdr = req.headers["idempotency-key"];
      const headerKey = Array.isArray(hdr) ? hdr[0] : hdr;
      const bodyKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey : undefined;
      const key = bodyKey ?? (headerKey && headerKey.length <= 200 ? headerKey : undefined);
      const startOpts: { config?: RunConfig; idempotencyKey?: string } = {};
      if (body.config) startOpts.config = body.config;
      if (key) startOpts.idempotencyKey = key;
      return reply.status(202).send(app.startRun(req.params.id, startOpts));
    },
  );
  server.get<{ Querystring: { packageId?: string } }>("/api/runs", async (req) =>
    app.listRuns(req.query.packageId ? { packageId: req.query.packageId } : undefined));
  server.get<{ Params: { id: string } }>("/api/runs/:id", async (req, reply) => {
    const r = app.getRun(req.params.id);
    return r ?? notFound(reply, "run");
  });

  /** Returns the final report or sends the 409/404 response itself. */
  const completedReport = (runId: string, reply: FastifyReply) => {
    const run = app.getRun(runId);
    if (!run) { void notFound(reply, "run"); return null; }
    const report = run.state === "completed" ? (run.report ?? app.getReport(runId)) : null;
    if (!report) {
      void reply.status(409).send({
        error: { code: "report_not_available", message: `run is ${run.state}; no final report`, retryable: run.state !== "failed" },
        run: { runId: run.runId, state: run.state, error: run.error },
      });
      return null;
    }
    return { run, report };
  };

  server.get<{ Params: { id: string } }>("/api/runs/:id/report", async (req, reply) => {
    const r = completedReport(req.params.id, reply);
    return r ? r.report : reply;
  });
  server.get<{ Params: { id: string } }>("/api/runs/:id/report.md", async (req, reply) => {
    const r = completedReport(req.params.id, reply);
    if (!r) return reply;
    const md = renderReportMarkdown(r.run, app.getPackage(r.run.packageId));
    return reply.header("content-disposition", `attachment; filename="femida-report-${r.run.runId.replace(/[^A-Za-z0-9._-]/g, "_")}.md"`)
      .type("text/markdown; charset=utf-8").send(md);
  });
  server.get<{ Params: { id: string } }>("/api/runs/:id/report.json", async (req, reply) => {
    const r = completedReport(req.params.id, reply);
    if (!r) return reply;
    return reply.header("content-disposition", `attachment; filename="femida-report-${r.run.runId.replace(/[^A-Za-z0-9._-]/g, "_")}.json"`)
      .type("application/json; charset=utf-8").send(JSON.stringify(r.report, null, 2));
  });

  // ── static UI ──
  const uiDir = opts.uiDir ?? resolve(dirname(fileURLToPath(import.meta.url)), "../ui/public");
  void server.register(fastifyStatic, { root: uiDir, index: ["index.html"] });

  return server;
}
