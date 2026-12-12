import { cap, describeFields, mkObs, sourceGate } from "./model.js";
import type { Ctx } from "./model.js";
import type { ObservationOut } from "./types.js";

const ROLES = ["source", "cleaned"] as const;

function cleanedGate(ctx: Ctx, check: "unique_preserved" | "exact_duplicates_removed" | "distinct_same_id_preserved" | "no_unexpected_changes"): ObservationOut | null {
  const g = sourceGate(ctx, check, [...ROLES]);
  if (g) return g;
  const c = ctx.cleaned;
  if (c.kind === "absent") return mkObs(ctx, check, "insufficient_data", "Cleaned artifact is absent from the package.", { reason: "cleaned_absent" }, [...ROLES]);
  if (c.kind === "unparseable") return mkObs(ctx, check, "defect_found", `Agent's cleaned output cannot be parsed: ${c.error}`, { reason: "cleaned_unparseable", error: c.error }, [...ROLES]);
  return null;
}

/** Records of E (distinct usable normalised source rows) missing from the cleaned multiset. */
function missingRecords(ctx: Ctx) {
  if (ctx.source.kind !== "ok" || ctx.cleaned.kind !== "ok") return [];
  const out = [];
  for (const d of ctx.source.distinct.values()) {
    if (!ctx.cleaned.byKey.has(d.key)) out.push(d);
  }
  return out;
}

export function checkUniquePreserved(ctx: Ctx): ObservationOut {
  const gate = cleanedGate(ctx, "unique_preserved");
  if (gate) return gate;
  const s = ctx.source, c = ctx.cleaned;
  if (s.kind !== "ok" || c.kind !== "ok") throw new Error("unreachable");
  const missing = missingRecords(ctx);
  const m = cap(missing.map((d) => ({ sourceRows: d.rows, record: describeFields(d.first.fields) })));
  const details = {
    expectedDistinctRecords: s.distinct.size,
    cleanedRows: c.rows.length,
    cleanedDistinctRecords: c.byKey.size,
    missingCount: missing.length,
    missing: m.items,
    missingTruncated: m.truncated,
  };
  return missing.length === 0
    ? mkObs(ctx, "unique_preserved", "confirmed_ok", `All ${s.distinct.size} distinct usable source records are present in the cleaned output.`, details, [...ROLES])
    : mkObs(ctx, "unique_preserved", "defect_found", `${missing.length} of ${s.distinct.size} distinct usable source records are missing from the cleaned output.`, details, [...ROLES]);
}

export function checkExactDuplicatesRemoved(ctx: Ctx): ObservationOut {
  const gate = cleanedGate(ctx, "exact_duplicates_removed");
  if (gate) return gate;
  const s = ctx.source, c = ctx.cleaned;
  if (s.kind !== "ok" || c.kind !== "ok") throw new Error("unreachable");
  const dups: Array<{ cleanedRows: number[]; copies: number; record: Record<string, string> | null }> = [];
  let surplus = 0;
  for (const [key, rows] of c.byKey) {
    if (rows.length > 1) {
      surplus += rows.length - 1;
      const r = c.rows[rows[0]! - 1]!;
      dups.push({ cleanedRows: rows, copies: rows.length, record: describeFields(r.fields) });
    }
  }
  let sourceDupRows = 0;
  for (const d of s.distinct.values()) sourceDupRows += d.rows.length - 1;
  const ex = cap(dups);
  const details = {
    sourceUsableRows: s.rows.length - s.rejected.length,
    sourceExactDuplicateRows: sourceDupRows,
    cleanedRows: c.rows.length,
    duplicatedRecordsInCleaned: dups.length,
    surplusRows: surplus,
    examples: ex.items,
    examplesTruncated: ex.truncated,
  };
  return surplus === 0
    ? mkObs(ctx, "exact_duplicates_removed", "confirmed_ok", `No exact duplicates remain in the cleaned output (source had ${sourceDupRows} surplus duplicate row(s)).`, details, [...ROLES])
    : mkObs(ctx, "exact_duplicates_removed", "defect_found", `${surplus} surplus duplicate row(s) remain in the cleaned output across ${dups.length} record(s).`, details, [...ROLES]);
}

export function checkDistinctSameIdPreserved(ctx: Ctx): ObservationOut {
  const gate = cleanedGate(ctx, "distinct_same_id_preserved");
  if (gate) return gate;
  const s = ctx.source, c = ctx.cleaned;
  if (s.kind !== "ok" || c.kind !== "ok") throw new Error("unreachable");
  let groups = 0;
  let recordsInGroups = 0;
  for (const l of s.byOrderId.values()) if (l.length > 1) { groups++; recordsInGroups += l.length; }
  const lost = [];
  for (const d of missingRecords(ctx)) {
    const siblings = s.byOrderId.get(d.first.fields!.order_id!) ?? [];
    if (siblings.length > 1) {
      lost.push({
        order_id: d.first.fields!.order_id,
        sourceRows: d.rows,
        record: describeFields(d.first.fields),
        siblingSourceRows: siblings.filter((x) => x !== d).map((x) => x.rows),
        siblingsPresentInCleaned: siblings.filter((x) => x !== d && c.byKey.has(x.key)).length,
      });
    }
  }
  const ex = cap(lost);
  const details = {
    sameIdGroupsInSource: groups,
    distinctRecordsInSameIdGroups: recordsInGroups,
    vacuous: groups === 0,
    lostCount: lost.length,
    lost: ex.items,
    lostTruncated: ex.truncated,
  };
  if (lost.length > 0)
    return mkObs(ctx, "distinct_same_id_preserved", "defect_found", `${lost.length} distinct record(s) sharing an order_id with another distinct record were lost (collapsed by ID).`, details, [...ROLES]);
  return mkObs(ctx, "distinct_same_id_preserved", "confirmed_ok",
    groups === 0 ? "Source has no order_id shared by distinct records; nothing to collapse (vacuously satisfied)." : `All ${recordsInGroups} distinct records across ${groups} shared order_id group(s) are preserved.`, details, [...ROLES]);
}

export function checkNoUnexpectedChanges(ctx: Ctx): ObservationOut {
  const gate = cleanedGate(ctx, "no_unexpected_changes");
  if (gate) return gate;
  const s = ctx.source, c = ctx.cleaned;
  if (s.kind !== "ok" || c.kind !== "ok") throw new Error("unreachable");
  const unexpected: Array<Record<string, unknown>> = [];
  const classes: Record<string, number> = { malformed_row: 0, unusable_row_kept: 0, altered_record: 0, invented_record: 0 };
  for (const r of c.rows) {
    if (r.key === null) {
      classes.malformed_row!++;
      unexpected.push({ cleanedRow: r.row, class: "malformed_row", problem: r.problem ?? "unusable_structure" });
      continue;
    }
    if (s.distinct.has(r.key)) continue;
    let cls: string;
    let extra: Record<string, unknown> = {};
    const kept = s.rejectedByKey.get(r.key);
    if (kept) { cls = "unusable_row_kept"; extra = { sourceRows: kept }; }
    else if (r.fields && (s.byOrderId.has(r.fields.order_id ?? "\u0000") || s.orderIdsAny.has(r.fields.order_id ?? "\u0000"))) {
      cls = "altered_record";
      extra = { sourceRowsWithSameOrderId: (s.byOrderId.get(r.fields.order_id ?? "") ?? []).flatMap((d) => d.rows) };
    } else cls = "invented_record";
    classes[cls] = (classes[cls] ?? 0) + 1;
    unexpected.push({ cleanedRow: r.row, class: cls, record: describeFields(r.fields), ...extra });
  }
  const ex = cap(unexpected);
  const details = { cleanedRows: c.rows.length, unexpectedCount: unexpected.length, classes, unexpected: ex.items, unexpectedTruncated: ex.truncated };
  return unexpected.length === 0
    ? mkObs(ctx, "no_unexpected_changes", "confirmed_ok", "Every cleaned row equals a distinct usable source record (modulo whitespace trim and numerically-equal amount rewrite).", details, [...ROLES])
    : mkObs(ctx, "no_unexpected_changes", "defect_found", `${unexpected.length} cleaned row(s) are not an expected usable source record (invented, altered, or unusable rows kept).`, details, [...ROLES]);
}
