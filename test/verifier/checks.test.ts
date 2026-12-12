import { describe, expect, it } from "vitest";
import { CHECK_IDS } from "../../src/contracts/index.js";
import { parseCsv } from "../../src/verifier/lib/csv.js";
import { parseLooseAmount, parseStrictAmount, formatMinor } from "../../src/verifier/lib/money.js";
import { getSampleOrdersPackageInput } from "../../src/verifier/fixtures/orders.js";
import { art, check } from "./helpers.js";

const H = "order_id,customer_id,amount,currency\n";
const s = (rows: string) => art("s", H + rows);
const c = (rows: string) => art("c", H + rows);

function sample(variant: Parameters<typeof getSampleOrdersPackageInput>[0]) {
  const p = getSampleOrdersPackageInput(variant);
  const get = (id: string) => p.artifacts.find((a) => a.id === id);
  return check(get("src"), get("cleaned"), { aggregates: get("agg"), rejected: get("rej") });
}
const statuses = (r: ReturnType<typeof check>) => Object.fromEntries(CHECK_IDS.map((k) => [k, r[k].status]));

describe("csv parser", () => {
  it("handles quotes, embedded commas/newlines, CRLF, BOM", () => {
    const r = parseCsv('﻿a,b\r\n"x, y","line1\nline2"\r\n"q""uote",\r\n');
    expect(r).toEqual({ ok: true, records: [["a", "b"], ["x, y", "line1\nline2"], ['q"uote', ""]] });
  });
  it("reports malformed input", () => {
    expect(parseCsv('a,b\n"open').ok).toBe(false);
    expect(parseCsv('a,b\nx"y,z').ok).toBe(false);
  });
});

describe("money", () => {
  it("is exact", () => {
    expect(parseStrictAmount("10.5")).toEqual({ kind: "ok", minor: 1050n });
    expect(parseStrictAmount("1.234").kind).toBe("bad");
    expect(parseStrictAmount("-1").kind).toBe("bad");
    expect(parseStrictAmount("1".repeat(16)).kind).toBe("out_of_range");
    expect(parseStrictAmount("0001").kind).toBe("ok");
    expect(parseLooseAmount("10.500")).toBe(1050n);
    expect(parseLooseAmount("10.501")).toBeNull();
    expect(formatMinor(30n)).toBe("0.30");
  });
});

describe("happy path and defect classes (sample fixtures)", () => {
  it("correct => all six confirmed_ok with provenance and inputs", () => {
    const r = sample("correct");
    expect(statuses(r)).toEqual(Object.fromEntries(CHECK_IDS.map((k) => [k, "confirmed_ok"])));
    for (const k of CHECK_IDS) {
      expect(r[k].id).toBe(`obs:${k}`);
      expect(r[k].provenance).toEqual({ claimed: "femida_verifier", established: "femida_verifier" });
      expect(r[k].inputs.every((i) => /^[0-9a-f]{64}$/.test(i.sha256))).toBe(true);
    }
    expect(r.amounts_aggregates_correct.details).toMatchObject({ expectedGrandTotal: "151.15", actualGrandTotal: "151.15" });
    expect(r.distinct_same_id_preserved.details).toMatchObject({ sameIdGroupsInSource: 2, vacuous: false });
  });
  it("lossy", () => {
    const r = sample("lossy");
    expect(r.unique_preserved.status).toBe("defect_found");
    expect((r.unique_preserved.details.missing as any[])[0].sourceRows).toEqual([3]);
    expect(r.no_unexpected_changes.status).toBe("confirmed_ok");
    expect(r.distinct_same_id_preserved.status).toBe("confirmed_ok");
  });
  it("dup_kept", () => {
    const r = sample("dup_kept");
    expect(r.exact_duplicates_removed.status).toBe("defect_found");
    expect(r.exact_duplicates_removed.details).toMatchObject({ surplusRows: 1 });
    expect(r.unique_preserved.status).toBe("confirmed_ok");
  });
  it("id_collapsed", () => {
    const r = sample("id_collapsed");
    expect(r.distinct_same_id_preserved.status).toBe("defect_found");
    expect(r.unique_preserved.status).toBe("defect_found");
    expect((r.distinct_same_id_preserved.details.lost as any[])[0].order_id).toBe("A-4");
  });
  it("bad_totals", () => {
    const r = sample("bad_totals");
    expect(r.amounts_aggregates_correct.status).toBe("defect_found");
    expect(r.amounts_aggregates_correct.details).toMatchObject({ expectedGrandTotal: "151.15", actualGrandTotal: "151.05", wrongGroupCount: 1 });
  });
  it("unreported_rejects", () => {
    const r = sample("unreported_rejects");
    expect(r.rejected_rows_reported.status).toBe("defect_found");
    expect((r.rejected_rows_reported.details.missing as any[]).map((m) => m.row)).toEqual([9]);
  });
  it("invented", () => {
    const r = sample("invented");
    expect(r.no_unexpected_changes.status).toBe("defect_found");
    expect(r.no_unexpected_changes.details).toMatchObject({ unexpectedCount: 1, classes: { invented_record: 1 } });
    expect(r.unique_preserved.status).toBe("confirmed_ok");
  });
});

describe("normalisation and classification", () => {
  it("trims whitespace and accepts 10.5 vs 10.50, quoted fields", () => {
    const r = check(s('A, C1 ,10.5,USD\n"B","C1","7",EUR\n'), c(' A,C1,10.50,USD\nB,C1,7.00,EUR\n'));
    expect(r.unique_preserved.status).toBe("confirmed_ok");
    expect(r.no_unexpected_changes.status).toBe("confirmed_ok");
  });
  it("same id, different record is not collapsed", () => {
    const r = check(s("A,C1,1.00,USD\nA,C1,2.00,USD\n"), c("A,C1,1.00,USD\n"));
    expect(r.distinct_same_id_preserved.status).toBe("defect_found");
  });
  it("kept unusable row and altered record are classified", () => {
    const r = check(s("A,C1,1.00,USD\nB,,2.00,USD\n"), c("A,C1,1.01,USD\nB,,2.00,USD\n"));
    expect(r.no_unexpected_changes.details.classes).toMatchObject({ altered_record: 1, unusable_row_kept: 1 });
    expect(r.unique_preserved.status).toBe("defect_found");
  });
  it("cleaned with extra column or wrong column count is unexpected", () => {
    const r = check(s("A,C1,1.00,USD\n"), art("c", "order_id,customer_id,amount,currency\nA,C1,1.00,USD,extra\n"));
    expect(r.no_unexpected_changes.status).toBe("defect_found");
  });
  it("JSON inputs with number literals", () => {
    const src = art("s", '[{"order_id":"A","customer_id":"C1","amount":10.50,"currency":"USD"},{"order_id":"B","customer_id":"C1","amount":true,"currency":"USD"}]', "json");
    const cl = art("c", '[{"order_id":"A","customer_id":"C1","amount":"10.5","currency":"USD"}]', "json");
    const agg = art("a", '[{"customer_id":"C1","currency":"USD","order_count":1,"total_amount":10.5}]', "json");
    const rej = art("r", '[{"row":2,"order_id":"B"}]', "json");
    const r = check(src, cl, { aggregates: agg, rejected: rej });
    expect(statuses(r)).toEqual(Object.fromEntries(CHECK_IDS.map((k) => [k, "confirmed_ok"])));
  });
});

describe("aggregates exactness", () => {
  it("0.1 + 0.2 style sums are exact", () => {
    const rows = "A,C1,0.10,USD\nB,C1,0.20,USD\n";
    const ok = art("a", "customer_id,currency,order_count,total_amount\nC1,USD,2,0.30\n");
    const bad = art("a", "customer_id,currency,order_count,total_amount\nC1,USD,2,0.30000000000000004\n");
    expect(check(s(rows), c(rows), { aggregates: ok }).amounts_aggregates_correct.status).toBe("confirmed_ok");
    expect(check(s(rows), c(rows), { aggregates: bad }).amounts_aggregates_correct.status).toBe("defect_found");
  });
  it("sums beyond 2^53 stay exact", () => {
    const big = "999999999999999.99";
    const rows = `A,C1,${big},USD\nB,C1,${big},USD\nC,C1,${big},USD\n`;
    const agg = art("a", "customer_id,currency,order_count,total_amount\nC1,USD,3,2999999999999999.97\n");
    const r = check(s(rows), c(rows), { aggregates: agg });
    expect(r.amounts_aggregates_correct.status).toBe("confirmed_ok");
  });
  it("more than 15 integer digits => insufficient_data out_of_range, all checks", () => {
    const rows = "A,C1,1234567890123456.00,USD\n";
    const r = check(s(rows), c(rows));
    for (const k of CHECK_IDS) { expect(r[k].status).toBe("insufficient_data"); expect(r[k].details.reason).toBe("out_of_range"); }
  });
  it("missing/extra/duplicate groups and absent aggregates", () => {
    const rows = "A,C1,1.00,USD\nB,C2,2.00,USD\n";
    const agg = art("a", "customer_id,currency,order_count,total_amount\nC1,USD,1,1.00\nC1,USD,1,1.00\nC9,USD,1,5.00\n");
    const r = check(s(rows), c(rows), { aggregates: agg });
    expect(r.amounts_aggregates_correct.details).toMatchObject({ missingGroupCount: 1, extraGroupCount: 1, duplicateGroupCount: 1 });
    expect(check(s(rows), c(rows)).amounts_aggregates_correct.status).toBe("insufficient_data");
  });
});

describe("rejected report matching", () => {
  const src = s("A,C1,1.00,USD\nB,,2.00,USD\nB,C1,x,USD\n");
  const cl = c("A,C1,1.00,USD\n");
  it("matches by row and by order_id+record", () => {
    expect(check(src, cl, { rejected: art("r", "row,order_id\n2,B\n3,B\n") }).rejected_rows_reported.status).toBe("confirmed_ok");
    expect(check(src, cl, { rejected: art("r", "order_id,customer_id,amount,currency\nB,,2.00,USD\nB,C1,x,USD\n") }).rejected_rows_reported.status).toBe("confirmed_ok");
  });
  it("detects omitted, extra (usable) and wrong order_id", () => {
    expect((check(src, cl, { rejected: art("r", "row,order_id\n2,B\n") }).rejected_rows_reported.details as any).missingCount).toBe(1);
    expect((check(src, cl, { rejected: art("r", "row,order_id\n1,A\n2,B\n3,B\n") }).rejected_rows_reported.details as any).extraCount).toBe(1);
    expect(check(src, cl, { rejected: art("r", "row,order_id\n2,B\n3,Z\n") }).rejected_rows_reported.status).toBe("defect_found");
  });
  it("absent: nothing to reject => ok, otherwise insufficient", () => {
    expect(check(src, cl).rejected_rows_reported.status).toBe("insufficient_data");
    expect(check(s("A,C1,1.00,USD\n"), cl).rejected_rows_reported.status).toBe("confirmed_ok");
  });
});

describe("absent and unparseable artifacts", () => {
  it("absent artifacts => insufficient_data", () => {
    expect(statuses(check(undefined, undefined))).toEqual(Object.fromEntries(CHECK_IDS.map((k) => [k, "insufficient_data"])));
    expect(check(s("A,C1,1.00,USD\n"), undefined).unique_preserved.status).toBe("insufficient_data");
  });
  it("unparseable agent output => defect; unparseable source => insufficient", () => {
    const r = check(s("A,C1,1.00,USD\n"), art("c", 'order_id\n"unterminated'));
    expect(r.unique_preserved.status).toBe("defect_found");
    expect(r.no_unexpected_changes.status).toBe("defect_found");
    const r2 = check(art("s", 'order_id\n"unterminated'), c("A,C1,1.00,USD\n"));
    expect(r2.unique_preserved.status).toBe("insufficient_data");
    expect(check(art("s", "order_id,amount\nA,1\n"), c("")).unique_preserved.status).toBe("insufficient_data");
  });
});

describe("performance", () => {
  it("100k rows < 5s", () => {
    const lines: string[] = [];
    for (let i = 0; i < 100_000; i++) lines.push(`O${i % 90_000},C${i % 500},${(i % 1000) / 10}.${String(i % 100).padStart(2, "0")},USD`);
    const src = s(lines.join("\n") + "\n");
    const t = Date.now();
    const r = check(src, src);
    expect(Date.now() - t).toBeLessThan(5000);
    expect(r.unique_preserved.status).toBe("confirmed_ok");
  });
});
