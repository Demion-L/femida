import { cap, describeFields, mkObs, sourceGate } from "./model.js";
import type { Ctx, SrcRow } from "./model.js";
import type { ObservationOut } from "./types.js";

const ROLES = ["source", "rejected"] as const;

export function checkRejectedReported(ctx: Ctx): ObservationOut {
  const check = "rejected_rows_reported" as const;
  const g = sourceGate(ctx, check, [...ROLES]);
  if (g) return g;
  const s = ctx.source;
  if (s.kind !== "ok") throw new Error("unreachable");
  const R = s.rejected;
  const rep = ctx.rejected;
  if (rep.kind === "absent") {
    if (R.length === 0) return mkObs(ctx, check, "confirmed_ok", "Source has no unusable rows, so no rejected report is needed.", { expectedRejected: 0, reportSupplied: false }, [...ROLES]);
    const ex = cap(R.map((r) => ({ row: r.row, reasons: r.reasons })));
    return mkObs(ctx, check, "insufficient_data", `Source has ${R.length} unusable row(s) but no rejected report was supplied.`, { reason: "rejected_report_absent", expectedRejected: R.length, expected: ex.items, truncated: ex.truncated }, [...ROLES]);
  }
  if (rep.kind === "unparseable")
    return mkObs(ctx, check, "defect_found", `Agent's rejected report cannot be parsed: ${rep.error}`, { reason: "rejected_unparseable", error: rep.error }, [...ROLES]);

  const byRow = new Map<number, SrcRow>(R.map((r) => [r.row, r]));
  const byOrder = new Map<string, SrcRow[]>();
  for (const r of R) {
    if (!r.fields || r.fields.order_id === undefined) continue;
    const l = byOrder.get(r.fields.order_id);
    if (l) l.push(r); else byOrder.set(r.fields.order_id, [r]);
  }
  const consumed = new Set<number>();
  const extra: Array<Record<string, unknown>> = [];
  let matched = 0;
  for (const rr of rep.rows) {
    const f = rr.fields;
    if (!f) { extra.push({ reportRow: rr.index, problem: rr.problem ?? "unusable_structure" }); continue; }
    if (f.row !== undefined) {
      if (!/^\d+$/.test(f.row)) { extra.push({ reportRow: rr.index, problem: "invalid_row_value", row: f.row }); continue; }
      const n = Number(f.row);
      const t = byRow.get(n);
      if (!t) { extra.push({ reportRow: rr.index, problem: "row_is_not_unusable_in_source", row: n }); continue; }
      if (consumed.has(n)) { extra.push({ reportRow: rr.index, problem: "duplicate_report_of_row", row: n }); continue; }
      if (f.order_id !== undefined && t.fields && f.order_id !== (t.fields.order_id ?? "")) {
        extra.push({ reportRow: rr.index, problem: "order_id_mismatch", row: n, reportedOrderId: f.order_id, sourceOrderId: t.fields.order_id });
        continue;
      }
      consumed.add(n); matched++;
    } else if (f.order_id === undefined) {
      extra.push({ reportRow: rr.index, problem: "neither_row_nor_order_id" });
    } else {
      const cand = (byOrder.get(f.order_id) ?? []).find((c) => !consumed.has(c.row) && Object.keys(f).every((k) => c.fields![k] === undefined || c.fields![k] === f[k]));
      if (!cand) extra.push({ reportRow: rr.index, problem: "no_matching_unusable_source_row", record: describeFields(f) });
      else { consumed.add(cand.row); matched++; }
    }
  }
  const missing = R.filter((r) => !consumed.has(r.row)).map((r) => ({ row: r.row, reasons: r.reasons, record: describeFields(r.fields) }));
  const cm = cap(missing), ce = cap(extra);
  const details = {
    expectedRejected: R.length, reportedRows: rep.rows.length, matched,
    missingCount: missing.length, missing: cm.items, missingTruncated: cm.truncated,
    extraCount: extra.length, extra: ce.items, extraTruncated: ce.truncated,
  };
  return missing.length === 0 && extra.length === 0
    ? mkObs(ctx, check, "confirmed_ok", `Rejected report lists exactly the ${R.length} unusable source row(s).`, details, [...ROLES])
    : mkObs(ctx, check, "defect_found", `Rejected report mismatch: ${missing.length} unusable row(s) not reported, ${extra.length} reported row(s) that are not unusable source rows.`, details, [...ROLES]);
}
