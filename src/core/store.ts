import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  FemidaError, PackageInputSchema, PrimaryResultSchema, ReviewResultSchema, VerifierResultSchema, FinalReportSchema,
  RunErrorSchema, type FinalReport, type PackageInput, type PrimaryResult, type ReviewResult, type RunError,
  type RunRecord, type RunState, type StoredPackage, type VerifierResult,
} from "../contracts/index.js";
import { canonicalJson, checksumOf, newId } from "./canonical.js";

export class IntegrityError extends FemidaError {
  constructor(message: string) { super("internal", `integrity failure: ${message}`, false); this.name = "IntegrityError"; }
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS packages(
  package_id TEXT PRIMARY KEY, checksum TEXT NOT NULL, created_at TEXT NOT NULL,
  previous_package_id TEXT REFERENCES packages(package_id), content TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS packages_no_update BEFORE UPDATE ON packages BEGIN SELECT RAISE(ABORT, 'packages are immutable'); END;
CREATE TRIGGER IF NOT EXISTS packages_no_delete BEFORE DELETE ON packages BEGIN SELECT RAISE(ABORT, 'packages are immutable'); END;
CREATE TABLE IF NOT EXISTS runs(
  run_id TEXT PRIMARY KEY, package_id TEXT NOT NULL REFERENCES packages(package_id), package_checksum TEXT NOT NULL,
  state TEXT NOT NULL, error_json TEXT, config_json TEXT NOT NULL, idempotency_key TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS runs_idem ON runs(package_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS runs_pkg ON runs(package_id);
CREATE TABLE IF NOT EXISTS run_events(
  seq INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL REFERENCES runs(run_id),
  at TEXT NOT NULL, kind TEXT NOT NULL, detail_json TEXT);
CREATE INDEX IF NOT EXISTS run_events_run ON run_events(run_id, seq);
CREATE TRIGGER IF NOT EXISTS run_events_no_update BEFORE UPDATE ON run_events BEGIN SELECT RAISE(ABORT, 'run_events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS run_events_no_delete BEFORE DELETE ON run_events BEGIN SELECT RAISE(ABORT, 'run_events are append-only'); END;
CREATE TABLE IF NOT EXISTS verifier_results(run_id TEXT PRIMARY KEY REFERENCES runs(run_id), result_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS primary_raw(run_id TEXT PRIMARY KEY REFERENCES runs(run_id), raw_response TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS primary_results(run_id TEXT PRIMARY KEY REFERENCES runs(run_id), result_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS review_raw(run_id TEXT PRIMARY KEY REFERENCES runs(run_id), raw_response TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS review_results(run_id TEXT PRIMARY KEY REFERENCES runs(run_id), result_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS final_reports(run_id TEXT PRIMARY KEY REFERENCES runs(run_id), report_json TEXT NOT NULL);
`;

type Row = Record<string, unknown>;
const TERMINAL: RunState[] = ["completed", "failed"];

export class Store {
  private db: DatabaseSync;
  constructor(path: string) {
    // a fresh checkout has no data/ directory (git-ignored): create it for file databases
    if (path !== ":memory:" && !path.startsWith("file:")) mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
    this.db.exec(SCHEMA);
  }
  close(): void { this.db.close(); }

  tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try { const r = fn(); this.db.exec("COMMIT"); return r; } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }
  private get(sql: string, ...p: (string | number | null)[]): Row | undefined { return this.db.prepare(sql).get(...p) as Row | undefined; }
  private all(sql: string, ...p: (string | number | null)[]): Row[] { return this.db.prepare(sql).all(...p) as Row[]; }
  private run(sql: string, ...p: (string | number | null)[]): void { this.db.prepare(sql).run(...p); }

  // ───── packages ─────
  packageExists(id: string): boolean { return !!this.get("SELECT 1 AS x FROM packages WHERE package_id=?", id); }

  insertPackage(content: PackageInput): StoredPackage {
    const packageId = newId("pkg");
    const createdAt = new Date().toISOString();
    const checksum = checksumOf(content);
    this.run("INSERT INTO packages(package_id,checksum,created_at,previous_package_id,content) VALUES(?,?,?,?,?)",
      packageId, checksum, createdAt, content.previousPackageId ?? null, canonicalJson(content));
    return { packageId, checksum, createdAt, previousPackageId: content.previousPackageId ?? null, content };
  }

  getPackage(id: string): StoredPackage | null {
    const r = this.get("SELECT * FROM packages WHERE package_id=?", id);
    if (!r) return null;
    const text = String(r.content);
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { throw new IntegrityError(`package ${id} content is not valid JSON`); }
    const actual = checksumOf(raw);
    if (actual !== r.checksum) throw new IntegrityError(`package ${id} checksum mismatch (stored ${String(r.checksum)}, actual ${actual})`);
    const content = PackageInputSchema.safeParse(raw);
    if (!content.success) throw new IntegrityError(`package ${id} content no longer matches schema`);
    return { packageId: id, checksum: actual, createdAt: String(r.created_at),
      previousPackageId: (r.previous_package_id as string | null) ?? null, content: content.data };
  }

  listPackages(): Array<{ packageId: string; checksum: string; createdAt: string; previousPackageId: string | null; task: string }> {
    return this.all("SELECT package_id,checksum,created_at,previous_package_id,json_extract(content,'$.task') AS task FROM packages ORDER BY created_at, rowid")
      .map((r) => ({ packageId: String(r.package_id), checksum: String(r.checksum), createdAt: String(r.created_at),
        previousPackageId: (r.previous_package_id as string | null) ?? null, task: String(r.task) }));
  }

  // ───── runs ─────
  findRunByKey(packageId: string, key: string): string | null {
    const r = this.get("SELECT run_id FROM runs WHERE package_id=? AND idempotency_key=?", packageId, key);
    return r ? String(r.run_id) : null;
  }

  createRun(pkg: StoredPackage, config: RunRecord["config"], key?: string): string {
    const runId = newId("run");
    const now = new Date().toISOString();
    this.tx(() => {
      this.run("INSERT INTO runs(run_id,package_id,package_checksum,state,error_json,config_json,idempotency_key,created_at,updated_at) VALUES(?,?,?,?,NULL,?,?,?,?)",
        runId, pkg.packageId, pkg.checksum, "queued", JSON.stringify(config), key ?? null, now, now);
      this.event(runId, "run_created", { idempotencyKey: key ?? null });
    });
    return runId;
  }

  event(runId: string, kind: string, detail?: unknown): void {
    this.run("INSERT INTO run_events(run_id,at,kind,detail_json) VALUES(?,?,?,?)", runId, new Date().toISOString(), kind,
      detail === undefined ? null : JSON.stringify(detail));
  }

  setState(runId: string, state: RunState): void {
    this.tx(() => {
      const cur = this.get("SELECT state FROM runs WHERE run_id=?", runId);
      if (!cur) throw new Error(`unknown run ${runId}`);
      if (TERMINAL.includes(cur.state as RunState)) throw new Error(`run ${runId} already terminal (${String(cur.state)})`);
      this.run("UPDATE runs SET state=?, updated_at=? WHERE run_id=?", state, new Date().toISOString(), runId);
      this.event(runId, "state", { from: cur.state, to: state });
    });
  }

  failRun(runId: string, error: RunError): void {
    this.tx(() => {
      const cur = this.get("SELECT state FROM runs WHERE run_id=?", runId);
      if (!cur || TERMINAL.includes(cur.state as RunState)) return;
      this.run("UPDATE runs SET state='failed', error_json=?, updated_at=? WHERE run_id=?", JSON.stringify(error), new Date().toISOString(), runId);
      this.event(runId, "failed", error);
    });
  }

  /** Non-terminal runs left from a previous process become failed(internal, retryable). Returns affected run ids. */
  recoverInterrupted(): string[] {
    const ids = this.all("SELECT run_id,state FROM runs WHERE state NOT IN ('completed','failed')");
    for (const r of ids) {
      this.failRun(String(r.run_id), { code: "internal", stage: r.state as RunState, message: "interrupted by restart", retryable: true });
    }
    return ids.map((r) => String(r.run_id));
  }

  saveVerifier(runId: string, v: VerifierResult): void {
    this.tx(() => { this.run("INSERT INTO verifier_results(run_id,result_json) VALUES(?,?)", runId, JSON.stringify(v)); this.event(runId, "verifier_done", { observations: v.observations.length }); });
  }
  savePrimary(runId: string, p: PrimaryResult): void {
    const { rawResponse, ...rest } = p;
    this.tx(() => {
      this.run("INSERT INTO primary_raw(run_id,raw_response) VALUES(?,?)", runId, rawResponse);
      this.run("INSERT INTO primary_results(run_id,result_json) VALUES(?,?)", runId, JSON.stringify(rest));
      this.event(runId, "primary_done", { model: p.model.canonicalId, attempts: p.attempts });
    });
  }
  /** Inserts the single review for a run; UNIQUE(run_id) in both tables makes a second review impossible. */
  saveReview(runId: string, r: ReviewResult): void {
    const { rawResponse, ...rest } = r;
    this.tx(() => {
      this.run("INSERT INTO review_raw(run_id,raw_response) VALUES(?,?)", runId, rawResponse);
      this.run("INSERT INTO review_results(run_id,result_json) VALUES(?,?)", runId, JSON.stringify(rest));
      this.event(runId, "review_done", { model: r.model.canonicalId, decision: r.decision, attempts: r.attempts });
    });
  }
  hasReview(runId: string): boolean { return !!this.get("SELECT 1 AS x FROM review_results WHERE run_id=?", runId); }

  completeRun(runId: string, report: FinalReport): void {
    this.tx(() => {
      this.run("INSERT INTO final_reports(run_id,report_json) VALUES(?,?)", runId, JSON.stringify(report));
      this.run("UPDATE runs SET state='completed', updated_at=? WHERE run_id=?", new Date().toISOString(), runId);
      this.event(runId, "completed", { overall: report.overall });
    });
  }

  getRun(runId: string): RunRecord | null {
    const r = this.get("SELECT * FROM runs WHERE run_id=?", runId);
    return r ? this.hydrate(r) : null;
  }
  listRuns(packageId?: string): RunRecord[] {
    const rows = packageId ? this.all("SELECT * FROM runs WHERE package_id=? ORDER BY created_at, rowid", packageId)
      : this.all("SELECT * FROM runs ORDER BY created_at, rowid");
    return rows.map((r) => this.hydrate(r));
  }

  private json(table: string, col: string, runId: string): unknown {
    const r = this.get(`SELECT ${col} AS v FROM ${table} WHERE run_id=?`, runId);
    return r ? JSON.parse(String(r.v)) : null;
  }

  private hydrate(r: Row): RunRecord {
    const runId = String(r.run_id);
    const events = this.all("SELECT at,kind,detail_json FROM run_events WHERE run_id=? ORDER BY seq", runId)
      .map((e) => ({ at: String(e.at), kind: String(e.kind), detail: e.detail_json == null ? null : JSON.parse(String(e.detail_json)) as unknown }));
    const vr = this.json("verifier_results", "result_json", runId);
    const pr = this.json("primary_results", "result_json", runId) as Row | null;
    const rr = this.json("review_results", "result_json", runId) as Row | null;
    const rep = this.json("final_reports", "report_json", runId);
    const praw = this.get("SELECT raw_response FROM primary_raw WHERE run_id=?", runId);
    const rraw = this.get("SELECT raw_response FROM review_raw WHERE run_id=?", runId);
    return {
      runId, packageId: String(r.package_id), packageChecksum: String(r.package_checksum), state: r.state as RunState,
      error: r.error_json ? RunErrorSchema.parse(JSON.parse(String(r.error_json))) : null,
      config: JSON.parse(String(r.config_json)) as RunRecord["config"],
      createdAt: String(r.created_at), updatedAt: String(r.updated_at), events,
      verifier: vr ? VerifierResultSchema.parse(vr) : null,
      primary: pr ? PrimaryResultSchema.parse({ ...pr, rawResponse: String(praw?.raw_response ?? "") }) : null,
      review: rr ? ReviewResultSchema.parse({ ...rr, rawResponse: String(rraw?.raw_response ?? "") }) : null,
      report: rep ? FinalReportSchema.parse(rep) : null,
    };
  }
}
