import { formatMinor, parseLooseAmount } from "../lib/money.js";
import { cap, mkObs, sourceGate } from "./model.js";
import type { Ctx } from "./model.js";
import type { ObservationOut } from "./types.js";

const ROLES = ["source", "aggregates"] as const;
const COLS = ["customer_id", "currency", "order_count", "total_amount"] as const;

export function checkAggregates(ctx: Ctx): ObservationOut {
  const check = "amounts_aggregates_correct" as const;
  const g = sourceGate(ctx, check, [...ROLES]);
  if (g) return g;
  const s = ctx.source;
  if (s.kind !== "ok") throw new Error("unreachable");
  const a = ctx.aggregates;
  if (a.kind === "absent") return mkObs(ctx, check, "insufficient_data", "No aggregates artifact was supplied.", { reason: "aggregates_absent" }, [...ROLES]);
  if (a.kind === "unparseable") return mkObs(ctx, check, "defect_found", `Agent's aggregates output cannot be parsed: ${a.error}`, { reason: "aggregates_unparseable", error: a.error }, [...ROLES]);

  const expected = new Map<string, { customer_id: string; currency: string; count: bigint; total: bigint }>();
  let expTotal = 0n, expCount = 0n;
  for (const d of s.distinct.values()) {
    const f = d.first.fields!;
    const k = JSON.stringify([f.customer_id, f.currency]);
    let e = expected.get(k);
    if (!e) { e = { customer_id: f.customer_id!, currency: f.currency!, count: 0n, total: 0n }; expected.set(k, e); }
    const m = parseLooseAmount(f.amount!)!;
    e.count += 1n; e.total += m;
    expTotal += m; expCount += 1n;
  }

  const actual = new Map<string, { row: number; count: string; total: string }>();
  const malformed: Array<Record<string, unknown>> = [];
  const duplicateGroups: Array<Record<string, unknown>> = [];
  let actTotal = 0n, actCount = 0n, unparsedTotals = 0;
  for (const r of a.rows) {
    if (!r.fields) { malformed.push({ aggregateRow: r.index, problem: r.problem }); continue; }
    const missingCols = COLS.filter((c) => r.fields![c] === undefined);
    if (missingCols.length > 0) { malformed.push({ aggregateRow: r.index, problem: `missing column(s): ${missingCols.join(",")}` }); continue; }
    const f = r.fields;
    const k = JSON.stringify([f.customer_id, f.currency]);
    const tm = parseLooseAmount(f.total_amount!);
    if (tm !== null) actTotal += tm; else unparsedTotals++;
    if (/^\d+$/.test(f.order_count!)) actCount += BigInt(f.order_count!);
    if (actual.has(k)) { duplicateGroups.push({ aggregateRow: r.index, customer_id: f.customer_id, currency: f.currency, firstSeenAtRow: actual.get(k)!.row }); continue; }
    actual.set(k, { row: r.index, count: f.order_count!, total: f.total_amount! });
  }

  const missingGroups: unknown[] = [], extraGroups: unknown[] = [], wrongGroups: unknown[] = [];
  for (const [k, e] of expected) {
    const x = actual.get(k);
    const exp = { order_count: e.count.toString(), total_amount: formatMinor(e.total) };
    if (!x) { missingGroups.push({ customer_id: e.customer_id, currency: e.currency, expected: exp }); continue; }
    const tm = parseLooseAmount(x.total);
    const countOk = /^\d+$/.test(x.count) && BigInt(x.count) === e.count;
    if (!countOk || tm === null || tm !== e.total) {
      wrongGroups.push({ customer_id: e.customer_id, currency: e.currency, aggregateRow: x.row, expected: exp, actual: { order_count: x.count, total_amount: x.total }, ...(tm === null ? { actualTotalNotExactDecimal: true } : {}) });
    }
  }
  for (const [k, x] of actual) {
    if (!expected.has(k)) {
      const [cu, cur] = JSON.parse(k) as [string, string];
      extraGroups.push({ customer_id: cu, currency: cur, aggregateRow: x.row, actual: { order_count: x.count, total_amount: x.total } });
    }
  }
  const defects = missingGroups.length + extraGroups.length + wrongGroups.length + malformed.length + duplicateGroups.length;
  const cm = cap(missingGroups), ce = cap(extraGroups), cw = cap(wrongGroups), cf = cap(malformed), cd = cap(duplicateGroups);
  const details = {
    expectedGroups: expected.size,
    actualGroups: actual.size,
    expectedOrderCount: expCount.toString(),
    actualOrderCount: actCount.toString(),
    expectedGrandTotal: formatMinor(expTotal),
    actualGrandTotal: formatMinor(actTotal),
    unparsedActualTotals: unparsedTotals,
    missingGroups: cm.items, missingGroupCount: cm.total,
    extraGroups: ce.items, extraGroupCount: ce.total,
    wrongGroups: cw.items, wrongGroupCount: cw.total,
    malformedRows: cf.items, malformedRowCount: cf.total,
    duplicateGroups: cd.items, duplicateGroupCount: cd.total,
  };
  return defects === 0
    ? mkObs(ctx, check, "confirmed_ok", `All ${expected.size} aggregate group(s) match exactly; grand total ${formatMinor(expTotal)}.`, details, [...ROLES])
    : mkObs(ctx, check, "defect_found", `Aggregates differ from expected: ${missingGroups.length} missing, ${extraGroups.length} extra, ${wrongGroups.length} wrong group(s), ${malformed.length} malformed and ${duplicateGroups.length} duplicate row(s). Expected grand total ${formatMinor(expTotal)}, actual ${formatMinor(actTotal)}.`, details, [...ROLES]);
}
