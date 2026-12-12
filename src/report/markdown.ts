import type {
  CriterionVerdict, FinalReport, ModelIdentity, NormalizationNote, Observation, RunRecord, StoredPackage,
} from "../contracts/index.js";

/** Escape inline Markdown/HTML-significant characters. Newlines are flattened to spaces. */
export function esc(s: unknown): string {
  return String(s ?? "")
    .replace(/\r?\n|\r/g, " ")
    .replace(/[\\`*_{}[\]<>()#+!|~&]/g, (c) => `\\${c}`)
    .trim();
}

/** Table cell: escaped; empty becomes an em dash. */
function cell(s: unknown): string {
  const v = esc(s);
  return v === "" ? "—" : v;
}

/** Inline code span that survives any content. */
function code(s: unknown): string {
  const v = String(s ?? "").replace(/\r?\n|\r/g, " ");
  const longest = Math.max(0, ...[...v.matchAll(/`+/g)].map((m) => m[0].length));
  const f = "`".repeat(longest + 1);
  return `${f}${v.startsWith("`") || v.endsWith("`") ? ` ${v} ` : v}${f}`.replace(/\|/g, "\\|");
}

/** Multi-line quoted block with escaped content. */
function quote(s: unknown): string {
  const lines = String(s ?? "").split(/\r?\n/);
  return lines.map((l) => `> ${esc(l)}`.trimEnd()).join("\n");
}

function fenced(text: string, lang = ""): string {
  const longest = Math.max(2, ...[...text.matchAll(/`{3,}/g)].map((m) => m[0].length));
  const f = "`".repeat(longest + 1);
  return `${f}${lang}\n${text}\n${f}`;
}

function json(v: unknown): string {
  try { return JSON.stringify(v, null, 2) ?? "null"; } catch { return "[unserialisable]"; }
}

const CONCLUSION_RU: Record<string, string> = {
  pass: "pass (meets requirements)",
  fail: "fail (does not meet requirements)",
  insufficient_evidence: "insufficient_evidence (not enough evidence)",
  conflict: "conflict (contradiction)",
  pass_with_concerns: "pass_with_concerns (meets requirements, with concerns)",
  unresolved_conflict: "unresolved_conflict (unresolved contradiction on a mandatory criterion)",
};
const concl = (c: string | undefined) => (c ? code(c) : "—");

function model(m: ModelIdentity): string {
  return `${code(m.provider + "/" + m.model)} (canonical ${code(m.canonicalId)}, identity basis: ${esc(m.identityBasis)})`;
}

function normNotes(notes: NormalizationNote[]): string[] {
  if (notes.length === 0) return ["_No normalization notes._", ""];
  const out = ["| Kind | Criterion | Detail |", "|---|---|---|"];
  for (const n of notes) out.push(`| ${cell(n.kind)} | ${cell(n.criterionId)} | ${cell(n.detail)} |`);
  out.push("");
  return out;
}

/** Builds a resolver describing what an evidence reference points to. */
function makeRefResolver(run: RunRecord, pkg: StoredPackage | null | undefined) {
  const obs = new Map<string, Observation>();
  for (const o of run.report?.observations ?? run.verifier?.observations ?? []) obs.set(o.id, o);
  return (ref: string): string => {
    const o = obs.get(ref);
    if (o) {
      return `${code(ref)} — independent FEMIDA observation: check ${code(o.check)}, status ${code(o.status)}, provenance established: ${esc(o.provenance.established)}`;
    }
    const c = pkg?.content;
    const ev = c?.evidence.find((e) => e.id === ref);
    if (ev) return `${code(ref)} — evidence from the package (claimed origin: ${esc(ev.claimedOrigin)}, NOT confirmed): ${esc(truncate(ev.description, 200))}`;
    const art = c?.artifacts.find((a) => a.id === ref);
    if (art) return `${code(ref)} — artifact ${esc(art.name)} (role ${esc(art.role)}, format ${esc(art.format)})`;
    const cl = c?.claims.find((x) => x.id === ref);
    if (cl) return `${code(ref)} — agent claim (not evidence): ${esc(truncate(cl.text, 200))}`;
    if (ref.startsWith("obs:")) return `${code(ref)} — observation not found among verifier results`;
    return `${code(ref)} — reference could not be resolved (package unavailable or identifier unknown)`;
  };
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n) + "…" : s;
}

export function renderReportMarkdown(run: RunRecord, pkg?: StoredPackage | null): string {
  const L: string[] = [];
  const report: FinalReport | null = run.report;
  const resolve = makeRefResolver(run, pkg);

  L.push(`# FEMIDA Evaluation Report — run ${esc(run.runId)}`, "");

  // ── Header ──
  L.push("## 1. Details", "");
  L.push(`- Run: ${code(run.runId)}`);
  L.push(`- Package: ${code(run.packageId)}, checksum (sha256 of canonical JSON): ${code(run.packageChecksum)}`);
  if (pkg) {
    L.push(`- Evaluation mode: ${code(pkg.content.mode)}${pkg.content.mode === "pre_execution" ? " (a plan is evaluated; Verified Outcome cannot be pass)" : " (the actual result is evaluated)"}`);
    if (pkg.previousPackageId) L.push(`- Package revision ${code(pkg.previousPackageId)}`);
  } else if (report) {
    L.push(`- Evaluation mode: ${code(report.mode)}`);
  }
  L.push(`- Run state: ${code(run.state)}; created ${esc(run.createdAt)}, updated ${esc(run.updatedAt)}`);
  L.push(`- Primary (configuration): ${code(run.config.primary.provider + "/" + run.config.primary.model)}`);
  L.push(`- Reviewer (configuration): ${code(run.config.reviewer.provider + "/" + run.config.reviewer.model)}`);
  if (report) {
    L.push(`- Primary (actual identity): ${model(report.primaryModel)}`);
    L.push(`- Reviewer (actual identity): ${model(report.reviewerModel)}`);
    L.push(`- Report generated: ${esc(report.generatedAt)}`);
  }
  L.push("");

  if (pkg) {
    L.push("### Subject of evaluation", "");
    L.push("**Task:**", "", quote(pkg.content.task), "");
    L.push("**Expected outcome:**", "", quote(pkg.content.expectedOutcome), "");
  }

  // ── Technical error ──
  L.push("## 2. Technical errors (NOT a verdict)", "");
  if (run.error) {
    L.push("> **The run ended with a technical error. This is not a substantive evaluation: there is no verdict on the criteria, or it is incomplete.**", "");
    L.push(`- Code: ${code(run.error.code)}`);
    L.push(`- Stage: ${code(run.error.stage)}`);
    L.push(`- Message: ${esc(run.error.message)}`);
    L.push(`- Retry possible: ${run.error.retryable ? "yes" : "no"}`, "");
  } else {
    L.push("No technical errors.", "");
  }

  // ── Overall ──
  L.push("## 3. Final verdict", "");
  if (report) {
    L.push(`**Overall: ${code(report.overall)}** — ${esc(CONCLUSION_RU[report.overall] ?? report.overall)}`, "");
    L.push("Basis (derived deterministically from the mandatory criteria):", "", quote(report.overallBasis), "");
    L.push(`Finalization policy: ${code(report.policy.id + "/" + report.policy.version)} (outside the LLMs).`, "");
    L.push(`**What was evaluated:** ${code(report.subjectKind)} — ${report.subjectKind === "intent_only" ? "plan/intent only" : "actual result"}.`);
    L.push(`**Actual result confirmed by FEMIDA:** ${report.outcome.confirmed ? "**yes**" : "no"}. ${esc(report.outcome.note)}`, "");
    if (report.outcome.scope.length) { L.push("Scope of confirmation:", ""); for (const x of report.outcome.scope) L.push(`- ${esc(x)}`); L.push(""); }
    if (report.outcome.notCovered.length) { L.push("Not covered / limits of confirmation:", ""); for (const x of report.outcome.notCovered) L.push(`- ${esc(x)}`); L.push(""); }
    if (report.concerns.length) { L.push("Concerns (remain visible):", ""); for (const x of report.concerns) L.push(`- ${esc(x)}`); L.push(""); }
    if (report.adjustments.length) {
      L.push("Reviewer adjustments:", "", "| Criterion | Kind | From | To | Status | Decided by | Reason |", "|---|---|---|---|---|---|---|");
      for (const a of report.adjustments) L.push(`| ${cell(a.criterionId)} | ${cell(a.kind)} | ${code(a.from)} | ${code(a.to)} | ${a.status === "applied" ? "**applied**" : "rejected"} | ${cell(a.decidedBy)} | ${cell(a.reason)} |`);
      L.push("");
    }
  } else {
    L.push("No final verdict: the run did not complete successfully.", "");
  }

  // ── Criteria ──
  L.push("## 4. Criteria", "");
  if (report) {
    const applicable = report.criteria.filter((c) => c.applicable);
    if (applicable.length === 0) L.push("_No applicable criteria._", "");
    else {
      L.push("| Criterion | Category | Mandatory | Primary | Final | Adjusted by reviewer | Rationale | Evidence refs | Missing evidence |");
      L.push("|---|---|---|---|---|---|---|---|---|");
      for (const c of applicable) {
        L.push(`| ${cell(c.criterionId)}: ${cell(c.title)} | ${cell(c.category)} | ${c.mandatory ? "yes" : "no"} | ${c.primaryConclusion ? code(c.primaryConclusion) : "—"} | ${c.finalConclusion ? code(c.finalConclusion) : "—"} | ${c.adjustedByReviewer ? "**yes**" : "no"} | ${cell(c.rationale)} | ${c.evidenceRefs.length ? c.evidenceRefs.map(code).join(", ") : "—"} | ${c.missingEvidence.length ? c.missingEvidence.map(esc).join("; ") : "—"} |`);
      }
      L.push("");
      L.push("### Resolution of evidence references", "");
      for (const c of applicable) {
        if (c.evidenceRefs.length === 0) continue;
        L.push(`**${esc(c.criterionId)}**`, "");
        for (const r of c.evidenceRefs) L.push(`- ${resolve(r)}`);
        L.push("");
      }
    }
    const na = report.criteria.filter((c) => !c.applicable);
    L.push("### Not-applicable criteria", "");
    if (na.length === 0) L.push("_None._", "");
    else {
      L.push("Applicability is set by a human when the package is composed; the models do not change it.", "");
      L.push("| Criterion | Category | Mandatory | Reason |", "|---|---|---|---|");
      for (const c of na) L.push(`| ${cell(c.criterionId)}: ${cell(c.title)} | ${cell(c.category)} | ${c.mandatory ? "yes" : "no"} | ${cell(c.notApplicableReason)} |`);
      L.push("");
    }
  } else {
    L.push("_Criteria were not evaluated (no final report)._", "");
  }

  // ── Observations ──
  const observations = report?.observations ?? run.verifier?.observations ?? [];
  L.push("## 5. Independent observations of the FEMIDA verifier", "");
  if (run.verifier) {
    const v = run.verifier.verifier;
    L.push(`- Verifier: ${code(v.name)} version ${code(v.version)}, logicHash ${code(v.logicHash)}`);
    L.push(`- Runner: ${code(v.runner)}${v.runner === "local" ? " — **local child process, NOT a sandbox**" : ""}`);
    L.push(`- Time: ${esc(run.verifier.startedAt)} — ${esc(run.verifier.finishedAt)}`);
    L.push("- Execution conditions:", "", fenced(json(v.conditions), "json"), "");
    if (run.verifier.cleanup) {
      const cl = run.verifier.cleanup;
      L.push(`- Environment cleanup: attempted ${cl.attempted ? "yes" : "no"}, result ${cl.succeeded ? "succeeded" : "**FAILED**"} — ${esc(cl.detail)}`, "");
    } else L.push("- Environment cleanup: not applicable / not reported.", "");
  } else if (observations.length === 0) {
    L.push("The verifier did not run or did not finish (the package has no verification request, or the run failed before the check).", "");
  }
  for (const o of observations) {
    L.push(`### ${code(o.id)} — ${esc(o.check)}: ${code(o.status)}`, "");
    L.push(esc(o.rationale), "");
    L.push(`Provenance: claimed ${esc(o.provenance.claimed)}, established by FEMIDA ${esc(o.provenance.established)}.`, "");
    if (o.inputs.length) {
      L.push("Inspected materials:", "");
      for (const i of o.inputs) L.push(`- ${code(i.artifactId)} sha256 ${code(i.sha256)}`);
      L.push("");
    }
    L.push("Details:", "", fenced(json(o.details), "json"), "");
  }

  // ── Provenance ──
  L.push("## 6. Evidence provenance: claimed vs established", "");
  L.push("“Claimed” is what the package author stated; it **does not prove** independence. “Established” is set only by trusted FEMIDA code (`femida_verifier` — only for `obs:*` observations).", "");
  if (report && report.evidenceProvenance.length) {
    L.push("| Evidence | Claimed | Established (by FEMIDA) |", "|---|---|---|");
    for (const p of report.evidenceProvenance) L.push(`| ${cell(p.id)} | ${cell(p.claimed)} | ${cell(p.established)} |`);
    L.push("");
  } else L.push("_No provenance data._", "");

  // ── Primary ──
  L.push("## 7. Primary Evaluator", "");
  if (run.primary) {
    L.push(`Model: ${model(run.primary.model)}; attempts: ${run.primary.attempts}`, "");
    const rows: CriterionVerdict[] = run.primary.verdicts;
    if (rows.length) {
      L.push("| Criterion | Conclusion | Rationale | Evidence refs | Missing evidence |", "|---|---|---|---|---|");
      for (const v of rows) L.push(`| ${cell(v.criterionId)} | ${code(v.conclusion)} | ${cell(v.rationale)} | ${v.evidenceRefs.length ? v.evidenceRefs.map(code).join(", ") : "—"} | ${v.missingEvidence.length ? v.missingEvidence.map(esc).join("; ") : "—"} |`);
      L.push("");
    }
    L.push("Normalization of Primary output (FEMIDA corrected/rejected part of the model response):", "");
    L.push(...normNotes(run.primary.normalization));
  } else L.push("_Primary did not run._", "");

  // ── Reviewer ──
  L.push("## 8. Reviewer", "");
  if (run.review) {
    const r = run.review;
    L.push(`Model: ${model(r.model)}; attempts: ${r.attempts}`, "");
    L.push(`Decision: ${code(r.decision)}`, "");
    if (r.summary) L.push(quote(r.summary), "");
    L.push("### Accepted adjustments", "");
    if (r.accepted.length === 0) L.push("_None._", "");
    for (const a of r.accepted) {
      L.push(`- **${esc(a.criterionId)}**: ${code(a.originalConclusion)} → ${code(a.proposedConclusion)} (${esc(a.kind)}). ${esc(a.rationale)}`);
      for (const ref of a.evidenceRefs) L.push(`  - ${resolve(ref)}`);
      if (a.missingEvidence.length) L.push(`  - Missing: ${a.missingEvidence.map(esc).join("; ")}`);
    }
    L.push("", "### Rejected adjustments", "");
    if (r.rejected.length === 0) L.push("_None._", "");
    for (const x of r.rejected) {
      const a = x.adjustment;
      L.push(`- **${esc(a.criterionId)}**: ${code(a.originalConclusion)} → ${code(a.proposedConclusion)} (${esc(a.kind)}) — **rejected**: ${esc(x.reason)}. Proposed rationale: ${esc(a.rationale)}`);
    }
    L.push("", "Normalization of Reviewer output:", "");
    L.push(...normNotes(r.normalization));
  } else L.push("_Reviewer did not run._", "");

  // ── Primary NA from model normalisation ──
  if (run.primary && run.primary.notApplicable.length) {
    L.push("### Not-applicable criteria (per Primary)", "");
    for (const n of run.primary.notApplicable) L.push(`- ${code(n.criterionId)}: ${esc(n.reason)}`);
    L.push("");
  }

  // ── Limitations ──
  L.push("## 9. Limitations", "");
  const lims = [...(report?.limitations ?? pkg?.content.limitations ?? [])];
  if (lims.length === 0) L.push("_No limitations declared._", "");
  for (const l of lims) L.push(`- ${esc(l)}`);
  L.push("", "General caveats: model evaluation is probabilistic; independence of Primary and Reviewer is checked by canonical model identity; FEMIDA does not execute code from the package; `local` mode is not a sandbox.", "");

  // ── Events ──
  L.push("## 10. Run log", "");
  if (run.events.length === 0) L.push("_Empty._", "");
  for (const e of run.events) L.push(`- ${esc(e.at)} — ${esc(e.kind)}`);
  L.push("");
  return L.join("\n");
}
