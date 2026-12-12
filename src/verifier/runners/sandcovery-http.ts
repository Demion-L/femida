import { randomUUID } from "node:crypto";
import { FemidaError } from "../../contracts/index.js";
import type { LogicBundle } from "../bundle.js";
import type { SandboxProvider, SandboxRunInput, SandboxRunResult } from "./sandcovery.js";

/**
 * Real Sandcovery adapter over the public REST API (https://www.sandcovery.com/api/v1, OpenAPI 3.1).
 * One instance = one verifier run = at most one sandbox (VM); cleanup() destroys exactly that sandbox.
 *
 * Execution model (observed working in a live environment check): the bundle and input are uploaded to the VM and run
 * inside `docker run --network none` on the VM. Honest limits:
 *  - the VM itself keeps the provider default egress (allow_all; deny_all is not available at the provider level);
 *  - only the container has no network; isolation strength is that of Docker on a provider-managed VM, not verified by FEMIDA;
 *  - the sandbox TTL is a safety net: it destroys the VM even if this process crashes before cleanup().
 * The API key is read from SANDCOVERY_API_KEY and is never logged, stored or included in errors/results.
 */
export interface SandcoveryHttpOptions {
  apiKey: string;
  baseUrl?: string;
  /** Provider/size slug. Default `ec2/2x4` (Amazon EC2, 2 vCPU / 4 GiB). */
  slug?: string;
  /** Container image with Node >= 24. */
  image?: string;
  /** Sandbox TTL (safety net), seconds, clamped to 60..300 (owner-set test-mode cap). */
  ttlSeconds?: number;
  /** Max time for the container run, seconds. */
  runTimeoutSeconds?: number;
  /** How long to wait for the sandbox to become running, ms. */
  readyTimeoutMs?: number;
  /** Per HTTP request timeout, ms. */
  requestTimeoutMs?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  pollIntervalMs?: number;
}

const DEFAULT_BASE = "https://www.sandcovery.com/api/v1";
const SANDBOX_ID = /^sbx_[A-Za-z0-9_-]+$/;

interface ApiResult { status: number; body: unknown; text: string }

export function createSandcoveryHttpProvider(opts: SandcoveryHttpOptions): SandboxProvider {
  const baseUrl = (opts.baseUrl ?? DEFAULT_BASE).replace(/\/+$/, "");
  assertSafeBase(baseUrl);
  const slug = opts.slug ?? "ec2/2x4";
  const image = opts.image ?? "node:24-alpine";
  const ttlSeconds = Math.min(300, Math.max(60, opts.ttlSeconds ?? 300));
  const runTimeoutSeconds = Math.max(5, opts.runTimeoutSeconds ?? 60);
  const readyTimeoutMs = opts.readyTimeoutMs ?? 120_000;
  const requestTimeoutMs = opts.requestTimeoutMs ?? 30_000;
  const doFetch = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const pollMs = opts.pollIntervalMs ?? 1500;
  if (!/^[A-Za-z0-9][A-Za-z0-9._/:-]*$/.test(image)) throw new FemidaError("environment_unavailable", "invalid Sandcovery image name");
  const secret = opts.apiKey;
  const scrub = (s: string) => (secret ? s.split(secret).join("[redacted]") : s);

  let sandboxId: string | undefined;
  let created = false;
  let destroyed = false;

  async function api(method: string, path: string, init: { json?: unknown; body?: Uint8Array; headers?: Record<string, string> } = {}): Promise<ApiResult> {
    const headers: Record<string, string> = { authorization: `Bearer ${secret}`, accept: "application/json", ...init.headers };
    let body: BodyInit | undefined;
    if (init.json !== undefined) { headers["content-type"] = "application/json"; body = JSON.stringify(init.json); }
    else if (init.body) { headers["content-type"] = "application/octet-stream"; body = init.body as unknown as BodyInit; }
    let res: Response;
    try {
      res = await doFetch(`${baseUrl}${path}`, { method, headers, body, redirect: "error", signal: AbortSignal.timeout(requestTimeoutMs) });
    } catch (e) {
      throw new FemidaError("environment_unavailable", `Sandcovery ${method} ${pathLabel(path)} failed: ${scrub(e instanceof Error ? e.message : String(e))}`, true);
    }
    const text = await res.text().catch(() => "");
    let parsed: unknown = undefined;
    try { parsed = text ? JSON.parse(text) : undefined; } catch { /* non-JSON body */ }
    return { status: res.status, body: parsed, text };
  }

  function fail(what: string, r: ApiResult): FemidaError {
    const msg = (r.body as { message?: unknown } | undefined)?.message;
    const reason = typeof msg === "string" ? msg : r.text.slice(0, 200);
    const retryable = r.status === 429 || r.status >= 500;
    return new FemidaError("environment_unavailable", scrub(`Sandcovery ${what} refused: HTTP ${r.status}${reason ? ` - ${reason.slice(0, 300)}` : ""}`), retryable);
  }

  async function exec(id: string, command: string, timeoutSeconds: number): Promise<{ stdout: string; stderr: string; exitCode: number; durationMs: number }> {
    const r = await api("POST", `/sandboxes/${encodeURIComponent(id)}/exec`, { json: { command, timeout_seconds: timeoutSeconds } });
    if (r.status !== 200) throw fail("exec", r);
    const b = r.body as { stdout?: unknown; stderr?: unknown; exit_code?: unknown; duration_ms?: unknown } | undefined;
    if (!b || typeof b.stdout !== "string" || typeof b.exit_code !== "number") throw new FemidaError("environment_unavailable", "Sandcovery exec returned an unexpected response shape");
    return { stdout: b.stdout, stderr: typeof b.stderr === "string" ? b.stderr : "", exitCode: b.exit_code, durationMs: typeof b.duration_ms === "number" ? b.duration_ms : 0 };
  }

  async function upload(id: string, path: string, content: string): Promise<void> {
    const r = await api("PUT", `/sandboxes/${encodeURIComponent(id)}/files/content?path=${encodeURIComponent(path)}`, { body: new TextEncoder().encode(content) });
    if (r.status !== 200) throw fail("file upload", r);
  }

  return {
    name: "sandcovery-rest",

    async available() {
      if (!secret) return { ok: false, reason: "SANDCOVERY_API_KEY is not set" };
      return { ok: true };
    },

    async run(bundle: LogicBundle, input: SandboxRunInput): Promise<SandboxRunResult> {
      const cr = await api("POST", "/sandboxes", {
        json: { slug, docker: true, ttl_seconds: ttlSeconds },
        headers: { "idempotency-key": randomUUID() },
      });
      if (cr.status !== 201 && cr.status !== 200) throw fail("sandbox create", cr);
      const id = (cr.body as { id?: unknown } | undefined)?.id;
      if (typeof id !== "string" || !SANDBOX_ID.test(id)) throw new FemidaError("environment_unavailable", "Sandcovery create returned no valid sandbox id");
      sandboxId = id;
      created = true;

      // wait until running
      let info = cr.body as Record<string, unknown>;
      const deadline = Date.now() + readyTimeoutMs;
      while (info.status !== "running") {
        if (info.status === "failed" || info.status === "destroyed" || info.status === "destroying") {
          throw new FemidaError("environment_unavailable", `Sandcovery sandbox ended before becoming ready (status=${String(info.status)}, reason=${String(info.end_reason ?? "unknown")})`, true);
        }
        if (Date.now() > deadline) throw new FemidaError("environment_unavailable", `Sandcovery sandbox not running after ${readyTimeoutMs}ms (status=${String(info.status)})`, true);
        await sleep(pollMs);
        const g = await api("GET", `/sandboxes/${encodeURIComponent(id)}`);
        if (g.status !== 200 || typeof g.body !== "object" || g.body === null) throw fail("sandbox status", g);
        info = g.body as Record<string, unknown>;
      }

      const dir = `/tmp/femida-${randomUUID()}`;
      const files: Record<string, string> = { "package.json": '{"type":"module"}', ...bundle.files, "input.json": input.stdin };
      const dirs = new Set<string>([dir]);
      for (const rel of Object.keys(files)) {
        if (!/^[A-Za-z0-9._/-]+$/.test(rel) || rel.split("/").includes("..")) throw new FemidaError("verifier_failed", "bundle contains an unsafe file path");
        const slash = rel.lastIndexOf("/");
        if (slash > 0) dirs.add(`${dir}/${rel.slice(0, slash)}`);
      }
      const mk = await exec(id, `mkdir -p ${[...dirs].map((d) => `'${d}'`).join(" ")}`, 30);
      if (mk.exitCode !== 0) throw new FemidaError("environment_unavailable", `Sandcovery sandbox could not prepare a work directory (exit ${mk.exitCode})`);
      for (const [rel, content] of Object.entries(files)) await upload(id, `${dir}/${rel}`, content);

      const pull = await exec(id, `docker pull -q ${image}`, 120);
      if (pull.exitCode !== 0) throw new FemidaError("environment_unavailable", `Sandcovery sandbox could not pull image ${image} (exit ${pull.exitCode}): ${scrub(pull.stderr).slice(0, 300)}`, true);

      const run = await exec(
        id,
        `docker run --rm -i --network none --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 128 --memory 1g ` +
        `-v '${dir}':/w:ro -w /w ${image} node /w/${bundle.entry} < '${dir}/input.json'`,
        runTimeoutSeconds,
      );
      return {
        stdout: run.stdout,
        stderr: run.stderr.slice(0, 2000),
        exitCode: run.exitCode,
        conditions: {
          sandboxId: id,
          slug,
          sandboxProvider: typeof info.provider === "string" ? info.provider : null,
          region: typeof info.region === "string" ? info.region : null,
          vcpu: typeof info.vcpu === "number" ? info.vcpu : null,
          memoryMib: typeof info.memory_mib === "number" ? info.memory_mib : null,
          vmEgress: (info.egress as { mode?: unknown } | undefined)?.mode ?? "unknown (provider default; deny_all is not available at provider level)",
          container: { image, network: "none", readOnly: true, capDropAll: true, noNewPrivileges: true, pidsLimit: 128, memory: "1g", hostMounts: "work dir read-only" },
          execDurationMs: run.durationMs,
          sandboxTtlSeconds: ttlSeconds,
          note: "Container has no network, but the VM keeps provider-default egress; isolation strength is Docker on a provider-managed VM and is not independently verified by FEMIDA.",
        },
      };
    },

    async cleanup() {
      if (!created || !sandboxId) return { succeeded: true, detail: "no sandbox was created" };
      if (destroyed) return { succeeded: true, detail: `sandbox ${sandboxId} already destroyed` };
      let last = "";
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const r = await api("DELETE", `/sandboxes/${encodeURIComponent(sandboxId)}`);
          if (r.status === 200 || r.status === 404) {
            destroyed = true;
            return { succeeded: true, detail: `sandbox ${sandboxId} destroyed (HTTP ${r.status}, attempt ${attempt})` };
          }
          last = `HTTP ${r.status}`;
        } catch (e) {
          last = e instanceof Error ? e.message : String(e);
        }
        if (attempt < 3) await sleep(1000 * attempt);
      }
      return { succeeded: false, detail: `FAILED to destroy sandbox ${sandboxId} (${scrub(last)}); it will still be destroyed by its TTL (${ttlSeconds}s) and may incur provider cost until then` };
    },
  };
}

function pathLabel(path: string): string {
  return path.replace(/sbx_[A-Za-z0-9_-]+/g, "{id}").replace(/\?.*$/, "");
}

function assertSafeBase(url: string): void {
  let u: URL;
  try { u = new URL(url); } catch { throw new FemidaError("environment_unavailable", "invalid SANDCOVERY_BASE_URL"); }
  const loopback = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && loopback)) throw new FemidaError("environment_unavailable", "SANDCOVERY_BASE_URL must be https");
}
