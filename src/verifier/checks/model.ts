import { loadTable } from "../lib/table.js";
import type { Fields, RawRow } from "../lib/table.js";
import { parseLooseAmount, parseStrictAmount } from "../lib/money.js";
import { sha256Hex } from "../lib/sha.js";
import type { ArtifactInput, ArtifactsByRole, CheckId, ObservationOut, Status } from "./types.js";

export const REQUIRED = ["order_id", "customer_id", "amount", "currency"] as const;
const CURRENCY = /^[A-Z]{3}$/;
export const EXAMPLE_CAP = 20;

/** Canonical comparison key of a normalised record: sorted fields, amount compared numerically on exact minor units. */
export function recordKey(f: Fields): string {
  const keys = Object.keys(f).sort();
  return JSON.stringify(
    keys.map((k) => {
      const v = f[k]!;
      if (k === "amount") {
        const m = parseLooseAmount(v);
        return [k, m === null ? `s:${v}` : `m:${m}`];
      }
      return [k, v];
    }),
  );
}

export interface SrcRow { row: number; fields: Fields | null; usable: boolean; reasons: string[]; key: string | null }
export interface Distinct { key: string; first: SrcRow; rows: number[] }
export type SourceState =
  | { kind: "absent" }
  | { kind: "unparseable"; error: string }
  | { kind: "out_of_range"; rows: Array<{ row: number; amount: string }> }
  | {
      kind: "ok";
      rows: SrcRow[];
      distinct: Map<string, Distinct>;
      byOrderId: Map<string, Distinct[]>;
      rejected: SrcRow[];
      rejectedByKey: Map<string, number[]>;
      orderIdsAny: Set<string>;
    };

export interface CRow { row: number; fields: Fields | null; problem?: string | undefined; key: string | null }
export type CleanedState =
  | { kind: "absent" }
  | { kind: "unparseable"; error: string }
  | { kind: "ok"; rows: CRow[]; byKey: Map<string, number[]> };

export type TableState =
  | { kind: "absent" }
  | { kind: "unparseable"; error: string }
  | { kind: "ok"; rows: RawRow[] };

export interface Ctx {
  art: ArtifactsByRole;
  hashes: Record<keyof ArtifactsByRole, string | undefined>;
  source: SourceState;
  cleaned: CleanedState;
  aggregates: TableState;
  rejected: TableState;
}

export function buildCtx(art: ArtifactsByRole): Ctx {
  const hashes = {
    source: art.source ? sha256Hex(art.source.content) : undefined,
    cleaned: art.cleaned ? sha256Hex(art.cleaned.content) : undefined,
    aggregates: art.aggregates ? sha256Hex(art.aggregates.content) : undefined,
    rejected: art.rejected ? sha256Hex(art.rejected.content) : undefined,
  };
  return { art, hashes, source: analyzeSource(art.source), cleaned: analyzeCleaned(art.cleaned), aggregates: analyzeTable(art.aggregates), rejected: analyzeTable(art.rejected) };
}

function analyzeTable(a: ArtifactInput | undefined): TableState {
  if (!a) return { kind: "absent" };
  const t = loadTable(a.format, a.content);
  return t.ok ? { kind: "ok", rows: t.rows } : { kind: "unparseable", error: t.error };
}

function analyzeSource(a: ArtifactInput | undefined): SourceState {
  if (!a) return { kind: "absent" };
  const t = loadTable(a.format, a.content);
  if (!t.ok) return { kind: "unparseable", error: t.error };
  if (t.columns) {
    const missing = REQUIRED.filter((c) => !t.columns!.includes(c));
    if (missing.length > 0) return { kind: "unparseable", error: `source header lacks required column(s): ${missing.join(", ")}` };
  }
  const rows: SrcRow[] = [];
  const oor: Array<{ row: number; amount: string }> = [];
  const distinct = new Map<string, Distinct>();
  const byOrderId = new Map<string, Distinct[]>();
  const rejected: SrcRow[] = [];
  const rejectedByKey = new Map<string, number[]>();
  const orderIdsAny = new Set<string>();
  for (const r of t.rows) {
    const reasons: string[] = [];
    const f = r.fields;
    if (!f) reasons.push(r.problem ?? "unusable_structure");
    else {
      if (f.order_id !== undefined) orderIdsAny.add(f.order_id);
      for (const c of REQUIRED) if (f[c] === undefined) reasons.push(`missing_field:${c}`);
      if (f.order_id === "") reasons.push("empty_order_id");
      if (f.customer_id === "") reasons.push("empty_customer_id");
      if (f.amount !== undefined) {
        const am = parseStrictAmount(f.amount);
        if (am.kind === "bad") reasons.push("invalid_amount");
        else if (am.kind === "out_of_range") oor.push({ row: r.index, amount: f.amount });
      }
      if (f.currency !== undefined && !CURRENCY.test(f.currency)) reasons.push("invalid_currency");
    }
    const usable = reasons.length === 0;
    const key = f ? recordKey(f) : null;
    const sr: SrcRow = { row: r.index, fields: f, usable, reasons, key };
    rows.push(sr);
    if (usable && key !== null) {
      let d = distinct.get(key);
      if (!d) {
        d = { key, first: sr, rows: [] };
        distinct.set(key, d);
        const oid = f!.order_id!;
        const l = byOrderId.get(oid);
        if (l) l.push(d); else byOrderId.set(oid, [d]);
      }
      d.rows.push(r.index);
    } else if (!usable) {
      rejected.push(sr);
      if (key !== null) {
        const l = rejectedByKey.get(key);
        if (l) l.push(r.index); else rejectedByKey.set(key, [r.index]);
      }
    }
  }
  if (oor.length > 0) return { kind: "out_of_range", rows: oor };
  return { kind: "ok", rows, distinct, byOrderId, rejected, rejectedByKey, orderIdsAny };
}

function analyzeCleaned(a: ArtifactInput | undefined): CleanedState {
  if (!a) return { kind: "absent" };
  const t = loadTable(a.format, a.content);
  if (!t.ok) return { kind: "unparseable", error: t.error };
  const rows: CRow[] = [];
  const byKey = new Map<string, number[]>();
  for (const r of t.rows) {
    const key = r.fields ? recordKey(r.fields) : null;
    rows.push({ row: r.index, fields: r.fields, problem: r.problem, key });
    if (key !== null) {
      const l = byKey.get(key);
      if (l) l.push(r.index); else byKey.set(key, [r.index]);
    }
  }
  return { kind: "ok", rows, byKey };
}

export function cap<T>(items: T[], n = EXAMPLE_CAP): { items: T[]; total: number; truncated: boolean } {
  return { items: items.slice(0, n), total: items.length, truncated: items.length > n };
}

export function mkObs(
  ctx: Ctx, check: CheckId, status: Status, rationale: string, details: Record<string, unknown>,
  roles: Array<keyof ArtifactsByRole>,
): ObservationOut {
  const inputs: Array<{ artifactId: string; sha256: string }> = [];
  for (const r of roles) {
    const a = ctx.art[r];
    const h = ctx.hashes[r];
    if (a && h) inputs.push({ artifactId: a.id, sha256: h });
  }
  return { id: `obs:${check}`, check, status, rationale, details, inputs, provenance: { claimed: "femida_verifier", established: "femida_verifier" } };
}

/** Returns an insufficient_data observation when the source cannot support the check; otherwise null. */
export function sourceGate(ctx: Ctx, check: CheckId, roles: Array<keyof ArtifactsByRole>): ObservationOut | null {
  const s = ctx.source;
  if (s.kind === "ok") return null;
  if (s.kind === "absent") return mkObs(ctx, check, "insufficient_data", "Source artifact is absent; expected result cannot be computed.", { reason: "source_absent" }, roles);
  if (s.kind === "unparseable") return mkObs(ctx, check, "insufficient_data", `Source artifact cannot be parsed: ${s.error}`, { reason: "source_unparseable", error: s.error }, roles);
  const c = cap(s.rows);
  return mkObs(ctx, check, "insufficient_data", "Source contains amounts beyond the supported range (more than 15 integer digits); refusing to round or guess.", { reason: "out_of_range", maxIntegerDigits: 15, outOfRangeRows: c.items, outOfRangeCount: c.total }, roles);
}

export function describeFields(f: Fields | null): Record<string, string> | null {
  return f ? { ...f } : null;
}
