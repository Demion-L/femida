// Start screen, demo scenario picker, JSON import. Everything goes through the existing public API
// (POST /api/packages, POST /api/packages/:id/runs); no new endpoints, no new data formats.
import { h, clear, errorBox, announce } from "./dom.js";
import { api, meta, ApiError } from "./api.js";

export const SCENARIOS = [
  { sample: "correct", key: "correct", title: "Correct result", tone: "ok",
    text: "The agent cleaned the orders table correctly. FEMIDA checks the data itself instead of trusting the agent's “done”." },
  { sample: "lossy", key: "lossy", title: "Data loss", tone: "bad",
    text: "The agent reported success, but one real order disappeared from the output. Can FEMIDA catch it?" },
  { sample: "insufficient", key: "insufficient", title: "Insufficient evidence", tone: "warn",
    text: "Some materials were not provided, so the result can be neither confirmed nor refuted. This is not the same as a failure." },
];

const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(16).slice(2)}`);

function intro() {
  return [h("h1", { class: "hero-title" }, "FEMIDA"),
    h("p", { class: "lead" }, "An independent check of what an AI agent says it did. FEMIDA verifies the result itself, gets a second opinion from a reviewer, and gives a verdict by fixed rules.")];
}

export async function renderHome(main) {
  main.append(...intro());
  main.append(h("div", { class: "actions", role: "group", "aria-label": "Start" },
    h("a", { class: "action action-main", href: "#/demo" }, h("span", { class: "action-title" }, "Run demo"), h("span", { class: "action-text" }, "Pick a ready-made case and see a verdict in seconds. Nothing to fill in.")),
    h("a", { class: "action", href: "#/import" }, h("span", { class: "action-title" }, "Import JSON"), h("span", { class: "action-text" }, "Check a package you already have: choose a file or paste it.")),
    h("a", { class: "action action-quiet", href: "#/advanced" }, h("span", { class: "action-title" }, "Advanced setup"), h("span", { class: "action-text" }, "Build a package by hand: criteria, artifacts, claims, evidence."))));
  main.append(modeNote());
}

/** Short, visible mode note with details behind a disclosure. */
export function modeNote() {
  const slot = h("div");
  meta().then((m) => {
    if (m.mode === "demo") slot.append(h("details", { class: "mode-details" }, h("summary", null, "What does Demo mode mean?"),
      h("p", null, "In Demo mode the Primary and Reviewer are simple deterministic programs (", h("code", null, "demo:rule-primary-v1"), ", ", h("code", null, "demo:rule-reviewer-v1"), "), not language models. Nothing is sent to any external service, no API keys are used."),
      h("p", null, "The independent data checks and the final verdict rules are the real FEMIDA code. This mode shows how the pipeline works, not how good any model is. Results of real model runs are saved separately (docs/DEMO.md) and are not produced here.")));
    else if (m.mode === "real") slot.append(h("p", { class: "notice warn" }, `Real mode: each run sends package data to external model services (Primary ${m.defaultModels?.primary?.provider}/${m.defaultModels?.primary?.model}, Reviewer ${m.defaultModels?.reviewer?.provider}/${m.defaultModels?.reviewer?.model}). Depending on the provider and plan, this may incur charges.`));
  }).catch(() => {});
  return slot;
}

let launching = false; // one launch at a time across the page, so repeated clicks cannot start duplicate evaluations

/** Creates the package and starts the run in one go; goes straight to the run page. */
async function launch({ input, idempotencyKey, setBusy, errorSlot, state }) {
  if (launching) return;
  launching = true; setBusy(true); clear(errorSlot);
  try {
    if (!state.packageId) state.packageId = (await api("POST", "/api/packages", input)).packageId;
    const run = await api("POST", `/api/packages/${encodeURIComponent(state.packageId)}/runs`, {}, { "Idempotency-Key": idempotencyKey });
    location.hash = `#/runs/${encodeURIComponent(run.runId)}`;
  } catch (e) {
    const lines = e instanceof ApiError && e.problems.length ? e.problems.map((p) => `${p.path || "(package)"}: ${p.message}`) : [e.message];
    errorSlot.append(errorBox(e instanceof ApiError && e.code === "package_invalid" ? "The package did not pass validation" : "Could not start the evaluation", lines));
  } finally { launching = false; setBusy(false); }
}

export async function renderDemo(main) {
  main.append(h("nav", { class: "crumbs", "aria-label": "Page navigation" }, h("a", { class: "navbtn", href: "#/" }, "← Back")), h("h1", null, "Choose a scenario"),
    h("p", { class: "lead" }, "Each case is a different story about the same agent task: cleaning an orders table. Click one to run it."));
  const errorSlot = h("div", { "aria-live": "assertive" });
  const btns = [];
  const key = {}; // one idempotency key per scenario per page visit
  const grid = h("div", { class: "scenarios" }, SCENARIOS.map((s) => {
    const b = h("button", { type: "button", class: `primary scenario-go`, "data-scenario": s.key }, "Run this scenario");
    btns.push(b);
    b.addEventListener("click", async () => {
      key[s.key] ??= { idem: newKey(), state: {} };
      let input;
      try { input = await api("GET", `/api/samples/${encodeURIComponent(s.sample)}`); }
      catch (e) { clear(errorSlot); errorSlot.append(errorBox(e.status === 404 ? "Demo scenarios are not available on this server" : "Could not load the scenario", [e.message])); return; }
      b.textContent = "Starting…";
      await launch({ input, idempotencyKey: key[s.key].idem, state: key[s.key].state, errorSlot,
        setBusy: (v) => { btns.forEach((x) => { x.disabled = v; }); if (!v) b.textContent = "Run this scenario"; } });
    });
    return h("section", { class: `card scenario ${s.tone}`, "aria-labelledby": `sc-${s.key}` }, h("h2", { id: `sc-${s.key}` }, s.title), h("p", null, s.text), b);
  }));
  main.append(errorSlot, grid, modeNote());
}

// ── import ──
function summarize(p) {
  const n = (a) => (Array.isArray(a) ? a.length : 0);
  return [["Task", p.task], ["Expected outcome", p.expectedOutcome], ["Mode", p.mode === "pre_execution" ? "Plan only (pre_execution)" : "Actual result (post_execution)"],
    ["Criteria", `${n(p.criteria)} (${(p.criteria || []).filter((c) => c.mandatory).length} mandatory)`],
    ["Materials", `${n(p.artifacts)} artifacts, ${n(p.claims)} claims, ${n(p.evidence)} evidence items`],
    ["Independent verification", p.verification ? `requested (${p.verification.scenario}, ${p.verification.environment})` : "not requested"]];
}

function parseHint(e, src) {
  const msg = String(e.message || e);
  const m = /position (\d+)/.exec(msg);
  if (m) { const pos = Number(m[1]); const line = src.slice(0, pos).split("\n").length; return `${msg} (around line ${line})`; }
  return msg;
}

export async function renderImport(main) {
  main.append(h("nav", { class: "crumbs", "aria-label": "Page navigation" }, h("a", { class: "navbtn", href: "#/" }, "← Back")), h("h1", null, "Import JSON"),
    h("p", { class: "lead" }, "Choose a package file or paste its JSON, then import it. FEMIDA validates it and shows a short summary; you start the evaluation yourself."));
  const errorSlot = h("div", { "aria-live": "assertive" });
  const fileInput = h("input", { type: "file", accept: "application/json,.json", id: "import-file" });
  const area = h("textarea", { id: "import-text", class: "code", rows: "10", spellcheck: "false", placeholder: '{ "task": "…", "criteria": [ … ] }' });
  const check = h("button", { type: "button", class: "primary" }, "Import package");
  const summary = h("div", { "aria-live": "polite" });
  main.append(h("div", { class: "card" },
    h("div", { class: "field" }, h("label", { for: "import-file" }, "JSON file"), fileInput),
    h("div", { class: "field" }, h("label", { for: "import-text" }, "or paste JSON"), area),
    h("div", { class: "btns" }, check),
    h("p", { class: "hint" }, "Importing saves the package on this server as an immutable record, visible in Packages. Nothing is evaluated until you press Run evaluation.")), errorSlot, summary);

  let parsed = null, state = {}, idem = newKey();
  const invalidate = () => { parsed = null; state = {}; idem = newKey(); clear(summary); };
  area.addEventListener("input", invalidate);
  fileInput.addEventListener("change", async () => {
    const f = fileInput.files?.[0];
    if (!f) return;
    invalidate(); clear(errorSlot);
    if (f.size > 20 * 1024 * 1024) { errorSlot.append(errorBox("The file is too large", ["The limit is 20 MiB. Split large artifacts or shorten their content."])); return; }
    area.value = await f.text();
    announce(`Loaded ${f.name}`);
  });

  check.addEventListener("click", async () => {
    clear(errorSlot); invalidate();
    const src = area.value;
    if (!src.trim()) { errorSlot.append(errorBox("Nothing to import", ["Choose a JSON file or paste JSON into the text box."])); return; }
    try { parsed = JSON.parse(src); }
    catch (e) { errorSlot.append(errorBox("This is not valid JSON", [parseHint(e, src), "Fix the text above (your input is kept) and import again."])); parsed = null; return; }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) { errorSlot.append(errorBox("A package must be a JSON object", ["The top level should be { … } with fields such as task, criteria, artifacts."])); parsed = null; return; }
    check.disabled = true; check.textContent = "Importing…";
    try {
      // Validation is the server's own: registering the package runs the full structural and cross-reference checks.
      state.packageId = (await api("POST", "/api/packages", parsed)).packageId;
      showSummary();
    } catch (e) {
      const lines = e instanceof ApiError && e.problems.length ? e.problems.map((p) => `${p.path || "(package)"}: ${p.message}`) : [e.message];
      errorSlot.append(errorBox(e instanceof ApiError && e.code === "package_invalid" ? "The package needs fixes" : "Could not check the package", [...lines, "Your input is kept. Edit it above and import again, or open Advanced setup to edit field by field."]));
      parsed = null;
    } finally { check.disabled = false; check.textContent = "Import package"; }
  });

  function showSummary() {
    const run = h("button", { type: "button", class: "primary big" }, "Run evaluation");
    const slot = h("div", { "aria-live": "assertive" });
    run.addEventListener("click", () => launch({ input: parsed, idempotencyKey: idem, state, errorSlot: slot, setBusy: (v) => { run.disabled = v; run.textContent = v ? "Starting…" : "Run evaluation"; } }));
    const dl = h("dl", { class: "kv" });
    for (const [k, v] of summarize(parsed)) dl.append(h("dt", null, k), h("dd", null, String(v)));
    summary.append(h("div", { class: "card ok-card" }, h("h2", null, "Package imported and valid"), dl,
      h("p", { class: "hint" }, `Saved as ${state.packageId} (see Packages). Evaluation uses the server's configured Primary and Reviewer.`),
      slot, h("div", { class: "btns" }, run, h("a", { class: "btn", href: `#/advanced?revise=${encodeURIComponent(state.packageId)}` }, "Edit in Advanced setup"))));
    announce("Package is valid");
  }
}
