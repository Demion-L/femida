import { h, badge, kv, table, jsonBlock, errorBox, announce } from "./dom.js";
import { api, download } from "./api.js";
import { runsTable } from "./packages.js";

const when = (iso) => { const d = new Date(iso); return Number.isNaN(+d) ? String(iso) : d.toLocaleString("en-US"); };
const STEPS = [["queued", "Queued"], ["verifying", "Verification"], ["primary_evaluating", "Primary"], ["reviewing", "Reviewer"], ["completed", "Completed"]];

export async function renderRuns(main) {
  main.append(h("h1", null, "Run history"));
  main.append(runsTable(await api("GET", "/api/runs")));
}

function stepper(run) {
  const failed = run.state === "failed";
  const at = failed ? STEPS.findIndex(([s]) => s === run.error?.stage) : STEPS.findIndex(([s]) => s === run.state);
  return h("ol", { class: "stepper", "aria-label": "Progress" }, STEPS.map(([s, label], i) => {
    let cls = "", note = "";
    if (failed) { if (i < at) { cls = "done"; note = "done"; } else if (i === at) { cls = "error"; note = "failed at this stage"; } else note = "not run"; }
    else if (run.state === "completed") { cls = "done"; note = "done"; }
    else if (i < at) { cls = "done"; note = "done"; } else if (i === at) { cls = "current"; note = "in progress"; }
    return h("li", { class: cls, ...(cls === "current" ? { "aria-current": "step" } : {}) }, label, h("span", { class: "state-note" }, note));
  }));
}

/** Scrolls to and focuses the element behind an evidence reference. */
function jump(ref) {
  const el = document.getElementById(`ref-${ref}`);
  if (!el) return false;
  if (el.tagName === "DETAILS") el.open = true;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.setAttribute("tabindex", "-1"); el.focus({ preventScroll: true });
  el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
  return true;
}
function refs(list, known) {
  if (!list || !list.length) return "—";
  const wrap = h("span");
  list.forEach((r, i) => {
    if (i) wrap.append(", ");
    wrap.append(known(r) ? h("button", { type: "button", class: "link", onclick: () => jump(r), "aria-label": `Go to ${r}` }, r) : h("code", { title: "Reference not found on the page" }, r));
  });
  return wrap;
}
const list = (a) => (a && a.length ? h("ul", null, a.map((x) => h("li", null, x))) : "—");

function observationsSection(obs) {
  const box = h("div");
  if (!obs.length) return h("p", { class: "hint" }, "No independent observations (verification was not requested or did not finish).");
  for (const o of obs) {
    box.append(h("details", { id: `ref-${o.id}`, class: "card", open: o.status !== "confirmed_ok" },
      h("summary", null, h("code", null, o.id), " ", badge(o.status)),
      h("p", null, o.rationale),
      kv([["Check", o.check], ["Provenance", `claimed: ${o.provenance.claimed}; established by FEMIDA: ${o.provenance.established}`],
        ["Inspected materials", o.inputs.length ? h("ul", null, o.inputs.map((i) => h("li", null, `${i.artifactId} · sha256 `, h("code", null, i.sha256)))) : "—"]]),
      h("details", null, h("summary", null, "Details"), jsonBlock(o.details))));
  }
  return box;
}

function packageMaterials(pkg) {
  if (!pkg) return null;
  const c = pkg.content, box = h("div");
  const item = (id, title, body) => h("details", { id: `ref-${id}`, class: "card" }, h("summary", null, h("code", null, id), " — ", title), body);
  c.evidence.forEach((e) => box.append(item(e.id, "evidence", h("div", null, h("p", null, e.description),
    h("p", { class: "hint" }, `Claimed origin: ${e.claimedOrigin}. This does not prove independence; FEMIDA has not confirmed the origin.`)))));
  c.claims.forEach((x) => box.append(item(x.id, "agent claim (not evidence)", h("p", null, x.text))));
  c.artifacts.forEach((a) => box.append(item(a.id, `artifact ${a.name}`, kv([["Role", a.role], ["Format", a.format], ["Size", `${a.content.length} characters`]]))));
  return box;
}

function criteriaSection(report, known) {
  const app = report.criteria.filter((c) => c.applicable), na = report.criteria.filter((c) => !c.applicable);
  const box = h("div");
  box.append(table(["Criterion", "Category", "Mand.", "Primary", "Final", "Reviewer adjustment", "Rationale", "Evidence references", "Missing"],
    app.map((c) => [h("span", null, h("code", null, c.criterionId), " ", c.title), c.category, c.mandatory ? "yes" : "no",
      c.primaryConclusion ? badge(c.primaryConclusion) : "—", c.finalConclusion ? badge(c.finalConclusion) : "—", c.adjustedByReviewer ? "yes" : "no",
      c.rationale || "—", refs(c.evidenceRefs, known), list(c.missingEvidence)]), "Final decisions on applicable criteria"));
  if (na.length) box.append(table(["Criterion", "Category", "Reason not applicable"], na.map((c) => [h("span", null, h("code", null, c.criterionId), " ", c.title), c.category, c.notApplicableReason || "—"]), "Not-applicable criteria"));
  return box;
}

function reviewSection(review) {
  if (!review) return h("p", { class: "hint" }, "Reviewer did not run.");
  const box = h("div");
  box.append(kv([["Model", `${review.model.provider}/${review.model.model} (canonical ${review.model.canonicalId}, ${review.model.identityBasis})`],
    ["Decision", badge(review.decision)], ["Summary", review.summary || "—"], ["Attempts", String(review.attempts)]]));
  const adj = (a) => [a.criterionId, a.kind, `${a.originalConclusion} → ${a.proposedConclusion}`, a.rationale, a.evidenceRefs.join(", ") || "—"];
  const H = ["Criterion", "Kind", "Change", "Rationale", "References"];
  box.append(h("h3", null, "Accepted adjustments"), review.accepted.length ? table(H, review.accepted.map(adj), "Accepted") : h("p", { class: "hint" }, "None."));
  box.append(h("h3", null, "Rejected adjustments"), review.rejected.length ? table([...H, "Rejection reason"], review.rejected.map((r) => [...adj(r.adjustment), r.reason]), "Rejected") : h("p", { class: "hint" }, "None."));
  if (review.normalization.length) box.append(h("h3", null, "Reviewer response normalization"), table(["Kind", "Criterion", "Detail"], review.normalization.map((n) => [n.kind, n.criterionId || "—", n.detail]), "Normalization"));
  return box;
}

function render(container, run, pkg) {
  container.replaceChildren();
  container.append(h("h1", null, `Run ${run.runId}`));
  container.append(h("div", { class: "card" }, kv([
    ["Package", h("a", { href: `#/packages/${encodeURIComponent(run.packageId)}` }, run.packageId)], ["Package checksum", h("code", null, run.packageChecksum)],
    ["State", badge(run.state)], ["Primary (config)", `${run.config.primary.provider}/${run.config.primary.model}`],
    ["Reviewer (config)", `${run.config.reviewer.provider}/${run.config.reviewer.model}`], ["Created", when(run.createdAt)], ["Updated", when(run.updatedAt)]])));
  container.append(stepper(run));

  if (run.error) {
    container.append(h("div", { class: "alert error", role: "alert" }, h("strong", null, "Technical error (this is NOT a substantive verdict)"),
      kv([["Code", h("code", null, run.error.code)], ["Stage", run.error.stage], ["Message", run.error.message], ["Can retry", run.error.retryable ? "yes" : "no"]])));
  } else if (run.state !== "completed") {
    container.append(h("p", { class: "notice" }, "In progress… the page updates automatically."));
  }

  // anchors for refs must exist before building criteria
  const obs = run.report?.observations ?? run.verifier?.observations ?? [];
  const obsSec = observationsSection(obs), matSec = packageMaterials(pkg);
  const knownIds = new Set([...obs.map((o) => o.id), ...(pkg ? [...pkg.content.evidence, ...pkg.content.claims, ...pkg.content.artifacts].map((x) => x.id) : [])]);
  const isKnown = (r) => knownIds.has(r);

  if (run.report) {
    const rep = run.report;
    container.append(h("h2", null, "Final report"),
      h("div", { class: "card" }, h("div", { class: "verdict" }, "Result: ", badge(rep.overall)), h("p", null, rep.overallBasis),
        kv([["What was evaluated", rep.subjectKind === "intent_only" ? "intent_only — plan/intent only" : "actual_result — actual result"],
          ["Result confirmed by FEMIDA", rep.outcome.confirmed ? "yes" : "no"], ["Note", rep.outcome.note],
          ["Scope of confirmation", rep.outcome.scope.length ? list(rep.outcome.scope) : "—"], ["Not covered", rep.outcome.notCovered.length ? list(rep.outcome.notCovered) : "—"],
          ["Policy", `${rep.policy.id}/${rep.policy.version} (outside the LLMs)`]]),
        rep.concerns.length ? h("div", null, h("h3", null, "Concerns"), list(rep.concerns)) : "",
        rep.adjustments.length ? table(["Criterion", "Kind", "Was", "Proposed", "Status", "Reason"], rep.adjustments.map((a) => [h("code", null, a.criterionId), a.kind, badge(a.from), badge(a.to), a.status, a.reason]), "Reviewer adjustments") : "",
        h("div", { class: "btns" },
          h("button", { type: "button", onclick: () => dl(`/api/runs/${encodeURIComponent(run.runId)}/report.md`, `femida-report-${run.runId}.md`) }, "Download Markdown"),
          h("button", { type: "button", onclick: () => dl(`/api/runs/${encodeURIComponent(run.runId)}/report.json`, `femida-report-${run.runId}.json`) }, "Download JSON"))),
      criteriaSection(rep, isKnown));
    container.append(h("h3", null, "Evidence provenance"),
      h("p", { class: "hint" }, "Claimed is what the package author stated; it does not prove independence. Established is only what trusted FEMIDA code confirmed."),
      table(["Source", "Claimed", "Established by FEMIDA"], rep.evidenceProvenance.map((p) => [h("code", null, p.id), p.claimed, p.established]), "Provenance"));
    if (rep.limitations.length) container.append(h("h3", null, "Limitations"), list(rep.limitations));
  }

  container.append(h("h2", null, "Independent verifier observations"));
  if (run.verifier) {
    const v = run.verifier.verifier;
    container.append(kv([["Verifier", `${v.name} ${v.version}`], ["logicHash", h("code", null, v.logicHash)], ["Runner", v.runner === "local" ? "local — local process, NOT a sandbox" : v.runner],
      ["Conditions", jsonBlock(v.conditions)], ["Cleanup", run.verifier.cleanup ? `${run.verifier.cleanup.succeeded ? "succeeded" : "FAILED"}: ${run.verifier.cleanup.detail}` : "not applicable"]]));
  }
  container.append(obsSec);

  container.append(h("h2", null, "Primary Evaluator"));
  if (run.primary) {
    const p = run.primary;
    container.append(kv([["Model", `${p.model.provider}/${p.model.model} (canonical ${p.model.canonicalId})`], ["Attempts", String(p.attempts)]]),
      table(["Criterion", "Conclusion", "Rationale", "References", "Missing"], p.verdicts.map((v) => [h("code", null, v.criterionId), badge(v.conclusion), v.rationale, refs(v.evidenceRefs, isKnown), list(v.missingEvidence)]), "Primary verdicts"));
    if (p.notApplicable.length) container.append(h("p", { class: "hint" }, "Not applicable: " + p.notApplicable.map((n) => `${n.criterionId} (${n.reason})`).join("; ")));
    if (p.normalization.length) container.append(h("h3", null, "Primary response normalization"), table(["Kind", "Criterion", "Detail"], p.normalization.map((n) => [n.kind, n.criterionId || "—", n.detail]), "Normalization"));
    container.append(h("details", null, h("summary", null, "Raw model response"), h("pre", null, p.rawResponse)));
  } else container.append(h("p", { class: "hint" }, "Primary has not run yet."));

  container.append(h("h2", null, "Reviewer"), reviewSection(run.review));
  if (matSec) container.append(h("h2", null, "Package materials"), matSec);
  container.append(h("h2", null, "Log"), run.events.length ? h("ul", null, run.events.map((e) => h("li", null, `${when(e.at)} — ${e.kind}`))) : h("p", { class: "hint" }, "Empty."));

  function dl(path, name) { download(path, name).catch((e) => container.prepend(errorBox("Could not download the report", [e.message]))); }
}

export async function renderRun(main, id) {
  const container = h("div"); main.append(container);
  let pkg = null, stopped = false, timer = null, lastKey = "";
  async function tick() {
    try {
      const run = await api("GET", `/api/runs/${encodeURIComponent(id)}`);
      if (!pkg) { try { pkg = await api("GET", `/api/packages/${encodeURIComponent(run.packageId)}`); } catch { /* optional */ } }
      const key = `${run.state}|${run.updatedAt}|${run.events.length}`;
      if (key !== lastKey) { lastKey = key; render(container, run, pkg); announce(`Run state: ${run.state}`); }
      if (run.state === "completed" || run.state === "failed") return;
    } catch (e) {
      container.replaceChildren(errorBox(e.status === 404 ? "Run not found" : "Could not get the run state", [e.message]));
      if (e.status === 404) return;
    }
    if (!stopped) timer = setTimeout(tick, 1500);
  }
  await tick();
  return () => { stopped = true; clearTimeout(timer); };
}
