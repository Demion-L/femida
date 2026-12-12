import { describe, expect, it } from "vitest";
import { esc, renderReportMarkdown } from "../../src/report/markdown.js";
import { FakeApp, samplePackage } from "../api/fake-app.js";

async function completed(outcome: "pass" | "fail" | "error", pkgOver = {}) {
  const app = new FakeApp();
  app.nextOutcome = outcome;
  const pkg = app.createPackage(samplePackage(pkgOver));
  const run = app.startRun(pkg.packageId);
  await app.waitForRun(run.runId);
  return { run: app.getRun(run.runId)!, pkg };
}

describe("esc", () => {
  it("escapes markdown and html specials, flattens newlines", () => {
    expect(esc("a|b *c* <script>[x](y)\nz")).toBe("a\\|b \\*c\\* \\<script\\>\\[x\\]\\(y\\) z");
  });
});

describe("renderReportMarkdown", () => {
  it("contains every traceable section for a completed run", async () => {
    const { run, pkg } = await completed("pass");
    const md = renderReportMarkdown(run, pkg);
    expect(md).toContain(`# Отчёт FEMIDA об оценке — запуск ${run.runId}`);
    expect(md).toContain(pkg.checksum);
    expect(md).toContain("`post_execution`");
    expect(md).toContain("**Overall: `pass`**");
    expect(md).toContain("mandatory criterion c1 pass");
    expect(md).toContain("| Criterion | Category | Mandatory | Primary | Final | Adjusted by reviewer |");
    expect(md).toContain("c1: Unique preserved");
    // evidence resolution
    expect(md).toContain("независимое наблюдение FEMIDA: проверка `unique_preserved`");
    expect(md).toContain("заявленное происхождение: agent\\_report, НЕ подтверждено");
    expect(md).toContain("agent log");
    // not applicable with reason
    expect(md).toContain("### Неприменимые критерии");
    expect(md).toContain("no style rules");
    // verifier identity and honesty about local
    expect(md).toContain("НЕ песочница");
    expect(md).toContain("logicHash `h`");
    expect(md).toContain('"sandbox": false');
    // provenance
    expect(md).toContain("| ev1 | agent\\_report | unestablished |");
    expect(md).toContain("не доказывает");
    expect(md).toContain("Технических ошибок нет.");
    expect(md).toContain("small sample");
    expect(md).toContain("Решение: `confirm`");
  });
  it("shows reviewer adjustments accepted and rejected with reasons", async () => {
    const { run, pkg } = await completed("fail");
    run.review!.decision = "adjust";
    run.review!.accepted = [{ criterionId: "c1", kind: "missed_violation", originalConclusion: "pass", proposedConclusion: "fail", rationale: "dup remained", evidenceRefs: ["obs:unique_preserved"], missingEvidence: [] }];
    run.review!.rejected = [{ adjustment: { criterionId: "c1", kind: "error_correction", originalConclusion: "fail", proposedConclusion: "pass", rationale: "trust me", evidenceRefs: [], missingEvidence: [] }, reason: "no evidence cited" }];
    run.review!.normalization = [{ kind: "rejected_unknown_ref", criterionId: "c1", detail: "ref zz unknown" }];
    run.report!.criteria[0]!.adjustedByReviewer = true;
    const md = renderReportMarkdown(run, pkg);
    expect(md).toContain("**c1**: `pass` → `fail` (missed\\_violation). dup remained");
    expect(md).toContain("**отклонено**: no evidence cited");
    expect(md).toContain("| rejected\\_unknown\\_ref | c1 | ref zz unknown |");
    expect(md).toContain("| **да** |");
    expect(md).toContain("**Overall: `fail`**");
  });
  it("separates technical errors from verdicts for failed runs", async () => {
    const { run, pkg } = await completed("error");
    const md = renderReportMarkdown(run, pkg);
    expect(md).toContain("Технические ошибки (НЕ вердикт)");
    expect(md).toContain("`provider_unavailable`");
    expect(md).toContain("Итоговый вердикт отсутствует");
    expect(md).not.toContain("**Overall:");
  });
  it("neutralises hostile user text (no raw html, table breaks, or fence escapes)", async () => {
    const evil = "<img src=x onerror=alert(1)> | **x**\n# heading";
    const { run, pkg } = await completed("pass");
    pkg.content.evidence[0]!.description = evil;
    run.report!.criteria[0]!.rationale = evil;
    run.verifier!.observations[0]!.details = { note: "```\n# injected\n```" };
    run.report!.observations[0]!.details = run.verifier!.observations[0]!.details;
    const md = renderReportMarkdown(run, pkg);
    expect(md).not.toMatch(/(?<!\\)<img/);
    expect(md).toContain("\\<img src=x onerror=alert\\(1\\)\\> \\| \\*\\*x\\*\\* \\# heading");
    expect(md).toContain("````json"); // fence lengthened beyond the embedded ```
    const rows = md.split("\n").filter((l) => l.startsWith("| c1: Unique"));
    expect(rows).toHaveLength(1);
  });
  it("works without the package (refs unresolved are labelled)", async () => {
    const { run } = await completed("pass");
    const md = renderReportMarkdown(run, null);
    expect(md).toContain("ссылку не удалось разрешить");
    expect(md).toContain("независимое наблюдение FEMIDA");
  });
});
