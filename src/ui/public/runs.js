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
  for (let p = el; p; p = p.parentElement) if (p.tagName === "DETAILS") p.open = true;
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

const VERDICTS = {
  pass: { tone: "ok", title: "Result confirmed", lead: "Independent checks support the agent's claim." },
  pass_with_concerns: { tone: "warn", title: "Confirmed, with concerns", lead: "The result holds, but some issues remain visible." },
  fail: { tone: "bad", title: "Violation found", lead: "A required criterion was not met." },
  insufficient_evidence: { tone: "warn", title: "Not enough evidence", lead: "The result can be neither confirmed nor refuted." },
  unresolved_conflict: { tone: "warn", title: "Unresolved conflict", lead: "The evaluators disagree and the rules could not settle it." },
};

const OBS_WORD = { confirmed_ok: "Confirmed", defect_found: "Defect found", insufficient_data: "Not enough data", check_error: "Check could not run" };
const CONCL_WORD = { pass: "pass", fail: "fail", insufficient_evidence: "insufficient evidence" };
const concl = (c) => CONCL_WORD[c] || String(c);

/** Key facts come only from the saved report of this run: observations first, then criterion rationales. */
function keyFacts(rep) {
  const facts = [];
  const order = { defect_found: 0, check_error: 1, insufficient_data: 2, confirmed_ok: 3 };
  [...rep.observations].sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9)).forEach((o) => facts.push({ ref: o.id, status: o.status, text: o.rationale }));
  if (!facts.length) {
    rep.criteria.filter((c) => c.applicable && c.rationale).slice(0, 4).forEach((c) => facts.push({ ref: c.criterionId, status: c.finalConclusion, text: `${c.title}: ${c.rationale}` }));
  }
  return facts;
}

function badgeWord(status) {
  const t = OBS_WORD[status] || CONCL_WORD[status] || String(status);
  return h("span", { class: `badge ${/^[a-z_]+$/.test(String(status)) ? status : "neutral"}` }, t);
}

function reviewSummary(rep) {
  const applied = rep.adjustments.filter((a) => a.status === "applied");
  const rejected = rep.adjustments.filter((a) => a.status === "rejected");
  const policy = rep.criteria.filter((c) => c.finalSource === "policy" && c.policyNotes.length);
  const box = h("div");
  if (!applied.length) box.append(h("p", null, rep.reviewDecision === "confirm" ? "The Reviewer confirmed the Primary assessment. The review did not change the result." : "The Reviewer proposed changes, but none were applied. The review did not change the result."));
  else box.append(h("p", null, `The review changed the initial assessment of ${applied.length} ${applied.length > 1 ? "criteria" : "criterion"}:`),
    h("ul", null, applied.map((a) => h("li", null, h("strong", null, a.criterionId), `: ${concl(a.from)} → ${concl(a.to)}. ${a.reason}`))));
  if (rejected.length) box.append(h("p", { class: "hint" }, `${rejected.length} proposed change${rejected.length > 1 ? "s were" : " was"} rejected (details below).`));
  if (policy.length) box.append(h("p", { class: "hint" }, `The finalization rules overrode ${policy.length} criterion conclusion${policy.length > 1 ? "s" : ""}: ${policy.map((c) => c.policyNotes.join(" ")).join(" ")}`));
  return box;
}

function resultActions(run, container) {
  const base = `/api/runs/${encodeURIComponent(run.runId)}`;
  const dl = (path, name) => download(path, name).catch((e) => container.prepend(errorBox("Could not download the report", [e.message])));
  const rerun = h("button", { type: "button", class: "primary" }, "Run again");
  rerun.addEventListener("click", async () => {
    rerun.disabled = true; rerun.textContent = "Starting…";
    try { const r = await api("POST", `/api/packages/${encodeURIComponent(run.packageId)}/runs`, {}, { "Idempotency-Key": crypto.randomUUID() }); location.hash = `#/runs/${encodeURIComponent(r.runId)}`; }
    catch (e) { container.prepend(errorBox("Could not start a new run", [e.message])); rerun.disabled = false; rerun.textContent = "Run again"; }
  });
  const kids = [rerun, h("a", { class: "btn", href: "#/demo" }, "Choose another scenario"), h("a", { class: "btn", href: "#/" }, "Start screen")];
  if (run.report) kids.push(downloadMenu(`${base}/report`, run.runId, dl));
  return h("div", { class: "btns result-actions", role: "group", "aria-label": "Next steps" }, kids);
}

/** One quiet "Download report" button with a two-item menu. Keyboard: Enter/Space/ArrowDown open, arrows move, Escape closes and returns focus. */
function downloadMenu(basePath, runId, dl) {
  const wrap = h("div", { class: "menu-wrap" });
  const trigger = h("button", { type: "button", class: "quiet", "aria-haspopup": "menu", "aria-expanded": "false", "aria-controls": `dl-menu-${runId}` }, "Download report ▾");
  const items = [["Readable report (.md)", "md"], ["Structured report (.json)", "json"]].map(([label, ext]) =>
    h("button", { type: "button", role: "menuitem", tabindex: "-1", onclick: () => { close(true); dl(`${basePath}.${ext}`, `femida-report-${runId}.${ext}`); } }, label));
  const menu = h("div", { class: "menu", role: "menu", id: `dl-menu-${runId}`, "aria-label": "Download report", hidden: true }, items);
  const onDoc = (e) => { if (!wrap.contains(e.target)) close(false); };
  function open() { menu.hidden = false; trigger.setAttribute("aria-expanded", "true"); items[0].focus(); document.addEventListener("click", onDoc); }
  function close(refocus) { menu.hidden = true; trigger.setAttribute("aria-expanded", "false"); document.removeEventListener("click", onDoc); if (refocus) trigger.focus(); }
  trigger.addEventListener("click", () => (menu.hidden ? open() : close(false)));
  trigger.addEventListener("keydown", (e) => { if (e.key === "ArrowDown" && menu.hidden) { e.preventDefault(); open(); } });
  menu.addEventListener("keydown", (e) => {
    const k = items.indexOf(document.activeElement);
    if (e.key === "Escape") { e.preventDefault(); close(true); }
    else if (e.key === "ArrowDown") { e.preventDefault(); items[(k + 1) % items.length].focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); items[(k - 1 + items.length) % items.length].focus(); }
    else if (e.key === "Tab") close(false);
  });
  wrap.append(trigger, menu);
  return wrap;
}

function progressPanel(run) {
  const elapsed = h("span", { id: "elapsed" }, "0 s");
  const demo = run.config.primary.provider === "demo";
  return h("section", { class: "card progress", "aria-labelledby": "prog-h" },
    h("h2", { id: "prog-h" }, "Evaluating…"),
    h("p", null, demo ? "Demo evaluators finish in a few seconds. This page updates by itself; there is nothing to click." : "Real models can take a minute or more. This page updates by itself; there is nothing to click and leaving does not cancel the run."),
    stepper(run), h("p", { class: "hint" }, "Elapsed: ", elapsed));
}

function technicalError(run) {
  return h("div", { class: "alert error", role: "alert" }, h("strong", null, "Technical error — this is NOT a verdict about the agent's result"),
    h("p", null, "The evaluation could not finish, so no result exists. Nothing here says whether the agent was right or wrong."),
    kv([["What happened", run.error.message], ["Stage", run.error.stage], ["Can retry", run.error.retryable ? "yes" : "no"], ["Code", h("code", null, run.error.code)]]));
}

function verdictHero(rep, run) {
  const v = VERDICTS[rep.overall] || { tone: "warn", title: String(rep.overall), lead: "" };
  const demo = run.config.primary.provider === "demo";
  return h("section", { class: `card hero ${v.tone}`, "aria-labelledby": "verdict-h" },
    h("p", { class: "hero-kicker" }, "Verdict"),
    h("h2", { id: "verdict-h", class: "hero-verdict" }, v.title),
    h("p", { class: "hero-lead" }, v.lead),
    h("p", { class: "hero-why" }, h("strong", null, "Why: "), rep.overallBasis),
    demo ? h("p", { class: "hint" }, "Demo mode: Primary and Reviewer are demonstration algorithms, not LLMs.") : null);
}

function render(container, run, pkg) {
  container.replaceChildren();
  const rep = run.report;
  container.append(h("nav", { class: "crumbs", "aria-label": "Page navigation" }, h("a", { class: "navbtn", href: "#/" }, "← Start screen"), h("a", { class: "navbtn", href: "#/runs" }, "Run history")));
  container.append(h("h1", null, rep ? "Evaluation result" : run.error ? "Evaluation did not finish" : "Evaluation in progress"));

  // anchors for refs must exist before building criteria
  const obs = rep?.observations ?? run.verifier?.observations ?? [];
  const obsSec = observationsSection(obs), matSec = packageMaterials(pkg);
  const knownIds = new Set([...obs.map((o) => o.id), ...(pkg ? [...pkg.content.evidence, ...pkg.content.claims, ...pkg.content.artifacts].map((x) => x.id) : [])]);
  const isKnown = (r) => knownIds.has(r);

  if (run.error) container.append(technicalError(run), stepper(run));
  else if (!rep) container.append(progressPanel(run));

  if (rep) {
    container.append(verdictHero(rep, run));
    const facts = keyFacts(rep);
    if (facts.length) container.append(h("section", { class: "card", "aria-labelledby": "facts-h" }, h("h2", { id: "facts-h" }, "Key facts"),
      h("ul", { class: "facts" }, facts.slice(0, 5).map((f) => h("li", null, badgeWord(f.status), " ", f.text))),
      facts.length > 5 ? h("p", { class: "hint" }, `${facts.length - 5} more in the details below.`) : null));
    container.append(h("section", { class: "card", "aria-labelledby": "ind-h" }, h("h2", { id: "ind-h" }, "What the independent check established"),
      h("p", null, rep.subjectKind === "intent_only" ? "Only a plan was evaluated, so no result can be confirmed." : rep.outcome.confirmed ? "FEMIDA confirmed the actual result itself, without relying on the agent's word." : "FEMIDA did not confirm the actual result."),
      rep.outcome.note ? h("p", { class: "hint" }, rep.outcome.note) : null,
      rep.outcome.scope.length ? h("div", null, h("h3", null, "Confirmed"), list(rep.outcome.scope)) : null,
      rep.outcome.notCovered.length ? h("div", null, h("h3", null, "Not covered"), list(rep.outcome.notCovered)) : null,
      rep.concerns.length ? h("div", null, h("h3", null, "Concerns"), list(rep.concerns)) : null));
    container.append(h("section", { class: "card", "aria-labelledby": "rev-h" }, h("h2", { id: "rev-h" }, "Did the review change anything?"), reviewSummary(rep)));
  }

  container.append(resultActions(run, container));

  // ── details (collapsed): everything technical lives here ──
  const det = h("details", { class: "all-details" }, h("summary", null, "Details: criteria, evaluator responses, observations, identifiers, JSON"));
  det.append(h("h3", null, "Run"), kv([
    ["Run ID", h("code", null, run.runId)], ["Package", h("a", { href: `#/packages/${encodeURIComponent(run.packageId)}` }, run.packageId)], ["Package checksum", h("code", null, run.packageChecksum)],
    ["State", badge(run.state)], ["Primary (config)", `${run.config.primary.provider}/${run.config.primary.model}`],
    ["Reviewer (config)", `${run.config.reviewer.provider}/${run.config.reviewer.model}`], ["Created", when(run.createdAt)], ["Updated", when(run.updatedAt)]]));
  if (rep) {
    det.append(h("h3", null, "Final report"), kv([["Policy", `${rep.policy.id}/${rep.policy.version} (outside the LLMs)`], ["Evaluated", rep.subjectKind === "intent_only" ? "plan/intent only" : "actual result"]]),
      criteriaSection(rep, isKnown));
    if (rep.adjustments.length) det.append(table(["Criterion", "Kind", "Was", "Proposed", "Status", "Reason"], rep.adjustments.map((a) => [h("code", null, a.criterionId), a.kind, badge(a.from), badge(a.to), a.status, a.reason]), "Reviewer adjustments"));
    det.append(h("h3", null, "Evidence provenance"),
      h("p", { class: "hint" }, "Claimed is what the package author stated; it does not prove independence. Established is only what trusted FEMIDA code confirmed."),
      table(["Source", "Claimed", "Established by FEMIDA"], rep.evidenceProvenance.map((p) => [h("code", null, p.id), p.claimed, p.established]), "Provenance"));
    if (rep.limitations.length) det.append(h("h3", null, "Limitations"), list(rep.limitations));
  }
  det.append(h("h3", null, "Independent verifier observations"));
  if (run.verifier) {
    const v = run.verifier.verifier;
    det.append(kv([["Verifier", `${v.name} ${v.version}`], ["logicHash", h("code", null, v.logicHash)], ["Runner", v.runner === "local" ? "local — local process, NOT a sandbox" : v.runner],
      ["Conditions", jsonBlock(v.conditions)], ["Cleanup", run.verifier.cleanup ? `${run.verifier.cleanup.succeeded ? "succeeded" : "FAILED"}: ${run.verifier.cleanup.detail}` : "not applicable"]]));
  }
  det.append(obsSec);

  det.append(h("h3", null, "Primary Evaluator"));
  if (run.primary) {
    const p = run.primary;
    det.append(kv([["Model", `${p.model.provider}/${p.model.model} (canonical ${p.model.canonicalId})`], ["Attempts", String(p.attempts)]]),
      table(["Criterion", "Conclusion", "Rationale", "References", "Missing"], p.verdicts.map((v) => [h("code", null, v.criterionId), badge(v.conclusion), v.rationale, refs(v.evidenceRefs, isKnown), list(v.missingEvidence)]), "Primary verdicts"));
    if (p.notApplicable.length) det.append(h("p", { class: "hint" }, "Not applicable: " + p.notApplicable.map((n) => `${n.criterionId} (${n.reason})`).join("; ")));
    if (p.normalization.length) det.append(h("h4", null, "Primary response normalization"), table(["Kind", "Criterion", "Detail"], p.normalization.map((n) => [n.kind, n.criterionId || "—", n.detail]), "Normalization"));
    det.append(h("details", null, h("summary", null, "Raw model response"), h("pre", null, p.rawResponse)));
  } else det.append(h("p", { class: "hint" }, "Primary has not run yet."));

  det.append(h("h3", null, "Reviewer"), reviewSection(run.review));
  if (matSec) det.append(h("h3", null, "Package materials"), matSec);
  det.append(h("h3", null, "Log"), run.events.length ? h("ul", null, run.events.map((e) => h("li", null, `${when(e.at)} — ${e.kind}`))) : h("p", { class: "hint" }, "Empty."));
  det.append(h("details", null, h("summary", null, "Run record as JSON"), jsonBlock(run)));
  container.append(det);
}

export async function renderRun(main, id) {
  const container = h("div"); main.append(container);
  let pkg = null, stopped = false, timer = null, lastKey = "", created = null;
  const clock = setInterval(() => {
    const el = document.getElementById("elapsed");
    if (el && created) el.textContent = `${Math.max(0, Math.round((Date.now() - created) / 1000))} s`;
  }, 1000);
  async function tick() {
    try {
      const run = await api("GET", `/api/runs/${encodeURIComponent(id)}`);
      created = +new Date(run.createdAt);
      if (!pkg) { try { pkg = await api("GET", `/api/packages/${encodeURIComponent(run.packageId)}`); } catch { /* optional */ } }
      const key = `${run.state}|${run.updatedAt}|${run.events.length}`;
      if (key !== lastKey) {
        lastKey = key;
        const open = container.querySelector(".all-details")?.open;
        render(container, run, pkg);
        if (open) container.querySelector(".all-details").open = true;
        announce(run.report ? `Result: ${VERDICTS[run.report.overall]?.title || run.report.overall}` : `Run state: ${run.state}`);
      }
      if (run.state === "completed" || run.state === "failed") return;
    } catch (e) {
      container.replaceChildren(errorBox(e.status === 404 ? "Run not found" : "Could not get the run state", [e.message]));
      if (e.status === 404) return;
    }
    if (!stopped) timer = setTimeout(tick, 1000);
  }
  await tick();
  return () => { stopped = true; clearTimeout(timer); clearInterval(clock); };
}
