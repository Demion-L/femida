import type { FinalReport, PackageInput, RunConfig, RunRecord, StoredPackage } from "../contracts/index.js";

export class FemidaClientError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public body?: unknown,
  ) {
    super(message);
    this.name = "FemidaClientError";
  }
}

export interface ClientOptions { baseUrl?: string; token?: string; fetch?: typeof fetch }
export type PackageSummary = { packageId: string; checksum: string; createdAt: string; previousPackageId: string | null; task: string };

export class FemidaClient {
  readonly baseUrl: string;
  private token: string | undefined;
  private fetchImpl: typeof fetch;

  constructor(opts: ClientOptions = {}) {
    this.baseUrl = (opts.baseUrl ?? "http://127.0.0.1:8787").replace(/\/+$/, "");
    this.token = opts.token || undefined;
    this.fetchImpl = opts.fetch ?? fetch;
  }

  private async raw(method: string, path: string, body?: unknown, extra: Record<string, string> = {}): Promise<Response> {
    const headers: Record<string, string> = { accept: "application/json", ...extra };
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    let res: Response;
    try {
      res = await this.fetchImpl(this.baseUrl + path, init);
    } catch (e) {
      throw new FemidaClientError(0, "network", `cannot reach ${this.baseUrl}: ${(e as Error).message}`);
    }
    if (!res.ok) {
      let parsed: unknown;
      const text = await res.text();
      try { parsed = JSON.parse(text); } catch { parsed = text; }
      const err = (parsed as { error?: { code?: string; message?: string; problems?: Array<{ path: string; message: string }> } } | null)?.error;
      let msg = err?.message ?? `HTTP ${res.status}`;
      if (err?.problems?.length) msg += ": " + err.problems.map((p) => `${p.path || "(root)"}: ${p.message}`).join("; ");
      throw new FemidaClientError(res.status, err?.code ?? "http_error", msg, parsed);
    }
    return res;
  }

  private async json<T>(method: string, path: string, body?: unknown, extra?: Record<string, string>): Promise<T> {
    return (await (await this.raw(method, path, body, extra)).json()) as T;
  }

  health() { return this.json<{ status: string; contract: string }>("GET", "/api/health"); }
  meta() { return this.json<Record<string, unknown>>("GET", "/api/meta"); }
  submitPackage(input: PackageInput | unknown) { return this.json<StoredPackage>("POST", "/api/packages", input); }
  revisePackage(id: string, input: unknown) { return this.json<StoredPackage>("POST", `/api/packages/${encodeURIComponent(id)}/revisions`, input); }
  listPackages() { return this.json<PackageSummary[]>("GET", "/api/packages"); }
  getPackage(id: string) { return this.json<StoredPackage>("GET", `/api/packages/${encodeURIComponent(id)}`); }
  startRun(packageId: string, opts: { config?: RunConfig; idempotencyKey?: string } = {}) {
    const extra: Record<string, string> = {};
    if (opts.idempotencyKey) extra["idempotency-key"] = opts.idempotencyKey;
    const body: Record<string, unknown> = {};
    if (opts.config) body.config = opts.config;
    return this.json<RunRecord>("POST", `/api/packages/${encodeURIComponent(packageId)}/runs`, body, extra);
  }
  getRun(id: string) { return this.json<RunRecord>("GET", `/api/runs/${encodeURIComponent(id)}`); }
  listRuns(packageId?: string) {
    return this.json<RunRecord[]>("GET", "/api/runs" + (packageId ? `?packageId=${encodeURIComponent(packageId)}` : ""));
  }
  getReport(runId: string) { return this.json<FinalReport>("GET", `/api/runs/${encodeURIComponent(runId)}/report`); }
  async getReportMarkdown(runId: string): Promise<string> {
    return (await this.raw("GET", `/api/runs/${encodeURIComponent(runId)}/report.md`)).text();
  }

  /** Polls until completed|failed. */
  async waitForRun(runId: string, o: { intervalMs?: number; timeoutMs?: number } = {}): Promise<RunRecord> {
    const interval = o.intervalMs ?? 1000;
    const deadline = Date.now() + (o.timeoutMs ?? 600_000);
    for (;;) {
      const run = await this.getRun(runId);
      if (run.state === "completed" || run.state === "failed") return run;
      if (Date.now() > deadline) throw new FemidaClientError(0, "timeout", `timed out waiting for run ${runId} (state ${run.state})`);
      await new Promise((r) => setTimeout(r, interval));
    }
  }
}
